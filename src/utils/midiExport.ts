import { Track, getClipTotalBeats } from '../types/daw';

function writeVarLen(value: number): number[] {
  let buffer = value & 0x7f;
  const bytes: number[] = [];
  let v = value >> 7;
  while (v > 0) {
    buffer <<= 8;
    buffer |= (v & 0x7f) | 0x80;
    v >>= 7;
  }
  while (true) {
    bytes.push(buffer & 0xff);
    if (buffer & 0x80) buffer >>= 8;
    else break;
  }
  return bytes;
}

function uint32BE(val: number): number[] {
  return [(val >>> 24) & 0xff, (val >>> 16) & 0xff, (val >>> 8) & 0xff, val & 0xff];
}

function uint16BE(val: number): number[] {
  return [(val >>> 8) & 0xff, val & 0xff];
}

function strBytes(str: string): number[] {
  return Array.from(str).map((c) => c.charCodeAt(0) & 0x7f);
}

/**
 * Exports all tracks & MIDI clips into a standard multi-track SMF Type 1 `.mid` file
 * that can be dropped straight into Vital Standalone or any desktop DAW.
 */
export function exportProjectToMidiFile(projectName: string, bpm: number, tracks: Track[]): void {
  const ppq = 480;
  const tempoMicros = Math.round(60_000_000 / Math.max(20, Math.min(300, bpm)));

  const encodedTracks: number[][] = [];

  // Track 0: tempo & time signature meta track
  const metaEvents: number[] = [
    ...writeVarLen(0), 0xff, 0x51, 0x03, (tempoMicros >>> 16) & 0xff, (tempoMicros >>> 8) & 0xff, tempoMicros & 0xff,
    ...writeVarLen(0), 0xff, 0x58, 0x04, 4, 2, 24, 8,
    ...writeVarLen(0), 0xff, 0x2f, 0x00,
  ];
  encodedTracks.push([...strBytes('MTrk'), ...uint32BE(metaEvents.length), ...metaEvents]);

  tracks.forEach((track, trackIdx) => {
    const channel = trackIdx % 16;
    interface RawEvent {
      tick: number;
      order: number;
      bytes: number[];
    }
    const events: RawEvent[] = [];

    for (const clip of track.clips) {
      const totalBeats = getClipTotalBeats(clip);
      const patternLen = Math.max(0.25, clip.lengthBeats);
      for (let repOffset = 0; repOffset < totalBeats - 0.001; repOffset += patternLen) {
        for (const note of clip.notes) {
          if (note.startBeat >= patternLen - 0.001) continue;
          const relStart = repOffset + note.startBeat;
          if (relStart >= totalBeats - 0.001) continue;
          const maxDur = Math.min(patternLen - note.startBeat, totalBeats - relStart);
          const dur = Math.max(0.05, Math.min(note.durationBeats, maxDur));

          const startTick = Math.max(0, Math.round((clip.startBeat + relStart) * ppq));
          const endTick = Math.max(startTick + 1, Math.round((clip.startBeat + relStart + dur) * ppq));
          const pitch = Math.max(0, Math.min(127, Math.round(note.pitch)));
          const vel = Math.max(1, Math.min(127, Math.round(note.velocity)));

          events.push({ tick: startTick, order: 1, bytes: [0x90 | channel, pitch, vel] });
          events.push({ tick: endTick, order: 0, bytes: [0x80 | channel, pitch, 0] });
        }
      }
    }

    events.sort((a, b) => a.tick - b.tick || a.order - b.order);

    const nameBytes = strBytes(track.name);
    const bytes: number[] = [
      ...writeVarLen(0), 0xff, 0x03, nameBytes.length, ...nameBytes,
    ];

    let lastTick = 0;
    for (const ev of events) {
      const delta = Math.max(0, ev.tick - lastTick);
      lastTick = ev.tick;
      bytes.push(...writeVarLen(delta), ...ev.bytes);
    }

    bytes.push(...writeVarLen(0), 0xff, 0x2f, 0x00);
    encodedTracks.push([...strBytes('MTrk'), ...uint32BE(bytes.length), ...bytes]);
  });

  const header = [
    ...strBytes('MThd'),
    ...uint32BE(6),
    ...uint16BE(1),
    ...uint16BE(encodedTracks.length),
    ...uint16BE(ppq),
  ];

  const fileBytes = new Uint8Array([...header, ...encodedTracks.flat()]);
  const blob = new Blob([fileBytes], { type: 'audio/midi' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const safeName = projectName.trim().toLowerCase().replace(/[^a-z0-9-_]+/g, '-') || 'dompicstudio-project';
  a.href = url;
  a.download = `${safeName}.mid`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
