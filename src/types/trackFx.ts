import {
  DompicDistortionMode,
  DompicEqBand,
  DompicEqBandType,
  DompicLfoTempo,
  MultibandBandParams,
  createDefaultMultibandBands,
  normalizeMultibandBands,
} from './dompicWave';

export type TrackFxId =
  | 'eq'
  | 'ott'
  | 'compressor'
  | 'limiter'
  | 'deesser'
  | 'distortion'
  | 'chorus'
  | 'phaser'
  | 'reverb'
  | 'delay'
  | 'width'
  | 'filter';

export type TrackFilterMode = 'lowpass' | 'highpass' | 'bandpass';

export interface TrackFxEqBand extends Omit<DompicEqBand, 'id'> {
  type: DompicEqBandType;
  freqHz: number;
  gainDb: number;
  q: number;
  enabled: boolean;
}

export interface TrackFxParams {
  chain: TrackFxId[];
  bypassed: Partial<Record<TrackFxId, boolean>>;
  eq: {
    bands: TrackFxEqBand[];
    mix: number; // 0..1
  };
  ott: {
    depth: number; // 0..1
    time: number; // 0.15..2.0
    inGainDb: number; // -12..+12
    outGainDb: number; // -12..+12
    lowGainDb: number; // -12..+12
    midGainDb: number; // -12..+12
    highGainDb: number; // -12..+12
  };
  compressor: {
    multibandEnabled?: boolean;
    lowCrossHz?: number; // 60..1200
    highCrossHz?: number; // 800..10000
    kneeDb?: number; // 0..30
    upwardAmount?: number; // 0..1
    satDrive?: number; // 0..1
    bands?: [MultibandBandParams, MultibandBandParams, MultibandBandParams];
    thresholdDb: number; // -48..0
    ratio: number; // 1..20
    attackMs: number; // 1..150
    releaseMs: number; // 20..800
    makeupDb: number; // -6..+18
    mix: number; // 0..1
  };
  limiter: {
    gainDb: number; // 0..18
    ceilingDb: number; // -12..0
    releaseMs: number; // 10..400
    mix: number; // 0..1
  };
  deesser: {
    freqHz: number; // 3000..11000
    thresholdDb: number; // -45..0
    amount: number; // 0..1
    q: number; // 0.6..5
  };
  distortion: {
    mode: DompicDistortionMode;
    drive: number; // 0..1
    bitCrush?: number; // 0..1
    downsample?: number; // 0..1
    toneHz: number; // 400..16000
    mix: number; // 0..1
  };
  chorus: {
    voices: 2 | 4;
    rateHz: number; // 0.05..6
    depth: number; // 0..1
    delayMs: number; // 1..25
    feedback: number; // 0..0.75
    mix: number; // 0..1
  };
  phaser: {
    stages: 4 | 6;
    rateHz: number; // 0.05..6
    depth: number; // 0..1
    centerHz: number; // 120..3600
    feedback: number; // 0..0.85
    mix: number; // 0..1
  };
  reverb: {
    size: number; // 0.1..1
    decaySec: number; // 0.2..6.0
    damping: number; // 0..1
    lowCutHz: number; // 20..800
    preDelayMs: number; // 0..120
    mix: number; // 0..1
  };
  delay: {
    tempo: DompicLfoTempo;
    feedback: number; // 0..0.88
    cutoffHz: number; // 300..14000
    pingPong: boolean;
    mix: number; // 0..1
  };
  width: {
    widthPct: number; // 0..200
    bassMonoHz: number; // 20..300
  };
  filter: {
    mode: TrackFilterMode;
    cutoffHz: number; // 40..18000
    q: number; // 0.4..12
    mix: number; // 0..1
  };
}

export interface TrackFxPresetDef {
  name: string;
  fx: TrackFxParams;
  source?: 'factory' | 'user';
}

export interface TrackFxCatalogItem {
  id: TrackFxId;
  label: string;
  shortLabel: string;
  summary: string;
  accent: string;
}

export const TRACK_FX_CATALOG: TrackFxCatalogItem[] = [
  {
    id: 'eq',
    label: 'EQ (6-Dot Parametric)',
    shortLabel: 'EQ',
    summary: '6 draggable dots + resonance + live spectrum',
    accent: '#4E8CC7',
  },
  {
    id: 'ott',
    label: 'OTT Multiband',
    shortLabel: 'OTT',
    summary: '3-band upward/downward hyper compression',
    accent: '#E88D3F',
  },
  {
    id: 'compressor',
    label: 'Compressor',
    shortLabel: 'Comp',
    summary: 'Studio dynamics control with makeup gain',
    accent: '#4FA686',
  },
  {
    id: 'limiter',
    label: 'Brickwall Limiter',
    shortLabel: 'Limiter',
    summary: 'Punchy track ceiling maximizer',
    accent: '#EF4444',
  },
  {
    id: 'deesser',
    label: 'De-Esser',
    shortLabel: 'De-Esser',
    summary: 'Tame harsh vocal & synth sibilance',
    accent: '#E86BB8',
  },
  {
    id: 'distortion',
    label: 'Distortion',
    shortLabel: 'Distort',
    summary: 'Soft clip, hard clip, wavefold & bitcrush',
    accent: '#F97316',
  },
  {
    id: 'chorus',
    label: 'Chorus',
    shortLabel: 'Chorus',
    summary: 'Stereo multi-voice shimmer & width',
    accent: '#38BDF8',
  },
  {
    id: 'phaser',
    label: 'Phaser',
    shortLabel: 'Phaser',
    summary: '4/6-stage sweeping allpass notches',
    accent: '#A76FF0',
  },
  {
    id: 'reverb',
    label: 'DOMPICReverb',
    shortLabel: 'DOMPICReverb',
    summary: 'Custom lush room & hall atmosphere',
    accent: '#A855F7',
  },
  {
    id: 'delay',
    label: 'Delay',
    shortLabel: 'Delay',
    summary: 'Tempo-synced stereo & ping-pong echo',
    accent: '#34D399',
  },
  {
    id: 'width',
    label: 'Stereo Imager',
    shortLabel: 'Width',
    summary: 'Mid/Side stereo width & bass mono focus',
    accent: '#60A5FA',
  },
  {
    id: 'filter',
    label: 'Tone Filter',
    shortLabel: 'Filter',
    summary: 'Resonant LP / HP / BP sweep filter',
    accent: '#FBBF24',
  },
];

export const TRACK_FX_MIME_CHAIN = 'text/dompic-track-fx-chain';
export const TRACK_FX_MIME_SINGLE = 'text/dompic-track-fx-single';

export function createDefaultTrackEqBands(): TrackFxEqBand[] {
  return [
    { type: 'highpass', freqHz: 32, gainDb: 0, q: 0.71, enabled: false },
    { type: 'lowshelf', freqHz: 110, gainDb: 0, q: 0.75, enabled: true },
    { type: 'peaking', freqHz: 420, gainDb: 0, q: 1.2, enabled: true },
    { type: 'peaking', freqHz: 1800, gainDb: 0, q: 1.2, enabled: true },
    { type: 'highshelf', freqHz: 6800, gainDb: 0, q: 0.75, enabled: true },
    { type: 'lowpass', freqHz: 18500, gainDb: 0, q: 0.71, enabled: false },
  ];
}

export function createDefaultTrackFxParams(): TrackFxParams {
  return {
    chain: [],
    bypassed: {},
    eq: {
      bands: createDefaultTrackEqBands(),
      mix: 1,
    },
    ott: {
      depth: 0.55,
      time: 0.8,
      inGainDb: 0,
      outGainDb: 2,
      lowGainDb: 1.5,
      midGainDb: 0.5,
      highGainDb: 2.0,
    },
    compressor: {
      multibandEnabled: true,
      lowCrossHz: 180,
      highCrossHz: 2600,
      kneeDb: 8,
      upwardAmount: 0.2,
      satDrive: 0.08,
      bands: createDefaultMultibandBands(),
      thresholdDb: -18,
      ratio: 3.5,
      attackMs: 12,
      releaseMs: 140,
      makeupDb: 2,
      mix: 1,
    },
    limiter: {
      gainDb: 3.0,
      ceilingDb: -0.8,
      releaseMs: 85,
      mix: 1,
    },
    deesser: {
      freqHz: 6500,
      thresholdDb: -22,
      amount: 0.65,
      q: 1.8,
    },
    distortion: {
      mode: 'softClip',
      drive: 0.35,
      bitCrush: 0,
      downsample: 0,
      toneHz: 9500,
      mix: 0.45,
    },
    chorus: {
      voices: 4,
      rateHz: 0.75,
      depth: 0.48,
      delayMs: 8,
      feedback: 0.16,
      mix: 0.42,
    },
    phaser: {
      stages: 6,
      rateHz: 0.55,
      depth: 0.55,
      centerHz: 950,
      feedback: 0.38,
      mix: 0.48,
    },
    reverb: {
      size: 0.56,
      decaySec: 2.1,
      damping: 0.42,
      lowCutHz: 140,
      preDelayMs: 18,
      mix: 0.28,
    },
    delay: {
      tempo: '1/8',
      feedback: 0.36,
      cutoffHz: 4600,
      pingPong: true,
      mix: 0.24,
    },
    width: {
      widthPct: 120,
      bassMonoHz: 110,
    },
    filter: {
      mode: 'lowpass',
      cutoffHz: 8500,
      q: 1.1,
      mix: 1,
    },
  };
}

const VALID_FX_IDS = new Set<TrackFxId>(TRACK_FX_CATALOG.map((item) => item.id));

export function normalizeTrackFxParams(raw?: Partial<TrackFxParams> | null): TrackFxParams {
  const def = createDefaultTrackFxParams();
  if (!raw || typeof raw !== 'object') return def;

  const rawChain = Array.isArray(raw.chain) ? raw.chain : def.chain;
  const seen = new Set<TrackFxId>();
  const chain: TrackFxId[] = [];
  for (const id of rawChain) {
    if (VALID_FX_IDS.has(id) && !seen.has(id)) {
      seen.add(id);
      chain.push(id);
    }
  }

  const rawBypassed = raw.bypassed && typeof raw.bypassed === 'object' ? raw.bypassed : {};
  const bypassed: Partial<Record<TrackFxId, boolean>> = {};
  for (const id of VALID_FX_IDS) {
    if (rawBypassed[id]) bypassed[id] = true;
  }

  const rawBands = Array.isArray(raw.eq?.bands) ? raw.eq.bands : def.eq.bands;
  const bands: TrackFxEqBand[] = def.eq.bands.map((baseBand, idx) => {
    const src = rawBands[idx];
    if (!src) return { ...baseBand };
    return {
      type: src.type ?? baseBand.type,
      freqHz: Math.max(20, Math.min(20000, Number(src.freqHz) || baseBand.freqHz)),
      gainDb: Math.max(-18, Math.min(18, Number.isFinite(src.gainDb) ? Number(src.gainDb) : baseBand.gainDb)),
      q: Math.max(0.25, Math.min(10, Number(src.q) || baseBand.q)),
      enabled: src.enabled !== false,
    };
  });

  return {
    chain,
    bypassed,
    eq: {
      bands,
      mix: Math.max(0, Math.min(1, raw.eq?.mix ?? def.eq.mix)),
    },
    ott: { ...def.ott, ...(raw.ott ?? {}) },
    compressor: {
      ...def.compressor,
      ...(raw.compressor ?? {}),
      multibandEnabled: raw.compressor?.multibandEnabled ?? true,
      lowCrossHz: Math.max(60, Math.min(1200, raw.compressor?.lowCrossHz ?? 180)),
      highCrossHz: Math.max(800, Math.min(10000, raw.compressor?.highCrossHz ?? 2600)),
      kneeDb: Math.max(0, Math.min(30, raw.compressor?.kneeDb ?? 8)),
      upwardAmount: Math.max(0, Math.min(1, raw.compressor?.upwardAmount ?? 0.2)),
      satDrive: Math.max(0, Math.min(1, raw.compressor?.satDrive ?? 0.08)),
      bands: normalizeMultibandBands(raw.compressor?.bands),
    },
    limiter: { ...def.limiter, ...(raw.limiter ?? {}) },
    deesser: { ...def.deesser, ...(raw.deesser ?? {}) },
    distortion: {
      ...def.distortion,
      ...(raw.distortion ?? {}),
      bitCrush: Math.max(0, Math.min(1, raw.distortion?.bitCrush ?? 0)),
      downsample: Math.max(0, Math.min(1, raw.distortion?.downsample ?? 0)),
    },
    chorus: { ...def.chorus, ...(raw.chorus ?? {}) },
    phaser: { ...def.phaser, ...(raw.phaser ?? {}) },
    reverb: { ...def.reverb, ...(raw.reverb ?? {}) },
    delay: { ...def.delay, ...(raw.delay ?? {}) },
    width: { ...def.width, ...(raw.width ?? {}) },
    filter: { ...def.filter, ...(raw.filter ?? {}) },
  };
}

export function cloneTrackFxParams(fx: TrackFxParams): TrackFxParams {
  return normalizeTrackFxParams(JSON.parse(JSON.stringify(fx)) as Partial<TrackFxParams>);
}

export const FACTORY_TRACK_FX_PRESETS: TrackFxPresetDef[] = [
  {
    name: 'Clean (Empty Rack)',
    source: 'factory',
    fx: createDefaultTrackFxParams(),
  },
  {
    name: 'OTT Future Polish',
    source: 'factory',
    fx: (() => {
      const p = createDefaultTrackFxParams();
      p.chain = ['eq', 'ott', 'width', 'reverb', 'limiter'];
      p.eq.bands[0] = { type: 'highpass', freqHz: 65, gainDb: 0, q: 0.71, enabled: true };
      p.eq.bands[4] = { type: 'highshelf', freqHz: 7500, gainDb: 2.5, q: 0.75, enabled: true };
      p.ott = { depth: 0.62, time: 0.65, inGainDb: 0.5, outGainDb: 2.2, lowGainDb: 1.5, midGainDb: 0.5, highGainDb: 3.0 };
      p.width = { widthPct: 132, bassMonoHz: 115 };
      p.reverb = { size: 0.52, decaySec: 1.8, damping: 0.45, lowCutHz: 220, preDelayMs: 22, mix: 0.22 };
      p.limiter = { gainDb: 2.5, ceilingDb: -0.6, releaseMs: 70, mix: 1 };
      return p;
    })(),
  },
  {
    name: 'Vocal Clarity + De-Ess',
    source: 'factory',
    fx: (() => {
      const p = createDefaultTrackFxParams();
      p.chain = ['eq', 'deesser', 'compressor', 'delay', 'reverb', 'limiter'];
      p.eq.bands[0] = { type: 'highpass', freqHz: 95, gainDb: 0, q: 0.75, enabled: true };
      p.eq.bands[2] = { type: 'peaking', freqHz: 320, gainDb: -2.2, q: 1.6, enabled: true };
      p.eq.bands[4] = { type: 'highshelf', freqHz: 8500, gainDb: 3.2, q: 0.8, enabled: true };
      p.deesser = { freqHz: 6800, thresholdDb: -24, amount: 0.72, q: 2.1 };
      p.compressor = { thresholdDb: -20, ratio: 4, attackMs: 8, releaseMs: 120, makeupDb: 3.5, mix: 1 };
      p.delay = { tempo: '1/8', feedback: 0.28, cutoffHz: 3200, pingPong: true, mix: 0.16 };
      p.reverb = { size: 0.55, decaySec: 2.0, damping: 0.48, lowCutHz: 250, preDelayMs: 28, mix: 0.26 };
      p.limiter = { gainDb: 2.0, ceilingDb: -0.8, releaseMs: 80, mix: 1 };
      return p;
    })(),
  },
  {
    name: 'Punchy Drum & Bass Bus',
    source: 'factory',
    fx: (() => {
      const p = createDefaultTrackFxParams();
      p.chain = ['eq', 'distortion', 'compressor', 'ott', 'limiter'];
      p.eq.bands[1] = { type: 'lowshelf', freqHz: 95, gainDb: 2.8, q: 0.75, enabled: true };
      p.eq.bands[3] = { type: 'peaking', freqHz: 2400, gainDb: 2.0, q: 1.2, enabled: true };
      p.distortion = { mode: 'softClip', drive: 0.28, toneHz: 11000, mix: 0.34 };
      p.compressor = { thresholdDb: -16, ratio: 4.5, attackMs: 18, releaseMs: 105, makeupDb: 2.5, mix: 0.85 };
      p.ott = { depth: 0.35, time: 0.5, inGainDb: 0, outGainDb: 1.5, lowGainDb: 2.2, midGainDb: 0, highGainDb: 1.5 };
      p.limiter = { gainDb: 3.5, ceilingDb: -0.5, releaseMs: 55, mix: 1 };
      return p;
    })(),
  },
  {
    name: 'Lush DOMPIC Space',
    source: 'factory',
    fx: (() => {
      const p = createDefaultTrackFxParams();
      p.chain = ['chorus', 'phaser', 'delay', 'reverb', 'width'];
      p.chorus = { voices: 4, rateHz: 0.55, depth: 0.58, delayMs: 9.5, feedback: 0.2, mix: 0.48 };
      p.phaser = { stages: 6, rateHz: 0.35, depth: 0.42, centerHz: 850, feedback: 0.35, mix: 0.32 };
      p.delay = { tempo: '1/4', feedback: 0.42, cutoffHz: 4200, pingPong: true, mix: 0.3 };
      p.reverb = { size: 0.82, decaySec: 3.8, damping: 0.38, lowCutHz: 180, preDelayMs: 24, mix: 0.46 };
      p.width = { widthPct: 145, bassMonoHz: 120 };
      return p;
    })(),
  },
];
