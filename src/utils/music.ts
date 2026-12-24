import { BEATS_PER_BAR } from '../types/daw';

export const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

export type ScaleId =
  | 'major'
  | 'minor'
  | 'major-pentatonic'
  | 'minor-pentatonic'
  | 'harmonic-minor'
  | 'melodic-minor'
  | 'dorian'
  | 'phrygian'
  | 'lydian'
  | 'mixolydian'
  | 'blues'
  | 'phrygian-dominant';

export interface ScaleDef {
  id: ScaleId;
  name: string;
  shortName: string;
  intervals: number[];
}

export const POPULAR_SCALES: ScaleDef[] = [
  { id: 'major', name: 'Major', shortName: 'Maj', intervals: [0, 2, 4, 5, 7, 9, 11] },
  { id: 'minor', name: 'Minor', shortName: 'Min', intervals: [0, 2, 3, 5, 7, 8, 10] },
  { id: 'major-pentatonic', name: 'Major Pentatonic', shortName: 'Maj Pent', intervals: [0, 2, 4, 7, 9] },
  { id: 'minor-pentatonic', name: 'Minor Pentatonic', shortName: 'Min Pent', intervals: [0, 3, 5, 7, 10] },
  { id: 'harmonic-minor', name: 'Harmonic Minor', shortName: 'Harm Min', intervals: [0, 2, 3, 5, 7, 8, 11] },
  { id: 'melodic-minor', name: 'Melodic Minor', shortName: 'Mel Min', intervals: [0, 2, 3, 5, 7, 9, 11] },
  { id: 'dorian', name: 'Dorian', shortName: 'Dor', intervals: [0, 2, 3, 5, 7, 9, 10] },
  { id: 'phrygian', name: 'Phrygian', shortName: 'Phr', intervals: [0, 1, 3, 5, 7, 8, 10] },
  { id: 'lydian', name: 'Lydian', shortName: 'Lyd', intervals: [0, 2, 4, 6, 7, 9, 11] },
  { id: 'mixolydian', name: 'Mixolydian', shortName: 'Mix', intervals: [0, 2, 4, 5, 7, 9, 10] },
  { id: 'blues', name: 'Blues', shortName: 'Blues', intervals: [0, 3, 5, 6, 7, 10] },
  { id: 'phrygian-dominant', name: 'Phrygian Dom.', shortName: 'Phr Dom', intervals: [0, 1, 4, 5, 7, 8, 10] },
];

export function getScaleDef(scaleId: ScaleId): ScaleDef {
  return POPULAR_SCALES.find((s) => s.id === scaleId) ?? POPULAR_SCALES[0];
}

export function isPitchScaleRoot(pitch: number, rootSemitone: number): boolean {
  const semitone = ((pitch % 12) + 12) % 12;
  const root = ((rootSemitone % 12) + 12) % 12;
  return semitone === root;
}

export function isPitchInScale(pitch: number, rootSemitone: number, scaleId: ScaleId): boolean {
  const scale = getScaleDef(scaleId);
  const rel = (((pitch - rootSemitone) % 12) + 12) % 12;
  return scale.intervals.includes(rel);
}

export function snapPitchToScale(
  pitch: number,
  rootSemitone: number,
  scaleId: ScaleId,
  minPitch = 0,
  maxPitch = 127,
  preferDir: -1 | 1 = 1
): number {
  const clamped = Math.max(minPitch, Math.min(maxPitch, Math.round(pitch)));
  if (isPitchInScale(clamped, rootSemitone, scaleId)) return clamped;

  for (let offset = 1; offset <= 12; offset++) {
    const first = clamped + offset * preferDir;
    if (first >= minPitch && first <= maxPitch && isPitchInScale(first, rootSemitone, scaleId)) {
      return first;
    }
    const second = clamped - offset * preferDir;
    if (second >= minPitch && second <= maxPitch && isPitchInScale(second, rootSemitone, scaleId)) {
      return second;
    }
  }
  return clamped;
}

export function stepPitchInScale(
  pitch: number,
  dir: -1 | 1,
  rootSemitone: number,
  scaleId: ScaleId,
  minPitch = 0,
  maxPitch = 127
): number {
  let cursor = Math.max(minPitch, Math.min(maxPitch, Math.round(pitch))) + dir;
  while (cursor >= minPitch && cursor <= maxPitch) {
    if (isPitchInScale(cursor, rootSemitone, scaleId)) return cursor;
    cursor += dir;
  }
  return snapPitchToScale(pitch, rootSemitone, scaleId, minPitch, maxPitch);
}

export function midiToNoteName(midi: number): string {
  const safe = Math.max(0, Math.min(127, Math.round(midi)));
  const octave = Math.floor(safe / 12) - 1;
  return `${NOTE_NAMES[safe % 12]}${octave}`;
}

export function isBlackKey(midi: number): boolean {
  const semitone = ((midi % 12) + 12) % 12;
  return semitone === 1 || semitone === 3 || semitone === 6 || semitone === 8 || semitone === 10;
}

export function midiToFrequency(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

export function snapBeat(beat: number, gridBeats: number): number {
  if (gridBeats <= 0) return beat;
  return Math.round(beat / gridBeats) * gridBeats;
}

export function floorToGrid(beat: number, gridBeats: number): number {
  if (gridBeats <= 0) return beat;
  return Math.floor(beat / gridBeats) * gridBeats;
}

export function formatBarBeat(beat: number): string {
  const safe = Math.max(0, beat);
  const bar = Math.floor(safe / BEATS_PER_BAR) + 1;
  const beatInBar = Math.floor(safe % BEATS_PER_BAR) + 1;
  const sixteenth = Math.floor(((safe % 1) * 4)) + 1;
  return `${bar}.${beatInBar}.${sixteenth}`;
}

export function formatBarLength(lengthBeats: number): string {
  const bars = lengthBeats / BEATS_PER_BAR;
  if (Number.isInteger(bars)) {
    return `${bars} ${bars === 1 ? 'Bar' : 'Bars'}`;
  }
  return `${Number(bars.toFixed(2))} Bars`;
}

export function createId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

// Computer keyboard mapping relative to base octave C:
// 1st octave: Z X C V B N M (black keys: S D, G H J)
// 2nd octave: Q W E R T Y U I O P Å ¨ (black keys: 2 3, 5 6 7, 9 0, +)
export const COMPUTER_KEY_OFFSETS: Record<string, number> = {
  // Octave 1 (Z–M)
  KeyZ: 0,  // C
  KeyS: 1,  // C#
  KeyX: 2,  // D
  KeyD: 3,  // D#
  KeyC: 4,  // E
  KeyV: 5,  // F
  KeyG: 6,  // F#
  KeyB: 7,  // G
  KeyH: 8,  // G#
  KeyN: 9,  // A
  KeyJ: 10, // A#
  KeyM: 11, // B

  // Octave 2 (Q–U, I–P, Å, ¨)
  KeyQ: 12,         // C+1
  Digit2: 13,       // C#+1
  KeyW: 14,         // D+1
  Digit3: 15,       // D#+1
  KeyE: 16,         // E+1
  KeyR: 17,         // F+1
  Digit5: 18,       // F#+1
  KeyT: 19,         // G+1
  Digit6: 20,       // G#+1
  KeyY: 21,         // A+1
  Digit7: 22,       // A#+1
  KeyU: 23,         // B+1
  KeyI: 24,         // C+2
  Digit9: 25,       // C#+2
  KeyO: 26,         // D+2
  Digit0: 27,       // D#+2
  KeyP: 28,         // E+2
  BracketLeft: 29,  // F+2 (Å on Swedish keyboard)
  Minus: 30,        // F#+2 (+ on Swedish keyboard)
  BracketRight: 31, // G+2 (¨ key right of Å on Swedish keyboard)
};

export const COMPUTER_KEY_LABELS: Record<number, string> = {
  0: 'Z',
  1: 'S',
  2: 'X',
  3: 'D',
  4: 'C',
  5: 'V',
  6: 'G',
  7: 'B',
  8: 'H',
  9: 'N',
  10: 'J',
  11: 'M',
  12: 'Q',
  13: '2',
  14: 'W',
  15: '3',
  16: 'E',
  17: 'R',
  18: '5',
  19: 'T',
  20: '6',
  21: 'Y',
  22: '7',
  23: 'U',
  24: 'I',
  25: '9',
  26: 'O',
  27: '0',
  28: 'P',
  29: 'Å',
  30: '+',
  31: '¨',
};
