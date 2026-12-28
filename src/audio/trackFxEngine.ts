import {
  DompicDistortionMode,
  DompicEqBandType,
  createDefaultMultibandBands,
  resolveCompressorMode,
  tempoToSeconds,
} from '../types/dompicWave';
import {
  TrackFxId,
  TrackFxParams,
  getDompicMultiAmpPreset,
  normalizeTrackFxParams,
} from '../types/trackFx';
import {
  DownsamplerHandle,
  NoiseGateHandle,
  createDownsamplerStage,
  createNoiseGateStage,
  getAmpDistortionCurve,
  getDistortionCurve,
  getExciterCurve,
  getGlueSaturationCurve,
  getTapeSaturationCurve,
  getUpwardPushCurve,
} from './dspHelpers';

export interface CompressorTelemetry {
  multiband: boolean;
  singleGrDb: number;
  bandGrDb: [number, number, number];
}

interface FxStage {
  input: AudioNode;
  output: AudioNode;
}

const ottCurveCache = new Map<number, Float32Array<ArrayBuffer>>();

function dbToGain(db: number): number {
  return Math.pow(10, db / 20);
}

function getOttPushCurve(depthBucket: number): Float32Array<ArrayBuffer> {
  const existing = ottCurveCache.get(depthBucket);
  if (existing) return existing;

  const n = 512;
  const curve = new Float32Array(new ArrayBuffer(n * 4));
  const amt = depthBucket / 20;
  for (let i = 0; i < n; i++) {
    const x = (i * 2) / (n - 1) - 1;
    // Gentle upward push on quiet transients + soft brick ceiling near 1.0
    const sign = x < 0 ? -1 : 1;
    const absX = Math.abs(x);
    const upward = absX < 0.0001 ? 0 : Math.pow(absX, 1 - amt * 0.28);
    curve[i] = sign * Math.tanh(upward * (1 + amt * 0.65)) / Math.tanh(1 + amt * 0.65);
  }
  ottCurveCache.set(depthBucket, curve);
  return curve;
}

function getLimiterCeilingCurve(ceilingDb: number): Float32Array<ArrayBuffer> {
  const n = 512;
  const curve = new Float32Array(new ArrayBuffer(n * 4));
  const ceil = Math.max(0.08, Math.min(1, dbToGain(ceilingDb)));
  for (let i = 0; i < n; i++) {
    const x = (i * 2) / (n - 1) - 1;
    curve[i] = ceil * Math.tanh(x / ceil);
  }
  return curve;
}

function createDompicReverbIR(
  ctx: BaseAudioContext,
  size: number,
  decaySec: number,
  damping: number
): AudioBuffer {
  const safeDur = Math.max(0.25, Math.min(6.0, decaySec * (0.55 + size * 0.7)));
  const length = Math.floor(ctx.sampleRate * safeDur);
  const impulse = ctx.createBuffer(2, length, ctx.sampleRate);
  const lpAlpha = 0.06 + (1 - Math.max(0, Math.min(1, damping))) * 0.42;
  const decayPower = 1.9 + (1 - Math.max(0, Math.min(1, size))) * 2.4;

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

export class TrackFxBus {
  readonly input: GainNode;
  readonly output: GainNode;
  readonly analyser: AnalyserNode | null;
  private readonly ctx: BaseAudioContext;
  private readonly stages: Record<TrackFxId, FxStage>;

  // 1. EQ
  private readonly eqBands: BiquadFilterNode[];
  private readonly eqDry: GainNode;
  private readonly eqWet: GainNode;

  // 2. OTT Multiband
  private readonly ottInGain: GainNode;
  private readonly ottLowFilter: BiquadFilterNode;
  private readonly ottMidHp: BiquadFilterNode;
  private readonly ottMidLp: BiquadFilterNode;
  private readonly ottHighFilter: BiquadFilterNode;
  private readonly ottLowComp: DynamicsCompressorNode;
  private readonly ottMidComp: DynamicsCompressorNode;
  private readonly ottHighComp: DynamicsCompressorNode;
  private readonly ottLowShape: WaveShaperNode;
  private readonly ottMidShape: WaveShaperNode;
  private readonly ottHighShape: WaveShaperNode;
  private readonly ottLowGain: GainNode;
  private readonly ottMidGain: GainNode;
  private readonly ottHighGain: GainNode;
  private readonly ottOutGain: GainNode;
  private readonly ottDry: GainNode;
  private readonly ottWet: GainNode;
  private lastOttBucket = -1;

  // 3. Compressor (Single-band + 3-band Multiband with Upward lift & Glue sat)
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
  private readonly compDry: GainNode;
  private readonly compWet: GainNode;
  private lastMbUpBuckets: [string, string, string] = ['', '', ''];
  private lastCompGlueBucket = -1;
  private compIsMultiband = true;

  // 4. Limiter
  private readonly limInGain: GainNode;
  private readonly limComp: DynamicsCompressorNode;
  private readonly limClip: WaveShaperNode;
  private readonly limDry: GainNode;
  private readonly limWet: GainNode;
  private lastLimCeiling = 999;

  // 5. De-Esser (Split-band high-frequency attenuation)
  private readonly deEssLowPass: BiquadFilterNode;
  private readonly deEssHighPass: BiquadFilterNode;
  private readonly deEssComp: DynamicsCompressorNode;
  private readonly deEssHighGain: GainNode;
  private readonly deEssDry: GainNode;
  private readonly deEssWet: GainNode;

  // 6. Distortion (+ Bit Crush + Downsample)
  private readonly distDownsampler: DownsamplerHandle;
  private readonly distShaper: WaveShaperNode;
  private readonly distTone: BiquadFilterNode;
  private readonly distDry: GainNode;
  private readonly distWet: GainNode;
  private lastDistSig = '';

  // 6b. DompicMultiAmp (Pre-Tight HP -> Tube/Modern WaveShaper -> 3-Band Tone Stack + Presence -> Cab LP -> Output)
  private readonly ampTightHp: BiquadFilterNode;
  private readonly ampPreGain: GainNode;
  private readonly ampShaper: WaveShaperNode;
  private readonly ampBass: BiquadFilterNode;
  private readonly ampMid: BiquadFilterNode;
  private readonly ampTreble: BiquadFilterNode;
  private readonly ampPresence: BiquadFilterNode;
  private readonly ampCabLp: BiquadFilterNode;
  private readonly ampOutGain: GainNode;
  private readonly ampDry: GainNode;
  private readonly ampWet: GainNode;
  private lastAmpSig = '';

  // 7. Chorus
  private readonly chorusDelayL: DelayNode;
  private readonly chorusDelayR: DelayNode;
  private readonly chorusDelayL2: DelayNode;
  private readonly chorusDelayR2: DelayNode;
  private readonly chorusLfo: OscillatorNode;
  private readonly chorusLfoGainL: GainNode;
  private readonly chorusLfoGainR: GainNode;
  private readonly chorusLfoGainL2: GainNode;
  private readonly chorusLfoGainR2: GainNode;
  private readonly chorusVoice2Gain: GainNode;
  private readonly chorusFbL: GainNode;
  private readonly chorusFbR: GainNode;
  private readonly chorusDry: GainNode;
  private readonly chorusWet: GainNode;

  // 8. Phaser
  private readonly phaserStages: BiquadFilterNode[];
  private readonly phaserLfo: OscillatorNode;
  private readonly phaserLfoGain: GainNode;
  private readonly phaserFb: GainNode;
  private readonly phaserTap4: GainNode;
  private readonly phaserTap6: GainNode;
  private readonly phaserDry: GainNode;
  private readonly phaserWet: GainNode;

  // 9. DOMPICReverb
  private readonly revDry: GainNode;
  private readonly revWet: GainNode;
  private readonly revLowCut: BiquadFilterNode;
  private readonly revPreDelay: DelayNode;
  private readonly revConvolver: ConvolverNode;
  private lastIrSig = '';

  // 10. Delay
  private readonly delayDry: GainNode;
  private readonly delayWet: GainNode;
  private readonly delayL: DelayNode;
  private readonly delayR: DelayNode;
  private readonly delayFbL: GainNode;
  private readonly delayFbR: GainNode;
  private readonly delayCrossLtoR: GainNode;
  private readonly delayCrossRtoL: GainNode;
  private readonly delayFilter: BiquadFilterNode;

  // 11. Stereo Width / Imager
  private readonly widthMidSumL: GainNode;
  private readonly widthMidSumR: GainNode;
  private readonly widthSideL: GainNode;
  private readonly widthSideR: GainNode;
  private readonly widthSideScaleL: GainNode;
  private readonly widthSideScaleR: GainNode;
  private readonly widthBassMonoHP: BiquadFilterNode;

  // 12. Tone Filter
  private readonly toneFilter: BiquadFilterNode;
  private readonly filterDry: GainNode;
  private readonly filterWet: GainNode;

  // 13. Tape Saturator
  private readonly satWarmShelf: BiquadFilterNode;
  private readonly satShaper: WaveShaperNode;
  private readonly satToneLP: BiquadFilterNode;
  private readonly satDry: GainNode;
  private readonly satWet: GainNode;
  private lastSatSig = '';

  // 14. Harmonic Exciter
  private readonly excHP: BiquadFilterNode;
  private readonly excShaper: WaveShaperNode;
  private readonly excAirShelf: BiquadFilterNode;
  private readonly excDry: GainNode;
  private readonly excWet: GainNode;
  private lastExcBucket = -1;

  // 15. Jet Flanger
  private readonly flangeDelayL: DelayNode;
  private readonly flangeDelayR: DelayNode;
  private readonly flangeLfo: OscillatorNode;
  private readonly flangeLfoGainL: GainNode;
  private readonly flangeLfoGainR: GainNode;
  private readonly flangeFbL: GainNode;
  private readonly flangeFbR: GainNode;
  private readonly flangeDry: GainNode;
  private readonly flangeWet: GainNode;

  // 16. Tremolo / Auto-Pan
  private readonly tremGainL: GainNode;
  private readonly tremGainR: GainNode;
  private readonly tremLfo: OscillatorNode;
  private readonly tremLfoGainL: GainNode;
  private readonly tremLfoGainR: GainNode;
  private readonly tremDry: GainNode;
  private readonly tremWet: GainNode;

  // 17. Noise Gate
  private readonly gateHandle: NoiseGateHandle;
  private readonly gateDry: GainNode;
  private readonly gateWet: GainNode;

  private lastChainSig = '';

  constructor(
    ctx: BaseAudioContext,
    destination: AudioNode,
    fx: TrackFxParams,
    bpm: number
  ) {
    this.ctx = ctx;
    this.input = ctx.createGain();
    this.input.gain.value = 1;
    this.output = ctx.createGain();
    this.output.gain.value = 1;

    // 1. EQ Stage
    const eqIn = ctx.createGain();
    const eqSum = ctx.createGain();
    this.eqBands = Array.from({ length: 6 }, () => ctx.createBiquadFilter());
    this.eqDry = ctx.createGain();
    this.eqWet = ctx.createGain();
    eqIn.connect(this.eqDry);
    this.eqDry.connect(eqSum);
    eqIn.connect(this.eqBands[0]);
    for (let i = 0; i < this.eqBands.length - 1; i++) {
      this.eqBands[i].connect(this.eqBands[i + 1]);
    }
    this.eqBands[this.eqBands.length - 1].connect(this.eqWet);
    this.eqWet.connect(eqSum);

    // 2. OTT Multiband Stage
    const ottIn = ctx.createGain();
    const ottSum = ctx.createGain();
    this.ottInGain = ctx.createGain();
    this.ottLowFilter = ctx.createBiquadFilter();
    this.ottLowFilter.type = 'lowpass';
    this.ottLowFilter.frequency.value = 180;
    this.ottLowFilter.Q.value = 0.707;

    this.ottMidHp = ctx.createBiquadFilter();
    this.ottMidHp.type = 'highpass';
    this.ottMidHp.frequency.value = 180;
    this.ottMidHp.Q.value = 0.707;
    this.ottMidLp = ctx.createBiquadFilter();
    this.ottMidLp.type = 'lowpass';
    this.ottMidLp.frequency.value = 2600;
    this.ottMidLp.Q.value = 0.707;

    this.ottHighFilter = ctx.createBiquadFilter();
    this.ottHighFilter.type = 'highpass';
    this.ottHighFilter.frequency.value = 2600;
    this.ottHighFilter.Q.value = 0.707;

    this.ottLowComp = ctx.createDynamicsCompressor();
    this.ottMidComp = ctx.createDynamicsCompressor();
    this.ottHighComp = ctx.createDynamicsCompressor();
    [this.ottLowComp, this.ottMidComp, this.ottHighComp].forEach((c) => {
      c.threshold.value = -26;
      c.ratio.value = 6.5;
      c.knee.value = 6;
    });

    this.ottLowShape = ctx.createWaveShaper();
    this.ottMidShape = ctx.createWaveShaper();
    this.ottHighShape = ctx.createWaveShaper();
    this.ottLowGain = ctx.createGain();
    this.ottMidGain = ctx.createGain();
    this.ottHighGain = ctx.createGain();
    this.ottOutGain = ctx.createGain();
    this.ottDry = ctx.createGain();
    this.ottWet = ctx.createGain();

    ottIn.connect(this.ottDry);
    this.ottDry.connect(ottSum);
    ottIn.connect(this.ottInGain);

    this.ottInGain.connect(this.ottLowFilter);
    this.ottLowFilter.connect(this.ottLowComp);
    this.ottLowComp.connect(this.ottLowShape);
    this.ottLowShape.connect(this.ottLowGain);
    this.ottLowGain.connect(this.ottOutGain);

    this.ottInGain.connect(this.ottMidHp);
    this.ottMidHp.connect(this.ottMidLp);
    this.ottMidLp.connect(this.ottMidComp);
    this.ottMidComp.connect(this.ottMidShape);
    this.ottMidShape.connect(this.ottMidGain);
    this.ottMidGain.connect(this.ottOutGain);

    this.ottInGain.connect(this.ottHighFilter);
    this.ottHighFilter.connect(this.ottHighComp);
    this.ottHighComp.connect(this.ottHighShape);
    this.ottHighShape.connect(this.ottHighGain);
    this.ottHighGain.connect(this.ottOutGain);

    this.ottOutGain.connect(this.ottWet);
    this.ottWet.connect(ottSum);

    // 3. Compressor Stage (Single-Band + 3-Band Multiband + Upward Lift + Glue Sat)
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
    this.compDry = ctx.createGain();
    this.compWet = ctx.createGain();

    compIn.connect(this.compDry);
    this.compDry.connect(compSum);

    // Single-band branch
    compIn.connect(this.comp);
    this.comp.connect(this.compSingleWet);
    this.compSingleWet.connect(compMerge);

    // 3-Band Multiband branch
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

    // 4. Limiter Stage
    const limIn = ctx.createGain();
    const limSum = ctx.createGain();
    this.limInGain = ctx.createGain();
    this.limComp = ctx.createDynamicsCompressor();
    this.limComp.ratio.value = 20;
    this.limComp.knee.value = 0;
    this.limComp.attack.value = 0.001;
    this.limClip = ctx.createWaveShaper();
    this.limClip.oversample = '2x';
    this.limDry = ctx.createGain();
    this.limWet = ctx.createGain();
    limIn.connect(this.limDry);
    limIn.connect(this.limInGain);
    this.limInGain.connect(this.limComp);
    this.limComp.connect(this.limClip);
    this.limClip.connect(this.limWet);
    this.limDry.connect(limSum);
    this.limWet.connect(limSum);

    // 5. De-Esser Stage
    const deEssIn = ctx.createGain();
    const deEssSum = ctx.createGain();
    this.deEssLowPass = ctx.createBiquadFilter();
    this.deEssLowPass.type = 'lowpass';
    this.deEssHighPass = ctx.createBiquadFilter();
    this.deEssHighPass.type = 'highpass';
    this.deEssComp = ctx.createDynamicsCompressor();
    this.deEssComp.attack.value = 0.0015;
    this.deEssComp.release.value = 0.055;
    this.deEssComp.knee.value = 4;
    this.deEssHighGain = ctx.createGain();
    this.deEssDry = ctx.createGain();
    this.deEssWet = ctx.createGain();

    deEssIn.connect(this.deEssDry);
    this.deEssDry.connect(deEssSum);
    deEssIn.connect(this.deEssLowPass);
    this.deEssLowPass.connect(this.deEssWet);
    deEssIn.connect(this.deEssHighPass);
    this.deEssHighPass.connect(this.deEssComp);
    this.deEssComp.connect(this.deEssHighGain);
    this.deEssHighGain.connect(this.deEssWet);
    this.deEssWet.connect(deEssSum);

    // 6. Distortion Stage (+ Bit Crush + Sample-Rate Downsampler)
    const distIn = ctx.createGain();
    const distSum = ctx.createGain();
    this.distDownsampler = createDownsamplerStage(ctx);
    this.distShaper = ctx.createWaveShaper();
    this.distShaper.oversample = 'none';
    this.distTone = ctx.createBiquadFilter();
    this.distTone.type = 'lowpass';
    this.distDry = ctx.createGain();
    this.distWet = ctx.createGain();
    distIn.connect(this.distDry);
    distIn.connect(this.distDownsampler.input);
    this.distDownsampler.output.connect(this.distShaper);
    this.distShaper.connect(this.distTone);
    this.distTone.connect(this.distWet);
    this.distDry.connect(distSum);
    this.distWet.connect(distSum);

    // 6b. DompicMultiAmp Stage
    const ampIn = ctx.createGain();
    const ampSum = ctx.createGain();
    this.ampTightHp = ctx.createBiquadFilter();
    this.ampTightHp.type = 'highpass';
    this.ampTightHp.Q.value = 0.707;
    this.ampPreGain = ctx.createGain();
    this.ampShaper = ctx.createWaveShaper();
    this.ampShaper.oversample = '2x';
    this.ampBass = ctx.createBiquadFilter();
    this.ampBass.type = 'lowshelf';
    this.ampBass.frequency.value = 140;
    this.ampMid = ctx.createBiquadFilter();
    this.ampMid.type = 'peaking';
    this.ampMid.Q.value = 1.05;
    this.ampTreble = ctx.createBiquadFilter();
    this.ampTreble.type = 'highshelf';
    this.ampTreble.frequency.value = 2800;
    this.ampPresence = ctx.createBiquadFilter();
    this.ampPresence.type = 'peaking';
    this.ampPresence.frequency.value = 4600;
    this.ampPresence.Q.value = 0.9;
    this.ampCabLp = ctx.createBiquadFilter();
    this.ampCabLp.type = 'lowpass';
    this.ampOutGain = ctx.createGain();
    this.ampDry = ctx.createGain();
    this.ampWet = ctx.createGain();

    ampIn.connect(this.ampDry);
    ampIn.connect(this.ampTightHp);
    this.ampTightHp.connect(this.ampPreGain);
    this.ampPreGain.connect(this.ampShaper);
    this.ampShaper.connect(this.ampBass);
    this.ampBass.connect(this.ampMid);
    this.ampMid.connect(this.ampTreble);
    this.ampTreble.connect(this.ampPresence);
    this.ampPresence.connect(this.ampCabLp);
    this.ampCabLp.connect(this.ampOutGain);
    this.ampOutGain.connect(this.ampWet);
    this.ampDry.connect(ampSum);
    this.ampWet.connect(ampSum);

    // 7. Chorus Stage (2 or 4 voices)
    const chorusIn = ctx.createGain();
    const chorusSum = ctx.createGain();
    const chorusSplitter = ctx.createChannelSplitter(2);
    const chorusMerger = ctx.createChannelMerger(2);
    this.chorusDelayL = ctx.createDelay(0.1);
    this.chorusDelayR = ctx.createDelay(0.1);
    this.chorusDelayL2 = ctx.createDelay(0.1);
    this.chorusDelayR2 = ctx.createDelay(0.1);
    this.chorusVoice2Gain = ctx.createGain();
    this.chorusFbL = ctx.createGain();
    this.chorusFbR = ctx.createGain();
    this.chorusDry = ctx.createGain();
    this.chorusWet = ctx.createGain();
    this.chorusLfo = ctx.createOscillator();
    this.chorusLfo.type = 'sine';
    this.chorusLfoGainL = ctx.createGain();
    this.chorusLfoGainR = ctx.createGain();
    this.chorusLfoGainL2 = ctx.createGain();
    this.chorusLfoGainR2 = ctx.createGain();
    this.chorusLfo.connect(this.chorusLfoGainL);
    this.chorusLfo.connect(this.chorusLfoGainR);
    this.chorusLfo.connect(this.chorusLfoGainL2);
    this.chorusLfo.connect(this.chorusLfoGainR2);
    this.chorusLfoGainL.connect(this.chorusDelayL.delayTime);
    this.chorusLfoGainR.connect(this.chorusDelayR.delayTime);
    this.chorusLfoGainL2.connect(this.chorusDelayL2.delayTime);
    this.chorusLfoGainR2.connect(this.chorusDelayR2.delayTime);
    this.chorusLfo.start();

    chorusIn.connect(this.chorusDry);
    chorusIn.connect(chorusSplitter);
    chorusSplitter.connect(this.chorusDelayL, 0);
    chorusSplitter.connect(this.chorusDelayR, 1);
    chorusSplitter.connect(this.chorusDelayL2, 0);
    chorusSplitter.connect(this.chorusDelayR2, 1);

    this.chorusDelayL.connect(this.chorusFbL);
    this.chorusFbL.connect(this.chorusDelayL);
    this.chorusDelayR.connect(this.chorusFbR);
    this.chorusFbR.connect(this.chorusDelayR);

    this.chorusDelayL.connect(chorusMerger, 0, 0);
    this.chorusDelayR.connect(chorusMerger, 0, 1);
    this.chorusDelayL2.connect(this.chorusVoice2Gain);
    this.chorusVoice2Gain.connect(chorusMerger, 0, 1);
    this.chorusDelayR2.connect(this.chorusVoice2Gain);
    this.chorusVoice2Gain.connect(chorusMerger, 0, 0);

    chorusMerger.connect(this.chorusWet);
    this.chorusDry.connect(chorusSum);
    this.chorusWet.connect(chorusSum);

    // 8. Phaser Stage (4 or 6 allpass stages)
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
    this.phaserTap4 = ctx.createGain();
    this.phaserTap6 = ctx.createGain();
    this.phaserDry = ctx.createGain();
    this.phaserWet = ctx.createGain();

    phaserIn.connect(this.phaserDry);
    phaserIn.connect(this.phaserStages[0]);
    for (let i = 0; i < this.phaserStages.length - 1; i++) {
      this.phaserStages[i].connect(this.phaserStages[i + 1]);
    }
    this.phaserStages[3].connect(this.phaserTap4);
    this.phaserStages[5].connect(this.phaserTap6);
    this.phaserTap4.connect(this.phaserWet);
    this.phaserTap6.connect(this.phaserWet);
    this.phaserWet.connect(this.phaserFb);
    this.phaserFb.connect(this.phaserStages[0]);
    this.phaserDry.connect(phaserSum);
    this.phaserWet.connect(phaserSum);

    // 9. DOMPICReverb Stage
    const revIn = ctx.createGain();
    const revSum = ctx.createGain();
    this.revDry = ctx.createGain();
    this.revWet = ctx.createGain();
    this.revLowCut = ctx.createBiquadFilter();
    this.revLowCut.type = 'highpass';
    this.revPreDelay = ctx.createDelay(0.2);
    this.revConvolver = ctx.createConvolver();

    revIn.connect(this.revDry);
    revIn.connect(this.revLowCut);
    this.revLowCut.connect(this.revPreDelay);
    this.revPreDelay.connect(this.revConvolver);
    this.revConvolver.connect(this.revWet);
    this.revDry.connect(revSum);
    this.revWet.connect(revSum);

    // 10. Delay Stage
    const delayIn = ctx.createGain();
    const delaySum = ctx.createGain();
    const delaySplitter = ctx.createChannelSplitter(2);
    const delayMerger = ctx.createChannelMerger(2);
    this.delayDry = ctx.createGain();
    this.delayWet = ctx.createGain();
    this.delayL = ctx.createDelay(4.0);
    this.delayR = ctx.createDelay(4.0);
    this.delayFbL = ctx.createGain();
    this.delayFbR = ctx.createGain();
    this.delayCrossLtoR = ctx.createGain();
    this.delayCrossRtoL = ctx.createGain();
    this.delayFilter = ctx.createBiquadFilter();
    this.delayFilter.type = 'lowpass';

    delayIn.connect(this.delayDry);
    delayIn.connect(this.delayFilter);
    this.delayFilter.connect(delaySplitter);
    delaySplitter.connect(this.delayL, 0);
    delaySplitter.connect(this.delayR, 1);
    this.delayL.connect(this.delayFbL);
    this.delayFbL.connect(this.delayL);
    this.delayR.connect(this.delayFbR);
    this.delayFbR.connect(this.delayR);
    this.delayL.connect(this.delayCrossLtoR);
    this.delayCrossLtoR.connect(this.delayR);
    this.delayR.connect(this.delayCrossRtoL);
    this.delayCrossRtoL.connect(this.delayL);
    this.delayL.connect(delayMerger, 0, 0);
    this.delayR.connect(delayMerger, 0, 1);
    delayMerger.connect(this.delayWet);
    this.delayDry.connect(delaySum);
    this.delayWet.connect(delaySum);

    // 11. Stereo Width / Imager Stage (Mid/Side + Bass Mono)
    const widthIn = ctx.createGain();
    const widthSum = ctx.createGain();
    const wSplitter = ctx.createChannelSplitter(2);
    const wMerger = ctx.createChannelMerger(2);
    this.widthMidSumL = ctx.createGain();
    this.widthMidSumR = ctx.createGain();
    this.widthMidSumL.gain.value = 0.5;
    this.widthMidSumR.gain.value = 0.5;
    const midGain = ctx.createGain();
    midGain.gain.value = 1;

    this.widthSideL = ctx.createGain();
    this.widthSideR = ctx.createGain();
    this.widthSideL.gain.value = 0.5;
    this.widthSideR.gain.value = -0.5;
    const sideBus = ctx.createGain();
    sideBus.gain.value = 1;

    this.widthSideScaleL = ctx.createGain();
    this.widthSideScaleR = ctx.createGain();

    wSplitter.connect(this.widthMidSumL, 0);
    wSplitter.connect(this.widthMidSumR, 1);
    this.widthMidSumL.connect(midGain);
    this.widthMidSumR.connect(midGain);

    this.widthBassMonoHP = ctx.createBiquadFilter();
    this.widthBassMonoHP.type = 'highpass';
    this.widthBassMonoHP.Q.value = 0.707;

    wSplitter.connect(this.widthSideL, 0);
    wSplitter.connect(this.widthSideR, 1);
    this.widthSideL.connect(sideBus);
    this.widthSideR.connect(sideBus);
    sideBus.connect(this.widthBassMonoHP);
    this.widthBassMonoHP.connect(this.widthSideScaleL);
    this.widthBassMonoHP.connect(this.widthSideScaleR);

    midGain.connect(wMerger, 0, 0);
    midGain.connect(wMerger, 0, 1);
    this.widthSideScaleL.connect(wMerger, 0, 0);
    this.widthSideScaleR.connect(wMerger, 0, 1);

    widthIn.connect(wSplitter);
    wMerger.connect(widthSum);

    // 12. Tone Filter Stage
    const filterIn = ctx.createGain();
    const filterSum = ctx.createGain();
    this.toneFilter = ctx.createBiquadFilter();
    this.filterDry = ctx.createGain();
    this.filterWet = ctx.createGain();
    filterIn.connect(this.filterDry);
    filterIn.connect(this.toneFilter);
    this.toneFilter.connect(this.filterWet);
    this.filterDry.connect(filterSum);
    this.filterWet.connect(filterSum);

    // 13. Tape Saturator Stage
    const satIn = ctx.createGain();
    const satSum = ctx.createGain();
    this.satWarmShelf = ctx.createBiquadFilter();
    this.satWarmShelf.type = 'lowshelf';
    this.satWarmShelf.frequency.value = 220;
    this.satShaper = ctx.createWaveShaper();
    this.satShaper.oversample = '2x';
    this.satToneLP = ctx.createBiquadFilter();
    this.satToneLP.type = 'lowpass';
    this.satToneLP.Q.value = 0.65;
    this.satDry = ctx.createGain();
    this.satWet = ctx.createGain();
    satIn.connect(this.satDry);
    satIn.connect(this.satWarmShelf);
    this.satWarmShelf.connect(this.satShaper);
    this.satShaper.connect(this.satToneLP);
    this.satToneLP.connect(this.satWet);
    this.satDry.connect(satSum);
    this.satWet.connect(satSum);

    // 14. Harmonic Exciter Stage
    const excIn = ctx.createGain();
    const excSum = ctx.createGain();
    this.excHP = ctx.createBiquadFilter();
    this.excHP.type = 'highpass';
    this.excHP.Q.value = 0.707;
    this.excShaper = ctx.createWaveShaper();
    this.excShaper.oversample = '2x';
    this.excAirShelf = ctx.createBiquadFilter();
    this.excAirShelf.type = 'highshelf';
    this.excAirShelf.frequency.value = 9000;
    this.excDry = ctx.createGain();
    this.excWet = ctx.createGain();
    excIn.connect(this.excDry);
    excIn.connect(this.excHP);
    this.excHP.connect(this.excShaper);
    this.excShaper.connect(this.excAirShelf);
    this.excAirShelf.connect(this.excWet);
    this.excDry.connect(excSum);
    this.excWet.connect(excSum);

    // 15. Jet Flanger Stage
    const flangeIn = ctx.createGain();
    const flangeSum = ctx.createGain();
    const flangeSplitter = ctx.createChannelSplitter(2);
    const flangeMerger = ctx.createChannelMerger(2);
    this.flangeDelayL = ctx.createDelay(0.05);
    this.flangeDelayR = ctx.createDelay(0.05);
    this.flangeFbL = ctx.createGain();
    this.flangeFbR = ctx.createGain();
    this.flangeDry = ctx.createGain();
    this.flangeWet = ctx.createGain();
    this.flangeLfo = ctx.createOscillator();
    this.flangeLfo.type = 'sine';
    this.flangeLfoGainL = ctx.createGain();
    this.flangeLfoGainR = ctx.createGain();
    this.flangeLfo.connect(this.flangeLfoGainL);
    this.flangeLfo.connect(this.flangeLfoGainR);
    this.flangeLfoGainL.connect(this.flangeDelayL.delayTime);
    this.flangeLfoGainR.connect(this.flangeDelayR.delayTime);
    this.flangeLfo.start();

    flangeIn.connect(this.flangeDry);
    flangeIn.connect(flangeSplitter);
    flangeSplitter.connect(this.flangeDelayL, 0);
    flangeSplitter.connect(this.flangeDelayR, 1);
    this.flangeDelayL.connect(this.flangeFbL);
    this.flangeFbL.connect(this.flangeDelayL);
    this.flangeDelayR.connect(this.flangeFbR);
    this.flangeFbR.connect(this.flangeDelayR);
    this.flangeDelayL.connect(flangeMerger, 0, 0);
    this.flangeDelayR.connect(flangeMerger, 0, 1);
    flangeMerger.connect(this.flangeWet);
    this.flangeDry.connect(flangeSum);
    this.flangeWet.connect(flangeSum);

    // 16. Tremolo / Auto-Pan Stage
    const tremIn = ctx.createGain();
    const tremSum = ctx.createGain();
    const tremSplitter = ctx.createChannelSplitter(2);
    const tremMerger = ctx.createChannelMerger(2);
    this.tremGainL = ctx.createGain();
    this.tremGainR = ctx.createGain();
    this.tremDry = ctx.createGain();
    this.tremWet = ctx.createGain();
    this.tremLfo = ctx.createOscillator();
    this.tremLfo.type = 'sine';
    this.tremLfoGainL = ctx.createGain();
    this.tremLfoGainR = ctx.createGain();
    this.tremLfo.connect(this.tremLfoGainL);
    this.tremLfo.connect(this.tremLfoGainR);
    this.tremLfoGainL.connect(this.tremGainL.gain);
    this.tremLfoGainR.connect(this.tremGainR.gain);
    this.tremLfo.start();

    tremIn.connect(this.tremDry);
    tremIn.connect(tremSplitter);
    tremSplitter.connect(this.tremGainL, 0);
    tremSplitter.connect(this.tremGainR, 1);
    this.tremGainL.connect(tremMerger, 0, 0);
    this.tremGainR.connect(tremMerger, 0, 1);
    tremMerger.connect(this.tremWet);
    this.tremDry.connect(tremSum);
    this.tremWet.connect(tremSum);

    // 17. Noise Gate Stage
    const gateIn = ctx.createGain();
    const gateSum = ctx.createGain();
    this.gateHandle = createNoiseGateStage(ctx);
    this.gateDry = ctx.createGain();
    this.gateWet = ctx.createGain();
    gateIn.connect(this.gateDry);
    gateIn.connect(this.gateHandle.input);
    this.gateHandle.output.connect(this.gateWet);
    this.gateDry.connect(gateSum);
    this.gateWet.connect(gateSum);

    this.stages = {
      eq: { input: eqIn, output: eqSum },
      ott: { input: ottIn, output: ottSum },
      compressor: { input: compIn, output: compSum },
      limiter: { input: limIn, output: limSum },
      deesser: { input: deEssIn, output: deEssSum },
      distortion: { input: distIn, output: distSum },
      multiamp: { input: ampIn, output: ampSum },
      saturator: { input: satIn, output: satSum },
      exciter: { input: excIn, output: excSum },
      chorus: { input: chorusIn, output: chorusSum },
      flanger: { input: flangeIn, output: flangeSum },
      phaser: { input: phaserIn, output: phaserSum },
      tremolo: { input: tremIn, output: tremSum },
      reverb: { input: revIn, output: revSum },
      delay: { input: delayIn, output: delaySum },
      width: { input: widthIn, output: widthSum },
      filter: { input: filterIn, output: filterSum },
      gate: { input: gateIn, output: gateSum },
    };

    if (typeof (ctx as AudioContext).destination !== 'undefined' && typeof ctx.createAnalyser === 'function') {
      this.analyser = ctx.createAnalyser();
      this.analyser.fftSize = 2048;
      this.analyser.smoothingTimeConstant = 0.76;
      this.analyser.minDecibels = -90;
      this.analyser.maxDecibels = -10;
      this.output.connect(this.analyser);
      this.analyser.connect(destination);
    } else {
      this.analyser = null;
      this.output.connect(destination);
    }

    this.update(fx, bpm, true);
  }

  private reconnectChain(chain: TrackFxId[]): void {
    const activeIds: TrackFxId[] = chain.filter((id) => Boolean(this.stages[id]));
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
    prev.connect(this.output);
  }

  update(rawFx: TrackFxParams, bpm: number, immediate = false): void {
    const fx = normalizeTrackFxParams(rawFx);
    const now = this.ctx.currentTime;
    const setVal = (param: AudioParam, val: number) => {
      if (immediate) {
        param.setValueAtTime(val, now);
      } else {
        param.setTargetAtTime(val, now, 0.015);
      }
    };

    this.reconnectChain(fx.chain);

    // 1. EQ
    const eqActive = fx.chain.includes('eq') && !fx.bypassed.eq;
    const eqMix = eqActive ? Math.max(0, Math.min(1, fx.eq.mix)) : 0;
    setVal(this.eqWet.gain, eqMix);
    setVal(this.eqDry.gain, 1 - eqMix);
    for (let i = 0; i < this.eqBands.length; i++) {
      const band = fx.eq.bands[i];
      const node = this.eqBands[i];
      if (!band || !eqActive || !band.enabled) {
        node.type = 'peaking';
        setVal(node.gain, 0);
        setVal(node.frequency, 1000);
        setVal(node.Q, 0.71);
      } else {
        const mapped = mapEqBandType(band.type);
        if (node.type !== mapped) node.type = mapped;
        setVal(node.frequency, Math.max(20, Math.min(20000, band.freqHz)));
        setVal(node.gain, Math.max(-18, Math.min(18, band.gainDb)));
        setVal(node.Q, Math.max(0.25, Math.min(10, band.q)));
      }
    }

    // 2. OTT Multiband
    const ottActive = fx.chain.includes('ott') && !fx.bypassed.ott;
    const ottDepth = ottActive ? Math.max(0, Math.min(1, fx.ott.depth)) : 0;
    setVal(this.ottWet.gain, ottDepth);
    setVal(this.ottDry.gain, 1 - ottDepth);
    setVal(this.ottInGain.gain, dbToGain(Math.max(-12, Math.min(12, fx.ott.inGainDb))));
    setVal(this.ottOutGain.gain, dbToGain(Math.max(-12, Math.min(12, fx.ott.outGainDb))));
    const timeMul = Math.max(0.15, Math.min(2.0, fx.ott.time));
    const ottAtk = 0.0035 * timeMul;
    const ottRel = 0.085 * timeMul;
    [this.ottLowComp, this.ottMidComp, this.ottHighComp].forEach((c) => {
      setVal(c.attack, ottAtk);
      setVal(c.release, ottRel);
      setVal(c.threshold, -24 - ottDepth * 6);
    });
    const ottBucket = Math.round(ottDepth * 20);
    if (ottBucket !== this.lastOttBucket) {
      this.lastOttBucket = ottBucket;
      const curve = getOttPushCurve(ottBucket);
      this.ottLowShape.curve = curve;
      this.ottMidShape.curve = curve;
      this.ottHighShape.curve = curve;
    }
    setVal(this.ottLowGain.gain, dbToGain(fx.ott.lowGainDb + ottDepth * 2.5));
    setVal(this.ottMidGain.gain, dbToGain(fx.ott.midGainDb + ottDepth * 2.2));
    setVal(this.ottHighGain.gain, dbToGain(fx.ott.highGainDb + ottDepth * 2.6));

    // 3. Vital-style Compressor (Multiband, Single Band, Low Band, High Band)
    const compActive = fx.chain.includes('compressor') && !fx.bypassed.compressor;
    const compMix = compActive ? Math.max(0, Math.min(1, fx.compressor.mix)) : 0;
    const compMode = resolveCompressorMode(fx.compressor);
    const isMb = compMode !== 'singleBand';
    this.compIsMultiband = isMb;
    setVal(this.compWet.gain, compMix);
    setVal(this.compDry.gain, 1 - compMix);
    setVal(this.compSingleWet.gain, isMb ? 0 : 1);
    setVal(this.mbWet.gain, isMb ? 1 : 0);

    const kneeDb = Math.max(0, Math.min(30, fx.compressor.kneeDb ?? 8));
    const globalAtkSec = Math.max(0.001, Math.min(0.25, fx.compressor.attackMs / 1000));
    const globalRelSec = Math.max(0.02, Math.min(1.0, fx.compressor.releaseMs / 1000));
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
      setVal(this.mbBandGains[i].gain, audible ? dbToGain(Math.max(-18, Math.min(18, b.gainDb))) : 0);
    }

    const glueAmt = Math.max(0, Math.min(1, fx.compressor.satDrive ?? 0));
    const glueBucket = Math.round(glueAmt * 25);
    if (glueBucket !== this.lastCompGlueBucket) {
      this.lastCompGlueBucket = glueBucket;
      this.compGlueShaper.curve = getGlueSaturationCurve(glueAmt);
    }
    setVal(this.compMakeup.gain, dbToGain(Math.max(-6, Math.min(18, fx.compressor.makeupDb))));

    // 4. Limiter
    const limActive = fx.chain.includes('limiter') && !fx.bypassed.limiter;
    const limMix = limActive ? Math.max(0, Math.min(1, fx.limiter.mix)) : 0;
    setVal(this.limWet.gain, limMix);
    setVal(this.limDry.gain, 1 - limMix);
    setVal(this.limInGain.gain, dbToGain(Math.max(0, Math.min(18, fx.limiter.gainDb))));
    const ceilDb = Math.max(-12, Math.min(-0.1, fx.limiter.ceilingDb));
    setVal(this.limComp.threshold, ceilDb);
    setVal(this.limComp.release, Math.max(0.01, Math.min(0.5, fx.limiter.releaseMs / 1000)));
    if (Math.abs(ceilDb - this.lastLimCeiling) > 0.05) {
      this.lastLimCeiling = ceilDb;
      this.limClip.curve = getLimiterCeilingCurve(ceilDb);
    }

    // 5. De-Esser
    const deEssActive = fx.chain.includes('deesser') && !fx.bypassed.deesser;
    const deEssAmt = deEssActive ? Math.max(0, Math.min(1, fx.deesser.amount)) : 0;
    setVal(this.deEssWet.gain, deEssAmt);
    setVal(this.deEssDry.gain, 1 - deEssAmt);
    const sibilanceHz = Math.max(2500, Math.min(12000, fx.deesser.freqHz));
    setVal(this.deEssLowPass.frequency, sibilanceHz);
    setVal(this.deEssHighPass.frequency, sibilanceHz);
    setVal(this.deEssHighPass.Q, Math.max(0.6, Math.min(4, fx.deesser.q)));
    setVal(this.deEssComp.threshold, Math.max(-45, Math.min(0, fx.deesser.thresholdDb)));
    setVal(this.deEssComp.ratio, 2 + deEssAmt * 12);
    setVal(this.deEssHighGain.gain, 1 - deEssAmt * 0.28);

    // 6. Distortion (+ Bit Crush + Downsample)
    const distActive = fx.chain.includes('distortion') && !fx.bypassed.distortion;
    const distMix = distActive ? Math.max(0, Math.min(1, fx.distortion.mix)) : 0;
    const bitCrush = Math.max(0, Math.min(1, fx.distortion.bitCrush ?? 0));
    const downsampleKnob = Math.max(0, Math.min(1, fx.distortion.downsample ?? 0));
    const effDownsample =
      fx.distortion.mode === 'downsample'
        ? Math.max(fx.distortion.drive, downsampleKnob)
        : downsampleKnob;
    setVal(this.distWet.gain, distMix);
    setVal(this.distDry.gain, 1 - distMix);
    this.distDownsampler.setAmount(distActive ? effDownsample : 0);
    const distSig = `${fx.distortion.mode}:${Math.round(fx.distortion.drive * 40)}:${Math.round(bitCrush * 40)}`;
    if (distSig !== this.lastDistSig) {
      this.lastDistSig = distSig;
      this.distShaper.curve = getDistortionCurve(fx.distortion.mode, fx.distortion.drive, bitCrush);
      this.distShaper.oversample =
        bitCrush > 0.02 || fx.distortion.mode === 'bitcrush' || fx.distortion.mode === 'downsample'
          ? 'none'
          : '2x';
    }
    setVal(this.distTone.frequency, Math.max(350, Math.min(18000, fx.distortion.toneHz)));

    // 6b. DompicMultiAmp
    const ampActive = fx.chain.includes('multiamp') && !fx.bypassed.multiamp;
    const ampMix = ampActive ? Math.max(0, Math.min(1, fx.multiamp.mix)) : 0;
    const ampSpec = getDompicMultiAmpPreset(fx.multiamp.preset);
    setVal(this.ampWet.gain, ampMix);
    setVal(this.ampDry.gain, 1 - ampMix);
    setVal(this.ampTightHp.frequency, ampSpec.hpHz);
    setVal(this.ampPreGain.gain, 0.72 + fx.multiamp.gain * 0.95);
    const ampSig = `${ampSpec.character}:${Math.round(fx.multiamp.gain * 40)}`;
    if (ampSig !== this.lastAmpSig) {
      this.lastAmpSig = ampSig;
      this.ampShaper.curve = getAmpDistortionCurve(ampSpec.character, fx.multiamp.gain);
    }
    setVal(this.ampBass.gain, Math.max(-12, Math.min(12, fx.multiamp.bassDb)));
    setVal(this.ampMid.frequency, ampSpec.midFreqHz);
    setVal(this.ampMid.gain, Math.max(-12, Math.min(12, fx.multiamp.midDb)));
    setVal(this.ampTreble.gain, Math.max(-12, Math.min(12, fx.multiamp.trebleDb)));
    setVal(this.ampPresence.gain, Math.max(-12, Math.min(12, fx.multiamp.presenceDb)));
    setVal(this.ampCabLp.frequency, Math.max(1800, Math.min(11000, fx.multiamp.cabHz)));
    setVal(this.ampCabLp.Q, ampSpec.cabQ);
    setVal(this.ampOutGain.gain, dbToGain(Math.max(-12, Math.min(12, fx.multiamp.outputDb))));

    // 7. Chorus
    const chorusActive = fx.chain.includes('chorus') && !fx.bypassed.chorus;
    const chorusMix = chorusActive ? Math.max(0, Math.min(1, fx.chorus.mix)) : 0;
    setVal(this.chorusWet.gain, chorusMix);
    setVal(this.chorusDry.gain, 1 - chorusMix * 0.45);
    setVal(this.chorusLfo.frequency, Math.max(0.05, Math.min(8, fx.chorus.rateHz)));
    const baseDelaySec = Math.max(0.001, Math.min(0.03, fx.chorus.delayMs / 1000));
    const modAmp = baseDelaySec * 0.45 * Math.max(0, Math.min(1, fx.chorus.depth));
    setVal(this.chorusDelayL.delayTime, baseDelaySec);
    setVal(this.chorusDelayR.delayTime, baseDelaySec * 1.18);
    setVal(this.chorusDelayL2.delayTime, baseDelaySec * 1.42);
    setVal(this.chorusDelayR2.delayTime, baseDelaySec * 1.67);
    setVal(this.chorusLfoGainL.gain, modAmp);
    setVal(this.chorusLfoGainR.gain, -modAmp);
    setVal(this.chorusLfoGainL2.gain, modAmp * 0.72);
    setVal(this.chorusLfoGainR2.gain, -modAmp * 0.72);
    setVal(this.chorusVoice2Gain.gain, fx.chorus.voices === 4 ? 0.55 : 0);
    const chFb = Math.max(0, Math.min(0.75, fx.chorus.feedback));
    setVal(this.chorusFbL.gain, chFb);
    setVal(this.chorusFbR.gain, chFb);

    // 8. Phaser
    const phaserActive = fx.chain.includes('phaser') && !fx.bypassed.phaser;
    const phaserMix = phaserActive ? Math.max(0, Math.min(1, fx.phaser.mix)) : 0;
    setVal(this.phaserWet.gain, phaserMix);
    setVal(this.phaserDry.gain, 1 - phaserMix * 0.45);
    setVal(this.phaserLfo.frequency, Math.max(0.05, Math.min(8, fx.phaser.rateHz)));
    const pCenter = Math.max(120, Math.min(4000, fx.phaser.centerHz));
    this.phaserStages.forEach((ap, idx) => {
      setVal(ap.frequency, pCenter * (0.75 + idx * 0.12));
    });
    setVal(this.phaserLfoGain.gain, pCenter * 0.65 * Math.max(0, Math.min(1, fx.phaser.depth)));
    setVal(this.phaserFb.gain, Math.max(0, Math.min(0.84, fx.phaser.feedback)));
    setVal(this.phaserTap4.gain, fx.phaser.stages === 4 ? 1 : 0);
    setVal(this.phaserTap6.gain, fx.phaser.stages === 6 ? 1 : 0);

    // 9. DOMPICReverb
    const revActive = fx.chain.includes('reverb') && !fx.bypassed.reverb;
    const revMix = revActive ? Math.max(0, Math.min(1, fx.reverb.mix)) : 0;
    setVal(this.revWet.gain, revMix);
    setVal(this.revDry.gain, 1 - revMix * 0.4);
    setVal(this.revLowCut.frequency, Math.max(20, Math.min(1200, fx.reverb.lowCutHz)));
    setVal(this.revPreDelay.delayTime, Math.max(0, Math.min(0.18, fx.reverb.preDelayMs / 1000)));
    const irSig = `${Math.round(fx.reverb.size * 20)}:${Math.round(fx.reverb.decaySec * 10)}:${Math.round(
      fx.reverb.damping * 20
    )}`;
    if (revActive && irSig !== this.lastIrSig) {
      this.lastIrSig = irSig;
      this.revConvolver.buffer = createDompicReverbIR(
        this.ctx,
        fx.reverb.size,
        fx.reverb.decaySec,
        fx.reverb.damping
      );
    }

    // 10. Delay
    const delayActive = fx.chain.includes('delay') && !fx.bypassed.delay;
    const dMix = delayActive ? Math.max(0, Math.min(1, fx.delay.mix)) : 0;
    setVal(this.delayWet.gain, dMix);
    setVal(this.delayDry.gain, 1 - dMix * 0.35);
    const delayTimeSec = Math.max(0.03, Math.min(2.5, tempoToSeconds(fx.delay.tempo, bpm)));
    setVal(this.delayL.delayTime, delayTimeSec);
    setVal(this.delayR.delayTime, fx.delay.pingPong ? delayTimeSec * 0.75 : delayTimeSec);
    setVal(this.delayFilter.frequency, Math.max(300, Math.min(14000, fx.delay.cutoffHz)));
    const fb = Math.max(0, Math.min(0.88, fx.delay.feedback));
    if (fx.delay.pingPong) {
      setVal(this.delayFbL.gain, fb * 0.32);
      setVal(this.delayFbR.gain, fb * 0.32);
      setVal(this.delayCrossLtoR.gain, fb * 0.62);
      setVal(this.delayCrossRtoL.gain, fb * 0.62);
    } else {
      setVal(this.delayFbL.gain, fb);
      setVal(this.delayFbR.gain, fb);
      setVal(this.delayCrossLtoR.gain, 0);
      setVal(this.delayCrossRtoL.gain, 0);
    }

    // 11. Stereo Width / Imager
    const widthActive = fx.chain.includes('width') && !fx.bypassed.width;
    const wNorm = widthActive ? Math.max(0, Math.min(2, fx.width.widthPct / 100)) : 1;
    setVal(this.widthSideScaleL.gain, wNorm);
    setVal(this.widthSideScaleR.gain, -wNorm);
    setVal(
      this.widthBassMonoHP.frequency,
      widthActive ? Math.max(15, Math.min(300, fx.width.bassMonoHz)) : 10
    );

    // 12. Tone Filter
    const filterActive = fx.chain.includes('filter') && !fx.bypassed.filter;
    const filterMix = filterActive ? Math.max(0, Math.min(1, fx.filter.mix)) : 0;
    setVal(this.filterWet.gain, filterMix);
    setVal(this.filterDry.gain, 1 - filterMix);
    if (this.toneFilter.type !== fx.filter.mode) {
      this.toneFilter.type = fx.filter.mode;
    }
    setVal(this.toneFilter.frequency, Math.max(40, Math.min(18000, fx.filter.cutoffHz)));
    setVal(this.toneFilter.Q, Math.max(0.4, Math.min(12, fx.filter.q)));

    // 13. Tape Saturator
    const satActive = fx.chain.includes('saturator') && !fx.bypassed.saturator;
    const satMix = satActive ? Math.max(0, Math.min(1, fx.saturator.mix)) : 0;
    setVal(this.satWet.gain, satMix);
    setVal(this.satDry.gain, 1 - satMix);
    setVal(this.satWarmShelf.gain, Math.max(-6, Math.min(6, fx.saturator.warmthDb)));
    setVal(this.satToneLP.frequency, Math.max(1500, Math.min(18000, fx.saturator.toneHz)));
    const satSig = `${Math.round(fx.saturator.drive * 30)}:${Math.round(fx.saturator.bias * 20)}`;
    if (satSig !== this.lastSatSig) {
      this.lastSatSig = satSig;
      this.satShaper.curve = getTapeSaturationCurve(fx.saturator.drive, fx.saturator.bias);
    }

    // 14. Harmonic Exciter
    const excActive = fx.chain.includes('exciter') && !fx.bypassed.exciter;
    const excMix = excActive ? Math.max(0, Math.min(1, fx.exciter.mix)) : 0;
    setVal(this.excDry.gain, 1);
    setVal(this.excWet.gain, excMix * 0.72);
    setVal(this.excHP.frequency, Math.max(1500, Math.min(10000, fx.exciter.freqHz)));
    setVal(this.excAirShelf.gain, Math.max(0, Math.min(12, fx.exciter.airDb)));
    const excBucket = Math.round(Math.max(0, Math.min(1, fx.exciter.drive)) * 30);
    if (excBucket !== this.lastExcBucket) {
      this.lastExcBucket = excBucket;
      this.excShaper.curve = getExciterCurve(fx.exciter.drive);
    }

    // 15. Jet Flanger
    const flangeActive = fx.chain.includes('flanger') && !fx.bypassed.flanger;
    const flangeMix = flangeActive ? Math.max(0, Math.min(1, fx.flanger.mix)) : 0;
    setVal(this.flangeWet.gain, flangeMix);
    setVal(this.flangeDry.gain, 1 - flangeMix * 0.45);
    setVal(this.flangeLfo.frequency, Math.max(0.05, Math.min(8, fx.flanger.rateHz)));
    const fDelaySec = Math.max(0.0004, Math.min(0.01, fx.flanger.delayMs / 1000));
    const fModAmp = fDelaySec * 0.72 * Math.max(0, Math.min(1, fx.flanger.depth));
    setVal(this.flangeDelayL.delayTime, fDelaySec);
    setVal(this.flangeDelayR.delayTime, fDelaySec * 1.12);
    setVal(this.flangeLfoGainL.gain, fModAmp);
    setVal(this.flangeLfoGainR.gain, -fModAmp * 0.9);
    const fFb = Math.max(-0.85, Math.min(0.85, fx.flanger.feedback));
    setVal(this.flangeFbL.gain, fFb);
    setVal(this.flangeFbR.gain, fFb);

    // 16. Tremolo / Auto-Pan
    const tremActive = fx.chain.includes('tremolo') && !fx.bypassed.tremolo;
    const tremMix = tremActive ? Math.max(0, Math.min(1, fx.tremolo.mix)) : 0;
    setVal(this.tremWet.gain, tremMix);
    setVal(this.tremDry.gain, 1 - tremMix);
    if (this.tremLfo.type !== fx.tremolo.shape) {
      this.tremLfo.type = fx.tremolo.shape;
    }
    setVal(this.tremLfo.frequency, Math.max(0.2, Math.min(16, fx.tremolo.rateHz)));
    const tModAmp = 0.46 * Math.max(0, Math.min(1, fx.tremolo.depth));
    setVal(this.tremGainL.gain, 1 - tModAmp);
    setVal(this.tremGainR.gain, 1 - tModAmp);
    setVal(this.tremLfoGainL.gain, tModAmp);
    setVal(this.tremLfoGainR.gain, fx.tremolo.mode === 'autopan' ? -tModAmp : tModAmp);

    // 17. Noise Gate
    const gateActive = fx.chain.includes('gate') && !fx.bypassed.gate;
    const gateMix = gateActive ? Math.max(0, Math.min(1, fx.gate.mix)) : 0;
    setVal(this.gateWet.gain, gateMix);
    setVal(this.gateDry.gain, 1 - gateMix);
    this.gateHandle.setParams({
      enabled: gateActive,
      thresholdDb: fx.gate.thresholdDb,
      attackMs: fx.gate.attackMs,
      holdMs: fx.gate.holdMs,
      releaseMs: fx.gate.releaseMs,
      rangeDb: fx.gate.rangeDb,
    });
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
      this.flangeLfo.stop();
      this.tremLfo.stop();
    } catch {
      // Ignore already stopped oscillators
    }
    try {
      this.input.disconnect();
      this.output.disconnect();
      this.analyser?.disconnect();
    } catch {
      // Ignore disconnect errors
    }
  }
}
