import { PianoParams } from '../types/daw';
import { midiToFrequency } from '../utils/music';
import {
  BodyIrKind,
  getBellSampleBuffer,
  getInstrumentPeriodicWaves,
  getPianoSampleBuffer,
  getPickupBarkCurve,
  getPluckSampleBuffer,
  getReedCurve,
  getSharedBodyConvolverInput,
} from './physicalModels';
import { findNearestLoadedSample } from './realSamples';

export interface InstrumentVoiceHandle {
  stop: (immediate?: boolean) => void;
  endTime: number;
  glideToPitch?: (targetPitch: number, slideStartTime: number, slideEndTime: number) => void;
}

const noiseBufferCache = new WeakMap<BaseAudioContext, AudioBuffer>();
const softClipCurveCache = new WeakMap<BaseAudioContext, Float32Array<ArrayBuffer>>();

function getWhiteNoiseBuffer(ctx: BaseAudioContext): AudioBuffer {
  const cached = noiseBufferCache.get(ctx);
  if (cached) return cached;
  const duration = 2.5;
  const length = Math.floor(ctx.sampleRate * duration);
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < length; i++) {
    data[i] = Math.random() * 2 - 1;
  }
  noiseBufferCache.set(ctx, buffer);
  return buffer;
}

function getSoftClipCurve(ctx: BaseAudioContext): Float32Array<ArrayBuffer> {
  const cached = softClipCurveCache.get(ctx);
  if (cached) return cached;
  const samples = 512;
  const backing = new ArrayBuffer(samples * Float32Array.BYTES_PER_ELEMENT);
  const curve = new Float32Array(backing);
  for (let i = 0; i < samples; i++) {
    const x = (i * 2) / (samples - 1) - 1;
    curve[i] = Math.tanh(x * 1.9);
  }
  softClipCurveCache.set(ctx, curve);
  return curve;
}

function safePan(ctx: BaseAudioContext, pan: number): AudioNode {
  if (typeof ctx.createStereoPanner === 'function') {
    const p = ctx.createStereoPanner();
    p.pan.value = Math.max(-1, Math.min(1, pan));
    return p;
  }
  const g = ctx.createGain();
  g.gain.value = 1;
  return g;
}

/**
 * Shared high-quality multi-layer & physical-modeling instrument synthesizer
 * used identically by live playback (AudioContext) and offline export (OfflineAudioContext).
 */
export function spawnInstrumentVoice(
  ctx: BaseAudioContext,
  dest: AudioNode,
  reverbDest: AudioNode | null,
  params: PianoParams,
  pitch: number,
  velocity: number,
  trackVolume: number,
  scheduledStart?: number,
  scheduledDuration?: number
): InstrumentVoiceHandle {
  const startTime = scheduledStart ?? ctx.currentTime;
  const freq = midiToFrequency(pitch);
  const velNorm = Math.max(0.08, Math.min(1, velocity / 127));
  const preset = params.preset;

  const keyNorm = Math.max(0, Math.min(1, (pitch - 24) / 72));
  const keyPan = (keyNorm - 0.5) * 0.34;
  const pianoDecayScale = Math.pow(0.28, keyNorm);

  const isPiano = preset === 'grand' || preset === 'studio' || preset === 'bright';
  const isEPiano = preset === 'rhodes' || preset === 'electric' || preset === 'key-dark';
  const isHarpsichord = preset === 'key-harpsichord';
  const isAccordion = preset === 'key-accordion';
  const isOrgan = preset.startsWith('organ-');
  const isGuitar = preset === 'str-pluck' || preset.startsWith('gtr-');
  const isDrivenGuitar = preset === 'gtr-overdrive' || preset === 'gtr-lead';
  const isEBass = preset.startsWith('ebass-');
  const isVoice = preset === 'pad-shimmer' || preset.startsWith('voice-');
  const isPad = preset.startsWith('pad-') && preset !== 'pad-shimmer';
  const isWind = preset.startsWith('wind-');
  const isStrings = preset === 'str-ensemble' || preset === 'str-violin';
  const isSynthPluck = preset === 'pluck-future' || preset === 'pluck-fm';
  const isPluck =
    preset === 'str-pluck' ||
    preset === 'gtr-nylon' ||
    preset === 'gtr-clean' ||
    preset === 'gtr-jazz' ||
    preset === 'gtr-muted' ||
    preset === 'str-harp' ||
    preset === 'str-bell' ||
    preset === 'pluck-koto' ||
    preset === 'pluck-pizz' ||
    preset === 'pluck-kalimba' ||
    isHarpsichord;
  const isUprightBass = preset === 'bass-upright' || isEBass;
  const isSynth = preset.startsWith('synth-') || isSynthPluck;
  const isBass = preset.startsWith('bass-') || isEBass;

  const isReese = preset === 'bass-reese';
  const isOrganBass = preset === 'bass-organ';
  const is808 = preset === 'bass-808';
  const isAcid = preset === 'bass-acid';
  const isDriveBass = preset === 'bass-drive';

  const sampledHit = findNearestLoadedSample(ctx, preset, pitch);
  const usingRealSample = sampledHit !== null;

  // Physical-modeled buffer instruments handle their own string decay internally
  const isBufferPiano = isPiano;
  const isBufferPluck = isPluck || isUprightBass;

  const SYNTH_PRESET_GAIN: Partial<Record<PianoParams['preset'], number>> = {
    grand: 0.40,
    studio: 0.41,
    bright: 0.39,
    rhodes: 0.35,
    electric: 0.33,
    'key-accordion': 0.32,
    'key-harpsichord': 0.38,
    'key-dark': 0.34,
    'organ-house': 0.31,
    'organ-rock': 0.30,
    'organ-classical': 0.32,
    'str-pluck': 0.40,
    'gtr-nylon': 0.39,
    'gtr-clean': 0.38,
    'gtr-jazz': 0.37,
    'gtr-muted': 0.38,
    'gtr-overdrive': 0.32,
    'gtr-lead': 0.31,
    'ebass-slap': 0.40,
    'ebass-pop': 0.39,
    'ebass-finger': 0.42,
    'ebass-pick': 0.40,
    'ebass-fretless': 0.40,
    'pad-warm': 0.35,
    'pad-shimmer': 0.35,
    'pad-glass': 0.32,
    'pad-dark': 0.37,
    'voice-oohs': 0.35,
    'voice-halo': 0.35,
    'voice-synth': 0.34,
    'voice-solo': 0.34,
    'wind-flute': 0.32,
    'wind-pan': 0.32,
    'wind-clarinet': 0.31,
    'wind-sax': 0.30,
    'wind-trumpet': 0.29,
    'str-ensemble': 0.32,
    'str-violin': 0.33,
    'str-harp': 0.40,
    'str-bell': 0.38,
    'pluck-koto': 0.39,
    'pluck-pizz': 0.39,
    'pluck-kalimba': 0.38,
    'pluck-future': 0.32,
    'pluck-fm': 0.34,
    'synth-supersaw': 0.27,
    'synth-square': 0.25,
    'synth-sine': 0.22,
    'synth-saw': 0.28,
    'synth-triangle': 0.26,
    'bass-upright': 0.44,
    'bass-reese': 0.33,
    'bass-organ': 0.28,
    'bass-808': 0.28,
    'bass-acid': 0.38,
    'bass-drive': 0.33,
  };

  const familyGain = usingRealSample
    ? 0.44 * sampledHit.gainScale * sampledHit.autoNormGain
    : SYNTH_PRESET_GAIN[preset] ??
      (isPad || isVoice
        ? 0.34
        : isOrgan || isAccordion
        ? 0.31
        : isDrivenGuitar
        ? 0.31
        : isGuitar
        ? 0.38
        : isStrings
        ? 0.32
        : isWind
        ? 0.31
        : isBass
        ? 0.36
        : isPiano
        ? 0.40
        : isEPiano
        ? 0.34
        : isPluck
        ? 0.40
        : isSynth
        ? 0.27
        : 0.34);
  const amp = velNorm * Math.max(0, Math.min(1, trackVolume)) * familyGain;

  const stoppableSources: AudioScheduledSourceNode[] = [];
  const allNodes: AudioNode[] = [];
  const glideEntries: Array<{ param: AudioParam; baseDetune: number }> = [];

  const trackNode = <T extends AudioNode>(node: T): T => {
    allNodes.push(node);
    return node;
  };

  const waves = getInstrumentPeriodicWaves(ctx);

  // Master voice output chain
  const env = trackNode(ctx.createGain());
  const voiceFilter = trackNode(ctx.createBiquadFilter());
  voiceFilter.type = 'lowpass';
  voiceFilter.Q.value = 0.6;

  let bodyEq: BiquadFilterNode | null = null;
  let bodyEq2: BiquadFilterNode | null = null;
  let customRouted = false;
  let bodyConvolverKind: BodyIrKind | null = null;
  let bodyConvolverMix = 0;

  const voiceSum = trackNode(ctx.createGain());
  voiceSum.gain.value = 1;

  // Base attack & release shaping tailored per instrument family
  const userAttack = Math.max(0.002, Math.min(0.8, params.attack));
  const userRelease = Math.max(0.04, Math.min(2.2, params.release));

  let attack = userAttack;
  let release = userRelease;
  if (usingRealSample) {
    if (sampledHit.sustainLoop) {
      attack = Math.max(0.018, Math.min(0.55, userAttack * 1.4));
      release =
        scheduledDuration !== undefined
          ? Math.max(0.14, Math.min(0.75, userRelease * 1.5))
          : Math.max(0.22, Math.min(1.25, userRelease * 1.6));
    } else {
      // Preserve crisp real recorded attack unless user explicitly dials pad-like attack
      attack = userAttack > 0.045 ? Math.min(0.45, userAttack) : 0.0015;
      release =
        scheduledDuration !== undefined
          ? Math.max(0.11, Math.min(0.65, userRelease * 1.3))
          : Math.max(0.16, Math.min(1.1, userRelease * 1.45));
    }
  } else if (isPiano) {
    // Allow instant acoustic hammer transient unless user explicitly dials pad-like attack
    attack = userAttack > 0.04 ? Math.min(0.5, userAttack) : 0.0015;
    release =
      scheduledDuration !== undefined
        ? Math.max(0.09, Math.min(0.55, userRelease * 1.25))
        : Math.max(0.14, Math.min(0.95, userRelease * 1.45));
  } else if (isEPiano) {
    attack = Math.max(0.002, Math.min(0.04, userAttack));
    release =
      scheduledDuration !== undefined
        ? Math.max(0.09, Math.min(0.45, userRelease))
        : Math.max(0.14, Math.min(0.95, userRelease * 1.3));
  } else if (isPad || isVoice) {
    attack = Math.max(isVoice ? 0.1 : 0.18, Math.min(0.95, (isVoice ? 0.12 : 0.24) + userAttack * 1.5));
    release =
      scheduledDuration !== undefined
        ? Math.max(0.24, Math.min(1.0, userRelease * 2.0))
        : Math.max(0.38, Math.min(1.7, userRelease * 2.2));
  } else if (isStrings) {
    attack =
      preset === 'str-violin'
        ? Math.max(0.045, Math.min(0.45, 0.065 + userAttack * 0.9))
        : Math.max(0.09, Math.min(0.6, 0.14 + userAttack * 1.2));
    release =
      scheduledDuration !== undefined
        ? Math.max(0.18, Math.min(0.75, userRelease * 1.6))
        : Math.max(0.26, Math.min(1.2, userRelease * 1.8));
  } else if (isWind) {
    attack =
      preset === 'wind-trumpet'
        ? Math.max(0.022, Math.min(0.2, 0.028 + userAttack * 0.45))
        : Math.max(0.032, Math.min(0.26, 0.042 + userAttack * 0.55));
    release =
      scheduledDuration !== undefined
        ? Math.max(0.075, Math.min(0.32, userRelease))
        : Math.max(0.09, Math.min(0.5, userRelease));
  } else if (isOrgan || isAccordion) {
    attack =
      preset === 'organ-classical'
        ? Math.max(0.025, Math.min(0.28, 0.032 + userAttack * 0.6))
        : preset === 'key-accordion'
        ? Math.max(0.015, Math.min(0.2, 0.018 + userAttack * 0.45))
        : Math.max(0.003, Math.min(0.08, userAttack));
    release =
      scheduledDuration !== undefined
        ? Math.max(0.08, Math.min(0.45, userRelease * (preset === 'organ-classical' ? 1.5 : 1.0)))
        : Math.max(0.1, Math.min(0.85, userRelease * (preset === 'organ-classical' ? 1.7 : 1.1)));
  } else if (isPluck || isSynthPluck || isUprightBass) {
    attack = userAttack > 0.04 ? Math.min(0.35, userAttack) : 0.0015;
    release =
      scheduledDuration !== undefined
        ? Math.max(0.12, Math.min(0.55, userRelease * 1.25))
        : Math.max(0.18, Math.min(1.2, userRelease * 1.6));
  } else if (is808 || isOrganBass || isDriveBass) {
    attack = 0.003;
    release =
      scheduledDuration !== undefined
        ? Math.max(0.06, Math.min(0.28, userRelease))
        : Math.max(0.08, Math.min(0.45, userRelease));
  }

  const peakTime = startTime + attack;
  env.gain.setValueAtTime(0.0001, startTime);
  env.gain.linearRampToValueAtTime(Math.max(0.0002, amp), peakTime);

  const addOsc = (
    type: OscillatorType | 'custom',
    hz: number,
    gainAmt: number,
    options?: {
      wave?: PeriodicWave;
      detune?: number;
      pan?: number;
      decaySec?: number;
      startOffset?: number;
      target?: AudioNode;
      swellInSec?: number;
    }
  ): OscillatorNode => {
    const t0 = startTime + (options?.startOffset ?? 0);
    const osc = ctx.createOscillator();
    if (options?.wave) {
      osc.setPeriodicWave(options.wave);
    } else if (type !== 'custom') {
      osc.type = type;
    }
    osc.frequency.setValueAtTime(Math.max(20, Math.min(18000, hz)), t0);
    const baseDetune = options?.detune ?? 0;
    if (options?.detune) {
      osc.detune.setValueAtTime(options.detune, t0);
    }
    glideEntries.push({ param: osc.detune, baseDetune });

    const g = trackNode(ctx.createGain());
    if (options?.swellInSec) {
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.linearRampToValueAtTime(Math.max(0.0001, gainAmt), t0 + options.swellInSec);
    } else {
      g.gain.setValueAtTime(Math.max(0.0001, gainAmt), t0);
    }
    if (options?.decaySec) {
      const decayAnchor = options?.swellInSec ? t0 + options.swellInSec : t0;
      g.gain.exponentialRampToValueAtTime(0.0001, decayAnchor + options.decaySec);
    }

    osc.connect(g);
    const destNode = options?.target ?? voiceSum;
    if (options?.pan && Math.abs(options.pan) > 0.01) {
      const p = trackNode(safePan(ctx, options.pan));
      g.connect(p);
      p.connect(destNode);
    } else {
      g.connect(destNode);
    }

    osc.start(t0);
    stoppableSources.push(osc);
    allNodes.push(osc);
    return osc;
  };

  const addBufferVoice = (
    buffer: AudioBuffer,
    gainAmt: number,
    options?: { pan?: number; target?: AudioNode; playbackRate?: number }
  ): AudioBufferSourceNode => {
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    if (options?.playbackRate && Math.abs(options.playbackRate - 1) > 0.0001) {
      src.playbackRate.setValueAtTime(options.playbackRate, startTime);
    }
    glideEntries.push({ param: src.detune, baseDetune: 0 });

    const g = trackNode(ctx.createGain());
    g.gain.setValueAtTime(gainAmt, startTime);
    src.connect(g);

    const destNode = options?.target ?? voiceSum;
    if (options?.pan && Math.abs(options.pan) > 0.01) {
      const p = trackNode(safePan(ctx, options.pan));
      g.connect(p);
      p.connect(destNode);
    } else {
      g.connect(destNode);
    }

    src.start(startTime);
    stoppableSources.push(src);
    allNodes.push(src);
    return src;
  };

  const addNoiseBurst = (
    filterType: BiquadFilterType,
    centerHz: number,
    q: number,
    gainAmt: number,
    attackSec: number,
    decaySec: number,
    target?: AudioNode
  ) => {
    const noise = ctx.createBufferSource();
    noise.buffer = getWhiteNoiseBuffer(ctx);
    noise.loop = true;

    const nf = trackNode(ctx.createBiquadFilter());
    nf.type = filterType;
    nf.frequency.setValueAtTime(Math.max(120, Math.min(14000, centerHz)), startTime);
    nf.Q.value = q;

    const ng = trackNode(ctx.createGain());
    ng.gain.setValueAtTime(0.0001, startTime);
    ng.gain.linearRampToValueAtTime(Math.max(0.0002, gainAmt), startTime + Math.max(0.001, attackSec));
    ng.gain.exponentialRampToValueAtTime(0.0001, startTime + Math.max(0.004, attackSec + decaySec));

    noise.connect(nf);
    nf.connect(ng);
    ng.connect(target ?? voiceSum);

    const offset = Math.random() * 1.4;
    noise.start(startTime, offset);
    stoppableSources.push(noise);
    allNodes.push(noise);
  };

  /**
   * Sustained physical breath / bow-rosin airflow layer that breathes throughout the held note
   * rather than cutting off after 40ms.
   */
  const addSustainedAir = (
    filterType: BiquadFilterType,
    centerHz: number,
    q: number,
    gainAmt: number,
    swellSec: number,
    pan = 0
  ) => {
    const noise = ctx.createBufferSource();
    noise.buffer = getWhiteNoiseBuffer(ctx);
    noise.loop = true;

    const nf = trackNode(ctx.createBiquadFilter());
    nf.type = filterType;
    nf.frequency.setValueAtTime(Math.max(150, Math.min(14000, centerHz)), startTime);
    nf.Q.value = q;

    const ng = trackNode(ctx.createGain());
    ng.gain.setValueAtTime(0.0001, startTime);
    ng.gain.linearRampToValueAtTime(Math.max(0.0002, gainAmt), startTime + Math.max(0.012, swellSec));

    noise.connect(nf);
    nf.connect(ng);
    if (Math.abs(pan) > 0.01) {
      const p = trackNode(safePan(ctx, pan));
      ng.connect(p);
      p.connect(voiceSum);
    } else {
      ng.connect(voiceSum);
    }

    noise.start(startTime, Math.random() * 1.6);
    stoppableSources.push(noise);
    allNodes.push(noise);
    return ng;
  };

  const addVibrato = (
    targets: OscillatorNode[],
    rateHz: number,
    depthCents: number,
    delaySec: number,
    tremTargetGain?: GainNode,
    tremDepth = 0
  ) => {
    const lfo = ctx.createOscillator();
    lfo.type = 'sine';
    lfo.frequency.setValueAtTime(rateHz, startTime);

    const lfoGain = trackNode(ctx.createGain());
    lfoGain.gain.setValueAtTime(0.0001, startTime);
    lfoGain.gain.setValueAtTime(0.0001, startTime + delaySec);
    lfoGain.gain.linearRampToValueAtTime(depthCents, startTime + delaySec + 0.24);

    lfo.connect(lfoGain);
    for (const osc of targets) {
      lfoGain.connect(osc.detune);
    }

    if (tremTargetGain && tremDepth > 0) {
      const tGain = trackNode(ctx.createGain());
      tGain.gain.setValueAtTime(0.0001, startTime);
      tGain.gain.setValueAtTime(0.0001, startTime + delaySec);
      tGain.gain.linearRampToValueAtTime(tremDepth, startTime + delaySec + 0.24);
      lfo.connect(tGain);
      tGain.connect(tremTargetGain.gain);
    }

    lfo.start(startTime);
    stoppableSources.push(lfo);
    allNodes.push(lfo);
  };

  const addTremolo = (targetGain: GainNode, rateHz: number, depth: number) => {
    const lfo = ctx.createOscillator();
    lfo.type = 'sine';
    lfo.frequency.setValueAtTime(rateHz, startTime);
    const lfoGain = trackNode(ctx.createGain());
    lfoGain.gain.value = depth;
    lfo.connect(lfoGain);
    lfoGain.connect(targetGain.gain);
    lfo.start(startTime);
    stoppableSources.push(lfo);
    allNodes.push(lfo);
  };

  const applyPitchScoop = (targets: Array<{ osc: OscillatorNode; base?: number }>, startOffsetCents: number, scoopSec: number) => {
    for (const item of targets) {
      const base = item.base ?? 0;
      item.osc.detune.setValueAtTime(base + startOffsetCents, startTime);
      item.osc.detune.linearRampToValueAtTime(base, startTime + scoopSec);
    }
  };

  // Use real studio multi-sample recordings when cached/loaded; seamlessly fall back to physical modeling if offline/loading
  if (sampledHit) {
    const src = ctx.createBufferSource();
    src.buffer = sampledHit.buffer;
    const baseDetune = (pitch - sampledHit.rootMidi) * 100;
    src.detune.setValueAtTime(baseDetune, startTime);
    glideEntries.push({ param: src.detune, baseDetune });
    if (sampledHit.sustainLoop && sampledHit.loopEndSec > sampledHit.loopStartSec + 0.1) {
      src.loop = true;
      src.loopStart = sampledHit.loopStartSec;
      src.loopEnd = sampledHit.loopEndSec;
    }

    const p = trackNode(safePan(ctx, keyPan * 0.65));
    src.connect(p);
    p.connect(voiceSum);
    src.start(startTime);
    stoppableSources.push(src);
    allNodes.push(src);

    if (preset === 'studio') {
      bodyEq = trackNode(ctx.createBiquadFilter());
      bodyEq.type = 'peaking';
      bodyEq.frequency.value = 330;
      bodyEq.Q.value = 1.1;
      bodyEq.gain.value = 2.8;
    }

    const maxSampleCut = Math.min(18500, 1400 + params.brightness * 15500 + velNorm * 2200);
    voiceFilter.frequency.setValueAtTime(maxSampleCut, startTime);
    voiceFilter.Q.value = 0.5;
  } else switch (preset) {
    case 'grand':
    case 'studio':
    case 'bright': {
      // Coupled 3-string Stiff Steel-Wire Waveguide + Felt Hammer Contact + Acoustic Soundboard IR
      const pianoBuf = getPianoSampleBuffer(ctx, preset, pitch, velNorm);
      addBufferVoice(pianoBuf, 1.0);

      bodyConvolverKind = preset === 'studio' ? 'piano-upright' : 'piano-grand';
      bodyConvolverMix = preset === 'studio' ? 0.34 : 0.44;

      if (preset === 'studio') {
        bodyEq = trackNode(ctx.createBiquadFilter());
        bodyEq.type = 'peaking';
        bodyEq.frequency.value = 340;
        bodyEq.Q.value = 1.25;
        bodyEq.gain.value = 2.6;
      } else if (preset === 'bright') {
        bodyEq = trackNode(ctx.createBiquadFilter());
        bodyEq.type = 'peaking';
        bodyEq.frequency.value = 2600;
        bodyEq.Q.value = 0.85;
        bodyEq.gain.value = 2.2;
      }

      const maxCut = preset === 'bright' ? 14000 : preset === 'studio' ? 10500 : 12500;
      const peakCut = Math.min(maxCut, 900 + params.brightness * 6800 + velNorm * 3200 + keyNorm * 1400);
      const settleCut = Math.max(480, 600 + params.brightness * 4200 + keyNorm * 700);
      voiceFilter.frequency.setValueAtTime(peakCut, startTime);
      voiceFilter.frequency.exponentialRampToValueAtTime(settleCut, startTime + 0.35 + pianoDecayScale * 0.7);
      voiceFilter.Q.value = 0.55;
      break;
    }

    case 'rhodes': {
      // Authentic Fender Rhodes Electro-Mechanical Tine:
      // 1. Sine tine core + asymmetric magnetic pickup bark WaveShaper
      // 2. Struck metallic tine overtone ping + soft neoprene hammer tap
      // 3. Classic warm stereo tremolo
      const barkBus = trackNode(ctx.createGain());
      barkBus.gain.value = 1;

      const carrier = ctx.createOscillator();
      carrier.type = 'sine';
      carrier.frequency.setValueAtTime(freq, startTime);

      const mod = ctx.createOscillator();
      mod.type = 'sine';
      const tineRatio = freq > 1000 ? 3 : freq > 550 ? 7 : 11;
      mod.frequency.setValueAtTime(Math.min(ctx.sampleRate * 0.4, freq * tineRatio), startTime);
      const modGain = trackNode(ctx.createGain());
      modGain.gain.setValueAtTime(freq * (0.25 + velNorm * 0.85), startTime);
      modGain.gain.exponentialRampToValueAtTime(0.01, startTime + 0.14 + (1 - keyNorm) * 0.12);
      mod.connect(modGain);
      modGain.connect(carrier.frequency);

      const driveGain = trackNode(ctx.createGain());
      driveGain.gain.setValueAtTime(0.45 + velNorm * 0.72, startTime);
      driveGain.gain.exponentialRampToValueAtTime(0.42, startTime + 0.32);

      const pickupShaper = trackNode(ctx.createWaveShaper());
      pickupShaper.curve = getPickupBarkCurve(ctx);

      const trem = trackNode(ctx.createGain());
      trem.gain.value = 0.88;

      carrier.connect(driveGain);
      driveGain.connect(pickupShaper);
      pickupShaper.connect(trem);
      trem.connect(voiceSum);

      carrier.start(startTime);
      mod.start(startTime);
      glideEntries.push({ param: carrier.detune, baseDetune: 0 });
      glideEntries.push({ param: mod.detune, baseDetune: 0 });
      stoppableSources.push(carrier, mod);
      allNodes.push(carrier, mod);

      // Pure warm fundamental reinforcement + metallic tine shimmer
      addOsc('triangle', freq, 0.24, { detune: 1.4, decaySec: 2.4 });
      if (freq * 2 < ctx.sampleRate * 0.42) {
        addOsc('sine', freq * 2, 0.12 * velNorm, { decaySec: 0.75 });
      }
      // Neoprene hammer felt tap
      addNoiseBurst('bandpass', 720 + keyNorm * 1400, 1.8, 0.13 * velNorm, 0.001, 0.016);
      addTremolo(trem, 4.3, 0.11);

      bodyEq = trackNode(ctx.createBiquadFilter());
      bodyEq.type = 'peaking';
      bodyEq.frequency.value = 320;
      bodyEq.Q.value = 0.9;
      bodyEq.gain.value = 2.8;

      const cut = Math.min(7800, 950 + params.brightness * 3800 + velNorm * 1800);
      voiceFilter.frequency.setValueAtTime(cut, startTime);
      voiceFilter.frequency.exponentialRampToValueAtTime(Math.max(520, cut * 0.48), startTime + 0.65);
      voiceFilter.Q.value = 0.75;
      break;
    }

    case 'electric': {
      // Multi-operator 80s DX Bell Electric Piano + Stereo Chorus Body
      const carrier = ctx.createOscillator();
      carrier.type = 'sine';
      carrier.frequency.setValueAtTime(freq, startTime);

      const mod = ctx.createOscillator();
      mod.type = 'sine';
      mod.frequency.setValueAtTime(Math.min(ctx.sampleRate * 0.4, freq * 7), startTime);
      const modGain = trackNode(ctx.createGain());
      modGain.gain.setValueAtTime(freq * (1.05 + velNorm * 1.35), startTime);
      modGain.gain.exponentialRampToValueAtTime(freq * 0.06, startTime + 0.55);

      mod.connect(modGain);
      modGain.connect(carrier.frequency);

      const cg = trackNode(ctx.createGain());
      cg.gain.value = 0.54;
      carrier.connect(cg);
      cg.connect(voiceSum);

      carrier.start(startTime);
      mod.start(startTime);
      glideEntries.push({ param: carrier.detune, baseDetune: 0 });
      glideEntries.push({ param: mod.detune, baseDetune: 0 });
      stoppableSources.push(carrier, mod);
      allNodes.push(carrier, mod);

      addOsc('triangle', freq, 0.18, { detune: -5.5, pan: -0.35, decaySec: 1.9 });
      addOsc('triangle', freq, 0.18, { detune: 5.5, pan: 0.35, decaySec: 1.9 });
      addOsc('sine', freq * 2, 0.15, { detune: -4, pan: -0.25, decaySec: 1.4 });
      addOsc('sine', freq * 3, 0.075, { detune: 4, pan: 0.25, decaySec: 0.65 });

      voiceFilter.frequency.setValueAtTime(Math.min(11500, 2200 + params.brightness * 6800), startTime);
      voiceFilter.Q.value = 0.6;
      break;
    }

    case 'key-dark': {
      // Moody dark felt-damped analog keys: warm sub-triangle + soft detuned drift + dark resonant lowpass
      addOsc('triangle', freq * 0.5, 0.34, { pan: 0, decaySec: 2.2 });
      addOsc('triangle', freq, 0.42, { detune: -5.5, pan: -0.28, decaySec: 1.8 });
      addOsc('triangle', freq, 0.42, { detune: 5.5, pan: 0.28, decaySec: 1.8 });
      addOsc('sawtooth', freq, 0.14, { detune: -9, pan: -0.45, decaySec: 1.1 });
      addOsc('sawtooth', freq, 0.14, { detune: 9, pan: 0.45, decaySec: 1.1 });
      addNoiseBurst('lowpass', 620, 1.2, 0.09 * velNorm, 0.001, 0.022);

      const darkStart = Math.min(4800, 560 + params.brightness * 2800 + velNorm * 950);
      const darkSettle = Math.max(220, 280 + params.brightness * 1200);
      voiceFilter.frequency.setValueAtTime(darkStart, startTime);
      voiceFilter.frequency.exponentialRampToValueAtTime(darkSettle, startTime + 0.55);
      voiceFilter.Q.value = 1.35;
      break;
    }

    case 'key-accordion': {
      // Bellows Musette Accordion: paired detuned brass reed banks -> reed saturation -> warm nasal formants
      const reedShaper = trackNode(ctx.createWaveShaper());
      reedShaper.curve = getReedCurve(ctx);

      addOsc('sawtooth', freq, 0.28, { detune: -9, pan: -0.3, target: reedShaper });
      addOsc('sawtooth', freq, 0.28, { detune: 9, pan: 0.3, target: reedShaper });
      addOsc('square', freq, 0.14, { detune: 0, target: reedShaper });
      reedShaper.connect(voiceSum);

      addSustainedAir('bandpass', 1800, 1.6, 0.015 * velNorm, attack + 0.04);

      bodyEq = trackNode(ctx.createBiquadFilter());
      bodyEq.type = 'peaking';
      bodyEq.frequency.value = 1180;
      bodyEq.Q.value = 1.4;
      bodyEq.gain.value = 3.4;

      voiceFilter.frequency.setValueAtTime(Math.min(7200, 1400 + params.brightness * 4200), startTime);
      voiceFilter.Q.value = 0.85;
      break;
    }

    case 'organ-house': {
      // Classic 90s M1 House Organ: 16' + 8' drawbar foundation + punchy percussive 3rd/4th key click
      addOsc('sine', freq * 0.5, 0.52);
      addOsc('sine', freq, 0.54);
      addOsc('triangle', freq * 2, 0.34, { decaySec: 0.16 });
      addOsc('sine', freq * 3, 0.26, { decaySec: 0.09 });
      addOsc('sine', freq * 4, 0.15, { decaySec: 0.045 });
      addNoiseBurst('bandpass', 2400, 1.5, 0.09 * velNorm, 0.001, 0.012);

      const hCut = 1100 + params.brightness * 3600;
      voiceFilter.frequency.setValueAtTime(Math.min(6800, hCut * 1.45), startTime);
      voiceFilter.frequency.exponentialRampToValueAtTime(Math.max(480, hCut * 0.6), startTime + 0.18);
      voiceFilter.Q.value = 1.05;
      break;
    }

    case 'organ-rock': {
      // Overdriven Hammond B3 Rock Organ + Rotary Leslie chorus
      const rotShaper = trackNode(ctx.createWaveShaper());
      rotShaper.curve = getSoftClipCurve(ctx);

      const r1 = addOsc('sine', freq * 0.5, 0.42, { target: rotShaper });
      const r2 = addOsc('sawtooth', freq, 0.28, { detune: -5, pan: -0.35, target: rotShaper });
      const r3 = addOsc('sawtooth', freq, 0.28, { detune: 5, pan: 0.35, target: rotShaper });
      addOsc('sine', freq * 2, 0.28, { target: rotShaper });
      addOsc('sine', freq * 3, 0.18, { target: rotShaper });
      rotShaper.connect(voiceSum);

      addVibrato([r1, r2, r3], 6.4, 8.5, 0.04, voiceSum, 0.08);
      voiceFilter.frequency.setValueAtTime(Math.min(7600, 1600 + params.brightness * 4200), startTime);
      voiceFilter.Q.value = 1.1;
      break;
    }

    case 'organ-classical': {
      // Majestic Pipe Church Organ: 16' Bourdon + 8' Principal + 4' Octave + 2' Mixture in cathedral space
      addOsc('sine', freq * 0.5, 0.44);
      addOsc('triangle', freq, 0.38, { detune: -3, pan: -0.4 });
      addOsc('triangle', freq, 0.38, { detune: 3, pan: 0.4 });
      addOsc('sawtooth', freq * 2, 0.16, { detune: -4, pan: -0.25 });
      addOsc('sine', freq * 4, 0.1, { pan: 0.25 });
      addSustainedAir('bandpass', 1400, 1.4, 0.018, attack + 0.06);

      bodyConvolverKind = 'brass-hall';
      bodyConvolverMix = 0.52;
      voiceFilter.frequency.setValueAtTime(Math.min(9000, 1200 + params.brightness * 5400), startTime);
      voiceFilter.Q.value = 0.7;
      break;
    }

    case 'str-pluck':
    case 'gtr-nylon':
    case 'gtr-clean':
    case 'gtr-jazz':
    case 'gtr-muted':
    case 'str-harp':
    case 'pluck-koto':
    case 'pluck-pizz':
    case 'key-harpsichord':
    case 'bass-upright':
    case 'ebass-slap':
    case 'ebass-pop':
    case 'ebass-finger':
    case 'ebass-pick':
    case 'ebass-fretless': {
      // True Karplus-Strong Digital Waveguide Plucked String + Wood/Body Convolver IR
      const targetPluckPitch = isUprightBass ? Math.max(24, pitch - 12) : pitch;
      const modelKey: 'str-harp' | 'str-pluck' | 'bass-upright' =
        preset === 'pluck-pizz' || preset === 'key-harpsichord' || preset === 'gtr-nylon' || preset === 'str-harp'
          ? 'str-harp'
          : isEBass || preset === 'bass-upright'
          ? 'bass-upright'
          : 'str-pluck';
      const pluckBuf = getPluckSampleBuffer(ctx, modelKey, targetPluckPitch, velNorm);
      addBufferVoice(pluckBuf, 1.0);

      bodyConvolverKind = 'guitar-wood';
      bodyConvolverMix = preset === 'gtr-jazz' ? 0.42 : preset === 'gtr-muted' ? 0.2 : isGuitar || preset === 'pluck-koto' ? 0.46 : 0.34;

      if (isUprightBass) {
        bodyEq = trackNode(ctx.createBiquadFilter());
        bodyEq.type = 'peaking';
        bodyEq.frequency.value = preset === 'ebass-slap' || preset === 'ebass-pop' ? 125 : 105;
        bodyEq.Q.value = 1.2;
        bodyEq.gain.value = 3.5;

        bodyEq2 = trackNode(ctx.createBiquadFilter());
        bodyEq2.type = 'peaking';
        bodyEq2.frequency.value = preset === 'ebass-slap' || preset === 'ebass-pop' ? 2100 : preset === 'ebass-pick' ? 1400 : 440;
        bodyEq2.Q.value = 1.4;
        bodyEq2.gain.value = preset === 'ebass-slap' || preset === 'ebass-pop' ? 4.2 : 2.2;

        voiceFilter.frequency.setValueAtTime(
          Math.min(6200, (preset === 'ebass-slap' || preset === 'ebass-pop' ? 1600 : 650) + params.brightness * 2800 + velNorm * 950),
          startTime
        );
      } else {
        const peakCut =
          preset === 'gtr-muted'
            ? Math.min(4800, 900 + params.brightness * 2200)
            : preset === 'gtr-jazz'
            ? Math.min(6200, 1200 + params.brightness * 2800)
            : Math.min(12500, 1800 + params.brightness * 6800 + velNorm * 2600);
        voiceFilter.frequency.setValueAtTime(peakCut, startTime);
        voiceFilter.frequency.exponentialRampToValueAtTime(
          Math.max(480, (preset === 'gtr-jazz' ? 480 : 640) + params.brightness * 3600),
          startTime + (preset === 'gtr-muted' ? 0.16 : 0.55)
        );
      }
      voiceFilter.Q.value = 0.6;
      break;
    }

    case 'gtr-overdrive':
    case 'gtr-lead': {
      // Driven Tube / Distortion Electric Guitar fallback voice
      const isLead = preset === 'gtr-lead';
      const drivePre = trackNode(ctx.createGain());
      drivePre.gain.value = (isLead ? 2.4 : 1.75) + velNorm * 0.6;
      const gtrShaper = trackNode(ctx.createWaveShaper());
      gtrShaper.curve = getSoftClipCurve(ctx);

      const g1 = addOsc('sawtooth', freq, 0.36, { detune: -5, pan: -0.25, target: drivePre });
      const g2 = addOsc('sawtooth', freq, 0.36, { detune: 5, pan: 0.25, target: drivePre });
      addOsc('triangle', freq * 0.5, 0.24, { pan: 0, target: drivePre });
      if (isLead) {
        addOsc('sine', Math.min(ctx.sampleRate * 0.4, freq * 2), 0.14, { target: drivePre });
        addVibrato([g1, g2], 5.6, 12, 0.22);
      }
      drivePre.connect(gtrShaper);
      gtrShaper.connect(voiceSum);

      bodyEq = trackNode(ctx.createBiquadFilter());
      bodyEq.type = 'peaking';
      bodyEq.frequency.value = isLead ? 1950 : 1250;
      bodyEq.Q.value = 1.4;
      bodyEq.gain.value = isLead ? 4.8 : 3.4;

      voiceFilter.frequency.setValueAtTime(
        Math.min(7200, (isLead ? 2600 : 2100) + params.brightness * 3600 + velNorm * 900),
        startTime
      );
      voiceFilter.Q.value = 0.9;
      break;
    }

    case 'str-bell':
    case 'pluck-kalimba': {
      // Modal Celesta / Glockenspiel / Kalimba Tine + Wooden Chamber Resonance
      const bellBuf = getBellSampleBuffer(ctx, pitch, velNorm);
      addBufferVoice(bellBuf, 1.0);

      bodyConvolverKind = preset === 'pluck-kalimba' ? 'guitar-wood' : 'piano-upright';
      bodyConvolverMix = preset === 'pluck-kalimba' ? 0.38 : 0.24;

      voiceFilter.frequency.setValueAtTime(
        Math.min(14000, (preset === 'pluck-kalimba' ? 2200 : 3200) + params.brightness * 6500),
        startTime
      );
      voiceFilter.Q.value = 0.55;
      break;
    }

    case 'pluck-future': {
      // DompicWAVE-style Future Bass Supersaw Pluck: detuned saw stack + snappy exponential LP envelope
      addOsc('sawtooth', freq, 0.22, { detune: -18, pan: -0.7, decaySec: 0.72 });
      addOsc('sawtooth', freq, 0.24, { detune: -7, pan: -0.3, decaySec: 0.78 });
      addOsc('sawtooth', freq, 0.26, { detune: 0, pan: 0, decaySec: 0.85 });
      addOsc('sawtooth', freq, 0.24, { detune: 7, pan: 0.3, decaySec: 0.78 });
      addOsc('sawtooth', freq, 0.22, { detune: 18, pan: 0.7, decaySec: 0.72 });
      addOsc('triangle', freq * 0.5, 0.24, { pan: 0, decaySec: 0.65 });

      const baseCut = Math.max(260, 320 + params.brightness * 1800);
      const peakCut = Math.min(15000, 3400 + params.brightness * 8800 + velNorm * 2400);
      voiceFilter.frequency.setValueAtTime(peakCut, startTime);
      voiceFilter.frequency.exponentialRampToValueAtTime(baseCut, startTime + 0.24);
      voiceFilter.Q.value = 2.4;
      break;
    }

    case 'pluck-fm': {
      // DompicWAVE-style Crystalline 2-Op FM Glass Pluck
      const mod = ctx.createOscillator();
      mod.type = 'sine';
      mod.frequency.setValueAtTime(Math.min(ctx.sampleRate * 0.4, freq * 3), startTime);
      const modGain = trackNode(ctx.createGain());
      modGain.gain.setValueAtTime(freq * (1.8 + velNorm * 2.2), startTime);
      modGain.gain.exponentialRampToValueAtTime(Math.max(1, freq * 0.04), startTime + 0.22);

      const car = ctx.createOscillator();
      car.type = 'sine';
      car.frequency.setValueAtTime(freq, startTime);
      mod.connect(modGain);
      modGain.connect(car.frequency);

      const carGain = trackNode(ctx.createGain());
      carGain.gain.setValueAtTime(0.6, startTime);
      carGain.gain.exponentialRampToValueAtTime(0.015, startTime + 0.95);
      car.connect(carGain);
      carGain.connect(voiceSum);

      car.start(startTime);
      mod.start(startTime);
      glideEntries.push({ param: car.detune, baseDetune: 0 });
      glideEntries.push({ param: mod.detune, baseDetune: 0 });
      stoppableSources.push(car, mod);
      allNodes.push(car, mod);

      addOsc('triangle', freq, 0.24, { detune: -6, pan: -0.35, decaySec: 0.72 });
      addOsc('triangle', freq, 0.24, { detune: 6, pan: 0.35, decaySec: 0.72 });
      addOsc('sine', Math.min(ctx.sampleRate * 0.42, freq * 2), 0.14, { decaySec: 0.32 });

      voiceFilter.frequency.setValueAtTime(Math.min(14500, 2600 + params.brightness * 9200), startTime);
      voiceFilter.Q.value = 0.85;
      break;
    }

    case 'str-ensemble': {
      // Orchestral Bowed String Section:
      // 6 Helmholtz bowed voices with unsynchronized human vibratos + rosin bow friction + Violin Wood Body IR
      const players = [
        { detune: -13, pan: -0.78, rate: 4.85, depth: 7.5, delay: 0.26, gain: 0.17 },
        { detune: -6.5, pan: -0.45, rate: 5.35, depth: 8.5, delay: 0.22, gain: 0.18 },
        { detune: -1.8, pan: -0.15, rate: 5.75, depth: 7.0, delay: 0.3, gain: 0.19 },
        { detune: 2.4, pan: 0.18, rate: 5.15, depth: 8.0, delay: 0.24, gain: 0.19 },
        { detune: 7.2, pan: 0.48, rate: 5.95, depth: 8.5, delay: 0.28, gain: 0.18 },
        { detune: 13.5, pan: 0.78, rate: 4.65, depth: 7.5, delay: 0.2, gain: 0.17 },
      ];
      for (const pl of players) {
        const osc = addOsc('custom', freq, pl.gain, {
          wave: waves.bowedString,
          detune: pl.detune,
          pan: pl.pan,
        });
        addVibrato([osc], pl.rate, pl.depth, pl.delay);
      }
      // Cello octave foundation
      addOsc('custom', freq * 0.5, 0.2, { wave: waves.bowedString, pan: 0 });
      // Subtle bow rosin hair friction (attack + sustained friction air)
      addNoiseBurst('bandpass', 2600, 1.9, 0.055 * velNorm, 0.05, 0.14);
      addSustainedAir('bandpass', 2900, 2.2, 0.022 * velNorm, attack + 0.08);

      bodyConvolverKind = 'violin-wood';
      bodyConvolverMix = 0.58;

      bodyEq = trackNode(ctx.createBiquadFilter());
      bodyEq.type = 'peaking';
      bodyEq.frequency.value = 490;
      bodyEq.Q.value = 1.1;
      bodyEq.gain.value = 3.2;

      bodyEq2 = trackNode(ctx.createBiquadFilter());
      bodyEq2.type = 'peaking';
      bodyEq2.frequency.value = 2350;
      bodyEq2.Q.value = 1.3;
      bodyEq2.gain.value = 2.0;

      const cut = Math.min(7600, 1100 + params.brightness * 3600 + velNorm * 900);
      voiceFilter.frequency.setValueAtTime(Math.max(420, cut * 0.55), startTime);
      voiceFilter.frequency.linearRampToValueAtTime(cut, startTime + attack + 0.18);
      voiceFilter.Q.value = 0.65;
      break;
    }

    case 'str-violin': {
      // Expressive Solo Violin: Helmholtz bowed core + rosin bite + subtle pitch slide-in + Violin Body IR
      const solo = addOsc('custom', freq, 0.56, { wave: waves.bowedString });
      const bowDouble = addOsc('custom', freq, 0.2, { wave: waves.bowedString, detune: 1.9, pan: 0.12 });
      applyPitchScoop([{ osc: solo }], -16, 0.045);
      addVibrato([solo, bowDouble], 5.65, 13, 0.2);

      // Rosin bow scratch onset + gentle bow friction whisper
      addNoiseBurst('bandpass', Math.min(4800, 1900 + freq * 1.4), 2.1, 0.07 * velNorm, 0.015, 0.085);
      addSustainedAir('bandpass', 3200, 2.0, 0.025 * velNorm, attack + 0.05);

      bodyConvolverKind = 'violin-wood';
      bodyConvolverMix = 0.55;

      bodyEq = trackNode(ctx.createBiquadFilter());
      bodyEq.type = 'peaking';
      bodyEq.frequency.value = 515;
      bodyEq.Q.value = 1.5;
      bodyEq.gain.value = 4.2;

      bodyEq2 = trackNode(ctx.createBiquadFilter());
      bodyEq2.type = 'peaking';
      bodyEq2.frequency.value = 2400;
      bodyEq2.Q.value = 1.6;
      bodyEq2.gain.value = 3.2;

      const cut = Math.min(8200, 1350 + params.brightness * 4000 + velNorm * 1200);
      voiceFilter.frequency.setValueAtTime(Math.max(480, cut * 0.52), startTime);
      voiceFilter.frequency.linearRampToValueAtTime(cut, startTime + attack + 0.09);
      voiceFilter.Q.value = 0.7;
      break;
    }

    case 'wind-flute': {
      // Physical Edge-Tone Flute:
      // 1. Jet harmonic pipe + temporary 2*freq octave overblow chiff on attack
      // 2. Continuous harmonic-tracked breath noise + high airy stream
      // 3. Coupled pitch & breath vibrato
      const fMain = addOsc('custom', freq, 0.62, { wave: waves.fluteJet });
      // Overblow octave transient blooms for 35ms then settles down like real flutist tongue attack
      const fOver = addOsc('sine', Math.min(ctx.sampleRate * 0.4, freq * 2), 0.16 * velNorm, {
        decaySec: 0.07,
      });

      const fluteGain = trackNode(ctx.createGain());
      fluteGain.gain.value = 1;
      // Continuous embouchure air turbulence (narrow tracked + open breath shimmer)
      addNoiseBurst('bandpass', Math.min(6200, freq * 2.1 + 700), 2.5, 0.11 * velNorm, 0.015, 0.07);
      addSustainedAir('bandpass', Math.min(7200, freq * 1.95 + 650), 2.2, 0.048 * velNorm, attack + 0.04);
      addSustainedAir('highpass', 2600, 0.7, 0.022 * velNorm, attack + 0.08);

      addVibrato([fMain, fOver], 5.2, 11, 0.24, voiceSum, 0.045);

      const cut = Math.min(9200, 1500 + params.brightness * 4200 + velNorm * 1100);
      voiceFilter.frequency.setValueAtTime(cut, startTime);
      voiceFilter.Q.value = 0.65;
      void fluteGain;
      break;
    }

    case 'wind-pan': {
      // Closed Bamboo Pan Flute: odd-harmonic hollow pipe + breath chiff + initial pitch scoop
      const p1 = addOsc('custom', freq, 0.56, { wave: waves.fluteJet });
      const p3 = addOsc('sine', Math.min(ctx.sampleRate * 0.4, freq * 3), 0.09, { decaySec: 0.28 });
      applyPitchScoop([{ osc: p1 }], -22, 0.048);

      // Strong woody bamboo blow chiff + sustained soft breath
      addNoiseBurst('bandpass', Math.min(5200, freq * 2.3 + 650), 1.9, 0.22 * velNorm, 0.01, 0.09);
      addSustainedAir('bandpass', Math.min(4800, freq * 1.7 + 750), 1.8, 0.055 * velNorm, attack + 0.05);
      addVibrato([p1, p3], 4.85, 8.5, 0.28);

      bodyEq = trackNode(ctx.createBiquadFilter());
      bodyEq.type = 'peaking';
      bodyEq.frequency.value = Math.min(2800, Math.max(380, freq * 1.5));
      bodyEq.Q.value = 1.4;
      bodyEq.gain.value = 2.8;

      voiceFilter.frequency.setValueAtTime(Math.min(7200, 1100 + params.brightness * 3600), startTime);
      voiceFilter.Q.value = 0.8;
      break;
    }

    case 'wind-clarinet': {
      // Cylindrical Single-Reed Clarinet:
      // Hollow odd-harmonic wave -> asymmetric reed saturation -> wood bore formants + tongue click
      const reedShaper = trackNode(ctx.createWaveShaper());
      reedShaper.curve = getReedCurve(ctx);

      const c1 = addOsc('custom', freq, 0.52, { wave: waves.clarinetReed, target: reedShaper });
      const c3 = addOsc('sine', Math.min(ctx.sampleRate * 0.4, freq * 3), 0.12, { target: reedShaper });
      reedShaper.connect(voiceSum);

      // Tongue/reed click + subtle sustained breath
      addNoiseBurst('bandpass', Math.min(4200, freq * 1.7 + 700), 2.8, 0.08 * velNorm, 0.004, 0.032);
      addSustainedAir('bandpass', 2100, 1.8, 0.018 * velNorm, attack + 0.04);
      addVibrato([c1, c3], 5.0, 6.5, 0.34);

      bodyEq = trackNode(ctx.createBiquadFilter());
      bodyEq.type = 'peaking';
      bodyEq.frequency.value = 1150;
      bodyEq.Q.value = 1.7;
      bodyEq.gain.value = 3.8;

      bodyEq2 = trackNode(ctx.createBiquadFilter());
      bodyEq2.type = 'peaking';
      bodyEq2.frequency.value = 2850;
      bodyEq2.Q.value = 1.5;
      bodyEq2.gain.value = 2.2;

      voiceFilter.frequency.setValueAtTime(
        Math.min(6400, 950 + params.brightness * 3000 + velNorm * 950),
        startTime
      );
      voiceFilter.Q.value = 1.05;
      break;
    }

    case 'wind-sax': {
      // Conical Brass Reed Saxophone:
      // Velocity-sensitive reed saturation -> brass horn body formants -> lip scoop + breathy vibrato
      const reedShaper = trackNode(ctx.createWaveShaper());
      reedShaper.curve = getReedCurve(ctx);

      const drive = trackNode(ctx.createGain());
      drive.gain.setValueAtTime(0.32 + velNorm * 0.62, startTime);

      const s1 = addOsc('custom', freq, 0.65, { wave: waves.saxReed, target: drive });
      const sSub = addOsc('sine', Math.max(28, freq * 0.5), 0.16, { target: voiceSum });
      drive.connect(reedShaper);
      reedShaper.connect(voiceSum);

      applyPitchScoop([{ osc: s1 }], -28, 0.055);

      // Sub-tone breath air (especially audible on softer notes like real tenor sax) + reed slap transient
      addNoiseBurst('bandpass', 1650, 2.0, 0.095 * velNorm, 0.008, 0.045);
      addSustainedAir('bandpass', 2400, 1.4, 0.028 * (0.4 + velNorm * 0.6), attack + 0.04);
      addVibrato([s1, sSub], 5.35, 13, 0.26, voiceSum, 0.04);

      bodyEq = trackNode(ctx.createBiquadFilter());
      bodyEq.type = 'peaking';
      bodyEq.frequency.value = 430;
      bodyEq.Q.value = 1.4;
      bodyEq.gain.value = 3.8;

      bodyEq2 = trackNode(ctx.createBiquadFilter());
      bodyEq2.type = 'peaking';
      bodyEq2.frequency.value = 1320;
      bodyEq2.Q.value = 1.5;
      bodyEq2.gain.value = 3.4;

      const peakCut = Math.min(6200, 820 + params.brightness * 2800 + velNorm * 1800);
      voiceFilter.frequency.setValueAtTime(Math.max(300, peakCut * 0.42), startTime);
      voiceFilter.frequency.linearRampToValueAtTime(peakCut, startTime + attack + 0.08);
      voiceFilter.frequency.exponentialRampToValueAtTime(Math.max(380, peakCut * 0.68), startTime + 0.55);
      voiceFilter.Q.value = 1.45;
      break;
    }

    case 'wind-trumpet': {
      // Physical Lip-Reed Trumpet / Brass Horn:
      // Brassy harmonic core -> flared bell lowpass bloom + lip attack + concert hall brass body
      const brassShaper = trackNode(ctx.createWaveShaper());
      brassShaper.curve = getReedCurve(ctx);

      const drive = trackNode(ctx.createGain());
      drive.gain.setValueAtTime(0.42 + velNorm * 0.72, startTime);

      const b1 = addOsc('custom', freq, 0.64, { wave: waves.brassHorn, target: drive });
      const b2 = addOsc('custom', freq, 0.24, {
        wave: waves.brassHorn,
        detune: 2.5,
        target: drive,
      });
      drive.connect(brassShaper);
      brassShaper.connect(voiceSum);

      applyPitchScoop([{ osc: b1 }, { osc: b2, base: 2.5 }], -20, 0.032);
      // Lip buzz burst at attack
      addNoiseBurst('bandpass', 1200 + velNorm * 900, 1.8, 0.11 * velNorm, 0.004, 0.032);
      addVibrato([b1, b2], 5.4, 9.5, 0.34);

      bodyConvolverKind = 'brass-hall';
      bodyConvolverMix = 0.42;

      bodyEq = trackNode(ctx.createBiquadFilter());
      bodyEq.type = 'peaking';
      bodyEq.frequency.value = 1150;
      bodyEq.Q.value = 1.4;
      bodyEq.gain.value = 3.5;

      const brassStart = Math.max(320, 380 + params.brightness * 650);
      const brassFlare = Math.min(8200, 1400 + params.brightness * 4200 + velNorm * 2400);
      voiceFilter.frequency.setValueAtTime(brassStart, startTime);
      voiceFilter.frequency.exponentialRampToValueAtTime(brassFlare, startTime + Math.max(0.035, attack + 0.04));
      voiceFilter.Q.value = 1.8;
      break;
    }

    case 'pad-warm': {
      addOsc('sawtooth', freq, 0.2, { detune: -12, pan: -0.68 });
      addOsc('sawtooth', freq, 0.2, { detune: 12, pan: 0.68 });
      addOsc('custom', freq, 0.22, { wave: waves.bowedString, detune: -3, pan: -0.25 });
      addOsc('triangle', freq * 0.5, 0.32, { pan: 0 });
      addOsc('sawtooth', freq * 2, 0.08, { detune: -6, pan: 0.3 });

      const baseCut = 340 + params.brightness * 2200;
      voiceFilter.frequency.setValueAtTime(Math.max(180, baseCut * 0.65), startTime);
      voiceFilter.frequency.linearRampToValueAtTime(Math.min(6200, baseCut * 1.65), startTime + attack + 0.45);
      voiceFilter.Q.value = 1.1;
      break;
    }

    case 'pad-shimmer':
    case 'voice-oohs':
    case 'voice-halo':
    case 'voice-synth':
    case 'voice-solo': {
      // Real Dual-Formant Vocal Choir ("Ooh -> Aah" vowel resonance + breathy air + human vibrato)
      const choirMix = trackNode(ctx.createGain());
      choirMix.gain.value = 1;

      const isSoloVoice = preset === 'voice-solo';
      const v1 = addOsc('custom', freq, isSoloVoice ? 0.45 : 0.24, { wave: waves.choirVocal, detune: isSoloVoice ? 0 : -10, pan: isSoloVoice ? 0 : -0.58, target: choirMix });
      const v2 = addOsc('custom', freq, isSoloVoice ? 0.18 : 0.24, { wave: waves.choirVocal, detune: isSoloVoice ? 2.2 : -3, pan: isSoloVoice ? 0.12 : -0.2, target: choirMix });
      if (!isSoloVoice) {
        const v3 = addOsc('custom', freq, 0.24, { wave: waves.choirVocal, detune: 4, pan: 0.22, target: choirMix });
        const v4 = addOsc('custom', freq, 0.24, { wave: waves.choirVocal, detune: 11, pan: 0.58, target: choirMix });
        addVibrato([v3, v4], 5.4, 8.5, 0.34);
      }
      addVibrato([v1, v2], 5.1, isSoloVoice ? 12 : 9, 0.28);

      const f1Start = preset === 'voice-oohs' ? 300 : 340;
      const f1End = preset === 'voice-oohs' ? 380 : preset === 'voice-halo' ? 520 : 640;
      const f2Start = preset === 'voice-oohs' ? 760 : 820;
      const f2End = preset === 'voice-oohs' ? 880 : 1180;

      // Parallel F1 + F2 vocal formants
      const f1 = trackNode(ctx.createBiquadFilter());
      f1.type = 'bandpass';
      f1.Q.value = 3.8;
      f1.frequency.setValueAtTime(f1Start, startTime);
      f1.frequency.linearRampToValueAtTime(f1End, startTime + attack + 0.65);

      const f2 = trackNode(ctx.createBiquadFilter());
      f2.type = 'bandpass';
      f2.Q.value = 4.2;
      f2.frequency.setValueAtTime(f2Start, startTime);
      f2.frequency.linearRampToValueAtTime(f2End, startTime + attack + 0.65);

      const f1Gain = trackNode(ctx.createGain());
      f1Gain.gain.value = 1.45;
      const f2Gain = trackNode(ctx.createGain());
      f2Gain.gain.value = 0.85;
      const warmDry = trackNode(ctx.createGain());
      warmDry.gain.value = 0.28;

      choirMix.connect(f1);
      f1.connect(f1Gain);
      f1Gain.connect(voiceSum);

      choirMix.connect(f2);
      f2.connect(f2Gain);
      f2Gain.connect(voiceSum);

      choirMix.connect(warmDry);
      warmDry.connect(voiceSum);

      addSustainedAir('bandpass', 2500, 1.8, 0.032, attack + 0.2);

      voiceFilter.frequency.setValueAtTime(700 + params.brightness * 3600, startTime);
      voiceFilter.frequency.linearRampToValueAtTime(Math.min(7200, 1400 + params.brightness * 4200), startTime + attack + 0.6);
      voiceFilter.Q.value = 0.9;
      break;
    }

    case 'pad-glass': {
      const v1 = addOsc('triangle', freq, 0.32, { detune: -6, pan: -0.5 });
      const v2 = addOsc('triangle', freq, 0.32, { detune: 6, pan: 0.5 });
      addOsc('sine', freq * 2.002, 0.16, { detune: -8, pan: 0.4 });
      addOsc('sine', freq * 3.005, 0.09, { detune: 7, pan: -0.4 });
      addVibrato([v1, v2], 3.2, 5, 0.35);

      voiceFilter.frequency.setValueAtTime(1100 + params.brightness * 4800, startTime);
      voiceFilter.Q.value = 0.7;
      break;
    }

    case 'pad-dark': {
      addOsc('sine', freq * 0.5, 0.48, { pan: 0 });
      addOsc('sawtooth', freq * 0.5, 0.18, { detune: -13, pan: -0.6 });
      addOsc('sawtooth', freq * 0.5, 0.18, { detune: 13, pan: 0.6 });
      addOsc('custom', freq, 0.18, { wave: waves.bowedString, detune: 5, pan: 0.2 });

      const cut = 200 + params.brightness * 1250;
      voiceFilter.frequency.setValueAtTime(Math.max(120, cut * 0.7), startTime);
      voiceFilter.frequency.linearRampToValueAtTime(Math.min(3400, cut * 1.45), startTime + attack + 0.5);
      voiceFilter.Q.value = 1.4;
      break;
    }

    case 'synth-supersaw': {
      addOsc('sawtooth', freq, 0.22, { detune: -20, pan: -0.75 });
      addOsc('sawtooth', freq, 0.24, { detune: -9, pan: -0.35 });
      addOsc('sawtooth', freq, 0.28, { detune: 0, pan: 0 });
      addOsc('sawtooth', freq, 0.24, { detune: 9, pan: 0.35 });
      addOsc('sawtooth', freq, 0.22, { detune: 20, pan: 0.75 });

      const cut = 900 + params.brightness * 6800;
      voiceFilter.frequency.setValueAtTime(Math.min(12500, cut * 1.4 + velNorm * 1400), startTime);
      voiceFilter.frequency.exponentialRampToValueAtTime(Math.max(420, cut * 0.75), startTime + 0.28);
      voiceFilter.Q.value = 1.1;
      break;
    }

    case 'synth-square': {
      addOsc('square', freq, 0.26, { detune: -4, pan: -0.22 });
      addOsc('square', freq, 0.26, { detune: 4, pan: 0.22 });
      voiceFilter.frequency.setValueAtTime(Math.min(9500, 480 + params.brightness * 5800 + velNorm * 900), startTime);
      voiceFilter.Q.value = 0.9;
      break;
    }

    case 'synth-sine': {
      addOsc('sine', freq, 0.85);
      addOsc('triangle', freq, 0.09);
      voiceFilter.frequency.setValueAtTime(Math.min(10000, 800 + params.brightness * 6200), startTime);
      voiceFilter.Q.value = 0.5;
      break;
    }

    case 'synth-saw': {
      addOsc('sawtooth', freq, 0.28, { detune: -5, pan: -0.25 });
      addOsc('sawtooth', freq, 0.28, { detune: 5, pan: 0.25 });
      voiceFilter.frequency.setValueAtTime(Math.min(10500, 520 + params.brightness * 6400 + velNorm * 1000), startTime);
      voiceFilter.Q.value = 0.85;
      break;
    }

    case 'synth-triangle': {
      addOsc('triangle', freq, 0.65, { detune: -2, pan: -0.15 });
      addOsc('triangle', freq, 0.32, { detune: 2, pan: 0.15 });
      voiceFilter.frequency.setValueAtTime(Math.min(9000, 620 + params.brightness * 5200), startTime);
      voiceFilter.Q.value = 0.6;
      break;
    }

    case 'bass-reese': {
      addOsc('sawtooth', freq * 0.5, 0.36, { detune: -15, pan: -0.35 });
      addOsc('sawtooth', freq * 0.5, 0.36, { detune: 15, pan: 0.35 });
      addOsc('sine', freq * 0.5, 0.56, { pan: 0 });
      addOsc('triangle', freq, 0.16, { detune: 6 });

      const reeseCutoff = 190 + params.brightness * 1500;
      voiceFilter.frequency.setValueAtTime(reeseCutoff + velNorm * 380, startTime);
      voiceFilter.frequency.exponentialRampToValueAtTime(Math.max(120, reeseCutoff * 0.72), startTime + 0.3);
      voiceFilter.Q.value = 1.65;
      break;
    }

    case 'bass-organ': {
      addOsc('sine', freq * 0.5, 0.58);
      addOsc('sine', freq, 0.54);
      addOsc('triangle', freq * 2, 0.38, { decaySec: 0.18 });
      addOsc('sine', freq * 3, 0.28, { decaySec: 0.11 });
      addOsc('sine', freq * 4, 0.16, { decaySec: 0.055 });

      const organCutoff = 900 + params.brightness * 2800;
      voiceFilter.frequency.setValueAtTime(Math.min(5500, organCutoff * 1.45), startTime);
      voiceFilter.frequency.exponentialRampToValueAtTime(Math.max(420, organCutoff * 0.55), startTime + 0.14);
      voiceFilter.Q.value = 1.1;
      break;
    }

    case 'bass-808': {
      const subOsc = ctx.createOscillator();
      subOsc.type = 'sine';
      const baseHz = Math.max(28, freq * 0.5);
      subOsc.frequency.setValueAtTime(baseHz * 2.8, startTime);
      subOsc.frequency.exponentialRampToValueAtTime(baseHz, startTime + 0.048);

      const subGain = trackNode(ctx.createGain());
      subGain.gain.value = 0.88;
      subOsc.connect(subGain);
      subGain.connect(voiceSum);
      subOsc.start(startTime);
      glideEntries.push({ param: subOsc.detune, baseDetune: 0 });
      stoppableSources.push(subOsc);
      allNodes.push(subOsc);

      addOsc('triangle', baseHz, 0.24, { decaySec: 0.22 });

      const shaper = trackNode(ctx.createWaveShaper());
      shaper.curve = getSoftClipCurve(ctx);
      customRouted = true;
      voiceSum.connect(shaper);
      shaper.connect(voiceFilter);

      voiceFilter.frequency.setValueAtTime(240 + params.brightness * 1200, startTime);
      voiceFilter.frequency.exponentialRampToValueAtTime(Math.max(120, 150 + params.brightness * 420), startTime + 0.24);
      voiceFilter.Q.value = 0.8;
      break;
    }

    case 'bass-acid': {
      addOsc('sawtooth', freq * 0.5, 0.58);
      addOsc('square', freq * 0.5, 0.18, { detune: -3 });

      const shaper = trackNode(ctx.createWaveShaper());
      shaper.curve = getSoftClipCurve(ctx);
      customRouted = true;
      voiceSum.connect(shaper);
      shaper.connect(voiceFilter);

      const acidBase = 160 + params.brightness * 680;
      const acidPeak = Math.min(6200, acidBase * (3.2 + velNorm * 2.6));
      voiceFilter.frequency.setValueAtTime(acidBase, startTime);
      voiceFilter.frequency.linearRampToValueAtTime(acidPeak, startTime + 0.01);
      voiceFilter.frequency.exponentialRampToValueAtTime(Math.max(130, acidBase), startTime + 0.22);
      voiceFilter.Q.value = 7.5;
      break;
    }

    case 'bass-drive': {
      // Aggressive Overdriven Analog Drivebass: rock-solid sub sine + detuned saw/square -> overdrive shaper + grit EQ
      addOsc('sine', Math.max(28, freq * 0.5), 0.62, { pan: 0 });
      addOsc('sawtooth', freq * 0.5, 0.38, { detune: -9, pan: -0.22 });
      addOsc('sawtooth', freq * 0.5, 0.38, { detune: 9, pan: 0.22 });
      addOsc('square', freq * 0.5, 0.24, { detune: 0, pan: 0 });

      bodyEq = trackNode(ctx.createBiquadFilter());
      bodyEq.type = 'peaking';
      bodyEq.frequency.value = 880;
      bodyEq.Q.value = 1.4;
      bodyEq.gain.value = 4.2;

      const drivePre = trackNode(ctx.createGain());
      drivePre.gain.value = 1.55 + velNorm * 0.45;
      const shaper = trackNode(ctx.createWaveShaper());
      shaper.curve = getSoftClipCurve(ctx);

      customRouted = true;
      voiceSum.connect(bodyEq);
      bodyEq.connect(drivePre);
      drivePre.connect(shaper);
      shaper.connect(voiceFilter);

      const drvBase = 340 + params.brightness * 1900;
      const drvPeak = Math.min(7500, drvBase * (1.8 + velNorm * 0.9));
      voiceFilter.frequency.setValueAtTime(drvPeak, startTime);
      voiceFilter.frequency.exponentialRampToValueAtTime(Math.max(220, drvBase), startTime + 0.19);
      voiceFilter.Q.value = 2.4;
      break;
    }

    default: {
      const pianoBuf = getPianoSampleBuffer(ctx, 'grand', pitch, velNorm);
      addBufferVoice(pianoBuf, 1.0);
      bodyConvolverKind = 'piano-grand';
      bodyConvolverMix = 0.4;
      voiceFilter.frequency.setValueAtTime(1400 + params.brightness * 4600, startTime);
      voiceFilter.Q.value = 0.6;
      break;
    }
  }

  // Wire voiceSum -> (optional bodyEq -> bodyEq2) -> voiceFilter -> env -> dest (+ shared acoustic body Convolver)
  if (!customRouted) {
    let cur: AudioNode = voiceSum;
    if (bodyEq) {
      cur.connect(bodyEq);
      cur = bodyEq;
    }
    if (bodyEq2) {
      cur.connect(bodyEq2);
      cur = bodyEq2;
    }
    cur.connect(voiceFilter);
  }

  voiceFilter.connect(env);
  env.connect(dest);

  if (bodyConvolverKind && bodyConvolverMix > 0.01) {
    const bodyIn = getSharedBodyConvolverInput(ctx, dest, bodyConvolverKind);
    const bodySend = trackNode(ctx.createGain());
    bodySend.gain.value = bodyConvolverMix;
    env.connect(bodySend);
    bodySend.connect(bodyIn);
  }

  const reverbScale =
    isReese || is808 || isAcid || isUprightBass || isDriveBass
      ? 0.08
      : isOrganBass
      ? 0.2
      : preset === 'organ-classical'
      ? 0.72
      : isPad || isVoice || isStrings
      ? 0.68
      : isWind || isAccordion
      ? 0.56
      : isOrgan || isDrivenGuitar
      ? 0.42
      : preset === 'str-harp' || preset === 'str-bell' || isSynthPluck || isPluck
      ? 0.54
      : 0.48;

  if (reverbDest && params.reverb > 0.02) {
    const reverbSend = trackNode(ctx.createGain());
    reverbSend.gain.value = Math.min(0.48, params.reverb * reverbScale);
    env.connect(reverbSend);
    reverbSend.connect(reverbDest);
  }

  // Only disconnect nodes after every source in this voice has completed
  const cleanupNodes = () => {
    for (const node of allNodes) {
      try {
        node.disconnect();
      } catch {
        // Already disconnected
      }
    }
  };

  if (typeof OfflineAudioContext === 'undefined' || !(ctx instanceof OfflineAudioContext)) {
    let remaining = stoppableSources.length;
    if (remaining > 0) {
      for (const src of stoppableSources) {
        src.onended = () => {
          remaining -= 1;
          if (remaining <= 0) {
            cleanupNodes();
          }
        };
      }
    }
  }

  let endTime = startTime + 12;

  if (scheduledDuration !== undefined) {
    const noteOffTime = Math.max(peakTime + 0.01, startTime + scheduledDuration);
    const decayTarget = usingRealSample
      ? amp * 0.94
      : isSynthPluck
      ? amp * 0.35
      : isPad || isVoice || isStrings || isWind || isReese || isOrgan || isAccordion || isDrivenGuitar || (isSynth && !isSynthPluck)
      ? amp * 0.88
      : isOrganBass
      ? amp * 0.36
      : is808 || isDriveBass
      ? amp * 0.66
      : isAcid
      ? amp * 0.55
      : isBufferPiano || isBufferPluck
      ? amp * 0.92 // Waveguide/modal buffers already decay naturally inside the buffer
      : amp * 0.46;

    if (noteOffTime > peakTime + 0.02) {
      env.gain.exponentialRampToValueAtTime(Math.max(0.0005, decayTarget), noteOffTime);
    } else {
      env.gain.setValueAtTime(Math.max(0.0005, amp), noteOffTime);
    }
    env.gain.exponentialRampToValueAtTime(0.0001, noteOffTime + release);
    endTime = noteOffTime + release + 0.05;
    for (const src of stoppableSources) {
      src.stop(endTime);
    }
  } else {
    const sustainTarget = usingRealSample
      ? amp * 0.92
      : isSynthPluck
      ? amp * 0.14
      : isPad || isVoice || isStrings || isWind || isReese || isOrgan || isAccordion || isDrivenGuitar || (isSynth && !isSynthPluck)
      ? amp * 0.88
      : isOrganBass
      ? amp * 0.32
      : is808 || isDriveBass
      ? amp * 0.64
      : isBufferPiano || isBufferPluck
      ? amp * 0.9
      : amp * 0.42;
    const decayTime = usingRealSample ? 1.2 : isSynthPluck ? 0.55 : isOrganBass ? 0.26 : isPiano ? 0.6 + pianoDecayScale * 0.9 : 0.7;
    env.gain.exponentialRampToValueAtTime(Math.max(0.0005, sustainTarget), peakTime + decayTime);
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
      const rel = immediate ? 0.03 : release;
      try {
        env.gain.cancelScheduledValues(now);
        const safeVal = Math.max(0.0001, env.gain.value || amp * 0.25);
        env.gain.setValueAtTime(safeVal, now);
        env.gain.exponentialRampToValueAtTime(0.0001, now + rel);
      } catch {
        // Ignore AudioParam edge cases
      }
      const stopAt = now + rel + 0.03;
      for (const src of stoppableSources) {
        try {
          src.stop(stopAt);
        } catch {
          // Already stopped
        }
      }
    },
  };
}
