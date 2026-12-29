import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Folder,
  FolderOpen,
  FolderPlus,
  FileAudio,
  Play,
  Square,
  Plus,
  Search,
  Trash2,
  PanelLeftOpen,
  PanelLeftClose,
} from 'lucide-react';
import {
  ExplorerAudioItem,
  deleteStoredAsset,
  ensureBundledAudioLoaded,
  formatAudioDuration,
  isSupportedAudioFile,
  registerAudioBlob,
} from '../audio/audioStore';
import { audioEngine } from '../audio/audioEngine';
import { snapBeat } from '../utils/music';

export const DOMPIC_AUDIO_MIME = 'application/x-dompic-audio';

type ResolvedDropTarget =
  | {
      kind: 'sampler-pad';
      trackId: string;
      padIndex: number;
      label: string;
    }
  | {
      kind: 'timeline';
      trackId: string | null;
      highlightId: string | 'new';
      startBeat: number;
      isExistingAudio: boolean;
      label: string;
    };

interface ActivePointerDrag {
  item: ExplorerAudioItem;
  startX: number;
  startY: number;
  active: boolean;
}

interface DragGhostState {
  item: ExplorerAudioItem;
  x: number;
  y: number;
  label: string;
  valid: boolean;
}

function resolveAudioDropTarget(clientX: number, clientY: number): ResolvedDropTarget | null {
  const el = document.elementFromPoint(clientX, clientY);
  if (!el) return null;

  const padEl = el.closest<HTMLElement>('[data-sampler-pad-index]');
  if (padEl) {
    const trackId = padEl.dataset.samplerPadTrackId ?? '';
    const padIndex = Number(padEl.dataset.samplerPadIndex);
    const padLabel = padEl.dataset.samplerPadLabel ?? String(padIndex);
    if (trackId && Number.isFinite(padIndex)) {
      return {
        kind: 'sampler-pad',
        trackId,
        padIndex,
        label: `Load onto Pad ${padLabel}`,
      };
    }
  }

  const trackEl = el.closest<HTMLElement>('[data-drop-track-id]');
  if (trackEl) {
    const trackId = trackEl.dataset.dropTrackId ?? null;
    const trackKind = trackEl.dataset.dropTrackKind ?? '';
    const trackName = trackEl.dataset.dropTrackName ?? 'Sound Track';
    const surface = trackEl.dataset.dropSurface ?? 'lane';
    const isAudio = trackKind === 'audio';

    let startBeat = 0;
    if (surface === 'lane') {
      const beatWidth = Number(trackEl.dataset.beatWidth) || 36;
      const snap = Math.min(1, Number(trackEl.dataset.snapBeats) || 1);
      const rect = trackEl.getBoundingClientRect();
      const x = Math.max(0, clientX - rect.left);
      startBeat = Math.max(0, snapBeat(x / beatWidth, snap));
    }

    return {
      kind: 'timeline',
      trackId: isAudio ? trackId : null,
      highlightId: isAudio && trackId ? trackId : 'new',
      startBeat,
      isExistingAudio: isAudio,
      label: isAudio ? `Add to "${trackName}"` : 'Create new Sound Track',
    };
  }

  const newZone = el.closest<HTMLElement>('[data-drop-new="true"]');
  if (newZone) {
    const surface = newZone.dataset.dropSurface ?? 'empty';
    let startBeat = 0;
    if (surface === 'new-lane' || surface === 'timeline-bg') {
      const beatWidth = Number(newZone.dataset.beatWidth) || 36;
      const snap = Math.min(1, Number(newZone.dataset.snapBeats) || 1);
      const rect = newZone.getBoundingClientRect();
      const scrollOffset = surface === 'timeline-bg' ? newZone.scrollLeft : 0;
      const x = Math.max(0, clientX - rect.left + scrollOffset);
      startBeat = Math.max(0, snapBeat(x / beatWidth, snap));
    }

    return {
      kind: 'timeline',
      trackId: null,
      highlightId: 'new',
      startBeat,
      isExistingAudio: false,
      label: 'Create new Sound Track',
    };
  }

  return null;
}

interface FileExplorerSidebarProps {
  items: ExplorerAudioItem[];
  lyrics: string;
  onLyricsChange: (lyrics: string) => void;
  explorerEnabled?: boolean;
  onAddItems: (newItems: ExplorerAudioItem[]) => void;
  onRemoveItem: (id: string) => void;
  onQuickAddAudioClip: (item: ExplorerAudioItem) => void;
  onDropAudioItem: (trackId: string | null, item: ExplorerAudioItem, startBeat: number) => void;
  onAudioDragTargetChange: (targetId: string | 'new' | null) => void;
  onDropAudioToSamplerPad: (trackId: string, padIndex: number, item: ExplorerAudioItem) => void;
  onSamplerPadHoverChange: (hover: { trackId: string; padIndex: number } | null) => void;
}

const MIN_WIDTH = 190;
const MAX_WIDTH = 420;
const DEFAULT_WIDTH = 250;

export const FileExplorerSidebar: React.FC<FileExplorerSidebarProps> = ({
  items,
  lyrics,
  onLyricsChange,
  explorerEnabled = true,
  onAddItems,
  onRemoveItem,
  onQuickAddAudioClip,
  onDropAudioItem,
  onAudioDragTargetChange,
  onDropAudioToSamplerPad,
  onSamplerPadHoverChange,
}) => {
  const [width, setWidth] = useState(0); // Hidden to the left until widened or opened
  const [lastOpenWidth, setLastOpenWidth] = useState(DEFAULT_WIDTH);
  const [activeTab, setActiveTab] = useState<'explorer' | 'lyrics'>(
    explorerEnabled ? 'explorer' : 'lyrics'
  );
  const effectiveTab: 'explorer' | 'lyrics' = explorerEnabled ? activeTab : 'lyrics';
  const [addMenuOpen, setAddMenuOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [collapsedFolders, setCollapsedFolders] = useState<Set<string>>(new Set());
  const [previewingId, setPreviewingId] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const [dragGhost, setDragGhost] = useState<DragGhostState | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);
  const addMenuRef = useRef<HTMLDivElement>(null);
  const pointerDragRef = useRef<ActivePointerDrag | null>(null);
  const onDropAudioItemRef = useRef(onDropAudioItem);
  onDropAudioItemRef.current = onDropAudioItem;
  const onAudioDragTargetChangeRef = useRef(onAudioDragTargetChange);
  onAudioDragTargetChangeRef.current = onAudioDragTargetChange;
  const onDropAudioToSamplerPadRef = useRef(onDropAudioToSamplerPad);
  onDropAudioToSamplerPadRef.current = onDropAudioToSamplerPad;
  const onSamplerPadHoverChangeRef = useRef(onSamplerPadHoverChange);
  onSamplerPadHoverChangeRef.current = onSamplerPadHoverChange;

  useEffect(() => {
    const clearDrag = () => {
      pointerDragRef.current = null;
      document.body.style.cursor = '';
      setDragGhost(null);
      onAudioDragTargetChangeRef.current(null);
      onSamplerPadHoverChangeRef.current(null);
    };

    const handlePointerMove = (e: PointerEvent) => {
      const drag = pointerDragRef.current;
      if (!drag) return;
      if (e.buttons === 0) {
        clearDrag();
        return;
      }

      if (!drag.active) {
        if (Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) < 5) return;
        drag.active = true;
        document.body.style.cursor = 'grabbing';
      }

      const target = resolveAudioDropTarget(e.clientX, e.clientY);
      if (target?.kind === 'sampler-pad') {
        onAudioDragTargetChangeRef.current(null);
        onSamplerPadHoverChangeRef.current({ trackId: target.trackId, padIndex: target.padIndex });
      } else {
        onSamplerPadHoverChangeRef.current(null);
        onAudioDragTargetChangeRef.current(target?.kind === 'timeline' ? target.highlightId : null);
      }
      setDragGhost({
        item: drag.item,
        x: e.clientX,
        y: e.clientY,
        label: target ? target.label : 'Drag onto a track or sampler pad',
        valid: Boolean(target),
      });
    };

    const handlePointerUp = (e: PointerEvent) => {
      const drag = pointerDragRef.current;
      if (!drag) return;

      const wasActive = drag.active;
      const draggedItem = drag.item;
      clearDrag();

      if (!wasActive) return;
      const target = resolveAudioDropTarget(e.clientX, e.clientY);
      if (!target) return;
      if (target.kind === 'sampler-pad') {
        onDropAudioToSamplerPadRef.current(target.trackId, target.padIndex, draggedItem);
      } else {
        onDropAudioItemRef.current(target.trackId, draggedItem, target.startBeat);
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && pointerDragRef.current) {
        clearDrag();
      }
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('pointercancel', clearDrag);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('pointercancel', clearDrag);
      window.removeEventListener('keydown', handleKeyDown);
      clearDrag();
    };
  }, []);

  const isOpen = width >= 80;

  const toggleOpen = () => {
    if (isOpen) {
      setLastOpenWidth(width);
      setWidth(0);
    } else {
      setWidth(Math.max(MIN_WIDTH, lastOpenWidth));
    }
  };

  const handleResizePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const startX = e.clientX;
    const startWidth = isOpen ? width : 0;

    const onMove = (moveEvt: PointerEvent) => {
      const next = startWidth + (moveEvt.clientX - startX);
      if (next < 95) {
        setWidth(0);
      } else {
        const clamped = Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, next));
        setWidth(clamped);
        setLastOpenWidth(clamped);
      }
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const importFiles = async (fileList: FileList | null, preserveFolders: boolean) => {
    if (!fileList || fileList.length === 0) return;
    setImporting(true);
    setImportError(null);
    const added: ExplorerAudioItem[] = [];
    let skipped = 0;

    try {
      for (const file of Array.from(fileList)) {
        if (!isSupportedAudioFile(file)) {
          skipped++;
          continue;
        }
        let folder = '';
        if (preserveFolders) {
          const relPath = (file as File & { webkitRelativePath?: string }).webkitRelativePath ?? '';
          const parts = relPath.split('/').filter(Boolean);
          if (parts.length > 1) {
            folder = parts.slice(0, -1).join('/');
          }
        }
        try {
          const registered = await registerAudioBlob(file, file.name, folder);
          added.push(registered);
        } catch {
          skipped++;
        }
      }

      if (added.length > 0) {
        onAddItems(added);
      }
      if (skipped > 0 && added.length === 0) {
        setImportError('No supported audio files found (.mp3, .wav, .ogg).');
      } else if (skipped > 0) {
        setImportError(`Added ${added.length} file${added.length === 1 ? '' : 's'} (${skipped} unsupported skipped).`);
      }
    } finally {
      setImporting(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
      if (folderInputRef.current) folderInputRef.current.value = '';
    }
  };

  const handleTogglePreview = async (item: ExplorerAudioItem) => {
    if (previewingId === item.id) {
      audioEngine.stopPreview();
      setPreviewingId(null);
      return;
    }
    setPreviewingId(item.id);
    if (item.builtIn) {
      await ensureBundledAudioLoaded(item);
    }
    const ok = await audioEngine.previewAudioAsset(item.id, () => {
      setPreviewingId((cur) => (cur === item.id ? null : cur));
    });
    if (!ok) {
      setPreviewingId(null);
      setImportError(`Could not play "${item.name}". Try re-importing the file.`);
    }
  };

  const handleDelete = (item: ExplorerAudioItem) => {
    if (previewingId === item.id) {
      audioEngine.stopPreview();
      setPreviewingId(null);
    }
    void deleteStoredAsset(item.id);
    onRemoveItem(item.id);
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (i) => i.name.toLowerCase().includes(q) || i.folder.toLowerCase().includes(q)
    );
  }, [items, search]);

  type FolderNode = {
    name: string;
    path: string;
    subfolders: Map<string, FolderNode>;
    files: ExplorerAudioItem[];
    totalCount: number;
  };

  const folderTree = useMemo(() => {
    const rootNode: FolderNode = {
      name: '',
      path: '',
      subfolders: new Map(),
      files: [],
      totalCount: 0,
    };
    for (const item of filtered) {
      const parts = item.folder ? item.folder.split('/').filter(Boolean) : [];
      let cur = rootNode;
      cur.totalCount += 1;
      for (let i = 0; i < parts.length; i++) {
        const seg = parts[i];
        const nextPath = cur.path ? `${cur.path}/${seg}` : seg;
        let child = cur.subfolders.get(seg);
        if (!child) {
          child = {
            name: seg,
            path: nextPath,
            subfolders: new Map(),
            files: [],
            totalCount: 0,
          };
          cur.subfolders.set(seg, child);
        }
        child.totalCount += 1;
        cur = child;
      }
      cur.files.push(item);
    }
    return rootNode;
  }, [filtered]);

  const toggleFolder = (folder: string) => {
    setCollapsedFolders((prev) => {
      const next = new Set(prev);
      if (next.has(folder)) next.delete(folder);
      else next.add(folder);
      return next;
    });
  };

  const formatSampleDuration = (sec: number): string => {
    if (!Number.isFinite(sec) || sec <= 0) return 'WAV';
    if (sec < 1) return `${sec.toFixed(1)}s`;
    return formatAudioDuration(sec);
  };

  const renderAudioRow = (item: ExplorerAudioItem, depth = 0) => {
    const isPlaying = previewingId === item.id;
    const isProtected = Boolean(item.builtIn);
    const padLeft = 8 + depth * 12;
    return (
      <div
        key={item.id}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          if ((e.target as HTMLElement).closest('button')) return;
          pointerDragRef.current = {
            item,
            startX: e.clientX,
            startY: e.clientY,
            active: false,
          };
        }}
        onDoubleClick={() => onQuickAddAudioClip(item)}
        className={`group flex items-center gap-1.5 py-1.5 pr-2 rounded-md hover:bg-[#222731] cursor-grab active:cursor-grabbing transition-colors touch-none ${
          dragGhost?.item.id === item.id ? 'bg-[#222731] ring-1 ring-[#4FA686]/60' : ''
        }`}
        style={{ paddingLeft: `${padLeft}px` }}
        title={`Drag "${item.name}" onto a Sound Track or timeline (or double-click to add)`}
      >
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            void handleTogglePreview(item);
          }}
          className={`w-5 h-5 rounded flex items-center justify-center shrink-0 transition-colors ${
            isPlaying
              ? 'bg-[#E86BB8] text-[#111317]'
              : 'bg-[#111317] text-[#8E96A4] hover:text-[#ECEEF2]'
          }`}
          aria-label={isPlaying ? `Stop ${item.name}` : `Preview ${item.name}`}
        >
          {isPlaying ? <Square className="w-2.5 h-2.5 fill-current" /> : <Play className="w-2.5 h-2.5 fill-current ml-0.5" />}
        </button>

        <FileAudio className="w-3.5 h-3.5 text-[#4FA686] shrink-0" />

        <span className="text-[11.5px] text-[#ECEEF2] truncate flex-1 min-w-0">
          {item.name}
        </span>

        <span
          className={`text-[10px] font-mono text-[#6B7382] shrink-0 tabular-nums ${
            isProtected ? '' : 'group-hover:hidden'
          }`}
        >
          {formatSampleDuration(item.durationSec)}
        </span>

        {!isProtected && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              handleDelete(item);
            }}
            className="hidden group-hover:flex w-5 h-5 rounded items-center justify-center text-[#8E96A4] hover:text-[#FCA5A5] hover:bg-[#111317] shrink-0"
            title="Remove from explorer"
            aria-label={`Remove ${item.name}`}
          >
            <Trash2 className="w-3 h-3" />
          </button>
        )}
      </div>
    );
  };

  const renderFolderNode = (node: FolderNode, depth: number): React.ReactNode => {
    const isCollapsed = collapsedFolders.has(node.path);
    const isDompicRoot = node.path === 'DompicStudio';
    const sortedSubfolders = Array.from(node.subfolders.values()).sort((a, b) =>
      a.name.localeCompare(b.name)
    );
    return (
      <div key={node.path} className="space-y-0.5">
        <button
          type="button"
          onClick={() => toggleFolder(node.path)}
          className="w-full py-1.5 pr-2 rounded flex items-center gap-1.5 text-left hover:bg-[#1E222A] transition-colors"
          style={{ paddingLeft: `${6 + depth * 12}px` }}
        >
          {isCollapsed ? (
            <ChevronRight className="w-3 h-3 text-[#6B7382] shrink-0" />
          ) : (
            <ChevronDown className="w-3 h-3 text-[#6B7382] shrink-0" />
          )}
          {isCollapsed ? (
            <Folder
              className={`w-3.5 h-3.5 shrink-0 ${isDompicRoot ? 'text-[#D96BC9]' : 'text-[#E88D3F]'}`}
            />
          ) : (
            <FolderOpen
              className={`w-3.5 h-3.5 shrink-0 ${isDompicRoot ? 'text-[#D96BC9]' : 'text-[#E88D3F]'}`}
            />
          )}
          <span
            className={`text-[11.5px] truncate flex-1 ${
              isDompicRoot ? 'font-semibold text-[#ECEEF2]' : 'font-medium text-[#C5CBD6]'
            }`}
          >
            {node.name}
          </span>
          <span className="text-[10px] text-[#6B7382] shrink-0 tabular-nums">
            {node.totalCount}
          </span>
        </button>
        {!isCollapsed && (
          <>
            {sortedSubfolders.map((sub) => renderFolderNode(sub, depth + 1))}
            {node.files.map((item) => renderAudioRow(item, depth + 1))}
          </>
        )}
      </div>
    );
  };

  return (
    <div className="relative flex shrink-0 h-full select-none z-20">
      {/* Hidden native file/folder pickers (Desktop only) */}
      {explorerEnabled && (
        <>
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept=".mp3,.wav,.ogg,audio/mpeg,audio/wav,audio/ogg"
            className="hidden"
            onChange={(e) => void importFiles(e.target.files, false)}
          />
          <input
            ref={folderInputRef}
            type="file"
            multiple
            webkitdirectory=""
            className="hidden"
            onChange={(e) => void importFiles(e.target.files, true)}
          />
        </>
      )}

      {/* Expandable Sidebar Body */}
      {isOpen && (
        <aside
          className="h-full bg-[#15181E] border-r border-[#2B303A] flex flex-col overflow-hidden"
          style={{ width }}
        >
          {/* Header */}
          <div className="h-9 shrink-0 px-1.5 border-b border-[#2B303A] flex items-center justify-between gap-1.5">
            {explorerEnabled ? (
              <div className="flex items-center gap-0.5 min-w-0 bg-[#111317] p-0.5 rounded border border-[#252A34]">
                <button
                  type="button"
                  onClick={() => setActiveTab('explorer')}
                  className={`px-2 py-1 rounded-[4px] text-[10px] font-semibold tracking-wider uppercase transition-colors ${
                    effectiveTab === 'explorer'
                      ? 'bg-[#252A34] text-[#ECEEF2] shadow-sm'
                      : 'text-[#6B7382] hover:text-[#C5CBD6]'
                  }`}
                >
                  Explorer
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAddMenuOpen(false);
                    setActiveTab('lyrics');
                  }}
                  className={`px-2 py-1 rounded-[4px] text-[10px] font-semibold tracking-wider uppercase transition-colors ${
                    effectiveTab === 'lyrics'
                      ? 'bg-[#252A34] text-[#ECEEF2] shadow-sm'
                      : 'text-[#6B7382] hover:text-[#C5CBD6]'
                  }`}
                >
                  Lyrics
                </button>
              </div>
            ) : (
              <span className="px-1 text-[11px] font-semibold tracking-wider uppercase text-[#8E96A4] truncate">
                Lyrics
              </span>
            )}
            <div className="flex items-center gap-1 shrink-0">
              {explorerEnabled && effectiveTab === 'explorer' && (
                <div className="relative" ref={addMenuRef}>
                  <button
                    type="button"
                    onClick={() => setAddMenuOpen((v) => !v)}
                    className="w-6 h-6 rounded bg-[#232832] border border-[#343A47] text-[#ECEEF2] hover:bg-[#2E3543] hover:border-[#E86BB8]/60 flex items-center justify-center transition-colors"
                    title="Add audio files or folders from your PC"
                    aria-label="Add files or folders"
                  >
                    <Plus className="w-3.5 h-3.5" />
                  </button>

                  {addMenuOpen && (
                    <div className="absolute right-0 top-7 z-50 w-44 rounded-md bg-[#1E222A] border border-[#343A47] shadow-2xl py-1">
                      <button
                        type="button"
                        onClick={() => {
                          setAddMenuOpen(false);
                          fileInputRef.current?.click();
                        }}
                        className="w-full px-3 py-2 flex items-center gap-2 text-xs text-[#ECEEF2] hover:bg-[#282D38] text-left"
                      >
                        <FileAudio className="w-3.5 h-3.5 text-[#4FA686] shrink-0" />
                        <span>Add audio files</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setAddMenuOpen(false);
                          folderInputRef.current?.click();
                        }}
                        className="w-full px-3 py-2 flex items-center gap-2 text-xs text-[#ECEEF2] hover:bg-[#282D38] text-left"
                      >
                        <FolderPlus className="w-3.5 h-3.5 text-[#E88D3F] shrink-0" />
                        <span>Add folder</span>
                      </button>
                    </div>
                  )}
                </div>
              )}

              <button
                type="button"
                onClick={toggleOpen}
                className="w-6 h-6 rounded text-[#8E96A4] hover:text-[#ECEEF2] hover:bg-[#232832] flex items-center justify-center transition-colors"
                title={effectiveTab === 'lyrics' ? 'Hide lyrics panel' : 'Hide file explorer'}
                aria-label={effectiveTab === 'lyrics' ? 'Hide lyrics panel' : 'Hide file explorer'}
              >
                <PanelLeftClose className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {effectiveTab === 'lyrics' ? (
            <div className="flex-1 min-h-0 flex flex-col bg-[#111317]">
              <textarea
                value={lyrics}
                onChange={(e) => onLyricsChange(e.target.value)}
                onPointerDown={(e) => e.stopPropagation()}
                placeholder="Write lyrics, song ideas, or notes here...&#10;&#10;Saved automatically inside your .dsp project."
                aria-label="Project lyrics"
                className="flex-1 w-full h-full resize-none bg-[#111317] text-[#ECEEF2] placeholder:text-[#565E6E] p-3 text-[13px] leading-relaxed font-sans focus:outline-none daw-scroll select-text"
              />
            </div>
          ) : (
            <>
              {/* Search box */}
              {items.length > 0 && (
                <div className="px-2 py-2 border-b border-[#222731]">
                  <div className="relative flex items-center">
                    <Search className="w-3 h-3 text-[#6B7382] absolute left-2 pointer-events-none" />
                    <input
                      type="text"
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      placeholder="Filter sounds..."
                      className="w-full h-7 pl-6 pr-2 rounded bg-[#111317] border border-[#2B303A] text-[11px] text-[#ECEEF2] placeholder:text-[#6B7382] focus:outline-none focus:border-[#E86BB8]/60"
                    />
                  </div>
                </div>
              )}

              {importError && (
                <div className="mx-2 mt-2 px-2 py-1.5 rounded bg-[#E88D3F]/10 border border-[#E88D3F]/30 text-[10.5px] text-[#F5C58A] flex items-center justify-between gap-2">
                  <span className="truncate">{importError}</span>
                  <button
                    type="button"
                    onClick={() => setImportError(null)}
                    className="text-[#8E96A4] hover:text-white shrink-0"
                  >
                    ×
                  </button>
                </div>
              )}

              {/* Explorer list */}
              <div className="flex-1 overflow-y-auto daw-scroll p-1.5 space-y-0.5">
                {importing && (
                  <div className="px-2 py-2 text-[11px] text-[#E88D3F] animate-pulse">
                    Importing audio...
                  </div>
                )}

                {items.length === 0 && !importing ? (
                  <div className="px-3 py-8 text-center space-y-3">
                    <Folder className="w-6 h-6 text-[#6B7382] mx-auto" />
                    <div className="space-y-1">
                      <p className="text-xs font-medium text-[#ECEEF2]">PC Sound Explorer</p>
                      <p className="text-[11px] text-[#8E96A4] leading-relaxed">
                        Add <span className="text-[#C5CBD6]">.mp3</span>, <span className="text-[#C5CBD6]">.wav</span>, or{' '}
                        <span className="text-[#C5CBD6]">.ogg</span> files or folders, then drag them onto the timeline.
                      </p>
                    </div>
                    <div className="flex flex-col gap-1.5 pt-1">
                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        className="h-7 px-3 rounded bg-[#232832] border border-[#343A47] text-[11px] font-medium text-[#ECEEF2] hover:bg-[#2E3543] transition-colors"
                      >
                        + Add Audio Files
                      </button>
                      <button
                        type="button"
                        onClick={() => folderInputRef.current?.click()}
                        className="h-7 px-3 rounded bg-[#111317] border border-[#2B303A] text-[11px] font-medium text-[#C5CBD6] hover:text-white hover:border-[#3E4554] transition-colors"
                      >
                        + Add Folder
                      </button>
                    </div>
                  </div>
                ) : filtered.length === 0 ? (
                  <p className="px-3 py-6 text-center text-[11px] text-[#6B7382]">
                    No matches for "{search}"
                  </p>
                ) : (
                  <>
                    {Array.from(folderTree.subfolders.values())
                      .sort((a, b) => {
                        if (a.path === 'DompicStudio') return -1;
                        if (b.path === 'DompicStudio') return 1;
                        return a.name.localeCompare(b.name);
                      })
                      .map((node) => renderFolderNode(node, 0))}
                    {folderTree.files.map((item) => renderAudioRow(item, 0))}
                  </>
                )}
              </div>
            </>
          )}
        </aside>
      )}

      {/* Slim left-edge drag/toggle rail (always accessible even when hidden) */}
      <div
        onPointerDown={handleResizePointerDown}
        className={`relative h-full shrink-0 flex flex-col items-center justify-center transition-colors ${
          isOpen
            ? 'w-1.5 bg-transparent hover:bg-[#E86BB8]/60 cursor-ew-resize'
            : 'w-5 bg-[#15181E] border-r border-[#2B303A] hover:bg-[#222731] cursor-ew-resize'
        }`}
        title={
          isOpen
            ? explorerEnabled
              ? 'Drag to resize or hide sidebar'
              : 'Drag to resize or hide lyrics panel'
            : explorerEnabled
              ? 'Drag right or click to open Explorer / Lyrics'
              : 'Drag right or click to open Lyrics'
        }
      >
        {!isOpen && (
          <button
            type="button"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={toggleOpen}
            className="w-full h-24 flex flex-col items-center justify-center gap-1.5 text-[#8E96A4] hover:text-[#ECEEF2] transition-colors"
            aria-label={explorerEnabled ? 'Open file explorer or lyrics' : 'Open lyrics panel'}
          >
            <PanelLeftOpen className="w-3 h-3 text-[#E86BB8]" />
          </button>
        )}
      </div>

      {/* Floating drag preview pill (pointer-events-none so elementFromPoint hits the track/lane below) */}
      {dragGhost && (
        <div
          className={`fixed z-[9999] pointer-events-none flex items-center gap-2 px-2.5 py-1.5 rounded-md shadow-2xl border backdrop-blur-sm max-w-[260px] ${
            dragGhost.valid
              ? 'bg-[#17231E]/95 border-[#4FA686]/80 text-[#ECEEF2]'
              : 'bg-[#1A1E26]/95 border-[#3A4150] text-[#C5CBD6]'
          }`}
          style={{
            left: dragGhost.x + 14,
            top: dragGhost.y + 12,
          }}
        >
          <FileAudio className={`w-3.5 h-3.5 shrink-0 ${dragGhost.valid ? 'text-[#6EE7B7]' : 'text-[#8E96A4]'}`} />
          <div className="min-w-0">
            <div className="text-[11.5px] font-medium truncate leading-tight">
              {dragGhost.item.name}
            </div>
            <div className={`text-[10px] leading-tight mt-0.5 ${dragGhost.valid ? 'text-[#9BE2C6]' : 'text-[#8E96A4]'}`}>
              {dragGhost.label}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
