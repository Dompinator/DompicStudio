import {
  DompicWaveParams,
  createDefaultDompicWaveParams,
  normalizeDompicWaveParams,
} from './dompicWave';
import {
  TrackFxParams,
  createDefaultTrackFxParams,
  normalizeTrackFxParams,
} from './trackFx';

import {
  AutomationPoint,
  DEFAULT_AUTOMATION_TARGET_ID,
  TrackAutomationState,
  TrackSidechainConfig,
  evaluateAutomationCurve,
} from './automation';

export * from './dompicWave';
export * from './trackFx';
export * from './automation';

export type TrackKind = 'instrument' | 'vst' | 'audio' | 'sampler' | 'dompicwave';

export type InstrumentCategoryId =
  | 'piano'
  | 'pads'
  | 'winds'
  | 'strings'
  | 'synths'
  | 'basses';

export type PianoPresetId =
  | 'grand'
  | 'studio'
  | 'rhodes'
  | 'bright'
  | 'electric'
  | 'pad-warm'
  | 'pad-shimmer'
  | 'pad-glass'
  | 'pad-dark'
  | 'wind-flute'
  | 'wind-pan'
  | 'wind-clarinet'
  | 'wind-sax'
  | 'str-ensemble'
  | 'str-pluck'
  | 'str-harp'
  | 'str-bell'
  | 'synth-supersaw'
  | 'synth-square'
  | 'synth-sine'
  | 'synth-saw'
  | 'synth-triangle'
  | 'bass-reese'
  | 'bass-organ'
  | 'bass-808'
  | 'bass-acid';

export interface InstrumentPresetMeta {
  id: PianoPresetId;
  label: string;
  category: InstrumentCategoryId;
  detail: string;
}

export interface InstrumentCategoryMeta {
  id: InstrumentCategoryId;
  label: string;
  items: InstrumentPresetMeta[];
}

export const INSTRUMENT_CATEGORIES: InstrumentCategoryMeta[] = [
  {
    id: 'piano',
    label: 'Piano',
    items: [
      { id: 'grand', label: 'Grand Piano', category: 'piano', detail: 'Concert felt hammer & body' },
      { id: 'studio', label: 'Studio Upright', category: 'piano', detail: 'Intimate wooden midrange' },
      { id: 'rhodes', label: 'Warm Rhodes', category: 'piano', detail: 'Electric tine with tremolo' },
      { id: 'bright', label: 'Concert Bright', category: 'piano', detail: 'Sparkling steel strings' },
      { id: 'electric', label: 'DX FM Bell Keys', category: 'piano', detail: 'Glassy 80s electric piano' },
    ],
  },
  {
    id: 'pads',
    label: 'Pads',
    items: [
      { id: 'pad-warm', label: 'Warm Analog Pad', category: 'pads', detail: 'Lush detuned stereo swell' },
      { id: 'pad-shimmer', label: 'Shimmer Choir', category: 'pads', detail: 'Airy formant vocal texture' },
      { id: 'pad-glass', label: 'Glass Cloud', category: 'pads', detail: 'Ethereal crystalline drift' },
      { id: 'pad-dark', label: 'Midnight Sub Pad', category: 'pads', detail: 'Deep moody low-end wash' },
    ],
  },
  {
    id: 'winds',
    label: 'Winds',
    items: [
      { id: 'wind-flute', label: 'Concert Flute', category: 'winds', detail: 'Breathy pipe with vibrato' },
      { id: 'wind-pan', label: 'Pan Flute', category: 'winds', detail: 'Warm airy bamboo tone' },
      { id: 'wind-clarinet', label: 'Clarinet', category: 'winds', detail: 'Hollow woody reed voice' },
      { id: 'wind-sax', label: 'Warm Sax', category: 'winds', detail: 'Smooth expressive reed' },
    ],
  },
  {
    id: 'strings',
    label: 'Strings',
    items: [
      { id: 'str-ensemble', label: 'String Ensemble', category: 'strings', detail: 'Wide bowed stereo section' },
      { id: 'str-pluck', label: 'Acoustic Pluck', category: 'strings', detail: 'Crisp woody string attack' },
      { id: 'str-harp', label: 'Concert Harp', category: 'strings', detail: 'Delicate shimmering tail' },
      { id: 'str-bell', label: 'Celesta / Bell', category: 'strings', detail: 'Glassy music-box sparkle' },
    ],
  },
  {
    id: 'synths',
    label: 'Synths',
    items: [
      { id: 'synth-supersaw', label: 'Supersaw Lead', category: 'synths', detail: '5-voice wide stereo stack' },
      { id: 'synth-square', label: 'Square Wave', category: 'synths', detail: 'Hollow analog pulse' },
      { id: 'synth-sine', label: 'Sine Wave', category: 'synths', detail: 'Pure smooth tone' },
      { id: 'synth-saw', label: 'Saw Wave', category: 'synths', detail: 'Rich bright harmonics' },
      { id: 'synth-triangle', label: 'Triangle Wave', category: 'synths', detail: 'Warm mellow wave' },
    ],
  },
  {
    id: 'basses',
    label: 'Basses',
    items: [
      { id: 'bass-reese', label: 'DompicReese', category: 'basses', detail: 'Thick detuned sub bass' },
      { id: 'bass-organ', label: 'Organ Bass', category: 'basses', detail: 'Classic house organ' },
      { id: 'bass-808', label: 'Punchy 808 Sub', category: 'basses', detail: 'Saturated pitch-drop sub' },
      { id: 'bass-acid', label: 'Acid 303 Bass', category: 'basses', detail: 'Resonant squelchy filter' },
    ],
  },
];

export function getInstrumentMeta(id: string): InstrumentPresetMeta {
  for (const cat of INSTRUMENT_CATEGORIES) {
    const found = cat.items.find((item) => item.id === id);
    if (found) return found;
  }
  return INSTRUMENT_CATEGORIES[0].items[0];
}

export type BottomDockTab = 'instrument' | 'midi' | 'effects';

export interface MidiNote {
  id: string;
  pitch: number; // 0..127 (C4 = 60)
  startBeat: number; // Relative to clip start (0..clip.lengthBeats)
  durationBeats: number;
  velocity: number; // 1..127
  slide?: boolean; // FL Studio-style slide/portamento note
}

export interface MidiClip {
  id: string;
  trackId: string;
  name: string;
  startBeat: number; // Timeline beat position (4 beats = 1 bar in 4/4)
  lengthBeats: number; // Base MIDI pattern length (starts at 4 beats = 1 Bar)
  loopBeats?: number; // Total looped playback span on timeline (>= lengthBeats)
  notes: MidiNote[];
}

export function getClipTotalBeats(clip: MidiClip): number {
  return Math.max(clip.lengthBeats, clip.loopBeats ?? clip.lengthBeats);
}

export function isClipLooped(clip: MidiClip): boolean {
  return getClipTotalBeats(clip) > clip.lengthBeats + 0.01;
}

export interface AudioClip {
  id: string;
  trackId: string;
  audioAssetId: string; // Stored in IndexedDB binary audio store (never as base64 in Firestore)
  name: string;
  startBeat: number;
  durationSec: number; // Full decoded source duration in seconds
  offsetSec: number; // Trim start offset inside source audio
  lengthBeats: number; // Displayed clip length on timeline (beats)
  peaks: number[]; // Compact normalized 0..1 waveform envelope
  gainDb?: number; // -24..+12 dB clip gain (default 0)
  transposeSemis?: number; // -24..+24 semitones pitch shift (default 0)
  playbackRate?: number; // 0.25..4.0 speed multiplier (default 1)
  fadeInBeats?: number; // 0..lengthBeats fade-in duration
  fadeOutBeats?: number; // 0..lengthBeats fade-out duration
  fadeInCurve?: number; // -1 (scoop) .. 0 (straight) .. +1 (arch/smooth)
  fadeOutCurve?: number; // -1 (scoop) .. 0 (straight) .. +1 (arch/smooth)
}

/**
 * Evaluates a normalized fade gain (0..1) where t is 0..1 from silence -> full gain,
 * and tension is -1 (concave scoop) .. 0 (linear/straight) .. +1 (convex arch).
 */
export function evaluateAudioFadeGain(t01: number, tension = 0): number {
  const t = Math.max(0, Math.min(1, t01));
  const c = Math.max(-1, Math.min(1, tension));
  if (Math.abs(c) < 0.01) return t;
  const power = 1 + Math.abs(c) * 2.4;
  return c > 0 ? 1 - Math.pow(1 - t, power) : Math.pow(t, power);
}

export const SAMPLER_PAD_LABELS = [
  'A', 'B', 'C', 'D',
  'E', 'F', 'G', 'H',
  'I', 'J', 'K', 'L',
  'M', 'N', 'O', 'P',
] as const;

export const SAMPLER_BASE_PITCH = 36; // C2 maps to pad A; 36..51 map to pads A..P
export const SAMPLER_PAD_COUNT = 16;

export interface SamplerPad {
  id: string; // 'A'..'P'
  audioAssetId: string | null; // IndexedDB binary audio store ID
  name: string;
  durationSec: number;
  gain: number; // 0..1.5
  peaks: number[]; // Compact normalized 0..1 waveform envelope
}

export function createDefaultSamplerPads(): SamplerPad[] {
  return SAMPLER_PAD_LABELS.map((label) => ({
    id: label,
    audioAssetId: null,
    name: '',
    durationSec: 0,
    gain: 1,
    peaks: [],
  }));
}

export function pitchToSamplerPadIndex(pitch: number): number {
  return pitch - SAMPLER_BASE_PITCH;
}

export function samplerPadIndexToLabel(index: number): string {
  return SAMPLER_PAD_LABELS[index] ?? String(index);
}

export interface VstPluginRef {
  id: string;
  name: string;
  vendor: string;
  path: string; // e.g. C:\Program Files\Common Files\VST3\Vital.vst3
  format: 'VST3';
  addedAt: number;
}

export interface PianoParams {
  preset: PianoPresetId;
  attack: number; // seconds
  release: number; // seconds
  brightness: number; // 0..1 filter openness
  reverb: number; // 0..1 wet send
  octave: number; // base display octave for keyboard (default 3 => C3..C5)
}

export interface VstPreviewParams {
  waveformA: OscillatorType;
  waveformB: OscillatorType;
  detune: number; // cents
  cutoff: number; // 80..12000 Hz
  resonance: number; // 0.5..14
  attack: number;
  release: number;
  previewEnabled: boolean; // Plays Web Audio fallback in preview mode
  midiOutputId: string | null; // Optional Web MIDI output device ID
  midiChannel: number; // 1..16
}

export interface Track {
  id: string;
  name: string;
  kind: TrackKind;
  color: string;
  volume: number; // 0..1
  pan?: number; // -1 (Left) .. 0 (Center) .. +1 (Right)
  muted: boolean;
  solo: boolean;
  vstPluginId?: string;
  vstPluginName?: string;
  vstPluginPath?: string;
  pianoParams: PianoParams;
  vstParams: VstPreviewParams;
  dompicWaveParams?: DompicWaveParams;
  fx?: TrackFxParams;
  automation?: TrackAutomationState;
  sidechain?: TrackSidechainConfig;
  clips: MidiClip[];
  audioClips?: AudioClip[];
  samplerPads?: SamplerPad[];
}

export function getTrackDompicWaveParams(track: Track): DompicWaveParams {
  return track.dompicWaveParams
    ? normalizeDompicWaveParams(track.dompicWaveParams)
    : createDefaultDompicWaveParams();
}

export function getTrackFxParams(track: Track): TrackFxParams {
  return track.fx ? normalizeTrackFxParams(track.fx) : createDefaultTrackFxParams();
}

export function getTrackAutomationPoints(track: Track, targetId: string): AutomationPoint[] {
  const lanes = track.automation?.lanes;
  if (!lanes || !Array.isArray(lanes[targetId]) || lanes[targetId].length === 0) {
    const baseVal = targetId === 'volume' ? track.volume : targetId === 'pan' ? 0.5 : 0.5;
    return [
      { id: 'p_start', beat: 0, value: baseVal, curve: 0 },
      { id: 'p_end', beat: 64, value: baseVal, curve: 0 },
    ];
  }
  return lanes[targetId];
}

export interface DawState {
  projectName: string;
  bpm: number;
  tracks: Track[];
  vstLibrary: VstPluginRef[];
  selectedTrackId: string | null;
  selectedClipId: string | null;
  bottomTab: BottomDockTab;
  snapBeats: number; // Timeline snap (e.g., 1, 0.5, 0.25, 4)
  pianoRollSnapBeats: number; // Piano roll snap (e.g., 1, 0.5, 0.25, 0.125)
  loopEnabled: boolean;
  loopStartBeat: number;
  loopEndBeat: number;
  metronomeEnabled: boolean;
  totalBars: number;
}

export const BEATS_PER_BAR = 4;
export const MIN_CLIP_BEATS = 1; // 1/4 bar minimum
export const DEFAULT_CLIP_BEATS = 4; // 1 Bar default

export const TRACK_COLORS = [
  '#4E8CC7', // Studio slate blue
  '#E88D3F', // Amber tangerine
  '#4FA686', // Sage teal
  '#B96F8C', // Dusty rose
  '#8A7EC8', // Muted iris
  '#C4A24E', // Warm ochre
];

export const DEFAULT_PIANO_PARAMS: PianoParams = {
  preset: 'grand',
  attack: 0.008,
  release: 0.22,
  brightness: 0.48,
  reverb: 0.12,
  octave: 3,
};

export const DEFAULT_VST_PARAMS: VstPreviewParams = {
  waveformA: 'sawtooth',
  waveformB: 'triangle',
  detune: 6,
  cutoff: 1800,
  resonance: 1.5,
  attack: 0.012,
  release: 0.18,
  previewEnabled: true,
  midiOutputId: null,
  midiChannel: 1,
};
