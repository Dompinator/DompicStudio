import {
  ArpModeId,
  ArpRateId,
  DEFAULT_ARP_CONTROLS,
  PianoParams,
  isInstrumentGlideSupported,
} from '../types/daw';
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
function resolveArpStepSec(beatSec: number, defaultStepSec: number, rate: ArpRateId): number {
  switch (rate) {
    case '1/4':
      return beatSec;
    case '1/8':
      return beatSec / 2;
    case '1/8T':
      return beatSec / 3;
    case '1/16':
      return beatSec / 4;
    case '1/16T':
      return beatSec / 6;
    default:
      return defaultStepSec;
  }
}

function deterministicShuffleSemis(values: number[], seedInput: number): number[] {
  const out = [...values];
  let seed = (seedInput * 1664525 + 1013904223) >>> 0;
  for (let i = out.length - 1; i > 0; i--) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    const j = seed % (i + 1);
    const tmp = out[i];
    out[i] = out[j];
    out[j] = tmp;
  }
  return out;
}

function buildArpPatternSemis(
  preset: PianoParams['preset'],
  defaultSemis: number[],
  chordPitches?: number[],
  mode: ArpModeId = 'default'
): number[] {
  const hasChord = Boolean(chordPitches && chordPitches.length >= 2);
  const sortedChord = hasChord
    ? Array.from(new Set(chordPitches!)).sort((a, b) => a - b)
    : [];
  const useChord = sortedChord.length >= 2;

  if (mode !== 'default') {
    const base = useChord
      ? sortedChord.map((p) => p - sortedChord[0])
      : Array.from(new Set(defaultSemis)).sort((a, b) => a - b);
    if (base.length <= 1) return base;
    if (mode === 'up') return base;
    if (mode === 'down') return [...base].reverse();
    if (mode === 'up-down') {
      return base.length === 2 ? base : [...base, ...[...base].reverse().slice(1, -1)];
    }
    if (mode === 'random') {
      const seedBase = (useChord ? sortedChord.reduce((a, b) => a + b * 7, 17) : defaultSemis.reduce((a, b) => a + b * 11, 29)) + preset.length * 13;
      const expanded = base.length < 4 ? [...base, ...base.map((s) => s + 12)] : base;
      return deterministicShuffleSemis(expanded, seedBase);
    }
  }

  if (!useChord) return defaultSemis;
  const root = sortedChord[0];
  const up = sortedChord.map((p) => p - root);
  const upOct = up.map((s) => s + 12);
  const top = up[up.length - 1];

  if (preset === 'arp-galactic' || preset === 'arp-crystal') {
    const downOct = [...upOct].reverse().slice(1);
    const down = [...up].reverse().slice(0, -1);
    return [...up, ...upOct, Math.min(24, up[0] + 24), ...downOct, ...down];
  }
  if (preset === 'arp-cyber') {
    const leaps: number[] = [];
    for (let i = 0; i < up.length; i++) {
      leaps.push(up[i]);
      leaps.push(up[i] + (i % 2 === 0 ? 12 : 0));
    }
    return [...leaps, top + 12, up[0], up[Math.min(1, up.length - 1)] + 12];
  }
  if (preset === 'arp-kalimba') {
    return [...up, up[0] + 12, ...[...up].reverse().slice(0, -1), up[Math.min(1, up.length - 1)] + 12];
  }
  if (preset === 'arp-acid' || preset === 'arp-dark') {
    return [up[0], up[0], up[0] + 12, ...up.slice(1), top + 12, up[up.length - 1]];
  }
  if (preset === 'arp-pluck') {
    return [...up, up[0] + 12, ...[...up].reverse().slice(1, -1)];
  }
  // arp-synthwave, arp-trance, arp-choir: soaring up-and-down chord wave
  if (up.length === 2) {
    return [up[0], up[1], up[0] + 12, up[1] + 12, up[0] + 12, up[1]];
  }
  return [...up, ...upOct, ...[...upOct].reverse().slice(1), ...[...up].reverse().slice(1, -1)];
}

export interface ArpSchedulableNote {
  pitch: number;
  velocity: number;
  startTime: number;
  durationSec: number;
}

export interface GroupedArpEvent extends ArpSchedulableNote {
  chordPitches?: number[];
}

/**
 * Groups notes starting within `toleranceSec` of each other into a single arp event
 * so chords play on ONE unified arp layer using the user's exact notes, while single
 * notes keep `chordPitches: undefined` and preserve the built-in solo arp pattern.
 */
export function groupSimultaneousArpNotes(
  notes: ArpSchedulableNote[],
  toleranceSec = 0.03
): GroupedArpEvent[] {
  if (notes.length <= 1) return notes.map((n) => ({ ...n }));
  const sorted = [...notes].sort((a, b) => a.startTime - b.startTime || a.pitch - b.pitch);
  const out: GroupedArpEvent[] = [];
  let bucket: ArpSchedulableNote[] = [sorted[0]];

  const flush = () => {
    if (bucket.length === 1) {
      out.push({ ...bucket[0] });
    } else {
      const pitches = Array.from(new Set(bucket.map((n) => n.pitch))).sort((a, b) => a - b);
      const startTime = bucket[0].startTime;
      const durationSec = Math.max(...bucket.map((n) => n.durationSec));
      const velocity = Math.round(bucket.reduce((acc, n) => acc + n.velocity, 0) / bucket.length);
      out.push({
        pitch: pitches[0],
        velocity,
        startTime,
        durationSec,
        chordPitches: pitches.length >= 2 ? pitches : undefined,
      });
    }
    bucket = [];
  };

  for (let i = 1; i < sorted.length; i++) {
    const n = sorted[i];
    if (Math.abs(n.startTime - bucket[0].startTime) <= toleranceSec) {
      bucket.push(n);
    } else {
      flush();
      bucket.push(n);
    }
  }
  if (bucket.length > 0) flush();
  return out;
}

export function spawnInstrumentVoice(
  ctx: BaseAudioContext,
  dest: AudioNode,
  reverbDest: AudioNode | null,
  params: PianoParams,
  pitch: number,
  velocity: number,
  trackVolume: number,
  scheduledStart?: number,
  scheduledDuration?: number,
  bpm = 124,
  chordPitches?: number[],
  glideFromPitch?: number
): InstrumentVoiceHandle {
  const startTime = scheduledStart ?? ctx.currentTime;
  const freq = midiToFrequency(pitch);
  const velNorm = Math.max(0.08, Math.min(1, velocity / 127));
  const preset = params.preset;

  const keyNorm = Math.max(0, Math.min(1, (pitch - 24) / 72));
  const keyPan = (keyNorm - 0.5) * 0.34;
  const pianoDecayScale = Math.pow(0.28, keyNorm);

  const isPiano = preset === 'grand' || preset === 'studio' || preset === 'bright';
  const isEPiano =
    preset === 'rhodes' ||
    preset === 'electric' ||
    preset === 'key-dark' ||
    preset === 'key-clav';
  const isHarpsichord = preset === 'key-harpsichord';
  const isAccordion = preset === 'key-accordion';
  const isOrgan = preset.startsWith('organ-');
  const isGuitar = preset === 'str-pluck' || preset.startsWith('gtr-');
  const isDrivenGuitar = preset === 'gtr-overdrive' || preset === 'gtr-lead';
  const isEBass = preset.startsWith('ebass-');
  const isVoice = preset === 'pad-shimmer' || preset.startsWith('voice-');
  const isPad = preset.startsWith('pad-') && preset !== 'pad-shimmer';
  const isWind = preset.startsWith('wind-');
  const isBrass = preset.startsWith('brass-');
  const isLead = preset.startsWith('lead-');
  const isPercussion = preset.startsWith('perc-');
  const isHit = preset.startsWith('hit-');
  const isArp = preset.startsWith('arp-');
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
  const isSynth = preset.startsWith('synth-') || isSynthPluck || isLead || isArp;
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
    grand: 0.31,
    studio: 0.31,
    bright: 0.31,
    rhodes: 0.22,
    electric: 0.21,
    'key-accordion': 0.27,
    'key-harpsichord': 0.34,
    'key-dark': 0.27,
    'key-clav': 0.22,
    'organ-house': 0.16,
    'organ-rock': 0.17,
    'organ-classical': 0.20,
    'str-pluck': 0.33,
    'gtr-nylon': 0.33,
    'gtr-clean': 0.33,
    'gtr-jazz': 0.34,
    'gtr-muted': 0.37,
    'gtr-overdrive': 0.18,
    'gtr-lead': 0.16,
    'ebass-slap': 0.31,
    'ebass-pop': 0.31,
    'ebass-finger': 0.32,
    'ebass-pick': 0.32,
    'ebass-fretless': 0.32,
    'pad-warm': 0.36,
    'pad-shimmer': 0.36,
    'pad-glass': 0.29,
    'pad-dark': 0.31,
    'voice-oohs': 0.38,
    'voice-halo': 0.36,
    'voice-synth': 0.35,
    'voice-solo': 0.36,
    'wind-flute': 0.21,
    'wind-pan': 0.22,
    'wind-clarinet': 0.24,
    'wind-sax': 0.23,
    'wind-trumpet': 0.22,
    'brass-section': 0.21,
    'brass-french-horn': 0.25,
    'brass-trombone': 0.24,
    'brass-tuba': 0.23,
    'brass-muted-trumpet': 0.26,
    'brass-synth': 0.27,
    'brass-stab': 0.18,
    'str-ensemble': 0.32,
    'str-violin': 0.26,
    'str-harp': 0.33,
    'str-bell': 0.30,
    'pluck-koto': 0.33,
    'pluck-pizz': 0.34,
    'pluck-kalimba': 0.32,
    'pluck-future': 0.29,
    'pluck-fm': 0.22,
    'perc-timpani': 0.18,
    'perc-marimba': 0.19,
    'perc-vibraphone': 0.21,
    'perc-xylophone': 0.22,
    'perc-steel-drum': 0.19,
    'perc-handpan': 0.19,
    'perc-toms': 0.18,
    'synth-supersaw': 0.26,
    'synth-square': 0.23,
    'synth-sine': 0.15,
    'synth-saw': 0.34,
    'synth-triangle': 0.21,
    'synth-pwm': 0.25,
    'synth-juno': 0.24,
    'synth-keys': 0.29,
    'synth-sub': 0.17,
    'lead-supersaw': 0.25,
    'lead-hyper': 0.18,
    'lead-sync': 0.19,
    'lead-square': 0.19,
    'lead-mono': 0.18,
    'lead-fm': 0.20,
    'lead-vocal': 0.27,
    'lead-whistle': 0.18,
    'lead-trance': 0.24,
    'lead-acid': 0.19,
    'lead-gfunk': 0.19,
    'lead-pluck': 0.26,
    'arp-synthwave': 0.29,
    'arp-trance': 0.33,
    'arp-crystal': 0.39,
    'arp-dark': 0.28,
    'arp-pluck': 0.33,
    'arp-acid': 0.20,
    'arp-galactic': 0.40,
    'arp-cyber': 0.22,
    'arp-kalimba': 0.26,
    'arp-choir': 0.31,
    'hit-orchestra': 0.21,
    'hit-house': 0.29,
    'hit-future': 0.27,
    'hit-brass': 0.17,
    'hit-sub-boom': 0.16,
    'hit-rave': 0.19,
    'bass-upright': 0.31,
    'bass-reese': 0.21,
    'bass-organ': 0.16,
    'bass-808': 0.16,
    'bass-acid': 0.22,
    'bass-drive': 0.13,
    'bass-sub': 0.16,
  };

  const familyGain = usingRealSample
    ? 0.41 * sampledHit.gainScale * sampledHit.autoNormGain
    : SYNTH_PRESET_GAIN[preset] ??
      (isPad || isVoice
        ? 0.34
        : isOrgan || isAccordion
        ? 0.18
        : isDrivenGuitar
        ? 0.17
        : isGuitar
        ? 0.33
        : isStrings
        ? 0.29
        : isWind
        ? 0.22
        : isBass
        ? 0.20
        : isPiano
        ? 0.31
        : isEPiano
        ? 0.23
        : isPluck
        ? 0.33
        : isSynth
        ? 0.24
        : 0.25);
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
  } else if (isBrass) {
    attack =
      preset === 'brass-stab'
        ? 0.008
        : preset === 'brass-french-horn'
        ? Math.max(0.042, Math.min(0.28, 0.055 + userAttack * 0.65))
        : preset === 'brass-section'
        ? Math.max(0.028, Math.min(0.24, 0.036 + userAttack * 0.55))
        : Math.max(0.02, Math.min(0.2, 0.025 + userAttack * 0.45));
    release =
      scheduledDuration !== undefined
        ? Math.max(0.11, Math.min(0.48, userRelease * 1.25))
        : Math.max(0.14, Math.min(0.75, userRelease * 1.35));
  } else if (isLead) {
    attack =
      preset === 'lead-whistle'
        ? Math.max(0.028, Math.min(0.22, 0.032 + userAttack * 0.45))
        : preset === 'lead-vocal'
        ? Math.max(0.02, Math.min(0.2, 0.024 + userAttack * 0.4))
        : Math.max(0.003, Math.min(0.12, userAttack * 0.7));
    release =
      scheduledDuration !== undefined
        ? Math.max(0.08, Math.min(0.38, userRelease * 1.1))
        : Math.max(0.12, Math.min(0.65, userRelease * 1.25));
  } else if (isPercussion) {
    attack = 0.0015;
    release =
      preset === 'perc-timpani' || preset === 'perc-handpan' || preset === 'perc-vibraphone'
        ? Math.max(0.24, Math.min(1.4, userRelease * 1.9))
        : Math.max(0.12, Math.min(0.8, userRelease * 1.2));
  } else if (isHit) {
    attack = 0.002;
    release =
      preset === 'hit-sub-boom' || preset === 'hit-brass'
        ? Math.max(0.3, Math.min(1.8, userRelease * 2.1))
        : Math.max(0.14, Math.min(0.7, userRelease * 1.2));
  } else if (isArp) {
    attack = 0.002;
    release =
      scheduledDuration !== undefined
        ? Math.max(0.28, Math.min(0.68, userRelease * 1.45))
        : Math.max(0.32, Math.min(0.85, userRelease * 1.65));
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
    const chordSemis =
      preset === 'hit-house'
        ? [0, 3, 7, 10]
        : preset === 'hit-future'
        ? [0, 4, 7, 11]
        : preset === 'hit-rave'
        ? [0, 3, 7, 12]
        : null;

    if (chordSemis) {
      const chordTarget: AudioNode =
        preset === 'hit-rave'
          ? (() => {
              const shaper = trackNode(ctx.createWaveShaper());
              shaper.curve = getSoftClipCurve(ctx);
              const pre = trackNode(ctx.createGain());
              pre.gain.value = 1.18;
              pre.connect(shaper);
              shaper.connect(voiceSum);
              return pre;
            })()
          : voiceSum;
      const voiceGain = preset === 'hit-future' ? 0.44 : 0.46;
      chordSemis.forEach((semi, idx) => {
        const src = ctx.createBufferSource();
        src.buffer = sampledHit.buffer;
        const baseDetune = (pitch + semi - sampledHit.rootMidi) * 100;
        src.detune.setValueAtTime(baseDetune, startTime);
        glideEntries.push({ param: src.detune, baseDetune });
        const g = trackNode(ctx.createGain());
        g.gain.setValueAtTime(voiceGain, startTime);
        const decayLen = preset === 'hit-future' ? 0.62 : 0.38;
        g.gain.exponentialRampToValueAtTime(0.0005, startTime + decayLen);
        const p = trackNode(safePan(ctx, (idx - (chordSemis.length - 1) / 2) * 0.42));
        src.connect(g);
        g.connect(p);
        p.connect(chordTarget);
        src.start(startTime);
        stoppableSources.push(src);
        allNodes.push(src);
      });
    } else {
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
    }

    if (preset === 'hit-brass') {
      const sub = addOsc('sine', Math.max(30, freq * 0.5), 0.34, { decaySec: 0.72 });
      sub.frequency.exponentialRampToValueAtTime(Math.max(28, freq * 0.25), startTime + 0.14);
    }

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

    case 'key-clav': {
      // Classic 70s Hohner Funk Clavinet: narrow biting pulse/saw mix + tight percussive filter snap
      addOsc('sawtooth', freq, 0.45, { detune: -2, decaySec: 0.55 });
      addOsc('square', freq, 0.28, { detune: 3, decaySec: 0.42 });
      addNoiseBurst('bandpass', 2200, 1.9, 0.14 * velNorm, 0.001, 0.015);

      bodyEq = trackNode(ctx.createBiquadFilter());
      bodyEq.type = 'peaking';
      bodyEq.frequency.value = 1650;
      bodyEq.Q.value = 1.7;
      bodyEq.gain.value = 3.2;

      const clavPeak = Math.min(9200, 2400 + params.brightness * 5400 + velNorm * 1400);
      voiceFilter.frequency.setValueAtTime(clavPeak, startTime);
      voiceFilter.frequency.exponentialRampToValueAtTime(
        Math.max(420, 480 + params.brightness * 1200),
        startTime + 0.18
      );
      voiceFilter.Q.value = 2.0;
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
      f1.Q.value = 3.0;
      f1.frequency.setValueAtTime(f1Start, startTime);
      f1.frequency.linearRampToValueAtTime(f1End, startTime + attack + 0.65);

      const f2 = trackNode(ctx.createBiquadFilter());
      f2.type = 'bandpass';
      f2.Q.value = 3.4;
      f2.frequency.setValueAtTime(f2Start, startTime);
      f2.frequency.linearRampToValueAtTime(f2End, startTime + attack + 0.65);

      const f1Gain = trackNode(ctx.createGain());
      f1Gain.gain.value = 1.45;
      const f2Gain = trackNode(ctx.createGain());
      f2Gain.gain.value = 0.88;
      const warmDry = trackNode(ctx.createGain());
      warmDry.gain.value = 0.36;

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

    case 'synth-pwm': {
      // Animated sweeping Pulse-Width Modulation chorus wave
      const sA = addOsc('sawtooth', freq, 0.32, { detune: -6, pan: -0.35 });
      const sB = addOsc('sawtooth', freq, 0.32, { detune: 6, pan: 0.35 });
      const sC = addOsc('square', freq, 0.22, { detune: 0, pan: 0 });
      addVibrato([sA, sB], 2.1, 14, 0.02);
      void sC;
      voiceFilter.frequency.setValueAtTime(Math.min(10500, 780 + params.brightness * 6800), startTime);
      voiceFilter.Q.value = 1.05;
      break;
    }

    case 'synth-juno': {
      // Lush 80s Roland Juno-style chorus poly-synth with sub-oscillator
      addOsc('sawtooth', freq, 0.3, { detune: -11, pan: -0.62 });
      addOsc('sawtooth', freq, 0.3, { detune: 11, pan: 0.62 });
      addOsc('square', freq * 0.5, 0.24, { detune: -1, pan: 0 });
      addOsc('triangle', freq, 0.18, { detune: 3, pan: 0.18 });
      const jCut = 520 + params.brightness * 4200;
      voiceFilter.frequency.setValueAtTime(Math.min(11000, jCut * 1.9 + velNorm * 900), startTime);
      voiceFilter.frequency.exponentialRampToValueAtTime(Math.max(280, jCut * 0.72), startTime + 0.38);
      voiceFilter.Q.value = 1.45;
      break;
    }

    case 'synth-keys': {
      // Punchy warm resonant analog chord keys (ideal for pop, house, lo-fi)
      addOsc('sawtooth', freq, 0.26, { detune: -8, pan: -0.38, decaySec: 1.5 });
      addOsc('sawtooth', freq, 0.26, { detune: 8, pan: 0.38, decaySec: 1.5 });
      addOsc('triangle', freq, 0.34, { detune: 0, pan: 0, decaySec: 1.8 });
      const kBase = Math.max(280, 360 + params.brightness * 2200);
      const kPeak = Math.min(9800, 1900 + params.brightness * 5600 + velNorm * 1400);
      voiceFilter.frequency.setValueAtTime(kPeak, startTime);
      voiceFilter.frequency.exponentialRampToValueAtTime(kBase, startTime + 0.28);
      voiceFilter.Q.value = 1.65;
      break;
    }

    case 'synth-sub': {
      // Thick foundational sub sine + warm triangle root + fifth shimmer
      addOsc('sine', Math.max(28, freq * 0.5), 0.68, { pan: 0 });
      addOsc('triangle', freq, 0.28, { detune: -2, pan: -0.15 });
      addOsc('sine', freq * 1.4983, 0.22, { detune: 2, pan: 0.15 });
      voiceFilter.frequency.setValueAtTime(Math.min(4800, 420 + params.brightness * 3200), startTime);
      voiceFilter.Q.value = 0.7;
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

    case 'bass-sub': {
      // Rock-solid pure mono sub bass with subtle analog warmth
      const subHz = Math.max(28, freq * 0.5);
      addOsc('sine', subHz, 0.82, { pan: 0 });
      addOsc('triangle', subHz, 0.16, { pan: 0 });
      voiceFilter.frequency.setValueAtTime(Math.min(1200, 180 + params.brightness * 680), startTime);
      voiceFilter.Q.value = 0.65;
      break;
    }

    // ─── BRASS SECTION ────────────────────────────────────────────────────────
    case 'brass-section': {
      // Full orchestral trumpet + horn + trombone unison/octave blast
      const shaper = trackNode(ctx.createWaveShaper());
      shaper.curve = getReedCurve(ctx);
      const drive = trackNode(ctx.createGain());
      drive.gain.setValueAtTime(0.44 + velNorm * 0.62, startTime);

      const h1 = addOsc('custom', freq, 0.38, { wave: waves.brassHorn, detune: -9, pan: -0.58, target: drive });
      const h2 = addOsc('custom', freq, 0.42, { wave: waves.brassHorn, detune: 0, pan: 0, target: drive });
      const h3 = addOsc('custom', freq, 0.38, { wave: waves.brassHorn, detune: 9, pan: 0.58, target: drive });
      const sub = addOsc('custom', freq * 0.5, 0.28, { wave: waves.brassHorn, detune: -3, pan: -0.22, target: drive });
      drive.connect(shaper);
      shaper.connect(voiceSum);

      applyPitchScoop([{ osc: h1, base: -9 }, { osc: h2 }, { osc: h3, base: 9 }, { osc: sub, base: -3 }], -18, 0.042);
      addNoiseBurst('bandpass', 1100 + velNorm * 1000, 1.5, 0.14 * velNorm, 0.005, 0.042);
      addVibrato([h1, h2, h3], 5.1, 7.5, 0.42);

      bodyConvolverKind = 'brass-hall';
      bodyConvolverMix = 0.48;
      bodyEq = trackNode(ctx.createBiquadFilter());
      bodyEq.type = 'peaking';
      bodyEq.frequency.value = 1050;
      bodyEq.Q.value = 1.2;
      bodyEq.gain.value = 3.2;

      const startHz = Math.max(280, 320 + params.brightness * 560);
      const flareHz = Math.min(8600, 1300 + params.brightness * 4500 + velNorm * 2400);
      voiceFilter.frequency.setValueAtTime(startHz, startTime);
      voiceFilter.frequency.exponentialRampToValueAtTime(flareHz, startTime + Math.max(0.055, attack + 0.05));
      voiceFilter.Q.value = 1.5;
      break;
    }

    case 'brass-french-horn': {
      // Warm mellow rounded orchestral horn
      const h1 = addOsc('custom', freq, 0.56, { wave: waves.brassHorn, detune: -3, pan: -0.18 });
      const h2 = addOsc('triangle', freq, 0.34, { detune: 3, pan: 0.18 });
      addOsc('sine', freq * 0.5, 0.24, { pan: 0 });
      applyPitchScoop([{ osc: h1, base: -3 }, { osc: h2, base: 3 }], -14, 0.055);
      addNoiseBurst('lowpass', 720, 1.0, 0.07 * velNorm, 0.012, 0.05);
      addVibrato([h1, h2], 4.6, 5.5, 0.5);

      bodyConvolverKind = 'brass-hall';
      bodyConvolverMix = 0.56;
      const startHz = Math.max(240, 260 + params.brightness * 360);
      const flareHz = Math.min(4200, 720 + params.brightness * 2200 + velNorm * 1000);
      voiceFilter.frequency.setValueAtTime(startHz, startTime);
      voiceFilter.frequency.exponentialRampToValueAtTime(flareHz, startTime + Math.max(0.08, attack + 0.07));
      voiceFilter.Q.value = 0.9;
      break;
    }

    case 'brass-trombone': {
      // Deep brassy slide horn with warm grit
      const shaper = trackNode(ctx.createWaveShaper());
      shaper.curve = getReedCurve(ctx);
      const drive = trackNode(ctx.createGain());
      drive.gain.setValueAtTime(0.46 + velNorm * 0.72, startTime);

      const t1 = addOsc('custom', freq * 0.5, 0.62, { wave: waves.brassHorn, target: drive });
      const t2 = addOsc('sawtooth', freq * 0.5, 0.22, { detune: 2.5, target: drive });
      drive.connect(shaper);
      shaper.connect(voiceSum);

      applyPitchScoop([{ osc: t1 }, { osc: t2, base: 2.5 }], -42, 0.052);
      addNoiseBurst('bandpass', 680 + velNorm * 520, 1.7, 0.12 * velNorm, 0.006, 0.04);
      addVibrato([t1, t2], 4.9, 6.5, 0.45);

      bodyConvolverKind = 'brass-hall';
      bodyConvolverMix = 0.46;
      const startHz = Math.max(220, 260 + params.brightness * 420);
      const flareHz = Math.min(5400, 920 + params.brightness * 3100 + velNorm * 1500);
      voiceFilter.frequency.setValueAtTime(startHz, startTime);
      voiceFilter.frequency.exponentialRampToValueAtTime(flareHz, startTime + Math.max(0.05, attack + 0.04));
      voiceFilter.Q.value = 1.6;
      break;
    }

    case 'brass-tuba': {
      // Deep booming low-brass foundation
      const baseHz = Math.max(32, freq * 0.25);
      addOsc('sine', baseHz, 0.52);
      const t1 = addOsc('custom', freq * 0.5, 0.5, { wave: waves.brassHorn, detune: -2 });
      const t2 = addOsc('triangle', freq * 0.5, 0.28, { detune: 2 });
      applyPitchScoop([{ osc: t1, base: -2 }, { osc: t2, base: 2 }], -16, 0.055);
      addNoiseBurst('lowpass', 420, 0.9, 0.09 * velNorm, 0.008, 0.05);

      bodyConvolverKind = 'brass-hall';
      bodyConvolverMix = 0.44;
      voiceFilter.frequency.setValueAtTime(190 + params.brightness * 320, startTime);
      voiceFilter.frequency.exponentialRampToValueAtTime(Math.min(2200, 480 + params.brightness * 1200 + velNorm * 500), startTime + 0.075);
      voiceFilter.Q.value = 1.1;
      break;
    }

    case 'brass-muted-trumpet': {
      // Nasal Harmon-muted jazz brass
      const shaper = trackNode(ctx.createWaveShaper());
      shaper.curve = getReedCurve(ctx);
      const drive = trackNode(ctx.createGain());
      drive.gain.value = 0.6 + velNorm * 0.6;
      const m1 = addOsc('custom', freq, 0.62, { wave: waves.brassHorn, target: drive });
      const m2 = addOsc('sawtooth', freq, 0.22, { detune: 3, target: drive });
      drive.connect(shaper);
      shaper.connect(voiceSum);

      applyPitchScoop([{ osc: m1 }, { osc: m2, base: 3 }], -22, 0.03);
      addNoiseBurst('bandpass', 2400, 3.2, 0.1 * velNorm, 0.003, 0.025);
      addVibrato([m1, m2], 5.6, 11, 0.3);

      bodyEq = trackNode(ctx.createBiquadFilter());
      bodyEq.type = 'highpass';
      bodyEq.frequency.value = 320;
      bodyEq.Q.value = 0.7;
      bodyEq2 = trackNode(ctx.createBiquadFilter());
      bodyEq2.type = 'peaking';
      bodyEq2.frequency.value = 2150;
      bodyEq2.Q.value = 1.9;
      bodyEq2.gain.value = 4.5;

      voiceFilter.frequency.setValueAtTime(Math.min(6800, 1800 + params.brightness * 3800 + velNorm * 1400), startTime);
      voiceFilter.Q.value = 1.4;
      break;
    }

    case 'brass-synth': {
      // Classic 80s analog poly-brass swell
      addOsc('sawtooth', freq, 0.28, { detune: -14, pan: -0.62 });
      addOsc('sawtooth', freq, 0.3, { detune: 0, pan: 0 });
      addOsc('sawtooth', freq, 0.28, { detune: 14, pan: 0.62 });
      addOsc('square', freq * 0.5, 0.2, { detune: -5, pan: -0.15 });
      const startCut = 340 + params.brightness * 550;
      const peakCut = Math.min(9200, 1800 + params.brightness * 4800 + velNorm * 2100);
      voiceFilter.frequency.setValueAtTime(startCut, startTime);
      voiceFilter.frequency.exponentialRampToValueAtTime(peakCut, startTime + 0.085);
      voiceFilter.frequency.exponentialRampToValueAtTime(Math.max(480, peakCut * 0.58), startTime + 0.45);
      voiceFilter.Q.value = 2.0;
      break;
    }

    case 'brass-stab': {
      // Aggressive Trap/Festival brass stab
      const shaper = trackNode(ctx.createWaveShaper());
      shaper.curve = getSoftClipCurve(ctx);
      const drive = trackNode(ctx.createGain());
      drive.gain.value = 1.25 + velNorm * 0.45;
      addOsc('custom', freq, 0.44, { wave: waves.brassHorn, detune: -10, pan: -0.5, target: drive });
      addOsc('custom', freq, 0.48, { wave: waves.brassHorn, detune: 0, pan: 0, target: drive });
      addOsc('custom', freq, 0.44, { wave: waves.brassHorn, detune: 10, pan: 0.5, target: drive });
      addOsc('sawtooth', freq * 0.5, 0.36, { pan: 0, target: drive });
      drive.connect(shaper);
      shaper.connect(voiceSum);

      addNoiseBurst('bandpass', 1800, 1.4, 0.16 * velNorm, 0.002, 0.038);
      bodyConvolverKind = 'brass-hall';
      bodyConvolverMix = 0.36;
      const peakHz = Math.min(10500, 2800 + params.brightness * 5500 + velNorm * 2000);
      voiceFilter.frequency.setValueAtTime(peakHz, startTime);
      voiceFilter.frequency.exponentialRampToValueAtTime(Math.max(420, 480 + params.brightness * 1200), startTime + 0.24);
      voiceFilter.Q.value = 1.7;
      break;
    }

    // ─── LEADS SECTION (10 expressive flagship leads) ─────────────────────────
    case 'lead-supersaw': {
      // Massive wide 7-voice EDM festival supersaw lead
      const detunes = [-26, -15, -6, 0, 6, 15, 26];
      const pans = [-0.9, -0.58, -0.25, 0, 0.25, 0.58, 0.9];
      detunes.forEach((d, idx) => {
        addOsc('sawtooth', freq, idx === 3 ? 0.24 : 0.18, { detune: d, pan: pans[idx] });
      });
      addOsc('sawtooth', freq * 2, 0.12, { detune: 4, pan: 0 });
      addOsc('sine', freq * 0.5, 0.18, { pan: 0 });

      const cut = 1400 + params.brightness * 8400;
      voiceFilter.frequency.setValueAtTime(Math.min(14000, cut * 1.35 + velNorm * 1400), startTime);
      voiceFilter.frequency.exponentialRampToValueAtTime(Math.max(700, cut * 0.85), startTime + 0.26);
      voiceFilter.Q.value = 1.15;
      break;
    }

    case 'lead-hyper': {
      // Razor-bright clipped hyperpop pitch-snap lead
      const shaper = trackNode(ctx.createWaveShaper());
      shaper.curve = getSoftClipCurve(ctx);
      const pre = trackNode(ctx.createGain());
      pre.gain.value = 1.45;
      const o1 = addOsc('sawtooth', freq, 0.36, { detune: -11, pan: -0.45, target: pre });
      const o2 = addOsc('sawtooth', freq, 0.36, { detune: 11, pan: 0.45, target: pre });
      const o3 = addOsc('sawtooth', freq * 1.4983, 0.18, { detune: 2, pan: 0, target: pre });
      applyPitchScoop([{ osc: o1, base: -11 }, { osc: o2, base: 11 }, { osc: o3, base: 2 }], 140, 0.022);
      pre.connect(shaper);
      shaper.connect(voiceSum);

      voiceFilter.frequency.setValueAtTime(Math.min(14500, 2600 + params.brightness * 9000), startTime);
      voiceFilter.Q.value = 1.8;
      break;
    }

    case 'lead-sync': {
      // Screaming hard-sync harmonic sweep illusion using audio-rate FM + resonant sweep
      const shaper = trackNode(ctx.createWaveShaper());
      shaper.curve = getSoftClipCurve(ctx);
      const carrier = ctx.createOscillator();
      carrier.type = 'sawtooth';
      carrier.frequency.setValueAtTime(freq, startTime);
      const mod = ctx.createOscillator();
      mod.type = 'sawtooth';
      mod.frequency.setValueAtTime(freq * 3.01, startTime);
      mod.frequency.exponentialRampToValueAtTime(Math.max(40, freq * 1.01), startTime + 0.34);

      const modGain = trackNode(ctx.createGain());
      modGain.gain.setValueAtTime(freq * 4.5, startTime);
      modGain.gain.exponentialRampToValueAtTime(Math.max(10, freq * 0.6), startTime + 0.36);

      const cg = trackNode(ctx.createGain());
      cg.gain.value = 0.52;
      mod.connect(modGain);
      modGain.connect(carrier.frequency);
      carrier.connect(cg);
      cg.connect(shaper);
      shaper.connect(voiceSum);

      addOsc('square', freq, 0.24, { detune: -3, target: shaper });
      glideEntries.push({ param: carrier.detune, baseDetune: 0 });
      glideEntries.push({ param: mod.detune, baseDetune: 0 });
      carrier.start(startTime);
      mod.start(startTime);
      stoppableSources.push(carrier, mod);
      allNodes.push(carrier, mod);

      voiceFilter.frequency.setValueAtTime(Math.min(13000, 2400 + params.brightness * 8000), startTime);
      voiceFilter.Q.value = 2.6;
      break;
    }

    case 'lead-square': {
      // Crisp hollow retro 8-bit chiptune square lead
      const s1 = addOsc('square', freq, 0.32, { detune: -3, pan: -0.18 });
      const s2 = addOsc('square', freq, 0.32, { detune: 3, pan: 0.18 });
      addOsc('square', freq * 2, 0.11, { detune: 0, pan: 0, decaySec: 0.18 });
      addVibrato([s1, s2], 6.4, 14, 0.24);
      voiceFilter.frequency.setValueAtTime(Math.min(12500, 2200 + params.brightness * 8500), startTime);
      voiceFilter.Q.value = 0.85;
      break;
    }

    case 'lead-mono': {
      // Fat classic analog mono saw with warm saturation & silky vibrato
      const shaper = trackNode(ctx.createWaveShaper());
      shaper.curve = getSoftClipCurve(ctx);
      const pre = trackNode(ctx.createGain());
      pre.gain.value = 1.25;
      const o1 = addOsc('sawtooth', freq, 0.42, { detune: -5, target: pre });
      const o2 = addOsc('sawtooth', freq, 0.42, { detune: 5, target: pre });
      const sub = addOsc('triangle', freq * 0.5, 0.32, { target: pre });
      pre.connect(shaper);
      shaper.connect(voiceSum);

      addVibrato([o1, o2, sub], 5.2, 11, 0.26);
      const cut = 1100 + params.brightness * 5600;
      voiceFilter.frequency.setValueAtTime(Math.min(11500, cut * 2.1), startTime);
      voiceFilter.frequency.exponentialRampToValueAtTime(Math.max(420, cut), startTime + 0.18);
      voiceFilter.Q.value = 2.1;
      break;
    }

    case 'lead-fm': {
      // Metallic glassy FM cyber lead
      const carrier = ctx.createOscillator();
      carrier.type = 'sine';
      carrier.frequency.setValueAtTime(freq, startTime);
      const mod = ctx.createOscillator();
      mod.type = 'sine';
      mod.frequency.setValueAtTime(freq * 2.0, startTime);

      const modGain = trackNode(ctx.createGain());
      const modPeak = freq * (2.6 + params.brightness * 3.4);
      modGain.gain.setValueAtTime(modPeak, startTime);
      modGain.gain.exponentialRampToValueAtTime(Math.max(20, freq * 0.85), startTime + 0.32);

      const cg = trackNode(ctx.createGain());
      cg.gain.value = 0.62;
      mod.connect(modGain);
      modGain.connect(carrier.frequency);
      carrier.connect(cg);
      cg.connect(voiceSum);

      addOsc('sawtooth', freq, 0.16, { detune: 6, pan: 0.35 });
      addOsc('sawtooth', freq, 0.16, { detune: -6, pan: -0.35 });
      glideEntries.push({ param: carrier.detune, baseDetune: 0 });
      glideEntries.push({ param: mod.detune, baseDetune: 0 });
      carrier.start(startTime);
      mod.start(startTime);
      stoppableSources.push(carrier, mod);
      allNodes.push(carrier, mod);

      voiceFilter.frequency.setValueAtTime(Math.min(13500, 1800 + params.brightness * 8800), startTime);
      voiceFilter.Q.value = 1.3;
      break;
    }

    case 'lead-vocal': {
      // Singing vocal formant solo lead
      const srcBus = trackNode(ctx.createGain());
      const o1 = addOsc('sawtooth', freq, 0.45, { detune: -5, pan: -0.15, target: srcBus });
      const o2 = addOsc('sawtooth', freq, 0.45, { detune: 5, pan: 0.15, target: srcBus });
      addVibrato([o1, o2], 5.6, 13, 0.22);

      const formants: Array<[number, number, number]> = [
        [720, 3.6, 0.95],
        [1240, 4.2, 0.76],
        [2620, 4.8, 0.42],
      ];
      formants.forEach(([hz, q, gAmt]) => {
        const bp = trackNode(ctx.createBiquadFilter());
        bp.type = 'bandpass';
        bp.frequency.setValueAtTime(hz * (0.9 + params.brightness * 0.28), startTime);
        bp.frequency.linearRampToValueAtTime(hz * (1.02 + params.brightness * 0.25), startTime + 0.18);
        bp.Q.value = q;
        const g = trackNode(ctx.createGain());
        g.gain.value = gAmt;
        srcBus.connect(bp);
        bp.connect(g);
        g.connect(voiceSum);
      });
      const dryVocal = trackNode(ctx.createGain());
      dryVocal.gain.value = 0.28;
      const dryVocalLp = trackNode(ctx.createBiquadFilter());
      dryVocalLp.type = 'lowpass';
      dryVocalLp.frequency.value = 1100;
      srcBus.connect(dryVocalLp);
      dryVocalLp.connect(dryVocal);
      dryVocal.connect(voiceSum);

      voiceFilter.frequency.setValueAtTime(Math.min(10000, 2200 + params.brightness * 5600), startTime);
      voiceFilter.Q.value = 0.8;
      break;
    }

    case 'lead-whistle': {
      // Pure breathy whistle lead with expressive delayed vibrato
      const w1 = addOsc('sine', freq, 0.68);
      const w2 = addOsc('triangle', freq, 0.18, { detune: 2 });
      applyPitchScoop([{ osc: w1 }, { osc: w2, base: 2 }], -32, 0.045);
      addSustainedAir('bandpass', Math.min(8200, freq * 2.1 + 1000), 3.4, 0.095, 0.05);
      addVibrato([w1, w2], 5.8, 16, 0.22);

      voiceFilter.frequency.setValueAtTime(Math.min(12000, 2600 + params.brightness * 7000), startTime);
      voiceFilter.Q.value = 0.6;
      break;
    }

    case 'lead-trance': {
      // Euphoric anthem trance lead with stacked fifth & octave shimmer
      addOsc('sawtooth', freq, 0.22, { detune: -20, pan: -0.78 });
      addOsc('sawtooth', freq, 0.24, { detune: -7, pan: -0.3 });
      addOsc('sawtooth', freq, 0.26, { detune: 0, pan: 0 });
      addOsc('sawtooth', freq, 0.24, { detune: 7, pan: 0.3 });
      addOsc('sawtooth', freq, 0.22, { detune: 20, pan: 0.78 });
      addOsc('sawtooth', freq * 2, 0.18, { detune: -9, pan: -0.4 });
      addOsc('sawtooth', freq * 2, 0.18, { detune: 9, pan: 0.4 });
      addOsc('sawtooth', freq * 1.4983, 0.11, { detune: 0, pan: 0 });

      bodyEq = trackNode(ctx.createBiquadFilter());
      bodyEq.type = 'highshelf';
      bodyEq.frequency.value = 3400;
      bodyEq.gain.value = 3.5;

      const cut = 1800 + params.brightness * 9000;
      voiceFilter.frequency.setValueAtTime(Math.min(15000, cut * 1.3), startTime);
      voiceFilter.frequency.exponentialRampToValueAtTime(Math.max(900, cut * 0.8), startTime + 0.32);
      voiceFilter.Q.value = 1.1;
      break;
    }

    case 'lead-acid': {
      // Resonant biting 303-style melodic screamer
      const shaper = trackNode(ctx.createWaveShaper());
      shaper.curve = getSoftClipCurve(ctx);
      addOsc('sawtooth', freq, 0.56);
      addOsc('square', freq, 0.24, { detune: -4 });
      customRouted = true;
      voiceSum.connect(shaper);
      shaper.connect(voiceFilter);

      const base = 360 + params.brightness * 1200;
      const peak = Math.min(9200, base * (3.2 + velNorm * 2.5));
      voiceFilter.frequency.setValueAtTime(base, startTime);
      voiceFilter.frequency.linearRampToValueAtTime(peak, startTime + 0.012);
      voiceFilter.frequency.exponentialRampToValueAtTime(Math.max(260, base * 1.15), startTime + 0.26);
      voiceFilter.Q.value = 7.8;
      break;
    }

    case 'lead-gfunk': {
      // Iconic 90s West Coast G-Funk whining sine-saw lead with glide scoop & silky vibrato
      const gSine = addOsc('sine', freq, 0.58);
      const gSaw = addOsc('sawtooth', freq, 0.24, { detune: -3, pan: -0.08 });
      const gTri = addOsc('triangle', freq, 0.18, { detune: 3, pan: 0.08 });
      applyPitchScoop(
        [
          { osc: gSine },
          { osc: gSaw, base: -3 },
          { osc: gTri, base: 3 },
        ],
        -75,
        0.068
      );
      addVibrato([gSine, gSaw, gTri], 5.6, 17, 0.16);
      const gfCut = Math.min(7200, 1500 + params.brightness * 4200 + velNorm * 900);
      voiceFilter.frequency.setValueAtTime(gfCut, startTime);
      voiceFilter.Q.value = 1.75;
      break;
    }

    case 'lead-pluck': {
      // Snappy bright festival / progressive house pluck lead
      addOsc('sawtooth', freq, 0.22, { detune: -16, pan: -0.68, decaySec: 0.45 });
      addOsc('sawtooth', freq, 0.24, { detune: -6, pan: -0.28, decaySec: 0.48 });
      addOsc('sawtooth', freq, 0.28, { detune: 0, pan: 0, decaySec: 0.52 });
      addOsc('sawtooth', freq, 0.24, { detune: 6, pan: 0.28, decaySec: 0.48 });
      addOsc('sawtooth', freq, 0.22, { detune: 16, pan: 0.68, decaySec: 0.45 });
      addOsc('triangle', freq, 0.22, { pan: 0, decaySec: 0.42 });
      addNoiseBurst('highpass', 3200, 0.8, 0.06 * velNorm, 0.001, 0.014);
      const plPeak = Math.min(14800, 3800 + params.brightness * 8800 + velNorm * 2000);
      voiceFilter.frequency.setValueAtTime(plPeak, startTime);
      voiceFilter.frequency.exponentialRampToValueAtTime(
        Math.max(320, 420 + params.brightness * 1400),
        startTime + 0.19
      );
      voiceFilter.Q.value = 2.0;
      break;
    }

    // ─── PERCUSSION (CHROMATIC / MELODIC) ────────────────────────────────────
    case 'perc-timpani': {
      // Orchestral pitched kettledrum boom & felt mallet hit
      const lowHz = Math.max(40, freq * 0.5);
      const t1 = addOsc('sine', lowHz * 1.24, 0.85, { decaySec: 1.45 });
      t1.frequency.exponentialRampToValueAtTime(lowHz, startTime + 0.085);
      const t2 = addOsc('triangle', lowHz * 1.5, 0.28, { decaySec: 0.72 });
      t2.frequency.exponentialRampToValueAtTime(lowHz * 1.49, startTime + 0.06);
      addOsc('sine', lowHz * 2.02, 0.16, { decaySec: 0.45 });
      addNoiseBurst('lowpass', 580 + velNorm * 450, 1.1, 0.28 * velNorm, 0.002, 0.06);

      bodyConvolverKind = 'brass-hall';
      bodyConvolverMix = 0.46;
      voiceFilter.frequency.setValueAtTime(Math.min(4800, 620 + params.brightness * 2600 + velNorm * 1000), startTime);
      voiceFilter.Q.value = 0.8;
      break;
    }

    case 'perc-marimba': {
      // Warm resonant rosewood bar (fundamental + 4th harmonic)
      addOsc('sine', freq, 0.78, { decaySec: 0.62 });
      addOsc('sine', freq * 4.0, 0.24, { decaySec: 0.14 });
      addOsc('triangle', freq * 9.8, 0.07, { decaySec: 0.04 });
      addNoiseBurst('bandpass', Math.min(4200, freq * 3.5 + 300), 2.5, 0.16 * velNorm, 0.001, 0.022);
      voiceFilter.frequency.setValueAtTime(Math.min(9000, 1400 + params.brightness * 5400), startTime);
      voiceFilter.Q.value = 0.7;
      break;
    }

    case 'perc-vibraphone': {
      // Shimmering metal bars with classic motor tremolo
      const vibBus = trackNode(ctx.createGain());
      const treGain = trackNode(ctx.createGain());
      treGain.gain.value = 0.84;
      const lfo = ctx.createOscillator();
      lfo.frequency.value = 5.6;
      const lfoDepth = trackNode(ctx.createGain());
      lfoDepth.gain.value = 0.18;
      lfo.connect(lfoDepth);
      lfoDepth.connect(treGain.gain);
      lfo.start(startTime);
      stoppableSources.push(lfo);
      allNodes.push(lfo);

      addOsc('sine', freq, 0.7, { decaySec: 1.85, target: vibBus });
      addOsc('sine', freq * 4.0, 0.16, { decaySec: 0.55, target: vibBus });
      addOsc('sine', freq * 2.0, 0.08, { decaySec: 0.9, target: vibBus });
      addNoiseBurst('bandpass', 2400, 2.0, 0.09 * velNorm, 0.001, 0.018, vibBus);

      vibBus.connect(treGain);
      treGain.connect(voiceSum);
      voiceFilter.frequency.setValueAtTime(Math.min(10000, 1800 + params.brightness * 6200), startTime);
      voiceFilter.Q.value = 0.6;
      break;
    }

    case 'perc-xylophone': {
      // Crisp bright woody mallet snap (fundamental + 3x harmonic)
      addOsc('sine', freq, 0.62, { decaySec: 0.24 });
      addOsc('triangle', freq * 3.0, 0.34, { decaySec: 0.11 });
      addOsc('sine', freq * 6.0, 0.12, { decaySec: 0.05 });
      addNoiseBurst('bandpass', Math.min(8200, freq * 4.2 + 800), 2.8, 0.22 * velNorm, 0.001, 0.016);
      voiceFilter.frequency.setValueAtTime(Math.min(12500, 2600 + params.brightness * 7500), startTime);
      voiceFilter.Q.value = 0.9;
      break;
    }

    case 'perc-steel-drum': {
      // Bright tropical pitched pan (1x + 2x + slightly sharp 3x + attack ring)
      addOsc('sine', freq, 0.68, { decaySec: 0.85 });
      addOsc('sine', freq * 2.0, 0.38, { decaySec: 0.45, detune: 5 });
      addOsc('triangle', freq * 2.98, 0.18, { decaySec: 0.22, detune: -4 });
      addNoiseBurst('bandpass', Math.min(5500, freq * 3.2 + 500), 2.2, 0.14 * velNorm, 0.001, 0.02);
      voiceFilter.frequency.setValueAtTime(Math.min(11500, 2200 + params.brightness * 6800), startTime);
      voiceFilter.Q.value = 1.2;
      break;
    }

    case 'perc-handpan': {
      // Warm meditative harmonic steel dome (1x + octave + fifth harmonic)
      addOsc('sine', freq, 0.72, { decaySec: 2.1 });
      addOsc('sine', freq * 2.0, 0.32, { decaySec: 1.55, detune: 1.8 });
      addOsc('sine', freq * 2.996, 0.18, { decaySec: 1.15, detune: -1.5 });
      addNoiseBurst('lowpass', 1100, 1.0, 0.1 * velNorm, 0.002, 0.028);
      voiceFilter.frequency.setValueAtTime(Math.min(8200, 1400 + params.brightness * 4800), startTime);
      voiceFilter.Q.value = 0.7;
      break;
    }

    case 'perc-toms': {
      // Tuned punchy acoustic/synth tom hits
      const tomBase = Math.max(48, freq * 0.5);
      const t1 = addOsc('sine', tomBase * 1.9, 0.88, { decaySec: 0.38 });
      t1.frequency.exponentialRampToValueAtTime(tomBase, startTime + 0.07);
      const t2 = addOsc('triangle', tomBase * 2.5, 0.28, { decaySec: 0.18 });
      t2.frequency.exponentialRampToValueAtTime(tomBase * 1.48, startTime + 0.045);
      addNoiseBurst('bandpass', 720 + velNorm * 580, 1.3, 0.2 * velNorm, 0.001, 0.032);
      voiceFilter.frequency.setValueAtTime(Math.min(5800, 900 + params.brightness * 3600), startTime);
      voiceFilter.Q.value = 1.1;
      break;
    }

    // ─── HITS & STABS ────────────────────────────────────────────────────────
    case 'hit-orchestra': {
      // Dramatic full-symphony staccato blast (root + 5th + octave + brass/string/timpani stack)
      const ratios = [0.5, 1.0, 1.4983, 2.0];
      ratios.forEach((r, i) => {
        const g = i === 0 ? 0.32 : i === 1 ? 0.32 : 0.22;
        addOsc('custom', freq * r, g, { wave: waves.brassHorn, detune: -7, pan: -0.45, decaySec: 0.42 });
        addOsc('sawtooth', freq * r, g * 0.85, { detune: 8, pan: 0.45, decaySec: 0.38 });
      });
      const boom = addOsc('sine', Math.max(42, freq * 0.5 * 1.3), 0.55, { decaySec: 0.55 });
      boom.frequency.exponentialRampToValueAtTime(Math.max(38, freq * 0.5), startTime + 0.06);
      addNoiseBurst('highpass', 2200, 0.8, 0.16 * velNorm, 0.002, 0.09);

      bodyConvolverKind = 'brass-hall';
      bodyConvolverMix = 0.55;
      voiceFilter.frequency.setValueAtTime(Math.min(11000, 3200 + params.brightness * 5600), startTime);
      voiceFilter.frequency.exponentialRampToValueAtTime(Math.max(480, 620 + params.brightness * 1200), startTime + 0.36);
      voiceFilter.Q.value = 1.2;
      break;
    }

    case 'hit-house': {
      // Classic 90s minor-7th rave chord stab (0, +3, +7, +10 semitones)
      const chordSemis = [0, 3, 7, 10];
      chordSemis.forEach((semi, idx) => {
        const hz = freq * Math.pow(2, semi / 12);
        const pan = (idx - 1.5) * 0.36;
        addOsc('sawtooth', hz, 0.22, { detune: -6, pan, decaySec: 0.32 });
        addOsc('square', hz, 0.14, { detune: 6, pan: -pan, decaySec: 0.26 });
      });
      addNoiseBurst('bandpass', 1800, 1.4, 0.1 * velNorm, 0.001, 0.024);
      const peakHz = Math.min(11500, 2800 + params.brightness * 6800);
      voiceFilter.frequency.setValueAtTime(peakHz, startTime);
      voiceFilter.frequency.exponentialRampToValueAtTime(Math.max(360, 460 + params.brightness * 1100), startTime + 0.24);
      voiceFilter.Q.value = 2.0;
      break;
    }

    case 'hit-future': {
      // Huge bright wide detuned maj7/add9 Future Bass chord burst
      const chordSemis = [0, 4, 7, 11];
      chordSemis.forEach((semi, idx) => {
        const hz = freq * Math.pow(2, semi / 12);
        const basePan = (idx - 1.5) * 0.4;
        addOsc('sawtooth', hz, 0.16, { detune: -16, pan: Math.max(-1, basePan - 0.3), decaySec: 0.48 });
        addOsc('sawtooth', hz, 0.18, { detune: 0, pan: basePan, decaySec: 0.48 });
        addOsc('sawtooth', hz, 0.16, { detune: 16, pan: Math.min(1, basePan + 0.3), decaySec: 0.48 });
      });
      addOsc('sine', Math.max(35, freq * 0.5), 0.32, { decaySec: 0.5 });
      const peakHz = Math.min(13500, 3200 + params.brightness * 7500);
      voiceFilter.frequency.setValueAtTime(peakHz, startTime);
      voiceFilter.frequency.exponentialRampToValueAtTime(Math.max(520, 720 + params.brightness * 1800), startTime + 0.34);
      voiceFilter.Q.value = 1.4;
      break;
    }

    case 'hit-brass': {
      // Heavy sub-layered cinematic brass impact hit
      const shaper = trackNode(ctx.createWaveShaper());
      shaper.curve = getSoftClipCurve(ctx);
      const pre = trackNode(ctx.createGain());
      pre.gain.value = 1.35;
      addOsc('custom', freq * 0.5, 0.48, { wave: waves.brassHorn, detune: -9, pan: -0.5, decaySec: 0.72, target: pre });
      addOsc('custom', freq * 0.5, 0.48, { wave: waves.brassHorn, detune: 9, pan: 0.5, decaySec: 0.72, target: pre });
      addOsc('sawtooth', freq, 0.3, { detune: 0, decaySec: 0.58, target: pre });
      const sub = addOsc('sine', Math.max(30, freq * 0.5 * 1.6), 0.65, { decaySec: 0.95 });
      sub.frequency.exponentialRampToValueAtTime(Math.max(28, freq * 0.25), startTime + 0.16);
      pre.connect(shaper);
      shaper.connect(voiceSum);
      addNoiseBurst('bandpass', 1200, 1.2, 0.22 * velNorm, 0.002, 0.08);
      bodyConvolverKind = 'brass-hall';
      bodyConvolverMix = 0.52;
      voiceFilter.frequency.setValueAtTime(Math.min(9500, 2600 + params.brightness * 5400), startTime);
      voiceFilter.frequency.exponentialRampToValueAtTime(Math.max(280, 420 + params.brightness * 900), startTime + 0.58);
      voiceFilter.Q.value = 1.3;
      break;
    }

    case 'hit-sub-boom': {
      // Deep thunderous cinematic sub pitch-drop boom
      const lowHz = Math.max(28, freq * 0.25);
      const sub = addOsc('sine', lowHz * 3.1, 0.96, { decaySec: 1.8 });
      sub.frequency.exponentialRampToValueAtTime(lowHz, startTime + 0.24);
      const body = addOsc('triangle', lowHz * 2.0, 0.36, { decaySec: 0.65 });
      body.frequency.exponentialRampToValueAtTime(lowHz * 1.0, startTime + 0.16);
      addNoiseBurst('lowpass', 380, 0.8, 0.32 * velNorm, 0.003, 0.22);
      voiceFilter.frequency.setValueAtTime(Math.min(1800, 420 + params.brightness * 950), startTime);
      voiceFilter.Q.value = 0.9;
      break;
    }

    case 'hit-rave': {
      // Punchy distorted old-school breakbeat chord stab (power 5th + min3 + octave)
      const shaper = trackNode(ctx.createWaveShaper());
      shaper.curve = getSoftClipCurve(ctx);
      const pre = trackNode(ctx.createGain());
      pre.gain.value = 1.5;
      [0, 3, 7, 12].forEach((semi, idx) => {
        const hz = freq * Math.pow(2, semi / 12);
        addOsc('sawtooth', hz, 0.24, { detune: -10, pan: idx % 2 === 0 ? -0.45 : 0.45, decaySec: 0.28, target: pre });
        addOsc('square', hz, 0.15, { detune: 8, pan: idx % 2 === 0 ? 0.35 : -0.35, decaySec: 0.22, target: pre });
      });
      pre.connect(shaper);
      shaper.connect(voiceSum);
      voiceFilter.frequency.setValueAtTime(Math.min(12000, 3000 + params.brightness * 6800), startTime);
      voiceFilter.frequency.exponentialRampToValueAtTime(Math.max(420, 560 + params.brightness * 1200), startTime + 0.22);
      voiceFilter.Q.value = 2.6;
      break;
    }

    // ─── ARPS (TEMPO-SYNCED, LAYERED, STEREO PING-PONG DELAY) ────────────────
    case 'arp-synthwave':
    case 'arp-trance':
    case 'arp-crystal':
    case 'arp-dark':
    case 'arp-pluck':
    case 'arp-acid': {
      const arpCtrl = { ...DEFAULT_ARP_CONTROLS, ...params.arpControls };
      const gateMult = Math.max(0.2, Math.min(1.2, arpCtrl.gate));
      const swingAmt = Math.max(0, Math.min(0.65, arpCtrl.swing));
      const delayScale = Math.max(0, Math.min(1, arpCtrl.delay)) * 2;
      const safeBpm = Math.max(60, Math.min(220, bpm || 124));
      const beatSec = 60 / safeBpm;
      const sixteenthSec = beatSec / 4;
      const defaultStepSec = preset === 'arp-dark' ? sixteenthSec * 1.5 : sixteenthSec;
      const stepSec = resolveArpStepSec(beatSec, defaultStepSec, arpCtrl.rate);

      const defaultPatternSemis =
        preset === 'arp-synthwave'
          ? [0, 7, 12, 15, 12, 7, 12, 19]
          : preset === 'arp-trance'
          ? [0, 12, 7, 12, 16, 12, 19, 12]
          : preset === 'arp-crystal'
          ? [0, 7, 11, 12, 16, 19, 24, 19]
          : preset === 'arp-dark'
          ? [0, 3, 7, 12, 8, 7, 3, 1]
          : preset === 'arp-pluck'
          ? [0, 4, 7, 12, 16, 12, 7, 4]
          : [0, 0, 12, 3, 7, 12, 10, 0];
      const patternSemis = buildArpPatternSemis(preset, defaultPatternSemis, chordPitches, arpCtrl.mode);

      const totalWindowSec =
        scheduledDuration !== undefined
          ? Math.min(10.0, Math.max(stepSec, scheduledDuration + 0.01))
          : Math.min(7.5, stepSec * 40);
      const stepCount = Math.max(1, Math.min(preset === 'arp-crystal' ? 28 : 56, Math.ceil(totalWindowSec / stepSec)));

      // Built-in tempo-synced stereo ping-pong delay so every arp blooms like a finished pro preset
      const dryBus = trackNode(ctx.createGain());
      const delayIn = trackNode(ctx.createGain());
      const delayTimeL = Math.max(0.08, Math.min(0.65, sixteenthSec * 3)); // Dotted 8th
      const delayTimeR = Math.max(0.11, Math.min(0.75, sixteenthSec * 4)); // Quarter bounce
      const dL = trackNode(ctx.createDelay(1.0));
      dL.delayTime.value = delayTimeL;
      const dR = trackNode(ctx.createDelay(1.0));
      dR.delayTime.value = delayTimeR;
      const dToneL = trackNode(ctx.createBiquadFilter());
      dToneL.type = preset === 'arp-crystal' ? 'highpass' : 'lowpass';
      dToneL.frequency.value = preset === 'arp-crystal' ? 900 : preset === 'arp-dark' ? 1900 : 3400;
      const dToneR = trackNode(ctx.createBiquadFilter());
      dToneR.type = preset === 'arp-crystal' ? 'highpass' : 'lowpass';
      dToneR.frequency.value = preset === 'arp-crystal' ? 1100 : preset === 'arp-dark' ? 1700 : 3000;
      const fbAmt = preset === 'arp-acid' ? 0.3 : preset === 'arp-crystal' ? 0.44 : 0.38;
      const fbL = trackNode(ctx.createGain());
      fbL.gain.value = fbAmt;
      const fbR = trackNode(ctx.createGain());
      fbR.gain.value = fbAmt;
      const wetMix = trackNode(ctx.createGain());
      wetMix.gain.value = (preset === 'arp-acid' ? 0.24 : preset === 'arp-crystal' ? 0.42 : 0.34) * delayScale;
      const panDL = trackNode(safePan(ctx, -0.78));
      const panDR = trackNode(safePan(ctx, 0.78));

      delayIn.connect(dL);
      dL.connect(dToneL);
      dToneL.connect(panDL);
      panDL.connect(wetMix);
      dToneL.connect(fbL);
      fbL.connect(dR);
      dR.connect(dToneR);
      dToneR.connect(panDR);
      panDR.connect(wetMix);
      dToneR.connect(fbR);
      fbR.connect(dL);

      dryBus.connect(voiceSum);
      dryBus.connect(delayIn);
      wetMix.connect(voiceSum);

      if (preset === 'arp-crystal') {
        // Overlapping polyphonic 2-operator FM glass bell chimes with alternating stereo sparkle
        for (let i = 0; i < stepCount; i++) {
          const swingOffset = i % 2 === 1 ? stepSec * swingAmt * 0.55 : 0;
          const t = startTime + i * stepSec + swingOffset;
          const semi = patternSemis[i % patternSemis.length];
          const stepHz = Math.max(40, Math.min(10000, freq * Math.pow(2, semi / 12)));
          const accent = i % 4 === 0 ? 1.0 : i % 2 === 0 ? 0.86 : 0.74;
          const panVal = Math.sin(i * 1.15) * 0.62;
          const chimeDecay = Math.max(0.05, Math.min(1.1, stepSec * 3.8 * gateMult));

          const car = ctx.createOscillator();
          car.type = 'sine';
          car.frequency.setValueAtTime(stepHz, t);
          const mod = ctx.createOscillator();
          mod.type = 'sine';
          mod.frequency.setValueAtTime(stepHz * (i % 3 === 0 ? 3.0 : 2.0), t);

          const modGain = trackNode(ctx.createGain());
          modGain.gain.setValueAtTime(stepHz * (1.8 + params.brightness * 2.4) * accent, t);
          modGain.gain.exponentialRampToValueAtTime(Math.max(4, stepHz * 0.08), t + chimeDecay * 0.55);

          const g = trackNode(ctx.createGain());
          g.gain.setValueAtTime(0.0001, t);
          g.gain.linearRampToValueAtTime(0.42 * accent, t + 0.003);
          g.gain.exponentialRampToValueAtTime(0.0005, t + chimeDecay);

          const p = trackNode(safePan(ctx, panVal));
          mod.connect(modGain);
          modGain.connect(car.frequency);
          car.connect(g);
          g.connect(p);
          p.connect(dryBus);

          car.start(t);
          mod.start(t);
          car.stop(t + chimeDecay + 0.03);
          mod.stop(t + chimeDecay + 0.03);
          glideEntries.push({ param: car.detune, baseDetune: 0 });
          glideEntries.push({ param: mod.detune, baseDetune: 0 });
          allNodes.push(car, mod);
        }

        voiceFilter.frequency.setValueAtTime(Math.min(15000, 3200 + params.brightness * 9200), startTime);
        voiceFilter.Q.value = 0.7;
        break;
      }

      // Multi-oscillator supersaw / analog / acid voice feeding zero-click stepped envelope + ping-pong delay
      const oscBus = trackNode(ctx.createGain());
      const stepEnv = trackNode(ctx.createGain());
      stepEnv.gain.setValueAtTime(0.0001, startTime);
      const stepPan = trackNode(safePan(ctx, 0));

      const oscDefs: Array<{ type: OscillatorType; detune: number; ratio: number; gain: number; pan: number }> =
        preset === 'arp-trance'
          ? [
              { type: 'sawtooth', detune: -22, ratio: 1, gain: 0.22, pan: -0.82 },
              { type: 'sawtooth', detune: -10, ratio: 1, gain: 0.24, pan: -0.38 },
              { type: 'sawtooth', detune: 0, ratio: 1, gain: 0.28, pan: 0 },
              { type: 'sawtooth', detune: 10, ratio: 1, gain: 0.24, pan: 0.38 },
              { type: 'sawtooth', detune: 22, ratio: 1, gain: 0.22, pan: 0.82 },
              { type: 'sawtooth', detune: 4, ratio: 2, gain: 0.16, pan: 0 },
            ]
          : preset === 'arp-synthwave'
          ? [
              { type: 'sawtooth', detune: -12, ratio: 1, gain: 0.32, pan: -0.58 },
              { type: 'sawtooth', detune: 0, ratio: 1, gain: 0.34, pan: 0 },
              { type: 'sawtooth', detune: 12, ratio: 1, gain: 0.32, pan: 0.58 },
              { type: 'triangle', detune: -2, ratio: 0.5, gain: 0.3, pan: 0 },
            ]
          : preset === 'arp-dark'
          ? [
              { type: 'sawtooth', detune: -10, ratio: 1, gain: 0.34, pan: -0.55 },
              { type: 'sawtooth', detune: 10, ratio: 1, gain: 0.34, pan: 0.55 },
              { type: 'square', detune: 0, ratio: 0.5, gain: 0.32, pan: 0 },
            ]
          : preset === 'arp-pluck'
          ? [
              { type: 'sawtooth', detune: -15, ratio: 1, gain: 0.32, pan: -0.68 },
              { type: 'sawtooth', detune: 0, ratio: 1, gain: 0.34, pan: 0 },
              { type: 'sawtooth', detune: 15, ratio: 1, gain: 0.32, pan: 0.68 },
              { type: 'triangle', detune: 2, ratio: 2, gain: 0.16, pan: 0 },
            ]
          : [
              // arp-acid
              { type: 'sawtooth', detune: 0, ratio: 1, gain: 0.62, pan: 0 },
              { type: 'square', detune: -3, ratio: 0.5, gain: 0.36, pan: 0 },
            ];

      const oscNodes = oscDefs.map((def) => {
        const osc = ctx.createOscillator();
        osc.type = def.type;
        osc.detune.setValueAtTime(def.detune, startTime);
        const g = trackNode(ctx.createGain());
        g.gain.value = def.gain;
        const p = trackNode(safePan(ctx, def.pan));
        osc.connect(g);
        g.connect(p);
        p.connect(oscBus);
        glideEntries.push({ param: osc.detune, baseDetune: def.detune });
        osc.start(startTime);
        stoppableSources.push(osc);
        allNodes.push(osc);
        return { osc, ratio: def.ratio };
      });

      // Route oscBus -> per-step filter -> optional drive -> stepEnv -> stepPan -> dryBus (+ ping-pong delay)
      const arpFilter = trackNode(ctx.createBiquadFilter());
      arpFilter.type = 'lowpass';
      arpFilter.Q.value =
        preset === 'arp-acid'
          ? 8.5
          : preset === 'arp-dark'
          ? 3.4
          : preset === 'arp-trance'
          ? 1.9
          : 2.3;

      oscBus.connect(arpFilter);
      if (preset === 'arp-acid' || preset === 'arp-synthwave') {
        const shaper = trackNode(ctx.createWaveShaper());
        shaper.curve = getSoftClipCurve(ctx);
        const pre = trackNode(ctx.createGain());
        pre.gain.value = preset === 'arp-acid' ? 1.55 : 1.18;
        arpFilter.connect(pre);
        pre.connect(shaper);
        shaper.connect(stepEnv);
      } else {
        arpFilter.connect(stepEnv);
      }
      stepEnv.connect(stepPan);
      stepPan.connect(dryBus);

      if (preset === 'arp-trance') {
        bodyEq = trackNode(ctx.createBiquadFilter());
        bodyEq.type = 'highshelf';
        bodyEq.frequency.value = 3800;
        bodyEq.gain.value = 3.2;
      }

      const baseCut =
        preset === 'arp-dark'
          ? 240 + params.brightness * 1200
          : preset === 'arp-acid'
          ? 200 + params.brightness * 900
          : preset === 'arp-trance'
          ? 720 + params.brightness * 4200
          : 440 + params.brightness * 2800;

      for (let i = 0; i < stepCount; i++) {
        const swingOffset = i % 2 === 1 ? stepSec * swingAmt * 0.55 : 0;
        const t = startTime + i * stepSec + swingOffset;
        const semi = patternSemis[i % patternSemis.length];
        const stepHz = Math.max(28, Math.min(12000, freq * Math.pow(2, semi / 12)));

        // Smooth evolving filter sweep over 16 steps for living analog motion
        const sweepMod = 0.78 + 0.52 * (0.5 + 0.5 * Math.sin((i / 16) * Math.PI * 2 - Math.PI / 2));
        const accent = i % 4 === 0 ? 1.0 : i % 2 === 0 ? 0.84 : 0.7;
        const baseGate =
          preset === 'arp-pluck'
            ? stepSec * 0.72
            : preset === 'arp-trance'
            ? stepSec * 0.78
            : stepSec * 0.9;
        const gateLen = Math.max(0.025, Math.min(stepSec * 1.15, baseGate * gateMult));

        for (const item of oscNodes) {
          item.osc.frequency.setValueAtTime(Math.min(15000, stepHz * item.ratio), t);
        }

        // Zero-click micro fade down right before next step
        if (i > 0) {
          stepEnv.gain.setTargetAtTime(0.0001, t - 0.004, 0.0012);
        }
        stepEnv.gain.setValueAtTime(0.0001, t);
        stepEnv.gain.linearRampToValueAtTime(accent, t + 0.003);
        stepEnv.gain.exponentialRampToValueAtTime(0.0012, t + gateLen);

        if ('pan' in stepPan && typeof (stepPan as StereoPannerNode).pan !== 'undefined') {
          const driftPan = preset === 'arp-acid' ? 0 : Math.sin(i * 0.9) * (preset === 'arp-trance' ? 0.34 : 0.24);
          (stepPan as StereoPannerNode).pan.setValueAtTime(driftPan, t);
        }

        const fOpen = Math.min(
          14500,
          baseCut * sweepMod * (preset === 'arp-acid' ? 4.4 : preset === 'arp-pluck' ? 3.4 : 2.75) * accent
        );
        const fClose = Math.max(140, baseCut * sweepMod * 0.82);
        arpFilter.frequency.setValueAtTime(fClose, t);
        arpFilter.frequency.linearRampToValueAtTime(fOpen, t + 0.005);
        arpFilter.frequency.exponentialRampToValueAtTime(fClose, t + gateLen);
      }

      voiceFilter.frequency.setValueAtTime(Math.min(16500, 3200 + params.brightness * 12500), startTime);
      voiceFilter.Q.value = 0.6;
      break;
    }

    // ─── GALACTIC HARP ARP (16th-TRIPLET DREAMY CASCADING SHIMMER) ───────────
    case 'arp-galactic': {
      const arpCtrl = { ...DEFAULT_ARP_CONTROLS, ...params.arpControls };
      const gateMult = Math.max(0.2, Math.min(1.2, arpCtrl.gate));
      const swingAmt = Math.max(0, Math.min(0.65, arpCtrl.swing));
      const delayScale = Math.max(0, Math.min(1, arpCtrl.delay)) * 2;
      const safeBpm = Math.max(60, Math.min(220, bpm || 124));
      const beatSec = 60 / safeBpm;
      const stepSec = resolveArpStepSec(beatSec, beatSec / 6, arpCtrl.rate); // Default: flowing 16th-note triplets
      const patternSemis = buildArpPatternSemis(preset, [0, 7, 11, 14, 19, 23, 24, 23, 19, 14, 11, 7], chordPitches, arpCtrl.mode);
      const totalWindowSec =
        scheduledDuration !== undefined
          ? Math.min(10.0, Math.max(stepSec, scheduledDuration + 0.01))
          : Math.min(7.5, stepSec * 36);
      const stepCount = Math.max(1, Math.min(36, Math.ceil(totalWindowSec / stepSec)));

      // Dreamy high-passed cross-panned stereo ping-pong delay
      const dryBus = trackNode(ctx.createGain());
      const wetMix = trackNode(ctx.createGain());
      wetMix.gain.value = 0.48 * delayScale;
      const dL = trackNode(ctx.createDelay(1.2));
      dL.delayTime.value = Math.min(0.85, beatSec * 0.75);
      const dR = trackNode(ctx.createDelay(1.2));
      dR.delayTime.value = Math.min(1.0, beatSec * 1.0);
      const hpL = trackNode(ctx.createBiquadFilter());
      hpL.type = 'highpass';
      hpL.frequency.value = 420;
      const lpR = trackNode(ctx.createBiquadFilter());
      lpR.type = 'lowpass';
      lpR.frequency.value = 5200;
      const fbL = trackNode(ctx.createGain());
      fbL.gain.value = 0.46;
      const fbR = trackNode(ctx.createGain());
      fbR.gain.value = 0.46;
      const panL = trackNode(safePan(ctx, -0.85));
      const panR = trackNode(safePan(ctx, 0.85));

      dryBus.connect(voiceSum);
      dryBus.connect(dL);
      dL.connect(hpL);
      hpL.connect(panL);
      panL.connect(wetMix);
      hpL.connect(fbL);
      fbL.connect(dR);
      dR.connect(lpR);
      lpR.connect(panR);
      panR.connect(wetMix);
      lpR.connect(fbR);
      fbR.connect(dL);
      wetMix.connect(voiceSum);

      for (let i = 0; i < stepCount; i++) {
        const swingOffset = i % 2 === 1 ? stepSec * swingAmt * 0.55 : 0;
        const t = startTime + i * stepSec + swingOffset;
        const semi = patternSemis[i % patternSemis.length];
        const stepHz = Math.max(55, Math.min(8800, freq * Math.pow(2, semi / 12)));
        const waveSwell = 0.65 + 0.35 * Math.sin((i / patternSemis.length) * Math.PI);
        const panVal = Math.sin((i / 6) * Math.PI) * 0.76;
        const decay = Math.max(0.06, Math.min(1.3, beatSec * 1.65 * gateMult));

        const g = trackNode(ctx.createGain());
        g.gain.setValueAtTime(0.0001, t);
        g.gain.linearRampToValueAtTime(0.32 * waveSwell, t + 0.004);
        g.gain.exponentialRampToValueAtTime(0.0005, t + decay);
        const p = trackNode(safePan(ctx, panVal));

        const oFund = ctx.createOscillator();
        oFund.type = 'sine';
        oFund.frequency.setValueAtTime(stepHz, t);
        const oBody = ctx.createOscillator();
        oBody.type = 'triangle';
        oBody.frequency.setValueAtTime(stepHz, t);
        oBody.detune.setValueAtTime(2.5, t);
        const oAir = ctx.createOscillator();
        oAir.type = 'sine';
        oAir.frequency.setValueAtTime(Math.min(12000, stepHz * 2.0), t);
        const gAir = trackNode(ctx.createGain());
        gAir.gain.setValueAtTime(0.18 * (0.5 + params.brightness * 0.7), t);
        gAir.gain.exponentialRampToValueAtTime(0.0005, t + decay * 0.45);
        const gBody = trackNode(ctx.createGain());
        gBody.gain.value = 0.36;

        oFund.connect(g);
        oBody.connect(gBody);
        gBody.connect(g);
        oAir.connect(gAir);
        gAir.connect(g);
        g.connect(p);
        p.connect(dryBus);

        oFund.start(t);
        oBody.start(t);
        oAir.start(t);
        oFund.stop(t + decay + 0.03);
        oBody.stop(t + decay + 0.03);
        oAir.stop(t + decay * 0.5 + 0.03);
        glideEntries.push({ param: oFund.detune, baseDetune: 0 });
        glideEntries.push({ param: oBody.detune, baseDetune: 2.5 });
        glideEntries.push({ param: oAir.detune, baseDetune: 0 });
        allNodes.push(oFund, oBody, oAir);
      }

      voiceFilter.frequency.setValueAtTime(Math.min(15500, 3200 + params.brightness * 10000), startTime);
      voiceFilter.Q.value = 0.65;
      break;
    }

    // ─── CYBER GLITCH ARP (SYNCOPATED BREAKBEAT STUTTER + FM DRIVE) ──────────
    case 'arp-cyber': {
      const arpCtrl = { ...DEFAULT_ARP_CONTROLS, ...params.arpControls };
      const gateMult = Math.max(0.2, Math.min(1.2, arpCtrl.gate));
      const swingAmt = Math.max(0, Math.min(0.65, arpCtrl.swing));
      const delayScale = Math.max(0, Math.min(1, arpCtrl.delay)) * 2;
      const safeBpm = Math.max(60, Math.min(220, bpm || 124));
      const beatSec = 60 / safeBpm;
      const sixteenthSec = resolveArpStepSec(beatSec, beatSec / 4, arpCtrl.rate);
      // Irregular syncopated breakbeat grid per 16-step bar
      const hitSteps = [0, 1, 2, 4, 5, 7, 8, 9, 11, 12, 14];
      const patternSemis = buildArpPatternSemis(preset, [0, 12, 0, 15, 7, 19, 6, 12, 3, 15, -5], chordPitches, arpCtrl.mode);
      const totalWindowSec =
        scheduledDuration !== undefined
          ? Math.min(10.0, Math.max(sixteenthSec, scheduledDuration + 0.01))
          : Math.min(7.2, beatSec * 12);

      // Tight slapback glitch stereo delay
      const dryBus = trackNode(ctx.createGain());
      const wetMix = trackNode(ctx.createGain());
      wetMix.gain.value = 0.3 * delayScale;
      const dL = trackNode(ctx.createDelay(0.6));
      dL.delayTime.value = Math.max(0.055, sixteenthSec * 1.5);
      const dR = trackNode(ctx.createDelay(0.6));
      dR.delayTime.value = Math.max(0.08, sixteenthSec * 2.5);
      const bpD = trackNode(ctx.createBiquadFilter());
      bpD.type = 'bandpass';
      bpD.frequency.value = 2100;
      bpD.Q.value = 0.9;
      const fbL = trackNode(ctx.createGain());
      fbL.gain.value = 0.36;
      const fbR = trackNode(ctx.createGain());
      fbR.gain.value = 0.34;
      const panL = trackNode(safePan(ctx, -0.8));
      const panR = trackNode(safePan(ctx, 0.8));

      dryBus.connect(voiceSum);
      dryBus.connect(dL);
      dL.connect(bpD);
      bpD.connect(panL);
      panL.connect(wetMix);
      bpD.connect(fbL);
      fbL.connect(dR);
      dR.connect(panR);
      panR.connect(wetMix);
      dR.connect(fbR);
      fbR.connect(dL);
      wetMix.connect(voiceSum);

      const shaper = trackNode(ctx.createWaveShaper());
      shaper.curve = getSoftClipCurve(ctx);
      shaper.connect(dryBus);

      let barIdx = 0;
      let spawned = 0;
      while (barIdx * 16 * sixteenthSec < totalWindowSec && spawned < 34) {
        for (let k = 0; k < hitSteps.length && spawned < 34; k++) {
          const swingOffset = hitSteps[k] % 2 === 1 ? sixteenthSec * swingAmt * 0.55 : 0;
          const offsetSec = (barIdx * 16 + hitSteps[k]) * sixteenthSec + swingOffset;
          if (offsetSec >= totalWindowSec) break;
          const t = startTime + offsetSec;
          const semi = patternSemis[k % patternSemis.length];
          const stepHz = Math.max(42, Math.min(8200, freq * Math.pow(2, semi / 12)));
          const isStutter = k === 1 || k === 8;
          const hitLen = Math.max(0.03, (isStutter ? sixteenthSec * 0.72 : sixteenthSec * 1.15) * gateMult);
          const accent = k === 0 || k === 5 || k === 9 ? 1.0 : 0.76;

          const car = ctx.createOscillator();
          car.type = k % 3 === 0 ? 'sawtooth' : 'square';
          car.frequency.setValueAtTime(stepHz * (isStutter ? 1.4 : 1.0), t);
          if (isStutter) {
            car.frequency.exponentialRampToValueAtTime(stepHz, t + 0.022);
          }

          const mod = ctx.createOscillator();
          mod.type = 'sine';
          mod.frequency.setValueAtTime(stepHz * (k % 2 === 0 ? 2.0 : 3.0), t);
          const modGain = trackNode(ctx.createGain());
          modGain.gain.setValueAtTime(stepHz * (2.8 + params.brightness * 3.5) * accent, t);
          modGain.gain.exponentialRampToValueAtTime(Math.max(8, stepHz * 0.25), t + hitLen * 0.7);

          const flt = trackNode(ctx.createBiquadFilter());
          flt.type = 'lowpass';
          flt.Q.value = 3.2;
          const peakHz = Math.min(13500, (1400 + params.brightness * 7500) * accent);
          flt.frequency.setValueAtTime(peakHz, t);
          flt.frequency.exponentialRampToValueAtTime(Math.max(240, peakHz * 0.22), t + hitLen);

          const g = trackNode(ctx.createGain());
          g.gain.setValueAtTime(0.0001, t);
          g.gain.linearRampToValueAtTime(0.55 * accent, t + 0.002);
          g.gain.exponentialRampToValueAtTime(0.0008, t + hitLen);

          const p = trackNode(safePan(ctx, k % 2 === 0 ? -0.35 : 0.35));
          mod.connect(modGain);
          modGain.connect(car.frequency);
          car.connect(flt);
          flt.connect(g);
          g.connect(p);
          p.connect(shaper);

          car.start(t);
          mod.start(t);
          car.stop(t + hitLen + 0.02);
          mod.stop(t + hitLen + 0.02);
          glideEntries.push({ param: car.detune, baseDetune: 0 });
          glideEntries.push({ param: mod.detune, baseDetune: 0 });
          allNodes.push(car, mod);
          spawned += 1;
        }
        barIdx += 1;
      }

      voiceFilter.frequency.setValueAtTime(Math.min(16000, 3400 + params.brightness * 12000), startTime);
      voiceFilter.Q.value = 0.7;
      break;
    }

    // ─── TROPICAL BOUNCE ARP (3-3-2 AFROBEAT WOODY MALLET GROOVE) ────────────
    case 'arp-kalimba': {
      const arpCtrl = { ...DEFAULT_ARP_CONTROLS, ...params.arpControls };
      const gateMult = Math.max(0.2, Math.min(1.2, arpCtrl.gate));
      const swingAmt = Math.max(0, Math.min(0.65, arpCtrl.swing));
      const delayScale = Math.max(0, Math.min(1, arpCtrl.delay)) * 2;
      const safeBpm = Math.max(60, Math.min(220, bpm || 124));
      const beatSec = 60 / safeBpm;
      const eighthSec = resolveArpStepSec(beatSec, beatSec / 2, arpCtrl.rate);
      // Classic 3-3-2 tresillo / Afrobeat bounce in 8th notes
      const grooveOffsets = [0, 1.5, 3, 4, 5.5, 7];
      const patternSemis = buildArpPatternSemis(preset, [0, 4, 7, 12, 14, 11, 7, 4], chordPitches, arpCtrl.mode);
      const totalWindowSec =
        scheduledDuration !== undefined
          ? Math.min(10.0, Math.max(eighthSec, scheduledDuration + 0.01))
          : Math.min(7.5, beatSec * 14);

      // Warm tape-filtered stereo dotted-8th echo
      const dryBus = trackNode(ctx.createGain());
      const wetMix = trackNode(ctx.createGain());
      wetMix.gain.value = 0.36 * delayScale;
      const dL = trackNode(ctx.createDelay(1.0));
      dL.delayTime.value = Math.min(0.75, beatSec * 0.75);
      const dR = trackNode(ctx.createDelay(1.0));
      dR.delayTime.value = Math.min(0.95, beatSec * 0.5);
      const lpL = trackNode(ctx.createBiquadFilter());
      lpL.type = 'lowpass';
      lpL.frequency.value = 2400;
      const lpR = trackNode(ctx.createBiquadFilter());
      lpR.type = 'lowpass';
      lpR.frequency.value = 1900;
      const fbL = trackNode(ctx.createGain());
      fbL.gain.value = 0.4;
      const fbR = trackNode(ctx.createGain());
      fbR.gain.value = 0.38;
      const panL = trackNode(safePan(ctx, -0.72));
      const panR = trackNode(safePan(ctx, 0.72));

      dryBus.connect(voiceSum);
      dryBus.connect(dL);
      dL.connect(lpL);
      lpL.connect(panL);
      panL.connect(wetMix);
      lpL.connect(fbL);
      fbL.connect(dR);
      dR.connect(lpR);
      lpR.connect(panR);
      panR.connect(wetMix);
      lpR.connect(fbR);
      fbR.connect(dL);
      wetMix.connect(voiceSum);

      let barIdx = 0;
      let stepIdx = 0;
      while (barIdx * 8 * eighthSec < totalWindowSec && stepIdx < 32) {
        for (let k = 0; k < grooveOffsets.length && stepIdx < 32; k++) {
          const swingOffset = k % 2 === 1 ? eighthSec * swingAmt * 0.55 : 0;
          const offsetSec = (barIdx * 8 + grooveOffsets[k]) * eighthSec + swingOffset;
          if (offsetSec >= totalWindowSec) break;
          const t = startTime + offsetSec;
          const semi = patternSemis[stepIdx % patternSemis.length];
          const stepHz = Math.max(60, Math.min(6400, freq * Math.pow(2, semi / 12)));
          const accent = k === 0 || k === 3 ? 1.0 : k === 2 || k === 5 ? 0.85 : 0.74;
          const decay = Math.max(0.05, Math.min(0.95, beatSec * 0.95 * gateMult));
          const panVal = Math.sin(stepIdx * 1.35) * 0.52;

          const g = trackNode(ctx.createGain());
          g.gain.setValueAtTime(0.0001, t);
          g.gain.linearRampToValueAtTime(0.62 * accent, t + 0.002);
          g.gain.exponentialRampToValueAtTime(0.0006, t + decay);
          const p = trackNode(safePan(ctx, panVal));

          const o1 = ctx.createOscillator();
          o1.type = 'sine';
          o1.frequency.setValueAtTime(stepHz, t);
          const o2 = ctx.createOscillator();
          o2.type = 'sine';
          o2.frequency.setValueAtTime(Math.min(12000, stepHz * 4.0), t);
          const g2 = trackNode(ctx.createGain());
          g2.gain.setValueAtTime(0.24 * accent, t);
          g2.gain.exponentialRampToValueAtTime(0.0005, t + 0.095);
          const o3 = ctx.createOscillator();
          o3.type = 'triangle';
          o3.frequency.setValueAtTime(Math.min(12000, stepHz * 2.0), t);
          const g3 = trackNode(ctx.createGain());
          g3.gain.setValueAtTime(0.18 * accent, t);
          g3.gain.exponentialRampToValueAtTime(0.0005, t + decay * 0.55);

          o1.connect(g);
          o2.connect(g2);
          g2.connect(g);
          o3.connect(g3);
          g3.connect(g);
          g.connect(p);
          p.connect(dryBus);

          o1.start(t);
          o2.start(t);
          o3.start(t);
          o1.stop(t + decay + 0.02);
          o2.stop(t + 0.12);
          o3.stop(t + decay * 0.6 + 0.02);
          glideEntries.push({ param: o1.detune, baseDetune: 0 });
          glideEntries.push({ param: o2.detune, baseDetune: 0 });
          glideEntries.push({ param: o3.detune, baseDetune: 0 });
          allNodes.push(o1, o2, o3);
          stepIdx += 1;
        }
        barIdx += 1;
      }

      voiceFilter.frequency.setValueAtTime(Math.min(11500, 1800 + params.brightness * 7400), startTime);
      voiceFilter.Q.value = 0.7;
      break;
    }

    // ─── CATHEDRAL PULSE ARP (SLOW 8TH-NOTE SINGING FORMANT SWELL) ───────────
    case 'arp-choir': {
      const arpCtrl = { ...DEFAULT_ARP_CONTROLS, ...params.arpControls };
      const gateMult = Math.max(0.2, Math.min(1.2, arpCtrl.gate));
      const swingAmt = Math.max(0, Math.min(0.65, arpCtrl.swing));
      const delayScale = Math.max(0, Math.min(1, arpCtrl.delay)) * 2;
      const safeBpm = Math.max(60, Math.min(220, bpm || 124));
      const beatSec = 60 / safeBpm;
      const stepSec = resolveArpStepSec(beatSec, beatSec / 2, arpCtrl.rate); // Default: dramatic 8th-note orchestral pulse
      const patternSemis = buildArpPatternSemis(preset, [0, 7, 12, 15, 19, 15, 12, 7], chordPitches, arpCtrl.mode);
      const totalWindowSec =
        scheduledDuration !== undefined
          ? Math.min(10.0, Math.max(stepSec, scheduledDuration + 0.01))
          : Math.min(8.0, stepSec * 24);
      const stepCount = Math.max(1, Math.min(24, Math.ceil(totalWindowSec / stepSec)));

      // Wide hall stereo echo
      const dryBus = trackNode(ctx.createGain());
      const wetMix = trackNode(ctx.createGain());
      wetMix.gain.value = 0.44 * delayScale;
      const dL = trackNode(ctx.createDelay(1.2));
      dL.delayTime.value = Math.min(0.85, beatSec * 0.75);
      const dR = trackNode(ctx.createDelay(1.2));
      dR.delayTime.value = Math.min(1.0, beatSec * 1.0);
      const lpD = trackNode(ctx.createBiquadFilter());
      lpD.type = 'lowpass';
      lpD.frequency.value = 2800;
      const fbL = trackNode(ctx.createGain());
      fbL.gain.value = 0.42;
      const fbR = trackNode(ctx.createGain());
      fbR.gain.value = 0.42;
      const panL = trackNode(safePan(ctx, -0.82));
      const panR = trackNode(safePan(ctx, 0.82));

      dryBus.connect(voiceSum);
      dryBus.connect(dL);
      dL.connect(lpD);
      lpD.connect(panL);
      panL.connect(wetMix);
      lpD.connect(fbL);
      fbL.connect(dR);
      dR.connect(panR);
      panR.connect(wetMix);
      dR.connect(fbR);
      fbR.connect(dL);
      wetMix.connect(voiceSum);

      const srcBus = trackNode(ctx.createGain());
      const stepEnv = trackNode(ctx.createGain());
      stepEnv.gain.setValueAtTime(0.0001, startTime);

      const oscDefs: Array<{ type: OscillatorType; detune: number; ratio: number; gain: number; pan: number }> = [
        { type: 'sawtooth', detune: -16, ratio: 1, gain: 0.3, pan: -0.78 },
        { type: 'sawtooth', detune: -5, ratio: 1, gain: 0.32, pan: -0.28 },
        { type: 'sawtooth', detune: 5, ratio: 1, gain: 0.32, pan: 0.28 },
        { type: 'sawtooth', detune: 16, ratio: 1, gain: 0.3, pan: 0.78 },
        { type: 'triangle', detune: 0, ratio: 0.5, gain: 0.34, pan: 0 },
      ];
      const oscNodes = oscDefs.map((def) => {
        const osc = ctx.createOscillator();
        osc.type = def.type;
        osc.detune.setValueAtTime(def.detune, startTime);
        const g = trackNode(ctx.createGain());
        g.gain.value = def.gain;
        const p = trackNode(safePan(ctx, def.pan));
        osc.connect(g);
        g.connect(p);
        p.connect(srcBus);
        glideEntries.push({ param: osc.detune, baseDetune: def.detune });
        osc.start(startTime);
        stoppableSources.push(osc);
        allNodes.push(osc);
        return { osc, ratio: def.ratio };
      });

      // Parallel singing vowel formant bank (Ah -> Oh sweep) + warm dry core for even loudness across notes
      const formants: Array<[number, number, number]> = [
        [650, 3.2, 0.95],
        [1180, 3.8, 0.78],
        [2500, 4.6, 0.44],
      ];
      const formantNodes = formants.map(([hz, q, gAmt]) => {
        const bp = trackNode(ctx.createBiquadFilter());
        bp.type = 'bandpass';
        bp.frequency.setValueAtTime(hz, startTime);
        bp.Q.value = q;
        const g = trackNode(ctx.createGain());
        g.gain.value = gAmt;
        srcBus.connect(bp);
        bp.connect(g);
        g.connect(stepEnv);
        return { bp, baseHz: hz };
      });
      const dryChoirLp = trackNode(ctx.createBiquadFilter());
      dryChoirLp.type = 'lowpass';
      dryChoirLp.frequency.value = 950;
      const dryChoirGain = trackNode(ctx.createGain());
      dryChoirGain.gain.value = 0.24;
      srcBus.connect(dryChoirLp);
      dryChoirLp.connect(dryChoirGain);
      dryChoirGain.connect(stepEnv);

      stepEnv.connect(dryBus);
      bodyConvolverKind = 'brass-hall';
      bodyConvolverMix = 0.46;

      for (let i = 0; i < stepCount; i++) {
        const swingOffset = i % 2 === 1 ? stepSec * swingAmt * 0.55 : 0;
        const t = startTime + i * stepSec + swingOffset;
        const semi = patternSemis[i % patternSemis.length];
        const stepHz = Math.max(40, Math.min(8200, freq * Math.pow(2, semi / 12)));
        const swellAccent = 0.74 + 0.26 * Math.sin((i / patternSemis.length) * Math.PI);
        const vowelShift = 0.86 + 0.28 * (0.5 + 0.5 * Math.sin((i / 4) * Math.PI));

        for (const item of oscNodes) {
          item.osc.frequency.setValueAtTime(Math.min(12000, stepHz * item.ratio), t);
        }
        for (const fn of formantNodes) {
          fn.bp.frequency.setTargetAtTime(fn.baseHz * vowelShift * (0.88 + params.brightness * 0.28), t, 0.04);
        }

        const choirGate = Math.max(0.05, Math.min(stepSec * 1.15, stepSec * 0.92 * gateMult));
        if (i > 0) {
          stepEnv.gain.setTargetAtTime(0.0001, t - 0.012, 0.004);
        }
        stepEnv.gain.setValueAtTime(0.0001, t);
        stepEnv.gain.linearRampToValueAtTime(swellAccent, t + Math.min(0.048, choirGate * 0.22));
        stepEnv.gain.exponentialRampToValueAtTime(0.012, t + choirGate);
      }

      voiceFilter.frequency.setValueAtTime(Math.min(12000, 2200 + params.brightness * 7600), startTime);
      voiceFilter.Q.value = 0.65;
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
      : isWind || isAccordion || isBrass
      ? 0.56
      : isHit
      ? 0.48
      : isPercussion
      ? 0.52
      : isArp
      ? 0.46
      : isLead
      ? 0.42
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
      : isPad || isVoice || isStrings || isWind || isBrass || isReese || isOrgan || isAccordion || isDrivenGuitar || (isSynth && !isSynthPluck)
      ? amp * 0.88
      : isPercussion || isHit
      ? amp * 0.72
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
      : isPad || isVoice || isStrings || isWind || isBrass || isReese || isOrgan || isAccordion || isDrivenGuitar || (isSynth && !isSynthPluck)
      ? amp * 0.88
      : isPercussion || isHit
      ? amp * 0.55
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

  if (
    params.glide &&
    glideFromPitch !== undefined &&
    glideFromPitch !== pitch &&
    isInstrumentGlideSupported(params) &&
    glideEntries.length > 0
  ) {
    const startCents = Math.max(-2400, Math.min(2400, (glideFromPitch - pitch) * 100));
    const glideDur = Math.max(0.04, Math.min(0.18, 0.085));
    for (const entry of glideEntries) {
      try {
        entry.param.cancelScheduledValues(startTime);
        entry.param.setValueAtTime(entry.baseDetune + startCents, startTime);
        entry.param.linearRampToValueAtTime(entry.baseDetune, startTime + glideDur);
      } catch {
        // Ignore AudioParam edge cases
      }
    }
  }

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
