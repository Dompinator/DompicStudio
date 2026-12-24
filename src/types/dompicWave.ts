export type DompicOscDest = 'filter1' | 'filter2' | 'filter1+2' | 'effects' | 'direct';
export type DompicWarpMode = 'none' | 'sync' | 'fm' | 'bend' | 'pwm';

export interface DompicOscParams {
  enabled: boolean;
  wavetableId: string; // 'basic' | 'init' | 'custom' | custom file id
  wavetableName: string; // 'Basic Shapes' | 'Init' | custom wavetable name
  customWave?: number[]; // 128 normalized samples [-1..1] for pen-drawn / loaded wavetables
  pitchSemis: number; // -24..24
  fineCents: number; // -100..100
  level: number; // 0..1
  pan: number; // -1..1
  wtPos: number; // 0..1 (Basic Shapes: Sine -> Triangle -> Saw -> Square -> Narrow Pulse)
  unisonVoices: number; // 1..8
  unisonDetune: number; // 0..1 (0%..100% -> 0..50 cents spread)
  phase: number; // 0..1 (0..360 deg)
  phaseRand: number; // 0..1 (0..100%)
  warpMode: DompicWarpMode;
  warpAmount: number; // 0..1
  destination: DompicOscDest;
}

export interface DompicMacro {
  id: 'macro1' | 'macro2' | 'macro3' | 'macro4';
  name: string;
  value: number; // 0..1
}

export interface DompicEnvelopeParams {
  delay: number; // 0..2 s
  attack: number; // 0.002..4 s
  hold: number; // 0..2 s
  decay: number; // 0.01..5 s
  sustain: number; // 0..1
  release: number; // 0.01..5 s
}

export type DompicLfoShape = 'triangle' | 'sine' | 'sawDown' | 'sawUp' | 'square' | 'custom';
export type DompicLfoMode = 'trigger' | 'sync' | 'env';
export type DompicLfoTempo = '1/1' | '1/2' | '1/4' | '1/8' | '1/16';

export interface DompicLfoPoint {
  x: number; // 0..1 normalized phase
  y: number; // 0..1 amplitude
}

export interface DompicLfoParams {
  id: 'lfo1' | 'lfo2' | 'lfo3' | 'lfo4';
  shape: DompicLfoShape;
  mode: DompicLfoMode;
  tempo: DompicLfoTempo;
  smooth: number; // 0..1
  delay: number; // 0..2 s
  stereo: number; // 0..1
  points: DompicLfoPoint[];
}

export type DompicFilterType = 'analog12' | 'analog24' | 'notchBlend' | 'bandpass' | 'highpass';

export interface DompicFilterParams {
  enabled: boolean;
  type: DompicFilterType;
  cutoffHz: number; // 20..20000
  resonance: number; // 0..1
  drive: number; // 0..1
  mix: number; // 0..1
  keyTrack: number; // 0..1
  routeOsc1: boolean;
  routeOsc2: boolean;
  routeOsc3: boolean;
  routeOtherFilter: boolean;
}

export type DompicModSourceId =
  | 'macro1'
  | 'macro2'
  | 'macro3'
  | 'macro4'
  | 'env1'
  | 'env2'
  | 'env3'
  | 'lfo1'
  | 'lfo2'
  | 'lfo3'
  | 'lfo4'
  | 'rand1'
  | 'rand2'
  | 'velocity';

export type DompicModTargetId =
  | 'osc1.wtPos'
  | 'osc1.level'
  | 'osc1.pan'
  | 'osc1.unisonDetune'
  | 'osc1.warpAmount'
  | 'osc1.pitchSemis'
  | 'osc2.wtPos'
  | 'osc2.level'
  | 'osc2.pan'
  | 'osc2.unisonDetune'
  | 'osc2.warpAmount'
  | 'osc2.pitchSemis'
  | 'osc3.wtPos'
  | 'osc3.level'
  | 'osc3.pan'
  | 'osc3.unisonDetune'
  | 'osc3.warpAmount'
  | 'osc3.pitchSemis'
  | 'filter1.cutoff'
  | 'filter1.resonance'
  | 'filter1.drive'
  | 'filter1.mix'
  | 'filter2.cutoff'
  | 'filter2.resonance'
  | 'filter2.drive'
  | 'filter2.mix'
  | 'fx.distortionDrive'
  | 'fx.distortionMix'
  | 'fx.chorusMix'
  | 'fx.phaserRate'
  | 'fx.phaserMix'
  | 'fx.delayMix'
  | 'fx.reverbMix'
  | 'master.gain';

export interface DompicModRoute {
  id: string;
  source: DompicModSourceId;
  target: DompicModTargetId;
  amount: number; // -1..1
}

export type DompicRandStyle = 'perlin' | 'sampleHold';

export interface DompicRandParams {
  id: 'rand1' | 'rand2';
  style: DompicRandStyle;
  tempo: DompicLfoTempo;
  sync: boolean;
  stereo: boolean;
}

export type DompicEqBandType = 'lowshelf' | 'peaking' | 'highshelf' | 'highpass' | 'lowpass';

export interface DompicEqBand {
  id: number;
  type: DompicEqBandType;
  freqHz: number; // 20..20000
  gainDb: number; // -18..18
  q: number; // 0.3..12 (resonance)
}

export interface DompicEqParams {
  enabled: boolean;
  bands: [
    DompicEqBand,
    DompicEqBand,
    DompicEqBand,
    DompicEqBand,
    DompicEqBand,
    DompicEqBand,
  ];
}

export interface MultibandBandParams {
  thresholdDb: number; // -48..0
  ratio: number; // 1..20
  upRatio: number; // 0..1 (upward OTT-style lift)
  attackMs: number; // 1..150
  releaseMs: number; // 20..800
  gainDb: number; // -12..18
  solo: boolean;
  muted: boolean;
}

export interface DompicCompressorParams {
  enabled: boolean;
  multibandEnabled?: boolean;
  lowCrossHz?: number; // 60..1200
  highCrossHz?: number; // 800..10000
  kneeDb?: number; // 0..30
  upwardAmount?: number; // 0..1
  satDrive?: number; // 0..1
  bands?: [MultibandBandParams, MultibandBandParams, MultibandBandParams];
  thresholdDb: number; // -48..0
  ratio: number; // 1..20
  attackMs: number; // 1..100
  releaseMs: number; // 20..500
  gainDb: number; // -12..24
}

export function createDefaultMultibandBands(): [
  MultibandBandParams,
  MultibandBandParams,
  MultibandBandParams,
] {
  return [
    { thresholdDb: -20, ratio: 3.5, upRatio: 0.25, attackMs: 18, releaseMs: 150, gainDb: 1.5, solo: false, muted: false },
    { thresholdDb: -18, ratio: 3.0, upRatio: 0.2, attackMs: 12, releaseMs: 130, gainDb: 0.5, solo: false, muted: false },
    { thresholdDb: -22, ratio: 4.0, upRatio: 0.3, attackMs: 6, releaseMs: 100, gainDb: 1.5, solo: false, muted: false },
  ];
}

export function normalizeMultibandBands(
  raw?: Partial<MultibandBandParams>[]
): [MultibandBandParams, MultibandBandParams, MultibandBandParams] {
  const def = createDefaultMultibandBands();
  if (!Array.isArray(raw)) return def;
  return [0, 1, 2].map((idx) => {
    const src = raw[idx];
    const b = def[idx];
    if (!src) return { ...b };
    return {
      thresholdDb: Math.max(-48, Math.min(0, Number.isFinite(src.thresholdDb) ? Number(src.thresholdDb) : b.thresholdDb)),
      ratio: Math.max(1, Math.min(20, Number.isFinite(src.ratio) ? Number(src.ratio) : b.ratio)),
      upRatio: Math.max(0, Math.min(1, Number.isFinite(src.upRatio) ? Number(src.upRatio) : b.upRatio)),
      attackMs: Math.max(1, Math.min(150, Number.isFinite(src.attackMs) ? Number(src.attackMs) : b.attackMs)),
      releaseMs: Math.max(20, Math.min(800, Number.isFinite(src.releaseMs) ? Number(src.releaseMs) : b.releaseMs)),
      gainDb: Math.max(-12, Math.min(18, Number.isFinite(src.gainDb) ? Number(src.gainDb) : b.gainDb)),
      solo: Boolean(src.solo),
      muted: Boolean(src.muted),
    };
  }) as [MultibandBandParams, MultibandBandParams, MultibandBandParams];
}

export type DompicDistortionMode = 'softClip' | 'hardClip' | 'tube' | 'fold' | 'fuzz' | 'bitcrush';

export interface DompicDistortionParams {
  enabled: boolean;
  mode: DompicDistortionMode;
  drive: number; // 0..1
  bitCrush?: number; // 0..1 (16-bit -> 2-bit quantizer)
  downsample?: number; // 0..1 (1x -> 32x sample rate decimation)
  toneHz: number; // 600..18000
  mix: number; // 0..1
}

export interface DompicChorusParams {
  enabled: boolean;
  rateHz: number; // 0.1..6
  depth: number; // 0..1
  feedback: number; // 0..0.75
  delayMs: number; // 4..28
  voices: 2 | 4;
  mix: number; // 0..1
}

export interface DompicPhaserParams {
  enabled: boolean;
  rateHz: number; // 0.05..6
  depth: number; // 0..1
  centerHz: number; // 120..4500
  feedback: number; // 0..0.85
  stages: 4 | 6;
  mix: number; // 0..1
}

export interface DompicDelayParams {
  enabled: boolean;
  tempo: DompicLfoTempo;
  feedback: number; // 0..0.9
  cutoffHz: number; // 250..16000
  pingPong: boolean;
  mix: number; // 0..1
}

export interface DompicReverbParams {
  enabled: boolean;
  size: number; // 0.1..1
  decaySec: number; // 0.3..6
  damping: number; // 0..1
  lowCutHz: number; // 20..800
  mix: number; // 0..1
}

export type DompicFxId =
  | 'eq'
  | 'compressor'
  | 'distortion'
  | 'chorus'
  | 'phaser'
  | 'delay'
  | 'reverb';

export interface DompicFxParams {
  chain: DompicFxId[]; // Ordered list of effects added to the rack
  eq: DompicEqParams;
  compressor: DompicCompressorParams;
  distortion: DompicDistortionParams;
  chorus: DompicChorusParams;
  phaser: DompicPhaserParams;
  delay: DompicDelayParams;
  reverb: DompicReverbParams;
}

export interface DompicWaveParams {
  presetName: string;
  macros: [DompicMacro, DompicMacro, DompicMacro, DompicMacro];
  oscillators: [DompicOscParams, DompicOscParams, DompicOscParams];
  filters: [DompicFilterParams, DompicFilterParams];
  env1: DompicEnvelopeParams;
  envelopes: [DompicEnvelopeParams, DompicEnvelopeParams, DompicEnvelopeParams];
  lfos: [DompicLfoParams, DompicLfoParams, DompicLfoParams, DompicLfoParams];
  rands: [DompicRandParams, DompicRandParams];
  mods: DompicModRoute[];
  fx: DompicFxParams;
  voices: number; // 1..16
  bendRange: number; // 1..24
  velTrack: number; // 0..1
  spread: number; // 0..1
  glide: number; // 0..1
  legato: boolean;
  masterGain: number; // 0..1
}

export interface DompicWaveTheme {
  bgPrimary: string;
  bgDeep: string;
  bgSurface: string;
  borderColor: string;
  buttonAccent: string;
  envLfoColor: string;
  filterColor: string;
  modColor: string;
}

export const DEFAULT_DOMPIC_THEME: DompicWaveTheme = {
  bgPrimary: '#0F172A',
  bgDeep: '#090F1D',
  bgSurface: '#152036',
  borderColor: '#243552',
  buttonAccent: '#EF4444',
  envLfoColor: '#EF4444',
  filterColor: '#FACC15',
  modColor: '#38BDF8',
};

export const DOMPIC_THEME_PRESETS: Array<{ name: string; theme: DompicWaveTheme }> = [
  { name: 'Dompic Blue & Red', theme: DEFAULT_DOMPIC_THEME },
  {
    name: 'Cobalt Ice',
    theme: {
      bgPrimary: '#0B1324',
      bgDeep: '#060B16',
      bgSurface: '#121E36',
      borderColor: '#1E3356',
      buttonAccent: '#38BDF8',
      envLfoColor: '#22D3EE',
      filterColor: '#FACC15',
      modColor: '#60A5FA',
    },
  },
  {
    name: 'Cyber Violet',
    theme: {
      bgPrimary: '#131026',
      bgDeep: '#0B0918',
      bgSurface: '#1D1838',
      borderColor: '#312A5C',
      buttonAccent: '#A855F7',
      envLfoColor: '#EC4899',
      filterColor: '#F59E0B',
      modColor: '#38BDF8',
    },
  },
  {
    name: 'Emerald Lab',
    theme: {
      bgPrimary: '#0B1716',
      bgDeep: '#060E0D',
      bgSurface: '#122422',
      borderColor: '#1F3B37',
      buttonAccent: '#10B981',
      envLfoColor: '#34D399',
      filterColor: '#FACC15',
      modColor: '#38BDF8',
    },
  },
  {
    name: 'Solar Flare',
    theme: {
      bgPrimary: '#16121A',
      bgDeep: '#0D0A10',
      bgSurface: '#211B29',
      borderColor: '#382E45',
      buttonAccent: '#F97316',
      envLfoColor: '#EF4444',
      filterColor: '#FDE047',
      modColor: '#38BDF8',
    },
  },
];

export interface CustomWavetableDef {
  id: string;
  name: string;
  samples: number[]; // 128 samples in [-1..1]
  createdAt?: string;
}

export function createDefaultEqBands(): DompicEqParams['bands'] {
  return [
    { id: 1, type: 'lowshelf', freqHz: 60, gainDb: 0, q: 0.75 },
    { id: 2, type: 'peaking', freqHz: 180, gainDb: 0, q: 1.0 },
    { id: 3, type: 'peaking', freqHz: 520, gainDb: 0, q: 1.0 },
    { id: 4, type: 'peaking', freqHz: 1500, gainDb: 0, q: 1.0 },
    { id: 5, type: 'peaking', freqHz: 4600, gainDb: 0, q: 1.0 },
    { id: 6, type: 'highshelf', freqHz: 11000, gainDb: 0, q: 0.75 },
  ];
}

export function getPresetLfoPoints(shape: DompicLfoShape): DompicLfoPoint[] {
  switch (shape) {
    case 'sine':
      return [
        { x: 0, y: 0.5 },
        { x: 0.25, y: 1 },
        { x: 0.5, y: 0.5 },
        { x: 0.75, y: 0 },
        { x: 1, y: 0.5 },
      ];
    case 'sawDown':
      return [
        { x: 0, y: 1 },
        { x: 0.5, y: 0.5 },
        { x: 1, y: 0 },
      ];
    case 'sawUp':
      return [
        { x: 0, y: 0 },
        { x: 0.5, y: 0.5 },
        { x: 1, y: 1 },
      ];
    case 'square':
      return [
        { x: 0, y: 1 },
        { x: 0.495, y: 1 },
        { x: 0.505, y: 0 },
        { x: 1, y: 0 },
      ];
    case 'triangle':
    default:
      return [
        { x: 0, y: 0 },
        { x: 0.25, y: 0.5 },
        { x: 0.5, y: 1 },
        { x: 0.75, y: 0.5 },
        { x: 1, y: 0 },
      ];
  }
}

export function evaluateLfoCurve(points: DompicLfoPoint[], phase01: number): number {
  const sorted = [...points].sort((a, b) => a.x - b.x);
  if (sorted.length === 0) return 0;
  const p = Math.max(0, Math.min(1, phase01));
  if (p <= sorted[0].x) return sorted[0].y;
  if (p >= sorted[sorted.length - 1].x) return sorted[sorted.length - 1].y;
  for (let i = 0; i < sorted.length - 1; i++) {
    const a = sorted[i];
    const b = sorted[i + 1];
    if (p >= a.x && p <= b.x) {
      const span = b.x - a.x;
      if (span <= 1e-6) return b.y;
      const t = (p - a.x) / span;
      return a.y + (b.y - a.y) * t;
    }
  }
  return sorted[sorted.length - 1].y;
}

/**
 * Evaluates the "Basic Shapes" wavetable sample [-1..1] at phase [0..1) and wtPos [0..1].
 * Keyframes: 0.00 Sine -> 0.25 Triangle -> 0.50 Sawtooth -> 0.75 Square -> 1.00 Narrow Pulse
 */
export function evaluateBasicShapesSample(wtPos: number, phase01: number): number {
  const p = ((phase01 % 1) + 1) % 1;
  const w = Math.max(0, Math.min(1, wtPos));
  const sine = Math.sin(p * Math.PI * 2);
  const tri = p < 0.25 ? p * 4 : p < 0.75 ? 2 - p * 4 : p * 4 - 4;
  const saw = p < 0.5 ? p * 2 : p * 2 - 2;
  const sq = p < 0.5 ? 1 : -1;
  const pulse = p < 0.22 ? 1 : -1;

  if (w < 0.25) {
    const t = w / 0.25;
    return sine * (1 - t) + tri * t;
  }
  if (w < 0.5) {
    const t = (w - 0.25) / 0.25;
    return tri * (1 - t) + saw * t;
  }
  if (w < 0.75) {
    const t = (w - 0.5) / 0.25;
    return saw * (1 - t) + sq * t;
  }
  const t = (w - 0.75) / 0.25;
  return sq * (1 - t) + pulse * t;
}

export function evaluateCustomWaveSample(samples: number[], phase01: number): number {
  const n = samples.length;
  if (n === 0) return 0;
  const p = ((phase01 % 1) + 1) % 1;
  const fIdx = p * n;
  const i0 = Math.floor(fIdx) % n;
  const i1 = (i0 + 1) % n;
  const frac = fIdx - Math.floor(fIdx);
  return (samples[i0] ?? 0) * (1 - frac) + (samples[i1] ?? 0) * frac;
}

export function applyWarpToPhase(
  phase01: number,
  warpMode: DompicWarpMode,
  warpAmount: number
): number {
  const p = ((phase01 % 1) + 1) % 1;
  const amt = Math.max(0, Math.min(1, warpAmount));
  if (warpMode === 'none' || amt <= 0.001) return p;

  if (warpMode === 'sync') {
    const ratio = 1 + amt * 4.5;
    return (p * ratio) % 1;
  }
  if (warpMode === 'bend') {
    const exp = Math.pow(3.6, amt * 2 - 1);
    return Math.pow(p, exp);
  }
  if (warpMode === 'pwm') {
    const split = 0.5 - amt * 0.42;
    if (p < split) return (p / Math.max(0.05, split)) * 0.5;
    return 0.5 + ((p - split) / Math.max(0.05, 1 - split)) * 0.5;
  }
  if (warpMode === 'fm') {
    return (p + amt * 0.35 * Math.sin(p * Math.PI * 4)) % 1;
  }
  return p;
}

export function evaluateOscSample(osc: DompicOscParams, phase01: number): number {
  const warped = applyWarpToPhase(phase01 + (osc.phase - 0.5), osc.warpMode, osc.warpAmount);
  if (osc.customWave && osc.customWave.length >= 16) {
    return evaluateCustomWaveSample(osc.customWave, warped);
  }
  if (osc.wavetableId === 'init') {
    const p = ((warped % 1) + 1) % 1;
    return p < 0.5 ? p * 2 : p * 2 - 2;
  }
  return evaluateBasicShapesSample(osc.wtPos, warped);
}

export function getBasicShapesLabel(wtPos: number): string {
  if (wtPos < 0.12) return 'Basic Shapes · Sine';
  if (wtPos < 0.37) return 'Basic Shapes · Triangle';
  if (wtPos < 0.62) return 'Basic Shapes · Saw';
  if (wtPos < 0.87) return 'Basic Shapes · Square';
  return 'Basic Shapes · Pulse';
}

export function getOscWavetableLabel(osc: DompicOscParams): string {
  if (osc.customWave && osc.customWave.length >= 16) {
    return osc.wavetableName || 'Custom Wave';
  }
  if (osc.wavetableId === 'init') {
    return 'Init';
  }
  return getBasicShapesLabel(osc.wtPos);
}

export function tempoToSeconds(tempo: DompicLfoTempo, bpm: number): number {
  const secPerBeat = 60 / Math.max(40, Math.min(240, bpm || 120));
  switch (tempo) {
    case '1/1':
      return secPerBeat * 4;
    case '1/2':
      return secPerBeat * 2;
    case '1/4':
      return secPerBeat;
    case '1/8':
      return secPerBeat * 0.5;
    case '1/16':
      return secPerBeat * 0.25;
  }
}

export const MOD_SOURCE_META: Record<
  DompicModSourceId,
  { label: string; short: string; color: string }
> = {
  macro1: { label: 'Macro 1', short: 'M1', color: '#38BDF8' },
  macro2: { label: 'Macro 2', short: 'M2', color: '#38BDF8' },
  macro3: { label: 'Macro 3', short: 'M3', color: '#38BDF8' },
  macro4: { label: 'Macro 4', short: 'M4', color: '#38BDF8' },
  env1: { label: 'Env 1', short: 'E1', color: '#38BDF8' },
  env2: { label: 'Env 2', short: 'E2', color: '#38BDF8' },
  env3: { label: 'Env 3', short: 'E3', color: '#38BDF8' },
  lfo1: { label: 'LFO 1', short: 'L1', color: '#38BDF8' },
  lfo2: { label: 'LFO 2', short: 'L2', color: '#38BDF8' },
  lfo3: { label: 'LFO 3', short: 'L3', color: '#38BDF8' },
  lfo4: { label: 'LFO 4', short: 'L4', color: '#38BDF8' },
  rand1: { label: 'Rand 1', short: 'R1', color: '#38BDF8' },
  rand2: { label: 'Rand 2', short: 'R2', color: '#38BDF8' },
  velocity: { label: 'Velocity', short: 'VEL', color: '#38BDF8' },
};

export const MOD_TARGET_LABELS: Record<DompicModTargetId, string> = {
  'osc1.wtPos': 'Osc 1 Wavetable',
  'osc1.level': 'Osc 1 Level',
  'osc1.pan': 'Osc 1 Pan',
  'osc1.unisonDetune': 'Osc 1 Detune',
  'osc1.warpAmount': 'Osc 1 Warp',
  'osc1.pitchSemis': 'Osc 1 Pitch',
  'osc2.wtPos': 'Osc 2 Wavetable',
  'osc2.level': 'Osc 2 Level',
  'osc2.pan': 'Osc 2 Pan',
  'osc2.unisonDetune': 'Osc 2 Detune',
  'osc2.warpAmount': 'Osc 2 Warp',
  'osc2.pitchSemis': 'Osc 2 Pitch',
  'osc3.wtPos': 'Osc 3 Wavetable',
  'osc3.level': 'Osc 3 Level',
  'osc3.pan': 'Osc 3 Pan',
  'osc3.unisonDetune': 'Osc 3 Detune',
  'osc3.warpAmount': 'Osc 3 Warp',
  'osc3.pitchSemis': 'Osc 3 Pitch',
  'filter1.cutoff': 'Filter 1 Cutoff',
  'filter1.resonance': 'Filter 1 Res',
  'filter1.drive': 'Filter 1 Drive',
  'filter1.mix': 'Filter 1 Mix',
  'filter2.cutoff': 'Filter 2 Cutoff',
  'filter2.resonance': 'Filter 2 Res',
  'filter2.drive': 'Filter 2 Drive',
  'filter2.mix': 'Filter 2 Mix',
  'fx.distortionDrive': 'Distortion Drive',
  'fx.distortionMix': 'Distortion Mix',
  'fx.chorusMix': 'Chorus Mix',
  'fx.phaserRate': 'Phaser Rate',
  'fx.phaserMix': 'Phaser Mix',
  'fx.delayMix': 'Delay Mix',
  'fx.reverbMix': 'Reverb Mix',
  'master.gain': 'Master Out',
};

function createInitBaseParams(): DompicWaveParams {
  return {
    presetName: 'Init',
    macros: [
      { id: 'macro1', name: 'MACRO 1', value: 0 },
      { id: 'macro2', name: 'MACRO 2', value: 0 },
      { id: 'macro3', name: 'MACRO 3', value: 0 },
      { id: 'macro4', name: 'MACRO 4', value: 0 },
    ],
    oscillators: [
      {
        enabled: true,
        wavetableId: 'basic',
        wavetableName: 'Basic Shapes',
        pitchSemis: 0,
        fineCents: 0,
        level: 0.78,
        pan: 0,
        wtPos: 0.5,
        unisonVoices: 1,
        unisonDetune: 0,
        phase: 0.5,
        phaseRand: 1,
        warpMode: 'none',
        warpAmount: 0,
        destination: 'filter1',
      },
      {
        enabled: false,
        wavetableId: 'init',
        wavetableName: 'Init',
        pitchSemis: 0,
        fineCents: 0,
        level: 0.65,
        pan: 0,
        wtPos: 0.5,
        unisonVoices: 1,
        unisonDetune: 0.08,
        phase: 0.5,
        phaseRand: 0,
        warpMode: 'none',
        warpAmount: 0,
        destination: 'filter1+2',
      },
      {
        enabled: false,
        wavetableId: 'init',
        wavetableName: 'Init',
        pitchSemis: -12,
        fineCents: 0,
        level: 0.5,
        pan: 0,
        wtPos: 0.75,
        unisonVoices: 1,
        unisonDetune: 0.2,
        phase: 0.5,
        phaseRand: 1,
        warpMode: 'none',
        warpAmount: 0,
        destination: 'effects',
      },
    ],
    filters: [
      {
        enabled: false,
        type: 'analog12',
        cutoffHz: 12000,
        resonance: 0.12,
        drive: 0,
        mix: 1,
        keyTrack: 0,
        routeOsc1: true,
        routeOsc2: true,
        routeOsc3: false,
        routeOtherFilter: false,
      },
      {
        enabled: false,
        type: 'analog24',
        cutoffHz: 1800,
        resonance: 0.25,
        drive: 0,
        mix: 1,
        keyTrack: 0,
        routeOsc1: false,
        routeOsc2: true,
        routeOsc3: false,
        routeOtherFilter: false,
      },
    ],
    env1: {
      delay: 0,
      attack: 0.005,
      hold: 0,
      decay: 0.35,
      sustain: 0.85,
      release: 0.25,
    },
    envelopes: [
      { delay: 0, attack: 0.005, hold: 0, decay: 0.35, sustain: 0.85, release: 0.25 },
      { delay: 0, attack: 0.015, hold: 0, decay: 0.45, sustain: 0.35, release: 0.32 },
      { delay: 0, attack: 0.08, hold: 0.05, decay: 0.9, sustain: 0.55, release: 0.6 },
    ],
    lfos: [
      {
        id: 'lfo1',
        shape: 'triangle',
        mode: 'trigger',
        tempo: '1/2',
        smooth: 0,
        delay: 0,
        stereo: 0,
        points: getPresetLfoPoints('triangle'),
      },
      {
        id: 'lfo2',
        shape: 'sine',
        mode: 'trigger',
        tempo: '1/4',
        smooth: 0.1,
        delay: 0,
        stereo: 0,
        points: getPresetLfoPoints('sine'),
      },
      {
        id: 'lfo3',
        shape: 'sawDown',
        mode: 'sync',
        tempo: '1/8',
        smooth: 0,
        delay: 0,
        stereo: 0,
        points: getPresetLfoPoints('sawDown'),
      },
      {
        id: 'lfo4',
        shape: 'square',
        mode: 'trigger',
        tempo: '1/4',
        smooth: 0.05,
        delay: 0,
        stereo: 0,
        points: getPresetLfoPoints('square'),
      },
    ],
    rands: [
      { id: 'rand1', style: 'perlin', tempo: '1/4', sync: true, stereo: false },
      { id: 'rand2', style: 'sampleHold', tempo: '1/8', sync: true, stereo: true },
    ],
    mods: [],
    fx: {
      chain: [],
      eq: {
        enabled: true,
        bands: createDefaultEqBands(),
      },
      compressor: {
        enabled: true,
        multibandEnabled: true,
        lowCrossHz: 180,
        highCrossHz: 2600,
        kneeDb: 8,
        upwardAmount: 0.2,
        satDrive: 0.08,
        bands: createDefaultMultibandBands(),
        thresholdDb: -16,
        ratio: 3.2,
        attackMs: 12,
        releaseMs: 140,
        gainDb: 2.5,
      },
      distortion: {
        enabled: true,
        mode: 'softClip',
        drive: 0.42,
        bitCrush: 0,
        downsample: 0,
        toneHz: 6800,
        mix: 0.65,
      },
      chorus: {
        enabled: true,
        rateHz: 0.85,
        depth: 0.48,
        feedback: 0.18,
        delayMs: 12,
        voices: 4,
        mix: 0.42,
      },
      phaser: {
        enabled: true,
        rateHz: 0.55,
        depth: 0.62,
        centerHz: 950,
        feedback: 0.45,
        stages: 4,
        mix: 0.5,
      },
      delay: {
        enabled: true,
        tempo: '1/8',
        feedback: 0.32,
        cutoffHz: 3800,
        pingPong: true,
        mix: 0.22,
      },
      reverb: {
        enabled: true,
        size: 0.58,
        decaySec: 1.9,
        damping: 0.45,
        lowCutHz: 160,
        mix: 0.24,
      },
    },
    voices: 8,
    bendRange: 2,
    velTrack: 0.45,
    spread: 0.65,
    glide: 0,
    legato: false,
    masterGain: 0.78,
  };
}

export function cloneDompicWaveParams(params: DompicWaveParams): DompicWaveParams {
  return JSON.parse(JSON.stringify(params)) as DompicWaveParams;
}

export function createDefaultDompicWaveParams(): DompicWaveParams {
  return createInitBaseParams();
}

export function normalizeDompicWaveParams(partial?: Partial<DompicWaveParams>): DompicWaveParams {
  const base = createInitBaseParams();
  if (!partial) return base;

  const partialEq = partial.fx?.eq as
    | (Partial<DompicEqParams> & {
        lowGainDb?: number;
        lowFreqHz?: number;
        midGainDb?: number;
        midFreqHz?: number;
        midQ?: number;
        highGainDb?: number;
        highFreqHz?: number;
      })
    | undefined;

  let normalizedBands = createDefaultEqBands();
  if (partialEq?.bands && partialEq.bands.length === 6) {
    normalizedBands = partialEq.bands.map((b, idx) => ({
      ...normalizedBands[idx],
      ...b,
      id: idx + 1,
    })) as DompicEqParams['bands'];
  } else if (partialEq && typeof partialEq.lowGainDb === 'number') {
    normalizedBands[0].freqHz = partialEq.lowFreqHz ?? 80;
    normalizedBands[0].gainDb = partialEq.lowGainDb ?? 0;
    normalizedBands[3].freqHz = partialEq.midFreqHz ?? 1400;
    normalizedBands[3].gainDb = partialEq.midGainDb ?? 0;
    normalizedBands[3].q = partialEq.midQ ?? 1.1;
    normalizedBands[5].freqHz = partialEq.highFreqHz ?? 6500;
    normalizedBands[5].gainDb = partialEq.highGainDb ?? 0;
  }

  let normalizedChain: DompicFxId[] = base.fx.chain;
  if (Array.isArray(partial.fx?.chain)) {
    normalizedChain = partial.fx.chain.filter(
      (id): id is DompicFxId =>
        id === 'eq' ||
        id === 'compressor' ||
        id === 'distortion' ||
        id === 'chorus' ||
        id === 'phaser' ||
        id === 'delay' ||
        id === 'reverb'
    );
  } else if (partial.fx) {
    const inferred: DompicFxId[] = [];
    if (partial.fx.eq?.enabled) inferred.push('eq');
    if (partial.fx.compressor?.enabled) inferred.push('compressor');
    if (partial.fx.distortion?.enabled) inferred.push('distortion');
    if (partial.fx.chorus?.enabled) inferred.push('chorus');
    if (partial.fx.phaser?.enabled) inferred.push('phaser');
    if (partial.fx.delay?.enabled) inferred.push('delay');
    if (partial.fx.reverb?.enabled) inferred.push('reverb');
    normalizedChain = inferred;
  }

  const normalizedEnv1 = { ...base.env1, ...(partial.env1 ?? {}) };
  const normalizedEnvelopes: [DompicEnvelopeParams, DompicEnvelopeParams, DompicEnvelopeParams] = [
    partial.envelopes?.[0] ? { ...base.envelopes[0], ...partial.envelopes[0] } : normalizedEnv1,
    partial.envelopes?.[1] ? { ...base.envelopes[1], ...partial.envelopes[1] } : base.envelopes[1],
    partial.envelopes?.[2] ? { ...base.envelopes[2], ...partial.envelopes[2] } : base.envelopes[2],
  ];

  return {
    ...base,
    ...partial,
    macros: (partial.macros?.length === 4 ? partial.macros : base.macros).map((m, idx) => ({
      ...base.macros[idx],
      ...m,
    })) as DompicWaveParams['macros'],
    oscillators: (partial.oscillators?.length === 3 ? partial.oscillators : base.oscillators).map(
      (o, idx) => ({ ...base.oscillators[idx], ...o })
    ) as DompicWaveParams['oscillators'],
    filters: (partial.filters?.length === 2 ? partial.filters : base.filters).map((f, idx) => ({
      ...base.filters[idx],
      ...f,
    })) as DompicWaveParams['filters'],
    env1: normalizedEnvelopes[0],
    envelopes: normalizedEnvelopes,
    lfos: (partial.lfos?.length === 4 ? partial.lfos : base.lfos).map((l, idx) => ({
      ...base.lfos[idx],
      ...l,
      points: Array.isArray(l.points) && l.points.length >= 2 ? l.points : base.lfos[idx].points,
    })) as DompicWaveParams['lfos'],
    rands: (partial.rands?.length === 2 ? partial.rands : base.rands).map((r, idx) => ({
      ...base.rands[idx],
      ...r,
    })) as DompicWaveParams['rands'],
    mods: Array.isArray(partial.mods) ? partial.mods : base.mods,
    fx: {
      chain: normalizedChain,
      eq: {
        enabled: partial.fx?.eq?.enabled ?? true,
        bands: normalizedBands,
      },
      compressor: {
        ...base.fx.compressor,
        ...(partial.fx?.compressor ?? {}),
        multibandEnabled: partial.fx?.compressor?.multibandEnabled ?? true,
        lowCrossHz: Math.max(60, Math.min(1200, partial.fx?.compressor?.lowCrossHz ?? 180)),
        highCrossHz: Math.max(800, Math.min(10000, partial.fx?.compressor?.highCrossHz ?? 2600)),
        kneeDb: Math.max(0, Math.min(30, partial.fx?.compressor?.kneeDb ?? 8)),
        upwardAmount: Math.max(0, Math.min(1, partial.fx?.compressor?.upwardAmount ?? 0.2)),
        satDrive: Math.max(0, Math.min(1, partial.fx?.compressor?.satDrive ?? 0.08)),
        bands: normalizeMultibandBands(partial.fx?.compressor?.bands),
      },
      distortion: {
        ...base.fx.distortion,
        ...(partial.fx?.distortion ?? {}),
        bitCrush: Math.max(0, Math.min(1, partial.fx?.distortion?.bitCrush ?? 0)),
        downsample: Math.max(0, Math.min(1, partial.fx?.distortion?.downsample ?? 0)),
      },
      chorus: { ...base.fx.chorus, ...(partial.fx?.chorus ?? {}) },
      phaser: { ...base.fx.phaser, ...(partial.fx?.phaser ?? {}) },
      delay: { ...base.fx.delay, ...(partial.fx?.delay ?? {}) },
      reverb: { ...base.fx.reverb, ...(partial.fx?.reverb ?? {}) },
    },
  };
}

export interface DompicWavePresetDef {
  name: string;
  params: DompicWaveParams;
  source?: 'factory' | 'user';
}

export const DOMPIC_WAVE_PRESETS: DompicWavePresetDef[] = (() => {
  const init = createInitBaseParams();

  const lead = createInitBaseParams();
  lead.presetName = 'Particle Lead';
  lead.macros = [
    { id: 'macro1', name: 'CORRODE', value: 0.22 },
    { id: 'macro2', name: 'MORPH', value: 0.5 },
    { id: 'macro3', name: 'MACRO 3', value: 0 },
    { id: 'macro4', name: 'MACRO 4', value: 0 },
  ];
  lead.oscillators[0].unisonVoices = 7;
  lead.oscillators[0].unisonDetune = 0.16;
  lead.oscillators[1].enabled = true;
  lead.oscillators[1].wavetableId = 'basic';
  lead.oscillators[1].wavetableName = 'Basic Shapes';
  lead.filters[0].enabled = true;
  lead.filters[0].cutoffHz = 4200;
  lead.filters[0].resonance = 0.22;
  lead.filters[0].drive = 0.14;
  lead.mods = [
    { id: 'mod_m1_c1', source: 'macro1', target: 'filter1.cutoff', amount: 0.35 },
    { id: 'mod_m2_wt', source: 'macro2', target: 'osc1.wtPos', amount: 0.25 },
  ];
  lead.fx.chain = ['eq', 'compressor', 'delay', 'reverb'];
  lead.fx.eq.bands[0].gainDb = 1.5;
  lead.fx.eq.bands[5].gainDb = 2.0;

  const supersaw = createInitBaseParams();
  supersaw.presetName = 'Hyper Supersaw';
  supersaw.oscillators[0].unisonVoices = 7;
  supersaw.oscillators[0].unisonDetune = 0.28;
  supersaw.oscillators[0].wtPos = 0.5;
  supersaw.oscillators[1].enabled = true;
  supersaw.oscillators[1].wavetableId = 'basic';
  supersaw.oscillators[1].wavetableName = 'Basic Shapes';
  supersaw.oscillators[1].pitchSemis = 12;
  supersaw.oscillators[1].unisonVoices = 5;
  supersaw.oscillators[1].unisonDetune = 0.22;
  supersaw.oscillators[1].level = 0.45;
  supersaw.oscillators[2].enabled = true;
  supersaw.oscillators[2].wavetableId = 'basic';
  supersaw.oscillators[2].wavetableName = 'Basic Shapes';
  supersaw.oscillators[2].pitchSemis = -12;
  supersaw.oscillators[2].wtPos = 0;
  supersaw.oscillators[2].level = 0.55;
  supersaw.oscillators[2].destination = 'filter1';
  supersaw.filters[0].enabled = true;
  supersaw.filters[0].cutoffHz = 6800;
  supersaw.filters[0].drive = 0.22;
  supersaw.fx.chain = ['eq', 'compressor', 'reverb'];
  supersaw.fx.reverb.mix = 0.34;
  supersaw.fx.reverb.decaySec = 2.6;

  const futurePluck = createInitBaseParams();
  futurePluck.presetName = 'Future Bass Pluck';
  futurePluck.oscillators[0].unisonVoices = 5;
  futurePluck.oscillators[0].unisonDetune = 0.2;
  futurePluck.oscillators[1].enabled = true;
  futurePluck.oscillators[1].wavetableId = 'basic';
  futurePluck.oscillators[1].wavetableName = 'Basic Shapes';
  futurePluck.oscillators[1].wtPos = 0.75;
  futurePluck.filters[0].enabled = true;
  futurePluck.filters[0].type = 'analog24';
  futurePluck.filters[0].cutoffHz = 520;
  futurePluck.filters[0].resonance = 0.32;
  futurePluck.env1.decay = 0.38;
  futurePluck.env1.sustain = 0.12;
  futurePluck.env1.release = 0.28;
  futurePluck.mods = [
    { id: 'mod_e1_f1', source: 'env1', target: 'filter1.cutoff', amount: 0.65 },
    { id: 'mod_l1_wt', source: 'lfo1', target: 'osc1.wtPos', amount: 0.2 },
  ];
  futurePluck.fx.chain = ['compressor', 'delay', 'reverb'];

  const reese = createInitBaseParams();
  reese.presetName = 'Dompic Reese Bass';
  reese.voices = 1;
  reese.legato = true;
  reese.glide = 0.24;
  reese.oscillators[0].pitchSemis = -12;
  reese.oscillators[0].wtPos = 0.52;
  reese.oscillators[0].unisonVoices = 6;
  reese.oscillators[0].unisonDetune = 0.36;
  reese.oscillators[1].enabled = true;
  reese.oscillators[1].wavetableId = 'basic';
  reese.oscillators[1].wavetableName = 'Basic Shapes';
  reese.oscillators[1].pitchSemis = -12;
  reese.oscillators[1].wtPos = 0.74;
  reese.oscillators[1].unisonVoices = 4;
  reese.oscillators[1].unisonDetune = 0.28;
  reese.oscillators[2].enabled = true;
  reese.oscillators[2].wavetableId = 'basic';
  reese.oscillators[2].wavetableName = 'Basic Shapes';
  reese.oscillators[2].pitchSemis = -24;
  reese.oscillators[2].wtPos = 0;
  reese.oscillators[2].destination = 'direct';
  reese.filters[0].enabled = true;
  reese.filters[0].type = 'analog24';
  reese.filters[0].cutoffHz = 820;
  reese.filters[0].resonance = 0.34;
  reese.filters[0].drive = 0.42;
  reese.fx.chain = ['eq', 'compressor'];
  reese.mods = [
    { id: 'mod_lfo1_f1', source: 'lfo1', target: 'filter1.cutoff', amount: 0.38 },
  ];

  const glassPad = createInitBaseParams();
  glassPad.presetName = 'Ethereal Glass Pad';
  glassPad.oscillators[0].wtPos = 0.16;
  glassPad.oscillators[0].unisonVoices = 5;
  glassPad.oscillators[0].unisonDetune = 0.22;
  glassPad.oscillators[1].enabled = true;
  glassPad.oscillators[1].wavetableId = 'basic';
  glassPad.oscillators[1].wavetableName = 'Basic Shapes';
  glassPad.oscillators[1].wtPos = 0.32;
  glassPad.oscillators[1].pitchSemis = 12;
  glassPad.oscillators[1].unisonVoices = 4;
  glassPad.oscillators[2].enabled = true;
  glassPad.oscillators[2].wavetableId = 'basic';
  glassPad.oscillators[2].wavetableName = 'Basic Shapes';
  glassPad.oscillators[2].wtPos = 0;
  glassPad.oscillators[2].pitchSemis = -12;
  glassPad.oscillators[2].destination = 'filter1';
  glassPad.env1.attack = 0.42;
  glassPad.env1.decay = 0.85;
  glassPad.env1.sustain = 0.82;
  glassPad.env1.release = 1.1;
  glassPad.filters[0].enabled = true;
  glassPad.filters[0].cutoffHz = 2100;
  glassPad.filters[1].enabled = true;
  glassPad.filters[1].type = 'highpass';
  glassPad.filters[1].cutoffHz = 180;
  glassPad.filters[1].routeOsc1 = true;
  glassPad.filters[1].routeOsc2 = true;
  glassPad.fx.chain = ['eq', 'delay', 'reverb'];
  glassPad.fx.reverb.size = 0.85;
  glassPad.fx.reverb.decaySec = 3.6;
  glassPad.fx.reverb.mix = 0.48;
  glassPad.mods = [
    { id: 'mod_l1_wt1', source: 'lfo1', target: 'osc1.wtPos', amount: 0.28 },
    { id: 'mod_l2_c1', source: 'lfo2', target: 'filter1.cutoff', amount: 0.24 },
  ];

  return [
    { name: init.presetName, params: init, source: 'factory' },
    { name: lead.presetName, params: lead, source: 'factory' },
    { name: supersaw.presetName, params: supersaw, source: 'factory' },
    { name: futurePluck.presetName, params: futurePluck, source: 'factory' },
    { name: reese.presetName, params: reese, source: 'factory' },
    { name: glassPad.presetName, params: glassPad, source: 'factory' },
  ];
})();
