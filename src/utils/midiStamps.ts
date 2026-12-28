export type MidiStampCategoryId =
  | 'chords'
  | 'extended'
  | 'scales'
  | 'arps'
  | 'rhythms'
  | 'basslines';

export interface MidiStampNoteSpec {
  beatOffset: number;
  semiOffset: number;
  /** Fixed note duration in beats; if omitted, uses the active placement duration */
  durBeats?: number;
  velocity?: number;
}

export interface MidiStampDef {
  id: string;
  label: string;
  category: MidiStampCategoryId;
  detail: string;
  notes: MidiStampNoteSpec[];
}

export interface MidiStampCategoryMeta {
  id: MidiStampCategoryId;
  label: string;
  items: MidiStampDef[];
}

export const MIDI_STAMP_CATEGORIES: MidiStampCategoryMeta[] = [
  {
    id: 'chords',
    label: 'Chords',
    items: [
      {
        id: 'chord-maj',
        label: 'Major Triad',
        category: 'chords',
        detail: 'Root · +4 · +7',
        notes: [
          { beatOffset: 0, semiOffset: 0 },
          { beatOffset: 0, semiOffset: 4 },
          { beatOffset: 0, semiOffset: 7 },
        ],
      },
      {
        id: 'chord-min',
        label: 'Minor Triad',
        category: 'chords',
        detail: 'Root · +3 · +7',
        notes: [
          { beatOffset: 0, semiOffset: 0 },
          { beatOffset: 0, semiOffset: 3 },
          { beatOffset: 0, semiOffset: 7 },
        ],
      },
      {
        id: 'chord-sus2',
        label: 'Sus2',
        category: 'chords',
        detail: 'Root · +2 · +7',
        notes: [
          { beatOffset: 0, semiOffset: 0 },
          { beatOffset: 0, semiOffset: 2 },
          { beatOffset: 0, semiOffset: 7 },
        ],
      },
      {
        id: 'chord-sus4',
        label: 'Sus4',
        category: 'chords',
        detail: 'Root · +5 · +7',
        notes: [
          { beatOffset: 0, semiOffset: 0 },
          { beatOffset: 0, semiOffset: 5 },
          { beatOffset: 0, semiOffset: 7 },
        ],
      },
      {
        id: 'chord-5th',
        label: 'Power Chord (5th)',
        category: 'chords',
        detail: 'Root · +7 · +12',
        notes: [
          { beatOffset: 0, semiOffset: 0 },
          { beatOffset: 0, semiOffset: 7 },
          { beatOffset: 0, semiOffset: 12 },
        ],
      },
      {
        id: 'chord-dim',
        label: 'Diminished',
        category: 'chords',
        detail: 'Root · +3 · +6',
        notes: [
          { beatOffset: 0, semiOffset: 0 },
          { beatOffset: 0, semiOffset: 3 },
          { beatOffset: 0, semiOffset: 6 },
        ],
      },
      {
        id: 'chord-aug',
        label: 'Augmented',
        category: 'chords',
        detail: 'Root · +4 · +8',
        notes: [
          { beatOffset: 0, semiOffset: 0 },
          { beatOffset: 0, semiOffset: 4 },
          { beatOffset: 0, semiOffset: 8 },
        ],
      },
      {
        id: 'chord-octave',
        label: 'Octave Stack',
        category: 'chords',
        detail: 'Root · +12',
        notes: [
          { beatOffset: 0, semiOffset: 0 },
          { beatOffset: 0, semiOffset: 12 },
        ],
      },
    ],
  },
  {
    id: 'extended',
    label: '7th & Jazz',
    items: [
      {
        id: 'ext-maj7',
        label: 'Major 7th',
        category: 'extended',
        detail: 'Root · +4 · +7 · +11',
        notes: [
          { beatOffset: 0, semiOffset: 0 },
          { beatOffset: 0, semiOffset: 4 },
          { beatOffset: 0, semiOffset: 7 },
          { beatOffset: 0, semiOffset: 11 },
        ],
      },
      {
        id: 'ext-min7',
        label: 'Minor 7th',
        category: 'extended',
        detail: 'Root · +3 · +7 · +10',
        notes: [
          { beatOffset: 0, semiOffset: 0 },
          { beatOffset: 0, semiOffset: 3 },
          { beatOffset: 0, semiOffset: 7 },
          { beatOffset: 0, semiOffset: 10 },
        ],
      },
      {
        id: 'ext-dom7',
        label: 'Dominant 7th',
        category: 'extended',
        detail: 'Root · +4 · +7 · +10',
        notes: [
          { beatOffset: 0, semiOffset: 0 },
          { beatOffset: 0, semiOffset: 4 },
          { beatOffset: 0, semiOffset: 7 },
          { beatOffset: 0, semiOffset: 10 },
        ],
      },
      {
        id: 'ext-maj9',
        label: 'Major 9th',
        category: 'extended',
        detail: 'Root · +4 · +7 · +11 · +14',
        notes: [
          { beatOffset: 0, semiOffset: 0 },
          { beatOffset: 0, semiOffset: 4 },
          { beatOffset: 0, semiOffset: 7 },
          { beatOffset: 0, semiOffset: 11 },
          { beatOffset: 0, semiOffset: 14 },
        ],
      },
      {
        id: 'ext-min9',
        label: 'Minor 9th',
        category: 'extended',
        detail: 'Root · +3 · +7 · +10 · +14',
        notes: [
          { beatOffset: 0, semiOffset: 0 },
          { beatOffset: 0, semiOffset: 3 },
          { beatOffset: 0, semiOffset: 7 },
          { beatOffset: 0, semiOffset: 10 },
          { beatOffset: 0, semiOffset: 14 },
        ],
      },
      {
        id: 'ext-add9',
        label: 'Major Add9',
        category: 'extended',
        detail: 'Root · +4 · +7 · +14',
        notes: [
          { beatOffset: 0, semiOffset: 0 },
          { beatOffset: 0, semiOffset: 4 },
          { beatOffset: 0, semiOffset: 7 },
          { beatOffset: 0, semiOffset: 14 },
        ],
      },
      {
        id: 'ext-m7b5',
        label: 'Half-Dim (m7b5)',
        category: 'extended',
        detail: 'Root · +3 · +6 · +10',
        notes: [
          { beatOffset: 0, semiOffset: 0 },
          { beatOffset: 0, semiOffset: 3 },
          { beatOffset: 0, semiOffset: 6 },
          { beatOffset: 0, semiOffset: 10 },
        ],
      },
      {
        id: 'ext-min6',
        label: 'Minor 6th',
        category: 'extended',
        detail: 'Root · +3 · +7 · +9',
        notes: [
          { beatOffset: 0, semiOffset: 0 },
          { beatOffset: 0, semiOffset: 3 },
          { beatOffset: 0, semiOffset: 7 },
          { beatOffset: 0, semiOffset: 9 },
        ],
      },
    ],
  },
  {
    id: 'arps',
    label: 'Arpeggios',
    items: [
      {
        id: 'arp-maj-up',
        label: 'Major Up (1/8)',
        category: 'arps',
        detail: '0 · +4 · +7 · +12',
        notes: [
          { beatOffset: 0, semiOffset: 0, durBeats: 0.45 },
          { beatOffset: 0.5, semiOffset: 4, durBeats: 0.45 },
          { beatOffset: 1.0, semiOffset: 7, durBeats: 0.45 },
          { beatOffset: 1.5, semiOffset: 12, durBeats: 0.45 },
        ],
      },
      {
        id: 'arp-min-up',
        label: 'Minor Up (1/8)',
        category: 'arps',
        detail: '0 · +3 · +7 · +12',
        notes: [
          { beatOffset: 0, semiOffset: 0, durBeats: 0.45 },
          { beatOffset: 0.5, semiOffset: 3, durBeats: 0.45 },
          { beatOffset: 1.0, semiOffset: 7, durBeats: 0.45 },
          { beatOffset: 1.5, semiOffset: 12, durBeats: 0.45 },
        ],
      },
      {
        id: 'arp-min-updown',
        label: 'Minor Up-Down (1/16)',
        category: 'arps',
        detail: '0 · 3 · 7 · 12 · 7 · 3',
        notes: [
          { beatOffset: 0, semiOffset: 0, durBeats: 0.22 },
          { beatOffset: 0.25, semiOffset: 3, durBeats: 0.22 },
          { beatOffset: 0.5, semiOffset: 7, durBeats: 0.22 },
          { beatOffset: 0.75, semiOffset: 12, durBeats: 0.22 },
          { beatOffset: 1.0, semiOffset: 7, durBeats: 0.22 },
          { beatOffset: 1.25, semiOffset: 3, durBeats: 0.22 },
          { beatOffset: 1.5, semiOffset: 0, durBeats: 0.22 },
          { beatOffset: 1.75, semiOffset: 7, durBeats: 0.22 },
        ],
      },
      {
        id: 'arp-maj7-16',
        label: 'Maj7 Sparkling (1/16)',
        category: 'arps',
        detail: '0 · 4 · 7 · 11',
        notes: [
          { beatOffset: 0, semiOffset: 0, durBeats: 0.23 },
          { beatOffset: 0.25, semiOffset: 4, durBeats: 0.23 },
          { beatOffset: 0.5, semiOffset: 7, durBeats: 0.23 },
          { beatOffset: 0.75, semiOffset: 11, durBeats: 0.23 },
        ],
      },
      {
        id: 'arp-alberti',
        label: 'Alberti Pattern',
        category: 'arps',
        detail: '0 · 7 · 4 · 7',
        notes: [
          { beatOffset: 0, semiOffset: 0, durBeats: 0.45 },
          { beatOffset: 0.5, semiOffset: 7, durBeats: 0.45 },
          { beatOffset: 1.0, semiOffset: 4, durBeats: 0.45 },
          { beatOffset: 1.5, semiOffset: 7, durBeats: 0.45 },
        ],
      },
    ],
  },
  {
    id: 'scales',
    label: 'Scales & Runs',
    items: [
      {
        id: 'scale-maj-run',
        label: 'Major Scale Run',
        category: 'scales',
        detail: '1 Octave Ascending (1/8)',
        notes: [0, 2, 4, 5, 7, 9, 11, 12].map((s, idx) => ({
          beatOffset: idx * 0.5,
          semiOffset: s,
          durBeats: 0.45,
        })),
      },
      {
        id: 'scale-min-run',
        label: 'Minor Scale Run',
        category: 'scales',
        detail: 'Natural Minor Asc (1/8)',
        notes: [0, 2, 3, 5, 7, 8, 10, 12].map((s, idx) => ({
          beatOffset: idx * 0.5,
          semiOffset: s,
          durBeats: 0.45,
        })),
      },
      {
        id: 'scale-pent-min',
        label: 'Minor Pentatonic Run',
        category: 'scales',
        detail: '0 · 3 · 5 · 7 · 10 · 12',
        notes: [0, 3, 5, 7, 10, 12].map((s, idx) => ({
          beatOffset: idx * 0.25,
          semiOffset: s,
          durBeats: 0.23,
        })),
      },
      {
        id: 'scale-blues',
        label: 'Blues Lick Up',
        category: 'scales',
        detail: '0 · 3 · 5 · 6 · 7 · 10 · 12',
        notes: [0, 3, 5, 6, 7, 10, 12].map((s, idx) => ({
          beatOffset: idx * 0.25,
          semiOffset: s,
          durBeats: 0.23,
        })),
      },
      {
        id: 'scale-oct-stair',
        label: 'Octave Echo Jump',
        category: 'scales',
        detail: '0 → +12 → +7',
        notes: [
          { beatOffset: 0, semiOffset: 0, durBeats: 0.45 },
          { beatOffset: 0.5, semiOffset: 12, durBeats: 0.45 },
          { beatOffset: 1.0, semiOffset: 7, durBeats: 0.45 },
          { beatOffset: 1.5, semiOffset: 12, durBeats: 0.45 },
        ],
      },
    ],
  },
  {
    id: 'rhythms',
    label: 'Rhythms & Strums',
    items: [
      {
        id: 'rhy-strum-maj',
        label: 'Strummed Major',
        category: 'rhythms',
        detail: 'Rolling guitar down-strum',
        notes: [
          { beatOffset: 0, semiOffset: 0, durBeats: 1.5, velocity: 108 },
          { beatOffset: 0.04, semiOffset: 7, durBeats: 1.46, velocity: 100 },
          { beatOffset: 0.08, semiOffset: 12, durBeats: 1.42, velocity: 98 },
          { beatOffset: 0.12, semiOffset: 16, durBeats: 1.38, velocity: 95 },
        ],
      },
      {
        id: 'rhy-strum-min',
        label: 'Strummed Minor',
        category: 'rhythms',
        detail: 'Rolling guitar minor strum',
        notes: [
          { beatOffset: 0, semiOffset: 0, durBeats: 1.5, velocity: 108 },
          { beatOffset: 0.04, semiOffset: 7, durBeats: 1.46, velocity: 100 },
          { beatOffset: 0.08, semiOffset: 12, durBeats: 1.42, velocity: 98 },
          { beatOffset: 0.12, semiOffset: 15, durBeats: 1.38, velocity: 95 },
        ],
      },
      {
        id: 'rhy-house-stab',
        label: 'House Minor Stab Bounce',
        category: 'rhythms',
        detail: 'Syncopated 3/16 + 3/16 + 2/16',
        notes: [0, 0.75, 1.5].flatMap((b) => [
          { beatOffset: b, semiOffset: 0, durBeats: 0.35, velocity: 104 },
          { beatOffset: b, semiOffset: 3, durBeats: 0.35, velocity: 98 },
          { beatOffset: b, semiOffset: 7, durBeats: 0.35, velocity: 98 },
          { beatOffset: b, semiOffset: 10, durBeats: 0.35, velocity: 94 },
        ]),
      },
      {
        id: 'rhy-offbeat',
        label: 'Offbeat 1-Bar Chop',
        category: 'rhythms',
        detail: '4 upbeat chord stabs',
        notes: [0.5, 1.5, 2.5, 3.5].map((b) => ({
          beatOffset: b,
          semiOffset: 0,
          durBeats: 0.35,
          velocity: 102,
        })),
      },
      {
        id: 'rhy-roll-32',
        label: '1/32 Stutter Roll',
        category: 'rhythms',
        detail: '8× rapid velocity ramp',
        notes: Array.from({ length: 8 }, (_, idx) => ({
          beatOffset: idx * 0.125,
          semiOffset: 0,
          durBeats: 0.11,
          velocity: Math.round(64 + (idx / 7) * 58),
        })),
      },
    ],
  },
  {
    id: 'basslines',
    label: 'Basslines',
    items: [
      {
        id: 'bass-root-oct',
        label: 'Root-Octave Disco',
        category: 'basslines',
        detail: '0 → +12 pulsing groove',
        notes: [
          { beatOffset: 0, semiOffset: 0, durBeats: 0.42 },
          { beatOffset: 0.5, semiOffset: 12, durBeats: 0.42 },
          { beatOffset: 1.0, semiOffset: 0, durBeats: 0.42 },
          { beatOffset: 1.5, semiOffset: 12, durBeats: 0.42 },
        ],
      },
      {
        id: 'bass-rolling-16',
        label: 'Rolling 1/16 Trance Bass',
        category: 'basslines',
        detail: 'Offbeat pumping 16ths',
        notes: [0.25, 0.5, 0.75, 1.25, 1.5, 1.75].map((b, i) => ({
          beatOffset: b,
          semiOffset: i === 2 || i === 5 ? 12 : 0,
          durBeats: 0.2,
          velocity: i % 3 === 0 ? 105 : 88,
        })),
      },
      {
        id: 'bass-fifth',
        label: 'Root-Fifth Rock Drive',
        category: 'basslines',
        detail: 'Driving 8ths 0 · +7',
        notes: [
          { beatOffset: 0, semiOffset: 0, durBeats: 0.44 },
          { beatOffset: 0.5, semiOffset: 0, durBeats: 0.44 },
          { beatOffset: 1.0, semiOffset: 7, durBeats: 0.44 },
          { beatOffset: 1.5, semiOffset: 7, durBeats: 0.44 },
        ],
      },
      {
        id: 'bass-walking',
        label: 'Walking Minor Triad',
        category: 'basslines',
        detail: '0 · +3 · +5 · +7 quarter walk',
        notes: [
          { beatOffset: 0, semiOffset: 0, durBeats: 0.9 },
          { beatOffset: 1.0, semiOffset: 3, durBeats: 0.9 },
          { beatOffset: 2.0, semiOffset: 5, durBeats: 0.9 },
          { beatOffset: 3.0, semiOffset: 7, durBeats: 0.9 },
        ],
      },
    ],
  },
];

export function getMidiStampById(id: string | null): MidiStampDef | null {
  if (!id) return null;
  for (const cat of MIDI_STAMP_CATEGORIES) {
    const found = cat.items.find((it) => it.id === id);
    if (found) return found;
  }
  return null;
}
