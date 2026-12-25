import { DompicDrumsKitId, SAMPLER_BASE_PITCH, Track } from '../types/daw';

export type DrumPadRole =
  | 'kick'
  | 'snare'
  | 'rim'
  | 'clap'
  | 'chh'
  | 'phh'
  | 'ohh'
  | 'sub'
  | 'ltom'
  | 'mtom'
  | 'htom'
  | 'perc'
  | 'ride'
  | 'crash';

export interface DrumPadDefinition {
  index: number; // 0..15 (0 = Kick at bottom, goes UP to 15)
  name: string;
  shortName: string;
  role: DrumPadRole;
  color: string;
  samplePath: string;
  chokeGroup?: 'hat';
  chokeTargets?: boolean; // true for closed/pedal hats that choke open hats
  baseGain?: number;
}

export interface DompicDrumKitDefinition {
  id: DompicDrumsKitId;
  name: string;
  genre: string;
  description: string;
  accentColor: string;
  pads: DrumPadDefinition[];
}

const DIRT_CDN_BASE = 'https://cdn.jsdelivr.net/gh/tidalcycles/Dirt-Samples@master';
const DRUM_SAMPLE_DB_NAME = 'dompic-studio-drum-samples-v1';
const DRUM_SAMPLE_DB_VERSION = 1;
const DRUM_SAMPLE_STORE_NAME = 'drums';

const ROLE_COLORS: Record<DrumPadRole, string> = {
  kick: '#EF4444',
  sub: '#F97316',
  snare: '#F59E0B',
  rim: '#FBBF24',
  clap: '#E86BB8',
  chh: '#4E8CC7',
  phh: '#38BDF8',
  ohh: '#22D3EE',
  ltom: '#4FA686',
  mtom: '#34D399',
  htom: '#10B981',
  perc: '#A76FF0',
  ride: '#818CF8',
  crash: '#C084FC',
};

function pad(
  index: number,
  name: string,
  shortName: string,
  role: DrumPadRole,
  samplePath: string,
  extra?: Partial<DrumPadDefinition>
): DrumPadDefinition {
  return {
    index,
    name,
    shortName,
    role,
    color: ROLE_COLORS[role],
    samplePath,
    ...extra,
  };
}

export const DOMPIC_DRUM_KITS: DompicDrumKitDefinition[] = [
  {
    id: 'indie-rock',
    name: 'Indie Rock',
    genre: 'Acoustic Studio',
    description: 'Live recorded Gretsch acoustic drums with crisp wood snares, hats & cymbals',
    accentColor: '#E88D3F',
    pads: [
      pad(0, 'Acoustic Kick', 'Kick', 'kick', 'gretsch/013_kick.wav', { baseGain: 1.15 }),
      pad(1, 'Studio Snare', 'Snare', 'snare', 'gretsch/020_snare.wav', { baseGain: 1.1 }),
      pad(2, 'Ghost Snare', 'Ghost', 'rim', 'gretsch/021_snareghost.wav', { baseGain: 1.05 }),
      pad(3, 'Crack Snare', 'Crack', 'clap', 'gretsch/022_snarehard.wav', { baseGain: 1.08 }),
      pad(4, 'Closed Hat', 'CHH', 'chh', 'gretsch/004_closedhat.wav', { chokeGroup: 'hat', chokeTargets: true }),
      pad(5, 'Foot Hat', 'Pedal', 'phh', 'gretsch/010_foothat.wav', { chokeGroup: 'hat', chokeTargets: true }),
      pad(6, 'Open Hat', 'OHH', 'ohh', 'gretsch/017_openhat.wav', { chokeGroup: 'hat' }),
      pad(7, 'Room Clap', 'Clap', 'sub', 'realclaps/2.wav', { baseGain: 0.95 }),
      pad(8, 'Floor Tom', 'Lo Tom', 'ltom', 'gretsch/015_lotom.wav'),
      pad(9, 'Rack Tom', 'Hi Tom', 'mtom', 'gretsch/012_hitom.wav'),
      pad(10, 'Brush Tom', 'Brush T', 'htom', 'gretsch/000_brushhitom.wav'),
      pad(11, 'Cowbell', 'Bell', 'perc', 'gretsch/006_cowbell.wav', { baseGain: 0.9 }),
      pad(12, 'Ride Cymbal', 'Ride', 'ride', 'gretsch/019_ridecymbal.wav'),
      pad(13, 'Ride Bell', 'R.Bell', 'perc', 'gretsch/018_ridebell.wav'),
      pad(14, 'Snare Flam', 'Flam', 'perc', 'gretsch/009_flam.wav'),
      pad(15, 'Crash Cymbal', 'Crash', 'crash', 'gretsch/007_cymbalgrab.wav', { baseGain: 1.05 }),
    ],
  },
  {
    id: 'dubstep',
    name: 'Dubstep',
    genre: 'Heavy Bass',
    description: 'Slamming sub kicks, crunchy snares, industrial clanks & razor cymbals',
    accentColor: '#A76FF0',
    pads: [
      pad(0, 'Heavy Kick', 'Kick', 'kick', 'hardkick/VEC1 BD Distortion 06.wav', { baseGain: 1.08 }),
      pad(1, 'Dub Snare', 'Snare', 'snare', 'sd/rytm-00-hard.wav', { baseGain: 1.15 }),
      pad(2, 'Stomp Rim', 'Stomp', 'rim', 'stomp/000_0.wav', { baseGain: 1.05 }),
      pad(3, 'Crunch Clap', 'Clap', 'clap', 'realclaps/1.wav', { baseGain: 1.1 }),
      pad(4, 'Razor Hat', 'CHH', 'chh', 'metal/000_0.wav', { chokeGroup: 'hat', chokeTargets: true, baseGain: 0.95 }),
      pad(5, 'Tight Hat', 'Hat 2', 'phh', 'hh/000_hh3closedhh.wav', { chokeGroup: 'hat', chokeTargets: true }),
      pad(6, 'Open Hat', 'OHH', 'ohh', 'ho/HHOD4.wav', { chokeGroup: 'hat' }),
      pad(7, 'Sub Drop', 'Sub', 'sub', 'feel/sub.wav', { baseGain: 1.15 }),
      pad(8, 'Punch Perc', 'Perc 1', 'ltom', 'future/009_MKDRCK05.wav'),
      pad(9, 'Mech Clank', 'Clank', 'mtom', 'industrial/000_01.wav'),
      pad(10, 'Metal Hit', 'Metal', 'htom', 'metal/004_4.wav', { baseGain: 0.92 }),
      pad(11, 'Dub Stab', 'Stab', 'perc', 'db/dbs12hit1.wav'),
      pad(12, 'Ride Hit', 'Ride', 'ride', 'cr/RIDED4.wav'),
      pad(13, 'Grind FX', 'FX', 'perc', 'industrial/003_04.wav', { baseGain: 0.92 }),
      pad(14, 'Dist Kick', 'Dist BD', 'sub', 'hardkick/VEC1 BD Distortion 39.wav'),
      pad(15, 'Trash Crash', 'Crash', 'crash', 'jungle/jungle4crash.wav'),
    ],
  },
  {
    id: 'tr-909',
    name: 'TR-909',
    genre: 'House & Techno',
    description: 'Punchy analog/PCM club classic with driving 909 kicks, claps & crisp rides',
    accentColor: '#4E8CC7',
    pads: [
      pad(0, '909 Kick', 'Kick', 'kick', 'bd/BT0A0A7.wav', { baseGain: 1.12 }),
      pad(1, '909 Snare', 'Snare', 'snare', 'sd/rytm-01-classic.wav', { baseGain: 1.1 }),
      pad(2, '909 Rimshot', 'Rim', 'rim', 'rm/RIM0.wav'),
      pad(3, '909 Clap', 'Clap', 'clap', 'cp/HANDCLP0.wav', { baseGain: 1.05 }),
      pad(4, '909 Closed Hat', 'CHH', 'chh', 'hc/HHCD4.wav', { chokeGroup: 'hat', chokeTargets: true }),
      pad(5, '909 Tight Hat', 'Hat 2', 'phh', 'hc/HHCD8.wav', { chokeGroup: 'hat', chokeTargets: true }),
      pad(6, '909 Open Hat', 'OHH', 'ohh', 'ho/HHOD4.wav', { chokeGroup: 'hat' }),
      pad(7, 'Club Kick', 'Club BD', 'sub', 'clubkick/2.wav', { baseGain: 1.05 }),
      pad(8, '909 Low Tom', 'Lo Tom', 'ltom', 'lt/LT3D3.wav'),
      pad(9, '909 Mid Tom', 'Mid Tom', 'mtom', 'mt/MT3D3.wav'),
      pad(10, '909 High Tom', 'Hi Tom', 'htom', 'ht/HT3D3.wav'),
      pad(11, '909 Cowbell', 'Bell', 'perc', 'cb/rytm-cb.wav', { baseGain: 0.92 }),
      pad(12, '909 Ride', 'Ride', 'ride', 'cr/RIDED2.wav'),
      pad(13, 'House Perc 1', 'Perc 1', 'perc', 'house/005_P1.wav'),
      pad(14, 'House Perc 2', 'Perc 2', 'perc', 'house/006_P2.wav'),
      pad(15, '909 Crash', 'Crash', 'crash', 'cc/CSHD4.wav'),
    ],
  },
  {
    id: 'tr-808',
    name: 'TR-808',
    genre: 'Hip-Hop & Pop',
    description: 'Iconic warm analog boom, snappy snare, sizzle hats, clave & cowbell',
    accentColor: '#EF4444',
    pads: [
      pad(0, '808 Kick', 'Kick', 'kick', '808bd/BD5050.WAV', { baseGain: 1.14 }),
      pad(1, '808 Snare', 'Snare', 'snare', '808sd/SD5025.WAV', { baseGain: 1.1 }),
      pad(2, '808 Rimshot', 'Rim', 'rim', '808/RS.WAV'),
      pad(3, '808 Clap', 'Clap', 'clap', '808/CP.WAV', { baseGain: 1.05 }),
      pad(4, '808 Closed Hat', 'CHH', 'chh', '808hc/HC25.WAV', { chokeGroup: 'hat', chokeTargets: true }),
      pad(5, '808 Crisp Hat', 'Hat 2', 'phh', '808/CH.WAV', { chokeGroup: 'hat', chokeTargets: true }),
      pad(6, '808 Open Hat', 'OHH', 'ohh', '808oh/OH50.WAV', { chokeGroup: 'hat' }),
      pad(7, '808 Long Sub', 'Sub 808', 'sub', '808bd/BD7575.WAV', { baseGain: 1.12 }),
      pad(8, '808 Low Tom', 'Lo Tom', 'ltom', '808lt/LT25.WAV'),
      pad(9, '808 Mid Tom', 'Mid Tom', 'mtom', '808mt/MT25.WAV'),
      pad(10, '808 High Tom', 'Hi Tom', 'htom', '808ht/HT25.WAV'),
      pad(11, '808 Cowbell', 'Cowbell', 'perc', '808/CB.WAV', { baseGain: 0.9 }),
      pad(12, '808 Clave', 'Clave', 'ride', '808/CL.WAV'),
      pad(13, '808 Maraca', 'Maraca', 'perc', '808/MA.WAV'),
      pad(14, '808 Mid Conga', 'Conga', 'perc', '808mc/MC25.WAV'),
      pad(15, '808 Cymbal', 'Cymbal', 'crash', '808cy/CY5025.WAV'),
    ],
  },
  {
    id: 'trap',
    name: 'Trap Kit',
    genre: 'Modern Rap',
    description: 'Hard 808 thump, crisp rolling hi-hats, snappy claps & percussion',
    accentColor: '#E86BB8',
    pads: [
      pad(0, 'Trap Kick', 'Kick', 'kick', 'future/000_808KICK4.wav', { baseGain: 1.12 }),
      pad(1, 'Trap Snare', 'Snare', 'snare', 'feel/Sd 139.wav', { baseGain: 1.1 }),
      pad(2, 'Crisp Rim', 'Rim', 'rim', '808/RS.WAV'),
      pad(3, 'Trap Clap', 'Clap', 'clap', '808/CP.WAV', { baseGain: 1.08 }),
      pad(4, 'Trap Hat', 'CHH', 'chh', '808hc/HC00.WAV', { chokeGroup: 'hat', chokeTargets: true }),
      pad(5, 'Roll Hat', 'Roll HH', 'phh', 'feel/hihat029a.wav', { chokeGroup: 'hat', chokeTargets: true }),
      pad(6, 'Open Hat', 'OHH', 'ohh', '808oh/OH25.WAV', { chokeGroup: 'hat' }),
      pad(7, 'Boom 808', 'Sub 808', 'sub', 'future/001_808KICK9.wav', { baseGain: 1.15 }),
      pad(8, 'Low Tom', 'Lo Tom', 'ltom', '808lt/LT10.WAV'),
      pad(9, 'Mid Tom', 'Mid Tom', 'mtom', '808mt/MT10.WAV'),
      pad(10, 'High Tom', 'Hi Tom', 'htom', '808ht/HT10.WAV'),
      pad(11, 'Shaker', 'Shaker', 'perc', 'future/013_Shake2.wav'),
      pad(12, 'Cowbell', 'Bell', 'ride', '808/CB.WAV', { baseGain: 0.92 }),
      pad(13, 'Mute Conga', 'Conga M', 'perc', 'future/015_lockett_conga_mute2.wav'),
      pad(14, 'Open Conga', 'Conga O', 'perc', 'future/016_lockett_conga_open1.wav'),
      pad(15, 'Linn Crash', 'Crash', 'crash', 'linnhats/1.wav'),
    ],
  },
  {
    id: 'jazz-lofi',
    name: 'Jazz / Lo-Fi',
    genre: 'Acoustic Chill',
    description: 'Warm brushed snares, dusty kicks, smoky rides & swung acoustic grooves',
    accentColor: '#4FA686',
    pads: [
      pad(0, 'Warm Kick', 'Kick', 'kick', 'jazz/000_BD.wav', { baseGain: 1.15 }),
      pad(1, 'Jazz Snare', 'Snare', 'snare', 'jazz/007_SN.wav', { baseGain: 1.1 }),
      pad(2, 'Brush Ghost', 'Ghost', 'rim', 'gretsch/003_brushsnareghost.wav', { baseGain: 1.05 }),
      pad(3, 'Brush Snare', 'Brush', 'clap', 'gretsch/002_brushsnare.wav', { baseGain: 1.08 }),
      pad(4, 'Jazz Hat', 'CHH', 'chh', 'jazz/003_HH.wav', { chokeGroup: 'hat', chokeTargets: true }),
      pad(5, 'Foot Hat', 'Pedal', 'phh', 'gretsch/011_foothat2.wav', { chokeGroup: 'hat', chokeTargets: true }),
      pad(6, 'Open Hat', 'OHH', 'ohh', 'jazz/004_OH.wav', { chokeGroup: 'hat' }),
      pad(7, 'Dusty Clap', 'Clap', 'sub', 'realclaps/4.wav'),
      pad(8, 'Brush Lo Tom', 'Lo Tom', 'ltom', 'gretsch/001_brushlotom.wav'),
      pad(9, 'Brush Hi Tom', 'Hi Tom', 'mtom', 'gretsch/000_brushhitom.wav'),
      pad(10, 'Wood Perc', 'Perc 1', 'htom', 'jazz/005_P1.wav'),
      pad(11, 'Jazz Bell', 'Bell', 'perc', 'jazz/001_CB.wav', { baseGain: 0.9 }),
      pad(12, 'Ride Cymbal', 'Ride', 'ride', 'gretsch/019_ridecymbal.wav'),
      pad(13, 'Ride Bell', 'R.Bell', 'perc', 'gretsch/018_ridebell.wav'),
      pad(14, 'Stick Perc', 'Perc 2', 'perc', 'jazz/006_P2.wav'),
      pad(15, 'Lo-Fi FX', 'FX', 'crash', 'jazz/002_FX.wav'),
    ],
  },
  {
    id: 'electro',
    name: 'Electro / 80s',
    genre: 'Synthwave',
    description: 'Retro DrumTraks, Linn & Oberheim DX digital-analog drums with huge gates',
    accentColor: '#38BDF8',
    pads: [
      pad(0, 'Electro Kick', 'Kick', 'kick', 'electro1/005_et1kick1.wav', { baseGain: 1.12 }),
      pad(1, 'Electro Snare', 'Snare', 'snare', 'electro1/011_et1snare1.wav', { baseGain: 1.1 }),
      pad(2, 'Linn Rim', 'Rim', 'rim', 'drumtraks/008_DT Rimshot.wav'),
      pad(3, 'Linn Clap', 'Clap', 'clap', 'drumtraks/001_DT Claps.wav', { baseGain: 1.05 }),
      pad(4, 'Closed Hat', 'CHH', 'chh', 'electro1/000_et1closedhh.wav', { chokeGroup: 'hat', chokeTargets: true }),
      pad(5, 'Tambourine', 'Tamb', 'phh', 'drumtraks/010_DT Tambourine.wav'),
      pad(6, 'Open Hat', 'OHH', 'ohh', 'electro1/007_et1openhh.wav', { chokeGroup: 'hat' }),
      pad(7, 'Linn Kick', 'Linn BD', 'sub', 'kicklinn/Linn Kick 1.wav', { baseGain: 1.12 }),
      pad(8, 'DX Low Tom', 'Lo Tom', 'ltom', 'odx/008_DX_Low_Tom.wav'),
      pad(9, 'DX Mid Tom', 'Mid Tom', 'mtom', 'odx/006_DX_Mid_Tom.wav'),
      pad(10, 'DX High Tom', 'Hi Tom', 'htom', 'odx/010_DX_Hi_Tom.wav'),
      pad(11, 'DT Cowbell', 'Bell', 'perc', 'drumtraks/002_DT Cowbell.wav', { baseGain: 0.92 }),
      pad(12, 'Electro Ride', 'Ride', 'ride', 'electro1/010_et1ride.wav'),
      pad(13, 'Synth Stab', 'Stab', 'perc', 'electro1/002_et1hit1.wav'),
      pad(14, 'Laser Perc', 'Perc', 'perc', 'electro1/008_et1perc1.wav'),
      pad(15, 'Electro Crash', 'Crash', 'crash', 'electro1/001_et1crash.wav'),
    ],
  },
  {
    id: 'dnb',
    name: 'DnB / Jungle',
    genre: 'Breakbeat',
    description: 'Tight 174 BPM breakbeat kicks, snappy jungle snares, chops & crashes',
    accentColor: '#F59E0B',
    pads: [
      pad(0, 'Jungle Kick', 'Kick', 'kick', 'jungle/jungle4kick1.wav', { baseGain: 1.1 }),
      pad(1, 'Break Snare', 'Snare', 'snare', 'jungle/jungle4snare1.wav', { baseGain: 1.12 }),
      pad(2, 'Tight Snare', 'Snare 2', 'rim', 'jungle/jungle4snare2.wav'),
      pad(3, 'Snap Clap', 'Clap', 'clap', 'realclaps/3.wav'),
      pad(4, 'Jungle Hat', 'CHH', 'chh', 'jungle/jungle4closedhh.wav', { chokeGroup: 'hat', chokeTargets: true }),
      pad(5, 'Break Hat', 'Hat 2', 'phh', 'db/dbs12closedhh.wav', { chokeGroup: 'hat', chokeTargets: true }),
      pad(6, 'Open Hat', 'OHH', 'ohh', 'jungle/jungle4openhh.wav', { chokeGroup: 'hat' }),
      pad(7, 'Sub Kick', 'Sub BD', 'sub', 'db/dbs12kick1.wav', { baseGain: 1.1 }),
      pad(8, 'Jungle Perc 1', 'Perc 1', 'ltom', 'jungle/jungle4perc1.wav'),
      pad(9, 'Jungle Perc 2', 'Perc 2', 'mtom', 'jungle/jungle4perc2.wav'),
      pad(10, 'Break Hit 1', 'Hit 1', 'htom', 'jungle/jungle4hit1.wav'),
      pad(11, 'Break Hit 2', 'Hit 2', 'perc', 'jungle/jungle4hit2.wav'),
      pad(12, 'Jungle Ride', 'Ride', 'ride', 'jungle/jungle4ride.wav'),
      pad(13, 'Break Splash', 'Splash', 'perc', 'db/dbs12openhh.wav'),
      pad(14, 'Alt Kick', 'Kick 2', 'sub', 'jungle/jungle4kick2.wav'),
      pad(15, 'Break Crash', 'Crash', 'crash', 'jungle/jungle4crash.wav'),
    ],
  },
];

const KIT_MAP = new Map<DompicDrumsKitId, DompicDrumKitDefinition>(
  DOMPIC_DRUM_KITS.map((k) => [k.id, k])
);

export function getDompicDrumKit(kitId?: DompicDrumsKitId): DompicDrumKitDefinition {
  return (kitId && KIT_MAP.get(kitId)) || DOMPIC_DRUM_KITS[0];
}

export interface DrumKitCategory {
  id: string;
  label: string;
  kitIds: DompicDrumsKitId[];
}

export const DRUM_KIT_CATEGORIES: DrumKitCategory[] = [
  {
    id: 'all',
    label: 'All Kits',
    kitIds: ['indie-rock', 'dubstep', 'tr-909', 'tr-808', 'trap', 'jazz-lofi', 'electro', 'dnb'],
  },
  {
    id: 'acoustic',
    label: 'Acoustic & Studio',
    kitIds: ['indie-rock', 'jazz-lofi'],
  },
  {
    id: 'hiphop',
    label: 'Hip-Hop & Trap',
    kitIds: ['tr-808', 'trap'],
  },
  {
    id: 'electronic',
    label: 'Electronic & Bass',
    kitIds: ['dubstep', 'dnb', 'tr-909'],
  },
  {
    id: 'vintage',
    label: 'Vintage Machines',
    kitIds: ['tr-808', 'tr-909', 'electro'],
  },
];

export function getDrumKitCategory(kitId: DompicDrumsKitId): string {
  switch (kitId) {
    case 'indie-rock':
    case 'jazz-lofi':
      return 'acoustic';
    case 'tr-808':
    case 'trap':
      return 'hiphop';
    case 'dubstep':
    case 'dnb':
      return 'electronic';
    case 'tr-909':
    case 'electro':
      return 'vintage';
    default:
      return 'all';
  }
}

export function getDrumPadUrl(samplePath: string): string {
  const encoded = samplePath
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
  return `${DIRT_CDN_BASE}/${encoded}`;
}

const rawDrumBytes = new Map<string, ArrayBuffer>();
const failedDrumUrls = new Set<string>();
const pendingDrumFetches = new Map<string, Promise<ArrayBuffer | null>>();
const decodedDrumCtxCache = new WeakMap<BaseAudioContext, Map<string, AudioBuffer>>();
const pendingDrumDecodes = new WeakMap<BaseAudioContext, Map<string, Promise<AudioBuffer | null>>>();
const drumAutoNormCache = new WeakMap<AudioBuffer, number>();
const activeKitLoads = new Map<DompicDrumsKitId, Promise<void>>();
const drumListeners = new Set<() => void>();

let drumDbPromise: Promise<IDBDatabase> | null = null;
let emitDrumTimer: number | null = null;

function flushDrumStatus(): void {
  emitDrumTimer = null;
  drumListeners.forEach((fn) => {
    try {
      fn();
    } catch {
      // Ignore subscriber errors
    }
  });
}

function emitDrumStatus(immediate = false): void {
  if (immediate) {
    if (emitDrumTimer !== null) {
      window.clearTimeout(emitDrumTimer);
    }
    flushDrumStatus();
    return;
  }
  if (emitDrumTimer !== null) return;
  emitDrumTimer = window.setTimeout(flushDrumStatus, 120);
}

export function subscribeDrumLoadStatus(listener: () => void): () => void {
  drumListeners.add(listener);
  return () => {
    drumListeners.delete(listener);
  };
}

function openDrumDb(): Promise<IDBDatabase> | null {
  if (typeof window === 'undefined' || !window.indexedDB) return null;
  if (drumDbPromise) return drumDbPromise;
  drumDbPromise = new Promise((resolve, reject) => {
    const req = window.indexedDB.open(DRUM_SAMPLE_DB_NAME, DRUM_SAMPLE_DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(DRUM_SAMPLE_STORE_NAME)) {
        db.createObjectStore(DRUM_SAMPLE_STORE_NAME, { keyPath: 'url' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Drum sample DB failed'));
  });
  return drumDbPromise;
}

async function readDrumFromIdb(url: string): Promise<ArrayBuffer | null> {
  try {
    const dbP = openDrumDb();
    if (!dbP) return null;
    const db = await dbP;
    return await new Promise((resolve) => {
      const tx = db.transaction(DRUM_SAMPLE_STORE_NAME, 'readonly');
      const req = tx.objectStore(DRUM_SAMPLE_STORE_NAME).get(url);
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

async function writeDrumToIdb(url: string, buffer: ArrayBuffer): Promise<void> {
  try {
    const dbP = openDrumDb();
    if (!dbP) return;
    const db = await dbP;
    await new Promise<void>((resolve) => {
      const tx = db.transaction(DRUM_SAMPLE_STORE_NAME, 'readwrite');
      tx.objectStore(DRUM_SAMPLE_STORE_NAME).put({ url, buffer: buffer.slice(0) });
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // Ignore IDB quota/storage errors
  }
}

async function fetchDrumBytes(url: string): Promise<ArrayBuffer | null> {
  const mem = rawDrumBytes.get(url);
  if (mem) return mem;
  if (failedDrumUrls.has(url)) return null;

  const inflight = pendingDrumFetches.get(url);
  if (inflight) return inflight;

  const promise = (async () => {
    const stored = await readDrumFromIdb(url);
    if (stored && stored.byteLength > 128) {
      rawDrumBytes.set(url, stored);
      return stored;
    }

    try {
      const resp = await fetch(url, { mode: 'cors', credentials: 'omit' });
      if (!resp.ok) {
        failedDrumUrls.add(url);
        return null;
      }
      const ab = await resp.arrayBuffer();
      if (ab.byteLength <= 128) {
        failedDrumUrls.add(url);
        return null;
      }
      rawDrumBytes.set(url, ab);
      void writeDrumToIdb(url, ab);
      return ab;
    } catch {
      return null;
    } finally {
      pendingDrumFetches.delete(url);
    }
  })();

  pendingDrumFetches.set(url, promise);
  return promise;
}

function getDrumContextMap(ctx: BaseAudioContext): Map<string, AudioBuffer> {
  let map = decodedDrumCtxCache.get(ctx);
  if (!map) {
    map = new Map();
    decodedDrumCtxCache.set(ctx, map);
  }
  return map;
}

async function decodeDrumUrl(ctx: BaseAudioContext, url: string): Promise<AudioBuffer | null> {
  const map = getDrumContextMap(ctx);
  const existing = map.get(url);
  if (existing) return existing;

  let pendingMap = pendingDrumDecodes.get(ctx);
  if (!pendingMap) {
    pendingMap = new Map();
    pendingDrumDecodes.set(ctx, pendingMap);
  }
  const inflight = pendingMap.get(url);
  if (inflight) return inflight;

  const promise = (async () => {
    const raw = await fetchDrumBytes(url);
    if (!raw) return null;
    try {
      const decoded = await ctx.decodeAudioData(raw.slice(0));
      map.set(url, decoded);
      emitDrumStatus();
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

function computeDrumAutoNorm(buffer: AudioBuffer): number {
  const cached = drumAutoNormCache.get(buffer);
  if (cached !== undefined) return cached;

  let peak = 0;
  const maxScan = Math.min(buffer.length, Math.floor(buffer.sampleRate * 0.5));
  for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
    const data = buffer.getChannelData(ch);
    for (let i = 0; i < maxScan; i++) {
      const a = Math.abs(data[i]);
      if (a > peak) peak = a;
    }
  }
  // Target punchy 0.85 peak for drum hits so quiet room/acoustic kits hit just as hard as 808s
  const norm = peak > 0.01 ? Math.max(0.55, Math.min(3.2, 0.85 / peak)) : 1;
  drumAutoNormCache.set(buffer, norm);
  return norm;
}

export interface DrumKitLoadStatus {
  total: number;
  loaded: number;
  status: 'idle' | 'loading' | 'ready';
}

export function getDrumKitLoadStatus(kitId: DompicDrumsKitId): DrumKitLoadStatus {
  const kit = getDompicDrumKit(kitId);
  const total = kit.pads.length;
  let loaded = 0;
  for (const p of kit.pads) {
    if (rawDrumBytes.has(getDrumPadUrl(p.samplePath))) loaded += 1;
  }
  const status =
    loaded >= total
      ? 'ready'
      : activeKitLoads.has(kit.id)
      ? 'loading'
      : loaded > 0
      ? 'ready'
      : 'idle';
  return { total, loaded, status };
}

export async function preloadDrumKitSamples(
  kitId: DompicDrumsKitId,
  ctx?: BaseAudioContext
): Promise<void> {
  const kit = getDompicDrumKit(kitId);
  const decodeCtx = ctx;
  const isOffline = typeof OfflineAudioContext !== 'undefined' && decodeCtx instanceof OfflineAudioContext;

  if (decodeCtx) {
    const map = getDrumContextMap(decodeCtx);
    const allDecoded = kit.pads.every((p) => {
      const u = getDrumPadUrl(p.samplePath);
      return map.has(u) || failedDrumUrls.has(u);
    });
    if (allDecoded) return;
  } else {
    const allBytes = kit.pads.every((p) => {
      const u = getDrumPadUrl(p.samplePath);
      return rawDrumBytes.has(u) || failedDrumUrls.has(u);
    });
    if (allBytes) return;
  }

  if (!isOffline) {
    const existing = activeKitLoads.get(kit.id);
    if (existing) {
      await existing;
      if (decodeCtx) {
        const batchSize = 2;
        for (let i = 0; i < kit.pads.length; i += batchSize) {
          const batch = kit.pads.slice(i, i + batchSize);
          await Promise.all(batch.map((p) => decodeDrumUrl(decodeCtx, getDrumPadUrl(p.samplePath))));
        }
      }
      return;
    }
  }

  const runLoad = async () => {
    emitDrumStatus(true);
    const batchSize = 2;
    for (let i = 0; i < kit.pads.length; i += batchSize) {
      const batch = kit.pads.slice(i, i + batchSize);
      await Promise.all(
        batch.map(async (p) => {
          const url = getDrumPadUrl(p.samplePath);
          if (decodeCtx) {
            await decodeDrumUrl(decodeCtx, url);
          } else {
            await fetchDrumBytes(url);
            emitDrumStatus();
          }
        })
      );
    }
    emitDrumStatus(true);
  };

  if (isOffline) {
    await runLoad();
    return;
  }

  const promise = runLoad().finally(() => {
    activeKitLoads.delete(kit.id);
    emitDrumStatus(true);
  });
  activeKitLoads.set(kit.id, promise);
  await promise;
}

export async function preloadProjectDrumSamples(
  tracks: Track[],
  ctx?: BaseAudioContext
): Promise<void> {
  const kits = new Set<DompicDrumsKitId>();
  for (const track of tracks) {
    if (track.kind === 'dompicdrums') {
      kits.add(track.dompicDrumsParams?.kitId ?? 'indie-rock');
    }
  }
  await Promise.all(Array.from(kits).map((id) => preloadDrumKitSamples(id, ctx)));
}

export interface LoadedDrumHit {
  buffer: AudioBuffer;
  autoNormGain: number;
  padDef: DrumPadDefinition;
}

export function findLoadedDrumSample(
  ctx: BaseAudioContext,
  kitId: DompicDrumsKitId,
  padIndex: number
): LoadedDrumHit | null {
  const kit = getDompicDrumKit(kitId);
  const padDef = kit.pads[padIndex];
  if (!padDef) return null;

  const url = getDrumPadUrl(padDef.samplePath);
  const map = decodedDrumCtxCache.get(ctx);
  const buf = map?.get(url);

  if (!buf) {
    if (typeof OfflineAudioContext === 'undefined' || !(ctx instanceof OfflineAudioContext)) {
      void preloadDrumKitSamples(kit.id, ctx);
    }
    return null;
  }

  return {
    buffer: buf,
    autoNormGain: computeDrumAutoNorm(buf),
    padDef,
  };
}

let cachedNoiseBuf: AudioBuffer | null = null;
function getDrumNoiseBuffer(ctx: BaseAudioContext): AudioBuffer {
  if (cachedNoiseBuf && cachedNoiseBuf.sampleRate === ctx.sampleRate) {
    return cachedNoiseBuf;
  }
  const len = Math.floor(ctx.sampleRate * 1.2);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const ch = buf.getChannelData(0);
  for (let i = 0; i < len; i++) {
    ch[i] = Math.random() * 2 - 1;
  }
  if (!(typeof OfflineAudioContext !== 'undefined' && ctx instanceof OfflineAudioContext)) {
    cachedNoiseBuf = buf;
  }
  return buf;
}

/**
 * Instant synthesized drum hit used ONLY if real CDN samples are still streaming in
 * during the very first millisecond or if the user is offline.
 */
export function triggerSynthesizedDrumFallback(
  ctx: BaseAudioContext,
  dest: AudioNode,
  role: DrumPadRole,
  startTime: number,
  gainAmount: number,
  tuneSemis: number,
  decayScale: number
): void {
  const rate = Math.pow(2, tuneSemis / 12);
  const dur = Math.max(0.08, Math.min(1.6, decayScale));

  if (role === 'kick' || role === 'sub') {
    const osc = ctx.createOscillator();
    const amp = ctx.createGain();
    osc.type = 'sine';
    const startHz = (role === 'sub' ? 115 : 155) * rate;
    const endHz = (role === 'sub' ? 36 : 44) * rate;
    const total = (role === 'sub' ? 0.55 : 0.34) * dur;
    osc.frequency.setValueAtTime(startHz, startTime);
    osc.frequency.exponentialRampToValueAtTime(Math.max(24, endHz), startTime + 0.075);
    amp.gain.setValueAtTime(Math.max(0.001, gainAmount * 0.9), startTime);
    amp.gain.exponentialRampToValueAtTime(0.0008, startTime + total);
    osc.connect(amp);
    amp.connect(dest);
    osc.start(startTime);
    osc.stop(startTime + total + 0.02);
    return;
  }

  if (role === 'snare' || role === 'clap' || role === 'rim') {
    const noise = ctx.createBufferSource();
    noise.buffer = getDrumNoiseBuffer(ctx);
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime((role === 'rim' ? 1600 : 2200) * rate, startTime);
    bp.Q.value = role === 'clap' ? 1.4 : 0.9;
    const amp = ctx.createGain();
    const total = (role === 'rim' ? 0.09 : 0.22) * dur;
    amp.gain.setValueAtTime(Math.max(0.001, gainAmount * 0.65), startTime);
    amp.gain.exponentialRampToValueAtTime(0.0008, startTime + total);
    noise.connect(bp);
    bp.connect(amp);
    amp.connect(dest);
    noise.start(startTime);
    noise.stop(startTime + total + 0.02);

    if (role === 'snare') {
      const body = ctx.createOscillator();
      const bodyGain = ctx.createGain();
      body.type = 'triangle';
      body.frequency.setValueAtTime(195 * rate, startTime);
      body.frequency.exponentialRampToValueAtTime(95 * rate, startTime + 0.06);
      bodyGain.gain.setValueAtTime(gainAmount * 0.5, startTime);
      bodyGain.gain.exponentialRampToValueAtTime(0.0008, startTime + 0.14 * dur);
      body.connect(bodyGain);
      bodyGain.connect(dest);
      body.start(startTime);
      body.stop(startTime + 0.16 * dur);
    }
    return;
  }

  if (role === 'chh' || role === 'phh' || role === 'ohh' || role === 'ride' || role === 'crash') {
    const noise = ctx.createBufferSource();
    noise.buffer = getDrumNoiseBuffer(ctx);
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.setValueAtTime((role === 'crash' || role === 'ride' ? 5200 : 7200) * rate, startTime);
    const amp = ctx.createGain();
    const baseLen = role === 'chh' || role === 'phh' ? 0.065 : role === 'ohh' ? 0.34 : 0.65;
    const total = baseLen * dur;
    amp.gain.setValueAtTime(Math.max(0.001, gainAmount * 0.45), startTime);
    amp.gain.exponentialRampToValueAtTime(0.0008, startTime + total);
    noise.connect(hp);
    hp.connect(amp);
    amp.connect(dest);
    noise.start(startTime);
    noise.stop(startTime + total + 0.02);
    return;
  }

  // Toms / Perc
  const baseTomHz = role === 'ltom' ? 92 : role === 'mtom' ? 132 : role === 'htom' ? 178 : 340;
  const osc = ctx.createOscillator();
  const amp = ctx.createGain();
  osc.type = role === 'perc' ? 'triangle' : 'sine';
  osc.frequency.setValueAtTime(baseTomHz * 1.35 * rate, startTime);
  osc.frequency.exponentialRampToValueAtTime(Math.max(40, baseTomHz * 0.72 * rate), startTime + 0.1);
  const total = 0.24 * dur;
  amp.gain.setValueAtTime(Math.max(0.001, gainAmount * 0.7), startTime);
  amp.gain.exponentialRampToValueAtTime(0.0008, startTime + total);
  osc.connect(amp);
  amp.connect(dest);
  osc.start(startTime);
  osc.stop(startTime + total + 0.02);
}

export function pitchToDrumPadIndex(pitch: number): number {
  return pitch - SAMPLER_BASE_PITCH;
}
