import type { TrackAutoTuneConfig } from '../types/daw';
import { getScaleDef } from '../utils/music';

const MAX_CACHE_ENTRIES = 24;
const autoTuneCache = new Map<string, AudioBuffer>();

function quantizeMidiPitchToScale(midi: number, root: number, scaleId: NonNullable<TrackAutoTuneConfig['scaleId']>): number {
  const def = getScaleDef(scaleId);
  const intervals = def.intervals;
  let bestPitch = Math.round(midi);
  let bestDist = Infinity;

  const baseOct = Math.floor(midi / 12) - 1;
  for (let oct = baseOct - 1; oct <= baseOct + 2; oct++) {
    for (const iv of intervals) {
      const candidate = oct * 12 + root + iv;
      const dist = Math.abs(candidate - midi);
      if (dist < bestDist) {
        bestDist = dist;
        bestPitch = candidate;
      }
    }
  }
  return bestPitch;
}

/**
 * Lightweight YIN-inspired autocorrelation pitch estimator for monophonic vocals/instruments.
 * Returns frequency in Hz or 0 if unvoiced/noisy.
 */
function detectPitchHz(
  mono: Float32Array,
  startIdx: number,
  frameSize: number,
  sampleRate: number,
  minFreq = 75,
  maxFreq = 950
): number {
  if (startIdx < 0 || startIdx + frameSize > mono.length) return 0;

  let energy = 0;
  for (let i = 0; i < frameSize; i++) {
    const s = mono[startIdx + i];
    energy += s * s;
  }
  const rms = Math.sqrt(energy / frameSize);
  if (rms < 0.012) return 0;

  const minLag = Math.max(2, Math.floor(sampleRate / maxFreq));
  const maxLag = Math.min(Math.floor(frameSize * 0.5), Math.floor(sampleRate / minFreq));
  if (maxLag <= minLag) return 0;

  const diffLen = maxLag + 1;
  const diff = new Float32Array(diffLen);
  const winLen = frameSize - maxLag;

  // Difference function d(tau)
  for (let tau = minLag; tau <= maxLag; tau++) {
    let sum = 0;
    for (let i = 0; i < winLen; i++) {
      const d = mono[startIdx + i] - mono[startIdx + i + tau];
      sum += d * d;
    }
    diff[tau] = sum;
  }

  // Cumulative mean normalized difference d'(tau)
  let runningSum = 0;
  let bestTau = -1;
  let minVal = Infinity;
  const threshold = 0.16;

  for (let tau = 1; tau <= maxLag; tau++) {
    runningSum += diff[tau];
    if (tau < minLag) continue;
    const cmnd = runningSum > 0 ? (diff[tau] * tau) / runningSum : 1;
    if (cmnd < minVal) {
      minVal = cmnd;
      bestTau = tau;
    }
    if (cmnd < threshold) {
      // Find local minimum immediately after crossing threshold
      let localTau = tau;
      let localMin = cmnd;
      while (localTau + 1 <= maxLag) {
        const nextTau = localTau + 1;
        runningSum += diff[nextTau];
        const nextCmnd = runningSum > 0 ? (diff[nextTau] * nextTau) / runningSum : 1;
        if (nextCmnd < localMin) {
          localMin = nextCmnd;
          localTau = nextTau;
        } else {
          bestTau = localTau;
          minVal = localMin;
          break;
        }
      }
      bestTau = localTau;
      minVal = localMin;
      break;
    }
  }

  if (bestTau < minLag || minVal > 0.35) return 0;

  return sampleRate / bestTau;
}

/**
 * Applies duration-preserving, scale-quantized AutoTune using Hann-windowed
 * dual-tap granular pitch shifting driven by a smoothed pitch ratio curve.
 */
function processAutoTuneBuffer(
  source: AudioBuffer,
  root: number,
  scaleId: NonNullable<TrackAutoTuneConfig['scaleId']>,
  retuneSpeed: number,
  targetCtx: BaseAudioContext
): AudioBuffer {
  const sr = source.sampleRate;
  const length = source.length;
  const channels = source.numberOfChannels;

  // Build mono analysis signal
  const mono = new Float32Array(length);
  for (let ch = 0; ch < channels; ch++) {
    const data = source.getChannelData(ch);
    for (let i = 0; i < length; i++) {
      mono[i] += data[i] / channels;
    }
  }

  const analysisFrame = Math.min(2048, Math.max(512, Math.floor(sr * 0.042)));
  const hop = Math.max(128, Math.floor(analysisFrame / 4));
  const numFrames = Math.max(1, Math.ceil(length / hop));
  const ratioPerFrame = new Float32Array(numFrames);

  const speed01 = Math.max(0, Math.min(1, retuneSpeed));
  // Higher retuneSpeed => faster snap toward target pitch
  const smoothAlpha = 0.08 + speed01 * 0.87;
  let currentRatio = 1.0;

  for (let f = 0; f < numFrames; f++) {
    const center = f * hop;
    const start = Math.max(0, Math.min(length - analysisFrame, center - Math.floor(analysisFrame / 2)));
    const hz = detectPitchHz(mono, start, analysisFrame, sr);

    let targetRatio = 1.0;
    if (hz > 0) {
      const midi = 69 + 12 * Math.log2(hz / 440);
      const snappedMidi = quantizeMidiPitchToScale(midi, root, scaleId);
      const semitoneDiff = Math.max(-7, Math.min(7, snappedMidi - midi));
      targetRatio = Math.pow(2, semitoneDiff / 12);
    }

    // Return gently toward 1.0 during unvoiced consonants/silence
    const alpha = hz > 0 ? smoothAlpha : 0.25;
    currentRatio += (targetRatio - currentRatio) * alpha;
    ratioPerFrame[f] = currentRatio;
  }

  const out = targetCtx.createBuffer(channels, length, sr);

  // Dual-tap granular delay shifter (exact duration preservation, zero phase jump clicks)
  const grainSec = 0.048; // 48ms grain window (good vocal pitch fidelity)
  const grainLen = Math.max(256, Math.floor(sr * grainSec));
  const halfGrain = grainLen * 0.5;
  const phaseOffset = new Float32Array(length);
  const invGrainLen = 1 / grainLen;

  // Precompute sample-wise phase pointer for dual-tap overlap-add
  let phaseA = 0;
  for (let i = 0; i < length; i++) {
    const fIdx = Math.min(numFrames - 1, Math.floor(i / hop));
    const ratio = ratioPerFrame[fIdx];
    const rateDelta = (1 - ratio) * invGrainLen;
    phaseA += rateDelta;
    if (phaseA >= 1) phaseA -= 1;
    if (phaseA < 0) phaseA += 1;
    phaseOffset[i] = phaseA;
  }

  const readLinear = (data: Float32Array, pos: number): number => {
    if (pos <= 0) return data[0];
    if (pos >= length - 1) return data[length - 1];
    const i0 = Math.floor(pos);
    const frac = pos - i0;
    return data[i0] + (data[i0 + 1] - data[i0]) * frac;
  };

  for (let ch = 0; ch < channels; ch++) {
    const inData = source.getChannelData(ch);
    const outData = out.getChannelData(ch);

    for (let i = 0; i < length; i++) {
      const fIdx = Math.min(numFrames - 1, Math.floor(i / hop));
      const ratio = ratioPerFrame[fIdx];

      // Bypass cleanly when shift is negligible
      if (Math.abs(ratio - 1) < 0.002) {
        outData[i] = inData[i];
        continue;
      }

      const pA = phaseOffset[i];
      const pB = pA >= 0.5 ? pA - 0.5 : pA + 0.5;

      // Hann windows sum identically to 1.0 when shifted by 0.5 cycle
      const wA = 0.5 - 0.5 * Math.cos(2 * Math.PI * pA);
      const wB = 1 - wA;

      const delayA = (pA - 0.5) * halfGrain;
      const delayB = (pB - 0.5) * halfGrain;

      const sA = readLinear(inData, i - delayA);
      const sB = readLinear(inData, i - delayB);
      outData[i] = sA * wA + sB * wB;
    }
  }

  return out;
}

export function getAutoTunedBuffer(
  source: AudioBuffer,
  audioAssetId: string,
  config: TrackAutoTuneConfig | undefined,
  targetCtx: BaseAudioContext
): AudioBuffer {
  if (!config || !config.enabled || config.root === null || config.scaleId === null) {
    return source;
  }

  const speedBucket = Math.round(Math.max(0, Math.min(1, config.retuneSpeed)) * 20);
  const key = `${audioAssetId}:${config.root}:${config.scaleId}:${speedBucket}:${source.sampleRate}:${source.length}`;
  const cached = autoTuneCache.get(key);
  if (cached) return cached;

  const processed = processAutoTuneBuffer(source, config.root, config.scaleId, config.retuneSpeed, targetCtx);
  if (autoTuneCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = autoTuneCache.keys().next().value;
    if (oldestKey !== undefined) {
      autoTuneCache.delete(oldestKey);
    }
  }
  autoTuneCache.set(key, processed);
  return processed;
}
