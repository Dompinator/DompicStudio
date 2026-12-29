import { DawState, Track, VstPluginRef } from '../types/daw';
import { createId } from '../utils/music';

export const DSP_FILE_EXTENSION = '.dsp';
export const DSP_FORMAT_ID = 'dompicstudioproject';

export interface ProjectRecord {
  id: string;
  name: string;
  fileName: string;
  createdAt: number;
  updatedAt: number;
  bpm: number;
  loopEnabled: boolean;
  totalBars: number;
  snapBeats: number;
  pianoRollSnapBeats: number;
  metronomeEnabled: boolean;
  tracks: Track[];
  vstLibrary: VstPluginRef[];
  lyrics: string;
}

export interface DompicStudioProjectFile {
  format: typeof DSP_FORMAT_ID;
  version: 1;
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  data: {
    bpm: number;
    loopEnabled: boolean;
    totalBars: number;
    snapBeats: number;
    pianoRollSnapBeats: number;
    metronomeEnabled: boolean;
    tracks: Track[];
    vstLibrary: VstPluginRef[];
    lyrics: string;
  };
}

interface TauriInternals {
  invoke: (cmd: string, args?: Record<string, unknown>) => Promise<unknown>;
}

interface RawDesktopProjectEntry {
  fileName: string;
  content: string;
  modifiedMs: number;
}

const MAX_NAME_LEN = 80;
const MAX_TRACKS = 64;
const MAX_VST_LIBRARY = 100;
const MAX_LYRICS_LEN = 250_000;

const IDB_NAME = 'dompicstudio_projects_db_v1';
const IDB_STORE = 'projects';
const LS_FALLBACK_KEY = 'dompicstudio_dsp_projects_v1';

function getTauriInvoke(): TauriInternals['invoke'] | null {
  if (typeof window === 'undefined') return null;
  const tauri = (window as unknown as { __TAURI_INTERNALS__?: TauriInternals })
    .__TAURI_INTERNALS__;
  return tauri?.invoke ?? null;
}

export function sanitizeProjectName(raw: string): string {
  const trimmed = raw.trim().slice(0, MAX_NAME_LEN);
  return trimmed.length > 0 ? trimmed : 'Untitled Project';
}

function sanitizeFileStem(name: string): string {
  const cleaned = name
    .trim()
    .replace(/[\\/:*?"<>|]/g, '_')
    .replace(/^\.+|\.+$/g, '')
    .trim();
  return cleaned.length > 0 ? cleaned : 'Untitled Project';
}

export function toDspFileName(name: string): string {
  const clean = name.trim();
  const withoutExt = clean.toLowerCase().endsWith(DSP_FILE_EXTENSION)
    ? clean.slice(0, -DSP_FILE_EXTENSION.length)
    : clean;
  return `${sanitizeFileStem(withoutExt)}${DSP_FILE_EXTENSION}`;
}

export function uniqueDspFileName(baseName: string, existingFileNames: Set<string>): string {
  const lowerExisting = new Set(Array.from(existingFileNames, (n) => n.toLowerCase()));
  const stem = sanitizeFileStem(
    baseName.toLowerCase().endsWith(DSP_FILE_EXTENSION)
      ? baseName.slice(0, -DSP_FILE_EXTENSION.length)
      : baseName
  );
  const candidate = `${stem}${DSP_FILE_EXTENSION}`;
  if (!lowerExisting.has(candidate.toLowerCase())) {
    return candidate;
  }
  let counter = 2;
  while (counter < 1000) {
    const next = `${stem} (${counter})${DSP_FILE_EXTENSION}`;
    if (!lowerExisting.has(next.toLowerCase())) {
      return next;
    }
    counter += 1;
  }
  return `${stem}-${Date.now()}${DSP_FILE_EXTENSION}`;
}

function clamp(val: number, min: number, max: number): number {
  if (!Number.isFinite(val)) return min;
  return Math.max(min, Math.min(max, val));
}

function cloneSafe<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function serializeToDspFile(project: ProjectRecord): DompicStudioProjectFile {
  return {
    format: DSP_FORMAT_ID,
    version: 1,
    id: project.id,
    name: sanitizeProjectName(project.name),
    createdAt: project.createdAt,
    updatedAt: project.updatedAt,
    data: {
      bpm: clamp(Math.round(project.bpm), 40, 240),
      loopEnabled: Boolean(project.loopEnabled),
      totalBars: clamp(Math.round(project.totalBars), 4, 256),
      snapBeats: clamp(project.snapBeats, 0.25, 16),
      pianoRollSnapBeats: clamp(project.pianoRollSnapBeats, 0.125, 4),
      metronomeEnabled: Boolean(project.metronomeEnabled),
      tracks: cloneSafe(project.tracks.slice(0, MAX_TRACKS)),
      vstLibrary: cloneSafe(project.vstLibrary.slice(0, MAX_VST_LIBRARY)),
      lyrics: typeof project.lyrics === 'string' ? project.lyrics.slice(0, MAX_LYRICS_LEN) : '',
    },
  };
}

export function parseDspProjectContent(
  raw: string,
  fallbackFileName?: string,
  fallbackModifiedMs?: number
): ProjectRecord | null {
  try {
    const parsed = JSON.parse(raw) as Partial<DompicStudioProjectFile> & {
      data?: Partial<DompicStudioProjectFile['data']>;
      tracks?: Track[];
      vstLibrary?: VstPluginRef[];
      bpm?: number;
      loopEnabled?: boolean;
      totalBars?: number;
      snapBeats?: number;
      pianoRollSnapBeats?: number;
      metronomeEnabled?: boolean;
      projectName?: string;
      lyrics?: string;
    };

    if (!parsed || typeof parsed !== 'object') return null;

    const data = parsed.data && typeof parsed.data === 'object' ? parsed.data : parsed;
    const fileStem = fallbackFileName
      ? fallbackFileName.replace(/\.dsp$/i, '').trim()
      : '';
    const name = sanitizeProjectName(
      typeof parsed.name === 'string' && parsed.name.trim()
        ? parsed.name
        : typeof parsed.projectName === 'string' && parsed.projectName.trim()
          ? parsed.projectName
          : fileStem || 'Untitled Project'
    );
    const fileName = fallbackFileName ? toDspFileName(fallbackFileName) : toDspFileName(name);
    const now = Date.now();
    const updatedAt =
      typeof parsed.updatedAt === 'number' && Number.isFinite(parsed.updatedAt) && parsed.updatedAt > 0
        ? Math.max(parsed.updatedAt, fallbackModifiedMs ?? 0)
        : fallbackModifiedMs && fallbackModifiedMs > 0
          ? fallbackModifiedMs
          : now;
    const createdAt =
      typeof parsed.createdAt === 'number' && Number.isFinite(parsed.createdAt) && parsed.createdAt > 0
        ? parsed.createdAt
        : updatedAt;

    return {
      id: typeof parsed.id === 'string' && parsed.id.trim() ? parsed.id : createId('proj'),
      name,
      fileName,
      createdAt,
      updatedAt,
      bpm: clamp(Math.round(Number(data.bpm ?? 120)), 40, 240),
      loopEnabled: Boolean(data.loopEnabled ?? true),
      totalBars: clamp(Math.round(Number(data.totalBars ?? 16)), 4, 256),
      snapBeats: clamp(Number(data.snapBeats ?? 4), 0.25, 16),
      pianoRollSnapBeats: clamp(Number(data.pianoRollSnapBeats ?? 0.25), 0.125, 4),
      metronomeEnabled: Boolean(data.metronomeEnabled ?? false),
      tracks: Array.isArray(data.tracks) ? data.tracks.slice(0, MAX_TRACKS) : [],
      vstLibrary: Array.isArray(data.vstLibrary) ? data.vstLibrary.slice(0, MAX_VST_LIBRARY) : [],
      lyrics: typeof data.lyrics === 'string' ? data.lyrics.slice(0, MAX_LYRICS_LEN) : '',
    };
  } catch {
    return null;
  }
}

/* -------------------------------------------------------------------------- */
/* Browser IndexedDB storage (with localStorage fallback)                     */
/* -------------------------------------------------------------------------- */

function openProjectsDb(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    if (typeof window === 'undefined' || !window.indexedDB) {
      resolve(null);
      return;
    }
    try {
      const req = window.indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function readLocalFallback(): ProjectRecord[] {
  try {
    const raw = window.localStorage.getItem(LS_FALLBACK_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw) as ProjectRecord[];
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

function writeLocalFallback(list: ProjectRecord[]): void {
  try {
    window.localStorage.setItem(LS_FALLBACK_KEY, JSON.stringify(list));
  } catch {
    // Ignore quota errors
  }
}

async function idbListProjects(): Promise<ProjectRecord[]> {
  const db = await openProjectsDb();
  if (!db) return readLocalFallback();
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).getAll();
      req.onsuccess = () => {
        const rows = Array.isArray(req.result) ? (req.result as ProjectRecord[]) : [];
        resolve(rows);
      };
      req.onerror = () => resolve(readLocalFallback());
    } catch {
      resolve(readLocalFallback());
    } finally {
      db.close();
    }
  });
}

async function idbPutProject(record: ProjectRecord): Promise<void> {
  const db = await openProjectsDb();
  if (!db) {
    const list = readLocalFallback().filter((p) => p.id !== record.id);
    list.push(record);
    writeLocalFallback(list);
    return;
  }
  await new Promise<void>((resolve, reject) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Failed to save local .dsp project.'));
    } catch (err) {
      reject(err instanceof Error ? err : new Error('Failed to save local .dsp project.'));
    } finally {
      db.close();
    }
  });
}

async function idbDeleteProject(projectId: string): Promise<void> {
  const db = await openProjectsDb();
  if (!db) {
    writeLocalFallback(readLocalFallback().filter((p) => p.id !== projectId));
    return;
  }
  await new Promise<void>((resolve, reject) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).delete(projectId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Failed to delete local .dsp project.'));
    } catch (err) {
      reject(err instanceof Error ? err : new Error('Failed to delete local .dsp project.'));
    } finally {
      db.close();
    }
  });
}

/* -------------------------------------------------------------------------- */
/* Public .dsp Project Service API                                            */
/* -------------------------------------------------------------------------- */

function sortByLastEdited(list: ProjectRecord[]): ProjectRecord[] {
  return [...list].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
}

export async function listProjects(): Promise<ProjectRecord[]> {
  const invoke = getTauriInvoke();
  if (invoke) {
    try {
      const entries = (await invoke('dompic_list_projects')) as RawDesktopProjectEntry[];
      const parsed: ProjectRecord[] = [];
      for (const entry of entries) {
        const rec = parseDspProjectContent(entry.content, entry.fileName, entry.modifiedMs);
        if (rec) parsed.push(rec);
      }
      return sortByLastEdited(parsed);
    } catch {
      return [];
    }
  }
  const rows = await idbListProjects();
  return sortByLastEdited(rows);
}

export async function createProject(
  name: string,
  seed?: Partial<DawState>,
  existingProjects: ProjectRecord[] = []
): Promise<ProjectRecord> {
  const cleanName = sanitizeProjectName(name);
  const existingNames = new Set(existingProjects.map((p) => p.fileName));
  const fileName = uniqueDspFileName(cleanName, existingNames);
  const now = Date.now();
  const record: ProjectRecord = {
    id: createId('proj'),
    name: cleanName,
    fileName,
    createdAt: now,
    updatedAt: now,
    bpm: clamp(Math.round(seed?.bpm ?? 120), 40, 240),
    loopEnabled: Boolean(seed?.loopEnabled ?? true),
    totalBars: clamp(Math.round(seed?.totalBars ?? 16), 4, 256),
    snapBeats: clamp(seed?.snapBeats ?? 4, 0.25, 16),
    pianoRollSnapBeats: clamp(seed?.pianoRollSnapBeats ?? 0.25, 0.125, 4),
    metronomeEnabled: Boolean(seed?.metronomeEnabled ?? false),
    tracks: cloneSafe((seed?.tracks ?? []).slice(0, MAX_TRACKS)),
    vstLibrary: cloneSafe((seed?.vstLibrary ?? []).slice(0, MAX_VST_LIBRARY)),
    lyrics: typeof seed?.lyrics === 'string' ? seed.lyrics.slice(0, MAX_LYRICS_LEN) : '',
  };

  const invoke = getTauriInvoke();
  if (invoke) {
    const jsonContent = JSON.stringify(serializeToDspFile(record), null, 2);
    const savedFileName = (await invoke('dompic_save_project', {
      fileName: record.fileName,
      jsonContent,
    })) as string;
    record.fileName = savedFileName || record.fileName;
    return record;
  }

  await idbPutProject(record);
  return record;
}

export async function saveProjectState(
  project: ProjectRecord,
  state: DawState
): Promise<ProjectRecord> {
  const updated: ProjectRecord = {
    ...project,
    name: sanitizeProjectName(state.projectName),
    updatedAt: Date.now(),
    bpm: clamp(Math.round(state.bpm), 40, 240),
    loopEnabled: Boolean(state.loopEnabled),
    totalBars: clamp(Math.round(state.totalBars), 4, 256),
    snapBeats: clamp(state.snapBeats, 0.25, 16),
    pianoRollSnapBeats: clamp(state.pianoRollSnapBeats, 0.125, 4),
    metronomeEnabled: Boolean(state.metronomeEnabled),
    tracks: cloneSafe(state.tracks.slice(0, MAX_TRACKS)),
    vstLibrary: cloneSafe(state.vstLibrary.slice(0, MAX_VST_LIBRARY)),
    lyrics: typeof state.lyrics === 'string' ? state.lyrics.slice(0, MAX_LYRICS_LEN) : '',
  };

  const invoke = getTauriInvoke();
  if (invoke) {
    const jsonContent = JSON.stringify(serializeToDspFile(updated), null, 2);
    const savedFileName = (await invoke('dompic_save_project', {
      fileName: updated.fileName,
      jsonContent,
    })) as string;
    updated.fileName = savedFileName || updated.fileName;
    return updated;
  }

  await idbPutProject(updated);
  return updated;
}

export async function renameProject(
  project: ProjectRecord,
  newName: string,
  existingProjects: ProjectRecord[] = []
): Promise<ProjectRecord> {
  const cleanName = sanitizeProjectName(newName);
  const otherNames = new Set(
    existingProjects.filter((p) => p.id !== project.id).map((p) => p.fileName)
  );
  const nextFileName = uniqueDspFileName(cleanName, otherNames);
  const updated: ProjectRecord = {
    ...project,
    name: cleanName,
    fileName: nextFileName,
    updatedAt: Date.now(),
  };

  const invoke = getTauriInvoke();
  if (invoke) {
    const jsonContent = JSON.stringify(serializeToDspFile(updated), null, 2);
    const savedFileName = (await invoke('dompic_rename_project', {
      oldFileName: project.fileName,
      newFileName: nextFileName,
      jsonContent,
    })) as string;
    updated.fileName = savedFileName || nextFileName;
    return updated;
  }

  await idbPutProject(updated);
  return updated;
}

export async function deleteProject(project: ProjectRecord): Promise<void> {
  const invoke = getTauriInvoke();
  if (invoke) {
    await invoke('dompic_delete_project', { fileName: project.fileName });
    return;
  }
  await idbDeleteProject(project.id);
}

export function downloadProjectDsp(project: ProjectRecord, state?: DawState): void {
  const merged: ProjectRecord = state
    ? {
        ...project,
        name: sanitizeProjectName(state.projectName),
        updatedAt: Date.now(),
        bpm: state.bpm,
        loopEnabled: state.loopEnabled,
        totalBars: state.totalBars,
        snapBeats: state.snapBeats,
        pianoRollSnapBeats: state.pianoRollSnapBeats,
        metronomeEnabled: state.metronomeEnabled,
        tracks: state.tracks,
        vstLibrary: state.vstLibrary,
        lyrics: typeof state.lyrics === 'string' ? state.lyrics.slice(0, MAX_LYRICS_LEN) : '',
      }
    : project;
  const payload = JSON.stringify(serializeToDspFile(merged), null, 2);
  const blob = new Blob([payload], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = toDspFileName(merged.name);
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export async function importProjectFromDspFile(
  file: File,
  existingProjects: ProjectRecord[] = []
): Promise<ProjectRecord> {
  const raw = await file.text();
  const parsed = parseDspProjectContent(raw, file.name, file.lastModified);
  if (!parsed) {
    throw new Error('Could not read that .dsp file. Make sure it is a valid DompicSTUDIO project.');
  }

  const existingIds = new Set(existingProjects.map((p) => p.id));
  const otherNames = new Set(existingProjects.map((p) => p.fileName));
  const id = existingIds.has(parsed.id) ? createId('proj') : parsed.id;
  const fileName = uniqueDspFileName(parsed.name, otherNames);
  const now = Date.now();

  const record: ProjectRecord = {
    ...parsed,
    id,
    fileName,
    updatedAt: parsed.updatedAt || now,
    createdAt: parsed.createdAt || now,
  };

  const invoke = getTauriInvoke();
  if (invoke) {
    const jsonContent = JSON.stringify(serializeToDspFile(record), null, 2);
    const savedFileName = (await invoke('dompic_save_project', {
      fileName: record.fileName,
      jsonContent,
    })) as string;
    record.fileName = savedFileName || record.fileName;
    return record;
  }

  await idbPutProject(record);
  return record;
}
