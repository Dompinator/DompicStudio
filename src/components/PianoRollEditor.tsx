import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Minus, Plus, Trash2, ArrowDown, ArrowUp, Repeat, Music, Check, Stamp, ChevronDown, ChevronRight, X } from 'lucide-react';
import {
  BEATS_PER_BAR,
  MIN_CLIP_BEATS,
  MidiClip,
  MidiNote,
  SAMPLER_BASE_PITCH,
  SAMPLER_PAD_COUNT,
  SAMPLER_PAD_LABELS,
  Track,
  getClipTotalBeats,
  getTrackDompicDrumsParams,
  isClipLooped,
} from '../types/daw';
import { getDompicDrumKit } from '../audio/drumKits';
import {
  MIDI_STAMP_CATEGORIES,
  MidiStampCategoryId,
  getMidiStampById,
} from '../utils/midiStamps';
import {
  NOTE_NAMES,
  POPULAR_SCALES,
  ScaleId,
  formatBarLength,
  getScaleDef,
  isBlackKey,
  isPitchInScale,
  isPitchScaleRoot,
  midiToNoteName,
  snapBeat,
  snapPitchToScale,
  stepPitchInScale,
} from '../utils/music';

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
  onSeekBeat: (beat: number) => void;
  onUpdateNotesBatch?: (
    trackId: string,
    clipId: string,
    updates: Array<{ id: string; patch: Partial<MidiNote> }>
  ) => void;
  onDeleteNotesBatch?: (trackId: string, clipId: string, noteIds: string[]) => void;
  onAddNotesBatch?: (trackId: string, clipId: string, notes: Array<Omit<MidiNote, 'id'>>) => string[];
  onEnterMidiEdit?: () => void;
  tutorialScaleCommand?: {
    enabled: boolean;
    root: number;
    scaleId: ScaleId;
    seq: number;
  } | null;
}

const MIN_PITCH = 12; // C0
const MAX_PITCH = 108; // C8
const ROW_HEIGHT = 18;
const SAMPLER_ROW_HEIGHT = 24;
const KEY_STRIP_WIDTH = 54;
const SAMPLER_STRIP_WIDTH = 148;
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
  groupItems?: Array<{
    id: string;
    origStartBeat: number;
    origPitch: number;
    origDuration: number;
  }>;
};

type MarqueeRect = {
  startX: number;
  startY: number;
  currentX: number;
  currentY: number;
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
  onSeekBeat,
  onUpdateNotesBatch,
  onDeleteNotesBatch,
  onAddNotesBatch,
  onEnterMidiEdit,
  tutorialScaleCommand,
}) => {
  const [selectedNoteIds, setSelectedNoteIds] = useState<Set<string>>(new Set());
  const [dragState, setDragState] = useState<NoteDragState | null>(null);
  const [marquee, setMarquee] = useState<MarqueeRect | null>(null);
  const [isScrubbingRuler, setIsScrubbingRuler] = useState(false);
  const [lastDurationBeats, setLastDurationBeats] = useState(0.5);
  const [slideMode, setSlideMode] = useState(false);
  const [scaleSnapEnabled, setScaleSnapEnabled] = useState(false);
  const [scaleRoot, setScaleRoot] = useState<number | null>(null);
  const [scaleId, setScaleId] = useState<ScaleId | null>(null);
  const [scaleMenuAnchor, setScaleMenuAnchor] = useState<{
    left: number;
    top: number;
    bottom: number;
  } | null>(null);
  const [activeStampId, setActiveStampId] = useState<string | null>(null);
  const [stampMenuOpen, setStampMenuOpen] = useState(false);
  const [stampHoveredCategory, setStampHoveredCategory] = useState<MidiStampCategoryId>('chords');
  const [stampPopupPos, setStampPopupPos] = useState<{
    left: number;
    top: number;
    bottom: number;
  } | null>(null);
  const justDraggedRef = useRef(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const rulerRef = useRef<HTMLDivElement>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const scaleBtnRef = useRef<HTMLButtonElement>(null);
  const scaleMenuRef = useRef<HTMLDivElement>(null);
  const stampBtnRef = useRef<HTMLButtonElement>(null);
  const stampMenuRef = useRef<HTMLDivElement>(null);
  const hasCenteredRef = useRef(false);
  const activeKeyPitchRef = useRef<number | null>(null);
  const clipboardNotesRef = useRef<Array<Omit<MidiNote, 'id'>>>([]);

  const isSampler = track?.kind === 'sampler';
  const isDompicDrums = track?.kind === 'dompicdrums';
  const isPadGrid = isSampler || isDompicDrums;
  const activeDrumKit = useMemo(
    () => (isDompicDrums && track ? getDompicDrumKit(getTrackDompicDrumsParams(track).kitId) : null),
    [isDompicDrums, track]
  );

  const rowHeight = isPadGrid ? SAMPLER_ROW_HEIGHT : ROW_HEIGHT;
  const keyStripWidth = isPadGrid ? SAMPLER_STRIP_WIDTH : KEY_STRIP_WIDTH;
  const minPitchBound = isPadGrid ? SAMPLER_BASE_PITCH : MIN_PITCH;
  const maxPitchBound = isPadGrid ? SAMPLER_BASE_PITCH + SAMPLER_PAD_COUNT - 1 : MAX_PITCH;

  const pitchToRowIdx = (pitch: number) =>
    isDompicDrums
      ? SAMPLER_PAD_COUNT - 1 - (pitch - SAMPLER_BASE_PITCH)
      : isSampler
      ? pitch - SAMPLER_BASE_PITCH
      : MAX_PITCH - pitch;

  const getNoteDisplayLabel = (pitch: number) => {
    if (isDompicDrums && activeDrumKit) {
      const padIdx = pitch - SAMPLER_BASE_PITCH;
      const padDef = activeDrumKit.pads[padIdx];
      return padDef ? `${padIdx + 1} · ${padDef.shortName}` : `Pad ${padIdx + 1}`;
    }
    if (!isSampler) return midiToNoteName(pitch);
    const padIdx = pitch - SAMPLER_BASE_PITCH;
    const letter = SAMPLER_PAD_LABELS[padIdx] ?? '?';
    const pad = track?.samplerPads?.[padIdx];
    if (pad?.audioAssetId && pad.name) {
      const clean = pad.name.replace(/\.(mp3|wav|ogg|webm|flac|m4a)$/i, '');
      return `${letter} · ${clean}`;
    }
    return letter;
  };

  // Clear selection when switching clips
  useEffect(() => {
    setSelectedNoteIds(new Set());
  }, [clip?.id]);

  // Apply scale command triggered from Tutorial steps
  useEffect(() => {
    if (!tutorialScaleCommand) return;
    setScaleSnapEnabled(tutorialScaleCommand.enabled);
    setScaleRoot(tutorialScaleCommand.root);
    setScaleId(tutorialScaleCommand.scaleId);
  }, [tutorialScaleCommand?.seq]);

  // Dismiss Key & Scale selector popover on outside click or Escape
  useEffect(() => {
    if (!scaleMenuAnchor) return;
    const handlePointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (
        (scaleMenuRef.current && target && scaleMenuRef.current.contains(target)) ||
        (scaleBtnRef.current && target && scaleBtnRef.current.contains(target))
      ) {
        return;
      }
      setScaleMenuAnchor(null);
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setScaleMenuAnchor(null);
    };
    window.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('keydown', handleEsc);
    return () => {
      window.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('keydown', handleEsc);
    };
  }, [scaleMenuAnchor]);

  // Close Stamp 2-column browser on outside click or Escape
  useEffect(() => {
    if (!stampMenuOpen) return;
    const handlePointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (
        (stampMenuRef.current && target && stampMenuRef.current.contains(target)) ||
        (stampBtnRef.current && target && stampBtnRef.current.contains(target))
      ) {
        return;
      }
      setStampMenuOpen(false);
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setStampMenuOpen(false);
    };
    window.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('keydown', handleEsc);
    return () => {
      window.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('keydown', handleEsc);
    };
  }, [stampMenuOpen]);

  const pitches = useMemo(() => {
    const arr: number[] = [];
    if (isDompicDrums) {
      // Kick (index 0, pitch 36) at the bottom, going UP to Crash/Perc (index 15, pitch 51)
      for (let i = SAMPLER_PAD_COUNT - 1; i >= 0; i--) arr.push(SAMPLER_BASE_PITCH + i);
    } else if (isSampler) {
      for (let i = 0; i < SAMPLER_PAD_COUNT; i++) arr.push(SAMPLER_BASE_PITCH + i);
    } else {
      for (let p = MAX_PITCH; p >= MIN_PITCH; p--) arr.push(p);
    }
    return arr;
  }, [isSampler, isDompicDrums]);

  // Reset initial scroll position when switching between sampler, drums, and pitched tracks
  useEffect(() => {
    hasCenteredRef.current = false;
  }, [isSampler, isDompicDrums]);

  // Scroll to clip's note center (or middle C/E4 when empty) for pitched tracks, top (Pad A) for samplers, or bottom (Kick) for DompicDrums
  useEffect(() => {
    if (!scrollRef.current || !clip || hasCenteredRef.current) return;
    if (isDompicDrums) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    } else if (isSampler) {
      scrollRef.current.scrollTop = 0;
    } else {
      const targetMidi =
        clip.notes.length > 0
          ? Math.round(
              (Math.min(...clip.notes.map((n) => n.pitch)) +
                Math.max(...clip.notes.map((n) => n.pitch))) /
                2
            )
          : 64;
      const targetIdx = MAX_PITCH - Math.max(MIN_PITCH, Math.min(MAX_PITCH, targetMidi));
      const viewHalf = scrollRef.current.clientHeight > 0 ? scrollRef.current.clientHeight / 2 : 120;
      scrollRef.current.scrollTop = Math.max(0, targetIdx * ROW_HEIGHT - viewHalf + ROW_HEIGHT);
    }
    hasCenteredRef.current = true;
  }, [clip, isSampler, isDompicDrums]);

  // Note move & resize dragging (supports moving multiple selected notes together)
  useEffect(() => {
    if (!dragState || !track || !clip) return;

    const handleMove = (e: PointerEvent) => {
      const dx = e.clientX - dragState.startX;
      const dy = e.clientY - dragState.startY;
      if (Math.abs(dx) > 2 || Math.abs(dy) > 2) {
        dragState.moved = true;
      }

      const deltaBeats = dx / BEAT_WIDTH_PX;
      const deltaSemis = isSampler ? Math.round(dy / rowHeight) : -Math.round(dy / rowHeight);
      const minStep = Math.min(0.125, snapBeats);

      if (dragState.type === 'move') {
        const items = dragState.groupItems;
        if (items && items.length > 1 && onUpdateNotesBatch) {
          const snappedDeltaBeats = snapBeat(deltaBeats, snapBeats);
          // Clamp shared delta so no note leaves the clip or pitch range
          let minAllowedBeatDelta = -Infinity;
          let maxAllowedBeatDelta = Infinity;
          let minAllowedPitchDelta = -Infinity;
          let maxAllowedPitchDelta = Infinity;
          for (const it of items) {
            minAllowedBeatDelta = Math.max(minAllowedBeatDelta, -it.origStartBeat);
            maxAllowedBeatDelta = Math.min(maxAllowedBeatDelta, clip.lengthBeats - minStep - it.origStartBeat);
            minAllowedPitchDelta = Math.max(minAllowedPitchDelta, minPitchBound - it.origPitch);
            maxAllowedPitchDelta = Math.min(maxAllowedPitchDelta, maxPitchBound - it.origPitch);
          }
          const appliedBeatDelta = Math.max(minAllowedBeatDelta, Math.min(maxAllowedBeatDelta, snappedDeltaBeats));
          const appliedPitchDelta = Math.max(minAllowedPitchDelta, Math.min(maxAllowedPitchDelta, deltaSemis));
          const preferDir: -1 | 1 = appliedPitchDelta < 0 ? -1 : 1;

          onUpdateNotesBatch(
            track.id,
            clip.id,
            items.map((it) => {
              const rawTargetPitch = Math.max(
                minPitchBound,
                Math.min(maxPitchBound, it.origPitch + appliedPitchDelta)
              );
              const nextPitch =
                !isPadGrid && scaleSnapEnabled && scaleRoot !== null && scaleId !== null
                  ? snapPitchToScale(rawTargetPitch, scaleRoot, scaleId, minPitchBound, maxPitchBound, preferDir)
                  : rawTargetPitch;
              return {
                id: it.id,
                patch: {
                  startBeat: Math.max(0, it.origStartBeat + appliedBeatDelta),
                  pitch: nextPitch,
                },
              };
            })
          );
        } else {
          const rawPitch = Math.max(minPitchBound, Math.min(maxPitchBound, dragState.origPitch + deltaSemis));
          const preferDir: -1 | 1 = deltaSemis < 0 ? -1 : 1;
          const nextPitch =
            !isPadGrid && scaleSnapEnabled && scaleRoot !== null && scaleId !== null
              ? snapPitchToScale(rawPitch, scaleRoot, scaleId, minPitchBound, maxPitchBound, preferDir)
              : rawPitch;
          const nextStart = Math.max(
            0,
            Math.min(clip.lengthBeats - minStep, snapBeat(dragState.origStartBeat + deltaBeats, snapBeats))
          );
          onUpdateNote(track.id, clip.id, dragState.noteId, {
            pitch: nextPitch,
            startBeat: nextStart,
          });
        }
      } else if (dragState.type === 'resize-right') {
        if (dragState.groupItems && dragState.groupItems.length > 1 && onUpdateNotesBatch) {
          const rawAnchorDur = dragState.origDuration + deltaBeats;
          const snappedAnchorDur = Math.max(snapBeats, snapBeat(rawAnchorDur, snapBeats));
          let dDur = snappedAnchorDur - dragState.origDuration;
          let minDelta = -Infinity;
          let maxDelta = Infinity;
          for (const it of dragState.groupItems) {
            minDelta = Math.max(minDelta, snapBeats - it.origDuration);
            maxDelta = Math.min(maxDelta, clip.lengthBeats - (it.origStartBeat + it.origDuration));
          }
          dDur = Math.max(minDelta, Math.min(maxDelta, dDur));
          setLastDurationBeats(Math.max(snapBeats, dragState.origDuration + dDur));
          onUpdateNotesBatch(
            track.id,
            clip.id,
            dragState.groupItems.map((it) => ({
              id: it.id,
              patch: { durationBeats: Math.max(snapBeats, it.origDuration + dDur) },
            }))
          );
        } else {
          const rawDur = dragState.origDuration + deltaBeats;
          const maxDur = Math.max(minStep, clip.lengthBeats - dragState.origStartBeat);
          const nextDur = Math.max(snapBeats, Math.min(maxDur, snapBeat(rawDur, snapBeats)));
          setLastDurationBeats(nextDur);
          onUpdateNote(track.id, clip.id, dragState.noteId, { durationBeats: nextDur });
        }
      } else if (dragState.type === 'resize-left') {
        if (dragState.groupItems && dragState.groupItems.length > 1 && onUpdateNotesBatch) {
          const snappedAnchorStart = snapBeat(dragState.origStartBeat + deltaBeats, snapBeats);
          let dStart = snappedAnchorStart - dragState.origStartBeat;
          let minDelta = -Infinity;
          let maxDelta = Infinity;
          for (const it of dragState.groupItems) {
            minDelta = Math.max(minDelta, -it.origStartBeat);
            maxDelta = Math.min(maxDelta, it.origDuration - snapBeats);
          }
          dStart = Math.max(minDelta, Math.min(maxDelta, dStart));
          setLastDurationBeats(Math.max(snapBeats, dragState.origDuration - dStart));
          onUpdateNotesBatch(
            track.id,
            clip.id,
            dragState.groupItems.map((it) => ({
              id: it.id,
              patch: {
                startBeat: Math.max(0, it.origStartBeat + dStart),
                durationBeats: Math.max(snapBeats, it.origDuration - dStart),
              },
            }))
          );
        } else {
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
  }, [
    dragState,
    track,
    clip,
    snapBeats,
    isSampler,
    isPadGrid,
    scaleSnapEnabled,
    scaleRoot,
    scaleId,
    rowHeight,
    minPitchBound,
    maxPitchBound,
    onUpdateNote,
    onUpdateNotesBatch,
  ]);

  // Scrubbable timeline beat ruler inside the MIDI editor
  useEffect(() => {
    if (!isScrubbingRuler || !clip) return;

    const scrubToClientX = (clientX: number, freehand: boolean) => {
      const ruler = rulerRef.current;
      if (!ruler) return;
      const rect = ruler.getBoundingClientRect();
      const x = Math.max(0, Math.min(rect.width, clientX - rect.left));
      const rawLocal = Math.max(0, Math.min(clip.lengthBeats, x / BEAT_WIDTH_PX));
      const localBeat = freehand ? rawLocal : Math.min(clip.lengthBeats, snapBeat(rawLocal, Math.min(0.25, snapBeats)));
      onSeekBeat(clip.startBeat + localBeat);
    };

    const handleMove = (e: PointerEvent) => scrubToClientX(e.clientX, e.shiftKey);
    const handleUp = () => setIsScrubbingRuler(false);

    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    window.addEventListener('pointercancel', handleUp);
    return () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
      window.removeEventListener('pointercancel', handleUp);
    };
  }, [isScrubbingRuler, clip, snapBeats, onSeekBeat]);

  // Shift + mouse drag marquee box selection inside the Piano Roll
  useEffect(() => {
    if (!marquee || !clip) return;

    const computeSelection = (rect: MarqueeRect) => {
      const minX = Math.min(rect.startX, rect.currentX);
      const maxX = Math.max(rect.startX, rect.currentX);
      const minY = Math.min(rect.startY, rect.currentY);
      const maxY = Math.max(rect.startY, rect.currentY);
      const matched = new Set<string>();
      for (const note of clip.notes) {
        const rowIdx = isDompicDrums
          ? SAMPLER_PAD_COUNT - 1 - (note.pitch - SAMPLER_BASE_PITCH)
          : isSampler
          ? note.pitch - SAMPLER_BASE_PITCH
          : MAX_PITCH - note.pitch;
        const left = note.startBeat * BEAT_WIDTH_PX;
        const right = left + Math.max(20, note.durationBeats * BEAT_WIDTH_PX);
        const top = rowIdx * rowHeight;
        const bottom = top + rowHeight;
        if (right >= minX && left <= maxX && bottom >= minY && top <= maxY) {
          matched.add(note.id);
        }
      }
      setSelectedNoteIds(matched);
    };

    const handleMove = (e: PointerEvent) => {
      const grid = gridRef.current;
      if (!grid) return;
      const rect = grid.getBoundingClientRect();
      const next: MarqueeRect = {
        ...marquee,
        currentX: Math.max(0, Math.min(rect.width, e.clientX - rect.left)),
        currentY: Math.max(0, Math.min(rect.height, e.clientY - rect.top)),
      };
      setMarquee(next);
      computeSelection(next);
    };

    const handleUp = () => {
      justDraggedRef.current = true;
      window.setTimeout(() => {
        justDraggedRef.current = false;
      }, 80);
      setMarquee(null);
    };

    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    window.addEventListener('pointercancel', handleUp);
    return () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
      window.removeEventListener('pointercancel', handleUp);
    };
  }, [marquee, clip, isSampler, isDompicDrums, rowHeight]);

  // Keyboard shortcuts for MIDI notes (Delete/Backspace, Ctrl+C/V/D/A, Shift+Arrow, Ctrl+Arrow) when Piano Roll is focused
  useEffect(() => {
    if (!track || !clip) return;

    const handleKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) return;
      const root = rootRef.current;
      const isFocusedInRoll = Boolean(root && root.contains(document.activeElement));
      if (!isFocusedInRoll) return;

      const isMod = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();

      // Ctrl/Cmd + A: Select all notes in current MIDI clip
      if (isMod && key === 'a') {
        e.preventDefault();
        e.stopPropagation();
        setSelectedNoteIds(new Set(clip.notes.map((n) => n.id)));
        return;
      }

      // Shift + Arrow keys: move selected notes 1 semitone up/down or 1 grid step left/right
      // Ctrl/Cmd + Arrow keys: move selected notes 1 octave up/down (or 1 beat left/right)
      if (
        (e.key === 'ArrowUp' || e.key === 'ArrowDown' || e.key === 'ArrowLeft' || e.key === 'ArrowRight') &&
        (e.shiftKey || isMod) &&
        selectedNoteIds.size > 0
      ) {
        const chosen = clip.notes.filter((n) => selectedNoteIds.has(n.id));
        if (chosen.length === 0) return;

        e.preventDefault();
        e.stopPropagation();

        let deltaPitch = 0;
        let deltaBeat = 0;

        if (e.key === 'ArrowUp') {
          deltaPitch = isMod ? (isPadGrid ? 1 : 12) : 1;
        } else if (e.key === 'ArrowDown') {
          deltaPitch = isMod ? (isPadGrid ? -1 : -12) : -1;
        } else if (e.key === 'ArrowLeft') {
          deltaBeat = isMod ? -1 : -Math.max(0.125, snapBeats);
        } else if (e.key === 'ArrowRight') {
          deltaBeat = isMod ? 1 : Math.max(0.125, snapBeats);
        }

        // Step through key notes cleanly when Key Snap is active on Shift+ArrowUp/Down
        if (
          !isPadGrid &&
          scaleSnapEnabled &&
          scaleRoot !== null &&
          scaleId !== null &&
          !isMod &&
          (e.key === 'ArrowUp' || e.key === 'ArrowDown')
        ) {
          const dir: -1 | 1 = e.key === 'ArrowUp' ? 1 : -1;
          const updates = chosen.map((n) => ({
            id: n.id,
            patch: {
              pitch: stepPitchInScale(n.pitch, dir, scaleRoot, scaleId, minPitchBound, maxPitchBound),
            },
          }));
          if (onUpdateNotesBatch) {
            onUpdateNotesBatch(track.id, clip.id, updates);
          } else {
            updates.forEach((u) => onUpdateNote(track.id, clip.id, u.id, u.patch));
          }
          const previewPitch = updates[0].patch.pitch;
          onAuditionNoteOn(track, previewPitch);
          window.setTimeout(() => onAuditionNoteOff(track, previewPitch), 140);
          return;
        }

        // Preserve relative chord / phrase shape when hitting pitch or timeline boundaries
        if (deltaPitch !== 0) {
          const minP = Math.min(...chosen.map((n) => n.pitch));
          const maxP = Math.max(...chosen.map((n) => n.pitch));
          if (deltaPitch > 0 && maxP + deltaPitch > maxPitchBound) {
            deltaPitch = Math.max(0, maxPitchBound - maxP);
          } else if (deltaPitch < 0 && minP + deltaPitch < minPitchBound) {
            deltaPitch = Math.min(0, minPitchBound - minP);
          }
          if (deltaPitch === 0) return;
        }

        if (deltaBeat !== 0) {
          const minB = Math.min(...chosen.map((n) => n.startBeat));
          const maxB = Math.max(...chosen.map((n) => n.startBeat + Math.min(n.durationBeats, 0.25)));
          if (deltaBeat < 0 && minB + deltaBeat < 0) {
            deltaBeat = Math.min(0, -minB);
          } else if (deltaBeat > 0 && maxB + deltaBeat > clip.lengthBeats) {
            deltaBeat = Math.max(0, clip.lengthBeats - maxB);
          }
          if (Math.abs(deltaBeat) < 0.0001) return;
        }

        const updates = chosen.map((n) => ({
          id: n.id,
          patch: {
            ...(deltaPitch !== 0 ? { pitch: Math.max(minPitchBound, Math.min(maxPitchBound, n.pitch + deltaPitch)) } : {}),
            ...(deltaBeat !== 0 ? { startBeat: Math.max(0, Math.min(clip.lengthBeats - 0.05, Number((n.startBeat + deltaBeat).toFixed(4)))) } : {}),
          },
        }));

        if (onUpdateNotesBatch) {
          onUpdateNotesBatch(track.id, clip.id, updates);
        } else {
          updates.forEach((u) => onUpdateNote(track.id, clip.id, u.id, u.patch));
        }

        if (deltaPitch !== 0) {
          const previewPitch = Math.max(minPitchBound, Math.min(maxPitchBound, chosen[0].pitch + deltaPitch));
          onAuditionNoteOn(track, previewPitch);
          window.setTimeout(() => onAuditionNoteOff(track, previewPitch), 140);
        }
        return;
      }

      if (isMod && key === 'c' && selectedNoteIds.size > 0) {
        const chosen = clip.notes.filter((n) => selectedNoteIds.has(n.id));
        if (chosen.length === 0) return;
        e.preventDefault();
        e.stopPropagation();
        const minBeat = Math.min(...chosen.map((n) => n.startBeat));
        clipboardNotesRef.current = chosen.map((n) => ({
          pitch: n.pitch,
          startBeat: n.startBeat - minBeat,
          durationBeats: n.durationBeats,
          velocity: n.velocity,
          ...(n.slide ? { slide: true } : {}),
        }));
        return;
      }

      if (isMod && key === 'v' && clipboardNotesRef.current.length > 0) {
        e.preventDefault();
        e.stopPropagation();
        const rawLocal = playheadBeat - clip.startBeat;
        const pasteBase =
          rawLocal >= 0 && rawLocal < clip.lengthBeats
            ? snapBeat(rawLocal, snapBeats)
            : 0;
        const payload = clipboardNotesRef.current
          .map((n) => ({
            ...n,
            startBeat: Math.max(0, pasteBase + n.startBeat),
          }))
          .filter((n) => n.startBeat < clip.lengthBeats);
        if (payload.length === 0) return;
        if (onAddNotesBatch) {
          const newIds = onAddNotesBatch(track.id, clip.id, payload);
          setSelectedNoteIds(new Set(newIds));
        } else {
          payload.forEach((n) => onAddNote(track.id, clip.id, n));
        }
        return;
      }

      if (isMod && key === 'd' && selectedNoteIds.size > 0) {
        const chosen = clip.notes.filter((n) => selectedNoteIds.has(n.id));
        if (chosen.length === 0) return;
        e.preventDefault();
        e.stopPropagation();
        const minBeat = Math.min(...chosen.map((n) => n.startBeat));
        const maxEnd = Math.max(...chosen.map((n) => n.startBeat + n.durationBeats));
        const shift = Math.max(snapBeats, maxEnd - minBeat);
        const payload = chosen
          .map((n) => ({
            pitch: n.pitch,
            startBeat: n.startBeat + shift,
            durationBeats: n.durationBeats,
            velocity: n.velocity,
            ...(n.slide ? { slide: true } : {}),
          }))
          .filter((n) => n.startBeat < clip.lengthBeats);
        if (payload.length === 0) return;
        if (onAddNotesBatch) {
          const newIds = onAddNotesBatch(track.id, clip.id, payload);
          setSelectedNoteIds(new Set(newIds));
        } else {
          payload.forEach((n) => onAddNote(track.id, clip.id, n));
        }
        return;
      }

      if (e.key === 'Delete' || e.key === 'Backspace') {
        // Always trap Delete/Backspace inside the Piano Roll so it never deletes the clip or track
        e.preventDefault();
        e.stopPropagation();
        if (selectedNoteIds.size > 0) {
          const ids = Array.from(selectedNoteIds);
          if (onDeleteNotesBatch) {
            onDeleteNotesBatch(track.id, clip.id, ids);
          } else {
            ids.forEach((id) => onDeleteNote(track.id, clip.id, id));
          }
          setSelectedNoteIds(new Set());
        }
      }
    };

    window.addEventListener('keydown', handleKey, true);
    return () => window.removeEventListener('keydown', handleKey, true);
  }, [
    track,
    clip,
    selectedNoteIds,
    playheadBeat,
    snapBeats,
    isPadGrid,
    scaleSnapEnabled,
    scaleRoot,
    scaleId,
    minPitchBound,
    maxPitchBound,
    onDeleteNote,
    onDeleteNotesBatch,
    onAddNote,
    onAddNotesBatch,
    onUpdateNote,
    onUpdateNotesBatch,
    onAuditionNoteOn,
    onAuditionNoteOff,
  ]);

  const activeStamp = useMemo(() => getMidiStampById(activeStampId), [activeStampId]);
  const activeStampCategoryObj = useMemo(
    () =>
      MIDI_STAMP_CATEGORIES.find((c) => c.id === stampHoveredCategory) ??
      MIDI_STAMP_CATEGORIES[0],
    [stampHoveredCategory]
  );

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
  const totalHeight = pitches.length * rowHeight;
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

  const hasSelectedKey = scaleRoot !== null && scaleId !== null;
  const isScaleActive = scaleSnapEnabled && hasSelectedKey;
  const activeScaleDef = scaleId !== null ? getScaleDef(scaleId) : null;
  const activeKeyLabel =
    hasSelectedKey && activeScaleDef ? `${NOTE_NAMES[scaleRoot]} ${activeScaleDef.shortName}` : 'Key';

  const handleToggleStampBrowser = () => {
    if (stampMenuOpen) {
      setStampMenuOpen(false);
      return;
    }
    if (stampBtnRef.current) {
      const rect = stampBtnRef.current.getBoundingClientRect();
      setStampPopupPos({
        left: Math.min(window.innerWidth - 416, Math.max(8, rect.left)),
        top: rect.top,
        bottom: rect.bottom,
      });
    }
    if (activeStamp) {
      setStampHoveredCategory(activeStamp.category);
    }
    setScaleMenuAnchor(null);
    setStampMenuOpen(true);
  };

  const handleGridClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (justDraggedRef.current) return;
    if ((e.target as HTMLElement).closest('[data-note="true"]')) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;

    const rawBeat = Math.max(0, x / BEAT_WIDTH_PX);
    const startBeat = Math.max(0, Math.min(clip.lengthBeats - snapBeats, Math.floor(rawBeat / snapBeats) * snapBeats));
    const rowIdx = Math.max(0, Math.min(pitches.length - 1, Math.floor(y / rowHeight)));
    const rawPitch = pitches[rowIdx];
    const pitch =
      !isPadGrid && isScaleActive && scaleRoot !== null && scaleId !== null
        ? snapPitchToScale(rawPitch, scaleRoot, scaleId, minPitchBound, maxPitchBound)
        : rawPitch;

    const noteDuration = isDompicDrums
      ? Math.min(snapBeats, clip.lengthBeats - startBeat)
      : Math.max(snapBeats, Math.min(lastDurationBeats, clip.lengthBeats - startBeat));

    if (!isPadGrid && activeStamp) {
      const batch: Array<Omit<MidiNote, 'id'>> = [];
      for (const spec of activeStamp.notes) {
        const notePitch = pitch + spec.semiOffset;
        if (notePitch < MIN_PITCH || notePitch > MAX_PITCH) continue;
        const noteStart = Number((startBeat + spec.beatOffset).toFixed(4));
        if (noteStart < 0 || noteStart >= clip.lengthBeats - 0.01) continue;
        const targetDur = spec.durBeats ?? noteDuration;
        const clampedDur = Math.max(
          0.06,
          Math.min(targetDur, clip.lengthBeats - noteStart)
        );
        batch.push({
          pitch: notePitch,
          startBeat: noteStart,
          durationBeats: clampedDur,
          velocity: spec.velocity ?? 100,
        });
      }
      if (batch.length > 0) {
        if (onAddNotesBatch) {
          const addedIds = onAddNotesBatch(track.id, clip.id, batch);
          if (addedIds.length > 0) {
            setSelectedNoteIds(new Set(addedIds));
          }
        } else {
          batch.forEach((n) => onAddNote(track.id, clip.id, n));
        }
        const auditionPitches = Array.from(
          new Set(
            batch
              .filter((n) => n.startBeat <= startBeat + 0.16)
              .map((n) => n.pitch)
          )
        );
        const toAudition = auditionPitches.length > 0 ? auditionPitches : [batch[0].pitch];
        toAudition.forEach((p) => onAuditionNoteOn(track, p));
        window.setTimeout(() => {
          toAudition.forEach((p) => onAuditionNoteOff(track, p));
        }, 220);
      }
      return;
    }

    onAddNote(track.id, clip.id, {
      pitch,
      startBeat,
      durationBeats: noteDuration,
      velocity: 100,
      ...(slideMode && !isPadGrid ? { slide: true } : {}),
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
    <div
      ref={rootRef}
      data-piano-roll="true"
      tabIndex={-1}
      onPointerDown={() => {
        onEnterMidiEdit?.();
        if (rootRef.current && !rootRef.current.contains(document.activeElement)) {
          rootRef.current.focus({ preventScroll: true });
        }
      }}
      className="h-full flex flex-col min-h-0 select-none outline-none"
    >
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

            {!isPadGrid && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    if (selectedNoteIds.size > 0 && onUpdateNotesBatch) {
                      const selNotes = clip.notes.filter((n) => selectedNoteIds.has(n.id));
                      if (selNotes.length > 0) {
                        const allSlide = selNotes.every((n) => Boolean(n.slide));
                        const nextSlide = !allSlide;
                        setSlideMode(nextSlide);
                        onUpdateNotesBatch(
                          track.id,
                          clip.id,
                          selNotes.map((n) => ({ id: n.id, patch: { slide: nextSlide } }))
                        );
                        return;
                      }
                    }
                    setSlideMode((prev) => !prev);
                  }}
                  className={`h-6 w-7 ml-1 rounded border flex items-center justify-center transition-colors shrink-0 ${
                    slideMode
                      ? 'bg-[#E88D3F] border-[#E88D3F] text-[#111317] shadow-[0_0_8px_rgba(232,141,63,0.4)]'
                      : 'bg-[#1E222A] border-[#2B303A] text-[#C5CBD6] hover:text-[#ECEEF2]'
                  }`}
                  title={
                    slideMode
                      ? 'Slide Note ON — new notes smoothly glide overlapping notes to their pitch'
                      : 'Slide Note — click to place FL-style glide notes'
                  }
                  aria-label="Toggle Slide Note mode"
                  aria-pressed={slideMode}
                >
                  <svg viewBox="0 0 12 12" className="w-3.5 h-3.5" aria-hidden="true">
                    <polygon points="1,11 11,11 11,1" fill="currentColor" />
                  </svg>
                </button>

                <button
                  ref={scaleBtnRef}
                  data-tutorial="midi-key-btn"
                  type="button"
                  onClick={(e) => {
                    if (!hasSelectedKey) {
                      const rect = e.currentTarget.getBoundingClientRect();
                      setScaleMenuAnchor({
                        left: Math.min(window.innerWidth - 324, Math.max(8, rect.left)),
                        top: rect.top,
                        bottom: rect.bottom,
                      });
                      return;
                    }
                    setScaleSnapEnabled((prev) => !prev);
                  }}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    if (scaleMenuAnchor) {
                      setScaleMenuAnchor(null);
                      return;
                    }
                    const rect = e.currentTarget.getBoundingClientRect();
                    setScaleMenuAnchor({
                      left: Math.min(window.innerWidth - 324, Math.max(8, rect.left)),
                      top: rect.top,
                      bottom: rect.bottom,
                    });
                  }}
                  className={`h-6 px-2 rounded border flex items-center gap-1.5 text-[11px] transition-colors shrink-0 whitespace-nowrap ${
                    isScaleActive
                      ? 'bg-[#4E8CC7] border-[#6BA6DF] text-[#0D1117] font-semibold shadow-[0_0_8px_rgba(78,140,199,0.4)]'
                      : 'bg-[#1E222A] border-[#2B303A] text-[#C5CBD6] hover:text-[#ECEEF2]'
                  }`}
                  title={
                    isScaleActive && activeScaleDef
                      ? `Key Snap ON (${NOTE_NAMES[scaleRoot!]} ${activeScaleDef.name}) — Left-click to turn off · Right-click to choose Key & Scale`
                      : hasSelectedKey && activeScaleDef
                      ? `Key Snap OFF (${NOTE_NAMES[scaleRoot!]} ${activeScaleDef.name}) — Left-click to activate · Right-click to choose Key & Scale`
                      : 'No key selected — Click or right-click to choose a Key & Scale'
                  }
                  aria-label="Toggle Scale Key Snap"
                  aria-pressed={isScaleActive}
                >
                  <Music className="w-3.5 h-3.5 shrink-0" />
                  <span className="font-mono">{activeKeyLabel}</span>
                </button>
              </>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2 text-xs shrink-0">
          {!isPadGrid && (
            <div className="flex items-center gap-1 shrink-0">
              <button
                ref={stampBtnRef}
                type="button"
                onClick={handleToggleStampBrowser}
                className={`h-6 px-2 rounded border flex items-center gap-1.5 text-[11px] transition-colors shrink-0 whitespace-nowrap ${
                  activeStamp
                    ? 'bg-[#A76FF0]/20 border-[#A76FF0] text-[#ECEEF2] font-medium'
                    : stampMenuOpen
                    ? 'bg-[#252A35] border-[#4E8CC7] text-[#ECEEF2]'
                    : 'bg-[#1E222A] border-[#2B303A] text-[#C5CBD6] hover:text-[#ECEEF2]'
                }`}
                title="Stamp chords, arpeggios, scales, rhythms, and basslines onto the grid"
              >
                <Stamp className={`w-3.5 h-3.5 shrink-0 ${activeStamp ? 'text-[#C084FC]' : 'text-[#8E96A4]'}`} />
                <span className="max-w-[110px] truncate">
                  {activeStamp ? activeStamp.label : 'Stamp'}
                </span>
                <ChevronDown className="w-3 h-3 text-[#8E96A4] shrink-0" />
              </button>
              {activeStamp && (
                <button
                  type="button"
                  onClick={() => setActiveStampId(null)}
                  className="h-6 w-5 rounded bg-[#1E222A] hover:bg-[#2E2025] border border-[#2B303A] text-[#8E96A4] hover:text-[#FCA5A5] flex items-center justify-center transition-colors"
                  title="Disable Stamp (back to Single Note)"
                  aria-label="Disable Stamp"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>
          )}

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

          {!isPadGrid && (
            <>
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
            </>
          )}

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
      <div
        ref={scrollRef}
        data-tutorial="midi-scroll"
        className="flex-1 min-h-0 overflow-auto daw-scroll bg-[#111317] relative"
      >
        <div className="flex relative" style={{ width: keyStripWidth + totalWidth, height: totalHeight + 24 }}>
          {/* Left Sticky Pitch / Sampler Pad Strip */}
          <div className="sticky left-0 z-20 shrink-0 bg-[#181B21] border-r border-[#2B303A]" style={{ width: keyStripWidth }}>
            {/* Top spacer matching beat ruler */}
            <div className="h-6 sticky top-0 z-30 bg-[#15181E] border-b border-[#2B303A] px-2 flex items-center justify-between">
              {isDompicDrums && activeDrumKit ? (
                <span className="text-[10px] font-medium uppercase tracking-wider text-[#F97316] truncate">
                  {activeDrumKit.name} · Kick↓
                </span>
              ) : isSampler ? (
                <span className="text-[10px] font-medium uppercase tracking-wider text-[#6B7382]">
                  Pads A–P
                </span>
              ) : null}
            </div>
            {pitches.map((pitch) => {
              if (isDompicDrums && activeDrumKit) {
                const padIdx = pitch - SAMPLER_BASE_PITCH;
                const padDef = activeDrumKit.pads[padIdx];
                if (!padDef) return null;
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
                    className={`w-full px-2 flex items-center gap-2 border-b border-[#232730] text-left transition-colors ${
                      padIdx % 2 === 0 ? 'bg-[#191C23]' : 'bg-[#15181F]'
                    } hover:bg-[#232834]`}
                    style={{ height: rowHeight }}
                    title={`${padDef.name} (${midiToNoteName(pitch)}) — click to preview`}
                  >
                    <span
                      className="inline-flex items-center justify-center min-w-[20px] h-4 px-1 rounded-[3px] text-[10px] font-bold font-mono text-[#111317] shrink-0"
                      style={{ backgroundColor: padDef.color }}
                    >
                      {padIdx + 1}
                    </span>
                    <span className="text-[11px] truncate flex-1 min-w-0 text-[#ECEEF2] font-medium">
                      {padDef.name}
                    </span>
                  </button>
                );
              }

              if (isSampler) {
                const padIdx = pitch - SAMPLER_BASE_PITCH;
                const letter = SAMPLER_PAD_LABELS[padIdx] ?? '?';
                const pad = track.samplerPads?.[padIdx];
                const hasSound = Boolean(pad?.audioAssetId);
                const cleanName = pad?.name
                  ? pad.name.replace(/\.(mp3|wav|ogg|webm|flac|m4a)$/i, '')
                  : '';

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
                    className={`w-full px-2 flex items-center gap-2 border-b border-[#232730] text-left transition-colors ${
                      padIdx % 2 === 0 ? 'bg-[#191C23]' : 'bg-[#15181F]'
                    } hover:bg-[#232834]`}
                    style={{ height: rowHeight }}
                    title={hasSound ? `Pad ${letter}: ${pad?.name} (click to preview)` : `Pad ${letter} (empty)`}
                  >
                    <span
                      className={`inline-flex items-center justify-center w-5 h-4 rounded-[3px] text-[10px] font-bold font-mono shrink-0 ${
                        hasSound ? 'text-[#111317]' : 'bg-[#232832] text-[#7D8594]'
                      }`}
                      style={hasSound ? { backgroundColor: track.color } : undefined}
                    >
                      {letter}
                    </span>
                    <span
                      className={`text-[11px] truncate flex-1 min-w-0 ${
                        hasSound ? 'text-[#ECEEF2] font-medium' : 'text-[#5A6272]'
                      }`}
                    >
                      {hasSound ? cleanName : 'Empty'}
                    </span>
                  </button>
                );
              }

              const black = isBlackKey(pitch);
              const isC = pitch % 12 === 0;
              const inScale =
                isScaleActive && scaleRoot !== null && scaleId !== null
                  ? isPitchInScale(pitch, scaleRoot, scaleId)
                  : true;
              const isRoot =
                isScaleActive && scaleRoot !== null && isPitchScaleRoot(pitch, scaleRoot);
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
                  className={`w-full px-1.5 flex items-center justify-between text-[10px] font-mono border-b border-[#232730] transition-colors ${
                    black
                      ? isScaleActive && !inScale
                        ? 'bg-[#111318] text-[#4C5361] hover:bg-[#1D2129]'
                        : 'bg-[#1D2129] text-[#7D8594] hover:bg-[#292F3B]'
                      : isC
                      ? 'bg-[#E3E6EC] text-[#111317] font-semibold hover:bg-[#E88D3F]'
                      : isScaleActive && !inScale
                      ? 'bg-[#949AA6] text-[#2B303A] hover:bg-[#E88D3F]'
                      : 'bg-[#CBD0DA] text-[#2B303A] hover:bg-[#E88D3F]'
                  }`}
                  style={{ height: rowHeight }}
                >
                  <span
                    className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                      isRoot
                        ? 'bg-[#4E8CC7]'
                        : isScaleActive && inScale
                        ? black
                          ? 'bg-[#6BA6DF]/70'
                          : 'bg-[#3B6FA3]/55'
                        : 'opacity-0'
                    }`}
                  />
                  <span>{isC ? midiToNoteName(pitch) : isRoot && scaleRoot !== null ? NOTE_NAMES[scaleRoot] : ''}</span>
                </button>
              );
            })}
          </div>

          {/* Right Note Grid */}
          <div className="relative" style={{ width: totalWidth }}>
            {/* Clip Beat Ruler (click or drag to scrub playhead) */}
            <div
              ref={rulerRef}
              onPointerDown={(e) => {
                if (e.button !== 0) return;
                e.preventDefault();
                e.stopPropagation();
                rootRef.current?.focus({ preventScroll: true });
                const rect = e.currentTarget.getBoundingClientRect();
                const x = Math.max(0, Math.min(rect.width, e.clientX - rect.left));
                const rawLocal = Math.max(0, Math.min(clip.lengthBeats, x / BEAT_WIDTH_PX));
                const localBeat = e.shiftKey
                  ? rawLocal
                  : Math.min(clip.lengthBeats, snapBeat(rawLocal, Math.min(0.25, snapBeats)));
                onSeekBeat(clip.startBeat + localBeat);
                setIsScrubbingRuler(true);
              }}
              title="Click or drag to move playhead (hold Shift for free scrub)"
              className="h-6 sticky top-0 z-10 bg-[#15181E] border-b border-[#2B303A] flex cursor-ew-resize"
            >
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
              ref={gridRef}
              className="relative cursor-crosshair"
              style={{ width: totalWidth, height: totalHeight }}
              onPointerDown={(e) => {
                if (e.button !== 0 || !e.shiftKey) return;
                if ((e.target as HTMLElement).closest('[data-note="true"]')) return;
                e.preventDefault();
                e.stopPropagation();
                rootRef.current?.focus({ preventScroll: true });
                const rect = e.currentTarget.getBoundingClientRect();
                const x = Math.max(0, Math.min(rect.width, e.clientX - rect.left));
                const y = Math.max(0, Math.min(rect.height, e.clientY - rect.top));
                setMarquee({ startX: x, startY: y, currentX: x, currentY: y });
                setSelectedNoteIds(new Set());
              }}
              onClick={(e) => {
                if (e.shiftKey) return;
                setSelectedNoteIds(new Set());
                handleGridClick(e);
              }}
            >
              {pitches.map((pitch, idx) => {
                const black = isPadGrid ? idx % 2 === 1 : isBlackKey(pitch);
                if (!isPadGrid && isScaleActive && scaleRoot !== null && scaleId !== null) {
                  const inScale = isPitchInScale(pitch, scaleRoot, scaleId);
                  const isRoot = isPitchScaleRoot(pitch, scaleRoot);
                  return (
                    <div
                      key={pitch}
                      className={`border-b ${
                        !inScale
                          ? 'bg-[#08090C] border-[#111318]'
                          : isRoot
                          ? 'bg-[#252E3F] border-[#2E384D]'
                          : 'bg-[#1D2330] border-[#262D3B]'
                      }`}
                      style={{ height: rowHeight }}
                    />
                  );
                }
                return (
                  <div
                    key={pitch}
                    className={`border-b border-[#1D2129] ${black ? 'bg-[#111317]' : 'bg-[#161920]'}`}
                    style={{ height: rowHeight }}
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
                const rowIdx = pitchToRowIdx(note.pitch);
                if (rowIdx < 0 || rowIdx >= pitches.length) return null;
                const visStart = Math.max(0, note.startBeat);
                const visEnd = Math.min(clip.lengthBeats, note.startBeat + note.durationBeats);
                if (visEnd <= visStart + 0.001) return null;
                const isSelected = selectedNoteIds.has(note.id);
                const left = visStart * BEAT_WIDTH_PX;
                const width = Math.max(12, (visEnd - visStart) * BEAT_WIDTH_PX);
                const top = rowIdx * rowHeight;

                const drumPadDef =
                  isDompicDrums && activeDrumKit
                    ? activeDrumKit.pads[note.pitch - SAMPLER_BASE_PITCH]
                    : undefined;
                return (
                  <div
                    key={note.id}
                    data-note="true"
                    onClick={(e) => {
                      e.stopPropagation();
                      if (e.altKey) {
                        onDeleteNote(track.id, clip.id, note.id);
                        setSelectedNoteIds((prev) => {
                          const next = new Set(prev);
                          next.delete(note.id);
                          return next;
                        });
                      }
                    }}
                    onDoubleClick={(e) => {
                      e.stopPropagation();
                      if (selectedNoteIds.has(note.id) && selectedNoteIds.size > 1 && onDeleteNotesBatch) {
                        onDeleteNotesBatch(track.id, clip.id, Array.from(selectedNoteIds));
                        setSelectedNoteIds(new Set());
                        return;
                      }
                      onDeleteNote(track.id, clip.id, note.id);
                      setSelectedNoteIds((prev) => {
                        const next = new Set(prev);
                        next.delete(note.id);
                        return next;
                      });
                    }}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      if (selectedNoteIds.has(note.id) && selectedNoteIds.size > 1 && onDeleteNotesBatch) {
                        onDeleteNotesBatch(track.id, clip.id, Array.from(selectedNoteIds));
                        setSelectedNoteIds(new Set());
                        return;
                      }
                      onDeleteNote(track.id, clip.id, note.id);
                      setSelectedNoteIds((prev) => {
                        const next = new Set(prev);
                        next.delete(note.id);
                        return next;
                      });
                    }}
                    onPointerDown={(e) => {
                      if (e.button !== 0) return;
                      e.stopPropagation();
                      onEnterMidiEdit?.();
                      rootRef.current?.focus({ preventScroll: true });

                      let nextSelected: Set<string>;
                      if (e.shiftKey) {
                        nextSelected = new Set(selectedNoteIds);
                        if (nextSelected.has(note.id)) {
                          nextSelected.delete(note.id);
                        } else {
                          nextSelected.add(note.id);
                        }
                        setSelectedNoteIds(nextSelected);
                      } else if (selectedNoteIds.has(note.id)) {
                        nextSelected = selectedNoteIds;
                      } else {
                        nextSelected = new Set([note.id]);
                        setSelectedNoteIds(nextSelected);
                      }

                      onAuditionNoteOn(track, note.pitch);
                      window.setTimeout(() => onAuditionNoteOff(track, note.pitch), 140);

                      if (!nextSelected.has(note.id)) {
                        return;
                      }

                      const target = e.target as HTMLElement;
                      const resizeEdge = target.closest('[data-note-resize]')?.getAttribute('data-note-resize');
                      const type: NoteDragState['type'] =
                        resizeEdge === 'right'
                          ? 'resize-right'
                          : resizeEdge === 'left'
                          ? 'resize-left'
                          : 'move';

                      const groupItems =
                        nextSelected.size > 1
                          ? clip.notes
                              .filter((n) => nextSelected.has(n.id))
                              .map((n) => ({
                                id: n.id,
                                origStartBeat: n.startBeat,
                                origPitch: n.pitch,
                                origDuration: n.durationBeats,
                              }))
                          : undefined;

                      setDragState({
                        type,
                        noteId: note.id,
                        startX: e.clientX,
                        startY: e.clientY,
                        origStartBeat: note.startBeat,
                        origPitch: note.pitch,
                        origDuration: note.durationBeats,
                        moved: false,
                        groupItems,
                      });
                    }}
                    className={`group/note absolute rounded-[3px] flex items-center px-2 text-[10px] font-mono text-[#111317] font-medium cursor-grab active:cursor-grabbing overflow-hidden ${
                      isSelected ? 'ring-2 ring-[#ECEEF2] z-10 shadow-md' : 'ring-1 ring-black/40'
                    }`}
                    style={{
                      left,
                      top: top + 1,
                      width,
                      height: rowHeight - 2,
                      backgroundColor: drumPadDef?.color ?? track.color,
                    }}
                    title="Drag body to move · Shift+drag empty grid to multi-select · Ctrl+C / Ctrl+V copy/paste · Double-click or right-click to delete"
                  >
                    {/* Left Resize Handle */}
                    <div
                      data-note-resize="left"
                      className="absolute left-0 top-0 bottom-0 w-2 cursor-ew-resize hover:bg-black/25 z-10"
                      title="Drag to trim note start"
                    />

                    <span className="truncate pointer-events-none select-none">{getNoteDisplayLabel(note.pitch)}</span>

                    {note.slide && (
                      <svg
                        viewBox="0 0 12 12"
                        className="ml-auto mr-2 w-2.5 h-2.5 shrink-0 text-[#111317]/85 pointer-events-none"
                        aria-hidden="true"
                      >
                        <polygon points="1,11 11,11 11,1" fill="currentColor" />
                      </svg>
                    )}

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

              {/* Shift+Drag Selection Marquee */}
              {marquee && (
                <div
                  className="absolute border border-[#4E8CC7] bg-[#4E8CC7]/15 pointer-events-none z-30 rounded-[2px]"
                  style={{
                    left: Math.min(marquee.startX, marquee.currentX),
                    top: Math.min(marquee.startY, marquee.currentY),
                    width: Math.abs(marquee.currentX - marquee.startX),
                    height: Math.abs(marquee.currentY - marquee.startY),
                  }}
                />
              )}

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

      {/* Right-click Key & Scale Selector Popover */}
      {scaleMenuAnchor && !isPadGrid && (
        <div
          ref={scaleMenuRef}
          onContextMenu={(e) => e.preventDefault()}
          className="fixed z-50 w-[312px] rounded-lg bg-[#161920] border border-[#2F3643] shadow-2xl p-3 text-xs text-[#ECEEF2]"
          style={
            scaleMenuAnchor.top > 360
              ? {
                  left: scaleMenuAnchor.left,
                  bottom: window.innerHeight - scaleMenuAnchor.top + 6,
                }
              : {
                  left: scaleMenuAnchor.left,
                  top: scaleMenuAnchor.bottom + 6,
                }
          }
        >
          <div className="flex items-center justify-between mb-2.5 pb-2 border-b border-[#252A34]">
            <div className="flex items-center gap-1.5 font-semibold text-[#ECEEF2]">
              <Music className="w-3.5 h-3.5 text-[#5D9EE0]" />
              <span>Scale Highlight &amp; Snap</span>
            </div>
            <div className="flex items-center gap-1">
              {hasSelectedKey && (
                <button
                  type="button"
                  onClick={() => {
                    setScaleRoot(null);
                    setScaleId(null);
                    setScaleSnapEnabled(false);
                  }}
                  className="h-5 px-1.5 rounded text-[10px] font-medium bg-[#1E222A] text-[#9BA3B1] hover:text-[#FCA5A5] transition-colors"
                  title="Clear selected key"
                >
                  Clear
                </button>
              )}
              <button
                type="button"
                disabled={!hasSelectedKey}
                onClick={() => setScaleSnapEnabled((prev) => !prev)}
                className={`h-5 px-2 rounded text-[10px] font-semibold transition-colors disabled:opacity-40 ${
                  isScaleActive
                    ? 'bg-[#4E8CC7] text-[#0D1117]'
                    : 'bg-[#232833] text-[#9BA3B1] hover:text-[#ECEEF2]'
                }`}
              >
                {isScaleActive ? 'Active' : 'Off'}
              </button>
            </div>
          </div>

          <div className="mb-2.5">
            <div className="text-[10px] uppercase tracking-wider text-[#8E96A4] font-semibold mb-1.5">
              Root Key
            </div>
            <div className="grid grid-cols-6 gap-1">
              {NOTE_NAMES.map((noteName, semitone) => {
                const selected = scaleRoot === semitone;
                return (
                  <button
                    key={noteName}
                    type="button"
                    onClick={() => {
                      setScaleRoot(semitone);
                      if (scaleId !== null) {
                        setScaleSnapEnabled(true);
                      }
                    }}
                    className={`h-6 rounded font-mono text-[11px] border transition-colors ${
                      selected
                        ? 'bg-[#4E8CC7] border-[#6BA6DF] text-[#0D1117] font-bold'
                        : 'bg-[#1D2129] border-[#2A303B] text-[#C5CBD6] hover:bg-[#262B35] hover:text-[#ECEEF2]'
                    }`}
                  >
                    {noteName}
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <div className="text-[10px] uppercase tracking-wider text-[#8E96A4] font-semibold mb-1.5">
              Scale
            </div>
            <div className="grid grid-cols-2 gap-1 max-h-[210px] overflow-y-auto daw-scroll pr-0.5">
              {POPULAR_SCALES.map((scale) => {
                const selected = scaleId === scale.id;
                return (
                  <button
                    key={scale.id}
                    type="button"
                    onClick={() => {
                      setScaleId(scale.id);
                      if (scaleRoot !== null) {
                        setScaleSnapEnabled(true);
                      }
                    }}
                    className={`h-7 px-2 rounded border text-left flex items-center justify-between text-[11px] transition-colors ${
                      selected
                        ? 'bg-[#4E8CC7]/20 border-[#5D9EE0] text-[#ECEEF2] font-medium'
                        : 'bg-[#1A1E26] border-[#262B35] text-[#B8C0CE] hover:bg-[#232833] hover:text-[#ECEEF2]'
                    }`}
                  >
                    <span className="truncate">{scale.name}</span>
                    {selected && <Check className="w-3 h-3 text-[#5D9EE0] shrink-0" />}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="mt-2.5 pt-2 border-t border-[#252A34] text-[10px] text-[#7D8594]">
            {hasSelectedKey
              ? 'Left-click the note button to toggle snap · Right-click to pick key'
              : 'Pick both a Root Key and a Scale to activate key highlighting & snap'}
          </div>
        </div>
      )}

      {/* Hover-Expanding Two-Column MIDI Stamp Browser (matches Instrument Selection) */}
      {stampMenuOpen && stampPopupPos && !isPadGrid && (
        <div
          ref={stampMenuRef}
          className="fixed z-50 flex items-stretch h-[288px] rounded-lg bg-[#1E222A] border border-[#343A47] shadow-2xl overflow-hidden"
          style={
            stampPopupPos.top > 310
              ? {
                  left: stampPopupPos.left,
                  bottom: window.innerHeight - stampPopupPos.top + 6,
                }
              : {
                  left: stampPopupPos.left,
                  top: stampPopupPos.bottom + 6,
                }
          }
        >
          {/* Left Column: Stamp Categories */}
          <div className="w-40 h-full py-1.5 border-r border-[#2B303A] bg-[#181B21] flex flex-col overflow-y-auto daw-scroll">
            {MIDI_STAMP_CATEGORIES.map((cat) => {
              const isHovered = cat.id === stampHoveredCategory;
              const containsActive = activeStamp?.category === cat.id;
              return (
                <button
                  key={cat.id}
                  type="button"
                  onMouseEnter={() => setStampHoveredCategory(cat.id)}
                  onFocus={() => setStampHoveredCategory(cat.id)}
                  onClick={() => setStampHoveredCategory(cat.id)}
                  className={`w-full px-3 py-2 flex items-center justify-between gap-1.5 text-xs font-medium transition-colors shrink-0 ${
                    isHovered
                      ? 'bg-[#282D38] text-[#ECEEF2]'
                      : containsActive
                      ? 'text-[#ECEEF2]'
                      : 'text-[#9AA2B1] hover:text-[#ECEEF2]'
                  }`}
                >
                  <span className="truncate">{cat.label}</span>
                  <ChevronRight
                    className={`w-3.5 h-3.5 shrink-0 ${
                      isHovered ? 'text-[#C084FC]' : 'text-[#6B7382]'
                    }`}
                  />
                </button>
              );
            })}
          </div>

          {/* Right Column: Stamp Patterns in Hovered Category */}
          <div className="w-60 h-full py-1.5 bg-[#1E222A] overflow-y-auto daw-scroll flex flex-col">
            <div className="px-3 pb-1 pt-0.5 text-[11px] font-medium text-[#8E96A4] shrink-0 flex items-center justify-between">
              <span className="truncate">{activeStampCategoryObj.label}</span>
              {activeStampId && (
                <button
                  type="button"
                  onClick={() => {
                    setActiveStampId(null);
                    setStampMenuOpen(false);
                  }}
                  className="text-[10px] text-[#9AA2B1] hover:text-[#FCA5A5] transition-colors"
                >
                  Single Note
                </button>
              )}
            </div>
            {activeStampCategoryObj.items.map((item) => {
              const isSelected = activeStampId === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setActiveStampId(isSelected ? null : item.id);
                    setStampMenuOpen(false);
                  }}
                  className={`w-full px-3 py-2 flex items-center justify-between gap-2 text-left transition-colors shrink-0 ${
                    isSelected
                      ? 'bg-[#A76FF0]/20 text-[#ECEEF2]'
                      : 'text-[#C5CBD6] hover:bg-[#282D38] hover:text-[#ECEEF2]'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="text-xs font-medium truncate">{item.label}</div>
                    <div className="text-[11px] text-[#8E96A4] truncate font-mono">{item.detail}</div>
                  </div>
                  {isSelected && <Check className="w-3.5 h-3.5 text-[#C084FC] shrink-0" />}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
