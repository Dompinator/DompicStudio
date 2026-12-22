import { User } from 'firebase/auth';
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
  updateDoc,
  where,
} from 'firebase/firestore';
import { DawState, Track, VstPluginRef } from '../types/daw';
import { OperationType, db, handleFirestoreError } from '../firebase';
import { createId } from '../utils/music';

export interface CloudProjectRecord {
  id: string;
  ownerId: string;
  name: string;
  bpm: number;
  loopEnabled: boolean;
  totalBars: number;
  snapBeats: number;
  pianoRollSnapBeats: number;
  metronomeEnabled: boolean;
  trackCount: number;
  noteCount: number;
  tracks: Track[];
  vstLibrary: VstPluginRef[];
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

const MAX_NAME_LEN = 80;
const MAX_TRACKS = 64;
const MAX_VST_LIBRARY = 100;
const MAX_NOTES_COUNT = 5000;

function sanitizeName(raw: string): string {
  const trimmed = raw.trim().slice(0, MAX_NAME_LEN);
  return trimmed.length > 0 ? trimmed : 'Untitled Project';
}

function clamp(val: number, min: number, max: number): number {
  if (!Number.isFinite(val)) return min;
  return Math.max(min, Math.min(max, val));
}

// Strip undefined properties so Firestore never rejects nested objects
function stripUndefined<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function countNotes(tracks: Track[]): number {
  let total = 0;
  for (const t of tracks) {
    for (const c of t.clips) {
      total += c.notes.length;
    }
  }
  return clamp(total, 0, MAX_NOTES_COUNT);
}

export async function ensureUserProfile(user: User): Promise<void> {
  const userPath = `users/${user.uid}`;
  const privatePath = `users/${user.uid}/private/profile`;

  const displayName = (user.displayName || user.email?.split('@')[0] || 'Producer').trim().slice(0, 100);
  const photoURL = user.photoURL ? user.photoURL.slice(0, 500) : undefined;

  try {
    const ref = doc(db, 'users', user.uid);
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        uid: user.uid,
        displayName,
        ...(photoURL ? { photoURL } : {}),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        displayName,
        ...(photoURL ? { photoURL } : {}),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, userPath);
  }

  if (user.email) {
    const cleanEmail = user.email.trim().slice(0, 254);
    try {
      const privRef = doc(db, 'users', user.uid, 'private', 'profile');
      const privSnap = await getDoc(privRef);
      if (!privSnap.exists()) {
        await setDoc(privRef, {
          uid: user.uid,
          email: cleanEmail,
          updatedAt: serverTimestamp(),
        });
      } else {
        await updateDoc(privRef, {
          email: cleanEmail,
          updatedAt: serverTimestamp(),
        });
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, privatePath);
    }
  }
}

export async function listUserProjects(uid: string): Promise<CloudProjectRecord[]> {
  const path = 'projects';
  try {
    const q = query(collection(db, path), where('ownerId', '==', uid), limit(50));
    const snap = await getDocs(q);
    const list: CloudProjectRecord[] = snap.docs.map((d) => d.data() as CloudProjectRecord);
    list.sort((a, b) => {
      const at = a.updatedAt?.toMillis?.() ?? 0;
      const bt = b.updatedAt?.toMillis?.() ?? 0;
      return bt - at;
    });
    return list;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function createProject(
  uid: string,
  name: string,
  seed?: Partial<DawState>
): Promise<CloudProjectRecord> {
  const id = createId('proj');
  const path = `projects/${id}`;
  const cleanTracks = stripUndefined((seed?.tracks ?? []).slice(0, MAX_TRACKS));
  const cleanVsts = stripUndefined((seed?.vstLibrary ?? []).slice(0, MAX_VST_LIBRARY));
  const cleanName = sanitizeName(name);
  const bpm = clamp(Math.round(seed?.bpm ?? 120), 40, 240);
  const totalBars = clamp(Math.round(seed?.totalBars ?? 16), 4, 256);
  const snapBeats = clamp(seed?.snapBeats ?? 4, 0.25, 16);
  const pianoRollSnapBeats = clamp(seed?.pianoRollSnapBeats ?? 0.25, 0.125, 4);
  const loopEnabled = Boolean(seed?.loopEnabled ?? true);
  const metronomeEnabled = Boolean(seed?.metronomeEnabled ?? false);
  const trackCount = cleanTracks.length;
  const noteCount = countNotes(cleanTracks);

  const payload = {
    id,
    ownerId: uid,
    name: cleanName,
    bpm,
    loopEnabled,
    totalBars,
    snapBeats,
    pianoRollSnapBeats,
    metronomeEnabled,
    trackCount,
    noteCount,
    tracks: cleanTracks,
    vstLibrary: cleanVsts,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'projects', id), payload);
    return {
      ...payload,
      createdAt: Timestamp.now(),
      updatedAt: Timestamp.now(),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function saveProjectState(
  uid: string,
  projectId: string,
  state: DawState
): Promise<void> {
  const path = `projects/${projectId}`;
  const cleanTracks = stripUndefined(state.tracks.slice(0, MAX_TRACKS));
  const cleanVsts = stripUndefined(state.vstLibrary.slice(0, MAX_VST_LIBRARY));
  try {
    await updateDoc(doc(db, 'projects', projectId), {
      name: sanitizeName(state.projectName),
      bpm: clamp(Math.round(state.bpm), 40, 240),
      loopEnabled: Boolean(state.loopEnabled),
      totalBars: clamp(Math.round(state.totalBars), 4, 256),
      snapBeats: clamp(state.snapBeats, 0.25, 16),
      pianoRollSnapBeats: clamp(state.pianoRollSnapBeats, 0.125, 4),
      metronomeEnabled: Boolean(state.metronomeEnabled),
      trackCount: cleanTracks.length,
      noteCount: countNotes(cleanTracks),
      tracks: cleanTracks,
      vstLibrary: cleanVsts,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
  void uid;
}

export async function renameProject(projectId: string, name: string): Promise<void> {
  const path = `projects/${projectId}`;
  try {
    await updateDoc(doc(db, 'projects', projectId), {
      name: sanitizeName(name),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteProject(projectId: string): Promise<void> {
  const path = `projects/${projectId}`;
  try {
    await deleteDoc(doc(db, 'projects', projectId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}
