import { BEATS_PER_BAR, MidiNote } from '../types/daw';

export interface ImportedMidiClipData {
  name: string;
  notes: Array<Omit<MidiNote, 'id'>>;
  lengthBeats: number;
}

export function isSupportedMidiFile(file: File): boolean {
  const name = file.name.toLowerCase();
  if (name.endsWith('.mid') || name.endsWith('.midi')) return true;
  const type = (file.type || '').toLowerCase();
  return type === 'audio/midi' || type === 'audio/x-midi' || type === 'application/x-midi';
}

function readVarLen(view: DataView, state: { pos: number }, end: number): number {
  let value = 0;
  for (let i = 0; i < 4; i++) {
    if (state.pos >= end) return value;
    const byte = view.getUint8(state.pos++);
    value = (value << 7) | (byte & 0x7f);
    if ((byte & 0x80) === 0) break;
  }
  return value;
}

function readAscii(view: DataView, start: number, length: number): string {
  let out = '';
  const max = Math.min(view.byteLength, start + length);
  for (let i = start; i < max; i++) {
    const code = view.getUint8(i);
    if (code >= 32 && code <= 126) out += String.fromCharCode(code);
  }
  return out;
}

/**
 * Parses a Standard MIDI File (.mid / .midi, SMF Type 0 or 1) into clip-ready notes.
 * Combines all note events across tracks cleanly so dropping onto an existing track works instantly.
 */
export async function parseMidiFile(file: File): Promise<ImportedMidiClipData | null> {
  const buffer = await file.arrayBuffer();
  const view = new DataView(buffer);
  if (view.byteLength < 14) return null;

  const headerId = readAscii(view, 0, 4);
  if (headerId !== 'MThd') return null;

  const headerLen = view.getUint32(4, false);
  const numTracks = view.getUint16(10, false);
  const rawDivision = view.getUint16(12, false);

  // Reject SMPTE timecode division (bit 15 set) — not standard beat-based MIDI
  if ((rawDivision & 0x8000) !== 0 || rawDivision <= 0) {
    return null;
  }
  const ppq = rawDivision;

  let offset = 8 + headerLen;
  const collectedNotes: Array<Omit<MidiNote, 'id'>> = [];
  let firstTrackName = '';

  for (let t = 0; t < numTracks && offset + 8 <= view.byteLength; t++) {
    const chunkId = readAscii(view, offset, 4);
    const chunkLen = view.getUint32(offset + 4, false);
    const chunkStart = offset + 8;
    const chunkEnd = Math.min(view.byteLength, chunkStart + chunkLen);
    offset = chunkEnd;

    if (chunkId !== 'MTrk') continue;

    const state = { pos: chunkStart };
    let tick = 0;
    let runningStatus = 0;
    let trackName = '';
    const active = new Map<string, Array<{ startTick: number; velocity: number }>>();

    while (state.pos < chunkEnd) {
      const delta = readVarLen(view, state, chunkEnd);
      tick += delta;
      if (state.pos >= chunkEnd) break;

      let status = view.getUint8(state.pos);
      if (status < 0x80) {
        // Running status: reuse previous channel status byte
        status = runningStatus;
      } else {
        state.pos += 1;
        if (status < 0xf0) {
          runningStatus = status;
        }
      }

      if (status === 0xff) {
        // Meta event
        if (state.pos >= chunkEnd) break;
        const metaType = view.getUint8(state.pos++);
        const metaLen = readVarLen(view, state, chunkEnd);
        const metaEnd = Math.min(chunkEnd, state.pos + metaLen);
        if (metaType === 0x03 && !trackName) {
          trackName = readAscii(view, state.pos, metaLen).trim();
        }
        state.pos = metaEnd;
        if (metaType === 0x2f) break; // End of track
        continue;
      }

      if (status === 0xf0 || status === 0xf7) {
        // SysEx event
        const syxLen = readVarLen(view, state, chunkEnd);
        state.pos = Math.min(chunkEnd, state.pos + syxLen);
        continue;
      }

      const eventType = status & 0xf0;
      const channel = status & 0x0f;

      // Program Change & Channel Pressure take 1 data byte
      if (eventType === 0xc0 || eventType === 0xd0) {
        state.pos = Math.min(chunkEnd, state.pos + 1);
        continue;
      }

      if (state.pos + 2 > chunkEnd) break;
      const data1 = view.getUint8(state.pos++);
      const data2 = view.getUint8(state.pos++);

      if (eventType === 0x90 && data2 > 0) {
        const key = `${channel}:${data1}`;
        const list = active.get(key) ?? [];
        list.push({ startTick: tick, velocity: Math.max(1, Math.min(127, data2)) });
        active.set(key, list);
      } else if (eventType === 0x80 || (eventType === 0x90 && data2 === 0)) {
        const key = `${channel}:${data1}`;
        const list = active.get(key);
        if (list && list.length > 0) {
          const started = list.shift()!;
          const durTicks = Math.max(1, tick - started.startTick);
          collectedNotes.push({
            pitch: Math.max(0, Math.min(127, data1)),
            startBeat: started.startTick / ppq,
            durationBeats: Math.max(0.05, durTicks / ppq),
            velocity: started.velocity,
          });
        }
      }
    }

    // Close any hanging notes cleanly at end of track
    active.forEach((list, key) => {
      const pitch = parseInt(key.split(':')[1] || '60', 10);
      for (const started of list) {
        const durTicks = Math.max(Math.round(ppq * 0.25), tick - started.startTick);
        collectedNotes.push({
          pitch: Math.max(0, Math.min(127, pitch)),
          startBeat: started.startTick / ppq,
          durationBeats: Math.max(0.05, durTicks / ppq),
          velocity: started.velocity,
        });
      }
    });

    if (trackName && !firstTrackName && collectedNotes.length > 0) {
      firstTrackName = trackName;
    }
  }

  if (collectedNotes.length === 0) return null;

  // Normalize so leading silence starts cleanly at beat 0 of the dropped clip
  // (keep sub-bar pickup offsets intact by snapping shift down to whole bars)
  const earliestBeat = Math.min(...collectedNotes.map((n) => n.startBeat));
  const barOffset = Math.floor(earliestBeat / BEATS_PER_BAR) * BEATS_PER_BAR;

  const normalizedNotes = collectedNotes
    .map((n) => ({
      ...n,
      startBeat: Math.max(0, n.startBeat - barOffset),
    }))
    .sort((a, b) => a.startBeat - b.startBeat || a.pitch - b.pitch);

  const maxEnd = Math.max(...normalizedNotes.map((n) => n.startBeat + n.durationBeats));
  const lengthBeats = Math.max(BEATS_PER_BAR, Math.ceil(maxEnd / BEATS_PER_BAR) * BEATS_PER_BAR);

  const cleanFileName = file.name.replace(/\.(mid|midi)$/i, '').trim();
  const clipName = (cleanFileName || firstTrackName || 'Imported MIDI').slice(0, 40);

  return {
    name: clipName,
    notes: normalizedNotes,
    lengthBeats,
  };
}
