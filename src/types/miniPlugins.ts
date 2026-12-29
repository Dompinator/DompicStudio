export type MiniPluginId = '3xosc' | 'retro' | 'pluck';

export type MiniOscWave = 'sine' | 'triangle' | 'sawtooth' | 'square';

export interface MiniPluginParams {
  pluginId: MiniPluginId;
  mode: number;
  k1: number; // 0..1 (Cutoff / Bit Crunch / String Decay)
  k2: number; // 0..1 (Resonance / Vibrato / Pick Position)
  k3: number; // 0..1 (Attack / Pitch Snap / Damping)
  k4: number; // 0..1 (Release / Noise Mix / Body & Width)
  octave: number; // 1..5
  seed: number; // 1..9999

  // DompicRETRO Glide
  glideEnabled?: boolean;
  glideMs?: number; // 10..350 ms

  // Dompic3xOsc 3-oscillator matrix
  osc1Wave?: MiniOscWave;
  osc2Wave?: MiniOscWave;
  osc3Wave?: MiniOscWave;
  osc2Semi?: number; // -24..+24
  osc3Semi?: number; // -24..+24
  osc1Detune?: number; // -50..+50 cents
  osc2Detune?: number; // -50..+50 cents
  osc3Detune?: number; // -50..+50 cents
  osc1Level?: number; // 0..1
  osc2Level?: number; // 0..1
  osc3Level?: number; // 0..1
}

export interface MiniPluginDef {
  id: MiniPluginId;
  name: string;
  category: 'Synth' | 'Chiptune' | 'Physical';
  badge: string;
  accent: string;
  tagline: string;
  modeLabel: string;
  modes: string[];
  defaults: Omit<MiniPluginParams, 'pluginId'>;
}

export const MINI_PLUGIN_DEFS: MiniPluginDef[] = [
  {
    id: '3xosc',
    name: 'Dompic3xOsc',
    category: 'Synth',
    badge: '3xOsc',
    accent: '#F59E0B',
    tagline: '3-oscillator subtractive synth with independent waveforms, tuning, and filter',
    modeLabel: 'Voice Mode',
    modes: ['Poly Synth', 'Stereo Wide', 'Octave Stack', 'Power Fifth'],
    defaults: {
      mode: 0,
      k1: 0.72,
      k2: 0.18,
      k3: 0.04,
      k4: 0.28,
      octave: 3,
      seed: 101,
      osc1Wave: 'sawtooth',
      osc2Wave: 'square',
      osc3Wave: 'sine',
      osc2Semi: 0,
      osc3Semi: -12,
      osc1Detune: -8,
      osc2Detune: 8,
      osc3Detune: 0,
      osc1Level: 0.85,
      osc2Level: 0.55,
      osc3Level: 0.65,
    },
  },
  {
    id: 'retro',
    name: 'DompicRETRO',
    category: 'Chiptune',
    badge: 'RETRO',
    accent: '#34D399',
    tagline: '8-bit console synth with pulse duty, chip arpeggio, bit-crunch & smooth Glide',
    modeLabel: 'Chip Channel',
    modes: [
      '50% Square',
      '25% Pulse',
      '12.5% Razor Pulse',
      '4-Bit Triangle',
      'NES Chip Arp',
      'Retro Noise',
    ],
    defaults: {
      mode: 1,
      k1: 0.22,
      k2: 0.24,
      k3: 0.2,
      k4: 0.08,
      octave: 4,
      seed: 808,
      glideEnabled: true,
      glideMs: 75,
    },
  },
  {
    id: 'pluck',
    name: 'ClassiPluck',
    category: 'Physical',
    badge: 'String',
    accent: '#38BDF8',
    tagline: 'True Karplus-Strong waveguide physical string synthesizer with pick & body modeling',
    modeLabel: 'String Material',
    modes: [
      'Acoustic Steel Pick',
      'Warm Nylon Finger',
      'Concert Harp',
      'Silk Koto Snap',
      'Muted Bass Pluck',
    ],
    defaults: {
      mode: 0,
      k1: 0.62, // Decay
      k2: 0.28, // Pick Position (Bridge -> Neck)
      k3: 0.34, // String Damping
      k4: 0.48, // Body Resonance & Stereo
      octave: 3,
      seed: 410,
    },
  },
];

const MINI_PLUGIN_MAP = new Map<MiniPluginId, MiniPluginDef>(
  MINI_PLUGIN_DEFS.map((d) => [d.id, d])
);

const VALID_WAVES = new Set<MiniOscWave>(['sine', 'triangle', 'sawtooth', 'square']);

export function resolveLegacyPluginId(rawId?: string): MiniPluginId {
  if (rawId === 'chiptune' || rawId === 'retro') return 'retro';
  if (rawId === 'pluck') return 'pluck';
  return '3xosc';
}

export function getMiniPluginDef(id?: MiniPluginId | string): MiniPluginDef {
  const resolved = id && MINI_PLUGIN_MAP.has(id as MiniPluginId) ? (id as MiniPluginId) : resolveLegacyPluginId(id);
  return MINI_PLUGIN_MAP.get(resolved) || MINI_PLUGIN_DEFS[0];
}

export function createDefaultMiniPluginParams(pluginId: MiniPluginId | string = '3xosc'): MiniPluginParams {
  const def = getMiniPluginDef(pluginId);
  return {
    pluginId: def.id,
    ...def.defaults,
  };
}

export function normalizeMiniPluginParams(
  raw?: Partial<MiniPluginParams> | null,
  fallbackId?: MiniPluginId | string
): MiniPluginParams {
  const resolvedId = raw?.pluginId
    ? getMiniPluginDef(raw.pluginId).id
    : getMiniPluginDef(fallbackId).id;
  const def = getMiniPluginDef(resolvedId);
  const clamp01 = (v: unknown, fb: number) =>
    typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : fb;
  const clampRange = (v: unknown, min: number, max: number, fb: number) =>
    typeof v === 'number' && Number.isFinite(v) ? Math.max(min, Math.min(max, v)) : fb;
  const wave = (v: unknown, fb: MiniOscWave): MiniOscWave =>
    typeof v === 'string' && VALID_WAVES.has(v as MiniOscWave) ? (v as MiniOscWave) : fb;

  return {
    pluginId: def.id,
    mode:
      typeof raw?.mode === 'number' && Number.isFinite(raw.mode)
        ? Math.max(0, Math.min(def.modes.length - 1, Math.round(raw.mode)))
        : def.defaults.mode,
    k1: clamp01(raw?.k1, def.defaults.k1),
    k2: clamp01(raw?.k2, def.defaults.k2),
    k3: clamp01(raw?.k3, def.defaults.k3),
    k4: clamp01(raw?.k4, def.defaults.k4),
    octave: Math.round(clampRange(raw?.octave, 1, 5, def.defaults.octave)),
    seed: Math.round(clampRange(raw?.seed, 1, 9999, def.defaults.seed)),
    glideEnabled:
      typeof raw?.glideEnabled === 'boolean'
        ? raw.glideEnabled
        : Boolean(def.defaults.glideEnabled),
    glideMs: Math.round(clampRange(raw?.glideMs, 10, 350, def.defaults.glideMs ?? 75)),
    osc1Wave: wave(raw?.osc1Wave, def.defaults.osc1Wave ?? 'sawtooth'),
    osc2Wave: wave(raw?.osc2Wave, def.defaults.osc2Wave ?? 'square'),
    osc3Wave: wave(raw?.osc3Wave, def.defaults.osc3Wave ?? 'sine'),
    osc2Semi: Math.round(clampRange(raw?.osc2Semi, -24, 24, def.defaults.osc2Semi ?? 0)),
    osc3Semi: Math.round(clampRange(raw?.osc3Semi, -24, 24, def.defaults.osc3Semi ?? -12)),
    osc1Detune: Math.round(clampRange(raw?.osc1Detune, -50, 50, def.defaults.osc1Detune ?? -8)),
    osc2Detune: Math.round(clampRange(raw?.osc2Detune, -50, 50, def.defaults.osc2Detune ?? 8)),
    osc3Detune: Math.round(clampRange(raw?.osc3Detune, -50, 50, def.defaults.osc3Detune ?? 0)),
    osc1Level: clamp01(raw?.osc1Level, def.defaults.osc1Level ?? 0.85),
    osc2Level: clamp01(raw?.osc2Level, def.defaults.osc2Level ?? 0.55),
    osc3Level: clamp01(raw?.osc3Level, def.defaults.osc3Level ?? 0.65),
  };
}
