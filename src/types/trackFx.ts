import {
  DompicCompressorMode,
  DompicDistortionMode,
  DompicEqBand,
  DompicEqBandType,
  DompicLfoTempo,
  MultibandBandParams,
  createDefaultMultibandBands,
  normalizeMultibandBands,
  resolveCompressorMode,
} from './dompicWave';

export type TrackFxId =
  | 'eq'
  | 'ott'
  | 'compressor'
  | 'limiter'
  | 'deesser'
  | 'distortion'
  | 'multiamp'
  | 'saturator'
  | 'exciter'
  | 'chorus'
  | 'flanger'
  | 'phaser'
  | 'tremolo'
  | 'reverb'
  | 'delay'
  | 'width'
  | 'filter'
  | 'gate';

export type DompicMultiAmpPresetId =
  | 'clean-twin'
  | 'jazz-chorus'
  | 'tweed-blues'
  | 'brit-crunch'
  | 'indie-vox'
  | 'modern-metal'
  | 'djent-tight'
  | 'fuzz-stoner'
  | 'boutique-lead'
  | 'bass-svt';

export type DompicMultiAmpCharacter = 'clean' | 'tweed' | 'brit' | 'metal' | 'fuzz' | 'bass';

export interface DompicMultiAmpPresetDef {
  id: DompicMultiAmpPresetId;
  name: string;
  voicing: string;
  character: DompicMultiAmpCharacter;
  hpHz: number;
  midFreqHz: number;
  cabQ: number;
  gain: number;
  bassDb: number;
  midDb: number;
  trebleDb: number;
  presenceDb: number;
  cabHz: number;
  outputDb: number;
}

export const DOMPIC_MULTIAMP_PRESETS: DompicMultiAmpPresetDef[] = [
  {
    id: 'clean-twin',
    name: '01 · Clean Twin',
    voicing: 'Sparkle Clean',
    character: 'clean',
    hpHz: 65,
    midFreqHz: 680,
    cabQ: 0.9,
    gain: 0.22,
    bassDb: 1.5,
    midDb: -1.5,
    trebleDb: 3.0,
    presenceDb: 2.5,
    cabHz: 7800,
    outputDb: 0.5,
  },
  {
    id: 'jazz-chorus',
    name: '02 · Jazz Chorus',
    voicing: 'Studio Clean',
    character: 'clean',
    hpHz: 75,
    midFreqHz: 850,
    cabQ: 0.75,
    gain: 0.14,
    bassDb: 0.5,
    midDb: -2.0,
    trebleDb: 2.0,
    presenceDb: 1.5,
    cabHz: 8600,
    outputDb: 0.8,
  },
  {
    id: 'tweed-blues',
    name: '03 · Tweed Blues',
    voicing: 'Warm Breakup',
    character: 'tweed',
    hpHz: 85,
    midFreqHz: 760,
    cabQ: 1.15,
    gain: 0.44,
    bassDb: 2.0,
    midDb: 2.8,
    trebleDb: 1.2,
    presenceDb: 1.5,
    cabHz: 5200,
    outputDb: 0,
  },
  {
    id: 'brit-crunch',
    name: '04 · British Crunch',
    voicing: 'Plexi Drive',
    character: 'brit',
    hpHz: 110,
    midFreqHz: 1100,
    cabQ: 1.35,
    gain: 0.58,
    bassDb: 1.0,
    midDb: 3.8,
    trebleDb: 2.8,
    presenceDb: 3.2,
    cabHz: 4800,
    outputDb: -0.5,
  },
  {
    id: 'indie-vox',
    name: '05 · Indie Chime',
    voicing: 'Top Boost',
    character: 'tweed',
    hpHz: 120,
    midFreqHz: 1350,
    cabQ: 1.1,
    gain: 0.48,
    bassDb: -0.5,
    midDb: 1.8,
    trebleDb: 4.5,
    presenceDb: 4.0,
    cabHz: 6200,
    outputDb: 0,
  },
  {
    id: 'modern-metal',
    name: '06 · Modern Metal',
    voicing: 'Recto High Gain',
    character: 'metal',
    hpHz: 135,
    midFreqHz: 950,
    cabQ: 1.55,
    gain: 0.84,
    bassDb: 3.2,
    midDb: -3.2,
    trebleDb: 3.6,
    presenceDb: 4.5,
    cabHz: 4400,
    outputDb: -1.8,
  },
  {
    id: 'djent-tight',
    name: '07 · Djent Tight',
    voicing: 'Surgical Precision',
    character: 'metal',
    hpHz: 185,
    midFreqHz: 1450,
    cabQ: 1.4,
    gain: 0.78,
    bassDb: -1.5,
    midDb: 4.2,
    trebleDb: 4.0,
    presenceDb: 5.2,
    cabHz: 5100,
    outputDb: -1.4,
  },
  {
    id: 'fuzz-stoner',
    name: '08 · Stoner Fuzz',
    voicing: 'Vintage Sludge',
    character: 'fuzz',
    hpHz: 55,
    midFreqHz: 540,
    cabQ: 1.45,
    gain: 0.88,
    bassDb: 4.8,
    midDb: 2.0,
    trebleDb: -1.2,
    presenceDb: 0.5,
    cabHz: 3600,
    outputDb: -2.0,
  },
  {
    id: 'boutique-lead',
    name: '09 · Boutique Lead',
    voicing: 'Liquid Sustain',
    character: 'brit',
    hpHz: 115,
    midFreqHz: 1200,
    cabQ: 1.25,
    gain: 0.72,
    bassDb: 0.5,
    midDb: 4.6,
    trebleDb: 2.2,
    presenceDb: 2.8,
    cabHz: 4600,
    outputDb: -1.0,
  },
  {
    id: 'bass-svt',
    name: '10 · Bass SVT',
    voicing: '8x10 Bass Stack',
    character: 'bass',
    hpHz: 36,
    midFreqHz: 480,
    cabQ: 1.1,
    gain: 0.52,
    bassDb: 4.5,
    midDb: 2.4,
    trebleDb: 1.8,
    presenceDb: 2.0,
    cabHz: 3400,
    outputDb: -0.5,
  },
];

export function getDompicMultiAmpPreset(id: string): DompicMultiAmpPresetDef {
  return DOMPIC_MULTIAMP_PRESETS.find((p) => p.id === id) ?? DOMPIC_MULTIAMP_PRESETS[3];
}

export type TrackFilterMode = 'lowpass' | 'highpass' | 'bandpass';
export type TrackTremoloMode = 'tremolo' | 'autopan';
export type TrackTremoloShape = 'sine' | 'triangle' | 'square';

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
    mode?: DompicCompressorMode;
    multibandEnabled?: boolean;
    lowCrossHz?: number; // 60..1200
    highCrossHz?: number; // 800..10000
    kneeDb?: number; // 0..30
    upwardAmount?: number; // 0..1
    satDrive?: number; // 0..1
    bands?: [MultibandBandParams, MultibandBandParams, MultibandBandParams];
    thresholdDb: number; // -48..0
    lowerThresholdDb?: number; // -72..-12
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
  multiamp: {
    preset: DompicMultiAmpPresetId;
    gain: number; // 0..1
    bassDb: number; // -12..+12
    midDb: number; // -12..+12
    trebleDb: number; // -12..+12
    presenceDb: number; // -12..+12
    cabHz: number; // 1800..11000
    outputDb: number; // -12..+12
    mix: number; // 0..1
  };
  saturator: {
    drive: number; // 0..1
    warmthDb: number; // -6..+6
    bias: number; // 0..1
    toneHz: number; // 1500..18000
    mix: number; // 0..1
  };
  exciter: {
    freqHz: number; // 1500..10000
    drive: number; // 0..1
    airDb: number; // 0..12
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
  flanger: {
    rateHz: number; // 0.05..6
    depth: number; // 0..1
    delayMs: number; // 0.4..8
    feedback: number; // -0.85..+0.85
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
  tremolo: {
    mode: TrackTremoloMode;
    shape: TrackTremoloShape;
    rateHz: number; // 0.2..16
    depth: number; // 0..1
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
  gate: {
    thresholdDb: number; // -60..0
    attackMs: number; // 0.5..50
    holdMs: number; // 10..300
    releaseMs: number; // 20..600
    rangeDb: number; // -60..0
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
  category: 'EQ & Tone' | 'Dynamics' | 'Drive & Color' | 'Modulation' | 'Space & Stereo';
  wide?: boolean;
}

export const TRACK_FX_CATALOG: TrackFxCatalogItem[] = [
  {
    id: 'eq',
    label: 'EQ (6-Dot Parametric)',
    shortLabel: 'EQ',
    summary: '6 draggable dots + resonance + live spectrum',
    accent: '#4E8CC7',
    category: 'EQ & Tone',
    wide: true,
  },
  {
    id: 'compressor',
    label: 'Compressor',
    shortLabel: 'Comp',
    summary: '3-band upward/downward studio dynamics',
    accent: '#4FA686',
    category: 'Dynamics',
    wide: true,
  },
  {
    id: 'ott',
    label: 'OTT Multiband',
    shortLabel: 'OTT',
    summary: '3-band upward/downward hyper compression',
    accent: '#E88D3F',
    category: 'Dynamics',
  },
  {
    id: 'limiter',
    label: 'Brickwall Limiter',
    shortLabel: 'Limiter',
    summary: 'Punchy track ceiling maximizer',
    accent: '#EF4444',
    category: 'Dynamics',
  },
  {
    id: 'deesser',
    label: 'De-Esser',
    shortLabel: 'De-Esser',
    summary: 'Tame harsh vocal & synth sibilance',
    accent: '#E86BB8',
    category: 'Dynamics',
  },
  {
    id: 'gate',
    label: 'Noise Gate',
    shortLabel: 'Gate',
    summary: 'Clean threshold floor & tight transient cut',
    accent: '#2DD4BF',
    category: 'Dynamics',
  },
  {
    id: 'distortion',
    label: 'Distortion',
    shortLabel: 'Distort',
    summary: 'Soft/Hard clip, wavefold, bitcrush & downsample',
    accent: '#F97316',
    category: 'Drive & Color',
  },
  {
    id: 'multiamp',
    label: 'DompicMultiAmp',
    shortLabel: 'DompicMultiAmp',
    summary: '10 amp heads + tone stack + cabinet',
    accent: '#EF4444',
    category: 'Drive & Color',
  },
  {
    id: 'saturator',
    label: 'Tape Saturator',
    shortLabel: 'Saturator',
    summary: 'Warm analog tape hysteresis & even bias',
    accent: '#FB7185',
    category: 'Drive & Color',
  },
  {
    id: 'exciter',
    label: 'Harmonic Exciter',
    shortLabel: 'Exciter',
    summary: 'Upper-band sparkle & analog air harmonics',
    accent: '#C084FC',
    category: 'Drive & Color',
  },
  {
    id: 'filter',
    label: 'Tone Filter',
    shortLabel: 'Filter',
    summary: 'Resonant LP / HP / BP sweep filter',
    accent: '#FBBF24',
    category: 'EQ & Tone',
  },
  {
    id: 'chorus',
    label: 'Chorus',
    shortLabel: 'Chorus',
    summary: 'Stereo multi-voice shimmer & width',
    accent: '#38BDF8',
    category: 'Modulation',
  },
  {
    id: 'flanger',
    label: 'Jet Flanger',
    shortLabel: 'Flanger',
    summary: 'Metallic sweeping comb-filter modulation',
    accent: '#22D3EE',
    category: 'Modulation',
  },
  {
    id: 'phaser',
    label: 'Phaser',
    shortLabel: 'Phaser',
    summary: '4/6-stage sweeping allpass notches',
    accent: '#A76FF0',
    category: 'Modulation',
  },
  {
    id: 'tremolo',
    label: 'Tremolo / Auto-Pan',
    shortLabel: 'Tremolo',
    summary: 'Tempo & LFO stereo volume/pan pulse',
    accent: '#FACC15',
    category: 'Modulation',
  },
  {
    id: 'reverb',
    label: 'DOMPICReverb',
    shortLabel: 'DOMPICReverb',
    summary: 'Custom lush room & hall atmosphere',
    accent: '#A855F7',
    category: 'Space & Stereo',
  },
  {
    id: 'delay',
    label: 'Delay',
    shortLabel: 'Delay',
    summary: 'Tempo-synced stereo & ping-pong echo',
    accent: '#34D399',
    category: 'Space & Stereo',
  },
  {
    id: 'width',
    label: 'Stereo Imager',
    shortLabel: 'Width',
    summary: 'Mid/Side stereo width & bass mono focus',
    accent: '#60A5FA',
    category: 'Space & Stereo',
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
      mode: 'multiband',
      multibandEnabled: true,
      lowCrossHz: 180,
      highCrossHz: 2600,
      kneeDb: 8,
      upwardAmount: 0.2,
      satDrive: 0.08,
      bands: createDefaultMultibandBands(),
      thresholdDb: -18,
      lowerThresholdDb: -36,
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
    multiamp: {
      preset: 'brit-crunch',
      gain: 0.58,
      bassDb: 1.0,
      midDb: 3.8,
      trebleDb: 2.8,
      presenceDb: 3.2,
      cabHz: 4800,
      outputDb: -0.5,
      mix: 1.0,
    },
    saturator: {
      drive: 0.38,
      warmthDb: 2.0,
      bias: 0.25,
      toneHz: 10500,
      mix: 0.65,
    },
    exciter: {
      freqHz: 3600,
      drive: 0.42,
      airDb: 3.5,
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
    flanger: {
      rateHz: 0.42,
      depth: 0.65,
      delayMs: 2.2,
      feedback: 0.48,
      mix: 0.48,
    },
    phaser: {
      stages: 6,
      rateHz: 0.55,
      depth: 0.55,
      centerHz: 950,
      feedback: 0.38,
      mix: 0.48,
    },
    tremolo: {
      mode: 'autopan',
      shape: 'sine',
      rateHz: 3.2,
      depth: 0.62,
      mix: 0.85,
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
    gate: {
      thresholdDb: -34,
      attackMs: 4,
      holdMs: 60,
      releaseMs: 140,
      rangeDb: -42,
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
      mode: resolveCompressorMode(raw.compressor ?? def.compressor),
      multibandEnabled: resolveCompressorMode(raw.compressor ?? def.compressor) !== 'singleBand',
      lowCrossHz: Math.max(60, Math.min(1200, raw.compressor?.lowCrossHz ?? 180)),
      highCrossHz: Math.max(800, Math.min(10000, raw.compressor?.highCrossHz ?? 2600)),
      kneeDb: Math.max(0, Math.min(30, raw.compressor?.kneeDb ?? 8)),
      upwardAmount: Math.max(0, Math.min(1, raw.compressor?.upwardAmount ?? 0.2)),
      satDrive: Math.max(0, Math.min(1, raw.compressor?.satDrive ?? 0.08)),
      lowerThresholdDb: Math.max(-72, Math.min(-12, raw.compressor?.lowerThresholdDb ?? -36)),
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
    multiamp: {
      ...def.multiamp,
      ...(raw.multiamp ?? {}),
      preset: getDompicMultiAmpPreset(raw.multiamp?.preset ?? def.multiamp.preset).id,
      gain: Math.max(0, Math.min(1, raw.multiamp?.gain ?? def.multiamp.gain)),
      bassDb: Math.max(-12, Math.min(12, raw.multiamp?.bassDb ?? def.multiamp.bassDb)),
      midDb: Math.max(-12, Math.min(12, raw.multiamp?.midDb ?? def.multiamp.midDb)),
      trebleDb: Math.max(-12, Math.min(12, raw.multiamp?.trebleDb ?? def.multiamp.trebleDb)),
      presenceDb: Math.max(-12, Math.min(12, raw.multiamp?.presenceDb ?? def.multiamp.presenceDb)),
      cabHz: Math.max(1800, Math.min(11000, raw.multiamp?.cabHz ?? def.multiamp.cabHz)),
      outputDb: Math.max(-12, Math.min(12, raw.multiamp?.outputDb ?? def.multiamp.outputDb)),
      mix: Math.max(0, Math.min(1, raw.multiamp?.mix ?? def.multiamp.mix)),
    },
    saturator: { ...def.saturator, ...(raw.saturator ?? {}) },
    exciter: { ...def.exciter, ...(raw.exciter ?? {}) },
    chorus: { ...def.chorus, ...(raw.chorus ?? {}) },
    flanger: { ...def.flanger, ...(raw.flanger ?? {}) },
    phaser: { ...def.phaser, ...(raw.phaser ?? {}) },
    tremolo: { ...def.tremolo, ...(raw.tremolo ?? {}) },
    reverb: { ...def.reverb, ...(raw.reverb ?? {}) },
    delay: { ...def.delay, ...(raw.delay ?? {}) },
    width: { ...def.width, ...(raw.width ?? {}) },
    filter: { ...def.filter, ...(raw.filter ?? {}) },
    gate: { ...def.gate, ...(raw.gate ?? {}) },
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
      p.chain = ['eq', 'ott', 'exciter', 'width', 'reverb', 'limiter'];
      p.eq.bands[0] = { type: 'highpass', freqHz: 65, gainDb: 0, q: 0.71, enabled: true };
      p.eq.bands[4] = { type: 'highshelf', freqHz: 7500, gainDb: 2.5, q: 0.75, enabled: true };
      p.ott = { depth: 0.62, time: 0.65, inGainDb: 0.5, outGainDb: 2.2, lowGainDb: 1.5, midGainDb: 0.5, highGainDb: 3.0 };
      p.exciter = { freqHz: 4200, drive: 0.35, airDb: 3.2, mix: 0.38 };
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
      p.chain = ['gate', 'eq', 'deesser', 'compressor', 'exciter', 'delay', 'reverb', 'limiter'];
      p.gate = { thresholdDb: -38, attackMs: 3, holdMs: 80, releaseMs: 160, rangeDb: -45, mix: 1 };
      p.eq.bands[0] = { type: 'highpass', freqHz: 95, gainDb: 0, q: 0.75, enabled: true };
      p.eq.bands[2] = { type: 'peaking', freqHz: 320, gainDb: -2.2, q: 1.6, enabled: true };
      p.eq.bands[4] = { type: 'highshelf', freqHz: 8500, gainDb: 3.2, q: 0.8, enabled: true };
      p.deesser = { freqHz: 6800, thresholdDb: -24, amount: 0.72, q: 2.1 };
      p.compressor = { thresholdDb: -20, ratio: 4, attackMs: 8, releaseMs: 120, makeupDb: 3.5, mix: 1 };
      p.exciter = { freqHz: 5200, drive: 0.28, airDb: 3.0, mix: 0.32 };
      p.delay = { tempo: '1/8', feedback: 0.28, cutoffHz: 3200, pingPong: true, mix: 0.16 };
      p.reverb = { size: 0.55, decaySec: 2.0, damping: 0.48, lowCutHz: 250, preDelayMs: 28, mix: 0.26 };
      p.limiter = { gainDb: 2.0, ceilingDb: -0.8, releaseMs: 80, mix: 1 };
      return p;
    })(),
  },
  {
    name: 'Analog Tape Glue',
    source: 'factory',
    fx: (() => {
      const p = createDefaultTrackFxParams();
      p.chain = ['saturator', 'eq', 'compressor', 'width', 'limiter'];
      p.saturator = { drive: 0.46, warmthDb: 2.6, bias: 0.35, toneHz: 9200, mix: 0.72 };
      p.eq.bands[0] = { type: 'highpass', freqHz: 36, gainDb: 0, q: 0.71, enabled: true };
      p.compressor = { thresholdDb: -16, ratio: 3.2, attackMs: 22, releaseMs: 140, makeupDb: 2.0, mix: 0.82 };
      p.width = { widthPct: 112, bassMonoHz: 110 };
      p.limiter = { gainDb: 2.0, ceilingDb: -0.6, releaseMs: 75, mix: 1 };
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
