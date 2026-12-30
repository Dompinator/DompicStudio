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
  Drum,
  ChevronDown,
  ChevronRight,
  Copy,
  GripVertical,
  Pencil,
  Layers,
} from 'lucide-react';
import {
  AudioClip,
  BEATS_PER_BAR,
  MIN_CLIP_BEATS,
  MidiClip,
  SAMPLER_BASE_PITCH,
  SAMPLER_PAD_COUNT,
  TRACK_COLORS,
  TRACK_FX_MIME_CHAIN,
  TRACK_FX_MIME_SINGLE,
  TRACK_VOLUME_DEFAULT,
  TRACK_VOLUME_FADER_ZERO_POS,
  Track,
  TrackFxId,
  VstPluginRef,
  clampTrackVolume,
  evaluateAudioFadeGain,
  formatTrackVolumeDb,
  getClipTotalBeats,
  isClipLooped,
  sliderToVolumeGain,
  volumeGainToSlider,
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
import { estimateSourceBpmFromDuration } from '../audio/timeStretch';
import {
  ImportedMidiClipData,
  isSupportedMidiFile,
  parseMidiFile,
} from '../utils/midiImport';
import { AddTrackMenu } from './AddTrackMenu';
import { DOMPIC_AUDIO_MIME } from './FileExplorerSidebar';
import { CatalogPluginItem } from '../utils/pluginCatalog';
import { AutomationLane } from './AutomationLane';

interface TrackTimelineSceneProps {
  tracks: Track[];
  selectedTrackId: string | null;
  selectedTrackIds?: Set<string>;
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
  onSelectTrack: (trackId: string, mods?: { shiftKey?: boolean; metaOrCtrl?: boolean }) => void;
  onSelectClip: (trackId: string, clipId: string, openMidi?: boolean) => void;
  onSelectClips: (clipIds: string[], primaryTrackId?: string, primaryClipId?: string) => void;
  onAddInstrumentTrack: () => void;
  onAddDompicWaveTrack: () => void;
  onAddDompicDrumsTrack: () => void;
  onAddSamplerTrack: () => void;
  onAddSoundTrack: () => void;
  onOpenAddVstModal: () => void;
  onAddExistingVstTrack: (plugin: VstPluginRef) => void;
  onRemoveVstFromLibrary: (pluginId: string) => void;
  pluginCatalog: CatalogPluginItem[];
  starredPluginIds: string[];
  onToggleStarPlugin: (id: string) => void;
  onSelectCatalogPlugin: (item: CatalogPluginItem) => void;
  onOpenMorePlugins: () => void;
  onRenameTrack: (trackId: string, name: string) => void;
  onUpdateTrack: (
    trackId: string,
    patch: Partial<
      Pick<Track, 'volume' | 'pan' | 'muted' | 'solo' | 'color' | 'groupParentId' | 'groupCollapsed'>
    >
  ) => void;
  onUpdateMultipleTracks?: (
    updates: Array<{
      trackId: string;
      patch: Partial<
        Pick<Track, 'volume' | 'pan' | 'muted' | 'solo' | 'color' | 'groupParentId' | 'groupCollapsed'>
      >;
    }>
  ) => void;
  onDuplicateTrack?: (trackId: string) => void;
  onDeleteTrack: (trackId: string) => void;
  onDeleteTracksBatch?: (trackIds: string[]) => void;
  onCreateClipAt: (trackId: string, startBeat: number) => void;
  onMoveClip: (trackId: string, clipId: string, newStartBeat: number, targetTrackId?: string) => void;
  onMoveMultipleClips: (
    moves: Array<{ sourceTrackId: string; clipId: string; targetTrackId: string; newStartBeat: number }>
  ) => void;
  onResizeClip: (trackId: string, clipId: string, newStartBeat: number, newLengthBeats: number, clearLoop?: boolean) => void;
  onResizeMultipleClips?: (
    updates: Array<{
      trackId: string;
      clipId: string;
      newStartBeat: number;
      newLengthBeats: number;
      clearLoop?: boolean;
    }>
  ) => void;
  onLoopResizeClip: (trackId: string, clipId: string, newLoopBeats: number) => void;
  onLoopResizeMultipleClips?: (
    updates: Array<{ trackId: string; clipId: string; newLoopBeats: number }>
  ) => void;
  onDeleteClip: (trackId: string, clipId: string) => void;
  onDeleteClipsBatch?: (clipIds: string[]) => void;
  onDropMidiClip: (targetTrackId: string | null, clipData: ImportedMidiClipData, startBeat: number) => void;
  onDropAudioItem: (trackId: string | null, item: ExplorerAudioItem, startBeat: number) => void;
  onMoveAudioClip: (trackId: string, clipId: string, newStartBeat: number) => void;
  onMoveMultipleAudioClips?: (
    moves: Array<{ trackId: string; clipId: string; newStartBeat: number }>
  ) => void;
  onResizeAudioClip: (trackId: string, clipId: string, newLengthBeats: number) => void;
  onResizeMultipleAudioClips?: (
    updates: Array<{ trackId: string; clipId: string; newLengthBeats: number }>
  ) => void;
  onUpdateAudioClip?: (trackId: string, clipId: string, patch: Partial<AudioClip>) => void;
  onUpdateMultipleAudioClips?: (
    updates: Array<{ trackId: string; clipId: string; patch: Partial<AudioClip> }>
  ) => void;
  onDeleteAudioClip: (trackId: string, clipId: string) => void;
  onCopySelectedClips?: () => void;
  onDuplicateSelectedClips?: () => void;
  onSeekBeat: (beat: number) => void;
  vstLoadStates?: Record<string, { status: 'loading' | 'loaded' | 'error'; error?: string }>;
  onOpenVstWindow?: (trackId: string) => void;
  onOpenDompicWave?: (trackId: string) => void;
  onOpenPluginWindow?: (trackId: string) => void;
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
  onUpdateSidechain?: (trackId: string, patch: Partial<{ amount: number; releaseMs: number }>) => void;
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
      items?: Array<{
        trackId: string;
        clipId: string;
        origStartBeat: number;
        origLengthBeats: number;
        origTotalBeats: number;
      }>;
    }
  | {
      type: 'resize-left';
      trackId: string;
      clipId: string;
      startX: number;
      origStartBeat: number;
      origLengthBeats: number;
      origTotalBeats: number;
      items?: Array<{
        trackId: string;
        clipId: string;
        origStartBeat: number;
        origLengthBeats: number;
      }>;
    }
  | {
      type: 'resize-loop';
      trackId: string;
      clipId: string;
      startX: number;
      origStartBeat: number;
      origLengthBeats: number;
      origTotalBeats: number;
      items?: Array<{
        trackId: string;
        clipId: string;
        origLengthBeats: number;
        origTotalBeats: number;
      }>;
    }
  | {
      type: 'audio-move';
      trackId: string;
      clipId: string;
      startX: number;
      origStartBeat: number;
      items?: Array<{
        trackId: string;
        clipId: string;
        origStartBeat: number;
      }>;
    }
  | {
      type: 'audio-resize-right';
      trackId: string;
      clipId: string;
      startX: number;
      origLengthBeats: number;
      maxLengthBeats: number;
      items?: Array<{
        trackId: string;
        clipId: string;
        origLengthBeats: number;
        maxLengthBeats: number;
      }>;
    }
  | {
      type: 'audio-resize-left';
      trackId: string;
      clipId: string;
      startX: number;
      origStartBeat: number;
      origLengthBeats: number;
      origOffsetSec: number;
      speed: number;
      maxExtendLeftBeats: number;
      items?: Array<{
        trackId: string;
        clipId: string;
        origStartBeat: number;
        origLengthBeats: number;
        origOffsetSec: number;
        speed: number;
        maxExtendLeftBeats: number;
      }>;
    }
  | {
      type: 'audio-fade-in';
      trackId: string;
      clipId: string;
      startX: number;
      origFadeBeats: number;
      clipLengthBeats: number;
      otherFadeBeats: number;
      items?: Array<{
        trackId: string;
        clipId: string;
        origFadeBeats: number;
        clipLengthBeats: number;
        otherFadeBeats: number;
      }>;
    }
  | {
      type: 'audio-fade-out';
      trackId: string;
      clipId: string;
      startX: number;
      origFadeBeats: number;
      clipLengthBeats: number;
      otherFadeBeats: number;
      items?: Array<{
        trackId: string;
        clipId: string;
        origFadeBeats: number;
        clipLengthBeats: number;
        otherFadeBeats: number;
      }>;
    }
  | {
      type: 'audio-fade-in-curve';
      trackId: string;
      clipId: string;
      startY: number;
      origCurve: number;
      items?: Array<{
        trackId: string;
        clipId: string;
        origCurve: number;
      }>;
    }
  | {
      type: 'audio-fade-out-curve';
      trackId: string;
      clipId: string;
      startY: number;
      origCurve: number;
      items?: Array<{
        trackId: string;
        clipId: string;
        origCurve: number;
      }>;
    };

const formatPanLabel = (pan: number): string => {
  const pct = Math.round(pan * 100);
  if (Math.abs(pct) <= 1) return 'C';
  return pct < 0 ? `${Math.abs(pct)}% L` : `${pct}% R`;
};

const formatSidechainDb = (amount: number): string => {
  const clamped = Math.max(0, Math.min(1, amount));
  if (clamped <= 0.005) return '0.0 dB';
  if (clamped >= 0.995) return '-∞ dB';
  const db = 20 * Math.log10(Math.max(0.0001, 1 - clamped));
  return `${db.toFixed(1)} dB`;
};

const polarPt = (cx: number, cy: number, r: number, angleDeg: number) => {
  const rad = ((angleDeg - 90) * Math.PI) / 180;
  return { x: cx + r * Math.cos(rad), y: cy + r * Math.sin(rad) };
};

const describeArc = (cx: number, cy: number, r: number, startAngle: number, endAngle: number) => {
  const s = Math.min(startAngle, endAngle);
  const e = Math.max(startAngle, endAngle);
  if (e - s < 0.5) return '';
  const start = polarPt(cx, cy, r, e);
  const end = polarPt(cx, cy, r, s);
  const large = e - s > 180 ? 1 : 0;
  return `M ${start.x.toFixed(2)} ${start.y.toFixed(2)} A ${r} ${r} 0 ${large} 0 ${end.x.toFixed(2)} ${end.y.toFixed(2)}`;
};

const PanKnob: React.FC<{
  value: number;
  trackName: string;
  onChange: (val: number) => void;
}> = ({ value, trackName, onChange }) => {
  const clamped = Math.max(-1, Math.min(1, value));
  const angle = clamped * 135;
  const cx = 10;
  const cy = 10;
  const r = 7.5;
  const arcPath = describeArc(cx, cy, r, 0, angle);
  const tip = polarPt(cx, cy, r - 1.5, angle);

  const handlePointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    e.preventDefault();
    const startY = e.clientY;
    const startVal = clamped;

    const onMove = (ev: PointerEvent) => {
      const dy = startY - ev.clientY;
      const sensitivity = ev.shiftKey ? 0.0025 : 0.009;
      const next = Math.max(-1, Math.min(1, startVal + dy * sensitivity));
      onChange(Math.abs(next) < 0.03 ? 0 : Number(next.toFixed(2)));
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  return (
    <button
      type="button"
      onPointerDown={handlePointerDown}
      onDoubleClick={(e) => {
        e.stopPropagation();
        onChange(0);
      }}
      className="w-5 h-5 flex items-center justify-center rounded-full hover:bg-[#111317] shrink-0 cursor-ns-resize transition-colors"
      title={`Pan: ${formatPanLabel(clamped)} (drag up/down · Shift for fine · double-click to center)`}
      aria-label={`${trackName} pan ${formatPanLabel(clamped)}`}
    >
      <svg viewBox="0 0 20 20" className="w-[18px] h-[18px]">
        <path d={describeArc(cx, cy, r, -135, 135)} fill="none" stroke="#2D333F" strokeWidth="1.8" strokeLinecap="round" />
        <circle cx={cx} cy={cy} r="5.6" fill="#14171D" stroke="#363D4B" strokeWidth="1" />
        {arcPath && (
          <path d={arcPath} fill="none" stroke="#38BDF8" strokeWidth="1.8" strokeLinecap="round" />
        )}
        <line
          x1={cx}
          y1={cy}
          x2={tip.x}
          y2={tip.y}
          stroke={Math.abs(clamped) < 0.02 ? '#C5CBD6' : '#7DD3FC'}
          strokeWidth="1.5"
          strokeLinecap="round"
        />
      </svg>
    </button>
  );
};

const AUDIO_BODY_HEIGHT = TRACK_HEIGHT - 12 - 20; // 44px waveform body height

const buildFadeCurvePath = (
  xStart: number,
  xEnd: number,
  curve: number,
  isFadeIn: boolean
): { line: string; shade: string; midX: number; midY: number } => {
  const steps = 18;
  const pts: Array<{ x: number; y: number }> = [];
  for (let i = 0; i <= steps; i++) {
    const u = i / steps;
    const t = isFadeIn ? u : 1 - u;
    const g = evaluateAudioFadeGain(t, curve);
    pts.push({
      x: xStart + (xEnd - xStart) * u,
      y: (1 - g) * AUDIO_BODY_HEIGHT,
    });
  }
  const line = pts
    .map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
    .join(' ');
  const shade = isFadeIn
    ? `M ${xStart.toFixed(1)} 0 L ${xEnd.toFixed(1)} 0 L ${pts
        .slice()
        .reverse()
        .map((p) => `${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
        .join(' L ')} Z`
    : `M ${xStart.toFixed(1)} 0 L ${xEnd.toFixed(1)} 0 L ${xEnd.toFixed(1)} ${AUDIO_BODY_HEIGHT} L ${pts
        .slice()
        .reverse()
        .map((p) => `${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
        .join(' L ')} Z`;
  const midX = (xStart + xEnd) * 0.5;
  const midY = (1 - evaluateAudioFadeGain(0.5, curve)) * AUDIO_BODY_HEIGHT;
  return { line, shade, midX, midY };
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
  onAddDompicDrumsTrack,
  onAddSamplerTrack,
  onAddSoundTrack,
  onOpenAddVstModal,
  onAddExistingVstTrack,
  onRemoveVstFromLibrary,
  pluginCatalog,
  starredPluginIds,
  onToggleStarPlugin,
  onSelectCatalogPlugin,
  onOpenMorePlugins,
  onRenameTrack,
  onUpdateTrack,
  onUpdateMultipleTracks,
  onDuplicateTrack,
  onDeleteTrack,
  onDeleteTracksBatch,
  onCreateClipAt,
  onMoveClip,
  onMoveMultipleClips,
  onResizeClip,
  onResizeMultipleClips,
  onLoopResizeClip,
  onLoopResizeMultipleClips,
  onDeleteClip,
  onDeleteClipsBatch,
  onDropMidiClip,
  onDropAudioItem,
  onMoveAudioClip,
  onMoveMultipleAudioClips,
  onResizeAudioClip,
  onResizeMultipleAudioClips,
  onUpdateAudioClip,
  onUpdateMultipleAudioClips,
  onDeleteAudioClip,
  onCopySelectedClips,
  onDuplicateSelectedClips,
  onSeekBeat,
  vstLoadStates,
  onOpenVstWindow,
  onOpenDompicWave,
  onOpenPluginWindow,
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
  onUpdateSidechain,
  selectedTrackIds,
}) => {
  const effectiveSelectedTrackIds = useMemo(() => {
    if (selectedTrackIds && selectedTrackIds.size > 0) return selectedTrackIds;
    return selectedTrackId ? new Set([selectedTrackId]) : new Set<string>();
  }, [selectedTrackIds, selectedTrackId]);

  const applyTrackUpdate = (
    track: Track,
    patch: Partial<
      Pick<Track, 'volume' | 'pan' | 'muted' | 'solo' | 'color' | 'groupParentId' | 'groupCollapsed'>
    >,
    options?: { absolutePan?: boolean; absoluteVolume?: boolean }
  ) => {
    if (
      (patch.muted !== undefined || patch.solo !== undefined || patch.volume !== undefined || patch.pan !== undefined) &&
      effectiveSelectedTrackIds.has(track.id) &&
      effectiveSelectedTrackIds.size > 1 &&
      onUpdateMultipleTracks
    ) {
      const updates: Array<{
        trackId: string;
        patch: Partial<
          Pick<Track, 'volume' | 'pan' | 'muted' | 'solo' | 'color' | 'groupParentId' | 'groupCollapsed'>
        >;
      }> = [];
      const volSliderDelta =
        patch.volume !== undefined
          ? volumeGainToSlider(patch.volume) - volumeGainToSlider(track.volume)
          : 0;
      const panDelta = patch.pan !== undefined ? patch.pan - (track.pan ?? 0) : 0;
      for (const tr of tracks) {
        if (!effectiveSelectedTrackIds.has(tr.id)) continue;
        const p: Partial<
          Pick<Track, 'volume' | 'pan' | 'muted' | 'solo' | 'color' | 'groupParentId' | 'groupCollapsed'>
        > = {};
        if (patch.muted !== undefined) p.muted = patch.muted;
        if (patch.solo !== undefined) p.solo = patch.solo;
        if (patch.volume !== undefined) {
          p.volume = options?.absoluteVolume
            ? clampTrackVolume(patch.volume)
            : Number(
                sliderToVolumeGain(volumeGainToSlider(tr.volume) + volSliderDelta).toFixed(4)
              );
        }
        if (patch.pan !== undefined) {
          p.pan = options?.absolutePan
            ? patch.pan
            : Math.max(-1, Math.min(1, Number(((tr.pan ?? 0) + panDelta).toFixed(2))));
        }
        updates.push({ trackId: tr.id, patch: p });
      }
      onUpdateMultipleTracks(updates);
      return;
    }
    onUpdateTrack(track.id, patch);
  };

  const applyAudioMenuUpdate = (
    sourceTrackId: string,
    sourceClipId: string,
    buildPatch: (clip: AudioClip) => Partial<AudioClip>
  ) => {
    if (selectedClipIds.has(sourceClipId) && selectedClipIds.size > 1 && onUpdateMultipleAudioClips) {
      const updates: Array<{ trackId: string; clipId: string; patch: Partial<AudioClip> }> = [];
      for (const tr of tracks) {
        for (const ac of tr.audioClips ?? []) {
          if (selectedClipIds.has(ac.id)) {
            updates.push({ trackId: tr.id, clipId: ac.id, patch: buildPatch(ac) });
          }
        }
      }
      if (updates.length > 0) {
        onUpdateMultipleAudioClips(updates);
        return;
      }
    }
    const tr = tracks.find((t) => t.id === sourceTrackId);
    const ac = tr?.audioClips?.find((c) => c.id === sourceClipId);
    if (ac) {
      onUpdateAudioClip?.(sourceTrackId, sourceClipId, buildPatch(ac));
    }
  };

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
  const [sidechainPopover, setSidechainPopover] = useState<{
    trackId: string;
    x: number;
    y: number;
  } | null>(null);
  const [audioClipMenu, setAudioClipMenu] = useState<{
    trackId: string;
    clipId: string;
    x: number;
    y: number;
  } | null>(null);
  const [trackContextMenu, setTrackContextMenu] = useState<{
    trackId: string;
    x: number;
    y: number;
  } | null>(null);
  const [groupingParentId, setGroupingParentId] = useState<string | null>(null);
  const [draggingGroupTrackId, setDraggingGroupTrackId] = useState<string | null>(null);
  const [groupDropHover, setGroupDropHover] = useState(false);
  const cableMovedRef = useRef(false);

  const trackById = useMemo(() => {
    const map = new Map<string, Track>();
    tracks.forEach((t) => map.set(t.id, t));
    return map;
  }, [tracks]);

  // Clear grouping mode if its anchor track was deleted
  useEffect(() => {
    if (groupingParentId && !trackById.has(groupingParentId)) {
      setGroupingParentId(null);
    }
  }, [groupingParentId, trackById]);

  const { childTracksByParent, visibleTracks } = useMemo(() => {
    const children = new Map<string, Track[]>();
    const topLevel: Track[] = [];
    for (const t of tracks) {
      const pid = t.groupParentId;
      if (pid && pid !== t.id && trackById.has(pid)) {
        const list = children.get(pid);
        if (list) list.push(t);
        else children.set(pid, [t]);
      } else {
        topLevel.push(t);
      }
    }
    const ordered: Track[] = [];
    for (const parent of topLevel) {
      ordered.push(parent);
      const kids = children.get(parent.id);
      if (kids && kids.length > 0 && (!parent.groupCollapsed || groupingParentId === parent.id)) {
        ordered.push(...kids);
      }
    }
    return { childTracksByParent: children, visibleTracks: ordered };
  }, [tracks, trackById, groupingParentId]);

  const assignTrackToGroup = (childId: string, parentId: string | null) => {
    const child = trackById.get(childId);
    if (!child) return;
    if (parentId === childId) return;
    if (parentId) {
      const parent = trackById.get(parentId);
      if (!parent) return;
      // Avoid nesting a parent that already has children
      const childKids = childTracksByParent.get(childId) ?? [];
      if (childKids.length > 0) return;
      onUpdateTrack(childId, { groupParentId: parentId });
      if (parent.groupCollapsed) {
        onUpdateTrack(parentId, { groupCollapsed: false });
      }
    } else {
      onUpdateTrack(childId, { groupParentId: null });
    }
  };

  // Close popovers & exit grouping mode on Escape or outside click
  useEffect(() => {
    if (!sidechainPopover && !audioClipMenu && !trackContextMenu && !groupingParentId) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSidechainPopover(null);
        setAudioClipMenu(null);
        setTrackContextMenu(null);
        setGroupingParentId(null);
        setDraggingGroupTrackId(null);
        setGroupDropHover(false);
      }
    };
    const handleDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('[data-floating-popover="true"]')) return;
      setSidechainPopover(null);
      setAudioClipMenu(null);
      setTrackContextMenu(null);
    };
    window.addEventListener('keydown', handleKey);
    window.addEventListener('mousedown', handleDown);
    return () => {
      window.removeEventListener('keydown', handleKey);
      window.removeEventListener('mousedown', handleDown);
    };
  }, [sidechainPopover, audioClipMenu, trackContextMenu, groupingParentId]);

  useEffect(() => {
    if (!cableDrag) return;

    const handleMouseMove = (e: MouseEvent) => {
      const dist = Math.hypot(e.clientX - cableDrag.startX, e.clientY - cableDrag.startY);
      if (dist >= 5) {
        cableMovedRef.current = true;
      }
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
      const didMove = cableMovedRef.current;
      const el = document.elementFromPoint(e.clientX, e.clientY);
      const trackRow = el?.closest('[data-drop-track-id]');
      const trId = trackRow?.getAttribute('data-drop-track-id');
      if (didMove && trId && trId !== cableDrag.sourceTrackId) {
        // Track A (cableDrag.sourceTrackId) is ducked by Track B (trId)
        onConnectSidechain?.(cableDrag.sourceTrackId, trId);
        setSidechainPopover(null);
      } else if (!didMove) {
        const srcTrack = tracksRef.current.find((t) => t.id === cableDrag.sourceTrackId);
        if (srcTrack?.sidechain?.sourceTrackId) {
          setAudioClipMenu(null);
          setSidechainPopover((cur) =>
            cur?.trackId === srcTrack.id
              ? null
              : {
                  trackId: srcTrack.id,
                  x: Math.max(8, Math.min(window.innerWidth - 236, cableDrag.startX - 24)),
                  y: Math.max(8, Math.min(window.innerHeight - 178, cableDrag.startY + 14)),
                }
          );
        }
      }
      cableMovedRef.current = false;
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

        const baseVol = clampTrackVolume(track.volume);
        const liveMod = audioEngine.getTrackModulatedVolume(track.id);
        const fallbackAuto = hasVolAuto ? evaluateAutomationCurve(volCurve, beat, baseVol) : baseVol;
        const modVol = clampTrackVolume(liveMod ?? fallbackAuto);
        const basePos = volumeGainToSlider(baseVol);
        const modPos = volumeGainToSlider(modVol);
        const duckDepth = Math.max(0, Math.min(1, 1 - audioEngine.getTrackDuckFactor(track.id)));

        const fillEl = volFillRefs.current[track.id];
        if (fillEl) {
          fillEl.style.width = `calc(6px + (100% - 12px) * ${modPos})`;
        }

        const markerEl = volMarkerRefs.current[track.id];
        if (markerEl) {
          markerEl.style.left = `calc(6px + (100% - 12px) * ${modPos})`;
          markerEl.style.opacity = Math.abs(modPos - basePos) > 0.015 || hasVolAuto || duckDepth > 0.02 ? '1' : '0.88';
        }

        const bandEl = volBandRefs.current[track.id];
        if (bandEl) {
          const lo = Math.min(basePos, modPos);
          const hi = Math.max(basePos, modPos);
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
  const isPanningRef = useRef(false);
  const userPanPauseUntilRef = useRef(0);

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
    userPanPauseUntilRef.current = 0;
    if (timelineScrollRef.current) {
      timelineScrollRef.current.scrollTo({ left: 0, behavior: 'smooth' });
    }
  }, [scrollResetToken]);

  // Gently keep playhead inside viewport during playback (paused while panning/scrolling manually)
  useEffect(() => {
    if (!isPlaying) return;
    if (isPanningRef.current || Date.now() < userPanPauseUntilRef.current) return;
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
      if (!e.ctrlKey && !e.metaKey) {
        // Pause auto-follow briefly when user scrolls manually during playback
        userPanPauseUntilRef.current = Date.now() + 4000;
        return;
      }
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

  // Middle mouse button panning (moves horizontally & vertically, even during playback)
  useEffect(() => {
    if (!isPanning) return;
    const handleMove = (e: PointerEvent) => {
      const p = panStateRef.current;
      const scroller = timelineScrollRef.current;
      if (!p || !scroller) return;
      userPanPauseUntilRef.current = Date.now() + 4000;
      scroller.scrollLeft = Math.max(0, p.origScrollLeft - (e.clientX - p.startX));
      scroller.scrollTop = Math.max(0, p.origScrollTop - (e.clientY - p.startY));
      if (trackListScrollRef.current) {
        trackListScrollRef.current.scrollTop = scroller.scrollTop;
      }
    };
    const handleUp = () => {
      panStateRef.current = null;
      isPanningRef.current = false;
      userPanPauseUntilRef.current = Date.now() + 4000;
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
      e.stopPropagation();
      const scroller = timelineScrollRef.current;
      if (!scroller) return;
      isPanningRef.current = true;
      userPanPauseUntilRef.current = Date.now() + 4000;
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
      const deltaPx = 'startX' in dragState ? e.clientX - dragState.startX : 0;
      const deltaBeatsRaw = deltaPx / beatWidth;
      const gridStep = snapBeats >= 4 ? 1 : snapBeats;

      if (dragState.type === 'move') {
        const deltaBeatsSnapped = snapBeat(deltaBeatsRaw, snapBeats);
        const rowDelta = Math.round((e.clientY - dragState.startY) / TRACK_HEIGHT);

        // Compute hovered track under pointer for visual allowed/blocked feedback
        const lanesRect = lanesContainerRef.current?.getBoundingClientRect();
        const hoverIdx = lanesRect
          ? Math.max(0, Math.min(visibleTracks.length - 1, Math.floor((e.clientY - lanesRect.top) / TRACK_HEIGHT)))
          : Math.max(0, Math.min(visibleTracks.length - 1, dragState.origTrackIndex + rowDelta));
        const hoveredTrack = visibleTracks[hoverIdx];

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
              const target = visibleTracks[idx];
              return Boolean(target && target.kind !== 'audio');
            });

          const appliedRowDelta = allTargetsValid ? rowDelta : 0;
          const nextMoves = dragState.items.map((it) => {
            const targetIdx = Math.max(0, Math.min(visibleTracks.length - 1, it.origTrackIndex + appliedRowDelta));
            const targetTrackId = visibleTracks[targetIdx]?.id ?? it.currentTrackId;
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
          const candidateIdx = Math.max(0, Math.min(visibleTracks.length - 1, dragState.origTrackIndex + rowDelta));
          const candidateTrack = visibleTracks[candidateIdx];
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
        const snappedAnchorLen = Math.max(MIN_CLIP_BEATS, snapBeat(baseForResize + deltaBeatsRaw, gridStep));
        const dLen = snappedAnchorLen - baseForResize;
        if (dragState.items && dragState.items.length > 1 && onResizeMultipleClips) {
          let clampedDelta = dLen;
          for (const it of dragState.items) {
            const itBase = dragState.clearLoop ? it.origTotalBeats : it.origLengthBeats;
            clampedDelta = Math.max(clampedDelta, MIN_CLIP_BEATS - itBase);
          }
          onResizeMultipleClips(
            dragState.items.map((it) => {
              const itBase = dragState.clearLoop ? it.origTotalBeats : it.origLengthBeats;
              return {
                trackId: it.trackId,
                clipId: it.clipId,
                newStartBeat: it.origStartBeat,
                newLengthBeats: Math.max(MIN_CLIP_BEATS, itBase + clampedDelta),
                clearLoop: dragState.clearLoop,
              };
            })
          );
          setDragHint({
            clipId: dragState.clipId,
            text: `${dragState.items.length} zones · ${formatBarLength(Math.max(MIN_CLIP_BEATS, baseForResize + clampedDelta))}`,
          });
        } else {
          onResizeClip(dragState.trackId, dragState.clipId, dragState.origStartBeat, snappedAnchorLen, dragState.clearLoop);
          setDragHint({
            clipId: dragState.clipId,
            text: `Zone: ${formatBarLength(snappedAnchorLen)}`,
          });
        }
      } else if (dragState.type === 'resize-loop') {
        const snappedAnchorTotal = Math.max(dragState.origLengthBeats, snapBeat(dragState.origTotalBeats + deltaBeatsRaw, gridStep));
        const dTotal = snappedAnchorTotal - dragState.origTotalBeats;
        if (dragState.items && dragState.items.length > 1 && onLoopResizeMultipleClips) {
          onLoopResizeMultipleClips(
            dragState.items.map((it) => ({
              trackId: it.trackId,
              clipId: it.clipId,
              newLoopBeats: Math.max(it.origLengthBeats, it.origTotalBeats + dTotal),
            }))
          );
          setDragHint({
            clipId: dragState.clipId,
            text: `Loop ${dragState.items.length} clips · ${formatBarLength(snappedAnchorTotal)}`,
          });
        } else {
          onLoopResizeClip(dragState.trackId, dragState.clipId, snappedAnchorTotal);
          const repeats = snappedAnchorTotal / Math.max(0.25, dragState.origLengthBeats);
          setDragHint({
            clipId: dragState.clipId,
            text:
              snappedAnchorTotal <= dragState.origLengthBeats + 0.01
                ? `No loop · ${formatBarLength(dragState.origLengthBeats)}`
                : `Loop ×${Number.isInteger(repeats) ? repeats : repeats.toFixed(1)} · ${formatBarLength(snappedAnchorTotal)}`,
          });
        }
      } else if (dragState.type === 'resize-left') {
        const origEnd = dragState.origStartBeat + dragState.origLengthBeats;
        const snappedAnchorStart = Math.max(
          0,
          Math.min(origEnd - MIN_CLIP_BEATS, snapBeat(dragState.origStartBeat + deltaBeatsRaw, gridStep))
        );
        const dStart = snappedAnchorStart - dragState.origStartBeat;
        if (dragState.items && dragState.items.length > 1 && onResizeMultipleClips) {
          let minD = -Infinity;
          let maxD = Infinity;
          for (const it of dragState.items) {
            minD = Math.max(minD, -it.origStartBeat);
            maxD = Math.min(maxD, it.origLengthBeats - MIN_CLIP_BEATS);
          }
          const clampedD = Math.max(minD, Math.min(maxD, dStart));
          onResizeMultipleClips(
            dragState.items.map((it) => ({
              trackId: it.trackId,
              clipId: it.clipId,
              newStartBeat: Math.max(0, it.origStartBeat + clampedD),
              newLengthBeats: Math.max(MIN_CLIP_BEATS, it.origLengthBeats - clampedD),
              clearLoop: false,
            }))
          );
          setDragHint({
            clipId: dragState.clipId,
            text: `${dragState.items.length} zones · ${formatBarLength(Math.max(MIN_CLIP_BEATS, dragState.origLengthBeats - clampedD))}`,
          });
        } else {
          const newLen = Math.max(MIN_CLIP_BEATS, origEnd - snappedAnchorStart);
          onResizeClip(dragState.trackId, dragState.clipId, snappedAnchorStart, newLen, false);
          setDragHint({ clipId: dragState.clipId, text: `Zone: ${formatBarLength(newLen)}` });
        }
      } else if (dragState.type === 'audio-move') {
        const snappedStart = Math.max(0, snapBeat(dragState.origStartBeat + deltaBeatsRaw, Math.min(1, snapBeats)));
        const dBeat = snappedStart - dragState.origStartBeat;
        if (dragState.items && dragState.items.length > 1 && onMoveMultipleAudioClips) {
          const minOrig = Math.min(...dragState.items.map((it) => it.origStartBeat));
          const applied = Math.max(-minOrig, dBeat);
          onMoveMultipleAudioClips(
            dragState.items.map((it) => ({
              trackId: it.trackId,
              clipId: it.clipId,
              newStartBeat: Math.max(0, it.origStartBeat + applied),
            }))
          );
          setDragHint({
            clipId: dragState.clipId,
            text: `${dragState.items.length} clips · Bar ${((dragState.origStartBeat + applied) / BEATS_PER_BAR + 1).toFixed(
              (dragState.origStartBeat + applied) % 4 === 0 ? 0 : 1
            )}`,
          });
        } else {
          onMoveAudioClip(dragState.trackId, dragState.clipId, snappedStart);
          setDragHint({
            clipId: dragState.clipId,
            text: `Bar ${(snappedStart / BEATS_PER_BAR + 1).toFixed(snappedStart % 4 === 0 ? 0 : 1)}`,
          });
        }
      } else if (dragState.type === 'audio-resize-right') {
        const rawLen = dragState.origLengthBeats + deltaBeatsRaw;
        const clamped = Math.max(0.5, Math.min(dragState.maxLengthBeats, rawLen));
        const snappedLen = Math.max(0.5, Math.min(dragState.maxLengthBeats, snapBeat(clamped, 0.25)));
        const dLen = snappedLen - dragState.origLengthBeats;
        if (dragState.items && dragState.items.length > 1 && onResizeMultipleAudioClips) {
          onResizeMultipleAudioClips(
            dragState.items.map((it) => ({
              trackId: it.trackId,
              clipId: it.clipId,
              newLengthBeats: Math.max(0.5, Math.min(it.maxLengthBeats, it.origLengthBeats + dLen)),
            }))
          );
          setDragHint({
            clipId: dragState.clipId,
            text: `${dragState.items.length} clips · ${formatBarLength(snappedLen)}`,
          });
        } else {
          onResizeAudioClip(dragState.trackId, dragState.clipId, snappedLen);
          setDragHint({
            clipId: dragState.clipId,
            text: `${formatBarLength(snappedLen)}`,
          });
        }
      } else if (dragState.type === 'audio-resize-left') {
        const secPerBeat = 60 / Math.max(40, bpm);
        const snappedStart = snapBeat(dragState.origStartBeat + deltaBeatsRaw, 0.25);
        let dBeat = snappedStart - dragState.origStartBeat;
        if (dragState.items && dragState.items.length > 1 && onUpdateMultipleAudioClips) {
          let minDelta = -Infinity;
          let maxDelta = Infinity;
          for (const it of dragState.items) {
            minDelta = Math.max(minDelta, -it.maxExtendLeftBeats);
            maxDelta = Math.min(maxDelta, it.origLengthBeats - 0.5);
          }
          dBeat = Math.max(minDelta, Math.min(maxDelta, dBeat));
          onUpdateMultipleAudioClips(
            dragState.items.map((it) => ({
              trackId: it.trackId,
              clipId: it.clipId,
              patch: {
                startBeat: Math.max(0, it.origStartBeat + dBeat),
                offsetSec: Math.max(0, it.origOffsetSec + dBeat * secPerBeat * it.speed),
                lengthBeats: Math.max(0.5, it.origLengthBeats - dBeat),
              },
            }))
          );
          setDragHint({
            clipId: dragState.clipId,
            text: `${dragState.items.length} clips · ${formatBarLength(Math.max(0.5, dragState.origLengthBeats - dBeat))}`,
          });
        } else {
          dBeat = Math.max(-dragState.maxExtendLeftBeats, Math.min(dragState.origLengthBeats - 0.5, dBeat));
          const nextStart = Math.max(0, dragState.origStartBeat + dBeat);
          const nextOffset = Math.max(0, dragState.origOffsetSec + dBeat * secPerBeat * dragState.speed);
          const nextLen = Math.max(0.5, dragState.origLengthBeats - dBeat);
          onUpdateAudioClip?.(dragState.trackId, dragState.clipId, {
            startBeat: nextStart,
            offsetSec: nextOffset,
            lengthBeats: nextLen,
          });
          setDragHint({
            clipId: dragState.clipId,
            text: `${formatBarLength(nextLen)}`,
          });
        }
      } else if (dragState.type === 'audio-fade-in') {
        const maxFade = Math.max(0, dragState.clipLengthBeats - dragState.otherFadeBeats);
        const rawFade = dragState.origFadeBeats + deltaBeatsRaw;
        const nextFade = Math.max(0, Math.min(maxFade, e.shiftKey ? rawFade : Math.round(rawFade * 8) / 8));
        const dFade = nextFade - dragState.origFadeBeats;
        if (dragState.items && dragState.items.length > 1 && onUpdateMultipleAudioClips) {
          onUpdateMultipleAudioClips(
            dragState.items.map((it) => {
              const itMax = Math.max(0, it.clipLengthBeats - it.otherFadeBeats);
              return {
                trackId: it.trackId,
                clipId: it.clipId,
                patch: { fadeInBeats: Math.max(0, Math.min(itMax, it.origFadeBeats + dFade)) },
              };
            })
          );
        } else {
          onUpdateAudioClip?.(dragState.trackId, dragState.clipId, { fadeInBeats: nextFade });
        }
        setDragHint({
          clipId: dragState.clipId,
          text: nextFade <= 0.01 ? 'Fade In: Off' : `Fade In: ${nextFade.toFixed(2)} b`,
        });
      } else if (dragState.type === 'audio-fade-out') {
        const maxFade = Math.max(0, dragState.clipLengthBeats - dragState.otherFadeBeats);
        const rawFade = dragState.origFadeBeats - deltaBeatsRaw;
        const nextFade = Math.max(0, Math.min(maxFade, e.shiftKey ? rawFade : Math.round(rawFade * 8) / 8));
        const dFade = nextFade - dragState.origFadeBeats;
        if (dragState.items && dragState.items.length > 1 && onUpdateMultipleAudioClips) {
          onUpdateMultipleAudioClips(
            dragState.items.map((it) => {
              const itMax = Math.max(0, it.clipLengthBeats - it.otherFadeBeats);
              return {
                trackId: it.trackId,
                clipId: it.clipId,
                patch: { fadeOutBeats: Math.max(0, Math.min(itMax, it.origFadeBeats + dFade)) },
              };
            })
          );
        } else {
          onUpdateAudioClip?.(dragState.trackId, dragState.clipId, { fadeOutBeats: nextFade });
        }
        setDragHint({
          clipId: dragState.clipId,
          text: nextFade <= 0.01 ? 'Fade Out: Off' : `Fade Out: ${nextFade.toFixed(2)} b`,
        });
      } else if (dragState.type === 'audio-fade-in-curve' || dragState.type === 'audio-fade-out-curve') {
        const dy = dragState.startY - e.clientY;
        const nextCurve = Math.max(-1, Math.min(1, dragState.origCurve + dy / 28));
        const rounded = Math.abs(nextCurve) < 0.04 ? 0 : Number(nextCurve.toFixed(2));
        const field = dragState.type === 'audio-fade-in-curve' ? 'fadeInCurve' : 'fadeOutCurve';
        if (dragState.items && dragState.items.length > 1 && onUpdateMultipleAudioClips) {
          onUpdateMultipleAudioClips(
            dragState.items.map((it) => ({
              trackId: it.trackId,
              clipId: it.clipId,
              patch: { [field]: rounded },
            }))
          );
        } else {
          onUpdateAudioClip?.(dragState.trackId, dragState.clipId, { [field]: rounded });
        }
        setDragHint({
          clipId: dragState.clipId,
          text: rounded === 0 ? 'Curve: Straight' : rounded > 0 ? `Curve: Smooth +${Math.round(rounded * 100)}%` : `Curve: Fast ${Math.round(rounded * 100)}%`,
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
    visibleTracks,
    onMoveClip,
    onMoveMultipleClips,
    onResizeClip,
    onResizeMultipleClips,
    onLoopResizeClip,
    onLoopResizeMultipleClips,
    onMoveAudioClip,
    onMoveMultipleAudioClips,
    onResizeAudioClip,
    onResizeMultipleAudioClips,
    onUpdateAudioClip,
    onUpdateMultipleAudioClips,
    bpm,
  ]);

  // Shift + mouse drag marquee box selection across tracks (selects multiple MIDI and Audio clips)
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

      visibleTracks.forEach((track, tIdx) => {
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
        for (const aClip of track.audioClips ?? []) {
          const left = aClip.startBeat * beatWidth;
          const right = left + Math.max(18, aClip.lengthBeats * beatWidth);
          if (right >= minX && left <= maxX) {
            matched.push(aClip.id);
            if (!primaryTrackId) {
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
  }, [marquee, visibleTracks, beatWidth, onSelectClips]);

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
        const noteEnd = note.startBeat + note.durationBeats;
        if (noteEnd <= 0.001 || note.startBeat >= patternLen - 0.001) return;
        const visStart = Math.max(0, note.startBeat);
        const visEnd = Math.min(patternLen, noteEnd);
        const absBeat = repOffset + visStart;
        if (absBeat >= totalClipBeats - 0.001) return;
        const dur = Math.max(0.05, Math.min(visEnd - visStart, totalClipBeats - absBeat));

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

  const getAudioClipSpeed = (clip: AudioClip) =>
    clip.bpmSync && clip.sourceBpm
      ? Math.max(0.25, Math.min(4, bpm / clip.sourceBpm))
      : Math.max(0.25, Math.min(4, clip.playbackRate ?? 1));

  const renderAudioWaveform = (clip: AudioClip, color: string) => {
    const peaks = clip.peaks.length > 0 ? clip.peaks : [0.2, 0.5, 0.3, 0.6];
    const speed = getAudioClipSpeed(clip);
    const safeDur = Math.max(0.01, clip.durationSec);
    const safeOffset = Math.max(0, Math.min(safeDur - 0.01, clip.offsetSec ?? 0));
    const visibleSec = Math.max(0.01, clip.lengthBeats * (60 / Math.max(40, bpm)) * speed);
    const startFrac = Math.max(0, Math.min(0.99, safeOffset / safeDur));
    const endFrac = Math.max(startFrac + 0.01, Math.min(1, (safeOffset + visibleSec) / safeDur));
    const startIdx = Math.max(0, Math.min(peaks.length - 1, Math.floor(startFrac * peaks.length)));
    const endIdx = Math.max(startIdx + 1, Math.min(peaks.length, Math.ceil(endFrac * peaks.length)));
    const slice = peaks.slice(startIdx, endIdx);
    const barW = 100 / Math.max(1, slice.length);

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
            <button
              type="button"
              onClick={() => {
                if (groupingParentId) {
                  setGroupingParentId(null);
                  setDraggingGroupTrackId(null);
                  setGroupDropHover(false);
                } else {
                  const targetId = selectedTrackId || visibleTracks[0]?.id || null;
                  if (targetId) {
                    const target = trackById.get(targetId);
                    const anchorId =
                      target?.groupParentId && trackById.has(target.groupParentId)
                        ? target.groupParentId
                        : targetId;
                    setGroupingParentId(anchorId);
                  }
                }
              }}
              disabled={tracks.length === 0}
              className={`text-[10px] font-bold px-1.5 py-0.5 rounded transition-colors flex items-center gap-1 disabled:opacity-40 ${
                groupingParentId
                  ? 'bg-[#4E8CC7] text-[#0B111A] ring-1 ring-[#7DD3FC]'
                  : 'text-[#8E96A4] hover:text-[#ECEEF2] bg-[#111317] border border-[#2B303A]'
              }`}
              title={
                groupingParentId
                  ? 'Exit Grouping Mode (Esc) — drag tracks onto the highlighted parent track'
                  : 'Enter Grouping Mode (G) — drag tracks under the selected track'
              }
            >
              <span>G</span>
              {groupingParentId && <span className="text-[9px] font-semibold">Done</span>}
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
              data-tutorial="add-track-btn"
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
            catalog={pluginCatalog}
            starredIds={starredPluginIds}
            onToggleStar={onToggleStarPlugin}
            onSelectCatalogItem={onSelectCatalogPlugin}
            onOpenMorePlugins={onOpenMorePlugins}
            onOpenAddVstModal={onOpenAddVstModal}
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
              {visibleTracks.map((track) => {
                const isPrimarySelected = track.id === selectedTrackId;
                const isMultiSelected = effectiveSelectedTrackIds.has(track.id);
                const isSelected = isPrimarySelected || isMultiSelected;
                const isHeaderDropTarget = activeDropTargetId === track.id;
                const isFxDropTarget = fxDropTargetId === track.id;
                const fxCount = track.fx?.chain?.length ?? 0;
                const isEffectsOpenForTrack = activeEffectsTrackId === track.id;
                const hasVolMod =
                  Boolean(track.sidechain?.sourceTrackId) ||
                  (track.automation?.lanes?.['volume']?.length ?? 0) > 0;
                const isSidechainSource = sidechainSourceSet.has(track.id);
                const childTracks = childTracksByParent.get(track.id) ?? [];
                const isGroupParent = childTracks.length > 0;
                const parentTrack =
                  track.groupParentId && track.groupParentId !== track.id
                    ? trackById.get(track.groupParentId) ?? null
                    : null;
                const isFxMergedIntoParent = Boolean(parentTrack?.mergeGroupEffects);
                const isGroupingAnchor = groupingParentId === track.id;
                const isChildOfGroupingAnchor = Boolean(groupingParentId && track.groupParentId === groupingParentId);
                const canDragIntoGroup = Boolean(
                  groupingParentId && groupingParentId !== track.id && !isGroupParent
                );
                const isGroupDropTarget = Boolean(
                  groupingParentId && isGroupingAnchor && groupDropHover && draggingGroupTrackId
                );

                return (
                <div
                  key={track.id}
                  data-drop-track-id={track.id}
                  data-drop-track-kind={track.kind}
                  data-drop-track-name={track.name}
                  data-drop-surface="header"
                  draggable={canDragIntoGroup}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    onSelectTrack(track.id);
                    const menuW = 224;
                    const menuH = 330;
                    setTrackContextMenu({
                      trackId: track.id,
                      x: Math.min(e.clientX, window.innerWidth - menuW - 8),
                      y: Math.min(e.clientY, window.innerHeight - menuH - 8),
                    });
                  }}
                  onClick={(e) =>
                    onSelectTrack(track.id, {
                      shiftKey: e.shiftKey,
                      metaOrCtrl: e.metaKey || e.ctrlKey,
                    })
                  }
                  onDragStart={(e) => {
                    if (!canDragIntoGroup) return;
                    e.stopPropagation();
                    setDraggingGroupTrackId(track.id);
                    e.dataTransfer.setData('application/x-dompic-group-track', track.id);
                    e.dataTransfer.effectAllowed = 'move';
                  }}
                  onDragEnd={() => {
                    setDraggingGroupTrackId(null);
                    setGroupDropHover(false);
                  }}
                  onDragOver={(e) => {
                    if (
                      groupingParentId &&
                      (e.dataTransfer.types.includes('application/x-dompic-group-track') || draggingGroupTrackId)
                    ) {
                      if (isGroupingAnchor || isChildOfGroupingAnchor) {
                        e.preventDefault();
                        e.stopPropagation();
                        e.dataTransfer.dropEffect = 'move';
                        if (!groupDropHover) setGroupDropHover(true);
                      }
                      return;
                    }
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
                    if (isGroupingAnchor && groupDropHover) setGroupDropHover(false);
                  }}
                  onDrop={(e) => {
                    const groupDragId =
                      e.dataTransfer.getData('application/x-dompic-group-track') || draggingGroupTrackId;
                    if (groupingParentId && groupDragId && (isGroupingAnchor || isChildOfGroupingAnchor)) {
                      e.preventDefault();
                      e.stopPropagation();
                      assignTrackToGroup(groupDragId, groupingParentId);
                      setDraggingGroupTrackId(null);
                      setGroupDropHover(false);
                      return;
                    }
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
                  className={`relative py-2 flex items-stretch gap-2 transition-colors group ${
                    parentTrack ? 'pl-5 pr-3' : 'px-3'
                  } ${
                    canDragIntoGroup ? 'cursor-grab active:cursor-grabbing' : 'cursor-pointer'
                  } ${
                    isGroupDropTarget
                      ? 'bg-[#4E8CC7]/30 ring-2 ring-inset ring-[#7DD3FC]'
                      : isGroupingAnchor
                      ? 'bg-[#4E8CC7]/16 ring-1 ring-inset ring-[#4E8CC7]'
                      : isFxDropTarget
                      ? 'bg-[#E88D3F]/20 ring-1 ring-inset ring-[#E88D3F]'
                      : isHeaderDropTarget
                      ? 'bg-[#4FA686]/20 ring-1 ring-inset ring-[#4FA686]/80'
                      : isSelected
                      ? effectiveSelectedTrackIds.size > 1 && isMultiSelected
                        ? 'bg-[#262C38] ring-1 ring-inset ring-[#E88D3F]/45'
                        : 'bg-[#222731]'
                      : 'bg-[#181B21] hover:bg-[#1D2129]'
                  }`}
                  style={{ height: TRACK_HEIGHT }}
                >
                  {parentTrack && (
                    <span
                      className="absolute left-2 top-0 bottom-0 w-1 rounded-full opacity-80"
                      style={{ backgroundColor: parentTrack.color }}
                      title={`Child of ${parentTrack.name}`}
                    />
                  )}
                  {canDragIntoGroup && (
                    <GripVertical className="w-3 h-3 text-[#64748B] self-center -ml-1 shrink-0" />
                  )}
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
                    ) : track.kind === 'dompicdrums' ? (
                      <div className="w-5 h-5 flex items-center justify-center" title="DompicDrums">
                        <Drum className="w-3.5 h-3.5 text-[#F97316]" />
                      </div>
                    ) : track.kind === 'sampler' ? (
                      <div className="w-5 h-5 flex items-center justify-center">
                        <LayoutGrid className="w-3.5 h-3.5 text-[#A76FF0]" />
                      </div>
                    ) : track.kind === 'audio' ? (
                      <div className="w-5 h-5 flex items-center justify-center">
                        <AudioWaveform className="w-3.5 h-3.5 text-[#4FA686]" />
                      </div>
                    ) : track.kind === 'plugin' ? (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onSelectTrack(track.id);
                          onOpenPluginWindow?.(track.id);
                        }}
                        className="relative flex items-center justify-center w-5 h-5 rounded hover:bg-[#111317] shrink-0 transition-colors"
                        title={`Open ${track.name} plugin window`}
                        aria-label={`Open ${track.name} plugin window`}
                      >
                        <Plug className="w-3.5 h-3.5" style={{ color: track.color }} />
                      </button>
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

                    {!isFxMergedIntoParent && (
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
                          track.mergeGroupEffects && isGroupParent
                            ? `Open Shared Group Effects (${fxCount} active · ${childTracks.length} child${childTracks.length === 1 ? '' : 'ren'})`
                            : fxCount > 0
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
                    )}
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

                        {/* Grouping Mode (G) button directly to the right of Automation */}
                        {!parentTrack && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setGroupingParentId((cur) => (cur === track.id ? null : track.id));
                              setDraggingGroupTrackId(null);
                              setGroupDropHover(false);
                            }}
                            className={`h-4 min-w-[16px] px-1 rounded text-[9px] font-bold flex items-center justify-center transition-colors shrink-0 ${
                              isGroupingAnchor
                                ? 'bg-[#4E8CC7] text-[#0B111A] ring-1 ring-[#7DD3FC]'
                                : isGroupParent
                                ? 'bg-[#4E8CC7]/25 text-[#93C5FD] hover:bg-[#4E8CC7]/40'
                                : 'text-[#6B7382] hover:text-[#ECEEF2] hover:bg-[#111317]'
                            }`}
                            title={
                              isGroupingAnchor
                                ? 'Exit Grouping Mode — drag tracks here or click + on tracks'
                                : 'Enter Grouping Mode on this track (drag tracks underneath to make children)'
                            }
                            aria-label={`Group tracks under ${track.name}`}
                          >
                            G
                          </button>
                        )}

                        {/* Collapse / Expand children chevron for parent tracks */}
                        {isGroupParent && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onUpdateTrack(track.id, { groupCollapsed: !track.groupCollapsed });
                            }}
                            className="h-4 px-1 rounded flex items-center gap-0.5 text-[9px] font-semibold bg-[#111317] border border-[#2B303A] text-[#93C5FD] hover:text-white hover:border-[#4E8CC7] shrink-0 transition-colors"
                            title={
                              track.groupCollapsed
                                ? `Show ${childTracks.length} child track(s)`
                                : `Hide ${childTracks.length} child track(s)`
                            }
                          >
                            {track.groupCollapsed ? (
                              <ChevronRight className="w-2.5 h-2.5" />
                            ) : (
                              <ChevronDown className="w-2.5 h-2.5" />
                            )}
                            <span>{childTracks.length}</span>
                          </button>
                        )}
                      </div>

                      {canDragIntoGroup ? (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            assignTrackToGroup(
                              track.id,
                              isChildOfGroupingAnchor ? null : groupingParentId
                            );
                          }}
                          className={`h-5 px-1.5 rounded text-[10px] font-bold shrink-0 border transition-colors ${
                            isChildOfGroupingAnchor
                              ? 'bg-[#4E8CC7]/25 border-[#4E8CC7] text-[#BAE6FD] hover:bg-[#DC2626]/25 hover:border-[#EF4444] hover:text-[#FCA5A5]'
                              : 'bg-[#111317] border-[#343A47] text-[#94A3B8] hover:border-[#4E8CC7] hover:text-white'
                          }`}
                          title={
                            isChildOfGroupingAnchor
                              ? 'Remove from group'
                              : 'Add as child of grouping track'
                          }
                        >
                          {isChildOfGroupingAnchor ? '−' : '+'}
                        </button>
                      ) : parentTrack ? (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            assignTrackToGroup(track.id, null);
                          }}
                          className="opacity-0 group-hover:opacity-100 focus:opacity-100 w-5 h-5 flex items-center justify-center rounded text-[#8E96A4] hover:text-[#93C5FD] hover:bg-[#111317] transition-all shrink-0"
                          title={`Ungroup from ${parentTrack.name}`}
                          aria-label={`Ungroup ${track.name}`}
                        >
                          <X className="w-3 h-3" />
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            if (effectiveSelectedTrackIds.has(track.id) && effectiveSelectedTrackIds.size > 1 && onDeleteTracksBatch) {
                              onDeleteTracksBatch(Array.from(effectiveSelectedTrackIds));
                            } else {
                              onDeleteTrack(track.id);
                            }
                          }}
                          className="opacity-0 group-hover:opacity-100 focus:opacity-100 w-6 h-6 flex items-center justify-center rounded text-[#8E96A4] hover:text-[#E56B6F] hover:bg-[#111317] transition-all shrink-0"
                          title={
                            effectiveSelectedTrackIds.has(track.id) && effectiveSelectedTrackIds.size > 1
                              ? `Delete ${effectiveSelectedTrackIds.size} selected tracks`
                              : 'Delete track'
                          }
                          aria-label={`Delete ${track.name}`}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>

                    {/* Row 2: Mute / Solo / Sidechain Cable / Volume */}
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            applyTrackUpdate(track, { muted: !track.muted });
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
                            applyTrackUpdate(track, { solo: !track.solo });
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
                        {/* Track Pan knob placed to the left of the Sidechain button */}
                        <PanKnob
                          value={track.pan ?? 0}
                          trackName={track.name}
                          onChange={(nextPan) =>
                            applyTrackUpdate(track, { pan: nextPan }, { absolutePan: nextPan === 0 })
                          }
                        />

                        {/* Sidechain cable button: drag to patch/reconnect, click while sidechained to adjust Impact % / dB */}
                        <button
                          type="button"
                          data-cable-track-id={track.id}
                          data-floating-popover="true"
                          onMouseDown={(e) => {
                            if (e.button !== 0) return;
                            e.stopPropagation();
                            cableMovedRef.current = false;
                            const rect = e.currentTarget.getBoundingClientRect();
                            setCableDrag({
                              sourceTrackId: track.id,
                              startX: rect.left + rect.width / 2,
                              startY: rect.top + rect.height / 2,
                              currentX: e.clientX,
                              currentY: e.clientY,
                            });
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
                              ? `Sidechained to "${tracks.find((t) => t.id === track.sidechain?.sourceTrackId)?.name || 'Source'}" (${Math.round(track.sidechain.amount * 100)}% / ${formatSidechainDb(track.sidechain.amount)}). Click to adjust Impact, or drag to reconnect.`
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
                        <div className="relative flex items-center w-14 h-5 shrink-0">
                          {/* Subtle 0.0 dB starting volume notch */}
                          <span
                            className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-[1px] h-[8px] bg-[#64748B]/70 pointer-events-none z-0"
                            style={{ left: `calc(6px + (100% - 12px) * ${TRACK_VOLUME_FADER_ZERO_POS})` }}
                          />
                          <input
                            type="range"
                            min={0}
                            max={1}
                            step={0.005}
                            value={volumeGainToSlider(track.volume)}
                            onChange={(e) =>
                              applyTrackUpdate(track, {
                                volume: Number(sliderToVolumeGain(Number(e.target.value)).toFixed(4)),
                              })
                            }
                            onDoubleClick={(e) => {
                              e.stopPropagation();
                              applyTrackUpdate(
                                track,
                                { volume: TRACK_VOLUME_DEFAULT },
                                { absoluteVolume: true }
                              );
                            }}
                            className="studio-slider w-14 relative z-10"
                            title={`Volume: ${formatTrackVolumeDb(track.volume)} (Double-click to reset to 0.0 dB · Far right +8.0 dB)`}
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
                                  left: `calc(6px + (100% - 12px) * ${volumeGainToSlider(track.volume)})`,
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
                                  width: `calc(6px + (100% - 12px) * ${volumeGainToSlider(track.volume)})`,
                                }}
                              />
                              {/* Live vertical blue indicator marker tracking real-time volume/ducking */}
                              <div
                                ref={(el) => {
                                  volMarkerRefs.current[track.id] = el;
                                }}
                                className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-[3px] h-[12px] rounded-full bg-[#7DD3FC] border border-[#0B1220] shadow-[0_0_7px_rgba(56,189,248,0.95)] pointer-events-none z-30"
                                style={{
                                  left: `calc(6px + (100% - 12px) * ${volumeGainToSlider(track.volume)})`,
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
        onMouseDown={(e) => {
          if (e.button === 1) e.preventDefault();
        }}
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
              {visibleTracks.map((track, trackIndex) => {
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
                                  {renderClipNotesPreview(clip, track.kind === 'sampler' || track.kind === 'dompicdrums')}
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
                            visibleTracks.forEach((tr, idx) => {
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
                                  if (selectedClipIds.has(clip.id) && selectedClipIds.size > 1 && onDeleteClipsBatch) {
                                    onDeleteClipsBatch(Array.from(selectedClipIds));
                                  } else {
                                    onDeleteClip(track.id, clip.id);
                                  }
                                }}
                                className="opacity-0 group-hover/clip:opacity-100 w-4 h-4 flex items-center justify-center rounded-sm hover:bg-black/20 transition-opacity shrink-0"
                                title={
                                  selectedClipIds.has(clip.id) && selectedClipIds.size > 1
                                    ? `Delete ${selectedClipIds.size} selected clips`
                                    : 'Delete MIDI zone'
                                }
                                aria-label="Delete MIDI zone"
                              >
                                <X className="w-2.5 h-2.5" />
                              </button>

                              <div
                                data-resize="loop"
                                onPointerDown={(e) => {
                                  if (e.button !== 0) return;
                                  e.stopPropagation();
                                  const keepGroup = selectedClipIds.has(clip.id) && selectedClipIds.size > 1;
                                  if (!keepGroup) {
                                    onSelectClip(track.id, clip.id, false);
                                  }
                                  const items = keepGroup
                                    ? tracks.flatMap((tr) =>
                                        tr.clips
                                          .filter((c) => selectedClipIds.has(c.id))
                                          .map((c) => ({
                                            trackId: tr.id,
                                            clipId: c.id,
                                            origLengthBeats: c.lengthBeats,
                                            origTotalBeats: getClipTotalBeats(c),
                                          }))
                                      )
                                    : undefined;
                                  setDragState({
                                    type: 'resize-loop',
                                    trackId: track.id,
                                    clipId: clip.id,
                                    startX: e.clientX,
                                    origStartBeat: clip.startBeat,
                                    origLengthBeats: clip.lengthBeats,
                                    origTotalBeats: totalClipBeats,
                                    items,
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
                          {renderClipNotesPreview(clip, track.kind === 'sampler' || track.kind === 'dompicdrums')}

                          {looped && (
                            <div
                              data-resize="zone-seam"
                              onPointerDown={(e) => {
                                if (e.button !== 0) return;
                                e.stopPropagation();
                                const keepGroup = selectedClipIds.has(clip.id) && selectedClipIds.size > 1;
                                if (!keepGroup) {
                                  onSelectClip(track.id, clip.id, false);
                                }
                                const items = keepGroup
                                  ? tracks.flatMap((tr) =>
                                      tr.clips
                                        .filter((c) => selectedClipIds.has(c.id))
                                        .map((c) => ({
                                          trackId: tr.id,
                                          clipId: c.id,
                                          origStartBeat: c.startBeat,
                                          origLengthBeats: c.lengthBeats,
                                          origTotalBeats: getClipTotalBeats(c),
                                        }))
                                    )
                                  : undefined;
                                setDragState({
                                  type: 'resize-zone-right',
                                  trackId: track.id,
                                  clipId: clip.id,
                                  startX: e.clientX,
                                  origStartBeat: clip.startBeat,
                                  origLengthBeats: clip.lengthBeats,
                                  origTotalBeats: totalClipBeats,
                                  clearLoop: false,
                                  items,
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
                              const keepGroup = selectedClipIds.has(clip.id) && selectedClipIds.size > 1;
                              if (!keepGroup) {
                                onSelectClip(track.id, clip.id, false);
                              }
                              const items = keepGroup
                                ? tracks.flatMap((tr) =>
                                    tr.clips
                                      .filter((c) => selectedClipIds.has(c.id))
                                      .map((c) => ({
                                        trackId: tr.id,
                                        clipId: c.id,
                                        origStartBeat: c.startBeat,
                                        origLengthBeats: c.lengthBeats,
                                      }))
                                  )
                                : undefined;
                              setDragState({
                                type: 'resize-left',
                                trackId: track.id,
                                clipId: clip.id,
                                startX: e.clientX,
                                origStartBeat: clip.startBeat,
                                origLengthBeats: clip.lengthBeats,
                                origTotalBeats: totalClipBeats,
                                items,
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
                              const keepGroup = selectedClipIds.has(clip.id) && selectedClipIds.size > 1;
                              if (!keepGroup) {
                                onSelectClip(track.id, clip.id, false);
                              }
                              const items = keepGroup
                                ? tracks.flatMap((tr) =>
                                    tr.clips
                                      .filter((c) => selectedClipIds.has(c.id))
                                      .map((c) => ({
                                        trackId: tr.id,
                                        clipId: c.id,
                                        origStartBeat: c.startBeat,
                                        origLengthBeats: c.lengthBeats,
                                        origTotalBeats: getClipTotalBeats(c),
                                      }))
                                  )
                                : undefined;
                              setDragState({
                                type: 'resize-zone-right',
                                trackId: track.id,
                                clipId: clip.id,
                                startX: e.clientX,
                                origStartBeat: clip.startBeat,
                                origLengthBeats: clip.lengthBeats,
                                origTotalBeats: totalClipBeats,
                                clearLoop: true,
                                items,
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
                      const speed = getAudioClipSpeed(clip);
                      const widthPx = Math.max(18, clip.lengthBeats * beatWidth);
                      const maxLenBeats = Math.max(
                        0.25,
                        ((clip.durationSec - Math.max(0, clip.offsetSec ?? 0)) / speed) * (bpm / 60)
                      );
                      const hint = dragHint?.clipId === clip.id ? dragHint.text : null;

                      const fadeInBeats = Math.max(0, Math.min(clip.lengthBeats, clip.fadeInBeats ?? 0));
                      const fadeOutBeats = Math.max(0, Math.min(clip.lengthBeats - fadeInBeats, clip.fadeOutBeats ?? 0));
                      const fadeInCurve = Math.max(-1, Math.min(1, clip.fadeInCurve ?? 0));
                      const fadeOutCurve = Math.max(-1, Math.min(1, clip.fadeOutCurve ?? 0));
                      const fadeInPx = Math.min(widthPx, fadeInBeats * beatWidth);
                      const fadeOutPx = Math.min(widthPx - fadeInPx, fadeOutBeats * beatWidth);

                      const fadeInGeo = fadeInPx > 1 ? buildFadeCurvePath(0, fadeInPx, fadeInCurve, true) : null;
                      const fadeOutGeo = fadeOutPx > 1 ? buildFadeCurvePath(widthPx - fadeOutPx, widthPx, fadeOutCurve, false) : null;

                      const gainDb = clip.gainDb ?? 0;
                      const transpose = clip.transposeSemis ?? 0;
                      const badges: string[] = [];
                      if (Math.abs(gainDb) >= 0.05) badges.push(`${gainDb > 0 ? '+' : ''}${gainDb.toFixed(1)}dB`);
                      if (transpose !== 0) badges.push(`${transpose > 0 ? '+' : ''}${transpose}st`);
                      if (clip.bpmSync && clip.sourceBpm) {
                        badges.push(`${clip.sourceBpm}->${bpm}`);
                      } else if (Math.abs(speed - 1) >= 0.01) {
                        badges.push(`${speed.toFixed(2)}x`);
                      }
                      const clipLabel =
                        badges.length > 0
                          ? `${clip.name} · ${badges.join(' ')}`
                          : `${clip.name} · ${formatAudioDuration(clip.durationSec / speed)}`;

                      const isAudioClipSelected = selectedClipIds.has(clip.id);
                      const collectSelectedAudioItems = () =>
                        tracks.flatMap((tr) =>
                          (tr.audioClips ?? [])
                            .filter((ac) => selectedClipIds.has(ac.id))
                            .map((ac) => {
                              const acSpeed = getAudioClipSpeed(ac);
                              const acOffset = Math.max(0, ac.offsetSec ?? 0);
                              const acMaxLen = Math.max(0.25, ((ac.durationSec - acOffset) / acSpeed) * (bpm / 60));
                              const acMaxExtendLeft = Math.min(
                                ac.startBeat,
                                (acOffset / acSpeed) * (bpm / 60)
                              );
                              const acFadeIn = Math.max(0, Math.min(ac.lengthBeats, ac.fadeInBeats ?? 0));
                              const acFadeOut = Math.max(0, Math.min(ac.lengthBeats - acFadeIn, ac.fadeOutBeats ?? 0));
                              return {
                                trackId: tr.id,
                                clipId: ac.id,
                                origStartBeat: ac.startBeat,
                                origLengthBeats: ac.lengthBeats,
                                origOffsetSec: acOffset,
                                speed: acSpeed,
                                maxExtendLeftBeats: acMaxExtendLeft,
                                maxLengthBeats: acMaxLen,
                                origFadeInBeats: acFadeIn,
                                origFadeOutBeats: acFadeOut,
                                origFadeInCurve: Math.max(-1, Math.min(1, ac.fadeInCurve ?? 0)),
                                origFadeOutCurve: Math.max(-1, Math.min(1, ac.fadeOutCurve ?? 0)),
                              };
                            })
                        );

                      return (
                        <div
                          key={clip.id}
                          data-clip="true"
                          onClick={(e) => {
                            e.stopPropagation();
                            if (e.shiftKey) return;
                            onSelectTrack(track.id);
                          }}
                          onContextMenu={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            if (!selectedClipIds.has(clip.id)) {
                              onSelectClips([clip.id], track.id);
                            }
                            onSelectTrack(track.id);
                            setSidechainPopover(null);
                            setAudioClipMenu({
                              trackId: track.id,
                              clipId: clip.id,
                              x: Math.max(8, Math.min(window.innerWidth - 280, e.clientX)),
                              y: Math.max(8, Math.min(window.innerHeight - 440, e.clientY)),
                            });
                          }}
                          onPointerDown={(e) => {
                            if (e.button !== 0) return;
                            if ((e.target as HTMLElement).closest('[data-resize], [data-fade-handle], button')) return;
                            e.stopPropagation();
                            if (e.shiftKey) {
                              const nextSelected = new Set(selectedClipIds);
                              if (nextSelected.has(clip.id)) nextSelected.delete(clip.id);
                              else nextSelected.add(clip.id);
                              onSelectClips(Array.from(nextSelected), track.id);
                              return;
                            }
                            const keepGroup = selectedClipIds.has(clip.id) && selectedClipIds.size > 1;
                            if (!keepGroup) {
                              onSelectClips([clip.id], track.id);
                              onSelectTrack(track.id);
                            }
                            const audioItems = keepGroup
                              ? collectSelectedAudioItems().map((it) => ({
                                  trackId: it.trackId,
                                  clipId: it.clipId,
                                  origStartBeat: it.origStartBeat,
                                }))
                              : undefined;
                            setDragState({
                              type: 'audio-move',
                              trackId: track.id,
                              clipId: clip.id,
                              startX: e.clientX,
                              origStartBeat: clip.startBeat,
                              items: audioItems,
                            });
                          }}
                          className={`group/clip absolute top-1.5 bottom-1.5 rounded-[5px] overflow-hidden cursor-grab active:cursor-grabbing transition-shadow ${
                            isAudioClipSelected
                              ? 'ring-2 ring-[#ECEEF2] shadow-lg z-10'
                              : 'ring-1 ring-black/40 hover:ring-[#ECEEF2]/70'
                          }`}
                          style={{
                            left: clip.startBeat * beatWidth,
                            width: widthPx,
                            backgroundColor: `${track.color}26`,
                          }}
                          title="Drag to move · Shift+click to multi-select · Drag top corners to fade in/out · Right-click for Gain (dB), Transpose & Speed"
                        >
                          <div
                            className="h-5 px-2 flex items-center justify-between gap-1 text-[11px] font-medium text-[#111317] relative z-10"
                            style={{ backgroundColor: track.color }}
                          >
                            <div className="flex items-center gap-1 min-w-0">
                              {clip.bpmSync && (
                                <span
                                  className="px-1 py-0.5 rounded-[2px] bg-black/25 text-[#ECEEF2] text-[8px] font-bold tracking-wider leading-none shrink-0"
                                  title={`BPM Sync active (${clip.sourceBpm ?? bpm} -> ${bpm} BPM)`}
                                >
                                  SYNC
                                </span>
                              )}
                              <span className="truncate leading-none">
                                {hint ?? clipLabel}
                              </span>
                            </div>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                if (isAudioClipSelected && selectedClipIds.size > 1 && onDeleteClipsBatch) {
                                  onDeleteClipsBatch(Array.from(selectedClipIds));
                                } else {
                                  onDeleteAudioClip(track.id, clip.id);
                                }
                              }}
                              className="opacity-0 group-hover/clip:opacity-100 w-4 h-4 flex items-center justify-center rounded-sm hover:bg-black/20 transition-opacity shrink-0"
                              title={
                                isAudioClipSelected && selectedClipIds.size > 1
                                  ? `Delete ${selectedClipIds.size} selected clips`
                                  : 'Delete audio clip'
                              }
                              aria-label="Delete audio clip"
                            >
                              <X className="w-2.5 h-2.5" />
                            </button>
                          </div>

                          {renderAudioWaveform(clip, track.color)}

                          {/* FL Studio–style Fade In / Fade Out Overlays */}
                          {(fadeInGeo || fadeOutGeo) && (
                            <svg
                              viewBox={`0 0 ${Math.max(1, widthPx)} ${AUDIO_BODY_HEIGHT}`}
                              preserveAspectRatio="none"
                              className="absolute inset-x-0 top-5 bottom-0 w-full h-[calc(100%-20px)] pointer-events-none z-10"
                            >
                              {fadeInGeo && (
                                <>
                                  <path d={fadeInGeo.shade} fill="rgba(10,12,16,0.58)" />
                                  <path
                                    d={fadeInGeo.line}
                                    fill="none"
                                    stroke="#ECEEF2"
                                    strokeWidth="1.4"
                                    strokeOpacity="0.9"
                                  />
                                </>
                              )}
                              {fadeOutGeo && (
                                <>
                                  <path d={fadeOutGeo.shade} fill="rgba(10,12,16,0.58)" />
                                  <path
                                    d={fadeOutGeo.line}
                                    fill="none"
                                    stroke="#ECEEF2"
                                    strokeWidth="1.4"
                                    strokeOpacity="0.9"
                                  />
                                </>
                              )}
                            </svg>
                          )}

                          {/* Fade In top-left corner drag handle */}
                          <div
                            data-fade-handle="in"
                            onPointerDown={(e) => {
                              if (e.button !== 0) return;
                              e.stopPropagation();
                              const keepGroup = isAudioClipSelected && selectedClipIds.size > 1;
                              setDragState({
                                type: 'audio-fade-in',
                                trackId: track.id,
                                clipId: clip.id,
                                startX: e.clientX,
                                origFadeBeats: fadeInBeats,
                                clipLengthBeats: clip.lengthBeats,
                                otherFadeBeats: fadeOutBeats,
                                items: keepGroup
                                  ? collectSelectedAudioItems().map((it) => ({
                                      trackId: it.trackId,
                                      clipId: it.clipId,
                                      origFadeBeats: it.origFadeInBeats,
                                      clipLengthBeats: it.origLengthBeats,
                                      otherFadeBeats: it.origFadeOutBeats,
                                    }))
                                  : undefined,
                              });
                            }}
                            className={`absolute top-5 w-2.5 h-2.5 -ml-[1px] z-20 cursor-ew-resize transition-opacity ${
                              fadeInPx > 2 ? 'opacity-90' : 'opacity-0 group-hover/clip:opacity-85'
                            }`}
                            style={{ left: Math.min(Math.max(0, widthPx - 8), fadeInPx) }}
                            title="Drag right for Fade In (hold Shift for fine)"
                          >
                            <svg viewBox="0 0 10 10" className="w-2.5 h-2.5 drop-shadow">
                              <polygon points="0,0 10,0 0,10" fill="#ECEEF2" />
                            </svg>
                          </div>

                          {/* Fade In midpoint circle tension handle */}
                          {fadeInGeo && fadeInPx >= 14 && (
                            <div
                              data-fade-handle="in-curve"
                              onPointerDown={(e) => {
                                if (e.button !== 0) return;
                                e.stopPropagation();
                                const keepGroup = isAudioClipSelected && selectedClipIds.size > 1;
                                setDragState({
                                  type: 'audio-fade-in-curve',
                                  trackId: track.id,
                                  clipId: clip.id,
                                  startY: e.clientY,
                                  origCurve: fadeInCurve,
                                  items: keepGroup
                                    ? collectSelectedAudioItems().map((it) => ({
                                        trackId: it.trackId,
                                        clipId: it.clipId,
                                        origCurve: it.origFadeInCurve,
                                      }))
                                    : undefined,
                                });
                              }}
                              onDoubleClick={(e) => {
                                e.stopPropagation();
                                applyAudioMenuUpdate(track.id, clip.id, () => ({ fadeInCurve: 0 }));
                              }}
                              className="absolute w-2.5 h-2.5 rounded-full bg-[#ECEEF2] border border-[#111317] shadow cursor-ns-resize z-30 -translate-x-1/2 -translate-y-1/2 hover:scale-125 hover:bg-[#E88D3F] transition-transform"
                              style={{
                                left: fadeInGeo.midX,
                                top: `calc(20px + ${((fadeInGeo.midY / AUDIO_BODY_HEIGHT) * 100).toFixed(2)}% * ((100% - 20px) / 100%))`,
                              }}
                              title="Drag up/down to bend Fade In curve (smooth / straight · double-click to reset)"
                            />
                          )}

                          {/* Fade Out top-right corner drag handle */}
                          <div
                            data-fade-handle="out"
                            onPointerDown={(e) => {
                              if (e.button !== 0) return;
                              e.stopPropagation();
                              const keepGroup = isAudioClipSelected && selectedClipIds.size > 1;
                              setDragState({
                                type: 'audio-fade-out',
                                trackId: track.id,
                                clipId: clip.id,
                                startX: e.clientX,
                                origFadeBeats: fadeOutBeats,
                                clipLengthBeats: clip.lengthBeats,
                                otherFadeBeats: fadeInBeats,
                                items: keepGroup
                                  ? collectSelectedAudioItems().map((it) => ({
                                      trackId: it.trackId,
                                      clipId: it.clipId,
                                      origFadeBeats: it.origFadeOutBeats,
                                      clipLengthBeats: it.origLengthBeats,
                                      otherFadeBeats: it.origFadeInBeats,
                                    }))
                                  : undefined,
                              });
                            }}
                            className={`absolute top-5 w-2.5 h-2.5 -mr-[1px] z-20 cursor-ew-resize transition-opacity ${
                              fadeOutPx > 2 ? 'opacity-90' : 'opacity-0 group-hover/clip:opacity-85'
                            }`}
                            style={{ right: Math.min(Math.max(0, widthPx - 8), fadeOutPx) }}
                            title="Drag left for Fade Out (hold Shift for fine)"
                          >
                            <svg viewBox="0 0 10 10" className="w-2.5 h-2.5 drop-shadow">
                              <polygon points="0,0 10,0 10,10" fill="#ECEEF2" />
                            </svg>
                          </div>

                          {/* Fade Out midpoint circle tension handle */}
                          {fadeOutGeo && fadeOutPx >= 14 && (
                            <div
                              data-fade-handle="out-curve"
                              onPointerDown={(e) => {
                                if (e.button !== 0) return;
                                e.stopPropagation();
                                const keepGroup = isAudioClipSelected && selectedClipIds.size > 1;
                                setDragState({
                                  type: 'audio-fade-out-curve',
                                  trackId: track.id,
                                  clipId: clip.id,
                                  startY: e.clientY,
                                  origCurve: fadeOutCurve,
                                  items: keepGroup
                                    ? collectSelectedAudioItems().map((it) => ({
                                        trackId: it.trackId,
                                        clipId: it.clipId,
                                        origCurve: it.origFadeOutCurve,
                                      }))
                                    : undefined,
                                });
                              }}
                              onDoubleClick={(e) => {
                                e.stopPropagation();
                                applyAudioMenuUpdate(track.id, clip.id, () => ({ fadeOutCurve: 0 }));
                              }}
                              className="absolute w-2.5 h-2.5 rounded-full bg-[#ECEEF2] border border-[#111317] shadow cursor-ns-resize z-30 -translate-x-1/2 -translate-y-1/2 hover:scale-125 hover:bg-[#E88D3F] transition-transform"
                              style={{
                                left: fadeOutGeo.midX,
                                top: `calc(20px + ${((fadeOutGeo.midY / AUDIO_BODY_HEIGHT) * 100).toFixed(2)}% * ((100% - 20px) / 100%))`,
                              }}
                              title="Drag up/down to bend Fade Out curve (smooth / straight · double-click to reset)"
                            />
                          )}

                          {/* Left trim handle */}
                          <div
                            data-resize="audio-left"
                            onPointerDown={(e) => {
                              if (e.button !== 0) return;
                              e.stopPropagation();
                              const keepGroup = isAudioClipSelected && selectedClipIds.size > 1;
                              const safeOffset = Math.max(0, clip.offsetSec ?? 0);
                              const maxExtendLeftBeats = Math.min(
                                clip.startBeat,
                                (safeOffset / speed) * (bpm / 60)
                              );
                              setDragState({
                                type: 'audio-resize-left',
                                trackId: track.id,
                                clipId: clip.id,
                                startX: e.clientX,
                                origStartBeat: clip.startBeat,
                                origLengthBeats: clip.lengthBeats,
                                origOffsetSec: safeOffset,
                                speed,
                                maxExtendLeftBeats,
                                items: keepGroup
                                  ? collectSelectedAudioItems().map((it) => ({
                                      trackId: it.trackId,
                                      clipId: it.clipId,
                                      origStartBeat: it.origStartBeat,
                                      origLengthBeats: it.origLengthBeats,
                                      origOffsetSec: it.origOffsetSec,
                                      speed: it.speed,
                                      maxExtendLeftBeats: it.maxExtendLeftBeats,
                                    }))
                                  : undefined,
                              });
                            }}
                            className="absolute left-0 top-5 bottom-0 w-2.5 cursor-ew-resize hover:bg-[#ECEEF2]/35 transition-colors z-10"
                            title="Drag to trim or extend audio start (keeps audio anchored)"
                          />

                          {/* Right trim handle */}
                          <div
                            data-resize="audio-right"
                            onPointerDown={(e) => {
                              if (e.button !== 0) return;
                              e.stopPropagation();
                              const keepGroup = isAudioClipSelected && selectedClipIds.size > 1;
                              setDragState({
                                type: 'audio-resize-right',
                                trackId: track.id,
                                clipId: clip.id,
                                startX: e.clientX,
                                origLengthBeats: clip.lengthBeats,
                                maxLengthBeats: maxLenBeats,
                                items: keepGroup
                                  ? collectSelectedAudioItems().map((it) => ({
                                      trackId: it.trackId,
                                      clipId: it.clipId,
                                      origLengthBeats: it.origLengthBeats,
                                      maxLengthBeats: it.maxLengthBeats,
                                    }))
                                  : undefined,
                              });
                            }}
                            className="absolute right-0 top-5 bottom-0 w-2.5 cursor-ew-resize hover:bg-[#ECEEF2]/35 transition-colors z-10"
                            title="Drag to trim or extend audio end"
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

      {/* Sidechain Impact Popover (opened by clicking a sidechained Zap button) */}
      {sidechainPopover && (() => {
        const duckedTrack = tracks.find((t) => t.id === sidechainPopover.trackId);
        const sc = duckedTrack?.sidechain;
        if (!duckedTrack || !sc?.sourceTrackId) return null;
        const srcTrack = tracks.find((t) => t.id === sc.sourceTrackId);
        const amountPct = Math.round(sc.amount * 100);
        return (
          <div
            data-floating-popover="true"
            className="fixed z-50 w-56 rounded-lg bg-[#1A1E26] border border-[#323A49] shadow-2xl p-3 text-xs text-[#ECEEF2]"
            style={{ left: sidechainPopover.x, top: sidechainPopover.y }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2 mb-2.5">
              <div className="min-w-0">
                <div className="font-semibold text-[11px] text-[#38BDF8] leading-tight">Sidechain Impact</div>
                <div className="text-[10px] text-[#8E96A4] truncate">
                  From {srcTrack?.name ?? 'Source'} → {duckedTrack.name}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSidechainPopover(null)}
                className="w-5 h-5 rounded flex items-center justify-center text-[#8E96A4] hover:text-[#ECEEF2] hover:bg-[#272D39]"
                aria-label="Close sidechain popup"
              >
                <X className="w-3 h-3" />
              </button>
            </div>

            <div className="space-y-2.5">
              <div>
                <div className="flex items-center justify-between text-[11px] mb-1">
                  <span className="text-[#C5CBD6]">Impact</span>
                  <span className="font-mono text-[#7DD3FC] tabular-nums">
                    {amountPct}% · {formatSidechainDb(sc.amount)}
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.01}
                  value={sc.amount}
                  onChange={(e) => onUpdateSidechain?.(duckedTrack.id, { amount: Number(e.target.value) })}
                  onDoubleClick={(e) => {
                    e.stopPropagation();
                    onUpdateSidechain?.(duckedTrack.id, { amount: 0.75 });
                  }}
                  title="Sidechain Impact (Double-click to reset to 75%)"
                  className="studio-slider w-full"
                />
              </div>

              <div>
                <div className="flex items-center justify-between text-[11px] mb-1">
                  <span className="text-[#C5CBD6]">Release</span>
                  <span className="font-mono text-[#C5CBD6] tabular-nums">{Math.round(sc.releaseMs)} ms</span>
                </div>
                <input
                  type="range"
                  min={20}
                  max={800}
                  step={5}
                  value={sc.releaseMs}
                  onChange={(e) => onUpdateSidechain?.(duckedTrack.id, { releaseMs: Number(e.target.value) })}
                  onDoubleClick={(e) => {
                    e.stopPropagation();
                    onUpdateSidechain?.(duckedTrack.id, { releaseMs: 180 });
                  }}
                  title="Sidechain Release (Double-click to reset to 180 ms)"
                  className="studio-slider w-full"
                />
              </div>

              <button
                type="button"
                onClick={() => {
                  onDisconnectSidechain?.(duckedTrack.id);
                  setSidechainPopover(null);
                }}
                className="w-full h-7 rounded bg-[#272D39] hover:bg-[#DC2626]/25 border border-[#363E4E] hover:border-[#EF4444]/60 text-[11px] font-medium text-[#FCA5A5] transition-colors"
              >
                Disconnect Sidechain
              </button>
            </div>
          </div>
        );
      })()}

      {/* Audio Clip Right-Click Popover (Gain dB, Transpose, Time Stretch & BPM Sync) */}
      {audioClipMenu && (() => {
        const track = tracks.find((t) => t.id === audioClipMenu.trackId);
        const clip = track?.audioClips?.find((c) => c.id === audioClipMenu.clipId);
        if (!track || !clip) return null;
        const gainDb = clip.gainDb ?? 0;
        const transpose = clip.transposeSemis ?? 0;
        const speed = getAudioClipSpeed(clip);
        const bpmSyncOn = Boolean(clip.bpmSync);
        const preservePitchOn = Boolean(clip.preservePitch ?? bpmSyncOn);
        const resolvedSourceBpm =
          clip.sourceBpm ?? estimateSourceBpmFromDuration(clip.durationSec, bpm);

        const applySyncedSpeedChange = (
          c: AudioClip,
          nextSourceBpm: number,
          nextBpmSync: boolean,
          nextPreservePitch?: boolean
        ) => {
          const clampedOrig = Math.max(40, Math.min(240, nextSourceBpm));
          const oldSpeed = getAudioClipSpeed(c);
          const newSpeed = Math.max(0.25, Math.min(4, bpm / clampedOrig));
          const nextLengthBeats = Math.max(0.25, c.lengthBeats * (oldSpeed / newSpeed));
          const nextFadeIn = Math.min(nextLengthBeats, c.fadeInBeats ?? 0);
          const nextFadeOut = Math.min(nextLengthBeats - nextFadeIn, c.fadeOutBeats ?? 0);
          return {
            bpmSync: nextBpmSync,
            sourceBpm: clampedOrig,
            preservePitch: nextPreservePitch ?? c.preservePitch ?? true,
            playbackRate: newSpeed,
            lengthBeats: nextLengthBeats,
            fadeInBeats: nextFadeIn,
            fadeOutBeats: nextFadeOut,
          };
        };

        return (
          <div
            data-floating-popover="true"
            className="fixed z-50 w-[272px] rounded-lg bg-[#1A1E26] border border-[#323A49] shadow-2xl p-3 text-xs text-[#ECEEF2]"
            style={{ left: audioClipMenu.x, top: audioClipMenu.y }}
            onClick={(e) => e.stopPropagation()}
            onContextMenu={(e) => e.preventDefault()}
          >
            <div className="flex items-center justify-between gap-2 mb-3">
              <div className="min-w-0">
                <div className="font-semibold text-[11px] truncate" style={{ color: track.color }}>
                  {clip.name}
                </div>
                <div className="text-[10px] text-[#8E96A4]">Audio Clip & Time Stretch</div>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    applyAudioMenuUpdate(track.id, clip.id, (c) => {
                      const prevSpeed = getAudioClipSpeed(c);
                      return {
                        gainDb: 0,
                        transposeSemis: 0,
                        playbackRate: 1,
                        bpmSync: false,
                        sourceBpm: undefined,
                        preservePitch: undefined,
                        lengthBeats: Math.max(0.25, c.lengthBeats * prevSpeed),
                      };
                    });
                  }}
                  className="text-[10px] px-1.5 py-0.5 rounded bg-[#252B36] text-[#C5CBD6] hover:text-[#ECEEF2]"
                  title="Reset Gain, Transpose, BPM Sync & Speed"
                >
                  Reset
                </button>
                <button
                  type="button"
                  onClick={() => setAudioClipMenu(null)}
                  className="w-5 h-5 rounded flex items-center justify-center text-[#8E96A4] hover:text-[#ECEEF2] hover:bg-[#272D39]"
                  aria-label="Close clip settings"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            </div>

            <div className="space-y-3">
              {/* Gain (dB) */}
              <div>
                <div className="flex items-center justify-between text-[11px] mb-1">
                  <button
                    type="button"
                    onClick={() => applyAudioMenuUpdate(track.id, clip.id, () => ({ gainDb: 0 }))}
                    className="text-[#C5CBD6] hover:text-[#E88D3F] transition-colors"
                    title="Click to reset to 0.0 dB"
                  >
                    Gain (dB)
                  </button>
                  <span className="font-mono text-[#ECEEF2] tabular-nums">
                    {gainDb > 0 ? `+${gainDb.toFixed(1)}` : gainDb.toFixed(1)} dB
                  </span>
                </div>
                <input
                  type="range"
                  min={-24}
                  max={12}
                  step={0.5}
                  value={gainDb}
                  onChange={(e) => {
                    const nextVal = Number(e.target.value);
                    applyAudioMenuUpdate(track.id, clip.id, () => ({ gainDb: nextVal }));
                  }}
                  onDoubleClick={(e) => {
                    e.stopPropagation();
                    applyAudioMenuUpdate(track.id, clip.id, () => ({ gainDb: 0 }));
                  }}
                  title="Clip Gain (Double-click to reset to 0.0 dB)"
                  className="studio-slider w-full"
                />
              </div>

              {/* Transpose (semitones) */}
              <div>
                <div className="flex items-center justify-between text-[11px] mb-1">
                  <button
                    type="button"
                    onClick={() => applyAudioMenuUpdate(track.id, clip.id, () => ({ transposeSemis: 0 }))}
                    className="text-[#C5CBD6] hover:text-[#E88D3F] transition-colors"
                    title="Click to reset to 0 st"
                  >
                    Transpose
                  </button>
                  <span className="font-mono text-[#ECEEF2] tabular-nums">
                    {transpose > 0 ? `+${transpose}` : transpose} st
                  </span>
                </div>
                <input
                  type="range"
                  min={-24}
                  max={24}
                  step={1}
                  value={transpose}
                  onChange={(e) => {
                    const nextVal = Number(e.target.value);
                    applyAudioMenuUpdate(track.id, clip.id, () => ({ transposeSemis: nextVal }));
                  }}
                  onDoubleClick={(e) => {
                    e.stopPropagation();
                    applyAudioMenuUpdate(track.id, clip.id, () => ({ transposeSemis: 0 }));
                  }}
                  title="Transpose (Double-click to reset to 0 st)"
                  className="studio-slider w-full"
                />
              </div>

              {/* Time Stretch & BPM Sync */}
              <div className="pt-2 border-t border-[#282E3A] space-y-2">
                <div className="flex items-center justify-between gap-1.5">
                  <span className="text-[11px] font-medium text-[#C5CBD6]">BPM Sync</span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => {
                        applyAudioMenuUpdate(track.id, clip.id, (c) => ({
                          preservePitch: !Boolean(c.preservePitch ?? c.bpmSync),
                        }));
                      }}
                      className={`px-1.5 py-0.5 rounded-[3px] text-[10px] font-medium border transition-colors ${
                        preservePitchOn
                          ? 'bg-[#2C4F6E] border-[#4CA6E0]/60 text-[#ECEEF2]'
                          : 'bg-[#252B36] border-[#363E4E] text-[#8E96A4] hover:text-[#ECEEF2]'
                      }`}
                      title={
                        preservePitchOn
                          ? 'Preserve original pitch when stretching (WSOLA)'
                          : 'Tape mode: speed changes pitch naturally'
                      }
                    >
                      {preservePitchOn ? 'Pitch Lock' : 'Tape Pitch'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (bpmSyncOn) {
                          applyAudioMenuUpdate(track.id, clip.id, (c) => ({
                            bpmSync: false,
                            playbackRate: getAudioClipSpeed(c),
                          }));
                        } else {
                          applyAudioMenuUpdate(track.id, clip.id, (c) =>
                            applySyncedSpeedChange(
                              c,
                              c.sourceBpm ?? estimateSourceBpmFromDuration(c.durationSec, bpm),
                              true,
                              true
                            )
                          );
                        }
                      }}
                      className={`px-2 py-0.5 rounded-[3px] text-[10px] font-semibold border transition-colors ${
                        bpmSyncOn
                          ? 'bg-[#E88D3F] border-[#F6AD55] text-[#111317]'
                          : 'bg-[#252B36] border-[#363E4E] text-[#C5CBD6] hover:text-[#ECEEF2]'
                      }`}
                      title={`Lock audio clip speed to project tempo (${bpm} BPM)`}
                    >
                      {bpmSyncOn ? `ON · ${bpm}` : 'Sync BPM'}
                    </button>
                  </div>
                </div>

                {bpmSyncOn && (
                  <div className="flex items-center justify-between gap-1.5 bg-[#12151C] border border-[#282E3A] rounded px-2 py-1">
                    <span className="text-[10px] text-[#8E96A4]">Orig BPM</span>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() =>
                          applyAudioMenuUpdate(track.id, clip.id, (c) =>
                            applySyncedSpeedChange(c, resolvedSourceBpm / 2, true)
                          )
                        }
                        className="px-1.5 py-0.5 rounded-[2px] bg-[#252B36] hover:bg-[#323A49] text-[10px] font-mono text-[#C5CBD6]"
                        title="Half-time original BPM detection"
                      >
                        ÷2
                      </button>
                      <input
                        type="number"
                        min={40}
                        max={240}
                        step={0.5}
                        value={resolvedSourceBpm}
                        onChange={(e) => {
                          const parsed = Number(e.target.value);
                          if (!Number.isFinite(parsed) || parsed <= 0) return;
                          applyAudioMenuUpdate(track.id, clip.id, (c) =>
                            applySyncedSpeedChange(c, parsed, true)
                          );
                        }}
                        className="w-14 h-5 px-1 rounded-[2px] bg-[#1D222C] border border-[#323A49] text-[11px] font-mono text-right text-[#ECEEF2] focus:outline-none focus:border-[#E88D3F]"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          applyAudioMenuUpdate(track.id, clip.id, (c) =>
                            applySyncedSpeedChange(c, resolvedSourceBpm * 2, true)
                          )
                        }
                        className="px-1.5 py-0.5 rounded-[2px] bg-[#252B36] hover:bg-[#323A49] text-[10px] font-mono text-[#C5CBD6]"
                        title="Double-time original BPM detection"
                      >
                        ×2
                      </button>
                    </div>
                  </div>
                )}

                <div>
                  <div className="text-[10px] text-[#8E96A4] mb-1">Fit Length to Bars</div>
                  <div className="grid grid-cols-4 gap-1">
                    {[1, 2, 4, 8].map((bars) => (
                      <button
                        key={bars}
                        type="button"
                        onClick={() => {
                          applyAudioMenuUpdate(track.id, clip.id, (c) => {
                            const targetBeats = bars * 4;
                            const availSourceSec = Math.max(0.1, c.durationSec - Math.max(0, c.offsetSec ?? 0));
                            const targetSec = (targetBeats * 60) / Math.max(40, bpm);
                            const neededSpeed = Math.max(0.25, Math.min(4, availSourceSec / targetSec));
                            const derivedOrigBpm = Math.max(
                              40,
                              Math.min(240, Math.round((bpm / neededSpeed) * 10) / 10)
                            );
                            const nextFadeIn = Math.min(targetBeats, c.fadeInBeats ?? 0);
                            const nextFadeOut = Math.min(targetBeats - nextFadeIn, c.fadeOutBeats ?? 0);
                            return {
                              bpmSync: true,
                              preservePitch: true,
                              sourceBpm: derivedOrigBpm,
                              playbackRate: neededSpeed,
                              lengthBeats: targetBeats,
                              fadeInBeats: nextFadeIn,
                              fadeOutBeats: nextFadeOut,
                            };
                          });
                        }}
                        className="h-6 rounded-[3px] bg-[#252B36] hover:bg-[#E88D3F] hover:text-[#111317] border border-[#323A49] text-[10px] font-medium text-[#C5CBD6] transition-colors"
                        title={`Time-stretch clip cleanly to ${bars} bar${bars > 1 ? 's' : ''} at ${bpm} BPM`}
                      >
                        {bars} {bars === 1 ? 'Bar' : 'Bars'}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Speed (manual time-stretch / rate) */}
              <div>
                <div className="flex items-center justify-between text-[11px] mb-1">
                  <button
                    type="button"
                    onClick={() =>
                      applyAudioMenuUpdate(track.id, clip.id, (c) => {
                        const cs = getAudioClipSpeed(c);
                        return {
                          bpmSync: false,
                          playbackRate: 1,
                          lengthBeats: Math.max(0.25, c.lengthBeats * cs),
                        };
                      })
                    }
                    className="text-[#C5CBD6] hover:text-[#E88D3F] transition-colors"
                    title="Click to reset to 1.00x"
                  >
                    Speed
                  </button>
                  <span className="font-mono text-[#ECEEF2] tabular-nums">{speed.toFixed(2)}×</span>
                </div>
                <input
                  type="range"
                  min={0.25}
                  max={4}
                  step={0.05}
                  value={speed}
                  onChange={(e) => {
                    const nextSpeed = Math.max(0.25, Math.min(4, Number(e.target.value)));
                    applyAudioMenuUpdate(track.id, clip.id, (c) => {
                      const cs = getAudioClipSpeed(c);
                      const ratio = cs / nextSpeed;
                      return {
                        bpmSync: false,
                        playbackRate: nextSpeed,
                        lengthBeats: Math.max(0.25, c.lengthBeats * ratio),
                      };
                    });
                  }}
                  onDoubleClick={(e) => {
                    e.stopPropagation();
                    applyAudioMenuUpdate(track.id, clip.id, (c) => {
                      const cs = getAudioClipSpeed(c);
                      return {
                        bpmSync: false,
                        playbackRate: 1,
                        lengthBeats: Math.max(0.25, c.lengthBeats * cs),
                      };
                    });
                  }}
                  title="Speed (Double-click to reset to 1.00×)"
                  className="studio-slider w-full"
                />
              </div>

              <div className="pt-1 border-t border-[#282E3A] space-y-1.5">
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      if (!selectedClipIds.has(clip.id)) {
                        onSelectClips([clip.id], track.id);
                      }
                      onCopySelectedClips?.();
                      setAudioClipMenu(null);
                    }}
                    className="h-7 rounded bg-[#252B36] hover:bg-[#303847] border border-[#363E4E] text-[11px] font-medium text-[#ECEEF2] transition-colors"
                    title="Copy selected clip(s) (Ctrl+C)"
                  >
                    Copy
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (!selectedClipIds.has(clip.id)) {
                        onSelectClips([clip.id], track.id);
                      }
                      onDuplicateSelectedClips?.();
                      setAudioClipMenu(null);
                    }}
                    className="h-7 rounded bg-[#252B36] hover:bg-[#303847] border border-[#363E4E] text-[11px] font-medium text-[#ECEEF2] transition-colors"
                    title="Duplicate selected clip(s) (Ctrl+D)"
                  >
                    Duplicate
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    if (selectedClipIds.has(clip.id) && selectedClipIds.size > 1 && onDeleteClipsBatch) {
                      onDeleteClipsBatch(Array.from(selectedClipIds));
                    } else {
                      onDeleteAudioClip(track.id, clip.id);
                    }
                    setAudioClipMenu(null);
                  }}
                  className="w-full h-7 rounded bg-[#272D39] hover:bg-[#DC2626]/25 border border-[#363E4E] hover:border-[#EF4444]/60 text-[11px] font-medium text-[#FCA5A5] transition-colors"
                >
                  {selectedClipIds.has(clip.id) && selectedClipIds.size > 1
                    ? `Delete ${selectedClipIds.size} Clips`
                    : 'Delete Clip'}
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Track Right-Click Context Menu */}
      {trackContextMenu && (() => {
        const track = trackById.get(trackContextMenu.trackId);
        if (!track) return null;
        const kids = childTracksByParent.get(track.id) ?? [];
        const hasChildren = kids.length > 0;
        const parentTrack =
          track.groupParentId && track.groupParentId !== track.id
            ? trackById.get(track.groupParentId) ?? null
            : null;
        const colorSwatches = [
          ...TRACK_COLORS,
          '#EF4444',
          '#38BDF8',
          '#A78BFA',
          '#10B981',
          '#F472B6',
          '#94A3B8',
        ];
        return (
          <div
            data-floating-popover="true"
            className="fixed z-50 w-56 rounded-lg bg-[#1A1E26] border border-[#323846] shadow-2xl p-2 text-xs text-[#ECEEF2] select-none"
            style={{ left: trackContextMenu.x, top: trackContextMenu.y }}
            onMouseDown={(e) => e.stopPropagation()}
            onContextMenu={(e) => e.preventDefault()}
          >
            <div className="px-2 pb-1.5 mb-1 border-b border-[#2A303D] flex items-center gap-2 min-w-0">
              <span
                className="w-2.5 h-2.5 rounded-[3px] shrink-0"
                style={{ backgroundColor: track.color }}
              />
              <span className="font-semibold truncate">{track.name}</span>
            </div>

            <button
              type="button"
              onClick={() => {
                startEditingTrackName(track);
                setTrackContextMenu(null);
              }}
              className="w-full px-2 py-1.5 rounded flex items-center gap-2 hover:bg-[#262C38] text-left transition-colors"
            >
              <Pencil className="w-3.5 h-3.5 text-[#94A3B8]" />
              <span>Edit Name</span>
            </button>

            {/* Color Swatches + Custom Color Picker */}
            <div className="px-2 py-1.5">
              <div className="text-[10px] font-medium text-[#8E96A4] mb-1.5">Track Color</div>
              <div className="flex flex-wrap items-center gap-1.5">
                {colorSwatches.map((hex) => (
                  <button
                    key={hex}
                    type="button"
                    onClick={() => {
                      onUpdateTrack(track.id, { color: hex });
                    }}
                    className={`w-4.5 h-4.5 rounded-[4px] border transition-transform hover:scale-110 ${
                      track.color.toLowerCase() === hex.toLowerCase()
                        ? 'border-white ring-1 ring-white/50'
                        : 'border-black/40'
                    }`}
                    style={{ backgroundColor: hex }}
                    title={hex}
                  />
                ))}
                <label
                  className="w-4.5 h-4.5 rounded-[4px] border border-[#3B4252] bg-[#111317] flex items-center justify-center cursor-pointer text-[9px] text-[#CBD5E1] hover:border-white"
                  title="Pick custom color"
                >
                  +
                  <input
                    type="color"
                    value={/^#[0-9a-fA-F]{6}$/.test(track.color) ? track.color : '#4E8CC7'}
                    onChange={(e) => onUpdateTrack(track.id, { color: e.target.value })}
                    className="sr-only"
                  />
                </label>
              </div>
            </div>

            <div className="my-1 border-t border-[#2A303D]" />

            {!parentTrack && (
              <button
                type="button"
                onClick={() => {
                  setGroupingParentId((cur) => (cur === track.id ? null : track.id));
                  setTrackContextMenu(null);
                }}
                className="w-full px-2 py-1.5 rounded flex items-center gap-2 hover:bg-[#262C38] text-left transition-colors"
              >
                <Layers className="w-3.5 h-3.5 text-[#60A5FA]" />
                <span>
                  {groupingParentId === track.id ? 'Exit Grouping Mode' : 'Group Tracks Here (G)'}
                </span>
              </button>
            )}

            {hasChildren && (
              <button
                type="button"
                onClick={() => {
                  onUpdateTrack(track.id, { groupCollapsed: !track.groupCollapsed });
                  setTrackContextMenu(null);
                }}
                className="w-full px-2 py-1.5 rounded flex items-center gap-2 hover:bg-[#262C38] text-left transition-colors"
              >
                {track.groupCollapsed ? (
                  <ChevronRight className="w-3.5 h-3.5 text-[#93C5FD]" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5 text-[#93C5FD]" />
                )}
                <span>
                  {track.groupCollapsed
                    ? `Show Children (${kids.length})`
                    : `Hide Children (${kids.length})`}
                </span>
              </button>
            )}

            {parentTrack && (
              <button
                type="button"
                onClick={() => {
                  assignTrackToGroup(track.id, null);
                  setTrackContextMenu(null);
                }}
                className="w-full px-2 py-1.5 rounded flex items-center gap-2 hover:bg-[#262C38] text-left transition-colors"
              >
                <X className="w-3.5 h-3.5 text-[#93C5FD]" />
                <span>Remove from "{parentTrack.name}"</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                onOpenTrackEffects(track.id);
                setTrackContextMenu(null);
              }}
              className="w-full px-2 py-1.5 rounded flex items-center gap-2 hover:bg-[#262C38] text-left transition-colors"
            >
              <Sparkles className="w-3.5 h-3.5 text-[#E88D3F]" />
              <span>Open Effects</span>
            </button>

            <button
              type="button"
              onClick={() => {
                onToggleTrackAutomation?.(track.id);
                setTrackContextMenu(null);
              }}
              className="w-full px-2 py-1.5 rounded flex items-center gap-2 hover:bg-[#262C38] text-left transition-colors"
            >
              <Play className="w-3.5 h-3.5 text-[#E88D3F]" />
              <span>{track.automation?.isOpen ? 'Hide Automation' : 'Show Automation'}</span>
            </button>

            <div className="my-1 border-t border-[#2A303D]" />

            <div className="grid grid-cols-2 gap-1 mb-1">
              <button
                type="button"
                onClick={() => {
                  applyTrackUpdate(track, { muted: !track.muted });
                  setTrackContextMenu(null);
                }}
                className={`h-7 rounded border text-[11px] font-medium transition-colors ${
                  track.muted
                    ? 'bg-[#D97706] border-[#D97706] text-[#111317] font-semibold'
                    : 'bg-[#111317] border-[#2B303A] text-[#CBD5E1] hover:bg-[#262C38]'
                }`}
              >
                {track.muted ? 'Unmute' : 'Mute'}
              </button>
              <button
                type="button"
                onClick={() => {
                  applyTrackUpdate(track, { solo: !track.solo });
                  setTrackContextMenu(null);
                }}
                className={`h-7 rounded border text-[11px] font-medium transition-colors ${
                  track.solo
                    ? 'bg-[#4E8CC7] border-[#4E8CC7] text-[#111317] font-semibold'
                    : 'bg-[#111317] border-[#2B303A] text-[#CBD5E1] hover:bg-[#262C38]'
                }`}
              >
                {track.solo ? 'Unsolo' : 'Solo'}
              </button>
            </div>

            {onDuplicateTrack && (
              <button
                type="button"
                onClick={() => {
                  onDuplicateTrack(track.id);
                  setTrackContextMenu(null);
                }}
                className="w-full px-2 py-1.5 rounded flex items-center gap-2 hover:bg-[#262C38] text-left transition-colors"
              >
                <Copy className="w-3.5 h-3.5 text-[#94A3B8]" />
                <span>Duplicate Track</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                if (effectiveSelectedTrackIds.has(track.id) && effectiveSelectedTrackIds.size > 1 && onDeleteTracksBatch) {
                  onDeleteTracksBatch(Array.from(effectiveSelectedTrackIds));
                } else {
                  onDeleteTrack(track.id);
                }
                setTrackContextMenu(null);
              }}
              className="w-full px-2 py-1.5 rounded flex items-center gap-2 hover:bg-[#DC2626]/20 text-[#FCA5A5] text-left transition-colors"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>
                {effectiveSelectedTrackIds.has(track.id) && effectiveSelectedTrackIds.size > 1
                  ? `Delete ${effectiveSelectedTrackIds.size} Tracks`
                  : 'Delete Track'}
              </span>
            </button>
          </div>
        );
      })()}
    </section>
  );
};
