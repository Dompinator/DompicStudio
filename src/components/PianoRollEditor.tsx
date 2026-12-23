import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Minus, Plus, Trash2, ArrowDown, ArrowUp, Repeat } from 'lucide-react';
import {
  BEATS_PER_BAR,
  MIN_CLIP_BEATS,
  MidiClip,
  MidiNote,
  Track,
  getClipTotalBeats,
  isClipLooped,
} from '../types/daw';
import { formatBarLength, isBlackKey, midiToNoteName, snapBeat } from '../utils/music';

interface PianoRollEditorProps {
  track: Track | null;
  clip: MidiClip | null;
  snapBeats: number;
  playheadBeat: number;
  onChangeSnapBeats: (beats: number) => void;
  onAddNote: (trackId: string, clipId: string, note: Omit<MidiNote, 'id'>) => void;
  onUpdateNote: (trackId: string, clipId: string, noteId: string, patch: Partial<MidiNote>) => void;
  onDeleteNote: (trackId: string, clipId: string, noteId: string) => void;
  onClearClip: (trackId: string, clipId: string) => void;
  onResizeClipLength: (trackId: string, clipId: string, newLengthBeats: number) => void;
  onCreateClip: (trackId: string) => void;
  onAuditionNoteOn: (track: Track, pitch: number) => void;
  onAuditionNoteOff: (track: Track, pitch: number) => void;
}

const MIN_PITCH = 36; // C2
const MAX_PITCH = 84; // C6
const ROW_HEIGHT = 18;
const KEY_STRIP_WIDTH = 54;
const BEAT_WIDTH_PX = 96; // Crisp wide piano roll grid

type NoteDragState = {
  type: 'move' | 'resize-right' | 'resize-left';
  noteId: string;
  startX: number;
  startY: number;
  origStartBeat: number;
  origPitch: number;
  origDuration: number;
  moved: boolean;
};

export const PianoRollEditor: React.FC<PianoRollEditorProps> = ({
  track,
  clip,
  snapBeats,
  playheadBeat,
  onChangeSnapBeats,
  onAddNote,
  onUpdateNote,
  onDeleteNote,
  onClearClip,
  onResizeClipLength,
  onCreateClip,
  onAuditionNoteOn,
  onAuditionNoteOff,
}) => {
  const [selectedNoteId, setSelectedNoteId] = useState<string | null>(null);
  const [dragState, setDragState] = useState<NoteDragState | null>(null);
  const [lastDurationBeats, setLastDurationBeats] = useState(0.5);
  const justDraggedRef = useRef(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const hasCenteredRef = useRef(false);
  const activeKeyPitchRef = useRef<number | null>(null);

  const pitches = useMemo(() => {
    const arr: number[] = [];
    for (let p = MAX_PITCH; p >= MIN_PITCH; p--) arr.push(p);
    return arr;
  }, []);

  // Scroll to middle C (C4 = 60) once on mount
  useEffect(() => {
    if (!scrollRef.current || !clip || hasCenteredRef.current) return;
    const c4Index = MAX_PITCH - 64;
    scrollRef.current.scrollTop = Math.max(0, c4Index * ROW_HEIGHT - 60);
    hasCenteredRef.current = true;
  }, [clip]);

  useEffect(() => {
    if (!dragState || !track || !clip) return;

    const handleMove = (e: PointerEvent) => {
      const dx = e.clientX - dragState.startX;
      const dy = e.clientY - dragState.startY;
      if (Math.abs(dx) > 2 || Math.abs(dy) > 2) {
        dragState.moved = true;
      }

      const deltaBeats = dx / BEAT_WIDTH_PX;
      const deltaSemis = -Math.round(dy / ROW_HEIGHT);
      const minStep = Math.min(0.125, snapBeats);

      if (dragState.type === 'move') {
        const nextPitch = Math.max(MIN_PITCH, Math.min(MAX_PITCH, dragState.origPitch + deltaSemis));
        const nextStart = Math.max(
          0,
          Math.min(clip.lengthBeats - minStep, snapBeat(dragState.origStartBeat + deltaBeats, snapBeats))
        );
        onUpdateNote(track.id, clip.id, dragState.noteId, {
          pitch: nextPitch,
          startBeat: nextStart,
        });
      } else if (dragState.type === 'resize-right') {
        const rawDur = dragState.origDuration + deltaBeats;
        const maxDur = Math.max(minStep, clip.lengthBeats - dragState.origStartBeat);
        const nextDur = Math.max(snapBeats, Math.min(maxDur, snapBeat(rawDur, snapBeats)));
        setLastDurationBeats(nextDur);
        onUpdateNote(track.id, clip.id, dragState.noteId, { durationBeats: nextDur });
      } else if (dragState.type === 'resize-left') {
        const origEnd = dragState.origStartBeat + dragState.origDuration;
        const rawStart = dragState.origStartBeat + deltaBeats;
        const nextStart = Math.max(0, Math.min(origEnd - snapBeats, snapBeat(rawStart, snapBeats)));
        const nextDur = Math.max(snapBeats, origEnd - nextStart);
        setLastDurationBeats(nextDur);
        onUpdateNote(track.id, clip.id, dragState.noteId, {
          startBeat: nextStart,
          durationBeats: nextDur,
        });
      }
    };

    const handleUp = () => {
      if (dragState.moved) {
        justDraggedRef.current = true;
        window.setTimeout(() => {
          justDraggedRef.current = false;
        }, 80);
      }
      setDragState(null);
    };

    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    window.addEventListener('pointercancel', handleUp);
    return () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
      window.removeEventListener('pointercancel', handleUp);
    };
  }, [dragState, track, clip, snapBeats, onUpdateNote]);

  // Delete selected note via Delete / Backspace
  useEffect(() => {
    if (!track || !clip || !selectedNoteId) return;
    const handleKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        onDeleteNote(track.id, clip.id, selectedNoteId);
        setSelectedNoteId(null);
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [track, clip, selectedNoteId, onDeleteNote]);

  if (!track) {
    return (
      <div className="h-full flex items-center justify-center text-xs text-[#8E96A4] px-4 text-center">
        Add a track on the left, then double-click its lane to start editing MIDI.
      </div>
    );
  }

  if (!clip) {
    return (
      <div className="h-full flex flex-col items-center justify-center gap-3 px-4 text-center">
        <p className="text-sm font-medium text-[#ECEEF2]">No MIDI zone selected on {track.name}</p>
        <p className="text-xs text-[#8E96A4]">
          Double-click anywhere in {track.name}&apos;s track lane above, or create a 1-Bar zone here.
        </p>
        <button
          type="button"
          onClick={() => onCreateClip(track.id)}
          className="h-8 px-3.5 rounded-md bg-[#E88D3F] text-[#111317] text-xs font-semibold hover:bg-[#F09B52] transition-colors"
        >
          Create 1-Bar MIDI Zone
        </button>
      </div>
    );
  }

  const totalWidth = clip.lengthBeats * BEAT_WIDTH_PX;
  const totalHeight = pitches.length * ROW_HEIGHT;
  const totalClipSpan = getClipTotalBeats(clip);
  const looped = isClipLooped(clip);
  const rawLocalBeat = playheadBeat - clip.startBeat;
  const showPlayhead = rawLocalBeat >= 0 && rawLocalBeat <= totalClipSpan;
  const wrappedPlayheadBeat = showPlayhead
    ? rawLocalBeat >= clip.lengthBeats
      ? rawLocalBeat % clip.lengthBeats
      : rawLocalBeat
    : 0;

  const subdivisions = Math.max(1, Math.round(clip.lengthBeats / snapBeats));

  const handleGridClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (justDraggedRef.current) return;
    if ((e.target as HTMLElement).closest('[data-note="true"]')) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;

    const rawBeat = Math.max(0, x / BEAT_WIDTH_PX);
    const startBeat = Math.max(0, Math.min(clip.lengthBeats - snapBeats, Math.floor(rawBeat / snapBeats) * snapBeats));
    const rowIdx = Math.max(0, Math.min(pitches.length - 1, Math.floor(y / ROW_HEIGHT)));
    const pitch = pitches[rowIdx];

    onAddNote(track.id, clip.id, {
      pitch,
      startBeat,
      durationBeats: Math.max(snapBeats, Math.min(lastDurationBeats, clip.lengthBeats - startBeat)),
      velocity: 100,
    });
    onAuditionNoteOn(track, pitch);
    window.setTimeout(() => onAuditionNoteOff(track, pitch), 180);
  };

  const handleTranspose = (semis: number) => {
    clip.notes.forEach((n) => {
      const next = Math.max(MIN_PITCH, Math.min(MAX_PITCH, n.pitch + semis));
      onUpdateNote(track.id, clip.id, n.id, { pitch: next });
    });
  };

  return (
    <div className="h-full flex flex-col min-h-0 select-none">
      {/* Piano Roll Mini Toolbar */}
      <div className="h-9 shrink-0 px-3 bg-[#15181E] border-b border-[#2B303A] flex items-center justify-between gap-3 overflow-x-auto">
        <div className="flex items-center gap-3 text-xs shrink-0">
          <span className="font-medium text-[#ECEEF2] whitespace-nowrap">
            {clip.name} · <span className="font-mono text-[#8E96A4]">{formatBarLength(clip.lengthBeats)}</span>
          </span>

          {looped && (
            <span className="flex items-center gap-1 text-[11px] font-mono text-[#E88D3F] whitespace-nowrap">
              <Repeat className="w-3 h-3" />
              <span>Looped to {formatBarLength(totalClipSpan)}</span>
            </span>
          )}

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => onResizeClipLength(track.id, clip.id, Math.max(MIN_CLIP_BEATS, clip.lengthBeats - BEATS_PER_BAR))}
              disabled={clip.lengthBeats <= BEATS_PER_BAR}
              className="h-6 px-2 rounded bg-[#1E222A] border border-[#2B303A] text-[11px] text-[#C5CBD6] hover:text-[#ECEEF2] disabled:opacity-40 flex items-center gap-1 transition-colors whitespace-nowrap"
              title="Shorten MIDI zone by 1 bar"
            >
              <Minus className="w-3 h-3" />
              <span>1 Bar</span>
            </button>
            <button
              type="button"
              onClick={() => onResizeClipLength(track.id, clip.id, clip.lengthBeats + BEATS_PER_BAR)}
              className="h-6 px-2 rounded bg-[#1E222A] border border-[#2B303A] text-[11px] text-[#C5CBD6] hover:text-[#ECEEF2] flex items-center gap-1 transition-colors whitespace-nowrap"
              title="Extend MIDI zone by 1 bar"
            >
              <Plus className="w-3 h-3" />
              <span>1 Bar</span>
            </button>
          </div>
        </div>

        <div className="flex items-center gap-2 text-xs shrink-0">
          <span className="text-[#8E96A4]">Grid</span>
          <select
            value={snapBeats}
            onChange={(e) => onChangeSnapBeats(Number(e.target.value))}
            className="h-6 bg-[#111317] border border-[#2B303A] rounded px-1.5 text-[11px] text-[#ECEEF2] focus:outline-none focus:border-[#E88D3F]"
            aria-label="Piano roll snap"
          >
            <option value={1}>1/4</option>
            <option value={0.5}>1/8</option>
            <option value={0.25}>1/16</option>
            <option value={0.125}>1/32</option>
          </select>

          <div className="h-4 w-px bg-[#2B303A] mx-0.5" />

          <button
            type="button"
            onClick={() => handleTranspose(-12)}
            disabled={clip.notes.length === 0}
            className="h-6 px-1.5 rounded bg-[#1E222A] border border-[#2B303A] text-[11px] text-[#C5CBD6] hover:text-[#ECEEF2] disabled:opacity-40 flex items-center gap-0.5 transition-colors"
            title="Transpose down 1 octave"
          >
            <ArrowDown className="w-3 h-3" />
            <span>Oct</span>
          </button>
          <button
            type="button"
            onClick={() => handleTranspose(12)}
            disabled={clip.notes.length === 0}
            className="h-6 px-1.5 rounded bg-[#1E222A] border border-[#2B303A] text-[11px] text-[#C5CBD6] hover:text-[#ECEEF2] disabled:opacity-40 flex items-center gap-0.5 transition-colors"
            title="Transpose up 1 octave"
          >
            <ArrowUp className="w-3 h-3" />
            <span>Oct</span>
          </button>

          <button
            type="button"
            onClick={() => onClearClip(track.id, clip.id)}
            disabled={clip.notes.length === 0}
            className="h-6 px-2 rounded bg-[#1E222A] border border-[#2B303A] text-[11px] text-[#8E96A4] hover:text-[#E56B6F] disabled:opacity-40 flex items-center gap-1 transition-colors"
            title="Clear all notes in this zone"
          >
            <Trash2 className="w-3 h-3" />
            <span>Clear</span>
          </button>
        </div>
      </div>

      {/* Piano Roll Body */}
      <div ref={scrollRef} className="flex-1 min-h-0 overflow-auto daw-scroll bg-[#111317] relative">
        <div className="flex relative" style={{ width: KEY_STRIP_WIDTH + totalWidth, height: totalHeight + 24 }}>
          {/* Left Sticky Pitch Key Strip */}
          <div className="sticky left-0 z-20 shrink-0 bg-[#181B21] border-r border-[#2B303A]" style={{ width: KEY_STRIP_WIDTH }}>
            {/* Top spacer matching beat ruler */}
            <div className="h-6 sticky top-0 z-30 bg-[#15181E] border-b border-[#2B303A]" />
            {pitches.map((pitch) => {
              const black = isBlackKey(pitch);
              const isC = pitch % 12 === 0;
              return (
                <button
                  key={pitch}
                  type="button"
                  onPointerDown={() => {
                    activeKeyPitchRef.current = pitch;
                    onAuditionNoteOn(track, pitch);
                  }}
                  onPointerUp={() => {
                    if (activeKeyPitchRef.current === pitch) {
                      activeKeyPitchRef.current = null;
                      onAuditionNoteOff(track, pitch);
                    }
                  }}
                  onPointerLeave={() => {
                    if (activeKeyPitchRef.current === pitch) {
                      activeKeyPitchRef.current = null;
                      onAuditionNoteOff(track, pitch);
                    }
                  }}
                  className={`w-full px-1.5 flex items-center justify-end text-[10px] font-mono border-b border-[#232730] transition-colors ${
                    black
                      ? 'bg-[#1D2129] text-[#7D8594] hover:bg-[#292F3B]'
                      : isC
                      ? 'bg-[#E3E6EC] text-[#111317] font-semibold hover:bg-[#E88D3F]'
                      : 'bg-[#CBD0DA] text-[#2B303A] hover:bg-[#E88D3F]'
                  }`}
                  style={{ height: ROW_HEIGHT }}
                >
                  {isC ? midiToNoteName(pitch) : ''}
                </button>
              );
            })}
          </div>

          {/* Right Note Grid */}
          <div className="relative" style={{ width: totalWidth }}>
            {/* Clip Beat Ruler */}
            <div className="h-6 sticky top-0 z-10 bg-[#15181E] border-b border-[#2B303A] flex">
              {Array.from({ length: Math.ceil(clip.lengthBeats) }, (_, b) => {
                const isBarStart = b % BEATS_PER_BAR === 0;
                const width = Math.min(1, clip.lengthBeats - b) * BEAT_WIDTH_PX;
                const barNum = Math.floor((clip.startBeat + b) / BEATS_PER_BAR) + 1;
                const beatNum = (b % BEATS_PER_BAR) + 1;
                return (
                  <div
                    key={b}
                    className={`shrink-0 h-full px-1.5 flex items-center text-[10px] font-mono tabular-nums border-r ${
                      isBarStart ? 'border-[#3A4150] text-[#ECEEF2]' : 'border-[#232730] text-[#6B7382]'
                    }`}
                    style={{ width }}
                  >
                    {isBarStart ? `${barNum}.1` : `${barNum}.${beatNum}`}
                  </div>
                );
              })}
            </div>

            {/* Horizontal Pitch Rows + Vertical Grid Lines */}
            <div
              className="relative cursor-crosshair"
              style={{ width: totalWidth, height: totalHeight }}
              onClick={handleGridClick}
            >
              {pitches.map((pitch) => {
                const black = isBlackKey(pitch);
                return (
                  <div
                    key={pitch}
                    className={`border-b border-[#1D2129] ${black ? 'bg-[#111317]' : 'bg-[#161920]'}`}
                    style={{ height: ROW_HEIGHT }}
                  />
                );
              })}

              {/* Vertical Subdivision Lines */}
              <div className="absolute inset-0 pointer-events-none">
                {Array.from({ length: subdivisions + 1 }, (_, i) => {
                  const beat = i * snapBeats;
                  if (beat > clip.lengthBeats) return null;
                  const isBar = Math.abs(beat % BEATS_PER_BAR) < 0.001;
                  const isBeat = Math.abs(beat % 1) < 0.001;
                  return (
                    <div
                      key={i}
                      className={`absolute top-0 bottom-0 ${
                        isBar
                          ? 'w-px bg-[#3A4150]'
                          : isBeat
                          ? 'w-px bg-[#272C36]'
                          : 'w-px bg-[#1C2028]'
                      }`}
                      style={{ left: beat * BEAT_WIDTH_PX }}
                    />
                  );
                })}
              </div>

              {/* Placed MIDI Notes */}
              {clip.notes.map((note) => {
                const rowIdx = MAX_PITCH - note.pitch;
                if (rowIdx < 0 || rowIdx >= pitches.length) return null;
                const isSelected = note.id === selectedNoteId;
                const left = note.startBeat * BEAT_WIDTH_PX;
                const width = Math.max(20, note.durationBeats * BEAT_WIDTH_PX);
                const top = rowIdx * ROW_HEIGHT;

                return (
                  <div
                    key={note.id}
                    data-note="true"
                    onClick={(e) => {
                      e.stopPropagation();
                      setSelectedNoteId(note.id);
                      if (e.altKey) {
                        onDeleteNote(track.id, clip.id, note.id);
                        setSelectedNoteId(null);
                      }
                    }}
                    onDoubleClick={(e) => {
                      e.stopPropagation();
                      onDeleteNote(track.id, clip.id, note.id);
                      setSelectedNoteId(null);
                    }}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      onDeleteNote(track.id, clip.id, note.id);
                      setSelectedNoteId(null);
                    }}
                    onPointerDown={(e) => {
                      if (e.button !== 0) return;
                      e.stopPropagation();
                      setSelectedNoteId(note.id);
                      onAuditionNoteOn(track, note.pitch);
                      window.setTimeout(() => onAuditionNoteOff(track, note.pitch), 140);

                      const target = e.target as HTMLElement;
                      const resizeEdge = target.closest('[data-note-resize]')?.getAttribute('data-note-resize');
                      const type: NoteDragState['type'] =
                        resizeEdge === 'right'
                          ? 'resize-right'
                          : resizeEdge === 'left'
                          ? 'resize-left'
                          : 'move';

                      setDragState({
                        type,
                        noteId: note.id,
                        startX: e.clientX,
                        startY: e.clientY,
                        origStartBeat: note.startBeat,
                        origPitch: note.pitch,
                        origDuration: note.durationBeats,
                        moved: false,
                      });
                    }}
                    className={`group/note absolute rounded-[3px] flex items-center px-2 text-[10px] font-mono text-[#111317] font-medium cursor-grab active:cursor-grabbing overflow-hidden ${
                      isSelected ? 'ring-1 ring-[#ECEEF2] z-10' : 'ring-1 ring-black/40'
                    }`}
                    style={{
                      left,
                      top: top + 1,
                      width,
                      height: ROW_HEIGHT - 2,
                      backgroundColor: track.color,
                    }}
                    title="Drag body to move · Drag left/right edge to extend or shorten · Double-click or right-click to delete"
                  >
                    {/* Left Resize Handle */}
                    <div
                      data-note-resize="left"
                      className="absolute left-0 top-0 bottom-0 w-2 cursor-ew-resize hover:bg-black/25 z-10"
                      title="Drag to trim note start"
                    />

                    <span className="truncate pointer-events-none select-none">{midiToNoteName(note.pitch)}</span>

                    {/* Right Resize Handle (clearly visible grip on hover) */}
                    <div
                      data-note-resize="right"
                      className="absolute right-0 top-0 bottom-0 w-2.5 cursor-ew-resize flex items-center justify-center hover:bg-black/30 bg-black/10 transition-colors z-10"
                      title="Drag to extend or shorten note"
                    >
                      <span className="w-[2px] h-2.5 rounded-full bg-[#111317]/60" />
                    </div>
                  </div>
                );
              })}

              {/* Playhead inside Piano Roll (wraps smoothly during looped repeats) */}
              {showPlayhead && (
                <div
                  className="absolute top-0 bottom-0 w-[2px] bg-[#E88D3F] pointer-events-none z-20"
                  style={{ transform: `translateX(${wrappedPlayheadBeat * BEAT_WIDTH_PX}px)` }}
                />
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
