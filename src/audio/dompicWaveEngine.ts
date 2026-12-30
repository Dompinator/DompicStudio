import {
  DompicEnvelopeParams,
  DompicEqBandType,
  DompicFilterParams,
  DompicFxId,
  DompicFxParams,
  DompicLfoParams,
  DompicModSourceId,
  DompicModTargetId,
  DompicOscParams,
  DompicRandParams,
  DompicUnisonStack,
  DompicWaveParams,
  applyWarpToPhase,
  computeFilterBlendWeights,
  createDefaultMultibandBands,
  evaluateBuiltinWavetableSample,
  evaluateCustomWaveSample,
  evaluateLfoCurve,
  getDefaultFilterBlend,
  isBlendableFilterType,
  resolveCompressorMode,
  tempoToSeconds,
} from '../types/dompicWave';
import { getCachedAudioBufferForContext } from './audioStore';
import { dompicModRuntime, evaluateRandAtPhase } from './dompicModRuntime';
import {
  DownsamplerHandle,
  createDownsamplerStage,
  getDistortionCurve,
  getGlueSaturationCurve,
  getUpwardPushCurve,
} from './dspHelpers';
import { CompressorTelemetry } from './trackFxEngine';
import { midiToFrequency } from '../utils/music';

export interface ActiveDompicVoice {
  stop: (immediate?: boolean) => void;
  endTime: number;
  glideToPitch?: (targetPitch: number, slideStartTime: number, slideEndTime: number) => void;
}

const HARMONICS = 64;

const waveCache = new WeakMap<BaseAudioContext, Map<string, PeriodicWave>>();
const noiseBufferCache = new WeakMap<BaseAudioContext, Map<string, AudioBuffer>>();
const driveCurveCache = new Map<number, Float32Array<ArrayBuffer>>();

function getNoiseBuffer(ctx: BaseAudioContext, kind: 'whiteNoise' | 'pinkNoise'): AudioBuffer {
  let cache = noiseBufferCache.get(ctx);
  if (!cache) {
    cache = new Map();
    noiseBufferCache.set(ctx, cache);
  }
  const existing = cache.get(kind);
  if (existing) return existing;

  const length = Math.floor(ctx.sampleRate * 2.0);
  const buf = ctx.createBuffer(2, length, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const data = buf.getChannelData(ch);
    if (kind === 'whiteNoise') {
      for (let i = 0; i < length; i++) {
        data[i] = (Math.random() * 2 - 1) * 0.52;
      }
    } else {
      // Paul Kellet pink noise filter
      let b0 = 0;
      let b1 = 0;
      let b2 = 0;
      let b3 = 0;
      let b4 = 0;
      let b5 = 0;
      let b6 = 0;
      for (let i = 0; i < length; i++) {
        const white = Math.random() * 2 - 1;
        b0 = 0.99886 * b0 + white * 0.0555179;
        b1 = 0.99332 * b1 + white * 0.0750759;
        b2 = 0.96900 * b2 + white * 0.1538520;
        b3 = 0.86650 * b3 + white * 0.3104856;
        b4 = 0.55000 * b4 + white * 0.5329522;
        b5 = -0.7616 * b5 - white * 0.0168980;
        data[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.09;
        b6 = white * 0.115926;
      }
    }
  }
  cache.set(kind, buf);
  return buf;
}

function buildPeriodicFromTimeSamples(ctx: BaseAudioContext, samples: Float32Array): PeriodicWave {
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

  return ctx.createPeriodicWave(real, imag, { disableNormalization: false });
}

function getOscPeriodicWave(
  ctx: BaseAudioContext,
  osc: DompicOscParams,
  effWt: number,
  effWarpAmt: number,
  phaseOverride?: number
): PeriodicWave {
  const wtBucket = Math.round(Math.max(0, Math.min(1, effWt)) * 48);
  const effectiveWarp =
    osc.warpMode === 'fmFromOsc2' ||
    osc.warpMode === 'fmFromOsc3' ||
    osc.warpMode === 'rmFromOsc2' ||
    osc.warpMode === 'rmFromOsc3'
      ? 'none'
      : osc.warpMode;
  const warpBucket = effectiveWarp === 'none' ? 0 : Math.round(Math.max(0, Math.min(1, effWarpAmt)) * 32);
  const effPhase = phaseOverride !== undefined ? ((phaseOverride % 1) + 1) % 1 : osc.phase;
  const phaseBucket = Math.round(effPhase * 16) % 16;
  const customSig =
    osc.customWave && osc.customWave.length >= 16
      ? `c:${osc.customWave.length}:${osc.customWave.slice(0, 16).map((v) => Math.round(v * 50)).join(',')}`
      : `wt:${osc.wavetableId}:${wtBucket}`;
  const key = `${customSig}|${effectiveWarp}:${warpBucket}|p:${phaseBucket}`;

  let cache = waveCache.get(ctx);
  if (!cache) {
    cache = new Map();
    waveCache.set(ctx, cache);
  }
  const existing = cache.get(key);
  if (existing) return existing;

  const nLen = 128;
  const samples = new Float32Array(nLen);
  const normWt = wtBucket / 48;
  const normWarp = warpBucket / 32;

  for (let i = 0; i < nLen; i++) {
    const rawPhase = i / nLen + (effPhase - 0.5);
    const p = applyWarpToPhase(rawPhase, effectiveWarp, normWarp);
    if (osc.customWave && osc.customWave.length >= 16) {
      samples[i] = evaluateCustomWaveSample(osc.customWave, p);
    } else {
      samples[i] = evaluateBuiltinWavetableSample(osc.wavetableId, normWt, p);
    }
  }

  const wave = buildPeriodicFromTimeSamples(ctx, samples);
  if (cache.size > 256) {
    const firstKey = cache.keys().next().value;
    if (firstKey !== undefined) cache.delete(firstKey);
  }
  cache.set(key, wave);
  return wave;
}

function getUnisonStackSemis(
  stack: DompicUnisonStack,
  voiceIdx: number,
  voicesCount: number
): number {
  if (voicesCount <= 1 || stack === 'normal') return 0;
  // Keep exact center voice of odd stacks anchored on the fundamental
  if (voicesCount % 2 === 1 && voiceIdx === Math.floor(voicesCount / 2)) return 0;
  if (stack === 'fifth') return voiceIdx % 2 === 0 ? 0 : 7;
  if (stack === 'octave') return [0, 12, -12][voiceIdx % 3];
  if (stack === 'power') return [0, 7, 12, -12][voiceIdx % 4];
  return [0, 4, 7, 12][voiceIdx % 4];
}

function computeUnisonVoiceGains(
  voicesCount: number,
  blend: number
): { gains: number[]; isSide: boolean[] } {
  if (voicesCount <= 1) return { gains: [1], isSide: [false] };
  const centerIdx = (voicesCount - 1) / 2;
  const b = Math.max(0, Math.min(1, blend));
  const raw: number[] = [];
  const isSide: boolean[] = [];
  let sumSq = 0;

  for (let v = 0; v < voicesCount; v++) {
    const isCenter = Math.abs(v - centerIdx) <= 0.51;
    const w = isCenter ? 1.0 : b;
    raw.push(w);
    isSide.push(!isCenter);
    sumSq += w * w;
  }
  const norm = Math.max(1, Math.sqrt(sumSq));
  return {
    gains: raw.map((w) => w / norm),
    isSide,
  };
}

function hasDynamicFxMods(params?: DompicWaveParams): boolean {
  if (!params) return false;
  return params.mods.some(
    (m) =>
      Math.abs(m.amount) >= 0.002 &&
      (m.target.startsWith('fx.') || m.target === 'master.gain') &&
      (m.source.startsWith('lfo') ||
        m.source.startsWith('env') ||
        m.source.startsWith('rand') ||
        m.source === 'velocity')
  );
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
    // Center around [-1..1] mapped from [0..1]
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

function createRandCycleBuffer(
  ctx: BaseAudioContext,
  rand: DompicRandParams,
  randIdx: number
): AudioBuffer {
  const steps = 64;
  const samplesPerStep = 16;
  const len = steps * samplesPerStep;
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buf.getChannelData(0);
  const seed = randIdx === 0 ? 17.3 : 53.7;
  for (let i = 0; i < len; i++) {
    const stepFloat = i / samplesPerStep;
    data[i] = evaluateRandAtPhase(seed, rand.style, stepFloat);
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

interface FxStage {
  input: AudioNode;
  output: AudioNode;
}

export class DompicWaveFxBus {
  readonly input: GainNode;
  readonly analyser: AnalyserNode | null;
  private readonly ctx: BaseAudioContext;

  // Stages keyed by DompicFxId for live chain reordering
  private readonly stages: Record<DompicFxId, FxStage>;

  // 1. 6-Band Parametric EQ
  private readonly eqBands: BiquadFilterNode[];
  private readonly eqWet: GainNode;
  private readonly eqDry: GainNode;

  // 2. Compressor (Single-Band + 3-Band Multiband + Upward Lift + Glue Sat)
  private readonly comp: DynamicsCompressorNode;
  private readonly compSingleWet: GainNode;
  private readonly mbLowLp: BiquadFilterNode;
  private readonly mbMidHp: BiquadFilterNode;
  private readonly mbMidLp: BiquadFilterNode;
  private readonly mbHighHp: BiquadFilterNode;
  private readonly mbComps: [DynamicsCompressorNode, DynamicsCompressorNode, DynamicsCompressorNode];
  private readonly mbUpShapers: [WaveShaperNode, WaveShaperNode, WaveShaperNode];
  private readonly mbBandGains: [GainNode, GainNode, GainNode];
  private readonly mbWet: GainNode;
  private readonly compGlueShaper: WaveShaperNode;
  private readonly compMakeup: GainNode;
  private readonly compWet: GainNode;
  private readonly compDry: GainNode;
  private lastMbUpBuckets: [string, string, string] = ['', '', ''];
  private lastCompGlueBucket = -1;
  private compIsMultiband = true;

  // 3. Distortion (+ Bit Crush + Downsample + Sub-Safe 120Hz Crossover)
  private readonly distFullGain: GainNode;
  private readonly distSplitGain: GainNode;
  private readonly distSubLp: BiquadFilterNode;
  private readonly distSubHp: BiquadFilterNode;
  private readonly distSubCleanGain: GainNode;
  private readonly distDownsampler: DownsamplerHandle;
  private readonly distShaper: WaveShaperNode;
  private readonly distTone: BiquadFilterNode;
  private readonly distWet: GainNode;
  private readonly distDry: GainNode;
  private lastDistSig = '';

  // 4. Stereo Chorus
  private readonly chorusDelayL: DelayNode;
  private readonly chorusDelayR: DelayNode;
  private readonly chorusLfo: OscillatorNode;
  private readonly chorusLfoGainL: GainNode;
  private readonly chorusLfoGainR: GainNode;
  private readonly chorusFbL: GainNode;
  private readonly chorusFbR: GainNode;
  private readonly chorusMerger: ChannelMergerNode;
  private readonly chorusDry: GainNode;
  private readonly chorusWet: GainNode;

  // 5. Phaser (6 allpass stages, wet-blended)
  private readonly phaserStages: BiquadFilterNode[];
  private readonly phaserLfo: OscillatorNode;
  private readonly phaserLfoGain: GainNode;
  private readonly phaserFb: GainNode;
  private readonly phaserDry: GainNode;
  private readonly phaserWet: GainNode;

  // 6. Hyper / Dimension (Stereo Micro-Detuned Spreader + Short Room)
  private readonly hyperDelayL: DelayNode;
  private readonly hyperDelayR: DelayNode;
  private readonly hyperDimL: DelayNode;
  private readonly hyperDimR: DelayNode;
  private readonly hyperLfo: OscillatorNode;
  private readonly hyperLfoGainL: GainNode;
  private readonly hyperLfoGainR: GainNode;
  private readonly hyperDimGain: GainNode;
  private readonly hyperDry: GainNode;
  private readonly hyperWet: GainNode;

  // 7. Delay (stereo ping-pong)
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

  // 8. Reverb + Master
  private readonly revDry: GainNode;
  private readonly revWet: GainNode;
  private readonly revLowCut: BiquadFilterNode;
  private readonly revConvolver: ConvolverNode;
  private readonly masterGain: GainNode;

  private lastIrSig = '';
  private lastChainSig = '';
  private trackId?: string;
  private latestFx?: DompicFxParams;
  private latestBpm = 120;
  private latestMaster = 0.8;
  private latestParams?: DompicWaveParams;
  private fxModTimer: number | null = null;

  constructor(
    ctx: BaseAudioContext,
    destination: AudioNode,
    fx: DompicFxParams,
    bpm: number,
    masterLevel = 0.8,
    fullParams?: DompicWaveParams,
    trackId?: string
  ) {
    this.ctx = ctx;
    this.trackId = trackId;
    this.input = ctx.createGain();
    this.input.gain.value = 1;

    // 1. EQ Stage
    const eqIn = ctx.createGain();
    const eqSum = ctx.createGain();
    this.eqBands = Array.from({ length: 6 }, () => ctx.createBiquadFilter());
    this.eqWet = ctx.createGain();
    this.eqDry = ctx.createGain();
    eqIn.connect(this.eqDry);
    this.eqDry.connect(eqSum);
    eqIn.connect(this.eqBands[0]);
    for (let i = 0; i < this.eqBands.length - 1; i++) {
      this.eqBands[i].connect(this.eqBands[i + 1]);
    }
    this.eqBands[this.eqBands.length - 1].connect(this.eqWet);
    this.eqWet.connect(eqSum);

    // 2. Compressor Stage (Single-Band + 3-Band Multiband + Upward Lift + Glue Sat)
    const compIn = ctx.createGain();
    const compSum = ctx.createGain();
    const compMerge = ctx.createGain();
    this.comp = ctx.createDynamicsCompressor();
    this.compSingleWet = ctx.createGain();

    this.mbLowLp = ctx.createBiquadFilter();
    this.mbLowLp.type = 'lowpass';
    this.mbLowLp.frequency.value = 180;
    this.mbLowLp.Q.value = 0.707;
    this.mbMidHp = ctx.createBiquadFilter();
    this.mbMidHp.type = 'highpass';
    this.mbMidHp.frequency.value = 180;
    this.mbMidHp.Q.value = 0.707;
    this.mbMidLp = ctx.createBiquadFilter();
    this.mbMidLp.type = 'lowpass';
    this.mbMidLp.frequency.value = 2600;
    this.mbMidLp.Q.value = 0.707;
    this.mbHighHp = ctx.createBiquadFilter();
    this.mbHighHp.type = 'highpass';
    this.mbHighHp.frequency.value = 2600;
    this.mbHighHp.Q.value = 0.707;

    this.mbComps = [
      ctx.createDynamicsCompressor(),
      ctx.createDynamicsCompressor(),
      ctx.createDynamicsCompressor(),
    ];
    this.mbUpShapers = [
      ctx.createWaveShaper(),
      ctx.createWaveShaper(),
      ctx.createWaveShaper(),
    ];
    this.mbBandGains = [ctx.createGain(), ctx.createGain(), ctx.createGain()];
    this.mbWet = ctx.createGain();
    this.compGlueShaper = ctx.createWaveShaper();
    this.compMakeup = ctx.createGain();
    this.compWet = ctx.createGain();
    this.compDry = ctx.createGain();

    compIn.connect(this.compDry);
    this.compDry.connect(compSum);

    compIn.connect(this.comp);
    this.comp.connect(this.compSingleWet);
    this.compSingleWet.connect(compMerge);

    compIn.connect(this.mbLowLp);
    this.mbLowLp.connect(this.mbComps[0]);
    compIn.connect(this.mbMidHp);
    this.mbMidHp.connect(this.mbMidLp);
    this.mbMidLp.connect(this.mbComps[1]);
    compIn.connect(this.mbHighHp);
    this.mbHighHp.connect(this.mbComps[2]);
    for (let i = 0; i < 3; i++) {
      this.mbComps[i].connect(this.mbUpShapers[i]);
      this.mbUpShapers[i].connect(this.mbBandGains[i]);
      this.mbBandGains[i].connect(this.mbWet);
    }
    this.mbWet.connect(compMerge);

    compMerge.connect(this.compGlueShaper);
    this.compGlueShaper.connect(this.compMakeup);
    this.compMakeup.connect(this.compWet);
    this.compWet.connect(compSum);

    // 3. Distortion Stage (+ Bit Crush + Downsample + Sub-Safe 120Hz Crossover)
    const distIn = ctx.createGain();
    const distSum = ctx.createGain();
    this.distFullGain = ctx.createGain();
    this.distSplitGain = ctx.createGain();
    this.distSubLp = ctx.createBiquadFilter();
    this.distSubLp.type = 'lowpass';
    this.distSubLp.frequency.value = 120;
    this.distSubLp.Q.value = 0.707;
    this.distSubHp = ctx.createBiquadFilter();
    this.distSubHp.type = 'highpass';
    this.distSubHp.frequency.value = 120;
    this.distSubHp.Q.value = 0.707;
    this.distSubCleanGain = ctx.createGain();
    this.distDownsampler = createDownsamplerStage(ctx);
    this.distShaper = ctx.createWaveShaper();
    this.distShaper.oversample = 'none';
    this.distTone = ctx.createBiquadFilter();
    this.distTone.type = 'lowpass';
    this.distWet = ctx.createGain();
    this.distDry = ctx.createGain();

    distIn.connect(this.distDry);
    distIn.connect(this.distFullGain);
    distIn.connect(this.distSplitGain);

    this.distFullGain.connect(this.distDownsampler.input);
    this.distSplitGain.connect(this.distSubHp);
    this.distSubHp.connect(this.distDownsampler.input);
    this.distSplitGain.connect(this.distSubLp);
    this.distSubLp.connect(this.distSubCleanGain);
    this.distSubCleanGain.connect(this.distWet);

    this.distDownsampler.output.connect(this.distShaper);
    this.distShaper.connect(this.distTone);
    this.distTone.connect(this.distWet);
    this.distDry.connect(distSum);
    this.distWet.connect(distSum);

    // 4. Stereo Chorus Stage
    const chorusIn = ctx.createGain();
    const chorusSum = ctx.createGain();
    const chorusSplitter = ctx.createChannelSplitter(2);
    this.chorusDelayL = ctx.createDelay(0.1);
    this.chorusDelayR = ctx.createDelay(0.1);
    this.chorusFbL = ctx.createGain();
    this.chorusFbR = ctx.createGain();
    this.chorusMerger = ctx.createChannelMerger(2);
    this.chorusDry = ctx.createGain();
    this.chorusWet = ctx.createGain();
    this.chorusLfo = ctx.createOscillator();
    this.chorusLfo.type = 'sine';
    this.chorusLfoGainL = ctx.createGain();
    this.chorusLfoGainR = ctx.createGain();
    this.chorusLfo.connect(this.chorusLfoGainL);
    this.chorusLfo.connect(this.chorusLfoGainR);
    this.chorusLfoGainL.connect(this.chorusDelayL.delayTime);
    this.chorusLfoGainR.connect(this.chorusDelayR.delayTime);
    this.chorusLfo.start();

    chorusIn.connect(this.chorusDry);
    chorusIn.connect(chorusSplitter);
    chorusSplitter.connect(this.chorusDelayL, 0);
    chorusSplitter.connect(this.chorusDelayR, 1);
    this.chorusDelayL.connect(this.chorusFbL);
    this.chorusFbL.connect(this.chorusDelayL);
    this.chorusDelayR.connect(this.chorusFbR);
    this.chorusFbR.connect(this.chorusDelayR);
    this.chorusDelayL.connect(this.chorusMerger, 0, 0);
    this.chorusDelayR.connect(this.chorusMerger, 0, 1);
    this.chorusMerger.connect(this.chorusWet);
    this.chorusDry.connect(chorusSum);
    this.chorusWet.connect(chorusSum);

    // 5. Phaser Stage (6 allpass filters)
    const phaserIn = ctx.createGain();
    const phaserSum = ctx.createGain();
    this.phaserStages = Array.from({ length: 6 }, () => {
      const f = ctx.createBiquadFilter();
      f.type = 'allpass';
      f.Q.value = 0.7;
      return f;
    });
    this.phaserLfo = ctx.createOscillator();
    this.phaserLfo.type = 'sine';
    this.phaserLfoGain = ctx.createGain();
    this.phaserLfo.connect(this.phaserLfoGain);
    this.phaserStages.forEach((ap) => this.phaserLfoGain.connect(ap.frequency));
    this.phaserLfo.start();

    this.phaserFb = ctx.createGain();
    this.phaserDry = ctx.createGain();
    this.phaserWet = ctx.createGain();

    phaserIn.connect(this.phaserDry);
    phaserIn.connect(this.phaserStages[0]);
    for (let i = 0; i < this.phaserStages.length - 1; i++) {
      this.phaserStages[i].connect(this.phaserStages[i + 1]);
    }
    const phaserLast = this.phaserStages[this.phaserStages.length - 1];
    phaserLast.connect(this.phaserFb);
    this.phaserFb.connect(this.phaserStages[0]);
    phaserLast.connect(this.phaserWet);
    this.phaserDry.connect(phaserSum);
    this.phaserWet.connect(phaserSum);

    // 6. Delay Stage
    const delayIn = ctx.createGain();
    const delaySum = ctx.createGain();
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

    delayIn.connect(this.delayDry);
    delayIn.connect(this.delayFilter);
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
    this.delayDry.connect(delaySum);
    this.delayWet.connect(delaySum);

    // 7. Reverb Stage
    const revIn = ctx.createGain();
    const revSum = ctx.createGain();
    this.revDry = ctx.createGain();
    this.revWet = ctx.createGain();
    this.revLowCut = ctx.createBiquadFilter();
    this.revLowCut.type = 'highpass';
    this.revConvolver = ctx.createConvolver();

    revIn.connect(this.revDry);
    revIn.connect(this.revLowCut);
    this.revLowCut.connect(this.revConvolver);
    this.revConvolver.connect(this.revWet);
    this.revDry.connect(revSum);
    this.revWet.connect(revSum);

    // 6. Hyper / Dimension Stage
    const hyperIn = ctx.createGain();
    const hyperSum = ctx.createGain();
    const hyperSplitter = ctx.createChannelSplitter(2);
    const hyperMerger = ctx.createChannelMerger(2);
    this.hyperDelayL = ctx.createDelay(0.08);
    this.hyperDelayR = ctx.createDelay(0.08);
    this.hyperDimL = ctx.createDelay(0.06);
    this.hyperDimR = ctx.createDelay(0.06);
    this.hyperLfo = ctx.createOscillator();
    this.hyperLfo.type = 'triangle';
    this.hyperLfoGainL = ctx.createGain();
    this.hyperLfoGainR = ctx.createGain();
    this.hyperDimGain = ctx.createGain();
    this.hyperDry = ctx.createGain();
    this.hyperWet = ctx.createGain();

    this.hyperLfo.connect(this.hyperLfoGainL);
    this.hyperLfo.connect(this.hyperLfoGainR);
    this.hyperLfoGainL.connect(this.hyperDelayL.delayTime);
    this.hyperLfoGainR.connect(this.hyperDelayR.delayTime);
    this.hyperLfo.start();

    hyperIn.connect(this.hyperDry);
    hyperIn.connect(hyperSplitter);
    hyperSplitter.connect(this.hyperDelayL, 0);
    hyperSplitter.connect(this.hyperDelayR, 1);
    hyperSplitter.connect(this.hyperDimL, 0);
    hyperSplitter.connect(this.hyperDimR, 1);
    this.hyperDelayL.connect(hyperMerger, 0, 0);
    this.hyperDelayR.connect(hyperMerger, 0, 1);
    this.hyperDimL.connect(this.hyperDimGain);
    this.hyperDimR.connect(this.hyperDimGain);
    this.hyperDimGain.connect(hyperMerger, 0, 0);
    this.hyperDimGain.connect(hyperMerger, 0, 1);
    hyperMerger.connect(this.hyperWet);
    this.hyperDry.connect(hyperSum);
    this.hyperWet.connect(hyperSum);

    this.stages = {
      eq: { input: eqIn, output: eqSum },
      compressor: { input: compIn, output: compSum },
      distortion: { input: distIn, output: distSum },
      chorus: { input: chorusIn, output: chorusSum },
      phaser: { input: phaserIn, output: phaserSum },
      hyper: { input: hyperIn, output: hyperSum },
      delay: { input: delayIn, output: delaySum },
      reverb: { input: revIn, output: revSum },
    };

    this.masterGain = ctx.createGain();
    if (typeof (ctx as AudioContext).destination !== 'undefined' && typeof ctx.createAnalyser === 'function') {
      this.analyser = ctx.createAnalyser();
      this.analyser.fftSize = 2048;
      this.analyser.smoothingTimeConstant = 0.76;
      this.analyser.minDecibels = -90;
      this.analyser.maxDecibels = -12;
      this.masterGain.connect(this.analyser);
      this.analyser.connect(destination);
    } else {
      this.analyser = null;
      this.masterGain.connect(destination);
    }

    this.update(fx, bpm, masterLevel, true, fullParams);
  }

  private reconnectChain(chain: DompicFxId[]): void {
    const activeIds: DompicFxId[] = chain.filter((id) => Boolean(this.stages[id]));
    const sig = activeIds.join(',');
    if (sig === this.lastChainSig && this.lastChainSig !== '') return;
    if (sig === '' && this.lastChainSig === '__EMPTY__') return;
    this.lastChainSig = sig === '' ? '__EMPTY__' : sig;

    try {
      this.input.disconnect();
      Object.values(this.stages).forEach((s) => s.output.disconnect());
    } catch {
      // Ignore disconnect errors
    }

    let prev: AudioNode = this.input;
    for (const id of activeIds) {
      const stage = this.stages[id];
      prev.connect(stage.input);
      prev = stage.output;
    }
    prev.connect(this.masterGain);
  }

  private syncFxModLoop(): void {
    const shouldRun =
      typeof window !== 'undefined' &&
      !(typeof OfflineAudioContext !== 'undefined' && this.ctx instanceof OfflineAudioContext) &&
      Boolean(this.trackId) &&
      hasDynamicFxMods(this.latestParams);

    if (!shouldRun) {
      if (this.fxModTimer !== null) {
        window.clearInterval(this.fxModTimer);
        this.fxModTimer = null;
      }
      return;
    }

    if (this.fxModTimer !== null) return;
    this.fxModTimer = window.setInterval(() => {
      if (document.hidden || !this.latestFx || !this.latestParams || !this.trackId) return;
      this.applyDynamicFxModTick();
    }, 30);
  }

  private applyDynamicFxModTick(): void {
    const fx = this.latestFx;
    const params = this.latestParams;
    const trackId = this.trackId;
    if (!fx || !params || !trackId) return;

    const now = this.ctx.currentTime;
    const setSmooth = (param: AudioParam, val: number) => {
      param.setTargetAtTime(val, now, 0.016);
    };
    const chain = Array.isArray(fx.chain) ? fx.chain : [];
    const inChain = (id: DompicFxId) => chain.includes(id);
    const modDelta = (target: DompicModTargetId) =>
      dompicModRuntime.computeTargetModDelta(target, params, trackId, this.latestBpm);

    if (inChain('distortion') && fx.distortion.enabled) {
      const effDrive = Math.max(0, Math.min(1, fx.distortion.drive + modDelta('fx.distortionDrive')));
      const effMix = Math.max(0, Math.min(1, fx.distortion.mix + modDelta('fx.distortionMix')));
      const bitCrush = Math.max(0, Math.min(1, fx.distortion.bitCrush ?? 0));
      const distSig = `${fx.distortion.mode}:${Math.round(effDrive * 40)}:${Math.round(bitCrush * 40)}`;
      if (distSig !== this.lastDistSig) {
        this.lastDistSig = distSig;
        this.distShaper.curve = getDistortionCurve(fx.distortion.mode, effDrive, bitCrush);
      }
      setSmooth(this.distDry.gain, 1 - effMix);
      setSmooth(this.distWet.gain, effMix * 0.85);
    }

    if (inChain('chorus') && fx.chorus.enabled) {
      const effMix = Math.max(0, Math.min(1, fx.chorus.mix + modDelta('fx.chorusMix')));
      setSmooth(this.chorusDry.gain, 1 - effMix * 0.45);
      setSmooth(this.chorusWet.gain, effMix * 0.85);
    }

    if (inChain('phaser') && fx.phaser.enabled) {
      const effMix = Math.max(0, Math.min(1, fx.phaser.mix + modDelta('fx.phaserMix')));
      const effRate = Math.max(0.05, Math.min(8, fx.phaser.rateHz + modDelta('fx.phaserRate') * 4));
      setSmooth(this.phaserLfo.frequency, effRate);
      setSmooth(this.phaserDry.gain, 1 - effMix * 0.4);
      setSmooth(this.phaserWet.gain, effMix * 0.82);
    }

    const hyperCfg = fx.hyper ?? { enabled: true, rateHz: 1.2, detune: 0.35, size: 0.28, width: 0.72, mix: 0.45 };
    if (inChain('hyper') && hyperCfg.enabled) {
      const effMix = Math.max(0, Math.min(1, hyperCfg.mix + modDelta('fx.hyperMix')));
      setSmooth(this.hyperDry.gain, 1 - effMix * 0.42);
      setSmooth(this.hyperWet.gain, effMix * 0.82);
    }

    if (inChain('delay') && fx.delay.enabled) {
      const dMix = Math.max(0, Math.min(1, fx.delay.mix + modDelta('fx.delayMix')));
      setSmooth(this.delayDry.gain, 1 - dMix * 0.35);
      setSmooth(this.delayWet.gain, dMix);
    }

    if (inChain('reverb') && fx.reverb.enabled) {
      const rMix = Math.max(0, Math.min(1, fx.reverb.mix + modDelta('fx.reverbMix')));
      setSmooth(this.revDry.gain, 1 - rMix * 0.32);
      setSmooth(this.revWet.gain, rMix * 0.9);
    }

    const effMaster = Math.max(0, Math.min(1.2, this.latestMaster + modDelta('master.gain') * 0.75));
    setSmooth(this.masterGain.gain, effMaster);
  }

  update(
    fx: DompicFxParams,
    bpm: number,
    masterLevel: number,
    immediate = false,
    fullParams?: DompicWaveParams,
    trackId?: string
  ): void {
    if (trackId) this.trackId = trackId;
    this.latestFx = fx;
    this.latestBpm = bpm;
    this.latestMaster = masterLevel;
    this.latestParams = fullParams;

    const now = this.ctx.currentTime;
    const setVal = (param: AudioParam, val: number) => {
      if (immediate) {
        param.setValueAtTime(val, now);
      } else {
        param.setTargetAtTime(val, now, 0.015);
      }
    };

    const chain = Array.isArray(fx.chain) ? fx.chain : [];
    this.reconnectChain(chain);
    const inChain = (id: DompicFxId) => chain.includes(id);

    const macroFxMod = (target: DompicModTargetId): number => {
      if (!fullParams) return 0;
      if (this.trackId && hasDynamicFxMods(fullParams)) {
        return dompicModRuntime.computeTargetModDelta(target, fullParams, this.trackId, bpm);
      }
      return computeScalarMod(fullParams, target);
    };
    this.syncFxModLoop();

    // 1. 6-Band EQ
    const eqOn = inChain('eq') && fx.eq.enabled;
    fx.eq.bands.forEach((band, idx) => {
      const node = this.eqBands[idx];
      if (!node) return;
      const targetType = mapEqBandType(band.type);
      if (node.type !== targetType) node.type = targetType;
      setVal(node.frequency, Math.max(20, Math.min(20000, band.freqHz)));
      setVal(node.Q, Math.max(0.25, Math.min(12, band.q)));
      setVal(node.gain, Math.max(-18, Math.min(18, band.gainDb)));
    });
    setVal(this.eqWet.gain, eqOn ? 1 : 0);
    setVal(this.eqDry.gain, eqOn ? 0 : 1);

    // 2. Vital-style Compressor (Multiband, Single Band, Low Band, High Band)
    const compOn = inChain('compressor') && fx.compressor.enabled;
    const compMode = resolveCompressorMode(fx.compressor);
    const isMb = compMode !== 'singleBand';
    this.compIsMultiband = isMb;
    const compMix = compOn ? Math.max(0, Math.min(1, fx.compressor.mix ?? 1)) : 0;
    const kneeDb = Math.max(0, Math.min(30, fx.compressor.kneeDb ?? 8));
    const globalAtkSec = Math.max(0.001, Math.min(0.25, fx.compressor.attackMs / 1000));
    const globalRelSec = Math.max(0.02, Math.min(1, fx.compressor.releaseMs / 1000));

    setVal(this.comp.threshold, Math.max(-48, Math.min(0, fx.compressor.thresholdDb)));
    setVal(this.comp.ratio, Math.max(1, Math.min(20, fx.compressor.ratio)));
    setVal(this.comp.knee, kneeDb);
    setVal(this.comp.attack, globalAtkSec);
    setVal(this.comp.release, globalRelSec);

    const lowCross = Math.max(60, Math.min(1200, fx.compressor.lowCrossHz ?? 180));
    const highCross = Math.max(lowCross + 120, Math.min(10000, fx.compressor.highCrossHz ?? 2600));
    setVal(this.mbLowLp.frequency, lowCross);
    setVal(this.mbMidHp.frequency, lowCross);
    setVal(this.mbMidLp.frequency, highCross);
    setVal(this.mbHighHp.frequency, highCross);

    const mbBands = fx.compressor.bands ?? createDefaultMultibandBands();
    const anySolo = mbBands.some((b) => b.solo);
    const globalUp = Math.max(0, Math.min(1, fx.compressor.upwardAmount ?? 0));
    for (let i = 0; i < 3; i++) {
      const b = mbBands[i];
      const c = this.mbComps[i];
      const bandActiveInMode =
        compMode === 'multiband' ||
        (compMode === 'lowBand' && i === 0) ||
        (compMode === 'highBand' && i === 2);

      if (bandActiveInMode) {
        setVal(c.threshold, Math.max(-48, Math.min(0, b.thresholdDb)));
        setVal(c.ratio, Math.max(1, Math.min(20, b.ratio)));
        setVal(c.knee, kneeDb);
        setVal(c.attack, globalAtkSec);
        setVal(c.release, globalRelSec);

        const upAmt = Math.max(0, Math.min(1, Math.max(b.upRatio, globalUp)));
        const lowerThrDb = Math.max(-72, Math.min(-12, b.lowerThresholdDb ?? -36));
        const upKey = `${Math.round(upAmt * 25)}:${Math.round(lowerThrDb)}`;
        if (upKey !== this.lastMbUpBuckets[i]) {
          this.lastMbUpBuckets[i] = upKey;
          this.mbUpShapers[i].curve = getUpwardPushCurve(upAmt, lowerThrDb);
        }
      } else {
        // Transparent passthrough for inactive bands in Low Band / High Band modes
        setVal(c.threshold, 0);
        setVal(c.ratio, 1);
        setVal(c.knee, 0);
        setVal(c.attack, globalAtkSec);
        setVal(c.release, globalRelSec);
        if (this.lastMbUpBuckets[i] !== '0:-72') {
          this.lastMbUpBuckets[i] = '0:-72';
          this.mbUpShapers[i].curve = getUpwardPushCurve(0, -72);
        }
      }

      const audible = anySolo ? b.solo && !b.muted : !b.muted;
      setVal(this.mbBandGains[i].gain, audible ? Math.pow(10, Math.max(-18, Math.min(18, b.gainDb)) / 20) : 0);
    }

    const glueAmt = Math.max(0, Math.min(1, fx.compressor.satDrive ?? 0));
    const glueBucket = Math.round(glueAmt * 25);
    if (glueBucket !== this.lastCompGlueBucket) {
      this.lastCompGlueBucket = glueBucket;
      this.compGlueShaper.curve = getGlueSaturationCurve(glueAmt);
    }

    const makeupLin = Math.pow(10, Math.max(-12, Math.min(24, fx.compressor.gainDb)) / 20);
    setVal(this.compMakeup.gain, makeupLin);
    setVal(this.compSingleWet.gain, isMb ? 0 : 1);
    setVal(this.mbWet.gain, isMb ? 1 : 0);
    setVal(this.compWet.gain, compMix);
    setVal(this.compDry.gain, 1 - compMix);

    // 3. Distortion (+ Bit Crush + Downsample + Sub-Safe 120Hz Crossover)
    const distOn = inChain('distortion') && fx.distortion.enabled;
    const effDistDrive = Math.max(0, Math.min(1, fx.distortion.drive + macroFxMod('fx.distortionDrive')));
    const effDistMix = distOn ? Math.max(0, Math.min(1, fx.distortion.mix + macroFxMod('fx.distortionMix'))) : 0;
    const bitCrush = Math.max(0, Math.min(1, fx.distortion.bitCrush ?? 0));
    const downsampleKnob = Math.max(0, Math.min(1, fx.distortion.downsample ?? 0));
    const effDownsample =
      fx.distortion.mode === 'downsample'
        ? Math.max(effDistDrive, downsampleKnob)
        : downsampleKnob;
    const subSafe = Boolean(fx.distortion.subSafe);
    setVal(this.distFullGain.gain, subSafe ? 0 : 1);
    setVal(this.distSplitGain.gain, subSafe ? 1 : 0);
    setVal(this.distSubCleanGain.gain, subSafe ? 1 : 0);
    this.distDownsampler.setAmount(distOn ? effDownsample : 0);
    const distSig = `${fx.distortion.mode}:${Math.round(effDistDrive * 40)}:${Math.round(bitCrush * 40)}`;
    if (distSig !== this.lastDistSig) {
      this.lastDistSig = distSig;
      this.distShaper.curve = getDistortionCurve(fx.distortion.mode, effDistDrive, bitCrush);
      this.distShaper.oversample =
        bitCrush > 0.02 || fx.distortion.mode === 'bitcrush' || fx.distortion.mode === 'downsample'
          ? 'none'
          : '2x';
    }
    setVal(this.distTone.frequency, Math.max(600, Math.min(18000, fx.distortion.toneHz)));
    setVal(this.distDry.gain, 1 - effDistMix);
    setVal(this.distWet.gain, effDistMix * 0.85);

    // 4. Stereo Chorus
    const chorusOn = inChain('chorus') && fx.chorus.enabled;
    const effChorusMix = chorusOn ? Math.max(0, Math.min(1, fx.chorus.mix + macroFxMod('fx.chorusMix'))) : 0;
    const baseDelaySec = Math.max(0.003, Math.min(0.035, fx.chorus.delayMs / 1000));
    const depthSec = Math.max(0.0005, Math.min(0.012, fx.chorus.depth * (fx.chorus.voices === 4 ? 0.009 : 0.0055)));
    setVal(this.chorusLfo.frequency, Math.max(0.08, Math.min(8, fx.chorus.rateHz)));
    setVal(this.chorusLfoGainL.gain, depthSec);
    setVal(this.chorusLfoGainR.gain, -depthSec);
    setVal(this.chorusDelayL.delayTime, baseDelaySec);
    setVal(this.chorusDelayR.delayTime, baseDelaySec * 1.18);
    const cFb = Math.max(0, Math.min(0.75, fx.chorus.feedback));
    setVal(this.chorusFbL.gain, cFb);
    setVal(this.chorusFbR.gain, cFb);
    setVal(this.chorusDry.gain, 1 - effChorusMix * 0.45);
    setVal(this.chorusWet.gain, effChorusMix * 0.85);

    // 5. Phaser
    const phaserOn = inChain('phaser') && fx.phaser.enabled;
    const effPhaserMix = phaserOn ? Math.max(0, Math.min(1, fx.phaser.mix + macroFxMod('fx.phaserMix'))) : 0;
    const effPhaserRate = Math.max(0.05, Math.min(8, fx.phaser.rateHz + macroFxMod('fx.phaserRate') * 4));
    const centerHz = Math.max(120, Math.min(4500, fx.phaser.centerHz));
    setVal(this.phaserLfo.frequency, effPhaserRate);
    setVal(this.phaserLfoGain.gain, centerHz * 0.68 * fx.phaser.depth);
    this.phaserStages.forEach((ap, idx) => {
      const ratio = 0.6 + idx * 0.25;
      setVal(ap.frequency, Math.min(12000, centerHz * ratio));
      setVal(ap.Q, idx < fx.phaser.stages ? 1.1 : 0.01);
    });
    setVal(this.phaserFb.gain, phaserOn ? Math.max(0, Math.min(0.82, fx.phaser.feedback)) : 0);
    setVal(this.phaserDry.gain, 1 - effPhaserMix * 0.4);
    setVal(this.phaserWet.gain, effPhaserMix * 0.82);

    // 5b. Hyper / Dimension
    const hyperCfg = fx.hyper ?? { enabled: true, rateHz: 1.2, detune: 0.35, size: 0.28, width: 0.72, mix: 0.45 };
    const hyperOn = inChain('hyper') && hyperCfg.enabled;
    const effHyperMix = hyperOn ? Math.max(0, Math.min(1, hyperCfg.mix + macroFxMod('fx.hyperMix'))) : 0;
    const hyperDepth = 0.0008 + Math.max(0, Math.min(1, hyperCfg.detune)) * 0.0065;
    const dimDelaySec = 0.004 + Math.max(0, Math.min(1, hyperCfg.size)) * 0.026;
    const hyperWidth = Math.max(0, Math.min(1, hyperCfg.width));
    setVal(this.hyperLfo.frequency, Math.max(0.1, Math.min(6, hyperCfg.rateHz)));
    setVal(this.hyperLfoGainL.gain, hyperDepth * hyperWidth);
    setVal(this.hyperLfoGainR.gain, -hyperDepth * hyperWidth);
    setVal(this.hyperDelayL.delayTime, 0.009);
    setVal(this.hyperDelayR.delayTime, 0.0115);
    setVal(this.hyperDimL.delayTime, dimDelaySec);
    setVal(this.hyperDimR.delayTime, dimDelaySec * 1.27);
    setVal(this.hyperDimGain.gain, hyperCfg.size * 0.28 * hyperWidth);
    setVal(this.hyperDry.gain, 1 - effHyperMix * 0.42);
    setVal(this.hyperWet.gain, effHyperMix * 0.82);

    // 6. Delay
    const delayOn = inChain('delay') && fx.delay.enabled;
    const baseDelayDly = Math.max(0.02, Math.min(2.0, tempoToSeconds(fx.delay.tempo, bpm)));
    const fb = Math.max(0, Math.min(0.88, fx.delay.feedback));
    setVal(this.delayL.delayTime, baseDelayDly);
    setVal(this.delayR.delayTime, fx.delay.pingPong ? baseDelayDly * 1.5 : baseDelayDly);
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
    const dMix = delayOn ? Math.max(0, Math.min(1, fx.delay.mix + macroFxMod('fx.delayMix'))) : 0;
    setVal(this.delayDry.gain, 1 - dMix * 0.35);
    setVal(this.delayWet.gain, dMix);

    // 7. Reverb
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
    const rMix = revOn ? Math.max(0, Math.min(1, fx.reverb.mix + macroFxMod('fx.reverbMix'))) : 0;
    setVal(this.revDry.gain, 1 - rMix * 0.32);
    setVal(this.revWet.gain, rMix * 0.9);

    const effMaster = Math.max(0, Math.min(1.2, masterLevel + macroFxMod('master.gain') * 0.75));
    setVal(this.masterGain.gain, effMaster);
  }

  getCompressorTelemetry(): CompressorTelemetry {
    return {
      multiband: this.compIsMultiband,
      singleGrDb: Math.max(0, -(this.comp.reduction || 0)),
      bandGrDb: [
        Math.max(0, -(this.mbComps[0].reduction || 0)),
        Math.max(0, -(this.mbComps[1].reduction || 0)),
        Math.max(0, -(this.mbComps[2].reduction || 0)),
      ],
    };
  }

  disconnect(): void {
    if (this.fxModTimer !== null) {
      window.clearInterval(this.fxModTimer);
      this.fxModTimer = null;
    }
    try {
      this.chorusLfo.stop();
      this.phaserLfo.stop();
      this.hyperLfo.stop();
    } catch {
      // Ignore
    }
    try {
      this.input.disconnect();
      Object.values(this.stages).forEach((s) => s.output.disconnect());
      this.masterGain.disconnect();
    } catch {
      // Ignore
    }
  }
}

function computeScalarMod(
  params: DompicWaveParams,
  target: DompicModTargetId,
  velocityNorm = 0
): number {
  let delta = 0;
  for (const mod of params.mods) {
    if (mod.target !== target) continue;
    if (mod.source.startsWith('macro')) {
      const idx = Number(mod.source.replace('macro', '')) - 1;
      const macroVal = params.macros[idx]?.value ?? 0;
      delta += macroVal * mod.amount;
    } else if (mod.source === 'velocity') {
      delta += velocityNorm * mod.amount;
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

const CUTOFF_MOD_MAX_OCTAVES = 0.65 * Math.log2(20000 / 20);
const CUTOFF_MOD_MAX_CENTS = CUTOFF_MOD_MAX_OCTAVES * 1200;

let cachedBlendCurves: {
  lp: Float32Array<ArrayBuffer>;
  mid: Float32Array<ArrayBuffer>;
  hp: Float32Array<ArrayBuffer>;
} | null = null;

function getFilterBlendCurves() {
  if (cachedBlendCurves) return cachedBlendCurves;
  const n = 257;
  const lp = new Float32Array(new ArrayBuffer(n * 4));
  const mid = new Float32Array(new ArrayBuffer(n * 4));
  const hp = new Float32Array(new ArrayBuffer(n * 4));
  for (let i = 0; i < n; i++) {
    const x = i / 128 - 1; // -1..+1 -> blend 0..1
    const b = Math.max(0, Math.min(1, (x + 1) * 0.5));
    const w = computeFilterBlendWeights(b);
    lp[i] = w.lp;
    mid[i] = w.mid;
    hp[i] = w.hp;
  }
  cachedBlendCurves = { lp, mid, hp };
  return cachedBlendCurves;
}

function buildFilterStage(
  ctx: BaseAudioContext,
  f: DompicFilterParams,
  pitch: number,
  params: DompicWaveParams,
  filterIdx: 0 | 1,
  startTime: number,
  velocityNorm: number
): {
  input: AudioNode;
  output: AudioNode;
  cutoffTargets: AudioParam[];
  cutoffDetuneTargets: AudioParam[];
  resTargets: AudioParam[];
  blendParam?: AudioParam;
  constStoppers: ConstantSourceNode[];
  nodes: AudioNode[];
} {
  const input = ctx.createGain();
  const output = ctx.createGain();
  const nodes: AudioNode[] = [input, output];
  const cutoffTargets: AudioParam[] = [];
  const cutoffDetuneTargets: AudioParam[] = [];
  const resTargets: AudioParam[] = [];
  const constStoppers: ConstantSourceNode[] = [];
  let blendParam: AudioParam | undefined;

  if (!f.enabled) {
    input.connect(output);
    return { input, output, cutoffTargets, cutoffDetuneTargets, resTargets, blendParam, constStoppers, nodes };
  }

  const targetPrefix = filterIdx === 0 ? 'filter1' : 'filter2';
  const blendTargetId = `${targetPrefix}.blend` as DompicModTargetId;
  const cutoffMod = computeScalarMod(params, `${targetPrefix}.cutoff` as DompicModTargetId, velocityNorm);
  const resMod = computeScalarMod(params, `${targetPrefix}.resonance` as DompicModTargetId, velocityNorm);
  const blendMod = computeScalarMod(params, blendTargetId, velocityNorm);
  const driveMod = computeScalarMod(params, `${targetPrefix}.drive` as DompicModTargetId, velocityNorm);
  const mixMod = computeScalarMod(params, `${targetPrefix}.mix` as DompicModTargetId, velocityNorm);

  const hasDynamicBlendMod = params.mods.some(
    (m) =>
      m.target === blendTargetId &&
      Math.abs(m.amount) >= 0.002 &&
      (m.source.startsWith('env') || m.source.startsWith('lfo') || m.source.startsWith('rand'))
  );

  const keyShift = Math.pow(2, ((pitch - 60) * f.keyTrack) / 12);
  const baseLog = Math.log2(Math.max(20, Math.min(20000, f.cutoffHz)));
  const modLog = Math.max(
    Math.log2(20),
    Math.min(Math.log2(20000), baseLog + cutoffMod * CUTOFF_MOD_MAX_OCTAVES)
  );
  const effCutoff = Math.max(20, Math.min(20000, Math.pow(2, modLog) * keyShift));

  const effRes = Math.max(0, Math.min(1, f.resonance + resMod));
  const qVal = 0.5 + effRes * 14;
  const baseBlend = typeof f.blend === 'number' ? f.blend : getDefaultFilterBlend(f.type);
  const effBlend = Math.max(0, Math.min(1, baseBlend + blendMod));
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

  if (f.type === 'formant') {
    // Morph across A -> E -> I -> O -> U vowel formant pairs based on cutoffHz
    const normPos = Math.max(0, Math.min(1, (Math.log2(effCutoff) - Math.log2(20)) / (Math.log2(20000) - Math.log2(20))));
    const vowels = [
      [730, 1090, 2440], // A
      [530, 1840, 2480], // E
      [270, 2290, 3010], // I
      [570, 840, 2410],  // O
      [300, 870, 2240],  // U
    ];
    const scaled = normPos * (vowels.length - 1);
    const i0 = Math.floor(scaled);
    const i1 = Math.min(vowels.length - 1, i0 + 1);
    const t = scaled - i0;
    const fSum = ctx.createGain();
    fSum.gain.value = 1.65;
    nodes.push(fSum);
    for (let b = 0; b < 3; b++) {
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      const fHz = vowels[i0][b] * (1 - t) + vowels[i1][b] * t;
      bp.frequency.setValueAtTime(fHz, startTime);
      bp.detune.setValueAtTime(0, startTime);
      bp.Q.setValueAtTime(4.2 + effRes * 9.5, startTime);
      const bGain = ctx.createGain();
      bGain.gain.value = b === 0 ? 1.0 : b === 1 ? 0.85 : 0.45;
      chainNode.connect(bp);
      bp.connect(bGain);
      bGain.connect(fSum);
      cutoffTargets.push(bp.frequency);
      cutoffDetuneTargets.push(bp.detune);
      resTargets.push(bp.Q);
      nodes.push(bp, bGain);
    }
    chainNode = fSum;
  } else if (f.type === 'combPlus' || f.type === 'combMinus') {
    const combDelay = ctx.createDelay(0.05);
    const delaySec = Math.max(0.0005, Math.min(0.025, 1 / Math.max(40, effCutoff)));
    combDelay.delayTime.setValueAtTime(delaySec, startTime);
    const combDamp = ctx.createBiquadFilter();
    combDamp.type = 'lowpass';
    combDamp.frequency.value = 9000;
    const fb = ctx.createGain();
    const fbSign = f.type === 'combPlus' ? 1 : -1;
    fb.gain.value = fbSign * Math.min(0.89, 0.35 + effRes * 0.54);
    const combOut = ctx.createGain();
    combOut.gain.value = 0.85;
    chainNode.connect(combOut);
    chainNode.connect(combDelay);
    combDelay.connect(combDamp);
    combDamp.connect(fb);
    fb.connect(combDelay);
    combDamp.connect(combOut);
    nodes.push(combDelay, combDamp, fb, combOut);
    chainNode = combOut;
  } else if (isBlendableFilterType(f.type)) {
    const isTwoPole = f.type === 'analog24';
    const midType: BiquadFilterType = f.type === 'notchBlend' ? 'notch' : 'bandpass';

    const createBranch = (bType: BiquadFilterType, cascade: boolean): AudioNode => {
      const b1 = ctx.createBiquadFilter();
      b1.type = bType;
      b1.frequency.setValueAtTime(effCutoff, startTime);
      b1.detune.setValueAtTime(0, startTime);
      b1.Q.setValueAtTime(cascade ? qVal * 0.68 : qVal, startTime);
      nodes.push(b1);
      cutoffTargets.push(b1.frequency);
      cutoffDetuneTargets.push(b1.detune);
      resTargets.push(b1.Q);
      chainNode.connect(b1);
      if (!cascade) return b1;

      const b2 = ctx.createBiquadFilter();
      b2.type = bType;
      b2.frequency.setValueAtTime(effCutoff, startTime);
      b2.detune.setValueAtTime(0, startTime);
      b2.Q.setValueAtTime(qVal * 0.68, startTime);
      nodes.push(b2);
      cutoffTargets.push(b2.frequency);
      cutoffDetuneTargets.push(b2.detune);
      resTargets.push(b2.Q);
      b1.connect(b2);
      return b2;
    };

    const atPureLp = !hasDynamicBlendMod && effBlend <= 0.004;
    const atPureMid = !hasDynamicBlendMod && Math.abs(effBlend - 0.5) <= 0.004;
    const atPureHp = !hasDynamicBlendMod && effBlend >= 0.996;

    if (atPureLp) {
      chainNode = createBranch('lowpass', isTwoPole);
    } else if (atPureMid) {
      chainNode = createBranch(midType, false);
    } else if (atPureHp) {
      chainNode = createBranch('highpass', isTwoPole);
    } else {
      const lpOut = createBranch('lowpass', isTwoPole);
      const midOut = createBranch(midType, false);
      const hpOut = createBranch('highpass', isTwoPole);

      const lpGain = ctx.createGain();
      const midGain = ctx.createGain();
      const hpGain = ctx.createGain();
      const morphSum = ctx.createGain();
      morphSum.gain.value = 1;
      nodes.push(lpGain, midGain, hpGain, morphSum);

      lpOut.connect(lpGain);
      midOut.connect(midGain);
      hpOut.connect(hpGain);
      lpGain.connect(morphSum);
      midGain.connect(morphSum);
      hpGain.connect(morphSum);

      if (hasDynamicBlendMod) {
        lpGain.gain.value = 0;
        midGain.gain.value = 0;
        hpGain.gain.value = 0;

        const curves = getFilterBlendCurves();
        const blendConst = ctx.createConstantSource();
        blendConst.offset.setValueAtTime(effBlend * 2 - 1, startTime);

        const lpShaper = ctx.createWaveShaper();
        lpShaper.curve = curves.lp;
        const midShaper = ctx.createWaveShaper();
        midShaper.curve = curves.mid;
        const hpShaper = ctx.createWaveShaper();
        hpShaper.curve = curves.hp;

        blendConst.connect(lpShaper);
        blendConst.connect(midShaper);
        blendConst.connect(hpShaper);
        lpShaper.connect(lpGain.gain);
        midShaper.connect(midGain.gain);
        hpShaper.connect(hpGain.gain);
        blendConst.start(startTime);

        constStoppers.push(blendConst);
        blendParam = blendConst.offset;
        nodes.push(blendConst, lpShaper, midShaper, hpShaper);
      } else {
        const weights = computeFilterBlendWeights(effBlend);
        lpGain.gain.value = weights.lp;
        midGain.gain.value = weights.mid;
        hpGain.gain.value = weights.hp;
      }

      chainNode = morphSum;
    }
  } else {
    const biquad1 = ctx.createBiquadFilter();
    applyBiquadFilterType(biquad1, f.type);
    biquad1.frequency.setValueAtTime(effCutoff, startTime);
    biquad1.detune.setValueAtTime(0, startTime);
    biquad1.Q.setValueAtTime(qVal, startTime);
    nodes.push(biquad1);
    cutoffTargets.push(biquad1.frequency);
    cutoffDetuneTargets.push(biquad1.detune);
    resTargets.push(biquad1.Q);
    chainNode.connect(biquad1);
    chainNode = biquad1;
  }

  chainNode.connect(wet);
  wet.connect(output);

  return { input, output, cutoffTargets, cutoffDetuneTargets, resTargets, blendParam, constStoppers, nodes };
}

function getEnvelopeBySource(params: DompicWaveParams, source: string): DompicEnvelopeParams {
  if (source.startsWith('env')) {
    const idx = Math.max(0, Number(source.replace('env', '')) - 1);
    return params.envelopes?.[idx] ?? params.env1;
  }
  return params.envelopes?.[0] ?? params.env1;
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
  scheduledDuration?: number,
  glideFromPitch?: number
): ActiveDompicVoice {
  const startTime = scheduledStart ?? ctx.currentTime;
  const glideSec = params.glide > 0.005 ? 0.008 + Math.pow(params.glide, 1.4) * 0.55 : 0;
  const hasEnabledOsc =
    params.oscillators.some((o) => o.enabled && o.level > 0.001) ||
    Boolean(params.subOsc?.enabled && params.subOsc.level > 0.001);
  if (!hasEnabledOsc) {
    return { endTime: startTime + 0.05, stop: () => {} };
  }
  const velNorm = Math.max(0.08, Math.min(1, velocity / 127));
  const velScaled = 1 - params.velTrack * (1 - velNorm);
  const voiceAmp = Math.max(0.01, velScaled * trackVolume * 0.24);

  const envGain = ctx.createGain();
  const env = params.envelopes?.[0] ?? params.env1;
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
  const f1Stage = buildFilterStage(ctx, params.filters[0], pitch, params, 0, startTime, velNorm);
  const f2Stage = buildFilterStage(ctx, params.filters[1], pitch, params, 1, startTime, velNorm);

  const directSum = ctx.createGain();
  directSum.gain.value = 1;

  const voiceOutGain = ctx.createGain();
  const masterVelMod = computeScalarMod(params, 'master.gain', velNorm);
  voiceOutGain.gain.setValueAtTime(Math.max(0.05, Math.min(1.5, 1 + masterVelMod * 0.7)), startTime);

  const serialFilters = Boolean(
    params.serialFilterRouting && params.filters[0].enabled && params.filters[1].enabled
  );
  if (serialFilters) {
    f1Stage.output.connect(f2Stage.input);
    f2Stage.output.connect(envGain);
  } else {
    f1Stage.output.connect(envGain);
    f2Stage.output.connect(envGain);
  }
  directSum.connect(envGain);
  envGain.connect(voiceOutGain);
  voiceOutGain.connect(destination);

  const nodesToCleanup: AudioNode[] = [
    envGain,
    voiceOutGain,
    directSum,
    ...f1Stage.nodes,
    ...f2Stage.nodes,
  ];
  const oscStoppers: OscillatorNode[] = [];
  const bufStoppers: AudioBufferSourceNode[] = [];
  const constStoppers: ConstantSourceNode[] = [
    ...f1Stage.constStoppers,
    ...f2Stage.constStoppers,
  ];
  const glideEntries: Array<{ param: AudioParam; baseDetune: number }> = [];

  const oscDetuneParams: AudioParam[][] = params.oscillators.map(() => []);
  const oscDetuneEntries: Array<Array<{ param: AudioParam; spread: number }>> = params.oscillators.map(() => []);
  const oscSideGainParams: AudioParam[][] = params.oscillators.map(() => []);
  const oscGainParams: AudioParam[][] = params.oscillators.map(() => []);
  const oscPanParams: AudioParam[][] = params.oscillators.map(() => []);
  const oscFmParams: AudioParam[][] = params.oscillators.map(() => []);

  // Optional Direct Sub Oscillator (-1 / -2 oct clean sine or triangle)
  if (params.subOsc?.enabled && params.subOsc.level > 0.001) {
    const subOsc = ctx.createOscillator();
    subOsc.type = params.subOsc.shape === 'triangle' ? 'triangle' : 'sine';
    const subFreq = midiToFrequency(pitch + (params.subOsc.octave === -2 ? -24 : -12));
    subOsc.frequency.setValueAtTime(subFreq, startTime);
    glideEntries.push({ param: subOsc.detune, baseDetune: 0 });
    const subGain = ctx.createGain();
    subGain.gain.value = Math.max(0, Math.min(1, params.subOsc.level)) * 0.9;
    subOsc.connect(subGain);
    if (params.subOsc.directOut) {
      subGain.connect(directSum);
    } else if (params.filters[0].enabled) {
      subGain.connect(f1Stage.input);
    } else if (params.filters[1].enabled) {
      subGain.connect(f2Stage.input);
    } else {
      subGain.connect(directSum);
    }
    subOsc.start(startTime);
    oscStoppers.push(subOsc);
    nodesToCleanup.push(subOsc, subGain);
  }

  // Spawn dynamic Oscillators 1..N
  params.oscillators.forEach((oscCfg: DompicOscParams, oscIdx: number) => {
    if (!oscCfg.enabled) return;
    const prefix = `osc${oscIdx + 1}`;
    const levelMod = computeScalarMod(params, `${prefix}.level` as DompicModTargetId, velNorm);
    const panMod = computeScalarMod(params, `${prefix}.pan` as DompicModTargetId, velNorm);
    const wtMod = computeScalarMod(params, `${prefix}.wtPos` as DompicModTargetId, velNorm);
    const detuneMod = computeScalarMod(params, `${prefix}.unisonDetune` as DompicModTargetId, velNorm);
    const blendMod = computeScalarMod(params, `${prefix}.unisonBlend` as DompicModTargetId, velNorm);
    const warpMod = computeScalarMod(params, `${prefix}.warpAmount` as DompicModTargetId, velNorm);
    const pitchMod = computeScalarMod(params, `${prefix}.pitchSemis` as DompicModTargetId, velNorm);

    const effLevel = Math.max(0, Math.min(1, oscCfg.level + levelMod));
    if (effLevel <= 0.001) return;

    const effPan = Math.max(-1, Math.min(1, oscCfg.pan + panMod));
    const effWt = Math.max(0, Math.min(1, oscCfg.wtPos + wtMod));
    const effDetune = Math.max(0, Math.min(1, oscCfg.unisonDetune + detuneMod));
    const effBlend = Math.max(0, Math.min(1, (oscCfg.unisonBlend ?? 0.75) + blendMod));
    const stackMode: DompicUnisonStack = oscCfg.unisonStack ?? 'normal';
    const effWarp = Math.max(0, Math.min(1, oscCfg.warpAmount + warpMod));
    const effSemis = oscCfg.pitchSemis + pitchMod * 12;
    const voicesCount = Math.max(1, Math.min(16, Math.round(oscCfg.unisonVoices)));
    const { gains: unisonGains, isSide: unisonIsSide } = computeUnisonVoiceGains(voicesCount, effBlend);

    const oscBus = ctx.createGain();
    oscBus.gain.value = effLevel;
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
      !serialFilters &&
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

    // Pitched Audio Sample Oscillator (auto-synced to detected root MIDI note + cents)
    if (oscCfg.wavetableId === 'audioSample' && oscCfg.sampleAssetId) {
      const sampleBuf = getCachedAudioBufferForContext(oscCfg.sampleAssetId, ctx);
      if (!sampleBuf) return;

      const rootMidi = oscCfg.sampleRootMidi ?? 60;
      const rootCents = oscCfg.sampleRootCents ?? 0;
      const sampleBaseCents = (pitch + effSemis - rootMidi) * 100 + oscCfg.fineCents - rootCents;
      const maxSpreadCents = effDetune * 48;

      for (let v = 0; v < voicesCount; v++) {
        const normIdx = voicesCount === 1 ? 0 : (v / (voicesCount - 1)) * 2 - 1;
        const stackCents = getUnisonStackSemis(stackMode, v, voicesCount) * 100;
        const src = ctx.createBufferSource();
        src.buffer = sampleBuf;
        if (oscCfg.sampleLoop) {
          src.loop = true;
        }
        const voiceBaseDetune = sampleBaseCents + stackCents + normIdx * maxSpreadCents;
        src.detune.setValueAtTime(voiceBaseDetune, startTime);
        oscDetuneParams[oscIdx].push(src.detune);
        oscDetuneEntries[oscIdx].push({ param: src.detune, spread: normIdx });
        glideEntries.push({ param: src.detune, baseDetune: voiceBaseDetune });

        const panner = ctx.createStereoPanner();
        const spreadPan = normIdx * params.spread * (voicesCount > 1 ? 0.85 : 0);
        panner.pan.setValueAtTime(Math.max(-1, Math.min(1, effPan + spreadPan)), startTime);
        oscPanParams[oscIdx].push(panner.pan);

        const vGain = ctx.createGain();
        vGain.gain.value = unisonGains[v];
        if (unisonIsSide[v]) oscSideGainParams[oscIdx].push(vGain.gain);

        src.connect(vGain);
        vGain.connect(panner);
        panner.connect(oscBus);
        src.start(startTime);

        bufStoppers.push(src);
        nodesToCleanup.push(src, vGain, panner);
      }
      return;
    }

    // White Noise / Pink Noise pre-installed wavetables use looping AudioBufferSourceNode
    if (oscCfg.wavetableId === 'whiteNoise' || oscCfg.wavetableId === 'pinkNoise') {
      const noiseBuf = getNoiseBuffer(ctx, oscCfg.wavetableId);
      const src = ctx.createBufferSource();
      src.buffer = noiseBuf;
      src.loop = true;
      const panner = ctx.createStereoPanner();
      panner.pan.setValueAtTime(effPan, startTime);
      oscPanParams[oscIdx].push(panner.pan);
      src.connect(panner);
      panner.connect(oscBus);
      src.start(startTime, Math.random() * 1.5);
      bufStoppers.push(src);
      nodesToCleanup.push(src, panner);
      return;
    }

    const wave = getOscPeriodicWave(ctx, oscCfg, effWt, effWarp);
    const freq = midiToFrequency(pitch + effSemis) * Math.pow(2, oscCfg.fineCents / 1200);
    const maxSpreadCents = effDetune * 48;

    // Audio-rate FM (self or cross-osc from Osc 2/3) & Ring Mod (cross-osc from Osc 2/3)
    let fmGain: GainNode | null = null;
    let rmGain: GainNode | null = null;
    const isCrossFm = oscCfg.warpMode === 'fmFromOsc2' || oscCfg.warpMode === 'fmFromOsc3';
    const isCrossRm = oscCfg.warpMode === 'rmFromOsc2' || oscCfg.warpMode === 'rmFromOsc3';

    if ((oscCfg.warpMode === 'fm' || isCrossFm) && effWarp > 0.01) {
      const fmOsc = ctx.createOscillator();
      if (isCrossFm) {
        const modIdx = oscCfg.warpMode === 'fmFromOsc2' ? 1 : 2;
        const modCfg = params.oscillators[modIdx];
        if (modCfg && modCfg.wavetableId !== 'whiteNoise' && modCfg.wavetableId !== 'pinkNoise') {
          const modFreq = midiToFrequency(pitch + modCfg.pitchSemis) * Math.pow(2, modCfg.fineCents / 1200);
          fmOsc.setPeriodicWave(getOscPeriodicWave(ctx, modCfg, modCfg.wtPos, modCfg.warpAmount));
          fmOsc.frequency.setValueAtTime(modFreq, startTime);
        } else {
          fmOsc.type = 'sine';
          fmOsc.frequency.setValueAtTime(freq * 2.0, startTime);
        }
      } else {
        fmOsc.type = 'sine';
        fmOsc.frequency.setValueAtTime(freq * 2.0, startTime);
      }
      fmGain = ctx.createGain();
      fmGain.gain.setValueAtTime(freq * effWarp * (isCrossFm ? 4.5 : 2.8), startTime);
      fmOsc.connect(fmGain);
      fmOsc.start(startTime);
      glideEntries.push({ param: fmOsc.detune, baseDetune: 0 });
      oscStoppers.push(fmOsc);
      nodesToCleanup.push(fmOsc, fmGain);
      oscFmParams[oscIdx].push(fmGain.gain);
    } else if (isCrossRm && effWarp > 0.01) {
      const modIdx = oscCfg.warpMode === 'rmFromOsc2' ? 1 : 2;
      const modCfg = params.oscillators[modIdx];
      const rmOsc = ctx.createOscillator();
      if (modCfg && modCfg.wavetableId !== 'whiteNoise' && modCfg.wavetableId !== 'pinkNoise') {
        const modFreq = midiToFrequency(pitch + modCfg.pitchSemis) * Math.pow(2, modCfg.fineCents / 1200);
        rmOsc.setPeriodicWave(getOscPeriodicWave(ctx, modCfg, modCfg.wtPos, modCfg.warpAmount));
        rmOsc.frequency.setValueAtTime(modFreq, startTime);
      } else {
        rmOsc.type = 'sine';
        rmOsc.frequency.setValueAtTime(freq * 1.5, startTime);
      }
      const rmDepth = ctx.createGain();
      rmDepth.gain.value = effWarp * 0.95;
      rmGain = ctx.createGain();
      rmGain.gain.value = 1 - effWarp * 0.5;
      rmOsc.connect(rmDepth);
      rmDepth.connect(rmGain.gain);
      rmOsc.start(startTime);
      rmGain.connect(oscBus);
      glideEntries.push({ param: rmOsc.detune, baseDetune: 0 });
      oscStoppers.push(rmOsc);
      nodesToCleanup.push(rmOsc, rmDepth, rmGain);
      oscFmParams[oscIdx].push(rmDepth.gain);
    }

    const oscDest = rmGain ?? oscBus;

    const usePhaseRand = oscCfg.phaseRand > 0.001;
    for (let v = 0; v < voicesCount; v++) {
      const normIdx = voicesCount === 1 ? 0 : (v / (voicesCount - 1)) * 2 - 1;
      const stackCents = getUnisonStackSemis(stackMode, v, voicesCount) * 100;
      const osc = ctx.createOscillator();
      if (usePhaseRand && (voicesCount > 1 || oscCfg.phaseRand > 0.01)) {
        const randOffset = (Math.random() - 0.5) * oscCfg.phaseRand;
        const voicePhase = ((oscCfg.phase + randOffset) % 1 + 1) % 1;
        osc.setPeriodicWave(getOscPeriodicWave(ctx, oscCfg, effWt, effWarp, voicePhase));
      } else {
        osc.setPeriodicWave(wave);
      }
      osc.frequency.setValueAtTime(freq, startTime);
      const baseDetune = stackCents + normIdx * maxSpreadCents;
      osc.detune.setValueAtTime(baseDetune, startTime);
      oscDetuneParams[oscIdx].push(osc.detune);
      oscDetuneEntries[oscIdx].push({ param: osc.detune, spread: normIdx });
      glideEntries.push({ param: osc.detune, baseDetune });
      if (fmGain) {
        fmGain.connect(osc.frequency);
      }

      const panner = ctx.createStereoPanner();
      const spreadPan = normIdx * params.spread * (voicesCount > 1 ? 0.85 : 0);
      panner.pan.setValueAtTime(Math.max(-1, Math.min(1, effPan + spreadPan)), startTime);
      oscPanParams[oscIdx].push(panner.pan);

      const vGain = ctx.createGain();
      vGain.gain.value = unisonGains[v];
      if (unisonIsSide[v]) oscSideGainParams[oscIdx].push(vGain.gain);

      osc.connect(vGain);
      vGain.connect(panner);
      panner.connect(oscDest);
      osc.start(startTime);

      oscStoppers.push(osc);
      nodesToCleanup.push(osc, vGain, panner);
    }
  });

  // Apply initial Glide ramp if a previous note pitch was supplied
  if (glideFromPitch !== undefined && glideFromPitch !== pitch && glideSec > 0) {
    const fromOffsetCents = (glideFromPitch - pitch) * 100;
    for (const entry of glideEntries) {
      try {
        entry.param.setValueAtTime(entry.baseDetune + fromOffsetCents, startTime);
        entry.param.linearRampToValueAtTime(entry.baseDetune, startTime + glideSec);
      } catch {
        // Ignore AudioParam edge cases
      }
    }
  }

  // Apply ENV 1-3, LFO 1-4, and RAND 1-2 AudioParam modulations
  const lfoSourcesNeeded = new Map<DompicModSourceId, AudioBufferSourceNode>();
  const envModNotesRelease: Array<() => void> = [];

  for (const mod of params.mods) {
    if (Math.abs(mod.amount) < 0.002) continue;

    // 1. Envelope modulators (dynamic ENV 1..N)
    if (mod.source.startsWith('env')) {
      const eCfg = getEnvelopeBySource(params, mod.source);
      const eDel = Math.max(0, Math.min(2, eCfg.delay));
      const eAtk = Math.max(0.003, Math.min(4, eCfg.attack));
      const eHold = Math.max(0, Math.min(2, eCfg.hold));
      const eDec = Math.max(0.01, Math.min(5, eCfg.decay));
      const eSus = Math.max(0.0001, Math.min(1, eCfg.sustain));
      const eRel = Math.max(0.012, Math.min(5, eCfg.release));

      const tA = startTime + eDel;
      const tP = tA + eAtk;
      const tH = tP + eHold;
      const tD = tH + eDec;

      const oscMatch = mod.target.match(/^osc(\d+)\.(\w+)$/);
      if (mod.target === 'filter1.cutoff' || mod.target === 'filter2.cutoff') {
        const targets =
          mod.target === 'filter1.cutoff' ? f1Stage.cutoffDetuneTargets : f2Stage.cutoffDetuneTargets;
        for (const p of targets) {
          const baseCents = p.value;
          const peakCents = baseCents + mod.amount * CUTOFF_MOD_MAX_CENTS;
          const susCents = baseCents + mod.amount * CUTOFF_MOD_MAX_CENTS * eSus;
          p.setValueAtTime(baseCents, startTime);
          if (eDel > 0.001) p.setValueAtTime(baseCents, tA);
          p.linearRampToValueAtTime(peakCents, tP);
          if (eHold > 0.001) p.setValueAtTime(peakCents, tH);
          p.linearRampToValueAtTime(susCents, tD);
          if (scheduledDuration !== undefined) {
            const offT = Math.max(tP + 0.01, startTime + scheduledDuration);
            p.setValueAtTime(susCents, offT);
            p.linearRampToValueAtTime(baseCents, offT + eRel);
          } else {
            envModNotesRelease.push(() => {
              const nNow = ctx.currentTime;
              try {
                p.cancelScheduledValues(nNow);
                p.setValueAtTime(p.value, nNow);
                p.linearRampToValueAtTime(baseCents, nNow + eRel);
              } catch {
                // Ignore
              }
            });
          }
        }
      } else if (mod.target === 'filter1.blend' || mod.target === 'filter2.blend') {
        const bp = mod.target === 'filter1.blend' ? f1Stage.blendParam : f2Stage.blendParam;
        if (bp) {
          const baseX = bp.value;
          const peakX = Math.max(-1, Math.min(1, baseX + mod.amount * 2));
          const susX = Math.max(-1, Math.min(1, baseX + mod.amount * 2 * eSus));
          bp.setValueAtTime(baseX, startTime);
          if (eDel > 0.001) bp.setValueAtTime(baseX, tA);
          bp.linearRampToValueAtTime(peakX, tP);
          if (eHold > 0.001) bp.setValueAtTime(peakX, tH);
          bp.linearRampToValueAtTime(susX, tD);
          if (scheduledDuration !== undefined) {
            const offT = Math.max(tP + 0.01, startTime + scheduledDuration);
            bp.setValueAtTime(susX, offT);
            bp.linearRampToValueAtTime(baseX, offT + eRel);
          } else {
            envModNotesRelease.push(() => {
              const nNow = ctx.currentTime;
              try {
                bp.cancelScheduledValues(nNow);
                bp.setValueAtTime(bp.value, nNow);
                bp.linearRampToValueAtTime(baseX, nNow + eRel);
              } catch {
                // Ignore
              }
            });
          }
        }
      } else if (oscMatch && oscMatch[2] === 'pitchSemis') {
        const idx = Number(oscMatch[1]) - 1;
        for (const p of oscDetuneParams[idx] ?? []) {
          const baseCents = p.value;
          const peakCents = baseCents + mod.amount * 1200;
          const susCents = baseCents + mod.amount * 1200 * eSus;
          p.setValueAtTime(baseCents, startTime);
          if (eDel > 0.001) p.setValueAtTime(baseCents, tA);
          p.linearRampToValueAtTime(peakCents, tP);
          if (eHold > 0.001) p.setValueAtTime(peakCents, tH);
          p.linearRampToValueAtTime(susCents, tD);
        }
      } else if (oscMatch && oscMatch[2] === 'unisonDetune') {
        const idx = Number(oscMatch[1]) - 1;
        const entries = oscDetuneEntries[idx] ?? [];
        if (entries.some((e) => Math.abs(e.spread) > 0.001)) {
          const detuneEnv = ctx.createConstantSource();
          detuneEnv.offset.setValueAtTime(0, startTime);
          if (eDel > 0.001) detuneEnv.offset.setValueAtTime(0, tA);
          detuneEnv.offset.linearRampToValueAtTime(mod.amount * 48, tP);
          if (eHold > 0.001) detuneEnv.offset.setValueAtTime(mod.amount * 48, tH);
          detuneEnv.offset.linearRampToValueAtTime(mod.amount * 48 * eSus, tD);
          if (scheduledDuration !== undefined) {
            const offT = Math.max(tP + 0.01, startTime + scheduledDuration);
            detuneEnv.offset.setValueAtTime(mod.amount * 48 * eSus, offT);
            detuneEnv.offset.linearRampToValueAtTime(0, offT + eRel);
          } else {
            envModNotesRelease.push(() => {
              const nNow = ctx.currentTime;
              try {
                detuneEnv.offset.cancelScheduledValues(nNow);
                detuneEnv.offset.setValueAtTime(detuneEnv.offset.value, nNow);
                detuneEnv.offset.linearRampToValueAtTime(0, nNow + eRel);
              } catch {
                // Ignore
              }
            });
          }
          for (const entry of entries) {
            if (Math.abs(entry.spread) <= 0.001) continue;
            const sg = ctx.createGain();
            sg.gain.value = entry.spread;
            detuneEnv.connect(sg);
            sg.connect(entry.param);
            nodesToCleanup.push(sg);
          }
          detuneEnv.start(startTime);
          constStoppers.push(detuneEnv);
          nodesToCleanup.push(detuneEnv);
        }
      } else if (oscMatch && oscMatch[2] === 'unisonBlend') {
        const idx = Number(oscMatch[1]) - 1;
        for (const p of oscSideGainParams[idx] ?? []) {
          const baseG = p.value;
          const peakG = Math.max(0, Math.min(1.2, baseG + mod.amount * 0.5));
          const susG = Math.max(0, Math.min(1.2, baseG + mod.amount * 0.5 * eSus));
          p.setValueAtTime(baseG, startTime);
          if (eDel > 0.001) p.setValueAtTime(baseG, tA);
          p.linearRampToValueAtTime(peakG, tP);
          if (eHold > 0.001) p.setValueAtTime(peakG, tH);
          p.linearRampToValueAtTime(susG, tD);
        }
      } else if (oscMatch && oscMatch[2] === 'level') {
        const idx = Number(oscMatch[1]) - 1;
        for (const p of oscGainParams[idx] ?? []) {
          const baseG = p.value;
          const peakG = Math.max(0, Math.min(1.5, baseG + mod.amount * 0.6));
          const susG = Math.max(0, Math.min(1.5, baseG + mod.amount * 0.6 * eSus));
          p.setValueAtTime(baseG, startTime);
          if (eDel > 0.001) p.setValueAtTime(baseG, tA);
          p.linearRampToValueAtTime(peakG, tP);
          if (eHold > 0.001) p.setValueAtTime(peakG, tH);
          p.linearRampToValueAtTime(susG, tD);
        }
      } else if (mod.target === 'master.gain') {
        const baseG = voiceOutGain.gain.value;
        const peakG = Math.max(0.02, Math.min(1.6, baseG + mod.amount * 0.75));
        const susG = Math.max(0.02, Math.min(1.6, baseG + mod.amount * 0.75 * eSus));
        voiceOutGain.gain.setValueAtTime(baseG, startTime);
        if (eDel > 0.001) voiceOutGain.gain.setValueAtTime(baseG, tA);
        voiceOutGain.gain.linearRampToValueAtTime(peakG, tP);
        if (eHold > 0.001) voiceOutGain.gain.setValueAtTime(peakG, tH);
        voiceOutGain.gain.linearRampToValueAtTime(susG, tD);
      }
      continue;
    }

    // 2. Cyclic LFO 1..N & RAND 1-2 modulators
    if (mod.source.startsWith('lfo') || mod.source.startsWith('rand')) {
      let src = lfoSourcesNeeded.get(mod.source);
      if (!src) {
        if (mod.source.startsWith('lfo')) {
          const lfoIdx = Number(mod.source.replace('lfo', '')) - 1;
          const lfoCfg = params.lfos[lfoIdx];
          if (!lfoCfg) continue;
          src = ctx.createBufferSource();
          src.buffer = createLfoCycleBuffer(ctx, lfoCfg);
          src.loop = lfoCfg.mode !== 'env';
          const periodSec = Math.max(0.05, tempoToSeconds(lfoCfg.tempo, bpm));
          src.playbackRate.setValueAtTime((src.buffer.length / ctx.sampleRate) / periodSec, startTime);
          src.start(startTime + Math.max(0, lfoCfg.delay));
        } else {
          const randIdx = mod.source === 'rand1' ? 0 : 1;
          const randCfg = params.rands?.[randIdx];
          if (!randCfg) continue;
          src = ctx.createBufferSource();
          src.buffer = createRandCycleBuffer(ctx, randCfg, randIdx);
          src.loop = true;
          const stepSec = Math.max(0.05, tempoToSeconds(randCfg.tempo, bpm));
          const totalCycleSec = 64 * stepSec;
          src.playbackRate.setValueAtTime((src.buffer.length / ctx.sampleRate) / totalCycleSec, startTime);
          src.start(startTime);
        }
        lfoSourcesNeeded.set(mod.source, src);
        bufStoppers.push(src);
        nodesToCleanup.push(src);
      }

      const routeModToParams = (audioParams: AudioParam[] | undefined, scale: number) => {
        if (!audioParams || audioParams.length === 0) return;
        const g = ctx.createGain();
        g.gain.value = scale;
        src!.connect(g);
        audioParams.forEach((ap) => g.connect(ap));
        nodesToCleanup.push(g);
      };

      const oscMatch = mod.target.match(/^osc(\d+)\.(\w+)$/);
      if (mod.target === 'filter1.cutoff') {
        routeModToParams(f1Stage.cutoffDetuneTargets, mod.amount * CUTOFF_MOD_MAX_CENTS);
      } else if (mod.target === 'filter2.cutoff') {
        routeModToParams(f2Stage.cutoffDetuneTargets, mod.amount * CUTOFF_MOD_MAX_CENTS);
      } else if (mod.target === 'filter1.blend' && f1Stage.blendParam) {
        routeModToParams([f1Stage.blendParam], mod.amount * 2);
      } else if (mod.target === 'filter2.blend' && f2Stage.blendParam) {
        routeModToParams([f2Stage.blendParam], mod.amount * 2);
      } else if (mod.target === 'filter1.resonance') {
        routeModToParams(f1Stage.resTargets, mod.amount * 8);
      } else if (mod.target === 'filter2.resonance') {
        routeModToParams(f2Stage.resTargets, mod.amount * 8);
      } else if (oscMatch) {
        const idx = Number(oscMatch[1]) - 1;
        const prop = oscMatch[2];
        if (prop === 'level') routeModToParams(oscGainParams[idx], mod.amount * 0.45);
        else if (prop === 'pan') routeModToParams(oscPanParams[idx], mod.amount);
        else if (prop === 'pitchSemis') routeModToParams(oscDetuneParams[idx], mod.amount * 1200);
        else if (prop === 'warpAmount') routeModToParams(oscFmParams[idx], mod.amount * 450);
        else if (prop === 'unisonBlend') routeModToParams(oscSideGainParams[idx], mod.amount * 0.5);
        else if (prop === 'unisonDetune') {
          for (const entry of oscDetuneEntries[idx] ?? []) {
            if (Math.abs(entry.spread) <= 0.001) continue;
            const sg = ctx.createGain();
            sg.gain.value = mod.amount * 48 * entry.spread;
            src!.connect(sg);
            sg.connect(entry.param);
            nodesToCleanup.push(sg);
          }
        } else if (prop === 'wtPos') routeModToParams(oscDetuneParams[idx], mod.amount * 35);
      } else if (mod.target === 'master.gain') {
        routeModToParams([voiceOutGain.gain], mod.amount * 0.75);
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

  const primaryStopper = oscStoppers[0] ?? bufStoppers[0];
  if (primaryStopper) {
    primaryStopper.onended = cleanupAll;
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
    constStoppers.forEach((c) => c.stop(endTime));
  }

  let stopped = false;
  let currentGlideCents = 0;
  return {
    endTime,
    glideToPitch: (targetPitch: number, slideStartTime: number, slideEndTime: number) => {
      if (stopped) return;
      const targetCents = (targetPitch - pitch) * 100;
      const t0 = Math.max(startTime, slideStartTime);
      const t1 = Math.max(t0 + 0.005, slideEndTime);
      for (const entry of glideEntries) {
        try {
          entry.param.setValueAtTime(entry.baseDetune + currentGlideCents, t0);
          entry.param.linearRampToValueAtTime(entry.baseDetune + targetCents, t1);
        } catch {
          // Ignore AudioParam edge cases
        }
      }
      currentGlideCents = targetCents;
    },
    stop: (immediate = false) => {
      if (stopped) return;
      stopped = true;
      const now = ctx.currentTime;
      const rel = immediate ? 0.025 : release;
      envModNotesRelease.forEach((fn) => fn());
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
      constStoppers.forEach((c) => {
        try {
          c.stop(stopAt);
        } catch {
          // Already stopped
        }
      });
    },
  };
}
