import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  Plus,
  Trash2,
  Volume2,
  VolumeX,
  Piano,
  Plug,
  X,
  Repeat,
  AudioWaveform,
  LayoutGrid,
  Waves,
  Sparkles,
  Play,
  Zap,
} from 'lucide-react';
import {
  AudioClip,
  BEATS_PER_BAR,
  MIN_CLIP_BEATS,
  MidiClip,
  SAMPLER_BASE_PITCH,
  SAMPLER_PAD_COUNT,
  TRACK_FX_MIME_CHAIN,
  TRACK_FX_MIME_SINGLE,
  Track,
  TrackFxId,
  VstPluginRef,
  getClipTotalBeats,
  isClipLooped,
} from '../types/daw';
import { AutomationPoint, evaluateAutomationCurve } from '../types/automation';
import { floorToGrid, formatBarLength, snapBeat } from '../utils/music';
import { audioEngine } from '../audio/audioEngine';
import {
  ExplorerAudioItem,
  formatAudioDuration,
  isSupportedAudioFile,
  registerAudioBlob,
} from '../audio/audioStore';
import {
  ImportedMidiClipData,
  isSupportedMidiFile,
  parseMidiFile,
} from '../utils/midiImport';
import { AddTrackMenu } from './AddTrackMenu';
import { DOMPIC_AUDIO_MIME } from './FileExplorerSidebar';
import { AutomationLane } from './AutomationLane';

interface TrackTimelineSceneProps {
  tracks: Track[];
  selectedTrackId: string | null;
  selectedClipId: string | null;
  selectedClipIds: Set<string>;
  vstLibrary: VstPluginRef[];
  bpm: number;
  isPlaying: boolean;
  playheadBeat: number;
  scrollResetToken: number;
  loopEnabled: boolean;
  loopStartBeat: number;
  loopEndBeat: number;
  snapBeats: number;
  totalBars: number;
  onSelectTrack: (trackId: string) => void;
  onSelectClip: (trackId: string, clipId: string, openMidi?: boolean) => void;
  onSelectClips: (clipIds: string[], primaryTrackId?: string, primaryClipId?: string) => void;
  onAddInstrumentTrack: () => void;
  onAddDompicWaveTrack: () => void;
  onAddSamplerTrack: () => void;
  onAddSoundTrack: () => void;
  onOpenAddVstModal: () => void;
  onAddExistingVstTrack: (plugin: VstPluginRef) => void;
  onRemoveVstFromLibrary: (pluginId: string) => void;
  onRenameTrack: (trackId: string, name: string) => void;
  onUpdateTrack: (trackId: string, patch: Partial<Pick<Track, 'volume' | 'muted' | 'solo'>>) => void;
  onDeleteTrack: (trackId: string) => void;
  onCreateClipAt: (trackId: string, startBeat: number) => void;
  onMoveClip: (trackId: string, clipId: string, newStartBeat: number, targetTrackId?: string) => void;
  onMoveMultipleClips: (
    moves: Array<{ sourceTrackId: string; clipId: string; targetTrackId: string; newStartBeat: number }>
  ) => void;
  onResizeClip: (trackId: string, clipId: string, newStartBeat: number, newLengthBeats: number, clearLoop?: boolean) => void;
  onLoopResizeClip: (trackId: string, clipId: string, newLoopBeats: number) => void;
  onDeleteClip: (trackId: string, clipId: string) => void;
  onDropMidiClip: (targetTrackId: string | null, clipData: ImportedMidiClipData, startBeat: number) => void;
  onDropAudioItem: (trackId: string | null, item: ExplorerAudioItem, startBeat: number) => void;
  onMoveAudioClip: (trackId: string, clipId: string, newStartBeat: number) => void;
  onResizeAudioClip: (trackId: string, clipId: string, newLengthBeats: number) => void;
  onDeleteAudioClip: (trackId: string, clipId: string) => void;
  onSeekBeat: (beat: number) => void;
  vstLoadStates?: Record<string, { status: 'loading' | 'loaded' | 'error'; error?: string }>;
  onOpenVstWindow?: (trackId: string) => void;
  onOpenDompicWave?: (trackId: string) => void;
  onOpenTrackEffects: (trackId: string) => void;
  activeEffectsTrackId?: string | null;
  draggingFxSource?: { sourceTrackId: string; fxId?: TrackFxId; label: string } | null;
  onCloneTrackFx: (sourceTrackId: string, targetTrackId: string, singleFxId?: TrackFxId) => void;
  externalAudioDropTarget?: string | 'new' | null;
  onToggleTrackAutomation?: (trackId: string) => void;
  onUpdateTrackAutomationPoints?: (trackId: string, targetId: string, points: AutomationPoint[]) => void;
  onSelectTrackAutomationTarget?: (trackId: string, targetId: string) => void;
  onConnectSidechain?: (sourceTrackId: string, targetTrackId: string) => void;
  onDisconnectSidechain?: (trackId: string) => void;
}

const DEFAULT_BEAT_WIDTH = 36;
const MIN_BEAT_WIDTH = 12;
const MAX_BEAT_WIDTH = 120;
const TRACK_HEIGHT = 76;
const SIDEBAR_WIDTH = 256;

type DragMode =
  | {
      type: 'move';
      trackId: string;
      clipId: string;
      startX: number;
      startY: number;
      origTrackIndex: number;
      origStartBeat: number;
      origLengthBeats: number;
      origTotalBeats: number;
      items: Array<{
        sourceTrackId: string;
        currentTrackId: string;
        clipId: string;
        origTrackIndex: number;
        origStartBeat: number;
      }>;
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
    }
  | {
      type: 'audio-move';
      trackId: string;
      clipId: string;
      startX: number;
      origStartBeat: number;
    }
  | {
      type: 'audio-resize-right';
      trackId: string;
      clipId: string;
      startX: number;
      origLengthBeats: number;
      maxLengthBeats: number;
    };

export const TrackTimelineScene: React.FC<TrackTimelineSceneProps> = ({
  tracks,
  selectedTrackId,
  selectedClipId,
  selectedClipIds,
  vstLibrary,
  bpm,
  isPlaying,
  playheadBeat,
  scrollResetToken,
  loopEnabled,
  loopStartBeat,
  loopEndBeat,
  snapBeats,
  totalBars,
  onSelectTrack,
  onSelectClip,
  onSelectClips,
  onAddInstrumentTrack,
  onAddDompicWaveTrack,
  onAddSamplerTrack,
  onAddSoundTrack,
  onOpenAddVstModal,
  onAddExistingVstTrack,
  onRemoveVstFromLibrary,
  onRenameTrack,
  onUpdateTrack,
  onDeleteTrack,
  onCreateClipAt,
  onMoveClip,
  onMoveMultipleClips,
  onResizeClip,
  onLoopResizeClip,
  onDeleteClip,
  onDropMidiClip,
  onDropAudioItem,
  onMoveAudioClip,
  onResizeAudioClip,
  onDeleteAudioClip,
  onSeekBeat,
  vstLoadStates,
  onOpenVstWindow,
  onOpenDompicWave,
  onOpenTrackEffects,
  activeEffectsTrackId = null,
  draggingFxSource = null,
  onCloneTrackFx,
  externalAudioDropTarget = null,
  onToggleTrackAutomation,
  onUpdateTrackAutomationPoints,
  onSelectTrackAutomationTarget,
  onConnectSidechain,
  onDisconnectSidechain,
}) => {
  const [beatWidth, setBeatWidth] = useState(DEFAULT_BEAT_WIDTH);
  const [isPanning, setIsPanning] = useState(false);
  const [addMenuOpen, setAddMenuOpen] = useState(false);
  const [editingTrackId, setEditingTrackId] = useState<string | null>(null);
  const [nameDraft, setNameDraft] = useState('');
  const [dragState, setDragState] = useState<DragMode | null>(null);
  const [dragHint, setDragHint] = useState<{ clipId: string; text: string } | null>(null);
  const [dropTargetId, setDropTargetId] = useState<string | 'new' | null>(null);
  const [fxDropTargetId, setFxDropTargetId] = useState<string | null>(null);
  const [midiHoverTarget, setMidiHoverTarget] = useState<{ trackId: string; blocked: boolean } | null>(null);
  const [marquee, setMarquee] = useState<{ startX: number; startY: number; currentX: number; currentY: number } | null>(null);
  const activeDropTargetId = externalAudioDropTarget ?? dropTargetId;

  // Sidechain cable drag patching state
  // sourceTrackId: the track whose volume will be ducked (Track A)
  const [cableDrag, setCableDrag] = useState<{
    sourceTrackId: string;
    startX: number;
    startY: number;
    currentX: number;
    currentY: number;
  } | null>(null);
  const [cableHoverTrackId, setCableHoverTrackId] = useState<string | null>(null);

  useEffect(() => {
    if (!cableDrag) return;

    const handleMouseMove = (e: MouseEvent) => {
      setCableDrag((prev) => (prev ? { ...prev, currentX: e.clientX, currentY: e.clientY } : null));
      const el = document.elementFromPoint(e.clientX, e.clientY);
      const trackRow = el?.closest('[data-drop-track-id]');
      const trId = trackRow?.getAttribute('data-drop-track-id');
      if (trId && trId !== cableDrag.sourceTrackId) {
        setCableHoverTrackId(trId);
      } else {
        setCableHoverTrackId(null);
      }
    };

    const handleMouseUp = (e: MouseEvent) => {
      const el = document.elementFromPoint(e.clientX, e.clientY);
      const trackRow = el?.closest('[data-drop-track-id]');
      const trId = trackRow?.getAttribute('data-drop-track-id');
      if (trId && trId !== cableDrag.sourceTrackId) {
        // Track A (cableDrag.sourceTrackId) is ducked by Track B (trId)
        onConnectSidechain?.(cableDrag.sourceTrackId, trId);
      }
      setCableDrag(null);
      setCableHoverTrackId(null);
    };

    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };
  }, [cableDrag, onConnectSidechain]);

  const timelineScrollRef = useRef<HTMLDivElement>(null);
  const lanesContainerRef = useRef<HTMLDivElement>(null);
  const trackListScrollRef = useRef<HTMLDivElement>(null);
  const trackHeadersInnerRef = useRef<HTMLDivElement>(null);
  const volFillRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const volBandRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const volMarkerRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const cableGlowRefs = useRef<Record<string, SVGPathElement | null>>({});
  const cablePulseRefs = useRef<Record<string, SVGPathElement | null>>({});
  const cableDotRefs = useRef<Record<string, SVGCircleElement | null>>({});
  const tracksRef = useRef(tracks);
  tracksRef.current = tracks;
  const playheadBeatRef = useRef(playheadBeat);
  playheadBeatRef.current = playheadBeat;
  const isPlayingRef = useRef(isPlaying);
  isPlayingRef.current = isPlaying;

  const [jackCoords, setJackCoords] = useState<Record<string, { x: number; y: number }>>({});

  // Connected sidechain cables (sourceTrackId triggers ducking on targetId = track.id)
  const sidechainCables = useMemo(() => {
    const validIds = new Set(tracks.map((t) => t.id));
    return tracks
      .filter((t) => t.sidechain?.sourceTrackId && validIds.has(t.sidechain.sourceTrackId) && t.sidechain.sourceTrackId !== t.id)
      .map((t) => ({
        duckedTrackId: t.id,
        sourceTrackId: t.sidechain!.sourceTrackId!,
      }));
  }, [tracks]);

  const sidechainSourceSet = useMemo(
    () => new Set(sidechainCables.map((c) => c.sourceTrackId)),
    [sidechainCables]
  );

  const hasAnyVolumeMod = useMemo(
    () =>
      tracks.some(
        (t) => Boolean(t.sidechain?.sourceTrackId) || (t.automation?.lanes?.['volume']?.length ?? 0) > 0
      ),
    [tracks]
  );

  // Measure exact coordinates of every track's sidechain cable jack relative to the scrollable list container
  useLayoutEffect(() => {
    const measure = () => {
      const inner = trackHeadersInnerRef.current;
      if (!inner) return;
      const innerRect = inner.getBoundingClientRect();
      const next: Record<string, { x: number; y: number }> = {};
      const buttons = inner.querySelectorAll<HTMLElement>('[data-cable-track-id]');
      buttons.forEach((btn) => {
        const id = btn.getAttribute('data-cable-track-id');
        if (!id) return;
        const r = btn.getBoundingClientRect();
        next[id] = {
          x: r.left - innerRect.left + r.width / 2,
          y: r.top - innerRect.top + r.height / 2,
        };
      });
      setJackCoords(next);
    };

    measure();
    const inner = trackHeadersInnerRef.current;
    if (!inner || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(inner);
    window.addEventListener('resize', measure);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [tracks]);

  // Smooth 60fps loop driving the blue modulation line on volume sliders and live pulse on persistent sidechain cables
  useEffect(() => {
    if (!hasAnyVolumeMod) return;
    let rafId = 0;

    const frame = () => {
      const list = tracksRef.current;
      const beat = playheadBeatRef.current;
      const playing = isPlayingRef.current;

      // Keep sidechain ducking & volume preview responsive even when transport is stopped (e.g. live note play / scrubbing)
      if (!playing) {
        audioEngine.updateLiveAutomationAndSidechain(list, beat, { evaluateFx: false });
      }

      for (const track of list) {
        const hasSidechain = Boolean(track.sidechain?.sourceTrackId);
        const volCurve = track.automation?.lanes?.['volume'];
        const hasVolAuto = Boolean(volCurve && volCurve.length > 0);
        if (!hasSidechain && !hasVolAuto) continue;

        const baseVol = Math.max(0, Math.min(1, track.volume));
        const liveMod = audioEngine.getTrackModulatedVolume(track.id);
        const fallbackAuto = hasVolAuto ? evaluateAutomationCurve(volCurve, beat, baseVol) : baseVol;
        const modVol = Math.max(0, Math.min(1, liveMod ?? fallbackAuto));
        const duckDepth = Math.max(0, Math.min(1, 1 - audioEngine.getTrackDuckFactor(track.id)));

        const fillEl = volFillRefs.current[track.id];
        if (fillEl) {
          fillEl.style.width = `calc(6px + (100% - 12px) * ${modVol})`;
        }

        const markerEl = volMarkerRefs.current[track.id];
        if (markerEl) {
          markerEl.style.left = `calc(6px + (100% - 12px) * ${modVol})`;
          markerEl.style.opacity = Math.abs(modVol - baseVol) > 0.015 || hasVolAuto || duckDepth > 0.02 ? '1' : '0.88';
        }

        const bandEl = volBandRefs.current[track.id];
        if (bandEl) {
          const lo = Math.min(baseVol, modVol);
          const hi = Math.max(baseVol, modVol);
          const span = hi - lo;
          bandEl.style.left = `calc(6px + (100% - 12px) * ${lo})`;
          bandEl.style.width = `calc((100% - 12px) * ${span})`;
          bandEl.style.opacity = span > 0.01 ? '1' : '0';
        }

        if (hasSidechain && track.sidechain?.sourceTrackId) {
          const srcLevel = audioEngine.getTrackCachedSourceLevel(track.sidechain.sourceTrackId);
          const energy = Math.max(duckDepth, Math.min(1, srcLevel * 1.4));
          const glowEl = cableGlowRefs.current[track.id];
          if (glowEl) {
            glowEl.style.opacity = String(0.18 + energy * 0.55);
            glowEl.style.strokeWidth = String(4.5 + energy * 3.5);
          }
          const pulseEl = cablePulseRefs.current[track.id];
          if (pulseEl) {
            pulseEl.style.opacity = String(0.35 + energy * 0.65);
          }
          const dotEl = cableDotRefs.current[track.id];
          if (dotEl) {
            dotEl.setAttribute('r', String(2.4 + energy * 2.2));
            dotEl.style.opacity = String(0.4 + energy * 0.6);
          }
        }
      }

      rafId = window.requestAnimationFrame(frame);
    };

    rafId = window.requestAnimationFrame(frame);
    return () => window.cancelAnimationFrame(rafId);
  }, [hasAnyVolumeMod]);

  const beatWidthRef = useRef(beatWidth);
  beatWidthRef.current = beatWidth;
  const pendingZoomScrollRef = useRef<number | null>(null);
  const panStateRef = useRef<{
    startX: number;
    startY: number;
    origScrollLeft: number;
    origScrollTop: number;
  } | null>(null);

  const totalBeats = totalBars * BEATS_PER_BAR;
  const gridWidthPx = totalBeats * beatWidth;

  // Apply cursor-anchored scroll offset right after zoom changes
  useEffect(() => {
    if (pendingZoomScrollRef.current !== null && timelineScrollRef.current) {
      timelineScrollRef.current.scrollLeft = Math.max(0, pendingZoomScrollRef.current);
      pendingZoomScrollRef.current = null;
    }
  }, [beatWidth]);

  // Camera follow when playhead resets to the beginning (Stop / Rewind / Seek to 0)
  useEffect(() => {
    if (scrollResetToken === 0) return;
    if (timelineScrollRef.current) {
      timelineScrollRef.current.scrollTo({ left: 0, behavior: 'smooth' });
    }
  }, [scrollResetToken]);

  // Gently keep playhead inside viewport during playback
  useEffect(() => {
    if (!isPlaying) return;
    const scroller = timelineScrollRef.current;
    if (!scroller) return;
    const x = playheadBeat * beatWidth;
    const left = scroller.scrollLeft;
    const right = left + scroller.clientWidth;
    if (x < left) {
      scroller.scrollLeft = Math.max(0, x - 60);
    } else if (x > right - 80) {
      scroller.scrollLeft = Math.max(0, x - 120);
    }
  }, [isPlaying, playheadBeat, beatWidth]);

  // Ctrl + Scroll horizontal zoom anchored precisely under mouse pointer
  useEffect(() => {
    const scroller = timelineScrollRef.current;
    if (!scroller) return;
    const handleWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const prevWidth = beatWidthRef.current;
      const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
      const nextWidth = Math.max(MIN_BEAT_WIDTH, Math.min(MAX_BEAT_WIDTH, prevWidth * factor));
      if (Math.abs(nextWidth - prevWidth) < 0.01) return;

      const rect = scroller.getBoundingClientRect();
      const cursorX = e.clientX - rect.left;
      const beatAtCursor = (scroller.scrollLeft + cursorX) / prevWidth;
      pendingZoomScrollRef.current = beatAtCursor * nextWidth - cursorX;
      setBeatWidth(nextWidth);
    };
    scroller.addEventListener('wheel', handleWheel, { passive: false });
    return () => scroller.removeEventListener('wheel', handleWheel);
  }, []);

  // Middle mouse button panning (moves horizontally & vertically)
  useEffect(() => {
    if (!isPanning) return;
    const handleMove = (e: PointerEvent) => {
      const p = panStateRef.current;
      const scroller = timelineScrollRef.current;
      if (!p || !scroller) return;
      scroller.scrollLeft = Math.max(0, p.origScrollLeft - (e.clientX - p.startX));
      scroller.scrollTop = Math.max(0, p.origScrollTop - (e.clientY - p.startY));
      if (trackListScrollRef.current) {
        trackListScrollRef.current.scrollTop = scroller.scrollTop;
      }
    };
    const handleUp = () => {
      panStateRef.current = null;
      setIsPanning(false);
    };
    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    window.addEventListener('pointercancel', handleUp);
    return () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
      window.removeEventListener('pointercancel', handleUp);
    };
  }, [isPanning]);

  const handleTimelinePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button === 1) {
      e.preventDefault();
      const scroller = timelineScrollRef.current;
      if (!scroller) return;
      panStateRef.current = {
        startX: e.clientX,
        startY: e.clientY,
        origScrollLeft: scroller.scrollLeft,
        origScrollTop: scroller.scrollTop,
      };
      setIsPanning(true);
    }
  };

  useEffect(() => {
    if (!dragState) return;

    const handleMove = (e: PointerEvent) => {
      const deltaPx = e.clientX - dragState.startX;
      const deltaBeatsRaw = deltaPx / beatWidth;
      const gridStep = snapBeats >= 4 ? 1 : snapBeats;

      if (dragState.type === 'move') {
        const deltaBeatsSnapped = snapBeat(deltaBeatsRaw, snapBeats);
        const rowDelta = Math.round((e.clientY - dragState.startY) / TRACK_HEIGHT);

        // Compute hovered track under pointer for visual allowed/blocked feedback
        const lanesRect = lanesContainerRef.current?.getBoundingClientRect();
        const hoverIdx = lanesRect
          ? Math.max(0, Math.min(tracks.length - 1, Math.floor((e.clientY - lanesRect.top) / TRACK_HEIGHT)))
          : Math.max(0, Math.min(tracks.length - 1, dragState.origTrackIndex + rowDelta));
        const hoveredTrack = tracks[hoverIdx];

        if (dragState.items.length > 1) {
          // Multi-clip move: keep relative beats & track spacing; only allow vertical shift if EVERY destination is MIDI-capable
          let minAllowedBeatDelta = -Infinity;
          for (const it of dragState.items) {
            minAllowedBeatDelta = Math.max(minAllowedBeatDelta, -it.origStartBeat);
          }
          const appliedBeatDelta = Math.max(minAllowedBeatDelta, deltaBeatsSnapped);

          const allTargetsValid =
            rowDelta !== 0 &&
            dragState.items.every((it) => {
              const idx = it.origTrackIndex + rowDelta;
              const target = tracks[idx];
              return Boolean(target && target.kind !== 'audio');
            });

          const appliedRowDelta = allTargetsValid ? rowDelta : 0;
          const nextMoves = dragState.items.map((it) => {
            const targetIdx = Math.max(0, Math.min(tracks.length - 1, it.origTrackIndex + appliedRowDelta));
            const targetTrackId = tracks[targetIdx]?.id ?? it.currentTrackId;
            return {
              sourceTrackId: it.currentTrackId,
              clipId: it.clipId,
              targetTrackId,
              newStartBeat: Math.max(0, it.origStartBeat + appliedBeatDelta),
            };
          });
          onMoveMultipleClips(nextMoves);
          // Update tracked currentTrackId in place so subsequent move ticks find the clip on its new track
          nextMoves.forEach((m, idx) => {
            dragState.items[idx].currentTrackId = m.targetTrackId;
          });

          if (hoveredTrack) {
            setMidiHoverTarget({
              trackId: hoveredTrack.id,
              blocked: hoveredTrack.kind === 'audio' || (rowDelta !== 0 && !allTargetsValid),
            });
          }
          const anchor = nextMoves.find((m) => m.clipId === dragState.clipId) ?? nextMoves[0];
          setDragHint({
            clipId: dragState.clipId,
            text:
              rowDelta !== 0 && !allTargetsValid
                ? 'MIDI tracks only'
                : `${dragState.items.length} clips · Bar ${(anchor.newStartBeat / BEATS_PER_BAR + 1).toFixed(
                    anchor.newStartBeat % 4 === 0 ? 0 : 1
                  )}`,
          });
        } else {
          // Single MIDI clip drag (horizontally + across MIDI-compatible tracks, blocked on Audio Tracks)
          const snappedStart = Math.max(0, snapBeat(dragState.origStartBeat + deltaBeatsRaw, snapBeats));
          const candidateIdx = Math.max(0, Math.min(tracks.length - 1, dragState.origTrackIndex + rowDelta));
          const candidateTrack = tracks[candidateIdx];
          const primaryItem = dragState.items[0];
          const isBlocked = Boolean(candidateTrack && candidateTrack.kind === 'audio');

          if (candidateTrack && candidateTrack.kind !== 'audio') {
            onMoveClip(primaryItem.currentTrackId, dragState.clipId, snappedStart, candidateTrack.id);
            primaryItem.currentTrackId = candidateTrack.id;
            setMidiHoverTarget(
              candidateTrack.id !== dragState.trackId
                ? { trackId: candidateTrack.id, blocked: false }
                : null
            );
          } else {
            onMoveClip(primaryItem.currentTrackId, dragState.clipId, snappedStart);
            if (candidateTrack) {
              setMidiHoverTarget({ trackId: candidateTrack.id, blocked: true });
            }
          }

          setDragHint({
            clipId: dragState.clipId,
            text: isBlocked
              ? 'Audio Track (MIDI only)'
              : `Bar ${(snappedStart / BEATS_PER_BAR + 1).toFixed(snappedStart % 4 === 0 ? 0 : 1)}`,
          });
        }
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
      } else if (dragState.type === 'audio-move') {
        const snappedStart = Math.max(0, snapBeat(dragState.origStartBeat + deltaBeatsRaw, Math.min(1, snapBeats)));
        onMoveAudioClip(dragState.trackId, dragState.clipId, snappedStart);
        setDragHint({
          clipId: dragState.clipId,
          text: `Bar ${(snappedStart / BEATS_PER_BAR + 1).toFixed(snappedStart % 4 === 0 ? 0 : 1)}`,
        });
      } else if (dragState.type === 'audio-resize-right') {
        const rawLen = dragState.origLengthBeats + deltaBeatsRaw;
        const clamped = Math.max(0.5, Math.min(dragState.maxLengthBeats, rawLen));
        const snappedLen = Math.max(0.5, Math.min(dragState.maxLengthBeats, snapBeat(clamped, 0.25)));
        onResizeAudioClip(dragState.trackId, dragState.clipId, snappedLen);
        setDragHint({
          clipId: dragState.clipId,
          text: `${formatBarLength(snappedLen)}`,
        });
      }
    };

    const handleUp = () => {
      setDragState(null);
      setDragHint(null);
      setMidiHoverTarget(null);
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
    beatWidth,
    snapBeats,
    tracks,
    onMoveClip,
    onMoveMultipleClips,
    onResizeClip,
    onLoopResizeClip,
    onMoveAudioClip,
    onResizeAudioClip,
  ]);

  // Shift + mouse drag marquee box selection across tracks (selects multiple MIDI sections)
  useEffect(() => {
    if (!marquee) return;

    const updateSelection = (rect: { startX: number; startY: number; currentX: number; currentY: number }) => {
      const minX = Math.min(rect.startX, rect.currentX);
      const maxX = Math.max(rect.startX, rect.currentX);
      const minY = Math.min(rect.startY, rect.currentY);
      const maxY = Math.max(rect.startY, rect.currentY);

      const matched: string[] = [];
      let primaryTrackId: string | undefined;
      let primaryClipId: string | undefined;

      tracks.forEach((track, tIdx) => {
        if (track.kind === 'audio') return;
        const laneTop = tIdx * TRACK_HEIGHT + 6;
        const laneBottom = (tIdx + 1) * TRACK_HEIGHT - 6;
        if (laneBottom < minY || laneTop > maxY) return;
        for (const clip of track.clips) {
          const left = clip.startBeat * beatWidth;
          const right = left + Math.max(MIN_CLIP_BEATS * beatWidth, getClipTotalBeats(clip) * beatWidth);
          if (right >= minX && left <= maxX) {
            matched.push(clip.id);
            if (!primaryClipId) {
              primaryClipId = clip.id;
              primaryTrackId = track.id;
            }
          }
        }
      });

      onSelectClips(matched, primaryTrackId, primaryClipId);
    };

    const handleMove = (e: PointerEvent) => {
      const container = lanesContainerRef.current;
      if (!container) return;
      const rect = container.getBoundingClientRect();
      const next = {
        ...marquee,
        currentX: Math.max(0, Math.min(rect.width, e.clientX - rect.left)),
        currentY: Math.max(0, Math.min(rect.height, e.clientY - rect.top)),
      };
      setMarquee(next);
      updateSelection(next);
    };

    const handleUp = () => {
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
  }, [marquee, tracks, beatWidth, onSelectClips]);

  const handleRulerPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const rawBeat = Math.max(0, Math.min(totalBeats, x / beatWidth));
    const snapped = snapBeat(rawBeat, Math.min(1, snapBeats));
    onSeekBeat(snapped);
  };

  const handleLaneDoubleClick = (e: React.MouseEvent<HTMLDivElement>, track: Track) => {
    if (track.kind === 'audio') return;
    if ((e.target as HTMLElement).closest('[data-clip="true"]')) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const rawBeat = Math.max(0, x / beatWidth);
    const barStartBeat = floorToGrid(rawBeat, BEATS_PER_BAR);
    onCreateClipAt(track.id, barStartBeat);
  };

  // Drag-and-drop audio files OR MIDI (.mid/.midi) files OR FX chains/cards
  const hasInternalAudioDrag = (e: React.DragEvent) =>
    e.dataTransfer.types.includes(DOMPIC_AUDIO_MIME);

  const hasAudioDrag = (e: React.DragEvent) =>
    hasInternalAudioDrag(e) || e.dataTransfer.types.includes('Files');

  const hasFxDrag = (e: React.DragEvent) =>
    e.dataTransfer.types.includes(TRACK_FX_MIME_CHAIN) ||
    e.dataTransfer.types.includes(TRACK_FX_MIME_SINGLE) ||
    Boolean(draggingFxSource);

  const handleDropAudio = async (
    e: React.DragEvent<HTMLDivElement>,
    targetTrackId: string | null,
    options?: { forceZeroBeat?: boolean; includeScrollLeft?: boolean }
  ) => {
    e.preventDefault();
    e.stopPropagation();
    setDropTargetId(null);

    let startBeat = 0;
    if (!options?.forceZeroBeat) {
      const rect = e.currentTarget.getBoundingClientRect();
      const scrollOffset = options?.includeScrollLeft ? e.currentTarget.scrollLeft : 0;
      const x = Math.max(0, e.clientX - rect.left + scrollOffset);
      startBeat = Math.max(0, snapBeat(x / beatWidth, Math.min(1, snapBeats)));
    }

    const internalRaw = e.dataTransfer.getData(DOMPIC_AUDIO_MIME);
    if (internalRaw) {
      try {
        const item = JSON.parse(internalRaw) as ExplorerAudioItem;
        if (item?.id) {
          onDropAudioItem(targetTrackId, item, startBeat);
        }
      } catch {
        // Ignore invalid payload
      }
      return;
    }

    const droppedFiles = Array.from(e.dataTransfer.files ?? []);
    if (droppedFiles.length === 0) return;

    const midiFiles = droppedFiles.filter((f) => isSupportedMidiFile(f));
    if (midiFiles.length > 0) {
      let cursorBeat = startBeat;
      for (const file of midiFiles) {
        try {
          const parsed = await parseMidiFile(file);
          if (parsed) {
            onDropMidiClip(targetTrackId, parsed, cursorBeat);
            cursorBeat += parsed.lengthBeats;
          }
        } catch {
          // Ignore invalid/corrupt MIDI file
        }
      }
      return;
    }

    const audioFile = droppedFiles.find((f) => isSupportedAudioFile(f));
    if (audioFile) {
      try {
        const item = await registerAudioBlob(audioFile, audioFile.name, '');
        onDropAudioItem(targetTrackId, item, startBeat);
      } catch {
        // Unsupported/corrupt file
      }
    }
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

  const renderClipNotesPreview = (clip: MidiClip, isSampler = false) => {
    if (clip.notes.length === 0) return null;
    const totalClipBeats = getClipTotalBeats(clip);
    const patternLen = Math.max(0.25, clip.lengthBeats);
    const pitches = clip.notes.map((n) => n.pitch);
    const minP = isSampler ? SAMPLER_BASE_PITCH : Math.min(...pitches) - 2;
    const maxP = isSampler ? SAMPLER_BASE_PITCH + SAMPLER_PAD_COUNT - 1 : Math.max(...pitches) + 2;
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

  const renderAudioWaveform = (clip: AudioClip, color: string) => {
    const peaks = clip.peaks.length > 0 ? clip.peaks : [0.2, 0.5, 0.3, 0.6];
    const fullBeats = Math.max(0.25, clip.durationSec * (bpm / 60));
    const visibleFraction = Math.max(0.05, Math.min(1, clip.lengthBeats / fullBeats));
    const visibleCount = Math.max(4, Math.ceil(peaks.length * visibleFraction));
    const slice = peaks.slice(0, visibleCount);
    const barW = 100 / slice.length;

    return (
      <svg
        viewBox="0 0 100 40"
        preserveAspectRatio="none"
        className="absolute inset-x-0 top-5 bottom-1 w-full h-[calc(100%-22px)] pointer-events-none px-1"
      >
        {slice.map((peak, idx) => {
          const h = Math.max(2, peak * 34);
          const y = 20 - h / 2;
          return (
            <rect
              key={idx}
              x={idx * barW + barW * 0.12}
              y={y}
              width={Math.max(0.3, barW * 0.72)}
              height={h}
              rx={0.2}
              fill={color}
              fillOpacity={0.85}
            />
          );
        })}
      </svg>
    );
  };

  const renderLoopDividers = (clip: MidiClip) => {
    const totalClipBeats = getClipTotalBeats(clip);
    const patternLen = Math.max(0.25, clip.lengthBeats);
    if (totalClipBeats <= patternLen + 0.01) return null;

    const dividers: React.ReactNode[] = [];
    for (let offset = patternLen; offset < totalClipBeats - 0.01; offset += patternLen) {
      const leftPx = offset * beatWidth;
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
        <div
          className="absolute top-5 bottom-0 right-0 bg-black/20 pointer-events-none"
          style={{ left: patternLen * beatWidth }}
        />
        {dividers}
      </>
    );
  };

  const barsArray = Array.from({ length: totalBars }, (_, i) => i + 1);
  const zoomPct = Math.round((beatWidth / DEFAULT_BEAT_WIDTH) * 100);

  return (
    <section className="flex-1 min-h-0 flex bg-[#111317] select-none overflow-hidden">
      {/* Left Track Layout Sidebar */}
      <aside
        className="shrink-0 bg-[#181B21] border-r border-[#2B303A] flex flex-col min-h-0 relative"
        style={{ width: SIDEBAR_WIDTH }}
      >
        {/* Track Column Header with "+" Button & Zoom Readout */}
        <div className="h-9 shrink-0 px-3 border-b border-[#2B303A] flex items-center justify-between gap-2 relative">
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-xs font-medium text-[#8E96A4] truncate">
              Tracks {tracks.length > 0 ? `· ${tracks.length}` : ''}
            </span>
            <button
              type="button"
              onClick={() => {
                const anyOpen = tracks.some((t) => t.automation?.isOpen);
                tracks.forEach((t) => {
                  if ((anyOpen && t.automation?.isOpen) || (!anyOpen && !t.automation?.isOpen)) {
                    onToggleTrackAutomation?.(t.id);
                  }
                });
              }}
              className={`text-[10px] font-semibold px-1.5 py-0.5 rounded transition-colors flex items-center gap-1 ${
                tracks.some((t) => t.automation?.isOpen)
                  ? 'bg-[#E88D3F] text-[#111317]'
                  : 'text-[#8E96A4] hover:text-[#ECEEF2] bg-[#111317] border border-[#2B303A]'
              }`}
              title="Toggle all track automation lanes"
            >
              <Play className="w-2 h-2 fill-current" />
              <span>Auto</span>
            </button>
          </div>
          <div className="flex items-center gap-1.5">
            {zoomPct !== 100 && (
              <button
                type="button"
                onClick={() => setBeatWidth(DEFAULT_BEAT_WIDTH)}
                className="text-[10px] font-mono text-[#8E96A4] hover:text-[#ECEEF2] px-1.5 py-0.5 rounded bg-[#111317] border border-[#2B303A]"
                title="Reset timeline zoom (Ctrl + Scroll)"
              >
                {zoomPct}%
              </button>
            )}
            <button
              type="button"
              onClick={() => setAddMenuOpen((prev) => !prev)}
              className="w-6 h-6 rounded-md bg-[#232832] border border-[#343A47] text-[#ECEEF2] hover:bg-[#E88D3F] hover:border-[#E88D3F] hover:text-[#111317] flex items-center justify-center transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#E88D3F]"
              title="Add Instrument, Sound Track, or VST"
              aria-label="Add track"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
          </div>

          <AddTrackMenu
            isOpen={addMenuOpen}
            onClose={() => setAddMenuOpen(false)}
            vstLibrary={vstLibrary}
            onAddInstrument={onAddInstrumentTrack}
            onAddDompicWave={onAddDompicWaveTrack}
            onAddSamplerTrack={onAddSamplerTrack}
            onAddSoundTrack={onAddSoundTrack}
            onOpenAddVstModal={onOpenAddVstModal}
            onAddExistingVst={onAddExistingVstTrack}
            onRemoveVst={onRemoveVstFromLibrary}
          />
        </div>

        {/* Track Headers List */}
        <div
          ref={trackListScrollRef}
          data-drop-new="true"
          data-drop-surface="header-new"
          onScroll={(e) => {
            if (timelineScrollRef.current && Math.abs(timelineScrollRef.current.scrollTop - e.currentTarget.scrollTop) > 1) {
              timelineScrollRef.current.scrollTop = e.currentTarget.scrollTop;
            }
          }}
          onDragOver={(e) => {
            if (hasAudioDrag(e)) {
              e.preventDefault();
              e.dataTransfer.dropEffect = 'copy';
              setDropTargetId('new');
            }
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null) && dropTargetId === 'new') {
              setDropTargetId(null);
            }
          }}
          onDrop={(e) => {
            if (hasAudioDrag(e)) {
              void handleDropAudio(e, null, { forceZeroBeat: true });
            }
          }}
          className="flex-1 overflow-y-auto daw-scroll"
        >
          {tracks.length === 0 ? (
            <div
              className={`px-4 py-10 text-center min-h-full transition-colors ${
                activeDropTargetId === 'new' ? 'bg-[#4FA686]/10 ring-1 ring-inset ring-[#4FA686]/50' : ''
              }`}
            >
              <p className="text-xs text-[#8E96A4] leading-relaxed">
                No tracks yet. Click <span className="text-[#ECEEF2] font-medium">+</span> above to add an Instrument, Sound Track, or VST3 plugin.
              </p>
            </div>
          ) : (
            <div ref={trackHeadersInnerRef} className="relative divide-y divide-[#2B303A]">
              {tracks.map((track) => {
                const isSelected = track.id === selectedTrackId;
                const isHeaderDropTarget = activeDropTargetId === track.id;
                const isFxDropTarget = fxDropTargetId === track.id;
                const fxCount = track.fx?.chain?.length ?? 0;
                const isEffectsOpenForTrack = activeEffectsTrackId === track.id;
                const hasVolMod =
                  Boolean(track.sidechain?.sourceTrackId) ||
                  (track.automation?.lanes?.['volume']?.length ?? 0) > 0;
                const isSidechainSource = sidechainSourceSet.has(track.id);

                return (
                <div
                  key={track.id}
                  data-drop-track-id={track.id}
                  data-drop-track-kind={track.kind}
                  data-drop-track-name={track.name}
                  data-drop-surface="header"
                  onClick={() => onSelectTrack(track.id)}
                  onDragOver={(e) => {
                    if (hasFxDrag(e)) {
                      if (draggingFxSource && draggingFxSource.sourceTrackId === track.id) return;
                      e.preventDefault();
                      e.stopPropagation();
                      e.dataTransfer.dropEffect = 'copy';
                      setFxDropTargetId(track.id);
                      return;
                    }
                    if (hasAudioDrag(e)) {
                      e.preventDefault();
                      e.stopPropagation();
                      e.dataTransfer.dropEffect = 'copy';
                      setDropTargetId(track.kind === 'audio' ? track.id : 'new');
                    }
                  }}
                  onDragLeave={() => {
                    if (fxDropTargetId === track.id) setFxDropTargetId(null);
                    if (dropTargetId === track.id) setDropTargetId(null);
                  }}
                  onDrop={(e) => {
                    if (hasFxDrag(e)) {
                      e.preventDefault();
                      e.stopPropagation();
                      setFxDropTargetId(null);
                      const chainRaw = e.dataTransfer.getData(TRACK_FX_MIME_CHAIN);
                      const singleRaw = e.dataTransfer.getData(TRACK_FX_MIME_SINGLE);
                      let sourceTrackId = draggingFxSource?.sourceTrackId ?? '';
                      let singleFxId: TrackFxId | undefined = draggingFxSource?.fxId;

                      if (singleRaw) {
                        try {
                          const parsed = JSON.parse(singleRaw) as { sourceTrackId: string; fxId: TrackFxId };
                          sourceTrackId = parsed.sourceTrackId;
                          singleFxId = parsed.fxId;
                        } catch {
                          // Fallback to draggingFxSource
                        }
                      } else if (chainRaw) {
                        try {
                          const parsed = JSON.parse(chainRaw) as { sourceTrackId: string };
                          sourceTrackId = parsed.sourceTrackId;
                          singleFxId = undefined;
                        } catch {
                          // Fallback
                        }
                      }

                      if (sourceTrackId && sourceTrackId !== track.id) {
                        onCloneTrackFx(sourceTrackId, track.id, singleFxId);
                      }
                      return;
                    }
                    if (hasAudioDrag(e)) {
                      void handleDropAudio(e, track.id, { forceZeroBeat: true });
                    }
                  }}
                  className={`px-3 py-2 flex items-stretch gap-2 transition-colors cursor-pointer group ${
                    isFxDropTarget
                      ? 'bg-[#E88D3F]/20 ring-1 ring-inset ring-[#E88D3F]'
                      : isHeaderDropTarget
                      ? 'bg-[#4FA686]/20 ring-1 ring-inset ring-[#4FA686]/80'
                      : isSelected
                      ? 'bg-[#222731]'
                      : 'bg-[#181B21] hover:bg-[#1D2129]'
                  }`}
                  style={{ height: TRACK_HEIGHT }}
                >
                  {/* Left micro-column: Track Open/Icon button on top + Sparkles FX button directly underneath */}
                  <div className="flex flex-col items-center justify-between shrink-0 py-0.5">
                    {track.kind === 'instrument' ? (
                      <div className="w-5 h-5 flex items-center justify-center">
                        <Piano className="w-3.5 h-3.5 text-[#8E96A4]" />
                      </div>
                    ) : track.kind === 'dompicwave' ? (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onSelectTrack(track.id);
                          onOpenDompicWave?.(track.id);
                        }}
                        className="relative flex items-center justify-center w-5 h-5 rounded hover:bg-[#111317] shrink-0 transition-colors"
                        title="Open DompicWAVE Synth"
                        aria-label="Open DompicWAVE Synth"
                      >
                        <Waves className="w-3.5 h-3.5 text-[#EF4444]" />
                      </button>
                    ) : track.kind === 'sampler' ? (
                      <div className="w-5 h-5 flex items-center justify-center">
                        <LayoutGrid className="w-3.5 h-3.5 text-[#A76FF0]" />
                      </div>
                    ) : track.kind === 'audio' ? (
                      <div className="w-5 h-5 flex items-center justify-center">
                        <AudioWaveform className="w-3.5 h-3.5 text-[#4FA686]" />
                      </div>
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

                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onOpenTrackEffects(track.id);
                      }}
                      className={`relative flex items-center justify-center w-5 h-5 rounded transition-colors ${
                        isEffectsOpenForTrack
                          ? 'bg-[#E88D3F]/25 text-[#E88D3F] ring-1 ring-[#E88D3F]/60'
                          : fxCount > 0
                          ? 'bg-[#111317] text-[#E88D3F] hover:bg-[#232834]'
                          : 'text-[#8E96A4] hover:text-[#E88D3F] hover:bg-[#111317]'
                      }`}
                      title={
                        fxCount > 0
                          ? `Open Track Effects (${fxCount} active)`
                          : 'Open Track Effects'
                      }
                      aria-label={`Open Track Effects for ${track.name}`}
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      {fxCount > 0 && (
                        <span className="absolute -top-0.5 -right-0.5 w-1.5 h-1.5 rounded-full bg-[#E88D3F]" />
                      )}
                    </button>
                  </div>

                  {/* Right column: Row 1 (color + name + automation play button + delete) & Row 2 (M / S / Cable / Volume) */}
                  <div className="flex-1 min-w-0 flex flex-col justify-between">
                    <div className="flex items-center justify-between gap-1.5 min-w-0">
                      <div className="flex items-center gap-1.5 min-w-0 flex-1">
                        <span
                          className="w-2.5 h-2.5 rounded-[3px] shrink-0"
                          style={{ backgroundColor: track.color }}
                          aria-hidden="true"
                        />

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

                        {/* User Request: A new button to the right of the title. It should look like a play button pekande to the right. When opening it, the tracks change into a automation section */}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onToggleTrackAutomation?.(track.id);
                          }}
                          className={`w-4 h-4 rounded flex items-center justify-center transition-colors shrink-0 ml-0.5 ${
                            track.automation?.isOpen
                              ? 'bg-[#E88D3F] text-[#111317] ring-1 ring-[#E88D3F]'
                              : 'text-[#8E96A4] hover:text-[#ECEEF2] hover:bg-[#111317]'
                          }`}
                          title={
                            track.automation?.isOpen
                              ? 'Close track automation lane'
                              : 'Open track automation lane (points & curves for volume & effects)'
                          }
                          aria-label={`Toggle automation for ${track.name}`}
                        >
                          <Play className="w-2.5 h-2.5 fill-current" />
                        </button>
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

                    {/* Row 2: Mute / Solo / Sidechain Cable / Volume */}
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

                      <div className="flex items-center gap-1 flex-1 min-w-0 justify-end" onClick={(e) => e.stopPropagation()}>
                        {/* User Request: cable button to the left of the volume sign. Drag a cable from one track to another to sidechain duck it */}
                        <button
                          type="button"
                          data-cable-track-id={track.id}
                          onMouseDown={(e) => {
                            e.stopPropagation();
                            const rect = e.currentTarget.getBoundingClientRect();
                            setCableDrag({
                              sourceTrackId: track.id,
                              startX: rect.left + rect.width / 2,
                              startY: rect.top + rect.height / 2,
                              currentX: e.clientX,
                              currentY: e.clientY,
                            });
                          }}
                          onClick={(e) => {
                            e.stopPropagation();
                            if (track.sidechain?.sourceTrackId) {
                              onDisconnectSidechain?.(track.id);
                            }
                          }}
                          className={`w-4 h-4 rounded flex items-center justify-center transition-all shrink-0 relative z-30 ${
                            track.sidechain?.sourceTrackId
                              ? 'bg-[#38BDF8] text-[#111317] ring-1 ring-[#38BDF8] shadow-[0_0_8px_rgba(56,189,248,0.45)]'
                              : isSidechainSource
                              ? 'bg-[#0C2A3A] text-[#38BDF8] ring-1 ring-[#38BDF8]/80'
                              : cableDrag?.sourceTrackId === track.id
                              ? 'bg-[#E88D3F] text-[#111317] ring-2 ring-[#E88D3F] animate-pulse'
                              : cableHoverTrackId === track.id
                              ? 'bg-[#38BDF8]/40 text-[#38BDF8] ring-2 ring-[#38BDF8] scale-110'
                              : 'text-[#8E96A4] hover:text-[#38BDF8] hover:bg-[#111317]'
                          }`}
                          title={
                            track.sidechain?.sourceTrackId
                              ? `Sidechained to "${tracks.find((t) => t.id === track.sidechain?.sourceTrackId)?.name || 'Source'}". Click to disconnect, or drag cable to reconnect.`
                              : isSidechainSource
                              ? 'Sending sidechain trigger to another track. Drag to also duck this track from another.'
                              : 'Sidechain Cable: Drag cable to another track so this track ducks when the other plays!'
                          }
                          aria-label={`Sidechain cable for ${track.name}`}
                        >
                          <Zap className="w-2.5 h-2.5 fill-current" />
                        </button>

                        {track.muted ? (
                          <VolumeX className="w-3 h-3 text-[#8E96A4] shrink-0" />
                        ) : (
                          <Volume2 className="w-3 h-3 text-[#8E96A4] shrink-0" />
                        )}
                        <div className="relative flex items-center w-16 h-5 shrink-0">
                          <input
                            type="range"
                            min={0}
                            max={1}
                            step={0.01}
                            value={track.volume}
                            onChange={(e) => onUpdateTrack(track.id, { volume: Number(e.target.value) })}
                            className="studio-slider w-16 relative z-10"
                            aria-label={`${track.name} volume`}
                          />
                          {hasVolMod && (
                            <>
                              {/* Blue delta band showing how far volume is pulled down/up from base slider */}
                              <div
                                ref={(el) => {
                                  volBandRefs.current[track.id] = el;
                                }}
                                className="absolute top-1/2 -translate-y-1/2 h-[4px] rounded-full bg-[#38BDF8]/45 pointer-events-none z-20"
                                style={{
                                  left: `calc(6px + (100% - 12px) * ${track.volume})`,
                                  width: '0px',
                                  opacity: 0,
                                }}
                              />
                              {/* Live blue modulation fill line */}
                              <div
                                ref={(el) => {
                                  volFillRefs.current[track.id] = el;
                                }}
                                className="absolute left-0 top-1/2 -translate-y-1/2 h-[3px] rounded-full bg-[#38BDF8] shadow-[0_0_5px_rgba(56,189,248,0.65)] pointer-events-none z-20"
                                style={{
                                  width: `calc(6px + (100% - 12px) * ${track.volume})`,
                                }}
                              />
                              {/* Live vertical blue indicator marker tracking real-time volume/ducking */}
                              <div
                                ref={(el) => {
                                  volMarkerRefs.current[track.id] = el;
                                }}
                                className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-[3px] h-[12px] rounded-full bg-[#7DD3FC] border border-[#0B1220] shadow-[0_0_7px_rgba(56,189,248,0.95)] pointer-events-none z-30"
                                style={{
                                  left: `calc(6px + (100% - 12px) * ${track.volume})`,
                                }}
                              />
                            </>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              );
              })}

              {/* Persistent Sidechain Patch Cables (stays visible while connected & scrolls locked to track headers) */}
              {sidechainCables.length > 0 && (
                <svg className="absolute inset-0 w-full h-full pointer-events-none z-20 overflow-visible">
                  <defs>
                    <filter id="persistentCableGlow" x="-40%" y="-40%" width="180%" height="180%">
                      <feGaussianBlur stdDeviation="2.5" result="blur" />
                      <feMerge>
                        <feMergeNode in="blur" />
                        <feMergeNode in="SourceGraphic" />
                      </feMerge>
                    </filter>
                  </defs>
                  {sidechainCables.map((cable, idx) => {
                    const src = jackCoords[cable.sourceTrackId];
                    const dst = jackCoords[cable.duckedTrackId];
                    if (!src || !dst) return null;

                    const dy = dst.y - src.y;
                    const arch = Math.min(34, 18 + Math.abs(dy) * 0.06 + (idx % 3) * 6);
                    const cpX = Math.max(96, Math.min(src.x, dst.x) - arch);
                    const cy1 = src.y + dy * 0.18;
                    const cy2 = dst.y - dy * 0.18;
                    const d = `M ${src.x} ${src.y} C ${cpX} ${cy1}, ${cpX} ${cy2}, ${dst.x} ${dst.y}`;
                    const midX = 0.125 * (src.x + dst.x) + 0.75 * cpX;
                    const midY = 0.5 * (src.y + dst.y);

                    return (
                      <g key={`${cable.duckedTrackId}<-${cable.sourceTrackId}`}>
                        {/* Outer live glow halo (pulses brighter on source audio hits) */}
                        <path
                          ref={(el) => {
                            cableGlowRefs.current[cable.duckedTrackId] = el;
                          }}
                          d={d}
                          fill="none"
                          stroke="#38BDF8"
                          strokeWidth="4.5"
                          strokeLinecap="round"
                          opacity="0.22"
                          filter="url(#persistentCableGlow)"
                        />
                        {/* Dark backing border for clean separation over track headers */}
                        <path
                          d={d}
                          fill="none"
                          stroke="#0D1015"
                          strokeWidth="4.2"
                          strokeLinecap="round"
                          opacity="0.85"
                        />
                        {/* Persistent sky-blue patch cable */}
                        <path
                          d={d}
                          fill="none"
                          stroke="#38BDF8"
                          strokeWidth="2.1"
                          strokeLinecap="round"
                          opacity="0.9"
                        />
                        {/* Bright inner signal pulse line */}
                        <path
                          ref={(el) => {
                            cablePulseRefs.current[cable.duckedTrackId] = el;
                          }}
                          d={d}
                          fill="none"
                          stroke="#E0F2FE"
                          strokeWidth="1.2"
                          strokeLinecap="round"
                          opacity="0.35"
                        />
                        {/* Midpoint live signal bead */}
                        <circle
                          ref={(el) => {
                            cableDotRefs.current[cable.duckedTrackId] = el;
                          }}
                          cx={midX}
                          cy={midY}
                          r="2.4"
                          fill="#7DD3FC"
                          stroke="#0D1015"
                          strokeWidth="0.9"
                          opacity="0.45"
                        />
                        {/* Source jack ring (trigger emitter) */}
                        <circle
                          cx={src.x}
                          cy={src.y}
                          r="3.2"
                          fill="#0C2A3A"
                          stroke="#38BDF8"
                          strokeWidth="1.4"
                        />
                        {/* Ducked track jack plug */}
                        <circle
                          cx={dst.x}
                          cy={dst.y}
                          r="3.2"
                          fill="#38BDF8"
                          stroke="#0D1015"
                          strokeWidth="1.2"
                        />
                      </g>
                    );
                  })}
                </svg>
              )}
            </div>
          )}
        </div>
      </aside>

      {/* Right Arrangement Timeline Canvas (supports Ctrl+Scroll zoom & middle-mouse pan) */}
      <div
        ref={timelineScrollRef}
        data-drop-new="true"
        data-drop-surface="timeline-bg"
        data-beat-width={beatWidth}
        data-snap-beats={snapBeats}
        onPointerDown={handleTimelinePointerDown}
        onAuxClick={(e) => {
          if (e.button === 1) e.preventDefault();
        }}
        onScroll={(e) => {
          if (trackListScrollRef.current && Math.abs(trackListScrollRef.current.scrollTop - e.currentTarget.scrollTop) > 1) {
            trackListScrollRef.current.scrollTop = e.currentTarget.scrollTop;
          }
        }}
        onDragOver={(e) => {
          if (hasAudioDrag(e)) {
            e.preventDefault();
            e.dataTransfer.dropEffect = 'copy';
            setDropTargetId('new');
          }
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null) && dropTargetId === 'new') {
            setDropTargetId(null);
          }
        }}
        onDrop={(e) => {
          if (hasAudioDrag(e)) {
            void handleDropAudio(e, null, { includeScrollLeft: true });
          }
        }}
        className={`flex-1 min-w-0 overflow-auto daw-scroll relative bg-[#111317] ${
          isPanning ? 'cursor-grabbing' : ''
        }`}
      >
        <div className="relative flex flex-col" style={{ width: Math.max(gridWidthPx, 960), minHeight: '100%' }}>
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
                style={{ width: BEATS_PER_BAR * beatWidth }}
              >
                <span className="font-mono text-[11px] font-medium text-[#8E96A4] tabular-nums">
                  {bar}
                </span>
                <div className="flex items-end w-full">
                  {[0, 1, 2, 3].map((b) => (
                    <div
                      key={b}
                      className={`h-1.5 ${b > 0 ? 'border-l border-[#2B303A]/80' : ''}`}
                      style={{ width: beatWidth }}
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
                  left: loopStartBeat * beatWidth,
                  width: Math.max(beatWidth, (loopEndBeat - loopStartBeat) * beatWidth),
                }}
              />
            )}
          </div>

          {/* Empty State when no tracks exist */}
          {tracks.length === 0 ? (
            <div
              data-drop-new="true"
              data-drop-surface="empty"
              onDragOver={(e) => {
                if (hasAudioDrag(e)) {
                  e.preventDefault();
                  e.stopPropagation();
                  setDropTargetId('new');
                }
              }}
              onDragLeave={() => setDropTargetId(null)}
              onDrop={(e) => void handleDropAudio(e, null, { forceZeroBeat: true })}
              className={`flex-1 min-h-[320px] flex flex-col items-center justify-center py-20 px-6 text-center transition-colors ${
                activeDropTargetId === 'new' ? 'bg-[#4FA686]/12 ring-2 ring-inset ring-[#4FA686]/70' : ''
              }`}
            >
              <h2 className="text-lg font-semibold text-[#ECEEF2] tracking-tight">
                Start your track scene
              </h2>
              <p className="text-sm text-[#8E96A4] mt-1.5 max-w-md leading-relaxed">
                Add a playable Instrument, a Sound Track (mic or .mp3/.wav/.ogg), or a VST3 plugin. Use{' '}
                <span className="text-[#C5CBD6]">Ctrl + Scroll</span> to zoom and <span className="text-[#C5CBD6]">Middle Mouse</span> to pan.
              </p>
              <div className="flex flex-wrap items-center justify-center gap-2.5 mt-5">
                <button
                  type="button"
                  onClick={onAddInstrumentTrack}
                  className="h-9 px-4 rounded-md bg-[#E88D3F] text-[#111317] text-xs font-semibold hover:bg-[#F09B52] flex items-center gap-1.5 transition-colors"
                >
                  <Piano className="w-3.5 h-3.5" />
                  <span>Add Instrument</span>
                </button>
                <button
                  type="button"
                  onClick={onAddSamplerTrack}
                  className="h-9 px-4 rounded-md bg-[#1E222A] border border-[#2B303A] text-[#ECEEF2] text-xs font-medium hover:bg-[#272C37] flex items-center gap-1.5 transition-colors"
                >
                  <LayoutGrid className="w-3.5 h-3.5 text-[#A76FF0]" />
                  <span>Add Sampler</span>
                </button>
                <button
                  type="button"
                  onClick={onAddSoundTrack}
                  className="h-9 px-4 rounded-md bg-[#1E222A] border border-[#2B303A] text-[#ECEEF2] text-xs font-medium hover:bg-[#272C37] flex items-center gap-1.5 transition-colors"
                >
                  <AudioWaveform className="w-3.5 h-3.5 text-[#4FA686]" />
                  <span>Add Sound Track</span>
                </button>
                <button
                  type="button"
                  onClick={onOpenAddVstModal}
                  className="h-9 px-4 rounded-md bg-[#1E222A] border border-[#2B303A] text-[#ECEEF2] text-xs font-medium hover:bg-[#272C37] flex items-center gap-1.5 transition-colors"
                >
                  <Plug className="w-3.5 h-3.5 text-[#4E8CC7]" />
                  <span>Add VST</span>
                </button>
              </div>
            </div>
          ) : (
            <div
              ref={lanesContainerRef}
              onPointerDown={(e) => {
                if (e.button !== 0 || !e.shiftKey) return;
                if ((e.target as HTMLElement).closest('[data-clip="true"]')) return;
                e.preventDefault();
                e.stopPropagation();
                const rect = e.currentTarget.getBoundingClientRect();
                const x = Math.max(0, Math.min(rect.width, e.clientX - rect.left));
                const y = Math.max(0, Math.min(rect.height, e.clientY - rect.top));
                setMarquee({ startX: x, startY: y, currentX: x, currentY: y });
                onSelectClips([]);
              }}
              className="relative"
              style={{ width: gridWidthPx }}
            >
              {/* Vertical Bar & Beat Gridlines */}
              <div className="absolute inset-0 pointer-events-none flex">
                {barsArray.map((bar) => (
                  <div
                    key={bar}
                    className="shrink-0 h-full border-r border-[#242933] flex"
                    style={{ width: BEATS_PER_BAR * beatWidth }}
                  >
                    {[0, 1, 2, 3].map((b) => (
                      <div
                        key={b}
                        className={`h-full ${b > 0 ? 'border-l border-[#1C2028]' : ''}`}
                        style={{ width: beatWidth }}
                      />
                    ))}
                  </div>
                ))}
              </div>

              {/* Track Lanes */}
              {tracks.map((track, trackIndex) => {
                const isSelectedTrack = track.id === selectedTrackId;
                const isDropTarget = activeDropTargetId === track.id;
                const isMidiHover = midiHoverTarget?.trackId === track.id;
                const isMidiBlocked = isMidiHover && midiHoverTarget.blocked;
                const audioClips = track.audioClips ?? [];

                return (
                  <div
                    key={track.id}
                    data-drop-track-id={track.id}
                    data-drop-track-kind={track.kind}
                    data-drop-track-name={track.name}
                    data-drop-surface="lane"
                    data-beat-width={beatWidth}
                    data-snap-beats={snapBeats}
                    onClick={(e) => {
                      if (!e.shiftKey) {
                        onSelectTrack(track.id);
                        onSelectClips([]);
                      }
                    }}
                    onDoubleClick={(e) => handleLaneDoubleClick(e, track)}
                    onDragOver={(e) => {
                      if (hasAudioDrag(e)) {
                        e.preventDefault();
                        e.stopPropagation();
                        e.dataTransfer.dropEffect = 'copy';
                        if (hasInternalAudioDrag(e)) {
                          setDropTargetId(track.kind === 'audio' ? track.id : 'new');
                        } else {
                          setDropTargetId(track.id);
                        }
                      }
                    }}
                    onDragLeave={() => {
                      if (dropTargetId === track.id) setDropTargetId(null);
                    }}
                    onDrop={(e) => {
                      if (hasAudioDrag(e)) {
                        void handleDropAudio(e, track.id);
                      }
                    }}
                    className={`relative border-b border-[#222731] transition-colors ${
                      isMidiBlocked
                        ? 'bg-[#DC2626]/12 ring-1 ring-inset ring-[#EF4444]/70 cursor-not-allowed'
                        : isMidiHover
                        ? 'bg-[#E88D3F]/12 ring-1 ring-inset ring-[#E88D3F]/70'
                        : isDropTarget
                        ? track.kind === 'audio'
                          ? 'bg-[#4FA686]/15 ring-1 ring-inset ring-[#4FA686]/70'
                          : 'bg-[#4E8CC7]/15 ring-1 ring-inset ring-[#4E8CC7]/70'
                        : isSelectedTrack
                        ? 'bg-[#171B22]/70'
                        : 'bg-transparent hover:bg-[#15181E]/50'
                    }`}
                    style={{ height: TRACK_HEIGHT, width: gridWidthPx }}
                    title={
                      track.kind === 'audio'
                        ? 'Drop an audio file here (.mp3, .wav, .ogg) or record mic in the Instrument tab'
                        : 'Double-click to create a 1-Bar MIDI zone · Drop a .mid file · Shift+drag to select multiple'
                    }
                  >
                    {track.automation?.isOpen ? (
                      <AutomationLane
                        track={track}
                        beatWidth={beatWidth}
                        snapBeats={snapBeats}
                        totalBeats={totalBeats}
                        playheadBeat={playheadBeat}
                        renderGhostClips={() => (
                          <div className="absolute inset-0 pointer-events-none opacity-20 overflow-hidden">
                            {track.clips.map((clip) => {
                              const totalClipBeats = getClipTotalBeats(clip);
                              const widthPx = Math.max(MIN_CLIP_BEATS * beatWidth, totalClipBeats * beatWidth);
                              return (
                                <div
                                  key={clip.id}
                                  className="absolute top-1 bottom-1 rounded border border-[#ECEEF2]/40 bg-black/40"
                                  style={{
                                    left: clip.startBeat * beatWidth,
                                    width: widthPx,
                                  }}
                                >
                                  {renderClipNotesPreview(clip, track.kind === 'sampler')}
                                </div>
                              );
                            })}
                            {track.audioClips?.map((clip) => (
                              <div
                                key={clip.id}
                                className="absolute top-1 bottom-1 rounded border border-[#ECEEF2]/40 bg-black/40"
                                style={{
                                  left: clip.startBeat * beatWidth,
                                  width: clip.lengthBeats * beatWidth,
                                }}
                              >
                                {renderAudioWaveform(clip, track.color)}
                              </div>
                            ))}
                          </div>
                        )}
                        onUpdatePoints={(targetId, pts) => {
                          onUpdateTrackAutomationPoints?.(track.id, targetId, pts);
                        }}
                        onSelectTarget={(targetId) => {
                          onSelectTrackAutomationTarget?.(track.id, targetId);
                        }}
                      />
                    ) : (
                      <>
                        {/* MIDI Clips */}
                        {track.clips.map((clip) => {
                      const isClipSelected = clip.id === selectedClipId || selectedClipIds.has(clip.id);
                      const totalClipBeats = getClipTotalBeats(clip);
                      const looped = isClipLooped(clip);
                      const widthPx = Math.max(MIN_CLIP_BEATS * beatWidth, totalClipBeats * beatWidth);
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
                            if (e.shiftKey) return;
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

                            let nextSelected: Set<string>;
                            if (e.shiftKey) {
                              nextSelected = new Set(selectedClipIds);
                              if (selectedClipId) nextSelected.add(selectedClipId);
                              if (nextSelected.has(clip.id)) {
                                nextSelected.delete(clip.id);
                              } else {
                                nextSelected.add(clip.id);
                              }
                              const arr = Array.from(nextSelected);
                              onSelectClips(arr, track.id, nextSelected.has(clip.id) ? clip.id : arr[0]);
                              return;
                            }

                            if (selectedClipIds.has(clip.id) && selectedClipIds.size > 1) {
                              nextSelected = selectedClipIds;
                            } else {
                              nextSelected = new Set([clip.id]);
                              onSelectClips([clip.id], track.id, clip.id);
                              onSelectClip(track.id, clip.id, false);
                            }

                            const groupItems: Array<{
                              sourceTrackId: string;
                              currentTrackId: string;
                              clipId: string;
                              origTrackIndex: number;
                              origStartBeat: number;
                            }> = [];
                            tracks.forEach((tr, idx) => {
                              if (tr.kind === 'audio') return;
                              for (const c of tr.clips) {
                                if (nextSelected.has(c.id)) {
                                  groupItems.push({
                                    sourceTrackId: tr.id,
                                    currentTrackId: tr.id,
                                    clipId: c.id,
                                    origTrackIndex: idx,
                                    origStartBeat: c.startBeat,
                                  });
                                }
                              }
                            });

                            setDragState({
                              type: 'move',
                              trackId: track.id,
                              clipId: clip.id,
                              startX: e.clientX,
                              startY: e.clientY,
                              origTrackIndex: trackIndex,
                              origStartBeat: clip.startBeat,
                              origLengthBeats: clip.lengthBeats,
                              origTotalBeats: totalClipBeats,
                              items:
                                groupItems.length > 0
                                  ? groupItems
                                  : [
                                      {
                                        sourceTrackId: track.id,
                                        currentTrackId: track.id,
                                        clipId: clip.id,
                                        origTrackIndex: trackIndex,
                                        origStartBeat: clip.startBeat,
                                      },
                                    ],
                            });
                          }}
                          className={`group/clip absolute top-1.5 bottom-1.5 rounded-[5px] overflow-hidden cursor-grab active:cursor-grabbing transition-shadow ${
                            isClipSelected
                              ? 'ring-2 ring-[#ECEEF2] shadow-lg z-10'
                              : 'ring-1 ring-black/40 hover:ring-[#ECEEF2]/60'
                          }`}
                          style={{
                            left: clip.startBeat * beatWidth,
                            width: widthPx,
                            backgroundColor: `${track.color}33`,
                          }}
                        >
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

                          {renderLoopDividers(clip)}
                          {renderClipNotesPreview(clip, track.kind === 'sampler')}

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
                              style={{ left: clip.lengthBeats * beatWidth }}
                              title="Drag to resize base MIDI zone length while keeping loop"
                            />
                          )}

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
                          />
                        </div>
                      );
                    })}

                    {/* Sound Track Audio Clips (.mp3, .wav, .ogg, mic recordings) */}
                    {audioClips.map((clip) => {
                      const widthPx = Math.max(18, clip.lengthBeats * beatWidth);
                      const maxLenBeats = Math.max(0.5, clip.durationSec * (bpm / 60));
                      const hint = dragHint?.clipId === clip.id ? dragHint.text : null;

                      return (
                        <div
                          key={clip.id}
                          data-clip="true"
                          onClick={(e) => {
                            e.stopPropagation();
                            onSelectTrack(track.id);
                          }}
                          onPointerDown={(e) => {
                            if (e.button !== 0) return;
                            if ((e.target as HTMLElement).closest('[data-resize], button')) return;
                            e.stopPropagation();
                            onSelectTrack(track.id);
                            setDragState({
                              type: 'audio-move',
                              trackId: track.id,
                              clipId: clip.id,
                              startX: e.clientX,
                              origStartBeat: clip.startBeat,
                            });
                          }}
                          className="group/clip absolute top-1.5 bottom-1.5 rounded-[5px] overflow-hidden cursor-grab active:cursor-grabbing ring-1 ring-black/40 hover:ring-[#ECEEF2]/70 transition-shadow"
                          style={{
                            left: clip.startBeat * beatWidth,
                            width: widthPx,
                            backgroundColor: `${track.color}26`,
                          }}
                        >
                          <div
                            className="h-5 px-2 flex items-center justify-between gap-1 text-[11px] font-medium text-[#111317] relative z-10"
                            style={{ backgroundColor: track.color }}
                          >
                            <span className="truncate leading-none">
                              {hint ?? `${clip.name} · ${formatAudioDuration(clip.durationSec)}`}
                            </span>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onDeleteAudioClip(track.id, clip.id);
                              }}
                              className="opacity-0 group-hover/clip:opacity-100 w-4 h-4 flex items-center justify-center rounded-sm hover:bg-black/20 transition-opacity shrink-0"
                              title="Delete audio clip"
                              aria-label="Delete audio clip"
                            >
                              <X className="w-2.5 h-2.5" />
                            </button>
                          </div>

                          {renderAudioWaveform(clip, track.color)}

                          {/* Right trim handle */}
                          <div
                            data-resize="audio-right"
                            onPointerDown={(e) => {
                              if (e.button !== 0) return;
                              e.stopPropagation();
                              setDragState({
                                type: 'audio-resize-right',
                                trackId: track.id,
                                clipId: clip.id,
                                startX: e.clientX,
                                origLengthBeats: clip.lengthBeats,
                                maxLengthBeats: maxLenBeats,
                              });
                            }}
                            className="absolute right-0 top-5 bottom-0 w-2.5 cursor-ew-resize hover:bg-[#ECEEF2]/35 transition-colors z-10"
                            title="Drag to trim audio clip"
                          />
                        </div>
                      );
                    })}
                      </>
                    )}
                  </div>
                );
              })}

              {/* Drop zone below existing tracks to create a new Sound Track */}
              <div
                data-drop-new="true"
                data-drop-surface="new-lane"
                data-beat-width={beatWidth}
                data-snap-beats={snapBeats}
                onDragOver={(e) => {
                  if (hasAudioDrag(e)) {
                    e.preventDefault();
                    e.stopPropagation();
                    setDropTargetId('new');
                  }
                }}
                onDragLeave={() => {
                  if (dropTargetId === 'new') setDropTargetId(null);
                }}
                onDrop={(e) => void handleDropAudio(e, null)}
                className={`min-h-[160px] px-4 flex items-center text-xs font-medium transition-colors ${
                  activeDropTargetId === 'new'
                    ? 'bg-[#4FA686]/15 border-b border-dashed border-[#4FA686] text-[#9BE2C6]'
                    : 'text-transparent'
                }`}
              >
                {activeDropTargetId === 'new' ? 'Drop audio (.mp3/.wav/.ogg) to create a new Sound Track (or .mid for MIDI)' : ''}
              </div>

              {/* Shift+Drag Selection Marquee across MIDI clips */}
              {marquee && (
                <div
                  className="absolute border border-[#E88D3F] bg-[#E88D3F]/15 pointer-events-none z-40 rounded-[2px]"
                  style={{
                    left: Math.min(marquee.startX, marquee.currentX),
                    top: Math.min(marquee.startY, marquee.currentY),
                    width: Math.abs(marquee.currentX - marquee.startX),
                    height: Math.abs(marquee.currentY - marquee.startY),
                  }}
                />
              )}
            </div>
          )}

          {/* Global Playhead Vertical Line */}
          <div
            className="absolute top-0 bottom-0 w-px bg-[#E88D3F] pointer-events-none z-30"
            style={{ left: playheadBeat * beatWidth }}
          >
            <div className="w-2.5 h-2.5 -ml-[4.5px] bg-[#E88D3F] rotate-45 -mt-1 rounded-[1px]" />
          </div>
        </div>
      </div>

      {/* Floating Sidechain Cable Overlay while user drags from one track's cable port to another */}
      {cableDrag && (
        <svg className="fixed inset-0 pointer-events-none z-50 w-screen h-screen">
          <defs>
            <filter id="cableGlow" x="-30%" y="-30%" width="160%" height="160%">
              <feGaussianBlur stdDeviation="3.5" result="blur" />
              <feMerge>
                <feMergeNode in="blur" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
          </defs>
          {(() => {
            const dx = cableDrag.currentX - cableDrag.startX;
            const dy = cableDrag.currentY - cableDrag.startY;
            const dist = Math.sqrt(dx * dx + dy * dy);
            const sag = Math.min(100, dist * 0.25 + 24);
            const cx1 = cableDrag.startX + dx * 0.25;
            const cy1 = cableDrag.startY + sag;
            const cx2 = cableDrag.currentX - dx * 0.25;
            const cy2 = cableDrag.currentY + sag;
            const d = `M ${cableDrag.startX} ${cableDrag.startY} C ${cx1} ${cy1}, ${cx2} ${cy2}, ${cableDrag.currentX} ${cableDrag.currentY}`;
            return (
              <g>
                <path
                  d={d}
                  fill="none"
                  stroke="#38BDF8"
                  strokeWidth="7"
                  opacity="0.35"
                  filter="url(#cableGlow)"
                />
                <path
                  d={d}
                  fill="none"
                  stroke="#38BDF8"
                  strokeWidth="3.5"
                  strokeLinecap="round"
                />
                {/* Jack connector plug at start */}
                <circle
                  cx={cableDrag.startX}
                  cy={cableDrag.startY}
                  r="5"
                  fill="#38BDF8"
                  stroke="#111317"
                  strokeWidth="1.5"
                />
                {/* Jack connector plug at mouse cursor */}
                <circle
                  cx={cableDrag.currentX}
                  cy={cableDrag.currentY}
                  r="6"
                  fill={cableHoverTrackId ? '#34D399' : '#38BDF8'}
                  stroke="#111317"
                  strokeWidth="2"
                />
              </g>
            );
          })()}
        </svg>
      )}
    </section>
  );
};
