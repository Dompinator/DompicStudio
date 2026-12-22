import { BEATS_PER_BAR } from '../types/daw';

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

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
