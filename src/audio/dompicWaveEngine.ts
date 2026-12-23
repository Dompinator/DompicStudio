import {
  DompicEqBandType,
  DompicFilterParams,
  DompicFxParams,
  DompicLfoParams,
  DompicModSourceId,
  DompicModTargetId,
  DompicOscParams,
  DompicWaveParams,
  evaluateLfoCurve,
  tempoToSeconds,
} from '../types/dompicWave';
import { midiToFrequency } from '../utils/music';

export interface ActiveDompicVoice {
  stop: (immediate?: boolean) => void;
  endTime: number;
}

const WAVETABLE_STEPS = 65; // 0..64 inclusive
const HARMONICS = 64;

const wavetableCache = new WeakMap<BaseAudioContext, PeriodicWave[]>();
const customWaveCache = new WeakMap<BaseAudioContext, Map<string, PeriodicWave>>();
const driveCurveCache = new Map<number, Float32Array<ArrayBuffer>>();

function buildBasicShapeWave(ctx: BaseAudioContext, wtPos: number): PeriodicWave {
  const real = new Float32Array(HARMONICS + 1);
  const imag = new Float32Array(HARMONICS + 1);

  const w = Math.max(0, Math.min(1, wtPos));

  // Harmonic weights for 5 keyframes: 0 Sine, 0.25 Tri, 0.50 Saw, 0.75 Square, 1.00 Pulse (duty 0.22)
  const getHarmonicAmp = (n: number, frame: number): { r: number; i: number } => {
    if (frame === 0) {
      return { r: 0, i: n === 1 ? 1 : 0 };
    }
    if (frame === 1) {
      if (n % 2 === 0) return { r: 0, i: 0 };
      const k = (n - 1) / 2;
      const sign = k % 2 === 0 ? 1 : -1;
      return { r: 0, i: (sign * 8) / (Math.PI * Math.PI * n * n) };
    }
    if (frame === 2) {
      const sign = n % 2 === 0 ? -1 : 1;
      return { r: 0, i: (sign * 2) / (Math.PI * n) };
    }
    if (frame === 3) {
      if (n % 2 === 0) return { r: 0, i: 0 };
      return { r: 0, i: 4 / (Math.PI * n) };
    }
    const d = 0.22;
    const amp = (2 / (Math.PI * n)) * Math.sin(Math.PI * n * d);
    return { r: amp, i: amp * 0.35 };
  };

  const scaled = w * 4;
  const lo = Math.min(3, Math.floor(scaled));
  const hi = lo + 1;
  const frac = scaled - lo;

  for (let n = 1; n <= HARMONICS; n++) {
    const a = getHarmonicAmp(n, lo);
    const b = getHarmonicAmp(n, hi);
    const rolloff = Math.cos((n / (HARMONICS + 2)) * (Math.PI * 0.48));
    real[n] = (a.r * (1 - frac) + b.r * frac) * rolloff;
    imag[n] = (a.i * (1 - frac) + b.i * frac) * rolloff;
  }

  return ctx.createPeriodicWave(real, imag, { disableNormalization: false });
}

function getBasicShapeWaveForPos(ctx: BaseAudioContext, wtPos: number): PeriodicWave {
  let bank = wavetableCache.get(ctx);
  if (!bank) {
    bank = new Array<PeriodicWave>(WAVETABLE_STEPS);
    wavetableCache.set(ctx, bank);
  }
  const idx = Math.max(0, Math.min(WAVETABLE_STEPS - 1, Math.round(wtPos * (WAVETABLE_STEPS - 1))));
  let wave = bank[idx];
  if (!wave) {
    wave = buildBasicShapeWave(ctx, idx / (WAVETABLE_STEPS - 1));
    bank[idx] = wave;
  }
  return wave;
}

function getCustomPeriodicWave(ctx: BaseAudioContext, samples: number[]): PeriodicWave {
  const key = samples.map((s) => Math.round(s * 200)).join(',');
  let cache = customWaveCache.get(ctx);
  if (!cache) {
    cache = new Map();
    customWaveCache.set(ctx, cache);
  }
  const existing = cache.get(key);
  if (existing) return existing;

  const nLen = samples.length;
  const maxHarm = Math.min(HARMONICS, Math.floor(nLen / 2));
  const real = new Float32Array(maxHarm + 1);
  const imag = new Float32Array(maxHarm + 1);

  for (let k = 1; k <= maxHarm; k++) {
    let re = 0;
    let im = 0;
    for (let i = 0; i < nLen; i++) {
      const angle = (2 * Math.PI * k * i) / nLen;
      const v = samples[i] ?? 0;
      re += v * Math.cos(angle);
      im -= v * Math.sin(angle);
    }
    const rolloff = Math.cos((k / (maxHarm + 2)) * (Math.PI * 0.45));
    real[k] = ((2 * re) / nLen) * rolloff;
    imag[k] = ((-2 * im) / nLen) * rolloff;
  }

  const wave = ctx.createPeriodicWave(real, imag, { disableNormalization: false });
  if (cache.size > 48) {
    const firstKey = cache.keys().next().value;
    if (firstKey !== undefined) cache.delete(firstKey);
  }
  cache.set(key, wave);
  return wave;
}

function getOscPeriodicWave(ctx: BaseAudioContext, osc: DompicOscParams, effWt: number): PeriodicWave {
  if (osc.customWave && osc.customWave.length >= 16) {
    return getCustomPeriodicWave(ctx, osc.customWave);
  }
  if (osc.wavetableId === 'init') {
    return getBasicShapeWaveForPos(ctx, 0.5);
  }
  return getBasicShapeWaveForPos(ctx, effWt);
}

function getDriveCurve(amount: number): Float32Array<ArrayBuffer> {
  const key = Math.round(Math.max(0, Math.min(1, amount)) * 50);
  const existing = driveCurveCache.get(key);
  if (existing) return existing;

  const samples = 512;
  const curve = new Float32Array(new ArrayBuffer(samples * 4));
  const drive = 1 + (key / 50) * 14;
  const norm = Math.tanh(drive);
  for (let i = 0; i < samples; i++) {
    const x = (i * 2) / (samples - 1) - 1;
    curve[i] = norm > 0.001 ? Math.tanh(x * drive) / norm : x;
  }
  driveCurveCache.set(key, curve);
  return curve;
}

function createLfoCycleBuffer(ctx: BaseAudioContext, lfo: DompicLfoParams): AudioBuffer {
  const len = 128;
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) {
    data[i] = evaluateLfoCurve(lfo.points, i / len);
  }
  const passes = Math.round(Math.max(0, Math.min(1, lfo.smooth)) * 8);
  for (let p = 0; p < passes; p++) {
    for (let i = 0; i < len; i++) {
      const prev = data[(i - 1 + len) % len];
      const cur = data[i];
      const next = data[(i + 1) % len];
      data[i] = (prev + cur * 2 + next) * 0.25;
    }
  }
  return buf;
}

function createDompicReverbIR(
  ctx: BaseAudioContext,
  size: number,
  decaySec: number,
  damping: number
): AudioBuffer {
  const safeDur = Math.max(0.25, Math.min(5.5, decaySec * (0.55 + size * 0.7)));
  const length = Math.floor(ctx.sampleRate * safeDur);
  const impulse = ctx.createBuffer(2, length, ctx.sampleRate);
  const lpAlpha = 0.06 + (1 - Math.max(0, Math.min(1, damping))) * 0.42;
  const decayPower = 2.0 + (1 - Math.max(0, Math.min(1, size))) * 2.4;

  for (let ch = 0; ch < 2; ch++) {
    const data = impulse.getChannelData(ch);
    let prev = 0;
    for (let i = 0; i < length; i++) {
      const t = i / length;
      const env = Math.pow(1 - t, decayPower);
      const white = Math.random() * 2 - 1;
      prev = prev + lpAlpha * (white - prev);
      data[i] = prev * env * 0.36;
    }
  }
  return impulse;
}

function mapEqBandType(t: DompicEqBandType): BiquadFilterType {
  switch (t) {
    case 'lowshelf':
      return 'lowshelf';
    case 'highshelf':
      return 'highshelf';
    case 'highpass':
      return 'highpass';
    case 'lowpass':
      return 'lowpass';
    case 'peaking':
    default:
      return 'peaking';
  }
}

export class DompicWaveFxBus {
  readonly input: GainNode;
  readonly analyser: AnalyserNode | null;
  private readonly ctx: BaseAudioContext;

  // 6-Band Parametric EQ stage
  private readonly eqBands: BiquadFilterNode[];
  private readonly eqWet: GainNode;
  private readonly eqDry: GainNode;
  private readonly eqSum: GainNode;

  // Compressor stage
  private readonly comp: DynamicsCompressorNode;
  private readonly compMakeup: GainNode;
  private readonly compWet: GainNode;
  private readonly compDry: GainNode;
  private readonly compSum: GainNode;

  // Delay stage (stereo ping-pong)
  private readonly delayDry: GainNode;
  private readonly delayWet: GainNode;
  private readonly delaySplitter: ChannelSplitterNode;
  private readonly delayL: DelayNode;
  private readonly delayR: DelayNode;
  private readonly delayFbL: GainNode;
  private readonly delayFbR: GainNode;
  private readonly delayCrossLtoR: GainNode;
  private readonly delayCrossRtoL: GainNode;
  private readonly delayFilter: BiquadFilterNode;
  private readonly delayMerger: ChannelMergerNode;
  private readonly delaySum: GainNode;

  // Reverb stage
  private readonly revDry: GainNode;
  private readonly revWet: GainNode;
  private readonly revLowCut: BiquadFilterNode;
  private readonly revConvolver: ConvolverNode;
  private readonly masterGain: GainNode;

  private lastIrSig = '';

  constructor(ctx: BaseAudioContext, destination: AudioNode, fx: DompicFxParams, bpm: number, masterLevel = 0.8) {
    this.ctx = ctx;
    this.input = ctx.createGain();
    this.input.gain.value = 1;

    // 1. 6-Band Parametric EQ (wet/dry bypassable so highpass/lowpass/Q bypasses cleanly)
    this.eqBands = Array.from({ length: 6 }, () => ctx.createBiquadFilter());
    this.eqWet = ctx.createGain();
    this.eqDry = ctx.createGain();
    this.eqSum = ctx.createGain();

    this.input.connect(this.eqDry);
    this.eqDry.connect(this.eqSum);

    this.input.connect(this.eqBands[0]);
    for (let i = 0; i < this.eqBands.length - 1; i++) {
      this.eqBands[i].connect(this.eqBands[i + 1]);
    }
    this.eqBands[this.eqBands.length - 1].connect(this.eqWet);
    this.eqWet.connect(this.eqSum);

    // 2. Compressor (parallel wet/dry bypassable)
    this.comp = ctx.createDynamicsCompressor();
    this.compMakeup = ctx.createGain();
    this.compWet = ctx.createGain();
    this.compDry = ctx.createGain();
    this.compSum = ctx.createGain();

    this.eqSum.connect(this.compDry);
    this.eqSum.connect(this.comp);
    this.comp.connect(this.compMakeup);
    this.compMakeup.connect(this.compWet);
    this.compDry.connect(this.compSum);
    this.compWet.connect(this.compSum);

    // 3. Stereo Delay (Ping-Pong or Parallel Stereo)
    this.delayDry = ctx.createGain();
    this.delayWet = ctx.createGain();
    this.delaySplitter = ctx.createChannelSplitter(2);
    this.delayL = ctx.createDelay(4.0);
    this.delayR = ctx.createDelay(4.0);
    this.delayFbL = ctx.createGain();
    this.delayFbR = ctx.createGain();
    this.delayCrossLtoR = ctx.createGain();
    this.delayCrossRtoL = ctx.createGain();
    this.delayFilter = ctx.createBiquadFilter();
    this.delayFilter.type = 'lowpass';
    this.delayMerger = ctx.createChannelMerger(2);
    this.delaySum = ctx.createGain();

    this.compSum.connect(this.delayDry);
    this.compSum.connect(this.delayFilter);
    this.delayFilter.connect(this.delaySplitter);

    this.delaySplitter.connect(this.delayL, 0);
    this.delaySplitter.connect(this.delayR, 1);

    this.delayL.connect(this.delayFbL);
    this.delayFbL.connect(this.delayL);
    this.delayR.connect(this.delayFbR);
    this.delayFbR.connect(this.delayR);

    this.delayL.connect(this.delayCrossLtoR);
    this.delayCrossLtoR.connect(this.delayR);
    this.delayR.connect(this.delayCrossRtoL);
    this.delayCrossRtoL.connect(this.delayL);

    this.delayL.connect(this.delayMerger, 0, 0);
    this.delayR.connect(this.delayMerger, 0, 1);
    this.delayMerger.connect(this.delayWet);

    this.delayDry.connect(this.delaySum);
    this.delayWet.connect(this.delaySum);

    // 4. Reverb + Master
    this.revDry = ctx.createGain();
    this.revWet = ctx.createGain();
    this.revLowCut = ctx.createBiquadFilter();
    this.revLowCut.type = 'highpass';
    this.revConvolver = ctx.createConvolver();
    this.masterGain = ctx.createGain();

    this.delaySum.connect(this.revDry);
    this.delaySum.connect(this.revLowCut);
    this.revLowCut.connect(this.revConvolver);
    this.revConvolver.connect(this.revWet);

    this.revDry.connect(this.masterGain);
    this.revWet.connect(this.masterGain);
    if (typeof (ctx as AudioContext).destination !== 'undefined' && typeof ctx.createAnalyser === 'function') {
      this.analyser = ctx.createAnalyser();
      this.analyser.fftSize = 256;
      this.masterGain.connect(this.analyser);
      this.analyser.connect(destination);
    } else {
      this.analyser = null;
      this.masterGain.connect(destination);
    }

    this.update(fx, bpm, masterLevel, true);
  }

  update(fx: DompicFxParams, bpm: number, masterLevel: number, immediate = false): void {
    const now = this.ctx.currentTime;
    const setVal = (param: AudioParam, val: number) => {
      if (immediate) {
        param.setValueAtTime(val, now);
      } else {
        param.setTargetAtTime(val, now, 0.015);
      }
    };

    const inChain = (id: 'eq' | 'compressor' | 'delay' | 'reverb') =>
      Array.isArray(fx.chain) ? fx.chain.includes(id) : true;

    // 1. 6-Band Parametric EQ (all 6 dots have freq, gain, Q/resonance & filter type)
    const eqOn = inChain('eq') && fx.eq.enabled;
    fx.eq.bands.forEach((band, idx) => {
      const node = this.eqBands[idx];
      if (!node) return;
      const targetType = mapEqBandType(band.type);
      if (node.type !== targetType) {
        node.type = targetType;
      }
      setVal(node.frequency, Math.max(20, Math.min(20000, band.freqHz)));
      setVal(node.Q, Math.max(0.25, Math.min(12, band.q)));
      setVal(node.gain, Math.max(-18, Math.min(18, band.gainDb)));
    });
    setVal(this.eqWet.gain, eqOn ? 1 : 0);
    setVal(this.eqDry.gain, eqOn ? 0 : 1);

    // 2. Compressor
    const compOn = inChain('compressor') && fx.compressor.enabled;
    setVal(this.comp.threshold, Math.max(-50, Math.min(0, fx.compressor.thresholdDb)));
    setVal(this.comp.ratio, Math.max(1, Math.min(20, fx.compressor.ratio)));
    setVal(this.comp.knee, 10);
    setVal(this.comp.attack, Math.max(0.001, Math.min(0.25, fx.compressor.attackMs / 1000)));
    setVal(this.comp.release, Math.max(0.01, Math.min(1, fx.compressor.releaseMs / 1000)));
    const makeupLin = Math.pow(10, Math.max(-12, Math.min(24, fx.compressor.gainDb)) / 20);
    setVal(this.compMakeup.gain, makeupLin);
    setVal(this.compWet.gain, compOn ? 1 : 0);
    setVal(this.compDry.gain, compOn ? 0 : 1);

    // 3. Delay
    const delayOn = inChain('delay') && fx.delay.enabled;
    const baseDelaySec = Math.max(0.02, Math.min(2.0, tempoToSeconds(fx.delay.tempo, bpm)));
    const fb = Math.max(0, Math.min(0.88, fx.delay.feedback));
    setVal(this.delayL.delayTime, baseDelaySec);
    setVal(this.delayR.delayTime, fx.delay.pingPong ? baseDelaySec * 1.5 : baseDelaySec);
    setVal(this.delayFilter.frequency, Math.max(250, Math.min(18000, fx.delay.cutoffHz)));
    if (fx.delay.pingPong) {
      setVal(this.delayFbL.gain, 0);
      setVal(this.delayFbR.gain, 0);
      setVal(this.delayCrossLtoR.gain, fb);
      setVal(this.delayCrossRtoL.gain, fb);
    } else {
      setVal(this.delayFbL.gain, fb);
      setVal(this.delayFbR.gain, fb);
      setVal(this.delayCrossLtoR.gain, 0);
      setVal(this.delayCrossRtoL.gain, 0);
    }
    const dMix = delayOn ? Math.max(0, Math.min(1, fx.delay.mix)) : 0;
    setVal(this.delayDry.gain, 1 - dMix * 0.35);
    setVal(this.delayWet.gain, dMix);

    // 4. Reverb
    const revOn = inChain('reverb') && fx.reverb.enabled;
    const irSig = `${fx.reverb.size.toFixed(2)}:${fx.reverb.decaySec.toFixed(2)}:${fx.reverb.damping.toFixed(2)}`;
    if (irSig !== this.lastIrSig) {
      this.lastIrSig = irSig;
      this.revConvolver.buffer = createDompicReverbIR(
        this.ctx,
        fx.reverb.size,
        fx.reverb.decaySec,
        fx.reverb.damping
      );
    }
    setVal(this.revLowCut.frequency, Math.max(20, Math.min(1000, fx.reverb.lowCutHz)));
    const rMix = revOn ? Math.max(0, Math.min(1, fx.reverb.mix)) : 0;
    setVal(this.revDry.gain, 1 - rMix * 0.32);
    setVal(this.revWet.gain, rMix * 0.9);

    setVal(this.masterGain.gain, Math.max(0, Math.min(1.2, masterLevel)));
  }

  disconnect(): void {
    try {
      this.input.disconnect();
      this.masterGain.disconnect();
    } catch {
      // Ignore
    }
  }
}

function computeScalarMod(
  params: DompicWaveParams,
  target: DompicModTargetId
): number {
  let delta = 0;
  for (const mod of params.mods) {
    if (mod.target !== target) continue;
    if (mod.source.startsWith('macro')) {
      const idx = Number(mod.source.replace('macro', '')) - 1;
      const macroVal = params.macros[idx]?.value ?? 0;
      delta += macroVal * mod.amount;
    }
  }
  return delta;
}

function applyBiquadFilterType(node: BiquadFilterNode, type: DompicFilterParams['type']): void {
  switch (type) {
    case 'analog12':
    case 'analog24':
      node.type = 'lowpass';
      break;
    case 'notchBlend':
      node.type = 'notch';
      break;
    case 'bandpass':
      node.type = 'bandpass';
      break;
    case 'highpass':
      node.type = 'highpass';
      break;
  }
}

function buildFilterStage(
  ctx: BaseAudioContext,
  f: DompicFilterParams,
  pitch: number,
  params: DompicWaveParams,
  filterIdx: 0 | 1,
  startTime: number
): {
  input: AudioNode;
  output: AudioNode;
  cutoffTargets: AudioParam[];
  resTargets: AudioParam[];
  nodes: AudioNode[];
} {
  const input = ctx.createGain();
  const output = ctx.createGain();
  const nodes: AudioNode[] = [input, output];
  const cutoffTargets: AudioParam[] = [];
  const resTargets: AudioParam[] = [];

  if (!f.enabled) {
    input.connect(output);
    return { input, output, cutoffTargets, resTargets, nodes };
  }

  const targetPrefix = filterIdx === 0 ? 'filter1' : 'filter2';
  const cutoffMod = computeScalarMod(params, `${targetPrefix}.cutoff` as DompicModTargetId);
  const resMod = computeScalarMod(params, `${targetPrefix}.resonance` as DompicModTargetId);
  const driveMod = computeScalarMod(params, `${targetPrefix}.drive` as DompicModTargetId);
  const mixMod = computeScalarMod(params, `${targetPrefix}.mix` as DompicModTargetId);

  const keyShift = Math.pow(2, ((pitch - 60) * f.keyTrack) / 12);
  const baseLog = Math.log2(Math.max(20, Math.min(20000, f.cutoffHz)));
  const modLog = Math.max(Math.log2(20), Math.min(Math.log2(20000), baseLog + cutoffMod * 6));
  const effCutoff = Math.max(20, Math.min(20000, Math.pow(2, modLog) * keyShift));

  const effRes = Math.max(0, Math.min(1, f.resonance + resMod));
  const qVal = 0.5 + effRes * 14;
  const effDrive = Math.max(0, Math.min(1, f.drive + driveMod));
  const effMix = Math.max(0, Math.min(1, f.mix + mixMod));

  const wet = ctx.createGain();
  wet.gain.value = effMix;
  const dry = ctx.createGain();
  dry.gain.value = 1 - effMix;
  nodes.push(wet, dry);

  input.connect(dry);
  dry.connect(output);

  let chainNode: AudioNode = input;
  if (effDrive > 0.01) {
    const shaper = ctx.createWaveShaper();
    shaper.curve = getDriveCurve(effDrive);
    shaper.oversample = '2x';
    nodes.push(shaper);
    chainNode.connect(shaper);
    chainNode = shaper;
  }

  const biquad1 = ctx.createBiquadFilter();
  applyBiquadFilterType(biquad1, f.type);
  biquad1.frequency.setValueAtTime(effCutoff, startTime);
  biquad1.Q.setValueAtTime(f.type === 'analog24' ? qVal * 0.68 : qVal, startTime);
  nodes.push(biquad1);
  cutoffTargets.push(biquad1.frequency);
  resTargets.push(biquad1.Q);
  chainNode.connect(biquad1);
  chainNode = biquad1;

  if (f.type === 'analog24') {
    const biquad2 = ctx.createBiquadFilter();
    biquad2.type = 'lowpass';
    biquad2.frequency.setValueAtTime(effCutoff, startTime);
    biquad2.Q.setValueAtTime(qVal * 0.68, startTime);
    nodes.push(biquad2);
    cutoffTargets.push(biquad2.frequency);
    resTargets.push(biquad2.Q);
    chainNode.connect(biquad2);
    chainNode = biquad2;
  }

  chainNode.connect(wet);
  wet.connect(output);

  return { input, output, cutoffTargets, resTargets, nodes };
}

export function spawnDompicWaveVoice(
  ctx: BaseAudioContext,
  destination: AudioNode,
  params: DompicWaveParams,
  bpm: number,
  pitch: number,
  velocity: number,
  trackVolume: number,
  scheduledStart?: number,
  scheduledDuration?: number
): ActiveDompicVoice {
  const startTime = scheduledStart ?? ctx.currentTime;
  const hasEnabledOsc = params.oscillators.some((o) => o.enabled && o.level > 0.001);
  if (!hasEnabledOsc) {
    return { endTime: startTime + 0.05, stop: () => {} };
  }
  const velNorm = Math.max(0.08, Math.min(1, velocity / 127));
  const velScaled = 1 - params.velTrack * (1 - velNorm);
  const voiceAmp = Math.max(0.01, velScaled * trackVolume * 0.24);

  const envGain = ctx.createGain();
  const env = params.env1;
  const delay = Math.max(0, Math.min(2, env.delay));
  const attack = Math.max(0.003, Math.min(4, env.attack));
  const hold = Math.max(0, Math.min(2, env.hold));
  const decay = Math.max(0.01, Math.min(5, env.decay));
  const sustain = Math.max(0.0001, Math.min(1, env.sustain));
  const release = Math.max(0.012, Math.min(5, env.release));

  const atkStart = startTime + delay;
  const peakTime = atkStart + attack;
  const decayStart = peakTime + hold;
  const sustainLevel = Math.max(0.0002, voiceAmp * sustain);

  envGain.gain.setValueAtTime(0.0001, startTime);
  if (delay > 0.001) {
    envGain.gain.setValueAtTime(0.0001, atkStart);
  }
  envGain.gain.linearRampToValueAtTime(voiceAmp, peakTime);
  if (hold > 0.001) {
    envGain.gain.setValueAtTime(voiceAmp, decayStart);
  }
  envGain.gain.exponentialRampToValueAtTime(sustainLevel, decayStart + decay);

  // Build Filter 1 & Filter 2 stages
  const f1Stage = buildFilterStage(ctx, params.filters[0], pitch, params, 0, startTime);
  const f2Stage = buildFilterStage(ctx, params.filters[1], pitch, params, 1, startTime);

  const directSum = ctx.createGain();
  directSum.gain.value = 1;

  f1Stage.output.connect(envGain);
  f2Stage.output.connect(envGain);
  directSum.connect(envGain);
  envGain.connect(destination);

  const nodesToCleanup: AudioNode[] = [
    envGain,
    directSum,
    ...f1Stage.nodes,
    ...f2Stage.nodes,
  ];
  const oscStoppers: OscillatorNode[] = [];
  const bufStoppers: AudioBufferSourceNode[] = [];

  const oscDetuneParams: [AudioParam[], AudioParam[], AudioParam[]] = [[], [], []];
  const oscGainParams: [AudioParam[], AudioParam[], AudioParam[]] = [[], [], []];
  const oscPanParams: [AudioParam[], AudioParam[], AudioParam[]] = [[], [], []];

  // Spawn Oscillators 1..3
  params.oscillators.forEach((oscCfg: DompicOscParams, oscIdx: number) => {
    if (!oscCfg.enabled) return;
    const prefix = `osc${oscIdx + 1}` as 'osc1' | 'osc2' | 'osc3';
    const levelMod = computeScalarMod(params, `${prefix}.level` as DompicModTargetId);
    const panMod = computeScalarMod(params, `${prefix}.pan` as DompicModTargetId);
    const wtMod = computeScalarMod(params, `${prefix}.wtPos` as DompicModTargetId);
    const detuneMod = computeScalarMod(params, `${prefix}.unisonDetune` as DompicModTargetId);

    const effLevel = Math.max(0, Math.min(1, oscCfg.level + levelMod));
    if (effLevel <= 0.001) return;

    const effPan = Math.max(-1, Math.min(1, oscCfg.pan + panMod));
    const effWt = Math.max(0, Math.min(1, oscCfg.wtPos + wtMod));
    const effDetune = Math.max(0, Math.min(1, oscCfg.unisonDetune + detuneMod));
    const voicesCount = Math.max(1, Math.min(8, Math.round(oscCfg.unisonVoices)));

    const wave = getOscPeriodicWave(ctx, oscCfg, effWt);
    const freq = midiToFrequency(pitch + oscCfg.pitchSemis) * Math.pow(2, oscCfg.fineCents / 1200);
    const maxSpreadCents = effDetune * 48;
    const voiceGainVal = effLevel / Math.sqrt(voicesCount);

    const oscBus = ctx.createGain();
    oscBus.gain.value = voiceGainVal;
    nodesToCleanup.push(oscBus);
    oscGainParams[oscIdx].push(oscBus.gain);

    let routedToSomething = false;
    const wantsF1 =
      params.filters[0].enabled &&
      (oscCfg.destination === 'filter1' ||
        oscCfg.destination === 'filter1+2' ||
        (oscIdx === 0 && params.filters[0].routeOsc1) ||
        (oscIdx === 1 && params.filters[0].routeOsc2) ||
        (oscIdx === 2 && params.filters[0].routeOsc3));
    const wantsF2 =
      params.filters[1].enabled &&
      (oscCfg.destination === 'filter2' ||
        oscCfg.destination === 'filter1+2' ||
        (oscIdx === 0 && params.filters[1].routeOsc1) ||
        (oscIdx === 1 && params.filters[1].routeOsc2) ||
        (oscIdx === 2 && params.filters[1].routeOsc3));

    if (wantsF1) {
      oscBus.connect(f1Stage.input);
      routedToSomething = true;
    }
    if (wantsF2) {
      oscBus.connect(f2Stage.input);
      routedToSomething = true;
    }
    if (!routedToSomething || oscCfg.destination === 'effects' || oscCfg.destination === 'direct') {
      oscBus.connect(directSum);
    }

    for (let v = 0; v < voicesCount; v++) {
      const normIdx = voicesCount === 1 ? 0 : (v / (voicesCount - 1)) * 2 - 1;
      const osc = ctx.createOscillator();
      osc.setPeriodicWave(wave);
      osc.frequency.setValueAtTime(freq, startTime);
      osc.detune.setValueAtTime(normIdx * maxSpreadCents, startTime);
      oscDetuneParams[oscIdx].push(osc.detune);

      const panner = ctx.createStereoPanner();
      const spreadPan = normIdx * params.spread * (voicesCount > 1 ? 0.85 : 0);
      panner.pan.setValueAtTime(Math.max(-1, Math.min(1, effPan + spreadPan)), startTime);
      oscPanParams[oscIdx].push(panner.pan);

      osc.connect(panner);
      panner.connect(oscBus);
      osc.start(startTime);

      oscStoppers.push(osc);
      nodesToCleanup.push(osc, panner);
    }
  });

  // Apply LFO 1..4 AudioParam modulations & Env 1 Cutoff modulations
  const lfoSourcesNeeded = new Map<DompicModSourceId, AudioBufferSourceNode>();
  for (const mod of params.mods) {
    if (Math.abs(mod.amount) < 0.002) continue;

    if (mod.source === 'env1') {
      if (mod.target === 'filter1.cutoff' || mod.target === 'filter2.cutoff') {
        const targets = mod.target === 'filter1.cutoff' ? f1Stage.cutoffTargets : f2Stage.cutoffTargets;
        for (const p of targets) {
          const baseHz = p.value;
          const peakHz = Math.max(25, Math.min(20000, baseHz * Math.pow(2, mod.amount * 4)));
          const susHz = Math.max(25, Math.min(20000, baseHz * Math.pow(2, mod.amount * 4 * env.sustain)));
          p.setValueAtTime(baseHz, startTime);
          p.linearRampToValueAtTime(peakHz, peakTime);
          p.exponentialRampToValueAtTime(Math.max(25, susHz), decayStart + decay);
        }
      }
      continue;
    }

    if (mod.source.startsWith('lfo')) {
      const lfoIdx = Number(mod.source.replace('lfo', '')) - 1;
      const lfoCfg = params.lfos[lfoIdx];
      if (!lfoCfg) continue;

      let src = lfoSourcesNeeded.get(mod.source);
      if (!src) {
        src = ctx.createBufferSource();
        src.buffer = createLfoCycleBuffer(ctx, lfoCfg);
        src.loop = lfoCfg.mode !== 'env';
        const periodSec = Math.max(0.05, tempoToSeconds(lfoCfg.tempo, bpm));
        src.playbackRate.setValueAtTime((src.buffer.length / ctx.sampleRate) / periodSec, startTime);
        src.start(startTime + Math.max(0, lfoCfg.delay));
        lfoSourcesNeeded.set(mod.source, src);
        bufStoppers.push(src);
        nodesToCleanup.push(src);
      }

      const routeLfoToParams = (audioParams: AudioParam[], scale: number) => {
        if (audioParams.length === 0) return;
        const g = ctx.createGain();
        g.gain.value = scale;
        src!.connect(g);
        audioParams.forEach((ap) => g.connect(ap));
        nodesToCleanup.push(g);
      };

      if (mod.target === 'filter1.cutoff') {
        routeLfoToParams(f1Stage.cutoffTargets, mod.amount * 4200);
      } else if (mod.target === 'filter2.cutoff') {
        routeLfoToParams(f2Stage.cutoffTargets, mod.amount * 4200);
      } else if (mod.target === 'filter1.resonance') {
        routeLfoToParams(f1Stage.resTargets, mod.amount * 8);
      } else if (mod.target === 'filter2.resonance') {
        routeLfoToParams(f2Stage.resTargets, mod.amount * 8);
      } else if (mod.target === 'osc1.level') {
        routeLfoToParams(oscGainParams[0], mod.amount * 0.45);
      } else if (mod.target === 'osc2.level') {
        routeLfoToParams(oscGainParams[1], mod.amount * 0.45);
      } else if (mod.target === 'osc3.level') {
        routeLfoToParams(oscGainParams[2], mod.amount * 0.45);
      } else if (mod.target === 'osc1.pan') {
        routeLfoToParams(oscPanParams[0], mod.amount);
      } else if (mod.target === 'osc2.pan') {
        routeLfoToParams(oscPanParams[1], mod.amount);
      } else if (mod.target === 'osc3.pan') {
        routeLfoToParams(oscPanParams[2], mod.amount);
      } else if (mod.target === 'osc1.unisonDetune' || mod.target === 'osc1.wtPos') {
        routeLfoToParams(oscDetuneParams[0], mod.amount * 35);
      } else if (mod.target === 'osc2.unisonDetune' || mod.target === 'osc2.wtPos') {
        routeLfoToParams(oscDetuneParams[1], mod.amount * 35);
      } else if (mod.target === 'osc3.unisonDetune' || mod.target === 'osc3.wtPos') {
        routeLfoToParams(oscDetuneParams[2], mod.amount * 35);
      }
    }
  }

  const cleanupAll = () => {
    for (const node of nodesToCleanup) {
      try {
        node.disconnect();
      } catch {
        // Ignore
      }
    }
  };

  if (oscStoppers.length > 0) {
    oscStoppers[0].onended = cleanupAll;
  }

  let endTime = startTime + 14;
  if (scheduledDuration !== undefined) {
    const noteOffTime = Math.max(peakTime + 0.01, startTime + scheduledDuration);
    const relEnd = noteOffTime + release;
    envGain.gain.setValueAtTime(Math.max(0.0002, sustainLevel), noteOffTime);
    envGain.gain.exponentialRampToValueAtTime(0.0001, relEnd);
    endTime = relEnd + 0.05;
    oscStoppers.forEach((o) => o.stop(endTime));
    bufStoppers.forEach((b) => b.stop(endTime));
  }

  let stopped = false;
  return {
    endTime,
    stop: (immediate = false) => {
      if (stopped) return;
      stopped = true;
      const now = ctx.currentTime;
      const rel = immediate ? 0.025 : release;
      try {
        envGain.gain.cancelScheduledValues(now);
        envGain.gain.setValueAtTime(Math.max(0.0002, envGain.gain.value || voiceAmp * 0.4), now);
        envGain.gain.exponentialRampToValueAtTime(0.0001, now + rel);
      } catch {
        // Ignore
      }
      const stopAt = now + rel + 0.04;
      oscStoppers.forEach((o) => {
        try {
          o.stop(stopAt);
        } catch {
          // Already stopped
        }
      });
      bufStoppers.forEach((b) => {
        try {
          b.stop(stopAt);
        } catch {
          // Already stopped
        }
      });
    },
  };
}
