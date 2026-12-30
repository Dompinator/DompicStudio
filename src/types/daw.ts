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
import type { ScaleId } from '../utils/music';
import type { MiniPluginId, MiniPluginParams } from './miniPlugins';

export * from './dompicWave';
export * from './trackFx';
export * from './automation';
export * from './miniPlugins';

export type TrackKind = 'instrument' | 'vst' | 'audio' | 'sampler' | 'dompicwave' | 'dompicdrums' | 'plugin';

export type DompicDrumsKitId =
  | 'dubstep'
  | 'indie-rock'
  | 'tr-909'
  | 'tr-808'
  | 'trap'
  | 'jazz-lofi'
  | 'electro'
  | 'dnb';

export interface DompicDrumsPadSetting {
  gain: number; // 0..1.5
  tuneSemis: number; // -12..+12
  pan: number; // -1..+1
  decay: number; // 0.15..1.5 (1 = natural full sample)
  muted?: boolean;
}

export interface DompicDrumsParams {
  kitId: DompicDrumsKitId;
  punch: number; // 0..1 saturation/transient drive
  tone: number; // 0..1 brightness filter
  reverb: number; // 0..1 room send
  padSettings: Record<number, DompicDrumsPadSetting>;
}

export const DEFAULT_DOMPIC_DRUMS_PAD_SETTING: DompicDrumsPadSetting = {
  gain: 1,
  tuneSemis: 0,
  pan: 0,
  decay: 1,
  muted: false,
};

export function createDefaultDompicDrumsParams(kitId: DompicDrumsKitId = 'indie-rock'): DompicDrumsParams {
  return {
    kitId,
    punch: 0.25,
    tone: 0.72,
    reverb: 0.12,
    padSettings: {},
  };
}

export function getTrackDompicDrumsParams(track: Track): DompicDrumsParams {
  return track.dompicDrumsParams
    ? {
        ...createDefaultDompicDrumsParams(),
        ...track.dompicDrumsParams,
        padSettings: track.dompicDrumsParams.padSettings ?? {},
      }
    : createDefaultDompicDrumsParams();
}

export type InstrumentCategoryId =
  | 'piano'
  | 'organ'
  | 'guitars'
  | 'ebass'
  | 'pads'
  | 'voice'
  | 'winds'
  | 'brass'
  | 'strings'
  | 'plucks'
  | 'percussion'
  | 'synths'
  | 'leads'
  | 'arps'
  | 'hits'
  | 'basses';

export type PianoPresetId =
  | 'grand'
  | 'studio'
  | 'rhodes'
  | 'bright'
  | 'electric'
  | 'key-accordion'
  | 'key-harpsichord'
  | 'key-dark'
  | 'key-clav'
  | 'organ-house'
  | 'organ-rock'
  | 'organ-classical'
  | 'str-pluck'
  | 'gtr-nylon'
  | 'gtr-clean'
  | 'gtr-jazz'
  | 'gtr-muted'
  | 'gtr-overdrive'
  | 'gtr-lead'
  | 'ebass-slap'
  | 'ebass-pop'
  | 'ebass-finger'
  | 'ebass-pick'
  | 'ebass-fretless'
  | 'pad-warm'
  | 'pad-shimmer'
  | 'pad-glass'
  | 'pad-dark'
  | 'voice-oohs'
  | 'voice-halo'
  | 'voice-synth'
  | 'voice-solo'
  | 'wind-flute'
  | 'wind-pan'
  | 'wind-clarinet'
  | 'wind-sax'
  | 'wind-trumpet'
  | 'brass-section'
  | 'brass-french-horn'
  | 'brass-trombone'
  | 'brass-tuba'
  | 'brass-muted-trumpet'
  | 'brass-synth'
  | 'brass-stab'
  | 'str-ensemble'
  | 'str-violin'
  | 'str-harp'
  | 'str-bell'
  | 'pluck-koto'
  | 'pluck-pizz'
  | 'pluck-kalimba'
  | 'pluck-future'
  | 'pluck-fm'
  | 'perc-timpani'
  | 'perc-marimba'
  | 'perc-vibraphone'
  | 'perc-xylophone'
  | 'perc-steel-drum'
  | 'perc-handpan'
  | 'perc-toms'
  | 'synth-supersaw'
  | 'synth-square'
  | 'synth-sine'
  | 'synth-saw'
  | 'synth-triangle'
  | 'synth-pwm'
  | 'synth-juno'
  | 'synth-keys'
  | 'synth-sub'
  | 'lead-supersaw'
  | 'lead-hyper'
  | 'lead-sync'
  | 'lead-square'
  | 'lead-mono'
  | 'lead-fm'
  | 'lead-vocal'
  | 'lead-whistle'
  | 'lead-trance'
  | 'lead-acid'
  | 'lead-gfunk'
  | 'lead-pluck'
  | 'arp-synthwave'
  | 'arp-trance'
  | 'arp-crystal'
  | 'arp-dark'
  | 'arp-pluck'
  | 'arp-acid'
  | 'arp-galactic'
  | 'arp-cyber'
  | 'arp-kalimba'
  | 'arp-choir'
  | 'hit-orchestra'
  | 'hit-house'
  | 'hit-future'
  | 'hit-brass'
  | 'hit-sub-boom'
  | 'hit-rave'
  | 'bass-reese'
  | 'bass-organ'
  | 'bass-upright'
  | 'bass-808'
  | 'bass-acid'
  | 'bass-drive'
  | 'bass-sub';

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
    id: 'arps',
    label: 'Arps',
    items: [
      { id: 'arp-synthwave', label: 'Synthwave Arp', category: 'arps', detail: 'Retro 80s pulsing octave analog motion' },
      { id: 'arp-trance', label: 'Trance Gate Arp', category: 'arps', detail: 'Euphoric gated supersaw 16th-note pulse' },
      { id: 'arp-crystal', label: 'Crystal Bell Arp', category: 'arps', detail: 'Sparkling ascending glassy FM chimes' },
      { id: 'arp-dark', label: 'Dark Tension Arp', category: 'arps', detail: 'Moody minor pulsing thriller sequence' },
      { id: 'arp-pluck', label: 'Future Pluck Arp', category: 'arps', detail: 'Tight bright bouncy chord arpeggio pulse' },
      { id: 'arp-acid', label: 'Acid Pulse Arp', category: 'arps', detail: 'Rhythmic resonant squelch sequence arp' },
      { id: 'arp-galactic', label: 'Galactic Harp Arp', category: 'arps', detail: 'Dreamy 16th-triplet cascading shimmer' },
      { id: 'arp-cyber', label: 'Cyber Glitch Arp', category: 'arps', detail: 'Syncopated FM neuro stutter & pitch snap' },
      { id: 'arp-kalimba', label: 'Tropical Bounce Arp', category: 'arps', detail: '3-3-2 Afrobeat warm woody mallet groove' },
      { id: 'arp-choir', label: 'Cathedral Pulse Arp', category: 'arps', detail: 'Epic 8th-note singing formant swell' },
    ],
  },
  {
    id: 'piano',
    label: 'Piano',
    items: [
      { id: 'grand', label: 'Grand Piano', category: 'piano', detail: 'Concert felt hammer & soundboard' },
      { id: 'studio', label: 'Studio Upright', category: 'piano', detail: 'Intimate wooden cabinet tone' },
      { id: 'rhodes', label: 'Warm Rhodes', category: 'piano', detail: 'Electric tine with magnetic bark' },
      { id: 'bright', label: 'Concert Bright', category: 'piano', detail: 'Crisp studio steel strings' },
      { id: 'electric', label: 'DX FM Bell Keys', category: 'piano', detail: 'Layered 80s electric piano' },
      { id: 'key-accordion', label: 'Accordion', category: 'piano', detail: 'Bellows musette free-reed keyboard' },
      { id: 'key-harpsichord', label: 'Harpsichord', category: 'piano', detail: 'Quill-plucked baroque steel strings' },
      { id: 'key-dark', label: 'Dark Keys', category: 'piano', detail: 'Moody felt-damped analog keys' },
      { id: 'key-clav', label: 'Funk Clavinet', category: 'piano', detail: 'Snappy 70s percussive clav with bite' },
    ],
  },
  {
    id: 'organ',
    label: 'Organ',
    items: [
      { id: 'organ-house', label: 'House Organ', category: 'organ', detail: 'Punchy percussive 90s M1 drawbar organ' },
      { id: 'organ-rock', label: 'Organ Rock', category: 'organ', detail: 'Overdriven Hammond B3 rotary rock organ' },
      { id: 'organ-classical', label: 'Classical Organ', category: 'organ', detail: 'Majestic cathedral pipe church organ' },
    ],
  },
  {
    id: 'guitars',
    label: 'Guitars',
    items: [
      { id: 'str-pluck', label: 'Acoustic Guitar', category: 'guitars', detail: 'Physical plucked steel-string wood body' },
      { id: 'gtr-nylon', label: 'Classical Nylon', category: 'guitars', detail: 'Warm fingerpicked Spanish nylon guitar' },
      { id: 'gtr-clean', label: 'Clean Strat', category: 'guitars', detail: 'Crisp glassy single-coil electric guitar' },
      { id: 'gtr-jazz', label: 'Jazz Hollowbody', category: 'guitars', detail: 'Warm rounded neck-pickup archtop tone' },
      { id: 'gtr-muted', label: 'Muted Funk Guitar', category: 'guitars', detail: 'Tight palm-muted percussive chord plucks' },
      { id: 'gtr-overdrive', label: 'Overdriven Guitar', category: 'guitars', detail: 'Warm cranked tube crunch rhythm guitar' },
      { id: 'gtr-lead', label: 'Axe Lead Guitar', category: 'guitars', detail: 'Searing high-gain distortion solo lead' },
    ],
  },
  {
    id: 'ebass',
    label: 'Electric Bass',
    items: [
      { id: 'ebass-slap', label: 'Slap Bass', category: 'ebass', detail: 'Punchy thumb-slapped funk electric bass' },
      { id: 'ebass-pop', label: 'Funk Pop Slap', category: 'ebass', detail: 'Bright snapped & popped funk bass' },
      { id: 'ebass-finger', label: 'Finger Electric Bass', category: 'ebass', detail: 'Warm fingerstyle P/J electric bass' },
      { id: 'ebass-pick', label: 'Pick Rock Bass', category: 'ebass', detail: 'Tight plectrum-picked rock bass attack' },
      { id: 'ebass-fretless', label: 'Fretless Bass', category: 'ebass', detail: 'Smooth singing fretless mwah tone' },
    ],
  },
  {
    id: 'pads',
    label: 'Pads',
    items: [
      { id: 'pad-warm', label: 'Warm Analog Pad', category: 'pads', detail: 'Lush detuned stereo swell' },
      { id: 'pad-glass', label: 'Glass Cloud', category: 'pads', detail: 'Ethereal crystalline drift' },
      { id: 'pad-dark', label: 'Midnight Sub Pad', category: 'pads', detail: 'Deep moody low-end wash' },
    ],
  },
  {
    id: 'voice',
    label: 'Voice',
    items: [
      { id: 'pad-shimmer', label: 'Shimmer Choir', category: 'voice', detail: 'Lush mixed studio choir Aahs' },
      { id: 'voice-oohs', label: 'Velvet Choir Oohs', category: 'voice', detail: 'Warm breathy ensemble vocal Oohs' },
      { id: 'voice-halo', label: 'Cathedral Halo', category: 'voice', detail: 'Ethereal layered cathedral vocal choir' },
      { id: 'voice-synth', label: 'Chamber Vox', category: 'voice', detail: 'Textured resonant vocal chorus' },
      { id: 'voice-solo', label: 'Ethereal Solo Vox', category: 'voice', detail: 'Expressive solo vocal lead' },
    ],
  },
  {
    id: 'winds',
    label: 'Winds',
    items: [
      { id: 'wind-flute', label: 'Concert Flute', category: 'winds', detail: 'Breathy jet pipe with vibrato' },
      { id: 'wind-pan', label: 'Pan Flute', category: 'winds', detail: 'Warm airy bamboo chiff' },
      { id: 'wind-clarinet', label: 'Clarinet', category: 'winds', detail: 'Hollow woody chalumeau reed' },
      { id: 'wind-sax', label: 'Warm Sax', category: 'winds', detail: 'Expressive brass reed & growl' },
      { id: 'wind-trumpet', label: 'Brass / Trumpet', category: 'winds', detail: 'Lip-reed horn flare & bell' },
    ],
  },
  {
    id: 'brass',
    label: 'Brass',
    items: [
      { id: 'brass-section', label: 'Brass Section', category: 'brass', detail: 'Real orchestral horn & trumpet ensemble' },
      { id: 'brass-french-horn', label: 'French Horn', category: 'brass', detail: 'Real warm rounded orchestral French horn' },
      { id: 'brass-trombone', label: 'Trombone', category: 'brass', detail: 'Real deep brassy orchestral trombone' },
      { id: 'brass-tuba', label: 'Concert Tuba', category: 'brass', detail: 'Real rich low orchestral brass tuba' },
      { id: 'brass-muted-trumpet', label: 'Muted Trumpet', category: 'brass', detail: 'Real Harmon-muted jazz brass trumpet' },
      { id: 'brass-synth', label: 'Synth Brass 1', category: 'brass', detail: 'Real sampled classic poly-brass swell' },
      { id: 'brass-stab', label: 'Synth Brass 2', category: 'brass', detail: 'Real sampled punchy bright brass stab' },
    ],
  },
  {
    id: 'strings',
    label: 'Strings',
    items: [
      { id: 'str-ensemble', label: 'String Ensemble', category: 'strings', detail: 'Bowed acoustic orchestral section' },
      { id: 'str-violin', label: 'Solo Violin', category: 'strings', detail: 'Expressive bowed rosin & wood' },
      { id: 'str-harp', label: 'Concert Harp', category: 'strings', detail: 'Warm fingerpicked orchestral strings' },
      { id: 'str-bell', label: 'Celesta / Bell', category: 'strings', detail: 'Felt-struck steel bar & chamber' },
    ],
  },
  {
    id: 'plucks',
    label: 'Plucks',
    items: [
      { id: 'pluck-koto', label: 'Concert Koto', category: 'plucks', detail: 'Real plucked Japanese silk-string harp' },
      { id: 'pluck-pizz', label: 'Pizzicato Strings', category: 'plucks', detail: 'Real finger-plucked orchestral strings' },
      { id: 'pluck-kalimba', label: 'Warm Kalimba', category: 'plucks', detail: 'Real African wooden thumb piano tines' },
      { id: 'pluck-future', label: 'Future Supersaw Pluck', category: 'plucks', detail: 'DompicWAVE detuned saw & filter snap' },
      { id: 'pluck-fm', label: 'FM Glass Pluck', category: 'plucks', detail: 'DompicWAVE crystalline FM bell transient' },
    ],
  },
  {
    id: 'percussion',
    label: 'Percussion',
    items: [
      { id: 'perc-timpani', label: 'Orchestral Timpani', category: 'percussion', detail: 'Real pitched concert kettledrum boom' },
      { id: 'perc-marimba', label: 'Concert Marimba', category: 'percussion', detail: 'Real resonant rosewood tuned bars' },
      { id: 'perc-vibraphone', label: 'Vibraphone', category: 'percussion', detail: 'Real shimmering metal vibraphone bars' },
      { id: 'perc-xylophone', label: 'Bright Xylophone', category: 'percussion', detail: 'Real crisp woody mallet xylophone' },
      { id: 'perc-steel-drum', label: 'Steel Drum', category: 'percussion', detail: 'Real tropical tuned steel pan drum' },
      { id: 'perc-handpan', label: 'Tubular Bells', category: 'percussion', detail: 'Real orchestral hanging bronze chimes' },
      { id: 'perc-toms', label: 'Melodic Toms', category: 'percussion', detail: 'Real tuned punchy melodic tom drums' },
    ],
  },
  {
    id: 'synths',
    label: 'Synths',
    items: [
      { id: 'synth-supersaw', label: 'Supersaw Lead', category: 'synths', detail: 'Wide detuned stereo stack' },
      { id: 'synth-square', label: 'Square Wave', category: 'synths', detail: 'Hollow analog pulse' },
      { id: 'synth-sine', label: 'Sine Wave', category: 'synths', detail: 'Pure smooth tone' },
      { id: 'synth-saw', label: 'Saw Wave', category: 'synths', detail: 'Rich bright harmonics' },
      { id: 'synth-triangle', label: 'Triangle Wave', category: 'synths', detail: 'Warm mellow wave' },
      { id: 'synth-pwm', label: 'PWM Pulse', category: 'synths', detail: 'Animated sweeping pulse width chorus' },
      { id: 'synth-juno', label: 'Analog Juno Poly', category: 'synths', detail: 'Lush 80s chorus poly-synth with sub' },
      { id: 'synth-keys', label: 'Detuned Synth Keys', category: 'synths', detail: 'Punchy warm analog chord keys' },
      { id: 'synth-sub', label: 'Sub Fifth Stack', category: 'synths', detail: 'Thick sine sub layered with warm fifth' },
    ],
  },
  {
    id: 'leads',
    label: 'Leads',
    items: [
      { id: 'lead-gfunk', label: 'G-Funk Saw Lead', category: 'leads', detail: '90s West Coast whining sine-saw lead' },
      { id: 'lead-supersaw', label: 'Festival Supersaw', category: 'leads', detail: 'Massive wide 7-voice detuned EDM lead' },
      { id: 'lead-hyper', label: 'Hyperpop Saw Lead', category: 'leads', detail: 'Razor-bright clipped pitch-snap lead' },
      { id: 'lead-sync', label: 'Hard Sync Lead', category: 'leads', detail: 'Screaming resonant harmonic sweep lead' },
      { id: 'lead-square', label: 'Retro Chiptune Lead', category: 'leads', detail: 'Crisp hollow 8-bit square pulse lead' },
      { id: 'lead-mono', label: 'Analog Mono Glide', category: 'leads', detail: 'Fat classic analog saw with warm drive' },
      { id: 'lead-fm', label: 'FM Cyber Lead', category: 'leads', detail: 'Metallic glassy FM harmonic edge lead' },
      { id: 'lead-vocal', label: 'Vocal Formant Lead', category: 'leads', detail: 'Singing formant-filtered solo synth lead' },
      { id: 'lead-whistle', label: 'Airy Whistle Lead', category: 'leads', detail: 'Pure breathy sine with expressive vibrato' },
      { id: 'lead-trance', label: 'Anthem Trance Lead', category: 'leads', detail: 'Bright euphoric octave & fifth shimmer' },
      { id: 'lead-acid', label: 'Squelch Acid Lead', category: 'leads', detail: 'Resonant biting 303-style melodic lead' },
      { id: 'lead-pluck', label: 'EDM Pluck Lead', category: 'leads', detail: 'Snappy bright festival melody pluck' },
    ],
  },
  {
    id: 'hits',
    label: 'Hits',
    items: [
      { id: 'hit-orchestra', label: 'Orchestra Hit', category: 'hits', detail: 'Real full-symphony staccato blast' },
      { id: 'hit-house', label: 'House Chord Stab', category: 'hits', detail: 'Real percussive organ minor-7th stab' },
      { id: 'hit-future', label: 'Future Brass Stab', category: 'hits', detail: 'Real sampled wide maj7th brass chord' },
      { id: 'hit-brass', label: 'Brass Impact Hit', category: 'hits', detail: 'Real brass section with sub impact' },
      { id: 'hit-sub-boom', label: 'Taiko Impact Boom', category: 'hits', detail: 'Real booming concert taiko drum hit' },
      { id: 'hit-rave', label: 'Rave Synth Stab', category: 'hits', detail: 'Real sampled punchy rave chord stab' },
    ],
  },
  {
    id: 'basses',
    label: 'Basses',
    items: [
      { id: 'bass-sub', label: 'Clean Sub Bass', category: 'basses', detail: 'Solid mono sine sub with gentle warmth' },
      { id: 'bass-upright', label: 'Acoustic Finger Bass', category: 'basses', detail: 'Deep plucked wood & finger warmth' },
      { id: 'bass-reese', label: 'DompicReese', category: 'basses', detail: 'Thick detuned sub bass' },
      { id: 'bass-organ', label: 'Organ Bass', category: 'basses', detail: 'Classic house drawbar organ' },
      { id: 'bass-808', label: 'Punchy 808 Sub', category: 'basses', detail: 'Saturated pitch-drop sub' },
      { id: 'bass-acid', label: 'Acid 303 Bass', category: 'basses', detail: 'Resonant squelchy filter' },
      { id: 'bass-drive', label: 'Drivebass', category: 'basses', detail: 'Overdriven analog grit & punchy sub' },
    ],
  },
];

export function getInstrumentMeta(id: string): InstrumentPresetMeta {
  for (const cat of INSTRUMENT_CATEGORIES) {
    const found = cat.items.find((item) => item.id === id);
    if (found) return found;
  }
  const pianoCat = INSTRUMENT_CATEGORIES.find((c) => c.id === 'piano');
  return pianoCat?.items[0] ?? INSTRUMENT_CATEGORIES[0].items[0];
}

export function getTrackInstrumentDisplay(params: PianoParams): {
  label: string;
  categoryLabel: string;
  categoryKey: string;
  isPublicDompic: boolean;
} {
  if (params.dompicWaveParams && params.publishedName) {
    const cat = (params.publishedCategory || 'Community').trim();
    return {
      label: params.publishedName,
      categoryLabel: cat,
      categoryKey: cat.toLowerCase(),
      isPublicDompic: true,
    };
  }
  const meta = getInstrumentMeta(params.preset);
  return {
    label: meta.label,
    categoryLabel: meta.category,
    categoryKey: meta.category,
    isPublicDompic: false,
  };
}

/**
 * Applies the Instrument dock Tone, Attack, Release, and Reverb sliders intuitively onto a
 * published DompicWAVE patch. At default slider values, the published sound plays 100% faithfully.
 */
export function applyPianoShapeToDompicWaveParams(
  baseWave: DompicWaveParams,
  piano: PianoParams
): DompicWaveParams {
  const normalized = normalizeDompicWaveParams(baseWave);
  const brightRatio = Math.pow(2, (piano.brightness - 0.48) * 3.2);
  const atkDelta = piano.attack - 0.008;
  const relScale = Math.max(0.25, piano.release / 0.22);
  const revDelta = piano.reverb - 0.12;

  const filters = normalized.filters.map((f) => ({
    ...f,
    cutoffHz: Math.max(30, Math.min(20000, f.cutoffHz * brightRatio)),
  })) as DompicWaveParams['filters'];

  const envelopes = normalized.envelopes.map((env, idx) =>
    idx === 0
      ? {
          ...env,
          attack: Math.max(0.002, Math.min(4, env.attack + atkDelta)),
          release: Math.max(0.015, Math.min(5, env.release * relScale)),
        }
      : env
  );

  const curRev = normalized.fx.reverb;
  const nextMix = Math.max(0, Math.min(0.85, curRev.mix + revDelta * 0.65));

  return {
    ...normalized,
    filters,
    env1: envelopes[0] ?? normalized.env1,
    envelopes,
    fx: {
      ...normalized.fx,
      reverb: {
        ...curRev,
        enabled: curRev.enabled || nextMix > 0.02,
        mix: nextMix,
      },
    },
  };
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
  bpmSync?: boolean; // Lock clip playback speed & bar span to project BPM
  sourceBpm?: number; // Detected or user-entered original BPM when bpmSync is enabled
  preservePitch?: boolean; // Maintain original pitch while time-stretching (default true when synced)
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

export type ArpRateId = 'default' | '1/4' | '1/8' | '1/8T' | '1/16' | '1/16T';
export type ArpModeId = 'default' | 'up' | 'down' | 'up-down' | 'random';

export interface ArpControls {
  rate: ArpRateId;
  mode: ArpModeId;
  gate: number; // 0.2..1.2 multiplier
  swing: number; // 0..0.65
  delay: number; // 0..1 wet delay mix scale (0.5 = default preset level)
}

export const DEFAULT_ARP_CONTROLS: ArpControls = {
  rate: 'default',
  mode: 'default',
  gate: 1,
  swing: 0,
  delay: 0.5,
};

export interface PianoParams {
  preset: PianoPresetId;
  attack: number; // seconds
  release: number; // seconds
  brightness: number; // 0..1 filter openness
  reverb: number; // 0..1 wet send
  octave: number; // base display octave for keyboard (default 3 => C3..C5)
  glide?: boolean; // monophonic pitch slide for supported synth/lead/bass presets
  arpControls?: ArpControls;
  publishedInstrumentId?: string;
  publishedName?: string;
  publishedCategory?: string;
  publishedAuthor?: string;
  dompicWaveParams?: DompicWaveParams;
}

export function isInstrumentGlideSupported(params: PianoParams): boolean {
  if (params.dompicWaveParams) return false;
  const preset = typeof params.preset === 'string' ? params.preset : '';
  return (
    preset.startsWith('lead-') ||
    preset.startsWith('synth-') ||
    preset.startsWith('bass-') ||
    preset.startsWith('ebass-') ||
    preset === 'pluck-future' ||
    preset === 'pluck-fm'
  );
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
  volume: number; // linear gain: 0 (silent) .. TRACK_VOLUME_DEFAULT (0.8, 0 dB) .. TRACK_VOLUME_MAX (+8 dB)
  pan?: number; // -1 (Left) .. 0 (Center) .. +1 (Right)
  muted: boolean;
  solo: boolean;
  vstPluginId?: string;
  vstPluginName?: string;
  vstPluginPath?: string;
  pianoParams: PianoParams;
  vstParams: VstPreviewParams;
  dompicWaveParams?: DompicWaveParams;
  dompicDrumsParams?: DompicDrumsParams;
  pluginId?: MiniPluginId;
  pluginParams?: MiniPluginParams;
  fx?: TrackFxParams;
  automation?: TrackAutomationState;
  sidechain?: TrackSidechainConfig;
  autoTune?: TrackAutoTuneConfig;
  groupParentId?: string | null;
  groupCollapsed?: boolean;
  mergeGroupEffects?: boolean;
  clips: MidiClip[];
  audioClips?: AudioClip[];
  samplerPads?: SamplerPad[];
}

export interface TrackAutoTuneConfig {
  enabled: boolean;
  root: number | null; // 0..11 (C..B) or null when unselected
  scaleId: ScaleId | null;
  retuneSpeed: number; // 0 (natural) .. 1 (hard snap)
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
  lyrics: string;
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

export const TRACK_VOLUME_DEFAULT = 0.8;
export const TRACK_VOLUME_MAX_DB = 8;
export const TRACK_VOLUME_MAX = Number(
  (TRACK_VOLUME_DEFAULT * Math.pow(10, TRACK_VOLUME_MAX_DB / 20)).toFixed(4)
); // ~2.0095 (+8 dB above starting volume 0.8)
export const TRACK_VOLUME_FADER_ZERO_POS = 0.72;
const TRACK_VOLUME_CURVE_EXP =
  Math.log(TRACK_VOLUME_DEFAULT / TRACK_VOLUME_MAX) / Math.log(TRACK_VOLUME_FADER_ZERO_POS);

export function clampTrackVolume(gain: number): number {
  if (!Number.isFinite(gain)) return TRACK_VOLUME_DEFAULT;
  return Math.max(0, Math.min(TRACK_VOLUME_MAX, gain));
}

export function volumeGainToSlider(gain: number): number {
  const g = clampTrackVolume(gain);
  if (g <= 0) return 0;
  return Math.max(0, Math.min(1, Math.pow(g / TRACK_VOLUME_MAX, 1 / TRACK_VOLUME_CURVE_EXP)));
}

export function sliderToVolumeGain(pos: number): number {
  const p = Math.max(0, Math.min(1, Number.isFinite(pos) ? pos : TRACK_VOLUME_FADER_ZERO_POS));
  if (p <= 0.0001) return 0;
  return clampTrackVolume(TRACK_VOLUME_MAX * Math.pow(p, TRACK_VOLUME_CURVE_EXP));
}

export function formatTrackVolumeDb(gain: number): string {
  const g = clampTrackVolume(gain);
  if (g <= 0.0005) return '-∞ dB';
  const db = 20 * Math.log10(g / TRACK_VOLUME_DEFAULT);
  if (Math.abs(db) < 0.05) return '0.0 dB';
  return `${db > 0 ? '+' : ''}${db.toFixed(1)} dB`;
}

export const DEFAULT_PIANO_PARAMS: PianoParams = {
  preset: 'grand',
  attack: 0.008,
  release: 0.22,
  brightness: 0.48,
  reverb: 0.12,
  octave: 3,
  glide: false,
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
