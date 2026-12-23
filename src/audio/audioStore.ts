import { createId } from '../utils/music';

const DB_NAME = 'dompic-studio-audio-v1';
const DB_VERSION = 1;
const STORE_NAME = 'assets';
const EXPLORER_TREE_KEY = 'dompic-studio-explorer-v1';

export interface ExplorerAudioItem {
  id: string; // Same as audioAssetId in IndexedDB
  name: string;
  folder: string; // Empty string for top-level imported files
  durationSec: number;
  sizeBytes: number;
  mimeType: string;
  peaks: number[];
  addedAt: number;
}

interface StoredAssetRecord {
  id: string;
  name: string;
  mimeType: string;
  buffer: ArrayBuffer;
}

const decodedCache = new Map<string, AudioBuffer>();
let sharedDecodeCtx: AudioContext | null = null;
let dbPromise: Promise<IDBDatabase> | null = null;

function getDecodeContext(): AudioContext {
  if (!sharedDecodeCtx) {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    sharedDecodeCtx = new AudioCtx();
  }
  return sharedDecodeCtx;
}

function openAudioDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = window.indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Failed to open audio storage.'));
  });
  return dbPromise;
}

async function putStoredAsset(record: StoredAssetRecord): Promise<void> {
  const db = await openAudioDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Failed to store audio file.'));
  });
}

async function getStoredAsset(id: string): Promise<StoredAssetRecord | null> {
  const db = await openAudioDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const req = tx.objectStore(STORE_NAME).get(id);
    req.onsuccess = () => resolve((req.result as StoredAssetRecord | undefined) ?? null);
    req.onerror = () => reject(req.error ?? new Error('Failed to read audio file.'));
  });
}

export async function deleteStoredAsset(id: string): Promise<void> {
  decodedCache.delete(id);
  try {
    const db = await openAudioDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Failed to delete audio file.'));
    });
  } catch {
    // Ignore storage cleanup errors
  }
}

export function isSupportedAudioFile(file: File): boolean {
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.mp3') || lower.endsWith('.wav') || lower.endsWith('.ogg')) {
    return true;
  }
  return (
    file.type === 'audio/mpeg' ||
    file.type === 'audio/mp3' ||
    file.type === 'audio/wav' ||
    file.type === 'audio/x-wav' ||
    file.type === 'audio/ogg' ||
    file.type === 'audio/webm'
  );
}

export function extractWaveformPeaks(buffer: AudioBuffer, bucketCount = 96): number[] {
  const count = Math.max(16, Math.min(200, bucketCount));
  const channels = buffer.numberOfChannels;
  const totalSamples = buffer.length;
  if (totalSamples === 0 || channels === 0) return new Array(count).fill(0.05);

  const blockSize = Math.max(1, Math.floor(totalSamples / count));
  const raw: number[] = [];
  let maxPeak = 0.001;

  for (let i = 0; i < count; i++) {
    const start = i * blockSize;
    const end = Math.min(totalSamples, start + blockSize);
    const step = Math.max(1, Math.floor((end - start) / 64));
    let peak = 0;
    for (let ch = 0; ch < channels; ch++) {
      const data = buffer.getChannelData(ch);
      for (let s = start; s < end; s += step) {
        const v = Math.abs(data[s]);
        if (v > peak) peak = v;
      }
    }
    raw.push(peak);
    if (peak > maxPeak) maxPeak = peak;
  }

  return raw.map((v) => Number(Math.max(0.03, Math.min(1, v / maxPeak)).toFixed(3)));
}

export async function registerAudioBlob(
  blob: Blob,
  name: string,
  folder = '',
  existingId?: string
): Promise<ExplorerAudioItem> {
  const id = existingId ?? createId('aud');
  const rawBuffer = await blob.arrayBuffer();
  const decodeCopy = rawBuffer.slice(0);
  const ctx = getDecodeContext();
  const audioBuffer = await ctx.decodeAudioData(decodeCopy);

  decodedCache.set(id, audioBuffer);
  await putStoredAsset({
    id,
    name,
    mimeType: blob.type || 'audio/wav',
    buffer: rawBuffer,
  });

  return {
    id,
    name,
    folder,
    durationSec: audioBuffer.duration,
    sizeBytes: blob.size,
    mimeType: blob.type || 'audio/wav',
    peaks: extractWaveformPeaks(audioBuffer, 96),
    addedAt: Date.now(),
  };
}

export async function getDecodedAudioBuffer(assetId: string): Promise<AudioBuffer | null> {
  const cached = decodedCache.get(assetId);
  if (cached) return cached;
  try {
    const record = await getStoredAsset(assetId);
    if (!record) return null;
    const ctx = getDecodeContext();
    const audioBuffer = await ctx.decodeAudioData(record.buffer.slice(0));
    decodedCache.set(assetId, audioBuffer);
    return audioBuffer;
  } catch {
    return null;
  }
}

export function loadExplorerItems(): ExplorerAudioItem[] {
  try {
    const raw = window.localStorage.getItem(EXPLORER_TREE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as ExplorerAudioItem[]) : [];
  } catch {
    return [];
  }
}

export function saveExplorerItems(items: ExplorerAudioItem[]): void {
  try {
    window.localStorage.setItem(EXPLORER_TREE_KEY, JSON.stringify(items));
  } catch {
    // Ignore localStorage quota issues
  }
}

export function formatAudioDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}
