import React, { useEffect, useRef, useState } from 'react';
import { Plus, Trash2, Volume2, VolumeX, Piano, Plug, X, Repeat } from 'lucide-react';
import {
  BEATS_PER_BAR,
  MIN_CLIP_BEATS,
  MidiClip,
  Track,
  VstPluginRef,
  getClipTotalBeats,
  isClipLooped,
} from '../types/daw';
import { floorToGrid, formatBarLength, snapBeat } from '../utils/music';
import { AddTrackMenu } from './AddTrackMenu';

interface TrackTimelineSceneProps {
  tracks: Track[];
  selectedTrackId: string | null;
  selectedClipId: string | null;
  vstLibrary: VstPluginRef[];
  playheadBeat: number;
  loopEnabled: boolean;
  loopStartBeat: number;
  loopEndBeat: number;
  snapBeats: number;
  totalBars: number;
  onSelectTrack: (trackId: string) => void;
  onSelectClip: (trackId: string, clipId: string, openMidi?: boolean) => void;
  onAddInstrumentTrack: () => void;
  onOpenAddVstModal: () => void;
  onAddExistingVstTrack: (plugin: VstPluginRef) => void;
  onRenameTrack: (trackId: string, name: string) => void;
  onUpdateTrack: (trackId: string, patch: Partial<Pick<Track, 'volume' | 'muted' | 'solo'>>) => void;
  onDeleteTrack: (trackId: string) => void;
  onCreateClipAt: (trackId: string, startBeat: number) => void;
  onMoveClip: (trackId: string, clipId: string, newStartBeat: number) => void;
  onResizeClip: (trackId: string, clipId: string, newStartBeat: number, newLengthBeats: number, clearLoop?: boolean) => void;
  onLoopResizeClip: (trackId: string, clipId: string, newLoopBeats: number) => void;
  onDeleteClip: (trackId: string, clipId: string) => void;
  onSeekBeat: (beat: number) => void;
  vstLoadStates?: Record<string, { status: 'loading' | 'loaded' | 'error'; error?: string }>;
  onOpenVstWindow?: (trackId: string) => void;
}

const BEAT_WIDTH = 36; // 144px per bar — spacious and crisp
const TRACK_HEIGHT = 76;
const SIDEBAR_WIDTH = 256;

type DragMode =
  | {
      type: 'move';
      trackId: string;
      clipId: string;
      startX: number;
      origStartBeat: number;
      origLengthBeats: number;
      origTotalBeats: number;
    }
  | {
      type: 'resize-zone-right';
      trackId: string;
      clipId: string;
      startX: number;
      origStartBeat: number;
      origLengthBeats: number;
      origTotalBeats: number;
      clearLoop: boolean;
    }
  | {
      type: 'resize-left';
      trackId: string;
      clipId: string;
      startX: number;
      origStartBeat: number;
      origLengthBeats: number;
      origTotalBeats: number;
    }
  | {
      type: 'resize-loop';
      trackId: string;
      clipId: string;
      startX: number;
      origStartBeat: number;
      origLengthBeats: number;
      origTotalBeats: number;
    };

export const TrackTimelineScene: React.FC<TrackTimelineSceneProps> = ({
  tracks,
  selectedTrackId,
  selectedClipId,
  vstLibrary,
  playheadBeat,
  loopEnabled,
  loopStartBeat,
  loopEndBeat,
  snapBeats,
  totalBars,
  onSelectTrack,
  onSelectClip,
  onAddInstrumentTrack,
  onOpenAddVstModal,
  onAddExistingVstTrack,
  onRenameTrack,
  onUpdateTrack,
  onDeleteTrack,
  onCreateClipAt,
  onMoveClip,
  onResizeClip,
  onLoopResizeClip,
  onDeleteClip,
  onSeekBeat,
  vstLoadStates,
  onOpenVstWindow,
}) => {
  const [addMenuOpen, setAddMenuOpen] = useState(false);
  const [editingTrackId, setEditingTrackId] = useState<string | null>(null);
  const [nameDraft, setNameDraft] = useState('');
  const [dragState, setDragState] = useState<DragMode | null>(null);
  const [dragHint, setDragHint] = useState<{ clipId: string; text: string } | null>(null);
  const timelineScrollRef = useRef<HTMLDivElement>(null);

  const totalBeats = totalBars * BEATS_PER_BAR;
  const gridWidthPx = totalBeats * BEAT_WIDTH;

  useEffect(() => {
    if (!dragState) return;

    const handleMove = (e: PointerEvent) => {
      const deltaPx = e.clientX - dragState.startX;
      const deltaBeatsRaw = deltaPx / BEAT_WIDTH;
      const gridStep = snapBeats >= 4 ? 1 : snapBeats;

      if (dragState.type === 'move') {
        const snappedStart = Math.max(0, snapBeat(dragState.origStartBeat + deltaBeatsRaw, snapBeats));
        onMoveClip(dragState.trackId, dragState.clipId, snappedStart);
        setDragHint({
          clipId: dragState.clipId,
          text: `Bar ${(snappedStart / BEATS_PER_BAR + 1).toFixed(snappedStart % 4 === 0 ? 0 : 1)}`,
        });
      } else if (dragState.type === 'resize-zone-right') {
        const baseForResize = dragState.clearLoop ? dragState.origTotalBeats : dragState.origLengthBeats;
        const rawLen = baseForResize + deltaBeatsRaw;
        const snappedLen = Math.max(MIN_CLIP_BEATS, snapBeat(rawLen, gridStep));
        onResizeClip(dragState.trackId, dragState.clipId, dragState.origStartBeat, snappedLen, dragState.clearLoop);
        setDragHint({
          clipId: dragState.clipId,
          text: `Zone: ${formatBarLength(snappedLen)}`,
        });
      } else if (dragState.type === 'resize-loop') {
        const rawTotal = dragState.origTotalBeats + deltaBeatsRaw;
        const snappedTotal = Math.max(dragState.origLengthBeats, snapBeat(rawTotal, gridStep));
        onLoopResizeClip(dragState.trackId, dragState.clipId, snappedTotal);
        const repeats = snappedTotal / Math.max(0.25, dragState.origLengthBeats);
        setDragHint({
          clipId: dragState.clipId,
          text:
            snappedTotal <= dragState.origLengthBeats + 0.01
              ? `No loop · ${formatBarLength(dragState.origLengthBeats)}`
              : `Loop ×${Number.isInteger(repeats) ? repeats : repeats.toFixed(1)} · ${formatBarLength(snappedTotal)}`,
        });
      } else if (dragState.type === 'resize-left') {
        const origEnd = dragState.origStartBeat + dragState.origLengthBeats;
        const newStart = Math.max(
          0,
          Math.min(origEnd - MIN_CLIP_BEATS, snapBeat(dragState.origStartBeat + deltaBeatsRaw, gridStep))
        );
        const newLen = Math.max(MIN_CLIP_BEATS, origEnd - newStart);
        onResizeClip(dragState.trackId, dragState.clipId, newStart, newLen, false);
        setDragHint({ clipId: dragState.clipId, text: `Zone: ${formatBarLength(newLen)}` });
      }
    };

    const handleUp = () => {
      setDragState(null);
      setDragHint(null);
    };

    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    window.addEventListener('pointercancel', handleUp);
    return () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
      window.removeEventListener('pointercancel', handleUp);
    };
  }, [dragState, snapBeats, onMoveClip, onResizeClip, onLoopResizeClip]);

  const handleRulerPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const rawBeat = Math.max(0, Math.min(totalBeats, x / BEAT_WIDTH));
    const snapped = snapBeat(rawBeat, Math.min(1, snapBeats));
    onSeekBeat(snapped);
  };

  const handleLaneDoubleClick = (e: React.MouseEvent<HTMLDivElement>, trackId: string) => {
    if ((e.target as HTMLElement).closest('[data-clip="true"]')) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const rawBeat = Math.max(0, x / BEAT_WIDTH);
    const barStartBeat = floorToGrid(rawBeat, BEATS_PER_BAR);
    onCreateClipAt(trackId, barStartBeat);
  };

  const startEditingTrackName = (track: Track) => {
    setEditingTrackId(track.id);
    setNameDraft(track.name);
  };

  const commitTrackName = () => {
    if (editingTrackId && nameDraft.trim()) {
      onRenameTrack(editingTrackId, nameDraft.trim());
    }
    setEditingTrackId(null);
  };

  const renderClipNotesPreview = (clip: MidiClip) => {
    if (clip.notes.length === 0) return null;
    const totalClipBeats = getClipTotalBeats(clip);
    const patternLen = Math.max(0.25, clip.lengthBeats);
    const pitches = clip.notes.map((n) => n.pitch);
    const minP = Math.min(...pitches) - 2;
    const maxP = Math.max(...pitches) + 2;
    const span = Math.max(12, maxP - minP);

    const elements: React.ReactNode[] = [];
    for (let repOffset = 0; repOffset < totalClipBeats - 0.001; repOffset += patternLen) {
      const isRepeat = repOffset > 0.001;
      clip.notes.forEach((note) => {
        if (note.startBeat >= patternLen - 0.001) return;
        const absBeat = repOffset + note.startBeat;
        if (absBeat >= totalClipBeats - 0.001) return;
        const maxDur = Math.min(patternLen - note.startBeat, totalClipBeats - absBeat);
        const dur = Math.max(0.05, Math.min(note.durationBeats, maxDur));

        const leftPct = (absBeat / totalClipBeats) * 100;
        const widthPct = Math.max(1.2, (dur / totalClipBeats) * 100);
        const topPct = 100 - ((note.pitch - minP) / span) * 100;

        elements.push(
          <div
            key={`${note.id}_${repOffset}`}
            className={`absolute h-[3px] rounded-[1px] ${isRepeat ? 'bg-[#ECEEF2]/50' : 'bg-[#ECEEF2]/90'}`}
            style={{
              left: `${leftPct}%`,
              width: `${widthPct}%`,
              top: `${Math.max(0, Math.min(92, topPct))}%`,
            }}
          />
        );
      });
    }

    return <div className="absolute inset-x-0.5 top-6 bottom-1.5 pointer-events-none overflow-hidden">{elements}</div>;
  };

  const renderLoopDividers = (clip: MidiClip) => {
    const totalClipBeats = getClipTotalBeats(clip);
    const patternLen = Math.max(0.25, clip.lengthBeats);
    if (totalClipBeats <= patternLen + 0.01) return null;

    const dividers: React.ReactNode[] = [];
    for (let offset = patternLen; offset < totalClipBeats - 0.01; offset += patternLen) {
      const leftPx = offset * BEAT_WIDTH;
      dividers.push(
        <div
          key={offset}
          className="absolute top-5 bottom-0 w-px border-l border-dashed border-[#ECEEF2]/45 pointer-events-none"
          style={{ left: leftPx }}
        />
      );
    }

    return (
      <>
        {/* Slightly dimmed background tint for looped repetition copies */}
        <div
          className="absolute top-5 bottom-0 right-0 bg-black/20 pointer-events-none"
          style={{ left: patternLen * BEAT_WIDTH }}
        />
        {dividers}
      </>
    );
  };

  const barsArray = Array.from({ length: totalBars }, (_, i) => i + 1);

  return (
    <section className="flex-1 min-h-0 flex bg-[#111317] select-none overflow-hidden">
      {/* Left Track Layout Sidebar */}
      <aside
        className="shrink-0 bg-[#181B21] border-r border-[#2B303A] flex flex-col min-h-0 relative"
        style={{ width: SIDEBAR_WIDTH }}
      >
        {/* Track Column Header with "+" Button */}
        <div className="h-9 shrink-0 px-3 border-b border-[#2B303A] flex items-center justify-between relative">
          <span className="text-xs font-medium text-[#8E96A4]">
            Tracks {tracks.length > 0 ? `· ${tracks.length}` : ''}
          </span>
          <button
            type="button"
            onClick={() => setAddMenuOpen((prev) => !prev)}
            className="w-6 h-6 rounded-md bg-[#232832] border border-[#343A47] text-[#ECEEF2] hover:bg-[#E88D3F] hover:border-[#E88D3F] hover:text-[#111317] flex items-center justify-center transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#E88D3F]"
            title="Add Instrument or VST track"
            aria-label="Add track"
          >
            <Plus className="w-3.5 h-3.5" />
          </button>

          <AddTrackMenu
            isOpen={addMenuOpen}
            onClose={() => setAddMenuOpen(false)}
            vstLibrary={vstLibrary}
            onAddInstrument={onAddInstrumentTrack}
            onOpenAddVstModal={onOpenAddVstModal}
            onAddExistingVst={onAddExistingVstTrack}
          />
        </div>

        {/* Track Headers List */}
        <div className="flex-1 overflow-y-auto daw-scroll divide-y divide-[#2B303A]">
          {tracks.length === 0 ? (
            <div className="px-4 py-10 text-center">
              <p className="text-xs text-[#8E96A4] leading-relaxed">
                No tracks yet. Click <span className="text-[#ECEEF2] font-medium">+</span> above to add a Piano instrument or a VST3 plugin like Vital.
              </p>
            </div>
          ) : (
            tracks.map((track) => {
              const isSelected = track.id === selectedTrackId;
              return (
                <div
                  key={track.id}
                  onClick={() => onSelectTrack(track.id)}
                  className={`px-3 py-2 flex flex-col justify-between transition-colors cursor-pointer group ${
                    isSelected ? 'bg-[#222731]' : 'bg-[#181B21] hover:bg-[#1D2129]'
                  }`}
                  style={{ height: TRACK_HEIGHT }}
                >
                  {/* Row 1: Track color + icon + editable name + delete */}
                  <div className="flex items-center justify-between gap-2 min-w-0">
                    <div className="flex items-center gap-2 min-w-0 flex-1">
                      <span
                        className="w-2.5 h-2.5 rounded-[3px] shrink-0"
                        style={{ backgroundColor: track.color }}
                        aria-hidden="true"
                      />
                      {track.kind === 'instrument' ? (
                        <Piano className="w-3.5 h-3.5 text-[#8E96A4] shrink-0" />
                      ) : (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onSelectTrack(track.id);
                            onOpenVstWindow?.(track.id);
                          }}
                          className="relative flex items-center justify-center w-5 h-5 rounded hover:bg-[#111317] shrink-0 transition-colors"
                          title={
                            vstLoadStates?.[track.id]?.status === 'error'
                              ? `VST failed to load: ${vstLoadStates[track.id]?.error || 'click to retry'}`
                              : vstLoadStates?.[track.id]?.status === 'loading'
                              ? `Loading ${track.vstPluginName || track.name}...`
                              : `Open ${track.vstPluginName || track.name} floating window`
                          }
                          aria-label={`Open ${track.vstPluginName || track.name} window`}
                        >
                          <Plug
                            className={`w-3.5 h-3.5 ${
                              vstLoadStates?.[track.id]?.status === 'error'
                                ? 'text-[#FCA5A5]'
                                : vstLoadStates?.[track.id]?.status === 'loading'
                                ? 'text-[#E88D3F] animate-pulse'
                                : 'text-[#4FA686]'
                            }`}
                          />
                        </button>
                      )}

                      {editingTrackId === track.id ? (
                        <input
                          type="text"
                          value={nameDraft}
                          autoFocus
                          onChange={(e) => setNameDraft(e.target.value)}
                          onBlur={commitTrackName}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') commitTrackName();
                            if (e.key === 'Escape') setEditingTrackId(null);
                          }}
                          className="w-full bg-[#111317] border border-[#E88D3F] rounded px-1.5 py-0.5 text-xs text-[#ECEEF2] focus:outline-none"
                          onClick={(e) => e.stopPropagation()}
                        />
                      ) : (
                        <button
                          type="button"
                          onDoubleClick={(e) => {
                            e.stopPropagation();
                            startEditingTrackName(track);
                          }}
                          className="text-left text-[13px] font-medium text-[#ECEEF2] truncate hover:text-[#E88D3F] transition-colors"
                          title="Double-click to rename"
                        >
                          {track.name}
                        </button>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onDeleteTrack(track.id);
                      }}
                      className="opacity-0 group-hover:opacity-100 focus:opacity-100 w-6 h-6 flex items-center justify-center rounded text-[#8E96A4] hover:text-[#E56B6F] hover:bg-[#111317] transition-all shrink-0"
                      title="Delete track"
                      aria-label={`Delete ${track.name}`}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  {/* Row 2: Mute / Solo / Volume */}
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onUpdateTrack(track.id, { muted: !track.muted });
                        }}
                        className={`w-6 h-5 rounded text-[11px] font-semibold transition-colors ${
                          track.muted
                            ? 'bg-[#D97706] text-[#111317]'
                            : 'bg-[#111317] text-[#8E96A4] hover:text-[#ECEEF2]'
                        }`}
                        title="Mute"
                      >
                        M
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onUpdateTrack(track.id, { solo: !track.solo });
                        }}
                        className={`w-6 h-5 rounded text-[11px] font-semibold transition-colors ${
                          track.solo
                            ? 'bg-[#4E8CC7] text-[#111317]'
                            : 'bg-[#111317] text-[#8E96A4] hover:text-[#ECEEF2]'
                        }`}
                        title="Solo"
                      >
                        S
                      </button>
                    </div>

                    <div className="flex items-center gap-1.5 flex-1 min-w-0 justify-end" onClick={(e) => e.stopPropagation()}>
                      {track.muted ? (
                        <VolumeX className="w-3 h-3 text-[#8E96A4] shrink-0" />
                      ) : (
                        <Volume2 className="w-3 h-3 text-[#8E96A4] shrink-0" />
                      )}
                      <input
                        type="range"
                        min={0}
                        max={1}
                        step={0.01}
                        value={track.volume}
                        onChange={(e) => onUpdateTrack(track.id, { volume: Number(e.target.value) })}
                        className="studio-slider w-20"
                        aria-label={`${track.name} volume`}
                      />
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </aside>

      {/* Right Arrangement Timeline Canvas */}
      <div ref={timelineScrollRef} className="flex-1 min-w-0 overflow-auto daw-scroll relative bg-[#111317]">
        <div className="relative" style={{ width: Math.max(gridWidthPx, 960), minHeight: '100%' }}>
          {/* Bar Ruler */}
          <div
            className="h-9 sticky top-0 z-20 bg-[#15181E] border-b border-[#2B303A] cursor-pointer flex items-end"
            style={{ width: gridWidthPx }}
            onPointerDown={handleRulerPointerDown}
          >
            {barsArray.map((bar) => (
              <div
                key={bar}
                className="relative shrink-0 h-full border-r border-[#2B303A] flex flex-col justify-between px-1.5 py-1"
                style={{ width: BEATS_PER_BAR * BEAT_WIDTH }}
              >
                <span className="font-mono text-[11px] font-medium text-[#8E96A4] tabular-nums">
                  {bar}
                </span>
                <div className="flex items-end w-full">
                  {[0, 1, 2, 3].map((b) => (
                    <div
                      key={b}
                      className={`h-1.5 ${b > 0 ? 'border-l border-[#2B303A]/80' : ''}`}
                      style={{ width: BEAT_WIDTH }}
                    />
                  ))}
                </div>
              </div>
            ))}

            {/* Loop Region Highlight on Ruler */}
            {loopEnabled && (
              <div
                className="absolute top-0 bottom-0 bg-[#E88D3F]/15 border-x border-[#E88D3F]/70 pointer-events-none"
                style={{
                  left: loopStartBeat * BEAT_WIDTH,
                  width: Math.max(BEAT_WIDTH, (loopEndBeat - loopStartBeat) * BEAT_WIDTH),
                }}
              />
            )}
          </div>

          {/* Empty State when no tracks exist */}
          {tracks.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-20 px-6 text-center">
              <h2 className="text-lg font-semibold text-[#ECEEF2] tracking-tight">
                Start your track scene
              </h2>
              <p className="text-sm text-[#8E96A4] mt-1.5 max-w-md leading-relaxed">
                Add a playable Piano instrument or register a VST3 plugin like Vital. Then double-click any track lane to create a 1-Bar MIDI zone.
              </p>
              <div className="flex items-center gap-3 mt-5">
                <button
                  type="button"
                  onClick={onAddInstrumentTrack}
                  className="h-9 px-4 rounded-md bg-[#E88D3F] text-[#111317] text-xs font-semibold hover:bg-[#F09B52] flex items-center gap-1.5 transition-colors"
                >
                  <Piano className="w-3.5 h-3.5" />
                  <span>Add Piano Instrument</span>
                </button>
                <button
                  type="button"
                  onClick={onOpenAddVstModal}
                  className="h-9 px-4 rounded-md bg-[#1E222A] border border-[#2B303A] text-[#ECEEF2] text-xs font-medium hover:bg-[#272C37] flex items-center gap-1.5 transition-colors"
                >
                  <Plug className="w-3.5 h-3.5 text-[#4FA686]" />
                  <span>Add VST</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="relative" style={{ width: gridWidthPx }}>
              {/* Vertical Bar & Beat Gridlines */}
              <div className="absolute inset-0 pointer-events-none flex">
                {barsArray.map((bar) => (
                  <div
                    key={bar}
                    className="shrink-0 h-full border-r border-[#242933] flex"
                    style={{ width: BEATS_PER_BAR * BEAT_WIDTH }}
                  >
                    {[0, 1, 2, 3].map((b) => (
                      <div
                        key={b}
                        className={`h-full ${b > 0 ? 'border-l border-[#1C2028]' : ''}`}
                        style={{ width: BEAT_WIDTH }}
                      />
                    ))}
                  </div>
                ))}
              </div>

              {/* Track Lanes */}
              {tracks.map((track) => {
                const isSelectedTrack = track.id === selectedTrackId;
                return (
                  <div
                    key={track.id}
                    onClick={() => onSelectTrack(track.id)}
                    onDoubleClick={(e) => handleLaneDoubleClick(e, track.id)}
                    className={`relative border-b border-[#222731] transition-colors ${
                      isSelectedTrack ? 'bg-[#171B22]/70' : 'bg-transparent hover:bg-[#15181E]/50'
                    }`}
                    style={{ height: TRACK_HEIGHT, width: gridWidthPx }}
                    title="Double-click to create a 1-Bar MIDI zone"
                  >
                    {track.clips.map((clip) => {
                      const isClipSelected = clip.id === selectedClipId;
                      const totalClipBeats = getClipTotalBeats(clip);
                      const looped = isClipLooped(clip);
                      const widthPx = Math.max(MIN_CLIP_BEATS * BEAT_WIDTH, totalClipBeats * BEAT_WIDTH);
                      const hint = dragHint?.clipId === clip.id ? dragHint.text : null;
                      const repeatCount = totalClipBeats / Math.max(0.25, clip.lengthBeats);
                      const defaultLabel = looped
                        ? `${clip.name} · ${formatBarLength(clip.lengthBeats)} ×${Number.isInteger(repeatCount) ? repeatCount : repeatCount.toFixed(1)}`
                        : `${clip.name} · ${formatBarLength(clip.lengthBeats)}`;

                      return (
                        <div
                          key={clip.id}
                          data-clip="true"
                          onClick={(e) => {
                            e.stopPropagation();
                            onSelectClip(track.id, clip.id, false);
                          }}
                          onDoubleClick={(e) => {
                            e.stopPropagation();
                            onSelectClip(track.id, clip.id, true);
                          }}
                          onPointerDown={(e) => {
                            if (e.button !== 0) return;
                            if ((e.target as HTMLElement).closest('[data-resize], button')) return;
                            e.stopPropagation();
                            onSelectClip(track.id, clip.id, false);
                            setDragState({
                              type: 'move',
                              trackId: track.id,
                              clipId: clip.id,
                              startX: e.clientX,
                              origStartBeat: clip.startBeat,
                              origLengthBeats: clip.lengthBeats,
                              origTotalBeats: totalClipBeats,
                            });
                          }}
                          className={`group/clip absolute top-1.5 bottom-1.5 rounded-[5px] overflow-hidden cursor-grab active:cursor-grabbing transition-shadow ${
                            isClipSelected
                              ? 'ring-2 ring-[#ECEEF2] shadow-lg z-10'
                              : 'ring-1 ring-black/40 hover:ring-[#ECEEF2]/60'
                          }`}
                          style={{
                            left: clip.startBeat * BEAT_WIDTH,
                            width: widthPx,
                            backgroundColor: `${track.color}33`,
                          }}
                        >
                          {/* Top Bar: clip title + delete + dedicated extendable Loop icon handle */}
                          <div
                            className="h-5 pl-2 pr-0 flex items-center justify-between gap-1 text-[11px] font-medium text-[#111317] relative z-10"
                            style={{ backgroundColor: track.color }}
                          >
                            <span className="truncate leading-none">{hint ?? defaultLabel}</span>

                            <div className="flex items-center h-full shrink-0">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onDeleteClip(track.id, clip.id);
                                }}
                                className="opacity-0 group-hover/clip:opacity-100 w-4 h-4 flex items-center justify-center rounded-sm hover:bg-black/20 transition-opacity shrink-0"
                                title="Delete MIDI zone"
                                aria-label="Delete MIDI zone"
                              >
                                <X className="w-2.5 h-2.5" />
                              </button>

                              {/* Extendable Loop Icon Handle on Top Bar */}
                              <div
                                data-resize="loop"
                                onPointerDown={(e) => {
                                  if (e.button !== 0) return;
                                  e.stopPropagation();
                                  onSelectClip(track.id, clip.id, false);
                                  setDragState({
                                    type: 'resize-loop',
                                    trackId: track.id,
                                    clipId: clip.id,
                                    startX: e.clientX,
                                    origStartBeat: clip.startBeat,
                                    origLengthBeats: clip.lengthBeats,
                                    origTotalBeats: totalClipBeats,
                                  });
                                }}
                                className={`h-full px-1.5 flex items-center justify-center cursor-ew-resize transition-colors border-l border-black/15 ${
                                  looped
                                    ? 'bg-black/25 text-[#ECEEF2]'
                                    : 'hover:bg-black/20 text-[#111317]/80 hover:text-[#111317]'
                                }`}
                                title="Drag to loop and repeat this MIDI zone"
                                aria-label="Drag to loop MIDI zone"
                              >
                                <Repeat className="w-3 h-3" />
                              </div>
                            </div>
                          </div>

                          {/* Loop repetition seam dividers & dimmed copies */}
                          {renderLoopDividers(clip)}

                          {/* Miniature MIDI Notes Preview (repeated when looped) */}
                          {renderClipNotesPreview(clip)}

                          {/* Base pattern seam handle underneath top bar when looped */}
                          {looped && (
                            <div
                              data-resize="zone-seam"
                              onPointerDown={(e) => {
                                if (e.button !== 0) return;
                                e.stopPropagation();
                                onSelectClip(track.id, clip.id, false);
                                setDragState({
                                  type: 'resize-zone-right',
                                  trackId: track.id,
                                  clipId: clip.id,
                                  startX: e.clientX,
                                  origStartBeat: clip.startBeat,
                                  origLengthBeats: clip.lengthBeats,
                                  origTotalBeats: totalClipBeats,
                                  clearLoop: false,
                                });
                              }}
                              className="absolute top-5 bottom-0 w-2 -ml-1 cursor-ew-resize hover:bg-[#ECEEF2]/35 transition-colors z-10"
                              style={{ left: clip.lengthBeats * BEAT_WIDTH }}
                              title="Drag to resize base MIDI zone length while keeping loop"
                            />
                          )}

                          {/* Left Resize Handle */}
                          <div
                            data-resize="left"
                            onPointerDown={(e) => {
                              if (e.button !== 0) return;
                              e.stopPropagation();
                              onSelectClip(track.id, clip.id, false);
                              setDragState({
                                type: 'resize-left',
                                trackId: track.id,
                                clipId: clip.id,
                                startX: e.clientX,
                                origStartBeat: clip.startBeat,
                                origLengthBeats: clip.lengthBeats,
                                origTotalBeats: totalClipBeats,
                              });
                            }}
                            className="absolute left-0 top-5 bottom-0 w-2 cursor-ew-resize hover:bg-[#ECEEF2]/35 transition-colors z-10"
                            title="Drag to trim or extend start"
                          />

                          {/* Right Resize Handle UNDERNEATH top bar → Extends the MIDI zone itself */}
                          <div
                            data-resize="right"
                            onPointerDown={(e) => {
                              if (e.button !== 0) return;
                              e.stopPropagation();
                              onSelectClip(track.id, clip.id, false);
                              setDragState({
                                type: 'resize-zone-right',
                                trackId: track.id,
                                clipId: clip.id,
                                startX: e.clientX,
                                origStartBeat: clip.startBeat,
                                origLengthBeats: clip.lengthBeats,
                                origTotalBeats: totalClipBeats,
                                clearLoop: true,
                              });
                            }}
                            className="absolute right-0 top-5 bottom-0 w-2.5 cursor-ew-resize flex items-center justify-center hover:bg-[#ECEEF2]/35 transition-colors z-10"
                            title="Drag underneath the top bar to extend or shorten the MIDI zone"
                          >
                            <span className="w-0.5 h-5 rounded-full bg-[#ECEEF2]/70 opacity-0 group-hover/clip:opacity-100" />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                );
              })}

              {/* Subtle bottom hint space */}
              <div className="px-4 py-3 text-xs text-[#6B7382]">
                Double-click a lane to add a 1-Bar MIDI zone · Drag the top-bar <Repeat className="w-3 h-3 inline mx-0.5 -mt-0.5" /> icon to loop · Drag the edge underneath the top bar to extend the zone.
              </div>
            </div>
          )}

          {/* Global Playhead */}
          <div
            className="absolute top-0 bottom-0 w-[2px] bg-[#E88D3F] pointer-events-none z-30"
            style={{ transform: `translateX(${playheadBeat * BEAT_WIDTH}px)` }}
          >
            <div className="w-2.5 h-2.5 -ml-[4px] bg-[#E88D3F] rotate-45 -mt-1" />
          </div>
        </div>
      </div>
    </section>
  );
};
