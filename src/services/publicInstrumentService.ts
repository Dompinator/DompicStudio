import {
  User,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
} from 'firebase/auth';
import {
  Timestamp,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  where,
} from 'firebase/firestore';
import {
  DompicWaveParams,
  cloneDompicWaveParams,
  normalizeDompicWaveParams,
} from '../types/daw';
import {
  IS_FIREBASE_DISABLED,
  OperationType,
  auth,
  db,
  googleProvider,
  handleFirestoreError,
} from '../firebase';

export const CLOUD_LIBRARY_ENABLED = !IS_FIREBASE_DISABLED;

export interface PublicInstrumentItem {
  id: string;
  authorId: string;
  authorName: string;
  name: string;
  category: string;
  detail: string;
  waveParams: DompicWaveParams;
  createdAtMs: number;
  updatedAtMs: number;
}

const PUBLIC_COLLECTION = 'publicInstruments';
const MAX_WAVE_JSON_BYTES = 65536;
export const STUDIO_OWNER_EMAIL = 'codompic@gmail.com';

export function isStudioOwner(user: User | null | undefined): boolean {
  if (!CLOUD_LIBRARY_ENABLED) return false;
  return Boolean(
    user &&
      user.emailVerified &&
      user.email?.trim().toLowerCase() === STUDIO_OWNER_EMAIL
  );
}

let cachedInstruments: PublicInstrumentItem[] = [];
let hasFetchedOnce = false;
let inflightFetch: Promise<PublicInstrumentItem[]> | null = null;
const storeListeners = new Set<() => void>();

function notifyStore(): void {
  storeListeners.forEach((fn) => {
    try {
      fn();
    } catch {
      // Ignore subscriber errors
    }
  });
}

export function subscribePublicInstruments(listener: () => void): () => void {
  storeListeners.add(listener);
  return () => {
    storeListeners.delete(listener);
  };
}

export function getCachedPublicInstruments(): PublicInstrumentItem[] {
  return cachedInstruments;
}

export function hasLoadedPublicInstruments(): boolean {
  return hasFetchedOnce;
}

export function subscribeAuthUser(listener: (user: User | null) => void): () => void {
  if (!CLOUD_LIBRARY_ENABLED) {
    listener(null);
    return () => {};
  }
  return onAuthStateChanged(auth, (user) => {
    if (user && !isStudioOwner(user)) {
      void signOut(auth).catch(() => {});
      listener(null);
      return;
    }
    listener(user);
  });
}

export async function signInWithGoogleForPublish(): Promise<User> {
  if (!CLOUD_LIBRARY_ENABLED) {
    throw new Error('Community cloud library is disabled in this web build.');
  }
  const result = await signInWithPopup(auth, googleProvider);
  const user = result.user;

  if (!isStudioOwner(user)) {
    await signOut(auth).catch(() => {});
    throw new Error(`Login rejected: Only ${STUDIO_OWNER_EMAIL} is authorized.`);
  }

  // Ensure compliant user profile & isolated PII documents exist
  try {
    const userRef = doc(db, 'users', user.uid);
    const snap = await getDoc(userRef);
    const displayName = (user.displayName || user.email?.split('@')[0] || 'Producer').trim().slice(0, 100);
    if (!snap.exists()) {
      const payload: Record<string, unknown> = {
        uid: user.uid,
        displayName,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (user.photoURL && user.photoURL.length <= 500) {
        payload.photoURL = user.photoURL;
      }
      await setDoc(userRef, payload);
    }
    if (user.email) {
      const privRef = doc(db, 'users', user.uid, 'private', 'profile');
      const privSnap = await getDoc(privRef);
      if (!privSnap.exists()) {
        await setDoc(privRef, {
          uid: user.uid,
          email: user.email.slice(0, 254),
          updatedAt: serverTimestamp(),
        });
      }
    }
  } catch {
    // Non-fatal if profile upsert hits offline/rules edge; auth still succeeded
  }

  return user;
}

export async function signOutCreator(): Promise<void> {
  if (!CLOUD_LIBRARY_ENABLED) return;
  await signOut(auth);
}

function downsampleCustomWave(samples: number[], targetLen = 128): number[] {
  if (samples.length <= targetLen) {
    return samples.map((v) => Number(Math.max(-1, Math.min(1, v)).toFixed(4)));
  }
  const out: number[] = [];
  for (let i = 0; i < targetLen; i++) {
    const srcIdx = Math.floor((i / targetLen) * samples.length);
    out.push(Number(Math.max(-1, Math.min(1, samples[srcIdx] ?? 0)).toFixed(4)));
  }
  return out;
}

export function sanitizeWaveParamsForPublic(
  params: DompicWaveParams,
  instrumentName: string
): DompicWaveParams {
  const cloned = cloneDompicWaveParams(params);
  cloned.presetName = instrumentName.trim().slice(0, 50) || 'Custom Sound';

  cloned.oscillators = cloned.oscillators.map((osc, idx) => {
    if (osc.enabled && osc.wavetableId === 'audioSample') {
      throw new Error(
        `Oscillator ${idx + 1} uses a local audio file from your PC. Switch it to a Wavetable or drawn Custom Wave before publishing to the Public library.`
      );
    }
    const cleanOsc = { ...osc };
    delete cleanOsc.sampleAssetId;
    delete cleanOsc.sampleName;
    delete cleanOsc.samplePeaks;
    delete cleanOsc.audioFileName;
    delete cleanOsc.sampleRootMidi;
    delete cleanOsc.sampleRootCents;
    delete cleanOsc.sampleConfidence;
    delete cleanOsc.sampleLoop;
    if (cleanOsc.wavetableId === 'audioSample') {
      cleanOsc.wavetableId = 'basic';
      cleanOsc.wavetableName = 'Basic Shapes';
    }
    if (cleanOsc.customWave && cleanOsc.customWave.length > 0) {
      cleanOsc.customWave = downsampleCustomWave(cleanOsc.customWave, 128);
    }
    return cleanOsc;
  });

  return cloned;
}

function parseTimestampMs(val: unknown): number {
  if (val instanceof Timestamp) {
    return val.toMillis();
  }
  if (val && typeof val === 'object' && 'toMillis' in val && typeof (val as { toMillis: () => number }).toMillis === 'function') {
    return (val as { toMillis: () => number }).toMillis();
  }
  return Date.now();
}

export async function fetchPublicInstruments(force = false): Promise<PublicInstrumentItem[]> {
  if (!CLOUD_LIBRARY_ENABLED) {
    hasFetchedOnce = true;
    return [];
  }
  if (!force && hasFetchedOnce && !inflightFetch) {
    return cachedInstruments;
  }
  if (inflightFetch && !force) {
    return inflightFetch;
  }

  inflightFetch = (async () => {
    try {
      const q = query(
        collection(db, PUBLIC_COLLECTION),
        where('isPublic', '==', true),
        limit(100)
      );
      const snap = await getDocs(q);
      const items: PublicInstrumentItem[] = [];
      snap.forEach((docSnap) => {
        const d = docSnap.data();
        if (typeof d.waveParamsJson !== 'string' || typeof d.name !== 'string') return;
        try {
          const parsedWave = normalizeDompicWaveParams(JSON.parse(d.waveParamsJson));
          items.push({
            id: typeof d.id === 'string' ? d.id : docSnap.id,
            authorId: typeof d.authorId === 'string' ? d.authorId : '',
            authorName: typeof d.authorName === 'string' ? d.authorName : 'Creator',
            name: d.name,
            category: typeof d.category === 'string' ? d.category : 'Synths',
            detail: typeof d.detail === 'string' ? d.detail : 'Custom instrument',
            waveParams: parsedWave,
            createdAtMs: parseTimestampMs(d.createdAt),
            updatedAtMs: parseTimestampMs(d.updatedAt),
          });
        } catch {
          // Skip malformed preset JSON gracefully
        }
      });

      items.sort((a, b) => b.createdAtMs - a.createdAtMs);
      cachedInstruments = items;
      hasFetchedOnce = true;
      notifyStore();
      return items;
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, PUBLIC_COLLECTION);
    } finally {
      inflightFetch = null;
    }
  })();

  return inflightFetch;
}

export async function publishDompicWaveInstrument(input: {
  name: string;
  category: string;
  detail: string;
  waveParams: DompicWaveParams;
}): Promise<PublicInstrumentItem> {
  if (!CLOUD_LIBRARY_ENABLED) {
    throw new Error('Community cloud library is disabled in this web build.');
  }
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Sign in with the creator Google account first.');
  }
  if (!user.emailVerified) {
    throw new Error('Your Google account email must be verified.');
  }
  if (!isStudioOwner(user)) {
    throw new Error('Restricted: Only the studio owner can publish to the Instruments library.');
  }

  const cleanName = input.name.trim().slice(0, 50);
  const cleanCategory = input.category.trim().slice(0, 36);
  const cleanDetail = (input.detail.trim() || 'Custom instrument').slice(0, 80);

  if (!cleanName) {
    throw new Error('Please enter an instrument name.');
  }
  if (!cleanCategory) {
    throw new Error('Please choose a section or enter a new section name.');
  }

  const sanitizedWave = sanitizeWaveParamsForPublic(input.waveParams, cleanName);
  const waveParamsJson = JSON.stringify(sanitizedWave);
  if (waveParamsJson.length > MAX_WAVE_JSON_BYTES) {
    throw new Error('Preset data exceeds the 64 KB limit. Try reducing extra custom wavetables.');
  }

  const id = `inst_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const authorName = (user.displayName || user.email?.split('@')[0] || 'Creator').trim().slice(0, 60) || 'Creator';

  const docRef = doc(db, PUBLIC_COLLECTION, id);
  try {
    await setDoc(docRef, {
      id,
      authorId: user.uid,
      authorName,
      name: cleanName,
      category: cleanCategory,
      detail: cleanDetail,
      isPublic: true,
      waveParamsJson,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `${PUBLIC_COLLECTION}/${id}`);
  }

  const now = Date.now();
  const createdItem: PublicInstrumentItem = {
    id,
    authorId: user.uid,
    authorName,
    name: cleanName,
    category: cleanCategory,
    detail: cleanDetail,
    waveParams: sanitizedWave,
    createdAtMs: now,
    updatedAtMs: now,
  };

  cachedInstruments = [createdItem, ...cachedInstruments.filter((x) => x.id !== id)];
  hasFetchedOnce = true;
  notifyStore();
  return createdItem;
}

export async function deletePublicInstrument(id: string): Promise<void> {
  if (!CLOUD_LIBRARY_ENABLED) {
    throw new Error('Community cloud library is disabled in this web build.');
  }
  if (!isStudioOwner(auth.currentUser)) {
    throw new Error('Only the studio owner can remove published instruments.');
  }
  try {
    await deleteDoc(doc(db, PUBLIC_COLLECTION, id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `${PUBLIC_COLLECTION}/${id}`);
  }
  cachedInstruments = cachedInstruments.filter((item) => item.id !== id);
  notifyStore();
}
