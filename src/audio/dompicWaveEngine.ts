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
  DompicWaveParams,
  applyWarpToPhase,
  createDefaultMultibandBands,
  evaluateBasicShapesSample,
  evaluateCustomWaveSample,
  evaluateLfoCurve,
  tempoToSeconds,
} from '../types/dompicWave';
import { evaluateRandAtPhase } from './dompicModRuntime';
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
}

const HARMONICS = 64;

const waveCache = new WeakMap<BaseAudioContext, Map<string, PeriodicWave>>();
const driveCurveCache = new Map<number, Float32Array<ArrayBuffer>>();
const distCurveCache = new Map<string, Float32Array<ArrayBuffer>>();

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
  effWarpAmt: number
): PeriodicWave {
  const wtBucket = Math.round(Math.max(0, Math.min(1, effWt)) * 48);
  const warpBucket = osc.warpMode === 'none' ? 0 : Math.round(Math.max(0, Math.min(1, effWarpAmt)) * 32);
  const phaseBucket = Math.round(osc.phase * 16);
  const customSig =
    osc.customWave && osc.customWave.length >= 16
      ? `c:${osc.customWave.slice(0, 16).map((v) => Math.round(v * 50)).join(',')}`
      : osc.wavetableId === 'init'
      ? 'init'
      : `b:${wtBucket}`;
  const key = `${customSig}|${osc.warpMode}:${warpBucket}|p:${phaseBucket}`;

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
    const rawPhase = i / nLen + (osc.phase - 0.5);
    const p = applyWarpToPhase(rawPhase, osc.warpMode, normWarp);
    if (osc.customWave && osc.customWave.length >= 16) {
      samples[i] = evaluateCustomWaveSample(osc.customWave, p);
    } else if (osc.wavetableId === 'init') {
      const wp = ((p % 1) + 1) % 1;
      samples[i] = wp < 0.5 ? wp * 2 : wp * 2 - 2;
    } else {
      samples[i] = evaluateBasicShapesSample(normWt, p);
    }
  }

  const wave = buildPeriodicFromTimeSamples(ctx, samples);
  if (cache.size > 96) {
    const firstKey = cache.keys().next().value;
    if (firstKey !== undefined) cache.delete(firstKey);
  }
  cache.set(key, wave);
  return wave;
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
  private lastMbUpBuckets: [number, number, number] = [-1, -1, -1];
  private lastCompGlueBucket = -1;
  private compIsMultiband = true;

  // 3. Distortion (+ Bit Crush + Downsample)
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

  // 6. Delay (stereo ping-pong)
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

  // 7. Reverb + Master
  private readonly revDry: GainNode;
  private readonly revWet: GainNode;
  private readonly revLowCut: BiquadFilterNode;
  private readonly revConvolver: ConvolverNode;
  private readonly masterGain: GainNode;

  private lastIrSig = '';
  private lastChainSig = '';

  constructor(
    ctx: BaseAudioContext,
    destination: AudioNode,
    fx: DompicFxParams,
    bpm: number,
    masterLevel = 0.8,
    fullParams?: DompicWaveParams
  ) {
    this.ctx = ctx;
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

    // 3. Distortion Stage (+ Bit Crush + Sample-Rate Downsampler)
    const distIn = ctx.createGain();
    const distSum = ctx.createGain();
    this.distDownsampler = createDownsamplerStage(ctx);
    this.distShaper = ctx.createWaveShaper();
    this.distShaper.oversample = 'none';
    this.distTone = ctx.createBiquadFilter();
    this.distTone.type = 'lowpass';
    this.distWet = ctx.createGain();
    this.distDry = ctx.createGain();
    distIn.connect(this.distDry);
    distIn.connect(this.distDownsampler.input);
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

    this.stages = {
      eq: { input: eqIn, output: eqSum },
      compressor: { input: compIn, output: compSum },
      distortion: { input: distIn, output: distSum },
      chorus: { input: chorusIn, output: chorusSum },
      phaser: { input: phaserIn, output: phaserSum },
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

  update(
    fx: DompicFxParams,
    bpm: number,
    masterLevel: number,
    immediate = false,
    fullParams?: DompicWaveParams
  ): void {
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
      return computeScalarMod(fullParams, target);
    };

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

    // 2. Compressor (Single-Band or 3-Band Multiband)
    const compOn = inChain('compressor') && fx.compressor.enabled;
    const isMb = fx.compressor.multibandEnabled !== false;
    this.compIsMultiband = isMb;
    const kneeDb = Math.max(0, Math.min(30, fx.compressor.kneeDb ?? 8));

    setVal(this.comp.threshold, Math.max(-50, Math.min(0, fx.compressor.thresholdDb)));
    setVal(this.comp.ratio, Math.max(1, Math.min(20, fx.compressor.ratio)));
    setVal(this.comp.knee, kneeDb);
    setVal(this.comp.attack, Math.max(0.001, Math.min(0.25, fx.compressor.attackMs / 1000)));
    setVal(this.comp.release, Math.max(0.01, Math.min(1, fx.compressor.releaseMs / 1000)));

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
      setVal(c.threshold, Math.max(-48, Math.min(0, b.thresholdDb)));
      setVal(c.ratio, Math.max(1, Math.min(20, b.ratio)));
      setVal(c.knee, kneeDb);
      setVal(c.attack, Math.max(0.001, Math.min(0.25, b.attackMs / 1000)));
      setVal(c.release, Math.max(0.02, Math.min(1, b.releaseMs / 1000)));

      const upAmt = Math.max(0, Math.min(1, Math.max(b.upRatio, globalUp)));
      const upBucket = Math.round(upAmt * 25);
      if (upBucket !== this.lastMbUpBuckets[i]) {
        this.lastMbUpBuckets[i] = upBucket;
        this.mbUpShapers[i].curve = getUpwardPushCurve(upAmt);
      }

      const audible = anySolo ? b.solo && !b.muted : !b.muted;
      setVal(this.mbBandGains[i].gain, audible ? Math.pow(10, Math.max(-12, Math.min(18, b.gainDb)) / 20) : 0);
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
    setVal(this.compWet.gain, compOn ? 1 : 0);
    setVal(this.compDry.gain, compOn ? 0 : 1);

    // 3. Distortion (+ Bit Crush + Downsample)
    const distOn = inChain('distortion') && fx.distortion.enabled;
    const effDistDrive = Math.max(0, Math.min(1, fx.distortion.drive + macroFxMod('fx.distortionDrive')));
    const effDistMix = distOn ? Math.max(0, Math.min(1, fx.distortion.mix + macroFxMod('fx.distortionMix'))) : 0;
    const bitCrush = Math.max(0, Math.min(1, fx.distortion.bitCrush ?? 0));
    const downsample = Math.max(0, Math.min(1, fx.distortion.downsample ?? 0));
    this.distDownsampler.setAmount(distOn ? downsample : 0);
    const distSig = `${fx.distortion.mode}:${Math.round(effDistDrive * 40)}:${Math.round(bitCrush * 40)}`;
    if (distSig !== this.lastDistSig) {
      this.lastDistSig = distSig;
      this.distShaper.curve = getDistortionCurve(fx.distortion.mode, effDistDrive, bitCrush);
      this.distShaper.oversample = bitCrush > 0.02 || fx.distortion.mode === 'bitcrush' ? 'none' : '2x';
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
    try {
      this.chorusLfo.stop();
      this.phaserLfo.stop();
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
  const cutoffMod = computeScalarMod(params, `${targetPrefix}.cutoff` as DompicModTargetId, velocityNorm);
  const resMod = computeScalarMod(params, `${targetPrefix}.resonance` as DompicModTargetId, velocityNorm);
  const driveMod = computeScalarMod(params, `${targetPrefix}.drive` as DompicModTargetId, velocityNorm);
  const mixMod = computeScalarMod(params, `${targetPrefix}.mix` as DompicModTargetId, velocityNorm);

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

function getEnvelopeBySource(params: DompicWaveParams, source: 'env1' | 'env2' | 'env3'): DompicEnvelopeParams {
  if (source === 'env2') return params.envelopes?.[1] ?? params.env1;
  if (source === 'env3') return params.envelopes?.[2] ?? params.env1;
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

  f1Stage.output.connect(envGain);
  f2Stage.output.connect(envGain);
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

  const oscDetuneParams: [AudioParam[], AudioParam[], AudioParam[]] = [[], [], []];
  const oscGainParams: [AudioParam[], AudioParam[], AudioParam[]] = [[], [], []];
  const oscPanParams: [AudioParam[], AudioParam[], AudioParam[]] = [[], [], []];
  const oscFmParams: [AudioParam[], AudioParam[], AudioParam[]] = [[], [], []];

  // Spawn Oscillators 1..3
  params.oscillators.forEach((oscCfg: DompicOscParams, oscIdx: number) => {
    if (!oscCfg.enabled) return;
    const prefix = `osc${oscIdx + 1}` as 'osc1' | 'osc2' | 'osc3';
    const levelMod = computeScalarMod(params, `${prefix}.level` as DompicModTargetId, velNorm);
    const panMod = computeScalarMod(params, `${prefix}.pan` as DompicModTargetId, velNorm);
    const wtMod = computeScalarMod(params, `${prefix}.wtPos` as DompicModTargetId, velNorm);
    const detuneMod = computeScalarMod(params, `${prefix}.unisonDetune` as DompicModTargetId, velNorm);
    const warpMod = computeScalarMod(params, `${prefix}.warpAmount` as DompicModTargetId, velNorm);
    const pitchMod = computeScalarMod(params, `${prefix}.pitchSemis` as DompicModTargetId, velNorm);

    const effLevel = Math.max(0, Math.min(1, oscCfg.level + levelMod));
    if (effLevel <= 0.001) return;

    const effPan = Math.max(-1, Math.min(1, oscCfg.pan + panMod));
    const effWt = Math.max(0, Math.min(1, oscCfg.wtPos + wtMod));
    const effDetune = Math.max(0, Math.min(1, oscCfg.unisonDetune + detuneMod));
    const effWarp = Math.max(0, Math.min(1, oscCfg.warpAmount + warpMod));
    const effSemis = oscCfg.pitchSemis + pitchMod * 12;
    const voicesCount = Math.max(1, Math.min(8, Math.round(oscCfg.unisonVoices)));

    const wave = getOscPeriodicWave(ctx, oscCfg, effWt, effWarp);
    const freq = midiToFrequency(pitch + effSemis) * Math.pow(2, oscCfg.fineCents / 1200);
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

    // Optional audio-rate FM modulator when Warp mode is FM
    let fmGain: GainNode | null = null;
    if (oscCfg.warpMode === 'fm' && effWarp > 0.01) {
      const fmOsc = ctx.createOscillator();
      fmOsc.type = 'sine';
      fmOsc.frequency.setValueAtTime(freq * 2.0, startTime);
      fmGain = ctx.createGain();
      fmGain.gain.setValueAtTime(freq * effWarp * 2.8, startTime);
      fmOsc.connect(fmGain);
      fmOsc.start(startTime);
      oscStoppers.push(fmOsc);
      nodesToCleanup.push(fmOsc, fmGain);
      oscFmParams[oscIdx].push(fmGain.gain);
    }

    for (let v = 0; v < voicesCount; v++) {
      const normIdx = voicesCount === 1 ? 0 : (v / (voicesCount - 1)) * 2 - 1;
      const osc = ctx.createOscillator();
      osc.setPeriodicWave(wave);
      osc.frequency.setValueAtTime(freq, startTime);
      osc.detune.setValueAtTime(normIdx * maxSpreadCents, startTime);
      oscDetuneParams[oscIdx].push(osc.detune);
      if (fmGain) {
        fmGain.connect(osc.frequency);
      }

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

  // Apply ENV 1-3, LFO 1-4, and RAND 1-2 AudioParam modulations
  const lfoSourcesNeeded = new Map<DompicModSourceId, AudioBufferSourceNode>();
  const envModNotesRelease: Array<() => void> = [];

  for (const mod of params.mods) {
    if (Math.abs(mod.amount) < 0.002) continue;

    // 1. Envelope modulators (ENV 1, ENV 2, ENV 3)
    if (mod.source === 'env1' || mod.source === 'env2' || mod.source === 'env3') {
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

      if (mod.target === 'filter1.cutoff' || mod.target === 'filter2.cutoff') {
        const targets = mod.target === 'filter1.cutoff' ? f1Stage.cutoffTargets : f2Stage.cutoffTargets;
        for (const p of targets) {
          const baseHz = p.value;
          const peakHz = Math.max(25, Math.min(20000, baseHz * Math.pow(2, mod.amount * 4.2)));
          const susHz = Math.max(25, Math.min(20000, baseHz * Math.pow(2, mod.amount * 4.2 * eSus)));
          p.setValueAtTime(baseHz, startTime);
          if (eDel > 0.001) p.setValueAtTime(baseHz, tA);
          p.linearRampToValueAtTime(peakHz, tP);
          if (eHold > 0.001) p.setValueAtTime(peakHz, tH);
          p.exponentialRampToValueAtTime(Math.max(25, susHz), tD);
          if (scheduledDuration !== undefined) {
            const offT = Math.max(tP + 0.01, startTime + scheduledDuration);
            p.setValueAtTime(Math.max(25, susHz), offT);
            p.exponentialRampToValueAtTime(Math.max(25, baseHz), offT + eRel);
          } else {
            envModNotesRelease.push(() => {
              const nNow = ctx.currentTime;
              try {
                p.cancelScheduledValues(nNow);
                p.setValueAtTime(Math.max(25, p.value), nNow);
                p.exponentialRampToValueAtTime(Math.max(25, baseHz), nNow + eRel);
              } catch {
                // Ignore
              }
            });
          }
        }
      } else if (
        mod.target === 'osc1.pitchSemis' ||
        mod.target === 'osc2.pitchSemis' ||
        mod.target === 'osc3.pitchSemis'
      ) {
        const idx = mod.target === 'osc1.pitchSemis' ? 0 : mod.target === 'osc2.pitchSemis' ? 1 : 2;
        for (const p of oscDetuneParams[idx]) {
          const baseCents = p.value;
          const peakCents = baseCents + mod.amount * 1200;
          const susCents = baseCents + mod.amount * 1200 * eSus;
          p.setValueAtTime(baseCents, startTime);
          if (eDel > 0.001) p.setValueAtTime(baseCents, tA);
          p.linearRampToValueAtTime(peakCents, tP);
          if (eHold > 0.001) p.setValueAtTime(peakCents, tH);
          p.linearRampToValueAtTime(susCents, tD);
        }
      } else if (
        mod.target === 'osc1.level' ||
        mod.target === 'osc2.level' ||
        mod.target === 'osc3.level'
      ) {
        const idx = mod.target === 'osc1.level' ? 0 : mod.target === 'osc2.level' ? 1 : 2;
        for (const p of oscGainParams[idx]) {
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

    // 2. Cyclic LFO 1-4 & RAND 1-2 modulators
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
          // 64 steps per buffer -> total cycle duration = 64 * stepSec
          const totalCycleSec = 64 * stepSec;
          src.playbackRate.setValueAtTime((src.buffer.length / ctx.sampleRate) / totalCycleSec, startTime);
          src.start(startTime);
        }
        lfoSourcesNeeded.set(mod.source, src);
        bufStoppers.push(src);
        nodesToCleanup.push(src);
      }

      const routeModToParams = (audioParams: AudioParam[], scale: number) => {
        if (audioParams.length === 0) return;
        const g = ctx.createGain();
        g.gain.value = scale;
        src!.connect(g);
        audioParams.forEach((ap) => g.connect(ap));
        nodesToCleanup.push(g);
      };

      if (mod.target === 'filter1.cutoff') {
        routeModToParams(f1Stage.cutoffTargets, mod.amount * 4200);
      } else if (mod.target === 'filter2.cutoff') {
        routeModToParams(f2Stage.cutoffTargets, mod.amount * 4200);
      } else if (mod.target === 'filter1.resonance') {
        routeModToParams(f1Stage.resTargets, mod.amount * 8);
      } else if (mod.target === 'filter2.resonance') {
        routeModToParams(f2Stage.resTargets, mod.amount * 8);
      } else if (mod.target === 'osc1.level') {
        routeModToParams(oscGainParams[0], mod.amount * 0.45);
      } else if (mod.target === 'osc2.level') {
        routeModToParams(oscGainParams[1], mod.amount * 0.45);
      } else if (mod.target === 'osc3.level') {
        routeModToParams(oscGainParams[2], mod.amount * 0.45);
      } else if (mod.target === 'osc1.pan') {
        routeModToParams(oscPanParams[0], mod.amount);
      } else if (mod.target === 'osc2.pan') {
        routeModToParams(oscPanParams[1], mod.amount);
      } else if (mod.target === 'osc3.pan') {
        routeModToParams(oscPanParams[2], mod.amount);
      } else if (mod.target === 'osc1.pitchSemis') {
        routeModToParams(oscDetuneParams[0], mod.amount * 1200);
      } else if (mod.target === 'osc2.pitchSemis') {
        routeModToParams(oscDetuneParams[1], mod.amount * 1200);
      } else if (mod.target === 'osc3.pitchSemis') {
        routeModToParams(oscDetuneParams[2], mod.amount * 1200);
      } else if (mod.target === 'osc1.warpAmount') {
        routeModToParams(oscFmParams[0], mod.amount * 450);
      } else if (mod.target === 'osc2.warpAmount') {
        routeModToParams(oscFmParams[1], mod.amount * 450);
      } else if (mod.target === 'osc3.warpAmount') {
        routeModToParams(oscFmParams[2], mod.amount * 450);
      } else if (mod.target === 'osc1.unisonDetune' || mod.target === 'osc1.wtPos') {
        routeModToParams(oscDetuneParams[0], mod.amount * 35);
      } else if (mod.target === 'osc2.unisonDetune' || mod.target === 'osc2.wtPos') {
        routeModToParams(oscDetuneParams[1], mod.amount * 35);
      } else if (mod.target === 'osc3.unisonDetune' || mod.target === 'osc3.wtPos') {
        routeModToParams(oscDetuneParams[2], mod.amount * 35);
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
    },
  };
}
