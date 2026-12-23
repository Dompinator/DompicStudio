export type TrackKind = 'instrument' | 'vst' | 'audio';

export type InstrumentCategoryId = 'piano' | 'synths' | 'basses';

export type PianoPresetId =
  | 'grand'
  | 'studio'
  | 'rhodes'
  | 'bright'
  | 'synth-square'
  | 'synth-sine'
  | 'synth-saw'
  | 'synth-triangle'
  | 'bass-reese'
  | 'bass-organ';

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
      { id: 'grand', label: 'Grand Piano', category: 'piano', detail: 'Warm concert body' },
      { id: 'studio', label: 'Studio Piano', category: 'piano', detail: 'Tight midrange clarity' },
      { id: 'rhodes', label: 'Warm Rhodes', category: 'piano', detail: 'Mellow electric tine' },
      { id: 'bright', label: 'Bright Keys', category: 'piano', detail: 'Crisp upper sparkle' },
    ],
  },
  {
    id: 'synths',
    label: 'Synths',
    items: [
      { id: 'synth-square', label: 'Square Wave', category: 'synths', detail: 'Hollow analog pulse' },
      { id: 'synth-sine', label: 'Sine Wave', category: 'synths', detail: 'Pure clean tone' },
      { id: 'synth-saw', label: 'Saw Wave', category: 'synths', detail: 'Rich bright harmonics' },
      { id: 'synth-triangle', label: 'Triangle Wave', category: 'synths', detail: 'Soft smooth wave' },
    ],
  },
  {
    id: 'basses',
    label: 'Basses',
    items: [
      { id: 'bass-reese', label: 'DompicReese', category: 'basses', detail: 'Thick detuned sub bass' },
      { id: 'bass-organ', label: 'Organ Bass', category: 'basses', detail: 'Classic house organ' },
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

export type BottomDockTab = 'instrument' | 'midi';

export interface MidiNote {
  id: string;
  pitch: number; // 0..127 (C4 = 60)
  startBeat: number; // Relative to clip start (0..clip.lengthBeats)
  durationBeats: number;
  velocity: number; // 1..127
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
  muted: boolean;
  solo: boolean;
  vstPluginId?: string;
  vstPluginName?: string;
  vstPluginPath?: string;
  pianoParams: PianoParams;
  vstParams: VstPreviewParams;
  clips: MidiClip[];
  audioClips?: AudioClip[];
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
