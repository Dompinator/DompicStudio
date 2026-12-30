export type DompicOscDest = 'filter1' | 'filter2' | 'filter1+2' | 'effects' | 'direct';
export type DompicWarpMode =
  | 'none'
  | 'sync'
  | 'fm'
  | 'bend'
  | 'pwm'
  | 'fmFromOsc2'
  | 'fmFromOsc3'
  | 'rmFromOsc2'
  | 'rmFromOsc3';

export type DompicUnisonStack = 'normal' | 'fifth' | 'octave' | 'power' | 'chord';

export interface DompicOscParams {
  enabled: boolean;
  wavetableId: string; // 'basic' | 'init' | 'whiteNoise' | 'pinkNoise' | 'vowel' | 'monster' | 'metallic' | 'harmonic' | 'spectral' | 'audioSample' | 'custom' | custom file id
  wavetableName: string;
  customWave?: number[]; // 128..2048 normalized samples [-1..1] for pen-drawn / dropped audio wavetables
  audioFileName?: string;
  sampleAssetId?: string; // IndexedDB asset id for full pitched audio-file oscillator playback
  sampleName?: string;
  sampleRootMidi?: number; // Auto-detected or manual root MIDI note (e.g. 60 = C4)
  sampleRootCents?: number; // Auto-detected fine tuning offset (-50..+50 cents)
  samplePeaks?: number[]; // Compact 96-bar waveform peaks for OscillatorCard display
  sampleLoop?: boolean; // Loop loaded audio sample seamlessly while held
  sampleConfidence?: number; // 0..1 pitch detector confidence
  pitchSemis: number; // -24..24
  fineCents: number; // -100..100
  level: number; // 0..1
  pan: number; // -1..1
  wtPos: number; // 0..1
  unisonVoices: number; // 1..16
  unisonDetune: number; // 0..1 (0%..100% -> 0..50 cents spread)
  unisonBlend?: number; // 0..1 (0% = center only, 100% = equal unison voices)
  unisonStack?: DompicUnisonStack;
  phase: number; // 0..1 (0..360 deg)
  phaseRand: number; // 0..1 (0..100%)
  warpMode: DompicWarpMode;
  warpAmount: number; // 0..1
  destination: DompicOscDest;
}

export interface DompicMacro {
  id: string; // 'macro1', 'macro2', ...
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
export type DompicLfoTempo =
  | '1/1'
  | '1/2'
  | '1/4'
  | '1/4T'
  | '1/8'
  | '1/8D'
  | '1/8T'
  | '1/16'
  | '1/16T'
  | '1/32';

export interface DompicLfoPoint {
  x: number; // 0..1 normalized phase
  y: number; // 0..1 amplitude
}

export interface DompicLfoParams {
  id: string; // 'lfo1', 'lfo2', ...
  shape: DompicLfoShape;
  mode: DompicLfoMode;
  tempo: DompicLfoTempo;
  smooth: number; // 0..1
  delay: number; // 0..2 s
  stereo: number; // 0..1
  points: DompicLfoPoint[];
}

export type DompicFilterType =
  | 'analog12'
  | 'analog24'
  | 'notchBlend'
  | 'bandpass'
  | 'highpass'
  | 'formant'
  | 'combPlus'
  | 'combMinus';

export interface DompicFilterParams {
  enabled: boolean;
  type: DompicFilterType;
  cutoffHz: number; // 20..20000
  resonance: number; // 0..1
  blend?: number; // 0..1 (0 = LP, 0.5 = BP/Notch, 1 = HP)
  drive: number; // 0..1
  mix: number; // 0..1
  keyTrack: number; // 0..1
  routeOsc1: boolean;
  routeOsc2: boolean;
  routeOsc3: boolean;
  routeOtherFilter: boolean;
}

export function isBlendableFilterType(type: DompicFilterType): boolean {
  return (
    type === 'analog12' ||
    type === 'analog24' ||
    type === 'bandpass' ||
    type === 'highpass' ||
    type === 'notchBlend'
  );
}

export function getDefaultFilterBlend(type: DompicFilterType): number {
  if (type === 'highpass') return 1;
  if (type === 'bandpass' || type === 'notchBlend') return 0.5;
  return 0;
}

export function computeFilterBlendWeights(blend: number): {
  lp: number;
  mid: number;
  hp: number;
} {
  const b = Math.max(0, Math.min(1, blend));
  return {
    lp: b <= 0.5 ? Math.cos(b * Math.PI) : 0,
    mid: Math.sin(b * Math.PI),
    hp: b >= 0.5 ? Math.sin((b - 0.5) * Math.PI) : 0,
  };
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
  | 'velocity'
  | (string & {});

export type DompicModTargetId =
  | 'osc1.wtPos'
  | 'osc1.level'
  | 'osc1.pan'
  | 'osc1.unisonDetune'
  | 'osc1.unisonBlend'
  | 'osc1.warpAmount'
  | 'osc1.pitchSemis'
  | 'osc2.wtPos'
  | 'osc2.level'
  | 'osc2.pan'
  | 'osc2.unisonDetune'
  | 'osc2.unisonBlend'
  | 'osc2.warpAmount'
  | 'osc2.pitchSemis'
  | 'osc3.wtPos'
  | 'osc3.level'
  | 'osc3.pan'
  | 'osc3.unisonDetune'
  | 'osc3.unisonBlend'
  | 'osc3.warpAmount'
  | 'osc3.pitchSemis'
  | 'filter1.cutoff'
  | 'filter1.resonance'
  | 'filter1.blend'
  | 'filter1.drive'
  | 'filter1.mix'
  | 'filter2.cutoff'
  | 'filter2.resonance'
  | 'filter2.blend'
  | 'filter2.drive'
  | 'filter2.mix'
  | 'fx.distortionDrive'
  | 'fx.distortionMix'
  | 'fx.chorusMix'
  | 'fx.phaserRate'
  | 'fx.phaserMix'
  | 'fx.hyperMix'
  | 'fx.delayMix'
  | 'fx.reverbMix'
  | 'master.gain'
  | (string & {});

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

export type DompicCompressorMode = 'multiband' | 'singleBand' | 'lowBand' | 'highBand';

export interface MultibandBandParams {
  thresholdDb: number; // -48..0 (upper / downward threshold)
  lowerThresholdDb?: number; // -72..-12 (lower / upward threshold)
  ratio: number; // 1..20 (downward ratio)
  upRatio: number; // 0..1 (upward OTT-style lift)
  attackMs: number; // 1..150
  releaseMs: number; // 20..800
  gainDb: number; // -18..18
  solo: boolean;
  muted: boolean;
}

export interface DompicCompressorParams {
  enabled: boolean;
  mode?: DompicCompressorMode;
  multibandEnabled?: boolean;
  mix?: number; // 0..1
  lowCrossHz?: number; // 60..1200
  highCrossHz?: number; // 800..10000
  kneeDb?: number; // 0..30
  upwardAmount?: number; // 0..1
  satDrive?: number; // 0..1
  bands?: [MultibandBandParams, MultibandBandParams, MultibandBandParams];
  thresholdDb: number; // -48..0
  lowerThresholdDb?: number; // -72..-12 (single-band upward threshold)
  ratio: number; // 1..20
  attackMs: number; // 1..150
  releaseMs: number; // 20..800
  gainDb: number; // -12..24
}

export function resolveCompressorMode(comp: {
  mode?: DompicCompressorMode;
  multibandEnabled?: boolean;
}): DompicCompressorMode {
  if (
    comp.mode === 'multiband' ||
    comp.mode === 'singleBand' ||
    comp.mode === 'lowBand' ||
    comp.mode === 'highBand'
  ) {
    return comp.mode;
  }
  return comp.multibandEnabled === false ? 'singleBand' : 'multiband';
}

export function createDefaultMultibandBands(): [
  MultibandBandParams,
  MultibandBandParams,
  MultibandBandParams,
] {
  return [
    { thresholdDb: -22, lowerThresholdDb: -34, ratio: 4.0, upRatio: 0.35, attackMs: 18, releaseMs: 150, gainDb: 1.5, solo: false, muted: false },
    { thresholdDb: -18, lowerThresholdDb: -36, ratio: 3.5, upRatio: 0.3, attackMs: 12, releaseMs: 130, gainDb: 0.5, solo: false, muted: false },
    { thresholdDb: -24, lowerThresholdDb: -32, ratio: 4.5, upRatio: 0.38, attackMs: 8, releaseMs: 110, gainDb: 1.5, solo: false, muted: false },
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
      lowerThresholdDb: Math.max(
        -72,
        Math.min(-12, Number.isFinite(src.lowerThresholdDb) ? Number(src.lowerThresholdDb) : b.lowerThresholdDb ?? -34)
      ),
      ratio: Math.max(1, Math.min(20, Number.isFinite(src.ratio) ? Number(src.ratio) : b.ratio)),
      upRatio: Math.max(0, Math.min(1, Number.isFinite(src.upRatio) ? Number(src.upRatio) : b.upRatio)),
      attackMs: Math.max(1, Math.min(150, Number.isFinite(src.attackMs) ? Number(src.attackMs) : b.attackMs)),
      releaseMs: Math.max(20, Math.min(800, Number.isFinite(src.releaseMs) ? Number(src.releaseMs) : b.releaseMs)),
      gainDb: Math.max(-18, Math.min(18, Number.isFinite(src.gainDb) ? Number(src.gainDb) : b.gainDb)),
      solo: Boolean(src.solo),
      muted: Boolean(src.muted),
    };
  }) as [MultibandBandParams, MultibandBandParams, MultibandBandParams];
}

export type DompicDistortionMode =
  | 'softClip'
  | 'hardClip'
  | 'tube'
  | 'fold'
  | 'fuzz'
  | 'bitcrush'
  | 'downsample';

export interface DompicDistortionParams {
  enabled: boolean;
  mode: DompicDistortionMode;
  drive: number; // 0..1
  bitCrush?: number; // 0..1 (16-bit -> 2-bit quantizer)
  downsample?: number; // 0..1 (1x -> 32x sample rate decimation)
  subSafe?: boolean; // keeps <120Hz clean & mono while saturating mids/highs
  toneHz: number; // 600..18000
  mix: number; // 0..1
}

export interface DompicHyperParams {
  enabled: boolean;
  rateHz: number; // 0.1..5
  detune: number; // 0..1
  size: number; // 0..1 (short stereo dimension room)
  width: number; // 0..1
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
  | 'hyper'
  | 'delay'
  | 'reverb';

export interface DompicFxParams {
  chain: DompicFxId[]; // Ordered list of effects added to the rack
  eq: DompicEqParams;
  compressor: DompicCompressorParams;
  distortion: DompicDistortionParams;
  chorus: DompicChorusParams;
  phaser: DompicPhaserParams;
  hyper?: DompicHyperParams;
  delay: DompicDelayParams;
  reverb: DompicReverbParams;
}

export interface DompicSubOscParams {
  enabled: boolean;
  octave: -1 | -2;
  shape: 'sine' | 'triangle';
  level: number; // 0..1
  directOut: boolean; // bypasses filters & FX for locked clean mono sub
}

export interface DompicWaveParams {
  presetName: string;
  macros: DompicMacro[];
  oscillators: DompicOscParams[];
  subOsc?: DompicSubOscParams;
  serialFilterRouting?: boolean; // when true, Filter 1 feeds into Filter 2
  filters: [DompicFilterParams, DompicFilterParams];
  env1: DompicEnvelopeParams;
  envelopes: DompicEnvelopeParams[];
  lfos: DompicLfoParams[];
  rands: [DompicRandParams, DompicRandParams];
  mods: DompicModRoute[];
  fx: DompicFxParams;
  voices: number; // 1..32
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

export interface BuiltinWavetableDef {
  id: string;
  name: string;
  category: 'Core' | 'Noise' | 'Bass';
}

export const BUILTIN_WAVETABLES: BuiltinWavetableDef[] = [
  { id: 'basic', name: 'Basic Shapes', category: 'Core' },
  { id: 'init', name: 'Init', category: 'Core' },
  { id: 'whiteNoise', name: 'White Noise', category: 'Noise' },
  { id: 'pinkNoise', name: 'Pink Noise', category: 'Noise' },
  { id: 'vowel', name: 'Vowel Formant', category: 'Bass' },
  { id: 'monster', name: 'Monster Growl', category: 'Bass' },
  { id: 'metallic', name: 'Metallic FM', category: 'Bass' },
  { id: 'harmonic', name: 'Harmonic Reese', category: 'Bass' },
  { id: 'spectral', name: 'Spectral Buzz', category: 'Bass' },
];

export function evaluateBuiltinWavetableSample(
  wavetableId: string,
  wtPos: number,
  phase01: number
): number {
  const p = ((phase01 % 1) + 1) % 1;
  const w = Math.max(0, Math.min(1, wtPos));
  const twoPi = Math.PI * 2;

  if (wavetableId === 'whiteNoise') {
    const h = Math.sin(Math.floor(p * 128 + 1) * 12.9898 + w * 78.233) * 43758.5453;
    return (h - Math.floor(h)) * 2 - 1;
  }
  if (wavetableId === 'pinkNoise') {
    // Smooth low-weighted deterministic pseudo-pink spectrum for waveform preview
    const a = Math.sin(p * twoPi * 3 + 0.4) * 0.35;
    const b = Math.sin(p * twoPi * 7 + 1.9) * 0.25;
    const c = Math.sin(p * twoPi * 15 + 2.7) * 0.18;
    const d = Math.sin(p * twoPi * 31 + 0.8) * 0.12;
    const e = (Math.sin(Math.floor(p * 64 + 1) * 31.71 + w * 19.3) * 43758.5453) % 1;
    return Math.max(-1, Math.min(1, a + b + c + d + (e * 2 - 1) * 0.22));
  }
  if (wavetableId === 'vowel') {
    const f1 = 2 + w * 4;
    const f2 = 6 + Math.sin(w * Math.PI) * 7;
    const carrier = Math.sin(p * twoPi);
    const body = Math.sin(p * twoPi * f1) * Math.pow(0.5 + 0.5 * Math.cos(p * twoPi), 1.4);
    const formant = Math.sin(p * twoPi * f2) * 0.45 * Math.pow(0.5 + 0.5 * Math.cos(p * twoPi), 2.1);
    return Math.max(-1, Math.min(1, Math.tanh((carrier * 0.55 + body * 0.85 + formant) * 1.35)));
  }
  if (wavetableId === 'monster') {
    const saw = p * 2 - 1;
    const foldAmt = 1.4 + w * 5.2;
    const folded = Math.sin(saw * foldAmt * Math.PI);
    const sub = Math.sin(p * twoPi) * 0.45;
    return Math.max(-1, Math.min(1, folded * 0.72 + sub));
  }
  if (wavetableId === 'metallic') {
    const ratio = 3 + Math.round(w * 9) * 0.5;
    const mod = Math.sin(p * twoPi * ratio) * (0.9 + w * 1.8);
    return Math.max(-1, Math.min(1, Math.sin(p * twoPi + mod * 1.15) * 0.85 + Math.sin(p * twoPi * 5) * 0.18));
  }
  if (wavetableId === 'harmonic') {
    let sum = 0;
    const maxK = 3 + Math.round(w * 11);
    for (let k = 1; k <= maxK; k++) {
      const tilt = k % 2 === 0 ? 0.55 : 1.0;
      sum += (tilt / Math.pow(k, 0.72)) * Math.sin(p * twoPi * k + w * k * 0.35);
    }
    return Math.max(-1, Math.min(1, sum * 0.68));
  }
  if (wavetableId === 'spectral') {
    const sm = Math.sin(p * twoPi * 2) * 0.6 + Math.sin(p * twoPi * (4 + w * 10)) * 0.5;
    const phaseSmear = Math.sin(p * twoPi + Math.sin(p * twoPi * 3) * (0.5 + w * 2.2));
    return Math.max(-1, Math.min(1, Math.tanh((phaseSmear * 0.75 + sm * 0.42) * 1.3)));
  }
  if (wavetableId === 'init') {
    return p < 0.5 ? p * 2 : p * 2 - 2;
  }
  return evaluateBasicShapesSample(w, p);
}

export function evaluateOscSample(osc: DompicOscParams, phase01: number): number {
  const effectiveWarp =
    osc.warpMode === 'fmFromOsc2' || osc.warpMode === 'fmFromOsc3'
      ? 'fm'
      : osc.warpMode === 'rmFromOsc2' || osc.warpMode === 'rmFromOsc3'
      ? 'none'
      : osc.warpMode;
  const warped = applyWarpToPhase(phase01 + (osc.phase - 0.5), effectiveWarp, osc.warpAmount);
  if (osc.customWave && osc.customWave.length >= 16) {
    return evaluateCustomWaveSample(osc.customWave, warped);
  }
  return evaluateBuiltinWavetableSample(osc.wavetableId, osc.wtPos, warped);
}

export function getBasicShapesLabel(wtPos: number): string {
  if (wtPos < 0.12) return 'Basic Shapes · Sine';
  if (wtPos < 0.37) return 'Basic Shapes · Triangle';
  if (wtPos < 0.62) return 'Basic Shapes · Saw';
  if (wtPos < 0.87) return 'Basic Shapes · Square';
  return 'Basic Shapes · Pulse';
}

export function getOscWavetableLabel(osc: DompicOscParams): string {
  if (osc.wavetableId === 'audioSample' && osc.sampleAssetId) {
    return osc.sampleName || osc.wavetableName || osc.audioFileName || 'Audio Sample';
  }
  if (osc.customWave && osc.customWave.length >= 16) {
    return osc.wavetableName || osc.audioFileName || 'Custom Wave';
  }
  const builtin = BUILTIN_WAVETABLES.find((b) => b.id === osc.wavetableId);
  if (builtin && builtin.id !== 'basic') {
    return builtin.name;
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
    case '1/4T':
      return (secPerBeat * 2) / 3;
    case '1/8':
      return secPerBeat * 0.5;
    case '1/8D':
      return secPerBeat * 0.75;
    case '1/8T':
      return secPerBeat / 3;
    case '1/16':
      return secPerBeat * 0.25;
    case '1/16T':
      return secPerBeat / 6;
    case '1/32':
      return secPerBeat * 0.125;
  }
}

export const MOD_SOURCE_META: Record<
  string,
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

export function getModSourceMeta(id: string): { label: string; short: string; color: string } {
  const hit = MOD_SOURCE_META[id];
  if (hit) return hit;
  if (id.startsWith('macro')) {
    const n = id.replace('macro', '');
    return { label: `Macro ${n}`, short: `M${n}`, color: '#38BDF8' };
  }
  if (id.startsWith('env')) {
    const n = id.replace('env', '');
    return { label: `Env ${n}`, short: `E${n}`, color: '#38BDF8' };
  }
  if (id.startsWith('lfo')) {
    const n = id.replace('lfo', '');
    return { label: `LFO ${n}`, short: `L${n}`, color: '#38BDF8' };
  }
  return { label: id.toUpperCase(), short: id.slice(0, 3).toUpperCase(), color: '#38BDF8' };
}

export const MOD_TARGET_LABELS: Record<string, string> = {
  'osc1.wtPos': 'Osc 1 Wavetable',
  'osc1.level': 'Osc 1 Level',
  'osc1.pan': 'Osc 1 Pan',
  'osc1.unisonDetune': 'Osc 1 Detune',
  'osc1.unisonBlend': 'Osc 1 Blend',
  'osc1.warpAmount': 'Osc 1 Warp',
  'osc1.pitchSemis': 'Osc 1 Pitch',
  'osc2.wtPos': 'Osc 2 Wavetable',
  'osc2.level': 'Osc 2 Level',
  'osc2.pan': 'Osc 2 Pan',
  'osc2.unisonDetune': 'Osc 2 Detune',
  'osc2.unisonBlend': 'Osc 2 Blend',
  'osc2.warpAmount': 'Osc 2 Warp',
  'osc2.pitchSemis': 'Osc 2 Pitch',
  'osc3.wtPos': 'Osc 3 Wavetable',
  'osc3.level': 'Osc 3 Level',
  'osc3.pan': 'Osc 3 Pan',
  'osc3.unisonDetune': 'Osc 3 Detune',
  'osc3.unisonBlend': 'Osc 3 Blend',
  'osc3.warpAmount': 'Osc 3 Warp',
  'osc3.pitchSemis': 'Osc 3 Pitch',
  'filter1.cutoff': 'Filter 1 Cutoff',
  'filter1.resonance': 'Filter 1 Res',
  'filter1.blend': 'Filter 1 Blend',
  'filter1.drive': 'Filter 1 Drive',
  'filter1.mix': 'Filter 1 Mix',
  'filter2.cutoff': 'Filter 2 Cutoff',
  'filter2.resonance': 'Filter 2 Res',
  'filter2.blend': 'Filter 2 Blend',
  'filter2.drive': 'Filter 2 Drive',
  'filter2.mix': 'Filter 2 Mix',
  'fx.distortionDrive': 'Distortion Drive',
  'fx.distortionMix': 'Distortion Mix',
  'fx.chorusMix': 'Chorus Mix',
  'fx.phaserRate': 'Phaser Rate',
  'fx.phaserMix': 'Phaser Mix',
  'fx.hyperMix': 'Hyper Mix',
  'fx.delayMix': 'Delay Mix',
  'fx.reverbMix': 'Reverb Mix',
  'master.gain': 'Master Out',
};

export function getModTargetLabel(target: string): string {
  const hit = MOD_TARGET_LABELS[target];
  if (hit) return hit;
  const m = target.match(/^osc(\d+)\.(\w+)$/);
  if (m) {
    return `Osc ${m[1]} ${m[2]}`;
  }
  return target;
}

export function createDefaultOsc(index: number): DompicOscParams {
  return {
    enabled: index === 0,
    wavetableId: index === 0 ? 'basic' : 'init',
    wavetableName: index === 0 ? 'Basic Shapes' : 'Init',
    pitchSemis: index === 2 ? -12 : 0,
    fineCents: 0,
    level: index === 0 ? 0.78 : index === 1 ? 0.65 : 0.5,
    pan: 0,
    wtPos: index === 2 ? 0.75 : 0.5,
    unisonVoices: 1,
    unisonDetune: index === 0 ? 0 : 0.08,
    unisonBlend: 0.75,
    unisonStack: 'normal',
    phase: 0.5,
    phaseRand: 1,
    warpMode: 'none',
    warpAmount: 0,
    destination: index === 1 ? 'filter1+2' : index === 2 ? 'effects' : 'filter1',
  };
}

export function createDefaultEnvelope(): DompicEnvelopeParams {
  return { delay: 0, attack: 0.015, hold: 0, decay: 0.45, sustain: 0.35, release: 0.32 };
}

export function createDefaultLfo(index: number): DompicLfoParams {
  const shapes: DompicLfoShape[] = ['triangle', 'sine', 'sawDown', 'square'];
  const shape = shapes[index % shapes.length];
  return {
    id: `lfo${index + 1}`,
    shape,
    mode: 'trigger',
    tempo: index === 0 ? '1/2' : '1/4',
    smooth: 0,
    delay: 0,
    stereo: 0,
    points: getPresetLfoPoints(shape),
  };
}

export function createDefaultMacro(index: number): DompicMacro {
  return {
    id: `macro${index + 1}`,
    name: `MACRO ${index + 1}`,
    value: 0,
  };
}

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
        blend: 0,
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
        blend: 0,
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
        mode: 'multiband',
        multibandEnabled: true,
        mix: 1,
        lowCrossHz: 180,
        highCrossHz: 2600,
        kneeDb: 8,
        upwardAmount: 0.2,
        satDrive: 0.08,
        bands: createDefaultMultibandBands(),
        thresholdDb: -16,
        lowerThresholdDb: -36,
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
        subSafe: false,
        toneHz: 6800,
        mix: 0.65,
      },
      hyper: {
        enabled: true,
        rateHz: 1.2,
        detune: 0.35,
        size: 0.28,
        width: 0.72,
        mix: 0.45,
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
    subOsc: {
      enabled: false,
      octave: -1,
      shape: 'sine',
      level: 0.55,
      directOut: true,
    },
    serialFilterRouting: false,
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
        id === 'hyper' ||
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
    if (partial.fx.hyper?.enabled) inferred.push('hyper');
    if (partial.fx.delay?.enabled) inferred.push('delay');
    if (partial.fx.reverb?.enabled) inferred.push('reverb');
    normalizedChain = inferred;
  }

  const normalizedEnv1 = { ...base.env1, ...(partial.env1 ?? {}) };
  const rawEnvs = Array.isArray(partial.envelopes) && partial.envelopes.length >= 1
    ? partial.envelopes
    : base.envelopes;
  const normalizedEnvelopes: DompicEnvelopeParams[] = rawEnvs.map((e, idx) => ({
    ...(base.envelopes[idx] ?? createDefaultEnvelope()),
    ...(idx === 0 && !partial.envelopes?.[0] ? normalizedEnv1 : e),
  }));
  while (normalizedEnvelopes.length < 3) {
    normalizedEnvelopes.push(base.envelopes[normalizedEnvelopes.length] ?? createDefaultEnvelope());
  }

  const rawMacros = Array.isArray(partial.macros) && partial.macros.length >= 1 ? partial.macros : base.macros;
  const normalizedMacros: DompicMacro[] = rawMacros.map((m, idx) => ({
    ...(base.macros[idx] ?? createDefaultMacro(idx)),
    ...m,
    id: m.id || `macro${idx + 1}`,
  }));

  const rawOscs = Array.isArray(partial.oscillators) && partial.oscillators.length >= 1 ? partial.oscillators : base.oscillators;
  const normalizedOscs: DompicOscParams[] = rawOscs.map((o, idx) => {
    const def = base.oscillators[idx] ?? createDefaultOsc(idx);
    const merged = { ...def, ...o };
    const stack =
      merged.unisonStack === 'fifth' ||
      merged.unisonStack === 'octave' ||
      merged.unisonStack === 'power' ||
      merged.unisonStack === 'chord'
        ? merged.unisonStack
        : 'normal';
    return {
      ...merged,
      unisonVoices: Math.max(1, Math.min(16, Math.round(Number.isFinite(merged.unisonVoices) ? merged.unisonVoices : def.unisonVoices))),
      unisonBlend: Math.max(0, Math.min(1, Number.isFinite(merged.unisonBlend) ? Number(merged.unisonBlend) : 0.75)),
      unisonStack: stack,
    };
  });

  const rawLfos = Array.isArray(partial.lfos) && partial.lfos.length >= 1 ? partial.lfos : base.lfos;
  const normalizedLfos: DompicLfoParams[] = rawLfos.map((l, idx) => {
    const def = base.lfos[idx] ?? createDefaultLfo(idx);
    return {
      ...def,
      ...l,
      id: l.id || `lfo${idx + 1}`,
      points: Array.isArray(l.points) && l.points.length >= 2 ? l.points : def.points,
    };
  });

  return {
    ...base,
    ...partial,
    voices: Math.max(1, Math.min(32, Math.round(Number.isFinite(partial.voices) ? Number(partial.voices) : base.voices))),
    macros: normalizedMacros,
    oscillators: normalizedOscs,
    subOsc: {
      enabled: partial.subOsc?.enabled ?? false,
      octave: partial.subOsc?.octave === -2 ? -2 : -1,
      shape: partial.subOsc?.shape === 'triangle' ? 'triangle' : 'sine',
      level: Math.max(0, Math.min(1, partial.subOsc?.level ?? 0.55)),
      directOut: partial.subOsc?.directOut ?? true,
    },
    serialFilterRouting: Boolean(partial.serialFilterRouting),
    filters: (partial.filters?.length === 2 ? partial.filters : base.filters).map((f, idx) => {
      const merged = {
        ...base.filters[idx],
        ...f,
      };
      const rawBlend =
        typeof f.blend === 'number' && Number.isFinite(f.blend)
          ? Math.max(0, Math.min(1, f.blend))
          : getDefaultFilterBlend(merged.type);
      return {
        ...merged,
        blend: rawBlend,
      };
    }) as DompicWaveParams['filters'],
    env1: normalizedEnvelopes[0],
    envelopes: normalizedEnvelopes,
    lfos: normalizedLfos,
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
        mode: resolveCompressorMode(partial.fx?.compressor ?? base.fx.compressor),
        multibandEnabled: resolveCompressorMode(partial.fx?.compressor ?? base.fx.compressor) !== 'singleBand',
        mix: Math.max(0, Math.min(1, partial.fx?.compressor?.mix ?? 1)),
        lowCrossHz: Math.max(60, Math.min(1200, partial.fx?.compressor?.lowCrossHz ?? 180)),
        highCrossHz: Math.max(800, Math.min(10000, partial.fx?.compressor?.highCrossHz ?? 2600)),
        kneeDb: Math.max(0, Math.min(30, partial.fx?.compressor?.kneeDb ?? 8)),
        upwardAmount: Math.max(0, Math.min(1, partial.fx?.compressor?.upwardAmount ?? 0.2)),
        satDrive: Math.max(0, Math.min(1, partial.fx?.compressor?.satDrive ?? 0.08)),
        lowerThresholdDb: Math.max(-72, Math.min(-12, partial.fx?.compressor?.lowerThresholdDb ?? -36)),
        bands: normalizeMultibandBands(partial.fx?.compressor?.bands),
      },
      distortion: {
        ...base.fx.distortion,
        ...(partial.fx?.distortion ?? {}),
        bitCrush: Math.max(0, Math.min(1, partial.fx?.distortion?.bitCrush ?? 0)),
        downsample: Math.max(0, Math.min(1, partial.fx?.distortion?.downsample ?? 0)),
        subSafe: Boolean(partial.fx?.distortion?.subSafe),
      },
      hyper: {
        ...base.fx.hyper!,
        ...(partial.fx?.hyper ?? {}),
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

  const yoiGrowl = createInitBaseParams();
  yoiGrowl.presetName = 'Yoi Growl';
  yoiGrowl.voices = 1;
  yoiGrowl.legato = true;
  yoiGrowl.glide = 0.08;
  yoiGrowl.subOsc = { enabled: true, octave: -1, shape: 'sine', level: 0.72, directOut: true };
  yoiGrowl.serialFilterRouting = true;
  yoiGrowl.oscillators[0].wavetableId = 'vowel';
  yoiGrowl.oscillators[0].wavetableName = 'Vowel Formant';
  yoiGrowl.oscillators[0].pitchSemis = -12;
  yoiGrowl.oscillators[0].wtPos = 0.35;
  yoiGrowl.oscillators[0].unisonVoices = 3;
  yoiGrowl.oscillators[0].unisonDetune = 0.14;
  yoiGrowl.oscillators[0].warpMode = 'fmFromOsc2';
  yoiGrowl.oscillators[0].warpAmount = 0.56;
  yoiGrowl.oscillators[1].enabled = true;
  yoiGrowl.oscillators[1].wavetableId = 'basic';
  yoiGrowl.oscillators[1].wavetableName = 'Basic Shapes';
  yoiGrowl.oscillators[1].wtPos = 0;
  yoiGrowl.oscillators[1].pitchSemis = 0;
  yoiGrowl.oscillators[1].level = 0.55;
  yoiGrowl.filters[0].enabled = true;
  yoiGrowl.filters[0].type = 'formant';
  yoiGrowl.filters[0].cutoffHz = 620;
  yoiGrowl.filters[0].resonance = 0.72;
  yoiGrowl.filters[0].drive = 0.38;
  yoiGrowl.filters[1].enabled = true;
  yoiGrowl.filters[1].type = 'analog24';
  yoiGrowl.filters[1].cutoffHz = 2400;
  yoiGrowl.filters[1].resonance = 0.28;
  yoiGrowl.lfos[0].tempo = '1/8T';
  yoiGrowl.mods = [
    { id: 'mod_yoi_f1', source: 'lfo1', target: 'filter1.cutoff', amount: 0.72 },
    { id: 'mod_yoi_warp', source: 'lfo1', target: 'osc1.warpAmount', amount: 0.52 },
  ];
  yoiGrowl.fx.chain = ['distortion', 'compressor', 'eq'];
  yoiGrowl.fx.distortion.mode = 'tube';
  yoiGrowl.fx.distortion.drive = 0.58;
  yoiGrowl.fx.distortion.subSafe = true;
  yoiGrowl.fx.distortion.mix = 0.85;
  yoiGrowl.fx.compressor.upwardAmount = 0.55;
  yoiGrowl.fx.compressor.satDrive = 0.25;

  const tearout = createInitBaseParams();
  tearout.presetName = 'Tearout Metallic';
  tearout.voices = 1;
  tearout.legato = true;
  tearout.subOsc = { enabled: true, octave: -2, shape: 'sine', level: 0.78, directOut: true };
  tearout.oscillators[0].wavetableId = 'metallic';
  tearout.oscillators[0].wavetableName = 'Metallic FM';
  tearout.oscillators[0].pitchSemis = -12;
  tearout.oscillators[0].wtPos = 0.62;
  tearout.oscillators[0].warpMode = 'fmFromOsc2';
  tearout.oscillators[0].warpAmount = 0.74;
  tearout.oscillators[1].enabled = true;
  tearout.oscillators[1].wavetableId = 'monster';
  tearout.oscillators[1].wavetableName = 'Monster Growl';
  tearout.oscillators[1].pitchSemis = 7;
  tearout.oscillators[1].level = 0.42;
  tearout.oscillators[2].enabled = true;
  tearout.oscillators[2].wavetableId = 'whiteNoise';
  tearout.oscillators[2].wavetableName = 'White Noise';
  tearout.oscillators[2].level = 0.22;
  tearout.filters[0].enabled = true;
  tearout.filters[0].type = 'combPlus';
  tearout.filters[0].cutoffHz = 440;
  tearout.filters[0].resonance = 0.78;
  tearout.filters[0].drive = 0.52;
  tearout.lfos[0].tempo = '1/8';
  tearout.mods = [
    { id: 'mod_tear_f1', source: 'lfo1', target: 'filter1.cutoff', amount: 0.45 },
    { id: 'mod_tear_fm', source: 'lfo1', target: 'osc1.warpAmount', amount: 0.45 },
  ];
  tearout.fx.chain = ['distortion', 'hyper', 'compressor'];
  tearout.fx.distortion.mode = 'fold';
  tearout.fx.distortion.drive = 0.64;
  tearout.fx.distortion.bitCrush = 0.28;
  tearout.fx.distortion.downsample = 0.16;
  tearout.fx.distortion.subSafe = true;
  tearout.fx.compressor.upwardAmount = 0.68;

  const riddim = createInitBaseParams();
  riddim.presetName = 'Riddim Square';
  riddim.voices = 1;
  riddim.subOsc = { enabled: true, octave: -1, shape: 'triangle', level: 0.7, directOut: true };
  riddim.oscillators[0].wavetableId = 'monster';
  riddim.oscillators[0].wavetableName = 'Monster Growl';
  riddim.oscillators[0].pitchSemis = -12;
  riddim.oscillators[0].warpMode = 'rmFromOsc2';
  riddim.oscillators[0].warpAmount = 0.55;
  riddim.oscillators[1].enabled = true;
  riddim.oscillators[1].wavetableId = 'basic';
  riddim.oscillators[1].wavetableName = 'Basic Shapes';
  riddim.oscillators[1].wtPos = 0.75;
  riddim.oscillators[1].pitchSemis = -5;
  riddim.oscillators[1].level = 0.55;
  riddim.filters[0].enabled = true;
  riddim.filters[0].type = 'notchBlend';
  riddim.filters[0].cutoffHz = 950;
  riddim.filters[0].resonance = 0.65;
  riddim.lfos[0].tempo = '1/4';
  riddim.lfos[0].shape = 'sawUp';
  riddim.lfos[0].points = getPresetLfoPoints('sawUp');
  riddim.mods = [
    { id: 'mod_rid_f1', source: 'lfo1', target: 'filter1.cutoff', amount: 0.65 },
    { id: 'mod_rid_lvl', source: 'lfo1', target: 'osc1.level', amount: 0.45 },
  ];
  riddim.fx.chain = ['distortion', 'phaser', 'compressor'];
  riddim.fx.distortion.mode = 'hardClip';
  riddim.fx.distortion.drive = 0.55;
  riddim.fx.distortion.subSafe = true;

  return [
    { name: init.presetName, params: init, source: 'factory' },
    { name: yoiGrowl.presetName, params: yoiGrowl, source: 'factory' },
    { name: tearout.presetName, params: tearout, source: 'factory' },
    { name: riddim.presetName, params: riddim, source: 'factory' },
    { name: lead.presetName, params: lead, source: 'factory' },
    { name: supersaw.presetName, params: supersaw, source: 'factory' },
    { name: futurePluck.presetName, params: futurePluck, source: 'factory' },
    { name: reese.presetName, params: reese, source: 'factory' },
    { name: glassPad.presetName, params: glassPad, source: 'factory' },
  ];
})();
