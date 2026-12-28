const MAX_STRETCH_CACHE = 24;
const stretchedBufferCache = new Map<string, AudioBuffer>();

/**
 * Estimates the most musically plausible original BPM for an audio sample based on its duration.
 * Evaluates standard bar lengths (0.5, 1, 2, 4, 8, 16, 32 bars in 4/4) to find an implied tempo
 * in the standard 75–160 BPM pocket.
 */
export function estimateSourceBpmFromDuration(durationSec: number, projectBpm = 120): number {
  const dur = Math.max(0.15, durationSec);
  const candidateBars = [0.5, 1, 2, 4, 8, 16, 32];
  let bestBpm = Math.round(projectBpm);
  let bestScore = Infinity;

  for (const bars of candidateBars) {
    const impliedBpm = (bars * 4 * 60) / dur;
    if (impliedBpm < 60 || impliedBpm > 200) continue;
    // Prefer tempos inside 80..155 BPM and closer to project BPM
    const rangePenalty = impliedBpm >= 80 && impliedBpm <= 155 ? 0 : 45;
    const score = Math.abs(impliedBpm - projectBpm) + rangePenalty;
    if (score < bestScore) {
      bestScore = score;
      bestBpm = Math.round(impliedBpm);
    }
  }

  return Math.max(40, Math.min(240, bestBpm));
}

/**
 * Applies pitch-preserving time stretch / compression using stereo Waveform-Similarity
 * Overlap-Add (WSOLA) with Hann crossfade windows.
 * `tempoScale > 1` plays faster (shorter output buffer), `< 1` plays slower (longer output buffer).
 */
function processWsolaTimeStretch(
  source: AudioBuffer,
  tempoScale: number,
  targetCtx: BaseAudioContext
): AudioBuffer {
  const safeScale = Math.max(0.25, Math.min(4.0, tempoScale));
  const sr = source.sampleRate;
  const numChannels = source.numberOfChannels;
  const inLen = source.length;
  const outLen = Math.max(1, Math.round(inLen / safeScale));

  const outBuf = targetCtx.createBuffer(numChannels, outLen, sr);
  if (inLen < 256 || Math.abs(safeScale - 1) < 0.004) {
    for (let ch = 0; ch < numChannels; ch++) {
      const dst = outBuf.getChannelData(ch);
      const src = source.getChannelData(ch);
      dst.set(src.subarray(0, Math.min(dst.length, src.length)));
    }
    return outBuf;
  }

  // Build mono mix for waveform-similarity search so stereo channels stay phase-locked
  const mono = new Float32Array(inLen);
  for (let ch = 0; ch < numChannels; ch++) {
    const data = source.getChannelData(ch);
    const weight = 1 / numChannels;
    for (let i = 0; i < inLen; i++) {
      mono[i] += data[i] * weight;
    }
  }

  // 52ms window with 50% Hann overlap (COLA-exact sum = 1.0)
  let winSize = Math.round(sr * 0.052);
  if (winSize % 2 !== 0) winSize += 1;
  winSize = Math.max(512, Math.min(4096, winSize));
  const hopOut = winSize >> 1;
  const searchRadius = Math.min(hopOut, Math.round(sr * 0.014));

  const hann = new Float32Array(winSize);
  for (let i = 0; i < winSize; i++) {
    hann[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / winSize));
  }

  const outChannels: Float32Array[] = [];
  for (let ch = 0; ch < numChannels; ch++) {
    outChannels.push(outBuf.getChannelData(ch));
  }
  const weightSum = new Float32Array(outLen);

  // Place first frame directly at 0
  let prevInEnd = Math.min(inLen, hopOut);
  {
    const copyLen = Math.min(winSize, inLen, outLen);
    for (let i = 0; i < copyLen; i++) {
      const w = hann[i];
      weightSum[i] += w;
      for (let ch = 0; ch < numChannels; ch++) {
        outChannels[ch][i] += source.getChannelData(ch)[i] * w;
      }
    }
  }

  // Subsequent overlap-add frames anchored by cross-correlation over first half of window
  const corrStep = 4;
  for (let outPos = hopOut; outPos < outLen; outPos += hopOut) {
    const idealInPos = Math.round(outPos * safeScale);
    const naturalPos = prevInEnd;

    let bestInPos = Math.max(0, Math.min(inLen - winSize, idealInPos));
    let bestScore = -Infinity;

    if (inLen > winSize + searchRadius) {
      const lo = Math.max(0, idealInPos - searchRadius);
      const hi = Math.min(inLen - winSize, idealInPos + searchRadius);

      for (let cand = lo; cand <= hi; cand += 2) {
        let dot = 0;
        let energy = 1e-8;
        const maxK = Math.min(hopOut, inLen - Math.max(cand, naturalPos));
        for (let k = 0; k < maxK; k += corrStep) {
          const ref = naturalPos + k < inLen ? mono[naturalPos + k] : 0;
          const cur = mono[cand + k];
          dot += ref * cur;
          energy += cur * cur + ref * ref;
        }
        const sim = dot / Math.sqrt(energy);
        if (sim > bestScore) {
          bestScore = sim;
          bestInPos = cand;
        }
      }
    }

    const frameLen = Math.min(winSize, inLen - bestInPos, outLen - outPos);
    for (let i = 0; i < frameLen; i++) {
      const w = hann[i];
      weightSum[outPos + i] += w;
      for (let ch = 0; ch < numChannels; ch++) {
        outChannels[ch][outPos + i] += source.getChannelData(ch)[bestInPos + i] * w;
      }
    }
    prevInEnd = Math.min(inLen - 1, bestInPos + hopOut);
  }

  // Normalize COLA boundary tails
  for (let i = 0; i < outLen; i++) {
    const w = weightSum[i];
    if (w > 1e-4 && Math.abs(w - 1) > 1e-3) {
      const inv = 1 / w;
      for (let ch = 0; ch < numChannels; ch++) {
        outChannels[ch][i] *= inv;
      }
    }
  }

  return outBuf;
}

/**
 * Returns a cached pitch-preserved time-stretched AudioBuffer for the given `(assetId, tempoScale)`.
 */
export function getTimeStretchedBuffer(
  source: AudioBuffer,
  assetId: string,
  tempoScale: number,
  targetCtx: BaseAudioContext,
  variantKey = ''
): AudioBuffer {
  const safeScale = Math.max(0.25, Math.min(4.0, tempoScale));
  if (Math.abs(safeScale - 1) < 0.004) return source;

  const isOffline =
    typeof OfflineAudioContext !== 'undefined' && targetCtx instanceof OfflineAudioContext;
  const quantizedScale = Math.round(safeScale * 1000);
  const key = `${assetId}:${quantizedScale}:${source.sampleRate}:${variantKey}`;

  if (!isOffline) {
    const existing = stretchedBufferCache.get(key);
    if (existing && existing.sampleRate === targetCtx.sampleRate) {
      return existing;
    }
  }

  const processed = processWsolaTimeStretch(source, quantizedScale / 1000, targetCtx);
  if (!isOffline) {
    if (stretchedBufferCache.size >= MAX_STRETCH_CACHE) {
      const firstKey = stretchedBufferCache.keys().next().value;
      if (firstKey !== undefined) stretchedBufferCache.delete(firstKey);
    }
    stretchedBufferCache.set(key, processed);
  }
  return processed;
}
