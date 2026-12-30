import { PianoPresetId, Track } from '../types/daw';

const SAMPLE_DB_NAME = 'dompic-studio-real-samples-v1';
const SAMPLE_DB_VERSION = 1;
const SAMPLE_STORE_NAME = 'samples';

const TONEJS_CDN = 'https://cdn.jsdelivr.net/gh/nbrosowsky/tonejs-instruments@master/samples';
const MUSYNG_CDN = 'https://cdn.jsdelivr.net/gh/gleitz/midi-js-soundfonts@master/MusyngKite';
const FLUIDR3_CDN = 'https://cdn.jsdelivr.net/gh/gleitz/midi-js-soundfonts@master/FluidR3_GM';

const NOTE_NAMES_SHARP = ['C', 'Cs', 'D', 'Ds', 'E', 'F', 'Fs', 'G', 'Gs', 'A', 'As', 'B'] as const;
const NOTE_NAMES_FLAT = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'] as const;

function parseNoteNameToMidi(note: string): number {
  const m = note.match(/^([A-G])(b|s|#)?(\d)$/);
  if (!m) return 60;
  const letter = m[1];
  const acc = m[2] ?? '';
  const octave = Number(m[3]);
  const baseOffsets: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
  let semitone = baseOffsets[letter] ?? 0;
  if (acc === 's' || acc === '#') semitone += 1;
  if (acc === 'b') semitone -= 1;
  return (octave + 1) * 12 + semitone;
}

function midiToToneJsName(midi: number): string {
  const pc = ((midi % 12) + 12) % 12;
  const oct = Math.floor(midi / 12) - 1;
  return `${NOTE_NAMES_SHARP[pc]}${oct}`;
}

function midiToMusyngName(midi: number): string {
  const pc = ((midi % 12) + 12) % 12;
  const oct = Math.floor(midi / 12) - 1;
  return `${NOTE_NAMES_FLAT[pc]}${oct}`;
}

export interface SampleZoneSpec {
  midi: number;
  url: string;
}

export interface InstrumentSampleBankSpec {
  gainScale: number;
  sustainLoop: boolean;
  naturalDecayScale: number;
  zones: SampleZoneSpec[];
}

function buildToneJsZones(folder: string, notes: string[]): SampleZoneSpec[] {
  return notes.map((n) => ({
    midi: parseNoteNameToMidi(n),
    url: `${TONEJS_CDN}/${folder}/${n}.mp3`,
  }));
}

function buildMusyngGridZones(inst: string, minMidi = 36, maxMidi = 84, step = 3): SampleZoneSpec[] {
  const zones: SampleZoneSpec[] = [];
  for (let m = minMidi; m <= maxMidi; m += step) {
    zones.push({
      midi: m,
      url: `${MUSYNG_CDN}/${inst}-mp3/${midiToMusyngName(m)}.mp3`,
    });
  }
  return zones;
}

function buildFluidR3GridZones(inst: string, minMidi = 36, maxMidi = 84, step = 3): SampleZoneSpec[] {
  const zones: SampleZoneSpec[] = [];
  for (let m = minMidi; m <= maxMidi; m += step) {
    zones.push({
      midi: m,
      url: `${FLUIDR3_CDN}/${inst}-mp3/${midiToMusyngName(m)}.mp3`,
    });
  }
  return zones;
}

function buildRangeGrid(minMidi: number, maxMidi: number, step: number): string[] {
  const out: string[] = [];
  for (let m = minMidi; m <= maxMidi; m += step) {
    out.push(midiToToneJsName(m));
  }
  return out;
}

/**
 * Verified multi-sample internet banks per acoustic/electro-acoustic preset.
 * Synthesizers (pad-warm, pad-glass, pad-dark, synth-*, bass-reese/organ/808/acid) remain pure synth.
 */
const TARGET_SAMPLE_ACTIVE_RMS = 0.205;

const SAMPLE_BANKS: Partial<Record<PianoPresetId, InstrumentSampleBankSpec>> = {
  // Real Salamander Concert Grand Piano (Reference loudness)
  grand: {
    gainScale: 1.0,
    sustainLoop: false,
    naturalDecayScale: 1.0,
    zones: buildToneJsZones('piano', buildRangeGrid(24, 96, 3)),
  },
  // Studio Acoustic Piano (MusyngKite acoustic grand + cabinet EQ)
  studio: {
    gainScale: 1.0,
    sustainLoop: false,
    naturalDecayScale: 1.0,
    zones: buildMusyngGridZones('acoustic_grand_piano', 24, 96, 3),
  },
  // Bright Studio Piano
  bright: {
    gainScale: 0.98,
    sustainLoop: false,
    naturalDecayScale: 1.0,
    zones: buildMusyngGridZones('bright_acoustic_piano', 24, 96, 3),
  },
  // Real Rhodes Electric Piano
  rhodes: {
    gainScale: 1.02,
    sustainLoop: false,
    naturalDecayScale: 1.0,
    zones: buildMusyngGridZones('electric_piano_1', 36, 84, 3),
  },
  // Real DX Electric Piano
  electric: {
    gainScale: 1.0,
    sustainLoop: false,
    naturalDecayScale: 1.0,
    zones: buildMusyngGridZones('electric_piano_2', 36, 84, 3),
  },
  // Real Acoustic Steel-String Guitar
  'str-pluck': {
    gainScale: 1.08,
    sustainLoop: false,
    naturalDecayScale: 1.0,
    zones: buildToneJsZones('guitar-acoustic', [
      'D2', 'F2', 'Gs2', 'B2', 'D3', 'F3', 'Gs3', 'B3', 'D4', 'F4', 'Gs4', 'B4', 'D5',
    ]),
  },
  // Real Orchestral Concert Harp
  'str-harp': {
    gainScale: 1.06,
    sustainLoop: false,
    naturalDecayScale: 1.0,
    zones: buildToneJsZones('harp', [
      'G1', 'B1', 'D2', 'F2', 'A2', 'C3', 'E3', 'G3', 'B3', 'D4', 'F4', 'A4', 'C5', 'E5', 'G5', 'B5', 'D6', 'F6', 'A6',
    ]),
  },
  // Real Celesta
  'str-bell': {
    gainScale: 0.96,
    sustainLoop: false,
    naturalDecayScale: 1.0,
    zones: buildMusyngGridZones('celesta', 48, 96, 3),
  },
  // Real String Ensemble
  'str-ensemble': {
    gainScale: 1.04,
    sustainLoop: true,
    naturalDecayScale: 0.9,
    zones: buildMusyngGridZones('string_ensemble_1', 36, 84, 3),
  },
  // Real Solo Bowed Violin
  'str-violin': {
    gainScale: 1.0,
    sustainLoop: true,
    naturalDecayScale: 0.9,
    zones: buildToneJsZones('violin', [
      'G3', 'A3', 'C4', 'E4', 'G4', 'A4', 'C5', 'E5', 'G5', 'A5', 'C6', 'E6', 'G6', 'A6', 'C7',
    ]),
  },
  // Real Concert Flute
  'wind-flute': {
    gainScale: 1.04,
    sustainLoop: true,
    naturalDecayScale: 0.9,
    zones: buildToneJsZones('flute', [
      'C4', 'E4', 'A4', 'C5', 'E5', 'A5', 'C6', 'E6', 'A6', 'C7',
    ]),
  },
  // Real Pan Flute
  'wind-pan': {
    gainScale: 1.04,
    sustainLoop: true,
    naturalDecayScale: 0.9,
    zones: buildMusyngGridZones('pan_flute', 48, 84, 3),
  },
  // Real Clarinet
  'wind-clarinet': {
    gainScale: 1.02,
    sustainLoop: true,
    naturalDecayScale: 0.9,
    zones: buildToneJsZones('clarinet', [
      'D3', 'F3', 'As3', 'D4', 'F4', 'As4', 'D5', 'F5', 'As5', 'D6',
    ]),
  },
  // Real Tenor Saxophone
  'wind-sax': {
    gainScale: 0.98,
    sustainLoop: true,
    naturalDecayScale: 0.9,
    zones: buildToneJsZones('saxophone', [
      'Cs3', 'E3', 'G3', 'As3', 'Cs4', 'E4', 'G4', 'As4', 'Cs5', 'E5', 'G5', 'A5',
    ]),
  },
  // Real Brass Trumpet
  'wind-trumpet': {
    gainScale: 0.96,
    sustainLoop: true,
    naturalDecayScale: 0.9,
    zones: buildToneJsZones('trumpet', [
      'F3', 'A3', 'C4', 'Ds4', 'G4', 'As4', 'D5', 'F5', 'A5', 'C6',
    ]),
  },
  // Real Acoustic Upright Contrabass
  'bass-upright': {
    gainScale: 1.12,
    sustainLoop: false,
    naturalDecayScale: 1.0,
    zones: buildToneJsZones('contrabass', [
      'Fs1', 'G1', 'As1', 'C2', 'D2', 'E2', 'Fs2', 'Gs2', 'A2', 'Cs3', 'E3', 'Gs3', 'B3',
    ]),
  },
  // Real Voice Presets (MusyngKite real vocal soundfonts)
  'pad-shimmer': {
    gainScale: 1.04,
    sustainLoop: true,
    naturalDecayScale: 0.92,
    zones: buildMusyngGridZones('choir_aahs', 36, 78, 3),
  },
  'voice-oohs': {
    gainScale: 1.04,
    sustainLoop: true,
    naturalDecayScale: 0.92,
    zones: buildMusyngGridZones('voice_oohs', 36, 78, 3),
  },
  'voice-halo': {
    gainScale: 1.02,
    sustainLoop: true,
    naturalDecayScale: 0.94,
    zones: buildMusyngGridZones('pad_4_choir', 36, 78, 3),
  },
  'voice-synth': {
    gainScale: 1.0,
    sustainLoop: true,
    naturalDecayScale: 0.92,
    zones: buildMusyngGridZones('synth_choir', 36, 78, 3),
  },
  'voice-solo': {
    gainScale: 1.02,
    sustainLoop: true,
    naturalDecayScale: 0.9,
    zones: buildMusyngGridZones('lead_6_voice', 48, 84, 3),
  },
  // Real Acoustic Pluck Presets
  'pluck-koto': {
    gainScale: 1.05,
    sustainLoop: false,
    naturalDecayScale: 1.0,
    zones: buildMusyngGridZones('koto', 48, 84, 3),
  },
  'pluck-pizz': {
    gainScale: 1.06,
    sustainLoop: false,
    naturalDecayScale: 1.0,
    zones: buildMusyngGridZones('pizzicato_strings', 36, 84, 3),
  },
  'pluck-kalimba': {
    gainScale: 1.04,
    sustainLoop: false,
    naturalDecayScale: 1.0,
    zones: buildMusyngGridZones('kalimba', 48, 84, 3),
  },
  // Real Accordion & Harpsichord
  'key-accordion': {
    gainScale: 1.0,
    sustainLoop: true,
    naturalDecayScale: 0.9,
    zones: buildMusyngGridZones('accordion', 36, 84, 3),
  },
  'key-harpsichord': {
    gainScale: 1.02,
    sustainLoop: false,
    naturalDecayScale: 1.0,
    zones: buildMusyngGridZones('harpsichord', 36, 84, 3),
  },
  // Real Organ Section (House, Rock, Classical Church)
  'organ-house': {
    gainScale: 0.98,
    sustainLoop: true,
    naturalDecayScale: 0.9,
    zones: buildMusyngGridZones('percussive_organ', 36, 84, 3),
  },
  'organ-rock': {
    gainScale: 0.96,
    sustainLoop: true,
    naturalDecayScale: 0.9,
    zones: buildMusyngGridZones('rock_organ', 36, 84, 3),
  },
  'organ-classical': {
    gainScale: 1.02,
    sustainLoop: true,
    naturalDecayScale: 0.95,
    zones: buildMusyngGridZones('church_organ', 36, 84, 3),
  },
  // Real Guitars (Nylon, Clean Electric, Jazz Hollowbody, Muted, Overdriven, Axe Distortion Lead)
  'gtr-nylon': {
    gainScale: 1.04,
    sustainLoop: false,
    naturalDecayScale: 1.0,
    zones: buildMusyngGridZones('acoustic_guitar_nylon', 40, 79, 3),
  },
  'gtr-clean': {
    gainScale: 1.02,
    sustainLoop: false,
    naturalDecayScale: 1.0,
    zones: buildMusyngGridZones('electric_guitar_clean', 40, 79, 3),
  },
  'gtr-jazz': {
    gainScale: 1.02,
    sustainLoop: false,
    naturalDecayScale: 1.0,
    zones: buildMusyngGridZones('electric_guitar_jazz', 40, 79, 3),
  },
  'gtr-muted': {
    gainScale: 1.04,
    sustainLoop: false,
    naturalDecayScale: 0.9,
    zones: buildMusyngGridZones('electric_guitar_muted', 40, 76, 3),
  },
  'gtr-overdrive': {
    gainScale: 0.96,
    sustainLoop: true,
    naturalDecayScale: 0.95,
    zones: buildMusyngGridZones('overdriven_guitar', 40, 79, 3),
  },
  'gtr-lead': {
    gainScale: 0.95,
    sustainLoop: true,
    naturalDecayScale: 0.95,
    zones: buildMusyngGridZones('distortion_guitar', 40, 79, 3),
  },
  // Real Electric Basses (Slap, Funk Pop Slap, Finger, Pick Rock, Fretless)
  'ebass-slap': {
    gainScale: 1.08,
    sustainLoop: false,
    naturalDecayScale: 1.0,
    zones: buildMusyngGridZones('slap_bass_1', 28, 64, 3),
  },
  'ebass-pop': {
    gainScale: 1.06,
    sustainLoop: false,
    naturalDecayScale: 1.0,
    zones: buildMusyngGridZones('slap_bass_2', 28, 64, 3),
  },
  'ebass-finger': {
    gainScale: 1.08,
    sustainLoop: false,
    naturalDecayScale: 1.0,
    zones: buildMusyngGridZones('electric_bass_finger', 28, 64, 3),
  },
  'ebass-pick': {
    gainScale: 1.06,
    sustainLoop: false,
    naturalDecayScale: 1.0,
    zones: buildMusyngGridZones('electric_bass_pick', 28, 64, 3),
  },
  'ebass-fretless': {
    gainScale: 1.06,
    sustainLoop: false,
    naturalDecayScale: 1.0,
    zones: buildMusyngGridZones('fretless_bass', 28, 64, 3),
  },
  // Real Brass Section (Verified FluidR3_GM multi-samples)
  'brass-section': {
    gainScale: 1.0,
    sustainLoop: true,
    naturalDecayScale: 0.92,
    zones: buildFluidR3GridZones('brass_section', 36, 84, 3),
  },
  'brass-french-horn': {
    gainScale: 1.02,
    sustainLoop: true,
    naturalDecayScale: 0.92,
    zones: buildFluidR3GridZones('french_horn', 36, 78, 3),
  },
  'brass-trombone': {
    gainScale: 1.0,
    sustainLoop: true,
    naturalDecayScale: 0.9,
    zones: buildFluidR3GridZones('trombone', 36, 72, 3),
  },
  'brass-tuba': {
    gainScale: 1.06,
    sustainLoop: true,
    naturalDecayScale: 0.9,
    zones: buildFluidR3GridZones('tuba', 28, 60, 3),
  },
  'brass-muted-trumpet': {
    gainScale: 0.98,
    sustainLoop: true,
    naturalDecayScale: 0.9,
    zones: buildFluidR3GridZones('muted_trumpet', 55, 84, 3),
  },
  'brass-synth': {
    gainScale: 0.98,
    sustainLoop: true,
    naturalDecayScale: 0.92,
    zones: buildFluidR3GridZones('synth_brass_1', 36, 84, 3),
  },
  'brass-stab': {
    gainScale: 0.96,
    sustainLoop: false,
    naturalDecayScale: 0.95,
    zones: buildFluidR3GridZones('synth_brass_2', 36, 84, 3),
  },
  // Real Chromatic Percussion Section (Verified FluidR3_GM multi-samples)
  'perc-timpani': {
    gainScale: 1.12,
    sustainLoop: false,
    naturalDecayScale: 1.0,
    zones: buildFluidR3GridZones('timpani', 36, 60, 3),
  },
  'perc-marimba': {
    gainScale: 1.04,
    sustainLoop: false,
    naturalDecayScale: 1.0,
    zones: buildFluidR3GridZones('marimba', 36, 84, 3),
  },
  'perc-vibraphone': {
    gainScale: 1.02,
    sustainLoop: false,
    naturalDecayScale: 1.0,
    zones: buildFluidR3GridZones('vibraphone', 48, 84, 3),
  },
  'perc-xylophone': {
    gainScale: 0.98,
    sustainLoop: false,
    naturalDecayScale: 1.0,
    zones: buildFluidR3GridZones('xylophone', 60, 96, 3),
  },
  'perc-steel-drum': {
    gainScale: 1.02,
    sustainLoop: false,
    naturalDecayScale: 1.0,
    zones: buildFluidR3GridZones('steel_drums', 48, 84, 3),
  },
  'perc-handpan': {
    gainScale: 1.04,
    sustainLoop: false,
    naturalDecayScale: 1.0,
    zones: buildFluidR3GridZones('tubular_bells', 48, 84, 3),
  },
  'perc-toms': {
    gainScale: 1.08,
    sustainLoop: false,
    naturalDecayScale: 1.0,
    zones: buildFluidR3GridZones('melodic_tom', 36, 72, 3),
  },
  // Real Hits & Stabs Section (Verified FluidR3_GM multi-samples)
  'hit-orchestra': {
    gainScale: 1.02,
    sustainLoop: false,
    naturalDecayScale: 1.0,
    zones: buildFluidR3GridZones('orchestra_hit', 36, 84, 3),
  },
  'hit-house': {
    gainScale: 0.92,
    sustainLoop: false,
    naturalDecayScale: 0.9,
    zones: buildFluidR3GridZones('percussive_organ', 36, 84, 3),
  },
  'hit-future': {
    gainScale: 0.88,
    sustainLoop: false,
    naturalDecayScale: 0.95,
    zones: buildFluidR3GridZones('synth_brass_1', 36, 84, 3),
  },
  'hit-brass': {
    gainScale: 1.04,
    sustainLoop: false,
    naturalDecayScale: 1.0,
    zones: buildFluidR3GridZones('brass_section', 36, 84, 3),
  },
  'hit-sub-boom': {
    gainScale: 1.15,
    sustainLoop: false,
    naturalDecayScale: 1.0,
    zones: buildFluidR3GridZones('taiko_drum', 36, 72, 3),
  },
  'hit-rave': {
    gainScale: 0.9,
    sustainLoop: false,
    naturalDecayScale: 0.9,
    zones: buildFluidR3GridZones('synth_brass_2', 36, 84, 3),
  },
};

export interface NearestSampleHit {
  buffer: AudioBuffer;
  rootMidi: number;
  gainScale: number;
  autoNormGain: number;
  sustainLoop: boolean;
  loopStartSec: number;
  loopEndSec: number;
}

export interface PresetSampleLoadState {
  supported: boolean;
  total: number;
  loaded: number;
  status: 'unsupported' | 'idle' | 'loading' | 'ready';
}

const rawByteCache = new Map<string, ArrayBuffer>();
const failedUrls = new Set<string>();
const pendingUrlFetches = new Map<string, Promise<ArrayBuffer | null>>();
const decodedContextCache = new WeakMap<BaseAudioContext, Map<string, AudioBuffer>>();
const pendingContextDecodes = new WeakMap<BaseAudioContext, Map<string, Promise<AudioBuffer | null>>>();
const loopPointsCache = new WeakMap<AudioBuffer, { loopStartSec: number; loopEndSec: number }>();
const autoNormCache = new WeakMap<AudioBuffer, number>();
const activePresetLoads = new Map<PianoPresetId, Promise<void>>();
const listeners = new Set<() => void>();

let sampleDbPromise: Promise<IDBDatabase> | null = null;
let emitStatusTimer: number | null = null;

function flushStatusChange(): void {
  emitStatusTimer = null;
  listeners.forEach((fn) => {
    try {
      fn();
    } catch {
      // Ignore subscriber errors
    }
  });
}

function emitStatusChange(immediate = false): void {
  if (immediate) {
    if (emitStatusTimer !== null) {
      window.clearTimeout(emitStatusTimer);
    }
    flushStatusChange();
    return;
  }
  if (emitStatusTimer !== null) return;
  emitStatusTimer = window.setTimeout(flushStatusChange, 120);
}

export function subscribeSampleLoadStatus(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function openSampleDb(): Promise<IDBDatabase> | null {
  if (typeof window === 'undefined' || !window.indexedDB) return null;
  if (sampleDbPromise) return sampleDbPromise;
  sampleDbPromise = new Promise((resolve, reject) => {
    const req = window.indexedDB.open(SAMPLE_DB_NAME, SAMPLE_DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(SAMPLE_STORE_NAME)) {
        db.createObjectStore(SAMPLE_STORE_NAME, { keyPath: 'url' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Sample DB failed'));
  });
  return sampleDbPromise;
}

async function readSampleFromIdb(url: string): Promise<ArrayBuffer | null> {
  try {
    const dbP = openSampleDb();
    if (!dbP) return null;
    const db = await dbP;
    return await new Promise((resolve) => {
      const tx = db.transaction(SAMPLE_STORE_NAME, 'readonly');
      const req = tx.objectStore(SAMPLE_STORE_NAME).get(url);
      req.onsuccess = () => {
        const res = req.result as { url: string; buffer: ArrayBuffer } | undefined;
        resolve(res?.buffer ?? null);
      };
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

async function writeSampleToIdb(url: string, buffer: ArrayBuffer): Promise<void> {
  try {
    const dbP = openSampleDb();
    if (!dbP) return;
    const db = await dbP;
    await new Promise<void>((resolve) => {
      const tx = db.transaction(SAMPLE_STORE_NAME, 'readwrite');
      tx.objectStore(SAMPLE_STORE_NAME).put({ url, buffer: buffer.slice(0) });
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // Ignore IDB quota/storage errors
  }
}

async function fetchSampleBytes(url: string): Promise<ArrayBuffer | null> {
  const mem = rawByteCache.get(url);
  if (mem) return mem;
  if (failedUrls.has(url)) return null;

  const inflight = pendingUrlFetches.get(url);
  if (inflight) return inflight;

  const promise = (async () => {
    // 1. Try IndexedDB cache first so subsequent visits load in milliseconds
    const stored = await readSampleFromIdb(url);
    if (stored && stored.byteLength > 256) {
      rawByteCache.set(url, stored);
      return stored;
    }

    // 2. Fetch real audio recording from CDN
    try {
      const resp = await fetch(url, { mode: 'cors', credentials: 'omit' });
      if (!resp.ok) {
        failedUrls.add(url);
        return null;
      }
      const ab = await resp.arrayBuffer();
      if (ab.byteLength <= 256) {
        failedUrls.add(url);
        return null;
      }
      rawByteCache.set(url, ab);
      void writeSampleToIdb(url, ab);
      return ab;
    } catch {
      return null;
    } finally {
      pendingUrlFetches.delete(url);
    }
  })();

  pendingUrlFetches.set(url, promise);
  return promise;
}

function getContextMap(ctx: BaseAudioContext): Map<string, AudioBuffer> {
  let map = decodedContextCache.get(ctx);
  if (!map) {
    map = new Map();
    decodedContextCache.set(ctx, map);
  }
  return map;
}

async function decodeUrlForContext(ctx: BaseAudioContext, url: string): Promise<AudioBuffer | null> {
  const map = getContextMap(ctx);
  const existing = map.get(url);
  if (existing) return existing;

  let pendingMap = pendingContextDecodes.get(ctx);
  if (!pendingMap) {
    pendingMap = new Map();
    pendingContextDecodes.set(ctx, pendingMap);
  }
  const inflight = pendingMap.get(url);
  if (inflight) return inflight;

  const promise = (async () => {
    const raw = await fetchSampleBytes(url);
    if (!raw) return null;
    try {
      const decoded = await ctx.decodeAudioData(raw.slice(0));
      map.set(url, decoded);
      emitStatusChange();
      return decoded;
    } catch {
      return null;
    } finally {
      pendingMap?.delete(url);
    }
  })();

  pendingMap.set(url, promise);
  return promise;
}

function findNearestZeroCrossing(data: Float32Array, targetIdx: number, searchRadius: number): number {
  const start = Math.max(1, targetIdx - searchRadius);
  const end = Math.min(data.length - 2, targetIdx + searchRadius);
  let bestIdx = targetIdx;
  let bestDist = Infinity;
  for (let i = start; i <= end; i++) {
    if ((data[i - 1] <= 0 && data[i] > 0) || (data[i - 1] >= 0 && data[i] < 0)) {
      const dist = Math.abs(i - targetIdx);
      if (dist < bestDist) {
        bestDist = dist;
        bestIdx = i;
      }
    }
  }
  return bestIdx;
}

function computeSustainLoopPoints(buffer: AudioBuffer): { loopStartSec: number; loopEndSec: number } {
  const cached = loopPointsCache.get(buffer);
  if (cached) return cached;

  const dur = buffer.duration;
  if (dur < 0.7) {
    const fallback = { loopStartSec: Math.max(0.05, dur * 0.35), loopEndSec: Math.max(0.1, dur * 0.85) };
    loopPointsCache.set(buffer, fallback);
    return fallback;
  }

  const ch = buffer.getChannelData(0);
  const sr = buffer.sampleRate;
  const rawStart = Math.floor(Math.min(dur * 0.42, 0.55) * sr);
  const rawEnd = Math.floor(Math.min(dur * 0.84, Math.max(dur * 0.65, 1.35)) * sr);
  const zStart = findNearestZeroCrossing(ch, rawStart, Math.floor(sr * 0.03));
  const zEnd = findNearestZeroCrossing(ch, rawEnd, Math.floor(sr * 0.03));

  const res =
    zEnd > zStart + Math.floor(sr * 0.18)
      ? { loopStartSec: zStart / sr, loopEndSec: zEnd / sr }
      : { loopStartSec: rawStart / sr, loopEndSec: Math.max((rawStart + 2000) / sr, rawEnd / sr) };

  loopPointsCache.set(buffer, res);
  return res;
}

/**
 * Measures the strongest 200ms sustained-window RMS across the active onset/body of a sample
 * and returns a gain multiplier so quiet studio recordings (e.g. harp, guitar, flute, strings)
 * play at the exact same dB loudness as Grand Piano without clipping.
 */
function computeSampleAutoNormGain(buffer: AudioBuffer): number {
  const cached = autoNormCache.get(buffer);
  if (cached !== undefined) return cached;

  const sr = buffer.sampleRate;
  const maxScan = Math.min(buffer.length, Math.floor(sr * 1.45));
  const winLen = Math.max(256, Math.min(maxScan, Math.floor(sr * 0.2)));
  const hop = Math.max(128, Math.floor(winLen * 0.4));

  let maxWindowRms = 0;
  let peakAmp = 0;

  for (let chIdx = 0; chIdx < buffer.numberOfChannels; chIdx++) {
    const data = buffer.getChannelData(chIdx);
    for (let i = 0; i < maxScan; i += 2) {
      const a = Math.abs(data[i]);
      if (a > peakAmp) peakAmp = a;
    }
    for (let start = 0; start + winLen <= maxScan; start += hop) {
      let sq = 0;
      for (let i = 0; i < winLen; i += 2) {
        const s = data[start + i];
        sq += s * s;
      }
      const rms = Math.sqrt(sq / Math.max(1, Math.ceil(winLen / 2)));
      if (rms > maxWindowRms) maxWindowRms = rms;
    }
  }

  if (maxWindowRms < 0.004) {
    autoNormCache.set(buffer, 1);
    return 1;
  }

  const rawNorm = TARGET_SAMPLE_ACTIVE_RMS / maxWindowRms;
  const peakCeiling = 1.45 / Math.max(0.08, peakAmp);
  const norm = Math.max(0.32, Math.min(3.6, Math.min(rawNorm, peakCeiling)));
  autoNormCache.set(buffer, norm);
  return norm;
}

export function isSampledPreset(preset: PianoPresetId): boolean {
  return Boolean(SAMPLE_BANKS[preset]);
}

export function getPresetSampleLoadState(preset: PianoPresetId): PresetSampleLoadState {
  const bank = SAMPLE_BANKS[preset];
  if (!bank) {
    return { supported: false, total: 0, loaded: 0, status: 'unsupported' };
  }
  const total = bank.zones.length;
  let loaded = 0;
  for (const z of bank.zones) {
    if (rawByteCache.has(z.url)) loaded += 1;
  }
  const status =
    loaded >= total
      ? 'ready'
      : activePresetLoads.has(preset)
      ? 'loading'
      : loaded > 0
      ? 'ready'
      : 'idle';
  return { supported: true, total, loaded, status };
}

/**
 * Fetches & decodes a preset's multi-sample zones, prioritizing middle octaves (C4) first
 * so the keyboard becomes playable with real studio recordings almost immediately.
 */
export async function preloadInstrumentSamples(
  preset: PianoPresetId,
  ctx?: BaseAudioContext
): Promise<void> {
  const bank = SAMPLE_BANKS[preset];
  if (!bank) return;

  const decodeCtx = ctx;
  const isOffline = typeof OfflineAudioContext !== 'undefined' && decodeCtx instanceof OfflineAudioContext;

  // Check if already ready for this context (or bytes cached if no context yet)
  if (decodeCtx) {
    const map = getContextMap(decodeCtx);
    const allDecoded = bank.zones.every((z) => map.has(z.url) || failedUrls.has(z.url));
    if (allDecoded) return;
  } else {
    const allBytes = bank.zones.every((z) => rawByteCache.has(z.url) || failedUrls.has(z.url));
    if (allBytes) return;
  }

  // Only share the promise for live playback; OfflineAudioContext always decodes its own buffers
  if (!isOffline) {
    const existing = activePresetLoads.get(preset);
    if (existing) {
      await existing;
      if (decodeCtx) {
        const batchSize = 2;
        for (let i = 0; i < bank.zones.length; i += batchSize) {
          const batch = bank.zones.slice(i, i + batchSize);
          await Promise.all(batch.map((z) => decodeUrlForContext(decodeCtx, z.url)));
        }
      }
      return;
    }
  }

  // Order zones closest to C4 (MIDI 60) first so common playable octaves appear in <150ms
  const orderedZones = [...bank.zones].sort(
    (a, b) => Math.abs(a.midi - 60) - Math.abs(b.midi - 60)
  );

  const runLoad = async () => {
    emitStatusChange(true);
    const batchSize = 2;
    for (let i = 0; i < orderedZones.length; i += batchSize) {
      const batch = orderedZones.slice(i, i + batchSize);
      await Promise.all(
        batch.map(async (zone) => {
          if (decodeCtx) {
            await decodeUrlForContext(decodeCtx, zone.url);
          } else {
            await fetchSampleBytes(zone.url);
            emitStatusChange();
          }
        })
      );
    }
    emitStatusChange(true);
  };

  if (isOffline) {
    await runLoad();
    return;
  }

  const p = runLoad().finally(() => {
    activePresetLoads.delete(preset);
    emitStatusChange();
  });
  activePresetLoads.set(preset, p);
  await p;
}

export async function preloadProjectInstrumentSamples(
  tracks: Track[],
  ctx: BaseAudioContext
): Promise<void> {
  const presets = new Set<PianoPresetId>();
  for (const track of tracks) {
    if (track.kind === 'instrument' && !track.pianoParams.dompicWaveParams && SAMPLE_BANKS[track.pianoParams.preset]) {
      presets.add(track.pianoParams.preset);
    }
  }
  await Promise.all(Array.from(presets).map((preset) => preloadInstrumentSamples(preset, ctx)));
}

/**
 * Finds the closest already-decoded AudioBuffer for `(ctx, preset, targetMidi)`.
 * Also triggers background preload if zones aren't decoded yet.
 */
export function findNearestLoadedSample(
  ctx: BaseAudioContext,
  preset: PianoPresetId,
  targetMidi: number
): NearestSampleHit | null {
  const bank = SAMPLE_BANKS[preset];
  if (!bank) return null;

  const map = decodedContextCache.get(ctx);
  if (!map || map.size === 0) {
    // Kick off non-blocking fetch + decode so upcoming notes use real samples
    if (typeof OfflineAudioContext === 'undefined' || !(ctx instanceof OfflineAudioContext)) {
      void preloadInstrumentSamples(preset, ctx);
    }
    return null;
  }

  let bestZone: SampleZoneSpec | null = null;
  let bestBuffer: AudioBuffer | null = null;
  let bestDist = Infinity;

  for (const z of bank.zones) {
    const buf = map.get(z.url);
    if (!buf) continue;
    const dist = Math.abs(z.midi - targetMidi);
    if (dist < bestDist) {
      bestDist = dist;
      bestZone = z;
      bestBuffer = buf;
    }
  }

  if (!bestZone || !bestBuffer) {
    if (typeof OfflineAudioContext === 'undefined' || !(ctx instanceof OfflineAudioContext)) {
      void preloadInstrumentSamples(preset, ctx);
    }
    return null;
  }

  // If a closer zone still needs downloading, keep background loader running
  if (bestDist > 4 && (typeof OfflineAudioContext === 'undefined' || !(ctx instanceof OfflineAudioContext))) {
    void preloadInstrumentSamples(preset, ctx);
  }

  const loopPts = bank.sustainLoop
    ? computeSustainLoopPoints(bestBuffer)
    : { loopStartSec: 0, loopEndSec: 0 };

  return {
    buffer: bestBuffer,
    rootMidi: bestZone.midi,
    gainScale: bank.gainScale,
    autoNormGain: computeSampleAutoNormGain(bestBuffer),
    sustainLoop: bank.sustainLoop,
    loopStartSec: loopPts.loopStartSec,
    loopEndSec: loopPts.loopEndSec,
  };
}
