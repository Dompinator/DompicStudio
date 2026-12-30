import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Piano, Sliders, ChevronDown, ChevronUp, AudioWaveform, Plug, LayoutGrid, Waves, Sparkles, Drum } from 'lucide-react';
import {
  AudioClip,
  BEATS_PER_BAR,
  BottomDockTab,
  DEFAULT_CLIP_BEATS,
  DEFAULT_PIANO_PARAMS,
  DEFAULT_VST_PARAMS,
  DawState,
  DompicDrumsKitId,
  DompicDrumsParams,
  DompicWaveParams,
  MIN_CLIP_BEATS,
  MidiClip,
  MidiNote,
  MiniPluginId,
  MiniPluginParams,
  PianoParams,
  PianoPresetId,
  SamplerPad,
  TRACK_COLORS,
  TRACK_FX_CATALOG,
  Track,
  TrackAutoTuneConfig,
  TrackFxId,
  TrackFxParams,
  VstPluginRef,
  VstPreviewParams,
  cloneTrackFxParams,
  createDefaultDompicDrumsParams,
  createDefaultDompicWaveParams,
  createDefaultMiniPluginParams,
  createDefaultSamplerPads,
  getClipTotalBeats,
  getInstrumentMeta,
  getMiniPluginDef,
  getTrackFxParams,
} from './types/daw';
import { DompicWavePresetDef } from './types/dompicWave';
import {
  COMPUTER_KEY_OFFSETS,
  ScaleId,
  createId,
  formatBarLength,
  midiToNoteName,
  snapBeat,
} from './utils/music';
import { exportProjectToMidiFile } from './utils/midiExport';
import { ImportedMidiClipData } from './utils/midiImport';
import { AudioExportFormat, collectTrackOfflineEvents, exportProjectToAudioFile } from './utils/audioExport';
import { AutomationPoint, DEFAULT_AUTOMATION_TARGET_ID } from './types/automation';
import { audioEngine } from './audio/audioEngine';
import { groupSimultaneousArpNotes } from './audio/instruments';
import { preloadDrumKitSamples, preloadProjectDrumSamples } from './audio/drumKits';
import {
  ExplorerAudioItem,
  ensureBundledAudioLoaded,
  listBundledDesktopSamples,
  loadExplorerItems,
  saveExplorerItems,
} from './audio/audioStore';
import {
  DesktopUpdateInfo,
  HostHealthStatus,
  TrackSequenceSyncItem,
  checkForDesktopUpdate,
  isDesktopApp,
  triggerDesktopUpdate,
  vstBridge,
} from './audio/vstBridge';
import {
  DompicLibraryStatus,
  getDompicLibraryStatus,
  pickDompicFolderOnPc,
  setDompicLibraryRoot,
} from './services/dompicWaveLibrary';
import {
  ProjectRecord,
  createProject,
  deleteProject,
  downloadProjectDsp,
  importProjectFromDspFile,
  listProjects,
  renameProject,
  saveProjectState,
} from './services/projectService';
import { TopTransportBar } from './components/TopTransportBar';
import { TrackTimelineScene } from './components/TrackTimelineScene';
import { InstrumentDock, VstTrackLoadState } from './components/InstrumentDock';
import { PianoRollEditor } from './components/PianoRollEditor';
import { AddVstModal } from './components/AddVstModal';
import { MiniPluginModal } from './components/MiniPluginModal';
import { MorePluginsModal } from './components/MorePluginsModal';
import { VstHostModal } from './components/VstHostModal';
import {
  CatalogPluginItem,
  buildPluginCatalog,
  loadStarredPluginIds,
  saveStarredPluginIds,
} from './utils/pluginCatalog';
import { ProjectsDashboard } from './components/ProjectsDashboard';
import { FileExplorerSidebar } from './components/FileExplorerSidebar';
import { SoundTrackDock } from './components/SoundTrackDock';
import { SamplerDock } from './components/SamplerDock';
import { DompicDrumsDock } from './components/DompicDrumsDock';
import { DompicWaveModal } from './components/dompicwave/DompicWaveModal';
import { CopiedTrackFxClipboard, TrackEffectsDock } from './components/TrackEffectsDock';
import { PlayablePiano } from './components/PlayablePiano';
import {
  TUTORIAL_DEFINITIONS,
  TutorialActionId,
  TutorialCoachmark,
  TutorialId,
} from './components/TutorialOverlay';

const STORAGE_KEY = 'klang-studio-daw-v1';
const GLOBAL_VST_LIBRARY_KEY = 'dompic-studio-vst-library-v1';

function mergeVstLibraries(base: VstPluginRef[], incoming: VstPluginRef[]): VstPluginRef[] {
  const seen = new Set<string>();
  const out: VstPluginRef[] = [];
  for (const p of [...base, ...incoming]) {
    const key = (p.path || p.id || '').toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(p);
  }
  return out;
}

function loadGlobalVstLibrary(): VstPluginRef[] {
  try {
    const raw = window.localStorage.getItem(GLOBAL_VST_LIBRARY_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed as VstPluginRef[];
    }
    return [];
  } catch {
    return [];
  }
}

function saveGlobalVstLibrary(library: VstPluginRef[]): void {
  try {
    window.localStorage.setItem(GLOBAL_VST_LIBRARY_KEY, JSON.stringify(library));
  } catch {
    // Ignore localStorage quota issues
  }
}

const INITIAL_STATE: DawState = {
  projectName: 'Untitled Session',
  bpm: 120,
  tracks: [], // Starts empty as requested
  vstLibrary: [],
  selectedTrackId: null,
  selectedClipId: null,
  bottomTab: 'instrument',
  snapBeats: 4, // 1 Bar snap on timeline
  pianoRollSnapBeats: 0.25, // 1/16 note snap in piano roll
  loopEnabled: true,
  loopStartBeat: 0,
  loopEndBeat: 16,
  metronomeEnabled: false,
  totalBars: 16,
  lyrics: '',
};

function loadSavedState(): DawState {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return INITIAL_STATE;
    const parsed = JSON.parse(raw) as Partial<DawState>;
    return {
      ...INITIAL_STATE,
      ...parsed,
      tracks: Array.isArray(parsed.tracks) ? parsed.tracks : [],
      vstLibrary: Array.isArray(parsed.vstLibrary) ? parsed.vstLibrary : [],
      lyrics: typeof parsed.lyrics === 'string' ? parsed.lyrics : '',
    };
  } catch {
    return INITIAL_STATE;
  }
}

export default function App() {
  const [projects, setProjects] = useState<ProjectRecord[]>([]);
  const [projectsLoading, setProjectsLoading] = useState(true);
  const [projectsError, setProjectsError] = useState<string | null>(null);
  const [libraryStatus, setLibraryStatus] = useState<DompicLibraryStatus | null>(null);
  const [activeProjectId, setActiveProjectId] = useState<string | null>(null);
  const [saveStatus, setSaveStatus] = useState<'saved' | 'saving' | 'error'>('saved');

  const [state, setState] = useState<DawState>(() => INITIAL_STATE);
  const [globalVstLibrary, setGlobalVstLibrary] = useState<VstPluginRef[]>(() => loadGlobalVstLibrary());
  const [starredPluginIds, setStarredPluginIds] = useState<string[]>(() => loadStarredPluginIds());
  const [morePluginsOpen, setMorePluginsOpen] = useState(false);
  const pluginCatalog = useMemo(
    () => buildPluginCatalog(globalVstLibrary),
    [globalVstLibrary]
  );
  const [explorerItems, setExplorerItems] = useState<ExplorerAudioItem[]>(() => loadExplorerItems());
  const [bundledExplorerItems, setBundledExplorerItems] = useState<ExplorerAudioItem[]>([]);
  const allExplorerItems = useMemo(
    () => [...bundledExplorerItems, ...explorerItems],
    [bundledExplorerItems, explorerItems]
  );
  const [scrollResetToken, setScrollResetToken] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [playheadBeat, setPlayheadBeat] = useState(0);
  const [dockHeight, setDockHeight] = useState(300);
  const [dockCollapsed, setDockCollapsed] = useState(false);
  const [dockKeysOpen, setDockKeysOpen] = useState(false);
  const [liveKeyboardNotes, setLiveKeyboardNotes] = useState<number[]>([]);
  const [addVstOpen, setAddVstOpen] = useState(false);
  const [vstHostModalOpen, setVstHostModalOpen] = useState(false);
  const [dompicWaveTrackId, setDompicWaveTrackId] = useState<string | null>(null);
  const [pluginModalTrackId, setPluginModalTrackId] = useState<string | null>(null);
  const [dompicWaveTabReq, setDompicWaveTabReq] = useState<{
    tab: 'voice' | 'effects' | 'matrix';
    seq: number;
  } | null>(null);
  const [activeTutorial, setActiveTutorial] = useState<{
    id: TutorialId;
    stepIdx: number;
  } | null>(null);
  const [tutorialScaleCommand, setTutorialScaleCommand] = useState<{
    enabled: boolean;
    root: number;
    scaleId: ScaleId;
    seq: number;
  } | null>(null);
  const [hostStatus, setHostStatus] = useState<HostHealthStatus>({ connected: false });
  const [vstLoadStates, setVstLoadStates] = useState<Record<string, VstTrackLoadState>>({});
  const [updateInfo, setUpdateInfo] = useState<DesktopUpdateInfo | null>(null);
  const [isUpdating, setIsUpdating] = useState(false);
  const [updateError, setUpdateError] = useState<string | null>(null);
  const [selectedClipIds, setSelectedClipIds] = useState<Set<string>>(() => new Set());
  const [selectedTrackIds, setSelectedTrackIds] = useState<Set<string>>(() => new Set());
  const [isExportingAudio, setIsExportingAudio] = useState(false);
  const [exportNotice, setExportNotice] = useState<{ kind: 'info' | 'error'; text: string } | null>(null);
  const [externalAudioDropTarget, setExternalAudioDropTarget] = useState<string | 'new' | null>(null);
  const [externalSamplerPadHover, setExternalSamplerPadHover] = useState<{ trackId: string; padIndex: number } | null>(null);
  const [copiedTrackFx, setCopiedTrackFx] = useState<CopiedTrackFxClipboard | null>(null);
  const [draggingFxSource, setDraggingFxSource] = useState<{
    sourceTrackId: string;
    fxId?: TrackFxId;
    label: string;
  } | null>(null);
  const lastSavedSignatureRef = useRef<string>('');
  const saveTimerRef = useRef<number | null>(null);
  const loadedProjectHostRef = useRef<string | null>(null);
  const lastUpdateCheckRef = useRef<number>(0);
  const globalVstLibraryRef = useRef<VstPluginRef[]>(globalVstLibrary);
  globalVstLibraryRef.current = globalVstLibrary;
  const activeProjectIdRef = useRef<string | null>(activeProjectId);
  activeProjectIdRef.current = activeProjectId;
  const projectsRef = useRef<ProjectRecord[]>(projects);
  projectsRef.current = projects;
  const isPlayingRef = useRef(isPlaying);
  isPlayingRef.current = isPlaying;
  const schedulerRunIdRef = useRef(0);
  const selectedClipIdsRef = useRef<Set<string>>(selectedClipIds);
  selectedClipIdsRef.current = selectedClipIds;
  const selectedTrackIdsRef = useRef<Set<string>>(selectedTrackIds);
  selectedTrackIdsRef.current = selectedTrackIds;
  const lastSelectedTrackAnchorRef = useRef<string | null>(null);
  const clipboardClipsRef = useRef<
    Array<
      | { kind: 'midi'; trackId: string; clip: MidiClip }
      | { kind: 'audio'; trackId: string; clip: AudioClip }
    >
  >([]);
  const undoStackRef = useRef<string[]>([]);
  const redoStackRef = useRef<string[]>([]);
  const lastCommittedTracksRef = useRef<string>('');
  const pendingUndoSnapshotRef = useRef<string | null>(null);
  const historyTimerRef = useRef<number | null>(null);
  const applyingHistoryRef = useRef(false);
  const exportNoticeTimerRef = useRef<number | null>(null);
  const [historyCounts, setHistoryCounts] = useState<{ undoCount: number; redoCount: number }>({
    undoCount: 0,
    redoCount: 0,
  });

  const syncHistoryCounts = useCallback(() => {
    const undoCount = undoStackRef.current.length + (pendingUndoSnapshotRef.current !== null ? 1 : 0);
    const redoCount = redoStackRef.current.length;
    setHistoryCounts((prev) =>
      prev.undoCount === undoCount && prev.redoCount === redoCount ? prev : { undoCount, redoCount }
    );
  }, []);

  useEffect(() => {
    saveExplorerItems(explorerItems);
  }, [explorerItems]);

  useEffect(() => {
    if (!isDesktopApp()) return;
    let cancelled = false;
    void listBundledDesktopSamples().then((list) => {
      if (!cancelled && list.length > 0) {
        setBundledExplorerItems(list);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const buildSaveSignature = useCallback((s: DawState) => {
    return JSON.stringify({
      projectName: s.projectName,
      bpm: s.bpm,
      tracks: s.tracks,
      vstLibrary: s.vstLibrary,
      loopEnabled: s.loopEnabled,
      totalBars: s.totalBars,
      snapBeats: s.snapBeats,
      pianoRollSnapBeats: s.pianoRollSnapBeats,
      metronomeEnabled: s.metronomeEnabled,
      lyrics: s.lyrics,
    });
  }, []);

  const refreshProjectsAndFolder = useCallback(async () => {
    setProjectsLoading(true);
    setProjectsError(null);
    try {
      const [status, list] = await Promise.all([
        getDompicLibraryStatus().catch(() => null),
        listProjects(),
      ]);
      if (status) setLibraryStatus(status);
      setProjects(list);
      projectsRef.current = list;
      // One-time migration from older per-project VST lists into global persistent library
      if (window.localStorage.getItem(GLOBAL_VST_LIBRARY_KEY) === null) {
        const legacyProjectVsts = list.flatMap((p) => (Array.isArray(p.vstLibrary) ? p.vstLibrary : []));
        const draftVsts = loadSavedState().vstLibrary;
        const migrated = mergeVstLibraries(draftVsts, legacyProjectVsts);
        saveGlobalVstLibrary(migrated);
        globalVstLibraryRef.current = migrated;
        setGlobalVstLibrary(migrated);
      }
    } catch (err) {
      setProjectsError(err instanceof Error ? err.message : 'Failed to load .dsp projects.');
    } finally {
      setProjectsLoading(false);
    }
  }, []);

  // Load local .dsp projects immediately on mount (no login gate)
  useEffect(() => {
    void refreshProjectsAndFolder();
  }, [refreshProjectsAndFolder]);

  const handleConfigureFolder = useCallback(async () => {
    setProjectsError(null);
    try {
      const picked = await pickDompicFolderOnPc();
      if (!picked) return;
      const status = await setDompicLibraryRoot(picked);
      setLibraryStatus(status);
      const list = await listProjects();
      setProjects(list);
      projectsRef.current = list;
    } catch (err) {
      setProjectsError(err instanceof Error ? err.message : 'Failed to set DompicStudio folder.');
    }
  }, []);

  // Debounced autosave to localStorage (web) + local .dsp project file (avoids synchronous JSON.stringify spikes during startup/drag/playback)
  useEffect(() => {
    if (!activeProjectId) return;

    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
    }

    const targetProjectId = activeProjectId;
    const snapshot = state;
    saveTimerRef.current = window.setTimeout(() => {
      saveTimerRef.current = null;
      const sig = buildSaveSignature(snapshot);
      if (sig === lastSavedSignatureRef.current) return;

      // On desktop, real .dsp files are written asynchronously via Tauri spawn_blocking.
      // Skipping synchronous localStorage writes of large project JSON prevents main-thread hitches.
      if (!isDesktopApp()) {
        try {
          window.localStorage.setItem(STORAGE_KEY, JSON.stringify(snapshot));
        } catch {
          // Ignore quota issues
        }
      }

      const currentRecord = projectsRef.current.find((p) => p.id === targetProjectId);
      if (!currentRecord) {
        setSaveStatus('error');
        return;
      }
      setSaveStatus('saving');
      void saveProjectState(currentRecord, snapshot)
        .then((updated) => {
          lastSavedSignatureRef.current = sig;
          setSaveStatus('saved');
          setProjects((prev) =>
            prev
              .map((p) => (p.id === updated.id ? updated : p))
              .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
          );
        })
        .catch(() => {
          setSaveStatus('error');
        });
    }, 1200);

    return () => {
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
    };
  }, [state, activeProjectId, buildSaveSignature]);

  const handleOpenProject = useCallback(
    (proj: ProjectRecord) => {
      const nextState: DawState = {
        ...INITIAL_STATE,
        projectName: proj.name,
        bpm: proj.bpm,
        loopEnabled: proj.loopEnabled,
        totalBars: proj.totalBars,
        snapBeats: proj.snapBeats,
        pianoRollSnapBeats: proj.pianoRollSnapBeats,
        metronomeEnabled: proj.metronomeEnabled,
        tracks: Array.isArray(proj.tracks) ? proj.tracks : [],
        vstLibrary: globalVstLibraryRef.current,
        lyrics: typeof proj.lyrics === 'string' ? proj.lyrics : '',
        selectedTrackId: proj.tracks?.[0]?.id ?? null,
        selectedClipId: proj.tracks?.[0]?.clips?.[0]?.id ?? null,
      };
      lastSavedSignatureRef.current = buildSaveSignature(nextState);
      undoStackRef.current = [];
      redoStackRef.current = [];
      pendingUndoSnapshotRef.current = null;
      if (historyTimerRef.current !== null) {
        window.clearTimeout(historyTimerRef.current);
        historyTimerRef.current = null;
      }
      lastCommittedTracksRef.current = JSON.stringify(nextState.tracks);
      syncHistoryCounts();
      setState(nextState);
      audioEngine.setBpm(nextState.bpm);
      window.setTimeout(() => {
        void preloadProjectDrumSamples(nextState.tracks, audioEngine.getExistingContext() ?? undefined);
      }, 450);
      setActiveProjectId(proj.id);
      setSelectedClipIds(new Set());
      const firstTrackId = nextState.selectedTrackId;
      setSelectedTrackIds(firstTrackId ? new Set([firstTrackId]) : new Set());
      lastSelectedTrackAnchorRef.current = firstTrackId;
      setSaveStatus('saved');
      setPlayheadBeat(0);
      setScrollResetToken((n) => n + 1);
    },
    [buildSaveSignature, syncHistoryCounts]
  );

  const handleCreateProject = useCallback(
    async (name: string) => {
      setProjectsError(null);
      try {
        const created = await createProject(name, undefined, projectsRef.current);
        const nextList = [created, ...projectsRef.current];
        projectsRef.current = nextList;
        setProjects(nextList);
        handleOpenProject(created);
      } catch (err) {
        setProjectsError(err instanceof Error ? err.message : 'Failed to create .dsp project.');
      }
    },
    [handleOpenProject]
  );

  const handleImportDspFile = useCallback(
    async (file: File) => {
      setProjectsError(null);
      try {
        const imported = await importProjectFromDspFile(file, projectsRef.current);
        const nextList = [imported, ...projectsRef.current].sort(
          (a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)
        );
        projectsRef.current = nextList;
        setProjects(nextList);
        handleOpenProject(imported);
      } catch (err) {
        setProjectsError(err instanceof Error ? err.message : 'Failed to open .dsp file.');
      }
    },
    [handleOpenProject]
  );

  const handleRenameProject = useCallback(
    async (project: ProjectRecord, name: string) => {
      setProjectsError(null);
      try {
        const updated = await renameProject(project, name, projectsRef.current);
        setProjects((prev) =>
          prev
            .map((p) => (p.id === updated.id ? updated : p))
            .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
        );
        setState((prev) =>
          activeProjectId === updated.id ? { ...prev, projectName: updated.name } : prev
        );
      } catch (err) {
        setProjectsError(err instanceof Error ? err.message : 'Failed to rename project.');
      }
    },
    [activeProjectId]
  );

  const handleDeleteProject = useCallback(
    async (project: ProjectRecord) => {
      setProjectsError(null);
      try {
        await deleteProject(project);
        setProjects((prev) => prev.filter((p) => p.id !== project.id));
        if (activeProjectId === project.id) {
          setActiveProjectId(null);
        }
      } catch (err) {
        setProjectsError(err instanceof Error ? err.message : 'Failed to delete project.');
      }
    },
    [activeProjectId]
  );

  const handleExportDsp = useCallback(() => {
    const pid = activeProjectIdRef.current;
    if (!pid) return;
    const currentRecord = projectsRef.current.find((p) => p.id === pid);
    if (!currentRecord) return;
    downloadProjectDsp(currentRecord, stateRef.current);
  }, []);

  // Refs for accurate lookahead Web Audio scheduler
  const stateRef = useRef(state);
  stateRef.current = state;
  const playheadRef = useRef(playheadBeat);
  playheadRef.current = playheadBeat;
  const schedulerRef = useRef<{
    timerId: number | null;
    rafId: number | null;
    anchorTime: number;
    anchorBeat: number;
    lastScheduledBeat: number;
    lastMetronomeBeat: number;
    lastTickAudioNow: number;
    firedAudioKeys: Set<string>;
  }>({
    timerId: null,
    rafId: null,
    anchorTime: 0,
    anchorBeat: 0,
    lastScheduledBeat: -0.005,
    lastMetronomeBeat: -1,
    lastTickAudioNow: 0,
    firedAudioKeys: new Set(),
  });

  // Probe local Windows VST3 host bridge on mount and keep retrying while disconnected (desktop app only)
  const probeHost = useCallback(async (): Promise<HostHealthStatus> => {
    if (!isDesktopApp()) {
      const webStatus: HostHealthStatus = { connected: false };
      setHostStatus(webStatus);
      audioEngine.setDesktopHostConnected(false, 1);
      return webStatus;
    }
    const status = await vstBridge.checkHealth();
    setHostStatus(status);
    audioEngine.setDesktopHostConnected(status.connected, status.apiLevel ?? 1);
    return status;
  }, []);

  useEffect(() => {
    if (!isDesktopApp()) return;
    const timer = window.setTimeout(() => {
      void probeHost();
    }, 750);
    return () => window.clearTimeout(timer);
  }, [probeHost]);

  useEffect(() => {
    if (!isDesktopApp() || hostStatus.connected) return;
    const id = window.setInterval(() => {
      if (document.hidden) return;
      void probeHost();
    }, 3500);
    return () => window.clearInterval(id);
  }, [hostStatus.connected, probeHost]);

  // Check GitHub Releases for a newer desktop build on launch, on focus, and every 10 minutes
  const runUpdateCheck = useCallback(async (force = false): Promise<'found' | 'up-to-date' | 'web'> => {
    if (!isDesktopApp()) return 'web';
    const now = Date.now();
    if (!force && now - lastUpdateCheckRef.current < 180000) {
      return 'up-to-date';
    }
    lastUpdateCheckRef.current = now;
    const info = await checkForDesktopUpdate();
    if (info?.available) {
      setUpdateInfo(info);
      return 'found';
    }
    return 'up-to-date';
  }, []);

  useEffect(() => {
    if (!isDesktopApp()) return;
    // Defer initial update check so startup UI, projects, and VST host load smoothly first
    const startupTimer = window.setTimeout(() => {
      void runUpdateCheck(true);
    }, 6000);
    const interval = window.setInterval(() => {
      void runUpdateCheck(true);
    }, 10 * 60 * 1000);
    const onFocus = () => {
      void runUpdateCheck(false);
    };
    window.addEventListener('focus', onFocus);
    return () => {
      window.clearTimeout(startupTimer);
      window.clearInterval(interval);
      window.removeEventListener('focus', onFocus);
    };
  }, [runUpdateCheck]);

  const handleInstallUpdate = useCallback(async () => {
    if (!updateInfo) return;
    setIsUpdating(true);
    setUpdateError(null);
    try {
      await triggerDesktopUpdate(updateInfo.url);
    } catch (err) {
      setIsUpdating(false);
      setUpdateError(err instanceof Error ? err.message : 'Update failed.');
    }
  }, [updateInfo]);

  // Load a single VST3 track into the native Windows sidecar and record its live status
  const loadSingleVstTrack = useCallback(
    async (track: Track, openEditorAfterLoad = false, projectIdOverride?: string): Promise<boolean> => {
      if (track.kind !== 'vst' || !track.vstPluginPath) return false;
      const pid = projectIdOverride ?? activeProjectIdRef.current ?? '';
      setVstLoadStates((prev) => ({ ...prev, [track.id]: { status: 'loading' } }));
      const res = await vstBridge.loadPlugin(track.id, track.vstPluginPath, pid);
      if (res.ok) {
        await vstBridge.setTrackVolume(track.id, track.volume, track.muted);
        if ((hostStatus.apiLevel ?? 1) >= 2) {
          void vstBridge.syncSequences(
            stateRef.current.tracks
              .filter((t) => t.kind === 'vst')
              .map((t) => ({ trackId: t.id, events: collectTrackOfflineEvents(t) }))
          );
        }
        setVstLoadStates((prev) => ({ ...prev, [track.id]: { status: 'loaded' } }));
        if (openEditorAfterLoad) {
          void vstBridge.openPluginEditor(track.id);
        }
        return true;
      }
      setVstLoadStates((prev) => ({
        ...prev,
        [track.id]: { status: 'error', error: res.error || 'Failed to load VST3 plugin.' },
      }));
      return false;
    },
    []
  );

  // Automatically reload ALL VST3 tracks (with saved preset state) whenever a project opens or host connects
  useEffect(() => {
    if (!hostStatus.connected || !activeProjectId) {
      if (!activeProjectId) {
        loadedProjectHostRef.current = null;
      }
      return;
    }

    if (loadedProjectHostRef.current === activeProjectId) return;
    loadedProjectHostRef.current = activeProjectId;
    const targetProjectId = activeProjectId;

    const vstTracks = stateRef.current.tracks.filter(
      (t) => t.kind === 'vst' && Boolean(t.vstPluginPath)
    );

    let cancelled = false;
    void (async () => {
      await vstBridge.clearAllPlugins();
      if (cancelled) return;
      if (vstTracks.length === 0) {
        setVstLoadStates({});
        return;
      }
      // Mark all as loading up front so track headers show immediate feedback
      const initialMap: Record<string, VstTrackLoadState> = {};
      for (const t of vstTracks) {
        initialMap[t.id] = { status: 'loading' };
      }
      setVstLoadStates(initialMap);

      // Load sequentially with a short yield between plugins so the UI stays responsive
      for (const t of vstTracks) {
        if (cancelled) break;
        await loadSingleVstTrack(t, false, targetProjectId);
        await new Promise((resolve) => window.setTimeout(resolve, 80));
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [activeProjectId, hostStatus.connected, loadSingleVstTrack]);

  // Periodically auto-save all loaded VST3 plugin presets (Vital, Serum, etc.) to disk
  useEffect(() => {
    if (!hostStatus.connected || !activeProjectId) return;
    const pid = activeProjectId;

    const flushStates = (allowWhilePlaying = false) => {
      if (!allowWhilePlaying && isPlayingRef.current) return;
      const hasVst = stateRef.current.tracks.some((t) => t.kind === 'vst');
      if (!hasVst) return;
      void vstBridge.saveAllStates(pid);
    };

    const interval = window.setInterval(() => flushStates(false), 20000);
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        flushStates(true);
      }
    };
    const onBeforeUnload = () => {
      if (!isDesktopApp()) return;
      const hasVst = stateRef.current.tracks.some((t) => t.kind === 'vst');
      if (!hasVst || typeof navigator.sendBeacon !== 'function') return;
      navigator.sendBeacon(
        'http://127.0.0.1:47321/api/tracks/save-states',
        new Blob([JSON.stringify({ projectId: pid })], { type: 'application/json' })
      );
    };

    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('beforeunload', onBeforeUnload);
    };
  }, [hostStatus.connected, activeProjectId]);

  // Selected track & clip memoized
  const selectedTrack = useMemo(
    () => state.tracks.find((t) => t.id === state.selectedTrackId) ?? null,
    [state.tracks, state.selectedTrackId]
  );

  const selectedClip = useMemo(() => {
    if (!selectedTrack) return null;
    if (state.selectedClipId) {
      const match = selectedTrack.clips.find((c) => c.id === state.selectedClipId);
      if (match) return match;
    }
    return selectedTrack.clips[0] ?? null;
  }, [selectedTrack, state.selectedClipId]);

  // Keep live audio engine track map synced so merged group effects route children into their parent FX bus
  useEffect(() => {
    audioEngine.syncProjectTracks(state.tracks);
  }, [state.tracks]);

  const selectedParentTrack = useMemo(() => {
    if (!selectedTrack?.groupParentId || selectedTrack.groupParentId === selectedTrack.id) return null;
    return state.tracks.find((t) => t.id === selectedTrack.groupParentId) ?? null;
  }, [state.tracks, selectedTrack]);

  const effectiveEffectsTrack = useMemo(() => {
    if (selectedParentTrack?.mergeGroupEffects) return selectedParentTrack;
    return selectedTrack;
  }, [selectedParentTrack, selectedTrack]);

  const effectiveEffectsChildCount = useMemo(() => {
    if (!effectiveEffectsTrack) return 0;
    return state.tracks.filter(
      (t) => t.groupParentId === effectiveEffectsTrack.id && t.id !== effectiveEffectsTrack.id
    ).length;
  }, [state.tracks, effectiveEffectsTrack]);

  // Track debounced Undo/Redo history for arrangement edits (clips, notes, tracks)
  useEffect(() => {
    if (!activeProjectId) return;
    if (applyingHistoryRef.current) {
      applyingHistoryRef.current = false;
      lastCommittedTracksRef.current = JSON.stringify(state.tracks);
      return;
    }

    if (!lastCommittedTracksRef.current) {
      lastCommittedTracksRef.current = JSON.stringify(state.tracks);
      return;
    }

    if (historyTimerRef.current !== null) {
      window.clearTimeout(historyTimerRef.current);
    }
    const serializedNow = JSON.stringify(state.tracks);
    if (serializedNow === lastCommittedTracksRef.current) {
      historyTimerRef.current = null;
      if (pendingUndoSnapshotRef.current !== null) {
        pendingUndoSnapshotRef.current = null;
        syncHistoryCounts();
      }
      return;
    }
    if (pendingUndoSnapshotRef.current === null) {
      pendingUndoSnapshotRef.current = lastCommittedTracksRef.current;
      syncHistoryCounts();
    }
    historyTimerRef.current = window.setTimeout(() => {
      historyTimerRef.current = null;
      const baseSnapshot = pendingUndoSnapshotRef.current ?? lastCommittedTracksRef.current;
      if (serializedNow === baseSnapshot) {
        pendingUndoSnapshotRef.current = null;
        lastCommittedTracksRef.current = serializedNow;
        syncHistoryCounts();
        return;
      }
      undoStackRef.current.push(baseSnapshot);
      if (undoStackRef.current.length > 60) {
        undoStackRef.current.shift();
      }
      redoStackRef.current = [];
      pendingUndoSnapshotRef.current = null;
      lastCommittedTracksRef.current = serializedNow;
      syncHistoryCounts();
    }, 320);
  }, [state.tracks, activeProjectId, syncHistoryCounts]);

  const flushPendingHistory = useCallback(() => {
    if (historyTimerRef.current !== null) {
      window.clearTimeout(historyTimerRef.current);
      historyTimerRef.current = null;
    }
    const currentSerialized = JSON.stringify(stateRef.current.tracks);
    if (pendingUndoSnapshotRef.current !== null) {
      if (pendingUndoSnapshotRef.current !== currentSerialized) {
        undoStackRef.current.push(pendingUndoSnapshotRef.current);
        if (undoStackRef.current.length > 60) {
          undoStackRef.current.shift();
        }
        redoStackRef.current = [];
      }
      pendingUndoSnapshotRef.current = null;
      lastCommittedTracksRef.current = currentSerialized;
      syncHistoryCounts();
    }
  }, [syncHistoryCounts]);

  const handleUndo = useCallback(() => {
    flushPendingHistory();
    const prevSerialized = undoStackRef.current.pop();
    if (!prevSerialized) {
      syncHistoryCounts();
      return;
    }
    const currentSerialized = JSON.stringify(stateRef.current.tracks);
    redoStackRef.current.push(currentSerialized);
    syncHistoryCounts();
    try {
      const prevTracks = JSON.parse(prevSerialized) as Track[];
      applyingHistoryRef.current = true;
      lastCommittedTracksRef.current = prevSerialized;
      setState((prev) => {
        const trackExists = prevTracks.some((t) => t.id === prev.selectedTrackId);
        const clipExists = prevTracks.some((t) => t.clips.some((c) => c.id === prev.selectedClipId));
        return {
          ...prev,
          tracks: prevTracks,
          selectedTrackId: trackExists ? prev.selectedTrackId : prevTracks[0]?.id ?? null,
          selectedClipId: clipExists ? prev.selectedClipId : null,
        };
      });
    } catch {
      applyingHistoryRef.current = false;
    }
  }, [flushPendingHistory, syncHistoryCounts]);

  const handleRedo = useCallback(() => {
    flushPendingHistory();
    const nextSerialized = redoStackRef.current.pop();
    if (!nextSerialized) {
      syncHistoryCounts();
      return;
    }
    const currentSerialized = JSON.stringify(stateRef.current.tracks);
    undoStackRef.current.push(currentSerialized);
    syncHistoryCounts();
    try {
      const nextTracks = JSON.parse(nextSerialized) as Track[];
      applyingHistoryRef.current = true;
      lastCommittedTracksRef.current = nextSerialized;
      setState((prev) => {
        const trackExists = nextTracks.some((t) => t.id === prev.selectedTrackId);
        const clipExists = nextTracks.some((t) => t.clips.some((c) => c.id === prev.selectedClipId));
        return {
          ...prev,
          tracks: nextTracks,
          selectedTrackId: trackExists ? prev.selectedTrackId : nextTracks[0]?.id ?? null,
          selectedClipId: clipExists ? prev.selectedClipId : null,
        };
      });
    } catch {
      applyingHistoryRef.current = false;
    }
  }, [flushPendingHistory, syncHistoryCounts]);

  const showExportNotice = useCallback((kind: 'info' | 'error', text: string) => {
    if (exportNoticeTimerRef.current !== null) {
      window.clearTimeout(exportNoticeTimerRef.current);
    }
    setExportNotice({ kind, text });
    exportNoticeTimerRef.current = window.setTimeout(() => {
      exportNoticeTimerRef.current = null;
      setExportNotice(null);
    }, 8000);
  }, []);

  const hasAnyNotes = useMemo(
    () => state.tracks.some((t) => t.clips.some((c) => c.notes.length > 0)),
    [state.tracks]
  );

  const hasAnyAudioClips = useMemo(
    () => state.tracks.some((t) => (t.audioClips?.length ?? 0) > 0),
    [state.tracks]
  );

  // Dynamically compute effective loop end from rightmost clip (MIDI or Audio)
  const effectiveLoopEnd = useMemo(() => {
    let maxEnd = 0;
    for (const track of state.tracks) {
      for (const clip of track.clips) {
        maxEnd = Math.max(maxEnd, clip.startBeat + getClipTotalBeats(clip));
      }
      for (const clip of track.audioClips ?? []) {
        maxEnd = Math.max(maxEnd, clip.startBeat + clip.lengthBeats);
      }
    }
    if (maxEnd <= 0) return state.loopEndBeat;
    return Math.max(BEATS_PER_BAR, Math.ceil(maxEnd / BEATS_PER_BAR) * BEATS_PER_BAR);
  }, [state.tracks, state.loopEndBeat]);

  // Keep totalBars generous as user extends or adds clips
  useEffect(() => {
    const neededBars = Math.max(16, Math.ceil(effectiveLoopEnd / BEATS_PER_BAR) + 4);
    if (neededBars > state.totalBars) {
      setState((prev) => ({ ...prev, totalBars: neededBars }));
    }
  }, [effectiveLoopEnd, state.totalBars]);

  const buildVstSequencePayload = useCallback((tracks: Track[]): TrackSequenceSyncItem[] => {
    return tracks
      .filter((t) => t.kind === 'vst')
      .map((t) => ({
        trackId: t.id,
        events: collectTrackOfflineEvents(t),
      }));
  }, []);

  const computeEffectivePlayLoopEnd = useCallback((s: DawState): number => {
    let maxEnd = 0;
    for (const t of s.tracks) {
      for (const c of t.clips) {
        maxEnd = Math.max(maxEnd, c.startBeat + getClipTotalBeats(c));
      }
      for (const c of t.audioClips ?? []) {
        maxEnd = Math.max(maxEnd, c.startBeat + c.lengthBeats);
      }
    }
    return s.loopEnabled
      ? Math.max(BEATS_PER_BAR, maxEnd > 0 ? Math.ceil(maxEnd / BEATS_PER_BAR) * BEATS_PER_BAR : s.loopEndBeat)
      : Math.max(s.totalBars * BEATS_PER_BAR, maxEnd + BEATS_PER_BAR);
  }, []);

  // Keep native C++ VST3 sequencer & solo/mute state in sync whenever clips, BPM, or loop settings change
  useEffect(() => {
    if (!hostStatus.connected || !activeProjectId) return;
    const anySolo = state.tracks.some((t) => t.solo);
    for (const t of state.tracks) {
      if (t.kind === 'vst') {
        const effMuted = t.muted || (anySolo && !t.solo);
        void vstBridge.setTrackVolume(t.id, t.volume, effMuted);
      }
    }

    if ((hostStatus.apiLevel ?? 1) < 2) return;
    const timer = window.setTimeout(() => {
      const current = stateRef.current;
      void vstBridge.syncSequences(buildVstSequencePayload(current.tracks), {
        playing: isPlayingRef.current,
        bpm: current.bpm,
        positionBeats: playheadRef.current,
        loopEnabled: current.loopEnabled,
        loopStartBeat: 0,
        loopEndBeat: computeEffectivePlayLoopEnd(current),
      });
    }, 35);
    return () => window.clearTimeout(timer);
  }, [
    activeProjectId,
    hostStatus.connected,
    hostStatus.apiLevel,
    state.tracks,
    state.bpm,
    state.loopEnabled,
    state.totalBars,
    state.loopEndBeat,
    buildVstSequencePayload,
    computeEffectivePlayLoopEnd,
  ]);

  // Transport stop helper
  const stopScheduler = useCallback((resetToZero: boolean) => {
    schedulerRunIdRef.current += 1;
    const s = schedulerRef.current;
    if (s.timerId !== null) {
      window.clearInterval(s.timerId);
      s.timerId = null;
    }
    if (s.rafId !== null) {
      window.cancelAnimationFrame(s.rafId);
      s.rafId = null;
    }
    isPlayingRef.current = false;
    setIsPlaying(false);
    try {
      audioEngine.stopAllVoices(true);
    } catch {
      // Ignore audio shutdown issues so UI transport always recovers
    }
    if (resetToZero) {
      playheadRef.current = 0;
      setPlayheadBeat(0);
      setScrollResetToken((n) => n + 1);
    }
    if (hostStatus.connected) {
      const current = stateRef.current;
      void vstBridge.setTransport(
        false,
        current.bpm,
        resetToZero ? 0 : playheadRef.current,
        {
          loopEnabled: current.loopEnabled,
          loopStartBeat: 0,
          loopEndBeat: computeEffectivePlayLoopEnd(current),
        }
      );
      // Silently save all VST presets whenever playback pauses/stops so tweaks are never lost
      const pid = activeProjectIdRef.current ?? '';
      if (pid && current.tracks.some((t) => t.kind === 'vst')) {
        void vstBridge.saveAllStates(pid);
      }
    }
  }, [hostStatus.connected, computeEffectivePlayLoopEnd]);

  const handleExportAudio = useCallback(
    async (format: AudioExportFormat) => {
      if (isExportingAudio) return;
      if (isPlayingRef.current) {
        stopScheduler(false);
      }
      setIsExportingAudio(true);
      try {
        const res = await exportProjectToAudioFile(
          stateRef.current,
          format,
          activeProjectIdRef.current ?? ''
        );
        if (!res.ok) {
          showExportNotice('error', res.reason || 'Audio export failed.');
        } else if (res.hasVstWarning) {
          showExportNotice(
            'error',
            `Exported .${format}. ${res.vstFallbackReason || 'External VST3 tracks used preview synth audio.'}`
          );
        } else if ((res.vstRenderedCount ?? 0) > 0) {
          showExportNotice('info', `Exported .${format} with real VST3 plugin audio.`);
        } else {
          showExportNotice('info', `Exported .${format} mixdown.`);
        }
      } catch (err) {
        showExportNotice('error', err instanceof Error ? err.message : 'Audio export failed.');
      } finally {
        setIsExportingAudio(false);
      }
    },
    [isExportingAudio, stopScheduler, showExportNotice]
  );

  const startScheduler = useCallback(() => {
    const runId = ++schedulerRunIdRef.current;
    const s = schedulerRef.current;
    // Defensive cleanup so two schedulers can never run simultaneously
    if (s.timerId !== null) {
      window.clearInterval(s.timerId);
      s.timerId = null;
    }
    if (s.rafId !== null) {
      window.cancelAnimationFrame(s.rafId);
      s.rafId = null;
    }
    try {
      audioEngine.stopAllVoices(true);
    } catch {
      // Ignore voice stop errors
    }

    isPlayingRef.current = true;
    setIsPlaying(true);

    const launchLoop = () => {
      if (schedulerRunIdRef.current !== runId || !isPlayingRef.current) return;

      const currentAtStart = stateRef.current;
      audioEngine.setBpm(currentAtStart.bpm);
      const now = audioEngine.getCurrentTime();
      const startBeat = Math.max(0, playheadRef.current);
      s.anchorTime = now;
      s.anchorBeat = startBeat;
      s.lastScheduledBeat = startBeat - 0.005;
      s.lastMetronomeBeat = Math.floor(startBeat) - 1;
      s.lastTickAudioNow = now;
      s.firedAudioKeys.clear();

      if (hostStatus.connected) {
        const transportLoopEnd = computeEffectivePlayLoopEnd(currentAtStart);
        if ((hostStatus.apiLevel ?? 1) >= 2) {
          void vstBridge.syncSequences(buildVstSequencePayload(currentAtStart.tracks), {
            playing: true,
            bpm: currentAtStart.bpm,
            positionBeats: startBeat,
            loopEnabled: currentAtStart.loopEnabled,
            loopStartBeat: 0,
            loopEndBeat: transportLoopEnd,
          });
        } else {
          void vstBridge.setTransport(true, currentAtStart.bpm, startBeat, {
            loopEnabled: currentAtStart.loopEnabled,
            loopStartBeat: 0,
            loopEndBeat: transportLoopEnd,
          });
        }
      }

      const LOOKAHEAD_SEC = 0.18;
      let lastUiUpdateMs = 0;

      const tick = () => {
        if (schedulerRunIdRef.current !== runId || !isPlayingRef.current) return;
        // Skip scheduling while tab is hidden so notes never pile up against a throttled timer
        if (document.hidden) return;

        const currentState = stateRef.current;
        const secPerBeat = 60 / Math.max(40, currentState.bpm);
        const audioNow = audioEngine.getCurrentTime();
        const dtAudio = audioNow - s.lastTickAudioNow;
        s.lastTickAudioNow = audioNow;

        const elapsedBeats = (audioNow - s.anchorTime) / secPerBeat;
        let currentBeat = s.anchorBeat + elapsedBeats;

        // Loop boundary
        let maxEnd = 0;
        for (const t of currentState.tracks) {
          for (const c of t.clips) {
            maxEnd = Math.max(maxEnd, c.startBeat + getClipTotalBeats(c));
          }
          for (const c of t.audioClips ?? []) {
            maxEnd = Math.max(maxEnd, c.startBeat + c.lengthBeats);
          }
        }
        const loopEnd = currentState.loopEnabled
          ? Math.max(BEATS_PER_BAR, maxEnd > 0 ? Math.ceil(maxEnd / BEATS_PER_BAR) * BEATS_PER_BAR : currentState.loopEndBeat)
          : Math.max(currentState.totalBars * BEATS_PER_BAR, maxEnd + BEATS_PER_BAR);

        // Catch-up guard: if the tab slept/stalled (>0.35s jump or >2 beats behind),
        // fast-forward cleanly instead of spawning hundreds of missed notes in one frame!
        if (dtAudio > 0.35 || currentBeat - s.lastScheduledBeat > 2.0) {
          audioEngine.stopAllVoices((hostStatus.apiLevel ?? 1) < 2);
          if (currentState.loopEnabled && loopEnd > 0) {
            currentBeat = ((currentBeat % loopEnd) + loopEnd) % loopEnd;
            s.anchorBeat = currentBeat;
            s.anchorTime = audioNow;
          }
          s.lastScheduledBeat = currentBeat - 0.005;
          s.lastMetronomeBeat = Math.floor(currentBeat) - 1;
          s.lastTickAudioNow = audioNow;
          s.firedAudioKeys.clear();
          playheadRef.current = currentBeat;
        }

        if (currentBeat >= loopEnd) {
          if (currentState.loopEnabled) {
            // Wrap immediately and fall through so Beat 0 fires right on the downbeat
            audioEngine.stopAllVoices((hostStatus.apiLevel ?? 1) < 2);
            s.anchorTime = audioNow;
            s.anchorBeat = 0;
            s.lastScheduledBeat = -0.005;
            s.lastMetronomeBeat = -1;
            s.lastTickAudioNow = audioNow;
            s.firedAudioKeys.clear();
            currentBeat = 0;
            playheadRef.current = 0;
            setScrollResetToken((n) => n + 1);
          } else {
            stopScheduler(true);
            return;
          }
        }

        const windowEndBeat = currentBeat + LOOKAHEAD_SEC / secPerBeat;

        // Metronome click
        if (currentState.metronomeEnabled) {
          let nextBeatInt = Math.max(s.lastMetronomeBeat + 1, Math.ceil(currentBeat));
          while (nextBeatInt <= windowEndBeat && nextBeatInt < loopEnd) {
            const clickTime = s.anchorTime + (nextBeatInt - s.anchorBeat) * secPerBeat;
            audioEngine.scheduleMetronomeClick(clickTime, nextBeatInt % BEATS_PER_BAR === 0);
            s.lastMetronomeBeat = nextBeatInt;
            nextBeatInt += 1;
          }
        }

        // Solo check
        const anySolo = currentState.tracks.some((t) => t.solo);
        const firedKeys = new Set<string>();

        for (const track of currentState.tracks) {
          if (track.muted || (anySolo && !track.solo)) continue;
          const normalToPlay: Array<{ pitch: number; velocity: number; scheduleTime: number; durationSec: number }> = [];
          const slideToPlay: Array<{ pitch: number; scheduleTime: number; durationSec: number }> = [];

          for (const clip of track.clips) {
            const totalClipBeats = getClipTotalBeats(clip);
            const patternLen = Math.max(0.25, clip.lengthBeats);
            for (let repOffset = 0; repOffset < totalClipBeats - 0.001; repOffset += patternLen) {
              for (const note of clip.notes) {
                const noteEnd = note.startBeat + note.durationBeats;
                if (noteEnd <= 0.001 || note.startBeat >= patternLen - 0.001) continue;
                const clippedStart = Math.max(0, note.startBeat);
                const clippedEnd = Math.min(patternLen, noteEnd);
                const relStart = repOffset + clippedStart;
                if (relStart >= totalClipBeats - 0.001) continue;
                const noteStart = clip.startBeat + relStart;
                if (noteStart > s.lastScheduledBeat && noteStart <= windowEndBeat && noteStart < loopEnd) {
                  const dedupKey = `${track.id}:${note.slide ? 'S' : 'N'}:${note.pitch}:${Math.round(noteStart * 64)}`;
                  if (firedKeys.has(dedupKey)) continue;
                  firedKeys.add(dedupKey);
                  const scheduleTime = s.anchorTime + (noteStart - s.anchorBeat) * secPerBeat;
                  const maxDurBeats = Math.min(clippedEnd - clippedStart, totalClipBeats - relStart);
                  const clippedDurBeats = Math.max(0.05, maxDurBeats);
                  if (note.slide) {
                    slideToPlay.push({
                      pitch: note.pitch,
                      scheduleTime,
                      durationSec: clippedDurBeats * secPerBeat,
                    });
                  } else {
                    normalToPlay.push({
                      pitch: note.pitch,
                      velocity: note.velocity,
                      scheduleTime,
                      durationSec: clippedDurBeats * secPerBeat,
                    });
                  }
                }
              }
            }
          }

          // First trigger non-slide notes, grouping simultaneous chord notes on Arp tracks into ONE unified layer
          if (
            track.kind === 'instrument' &&
            !track.pianoParams.dompicWaveParams &&
            track.pianoParams.preset.startsWith('arp-')
          ) {
            const grouped = groupSimultaneousArpNotes(
              normalToPlay.map((n) => ({
                pitch: n.pitch,
                velocity: n.velocity,
                startTime: n.scheduleTime,
                durationSec: n.durationSec,
              }))
            );
            for (const g of grouped) {
              audioEngine.scheduleNote(track, g.pitch, g.velocity, g.startTime, g.durationSec, g.chordPitches);
            }
          } else {
            for (const n of normalToPlay) {
              audioEngine.scheduleNote(track, n.pitch, n.velocity, n.scheduleTime, n.durationSec);
            }
          }
          for (const sl of slideToPlay) {
            audioEngine.scheduleSlideNote(track, sl.pitch, sl.scheduleTime, sl.durationSec);
          }

          // Schedule Sound Track audio clips (.mp3, .wav, .ogg, mic recordings)
          for (const aClip of track.audioClips ?? []) {
            const clipStart = aClip.startBeat;
            const clipEnd = aClip.startBeat + aClip.lengthBeats;
            const audioKey = `${track.id}:${aClip.id}`;
            if (s.firedAudioKeys.has(audioKey)) continue;

            if (clipStart > s.lastScheduledBeat && clipStart <= windowEndBeat && clipStart < loopEnd) {
              s.firedAudioKeys.add(audioKey);
              const scheduleTime = s.anchorTime + (clipStart - s.anchorBeat) * secPerBeat;
              audioEngine.scheduleAudioClip(
                track,
                aClip,
                scheduleTime,
                aClip.offsetSec,
                aClip.lengthBeats * secPerBeat
              );
            } else if (
              s.lastScheduledBeat < s.anchorBeat &&
              s.anchorBeat > clipStart &&
              s.anchorBeat < clipEnd
            ) {
              s.firedAudioKeys.add(audioKey);
              const speed =
                aClip.bpmSync && aClip.sourceBpm
                  ? Math.max(0.25, Math.min(4, currentState.bpm / aClip.sourceBpm))
                  : Math.max(0.25, Math.min(4, aClip.playbackRate ?? 1));
              const offsetIntoClipSec = (s.anchorBeat - clipStart) * secPerBeat;
              const remainingSec = (clipEnd - s.anchorBeat) * secPerBeat;
              audioEngine.scheduleAudioClip(
                track,
                aClip,
                s.anchorTime,
                aClip.offsetSec + offsetIntoClipSec * speed,
                remainingSec
              );
            }
          }
        }

        s.lastScheduledBeat = Math.max(s.lastScheduledBeat, windowEndBeat);
      };

      const animate = (ts: number) => {
        if (schedulerRunIdRef.current !== runId || !isPlayingRef.current) return;
        if (!document.hidden) {
          const currentState = stateRef.current;
          const secPerBeat = 60 / Math.max(40, currentState.bpm);
          const audioNow = audioEngine.getCurrentTime();
          const beat = Math.max(0, s.anchorBeat + (audioNow - s.anchorTime) / secPerBeat);
          playheadRef.current = beat;

          // Real-time track automation evaluation and sidechain ducking
          audioEngine.updateLiveAutomationAndSidechain(currentState.tracks, beat);

          // Throttle full-app React re-renders (~30fps) so UI never starves audio scheduling
          if (ts - lastUiUpdateMs >= 33) {
            lastUiUpdateMs = ts;
            setPlayheadBeat(beat);
          }
        }
        s.rafId = window.requestAnimationFrame(animate);
      };

      tick();
      s.timerId = window.setInterval(tick, 25);
      s.rafId = window.requestAnimationFrame(animate);
    };

    const resumePromise = audioEngine.resumeContext();
    if (audioEngine.getExistingContext()?.state === 'running') {
      launchLoop();
    } else {
      void resumePromise.then(() => {
        launchLoop();
      });
    }
  }, [hostStatus.connected, hostStatus.apiLevel, stopScheduler, buildVstSequencePayload, computeEffectivePlayLoopEnd]);

  // Adjust anchor smoothly if BPM changes while playing
  const handleChangeBpm = useCallback((nextBpm: number) => {
    const oldBpm = stateRef.current.bpm;
    audioEngine.setBpm(nextBpm);
    stateRef.current.tracks.forEach((t) => {
      audioEngine.syncTrackFx(t, nextBpm);
      if (t.kind === 'dompicwave') audioEngine.syncDompicWaveTrack(t, nextBpm);
    });
    setState((prev) => ({
      ...prev,
      bpm: nextBpm,
      tracks: prev.tracks.map((t) =>
        t.kind === 'audio' && (t.audioClips?.length ?? 0) > 0
          ? {
              ...t,
              audioClips: t.audioClips!.map((c) =>
                c.bpmSync && c.sourceBpm
                  ? {
                      ...c,
                      playbackRate: Math.max(0.25, Math.min(4, nextBpm / c.sourceBpm)),
                    }
                  : c
              ),
            }
          : t
      ),
    }));
    if (isPlayingRef.current) {
      const s = schedulerRef.current;
      const now = audioEngine.getCurrentTime();
      const oldSecPerBeat = 60 / Math.max(40, oldBpm);
      const currentBeat = Math.max(0, s.anchorBeat + (now - s.anchorTime) / oldSecPerBeat);
      s.anchorBeat = currentBeat;
      s.anchorTime = now;
      s.lastTickAudioNow = now;
      s.lastScheduledBeat = currentBeat - 0.005;
      s.lastMetronomeBeat = Math.floor(currentBeat) - 1;
      if (hostStatus.connected) {
        const current = stateRef.current;
        void vstBridge.setTransport(true, nextBpm, currentBeat, {
          loopEnabled: current.loopEnabled,
          loopStartBeat: 0,
          loopEndBeat: computeEffectivePlayLoopEnd(current),
        });
      }
    }
  }, [hostStatus.connected, computeEffectivePlayLoopEnd]);

  const handleTogglePlay = useCallback(() => {
    if (isPlayingRef.current) {
      stopScheduler(false);
    } else {
      startScheduler();
    }
  }, [startScheduler, stopScheduler]);

  const handleSeekBeat = useCallback((beat: number) => {
    const safeBeat = Math.max(0, beat);
    playheadRef.current = safeBeat;
    setPlayheadBeat(safeBeat);
    if (safeBeat === 0) {
      setScrollResetToken((n) => n + 1);
    }
    if (isPlayingRef.current) {
      audioEngine.stopAllVoices(true);
      const s = schedulerRef.current;
      const now = audioEngine.getCurrentTime();
      s.anchorTime = now;
      s.anchorBeat = safeBeat;
      s.lastTickAudioNow = now;
      s.lastScheduledBeat = safeBeat - 0.005;
      s.lastMetronomeBeat = Math.floor(safeBeat) - 1;
      s.firedAudioKeys.clear();
      if (hostStatus.connected) {
        const current = stateRef.current;
        void vstBridge.setTransport(true, current.bpm, safeBeat, {
          loopEnabled: current.loopEnabled,
          loopStartBeat: 0,
          loopEndBeat: computeEffectivePlayLoopEnd(current),
        });
      }
    }
  }, [hostStatus.connected, computeEffectivePlayLoopEnd]);

  // Spacebar play/pause shortcut
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || e.repeat) return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (
        tag === 'INPUT' ||
        tag === 'TEXTAREA' ||
        tag === 'SELECT' ||
        target?.isContentEditable
      ) {
        return;
      }
      e.preventDefault();
      handleTogglePlay();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [handleTogglePlay]);

  // Cleanup timers on unmount
  useEffect(() => {
    return () => {
      const s = schedulerRef.current;
      if (s.timerId !== null) window.clearInterval(s.timerId);
      if (s.rafId !== null) window.cancelAnimationFrame(s.rafId);
      audioEngine.stopAllVoices();
    };
  }, []);

  // Track CRUD
  const handleAddInstrumentTrack = useCallback((presetId?: PianoPresetId) => {
    const safePresetId = typeof presetId === 'string' && presetId.length > 0 ? presetId : undefined;
    setState((prev) => {
      const meta = safePresetId ? getInstrumentMeta(safePresetId) : null;
      const baseName = meta ? meta.label : 'Piano';
      const count = meta
        ? prev.tracks.filter((t) => t.kind === 'instrument' && t.pianoParams.preset === safePresetId).length + 1
        : prev.tracks.filter((t) => t.kind === 'instrument').length + 1;
      const color = TRACK_COLORS[prev.tracks.length % TRACK_COLORS.length];
      const newTrack: Track = {
        id: createId('trk'),
        name: count === 1 ? baseName : `${baseName} ${count}`,
        kind: 'instrument',
        color,
        volume: 0.8,
        muted: false,
        solo: false,
        pianoParams: {
          ...DEFAULT_PIANO_PARAMS,
          ...(safePresetId ? { preset: safePresetId } : {}),
        },
        vstParams: { ...DEFAULT_VST_PARAMS },
        clips: [],
      };
      return {
        ...prev,
        tracks: [...prev.tracks, newTrack],
        selectedTrackId: newTrack.id,
        selectedClipId: null,
        bottomTab: 'instrument',
      };
    });
    setDockCollapsed(false);
  }, []);

  const handleAddDompicWaveTrack = useCallback((preset?: DompicWavePresetDef) => {
    const newId = createId('trk');
    setState((prev) => {
      const baseName = preset ? preset.name : 'DompicWAVE';
      const count = prev.tracks.filter((t) => t.kind === 'dompicwave').length + 1;
      const color = '#A78BFA';
      const clonedParams = preset
        ? (JSON.parse(JSON.stringify(preset.params)) as DompicWaveParams)
        : createDefaultDompicWaveParams();
      const newTrack: Track = {
        id: newId,
        name: preset ? baseName : count === 1 ? 'DompicWAVE' : `DompicWAVE ${count}`,
        kind: 'dompicwave',
        color,
        volume: 0.85,
        muted: false,
        solo: false,
        pianoParams: { ...DEFAULT_PIANO_PARAMS },
        vstParams: { ...DEFAULT_VST_PARAMS },
        dompicWaveParams: clonedParams,
        clips: [],
      };
      return {
        ...prev,
        tracks: [...prev.tracks, newTrack],
        selectedTrackId: newTrack.id,
        selectedClipId: null,
        bottomTab: 'instrument',
      };
    });
    setDompicWaveTrackId(newId);
    setDockCollapsed(true);
  }, []);

  const handleAddSoundTrack = useCallback(() => {
    setState((prev) => {
      const count = prev.tracks.filter((t) => t.kind === 'audio').length + 1;
      const color = TRACK_COLORS[prev.tracks.length % TRACK_COLORS.length];
      const newTrack: Track = {
        id: createId('trk'),
        name: count === 1 ? 'Sound Track' : `Sound Track ${count}`,
        kind: 'audio',
        color,
        volume: 0.85,
        muted: false,
        solo: false,
        pianoParams: { ...DEFAULT_PIANO_PARAMS },
        vstParams: { ...DEFAULT_VST_PARAMS },
        clips: [],
        audioClips: [],
      };
      return {
        ...prev,
        tracks: [...prev.tracks, newTrack],
        selectedTrackId: newTrack.id,
        selectedClipId: null,
        bottomTab: 'instrument',
      };
    });
    setDockCollapsed(false);
  }, []);

  const handleAddSamplerTrack = useCallback(() => {
    setState((prev) => {
      const count = prev.tracks.filter((t) => t.kind === 'sampler').length + 1;
      const color = '#A76FF0';
      const newTrack: Track = {
        id: createId('trk'),
        name: count === 1 ? 'Sampler' : `Sampler ${count}`,
        kind: 'sampler',
        color,
        volume: 0.9,
        muted: false,
        solo: false,
        pianoParams: { ...DEFAULT_PIANO_PARAMS },
        vstParams: { ...DEFAULT_VST_PARAMS },
        clips: [],
        samplerPads: createDefaultSamplerPads(),
      };
      return {
        ...prev,
        tracks: [...prev.tracks, newTrack],
        selectedTrackId: newTrack.id,
        selectedClipId: null,
        bottomTab: 'instrument',
      };
    });
    setDockCollapsed(false);
  }, []);

  const handleAddDompicDrumsTrack = useCallback((kitId?: DompicDrumsKitId) => {
    const targetKit: DompicDrumsKitId = kitId ?? 'indie-rock';
    setState((prev) => {
      const count = prev.tracks.filter((t) => t.kind === 'dompicdrums').length + 1;
      const color = '#F97316';
      const newTrack: Track = {
        id: createId('trk'),
        name: count === 1 ? 'DompicDrums' : `DompicDrums ${count}`,
        kind: 'dompicdrums',
        color,
        volume: 0.9,
        muted: false,
        solo: false,
        pianoParams: { ...DEFAULT_PIANO_PARAMS },
        vstParams: { ...DEFAULT_VST_PARAMS },
        clips: [],
        dompicDrumsParams: createDefaultDompicDrumsParams(targetKit),
      };
      return {
        ...prev,
        tracks: [...prev.tracks, newTrack],
        selectedTrackId: newTrack.id,
        selectedClipId: null,
        bottomTab: 'instrument',
      };
    });
    setDockCollapsed(false);
    void preloadDrumKitSamples(targetKit);
  }, []);

  const handleAddMiniPluginTrack = useCallback((pluginId: MiniPluginId) => {
    const def = getMiniPluginDef(pluginId);
    const newId = createId('trk');
    setState((prev) => {
      const count =
        prev.tracks.filter((t) => t.kind === 'plugin' && t.pluginId === pluginId).length + 1;
      const newTrack: Track = {
        id: newId,
        name: count === 1 ? def.name : `${def.name} ${count}`,
        kind: 'plugin',
        color: def.accent,
        volume: 0.85,
        muted: false,
        solo: false,
        pianoParams: { ...DEFAULT_PIANO_PARAMS },
        vstParams: { ...DEFAULT_VST_PARAMS },
        pluginId,
        pluginParams: createDefaultMiniPluginParams(pluginId),
        clips: [],
      };
      return {
        ...prev,
        tracks: [...prev.tracks, newTrack],
        selectedTrackId: newTrack.id,
        selectedClipId: null,
        bottomTab: 'instrument',
      };
    });
    setPluginModalTrackId(newId);
    setDockCollapsed(true);
  }, []);

  const handleUpdateMiniPluginParams = useCallback(
    (trackId: string, patch: Partial<MiniPluginParams>) => {
      setState((prev) => ({
        ...prev,
        tracks: prev.tracks.map((t) =>
          t.id === trackId
            ? {
                ...t,
                pluginParams: {
                  ...createDefaultMiniPluginParams(t.pluginId),
                  ...t.pluginParams,
                  ...patch,
                },
              }
            : t
        ),
      }));
    },
    []
  );

  const handleAssignSamplerPad = useCallback(
    (trackId: string, padIndex: number, item: ExplorerAudioItem) => {
      if (padIndex < 0 || padIndex >= 16) return;
      const applyPad = (readyItem: ExplorerAudioItem) => {
        if (!readyItem.builtIn) {
          setExplorerItems((prev) =>
            prev.some((i) => i.id === readyItem.id) ? prev : [...prev, readyItem]
          );
        }
        setState((prev) => ({
          ...prev,
          tracks: prev.tracks.map((t) => {
            if (t.id !== trackId) return t;
            const pads =
              t.samplerPads && t.samplerPads.length === 16
                ? [...t.samplerPads]
                : createDefaultSamplerPads();
            const current = pads[padIndex];
            pads[padIndex] = {
              ...current,
              audioAssetId: readyItem.id,
              name: readyItem.name,
              durationSec: readyItem.durationSec,
              peaks: readyItem.peaks,
              gain: current.gain ?? 1,
            };
            return { ...t, samplerPads: pads };
          }),
        }));
      };

      if (item.builtIn && item.peaks.length === 0) {
        void ensureBundledAudioLoaded(item).then((ready) => {
          setBundledExplorerItems((prev) =>
            prev.map((p) => (p.id === ready.id ? ready : p))
          );
          applyPad(ready);
        });
        return;
      }
      applyPad(item);
    },
    []
  );

  const handleUpdateSamplerPad = useCallback(
    (trackId: string, padIndex: number, patch: Partial<SamplerPad>) => {
      if (padIndex < 0 || padIndex >= 16) return;
      setState((prev) => ({
        ...prev,
        tracks: prev.tracks.map((t) => {
          if (t.id !== trackId) return t;
          const pads =
            t.samplerPads && t.samplerPads.length === 16
              ? [...t.samplerPads]
              : createDefaultSamplerPads();
          pads[padIndex] = { ...pads[padIndex], ...patch };
          return { ...t, samplerPads: pads };
        }),
      }));
    },
    []
  );

  const handleClearSamplerPad = useCallback((trackId: string, padIndex: number) => {
    if (padIndex < 0 || padIndex >= 16) return;
    setState((prev) => ({
      ...prev,
      tracks: prev.tracks.map((t) => {
        if (t.id !== trackId) return t;
        const pads =
          t.samplerPads && t.samplerPads.length === 16
            ? [...t.samplerPads]
            : createDefaultSamplerPads();
        pads[padIndex] = {
          ...pads[padIndex],
          audioAssetId: null,
          name: '',
          durationSec: 0,
          peaks: [],
        };
        return { ...t, samplerPads: pads };
      }),
    }));
  }, []);

  const handleAddExplorerItems = useCallback((newItems: ExplorerAudioItem[]) => {
    if (newItems.length === 0) return;
    setExplorerItems((prev) => {
      const existing = new Set(prev.map((i) => i.id));
      const toAdd = newItems.filter((i) => !existing.has(i.id));
      return toAdd.length > 0 ? [...prev, ...toAdd] : prev;
    });
  }, []);

  const handleRemoveExplorerItem = useCallback((id: string) => {
    setExplorerItems((prev) => prev.filter((i) => i.id !== id));
  }, []);

  const handleDropMidiClip = useCallback(
    (targetTrackId: string | null, clipData: ImportedMidiClipData, startBeat: number) => {
      const safeStart = Math.max(0, startBeat);
      const newClipId = createId('clip');
      const notesWithIds: MidiNote[] = clipData.notes.map((n) => ({
        ...n,
        id: createId('n'),
      }));

      setSelectedClipIds(new Set([newClipId]));
      setState((prev) => {
        const targetTrack = targetTrackId
          ? prev.tracks.find((t) => t.id === targetTrackId)
          : undefined;

        if (targetTrack && targetTrack.kind !== 'audio') {
          const newClip: MidiClip = {
            id: newClipId,
            trackId: targetTrack.id,
            name: clipData.name,
            startBeat: safeStart,
            lengthBeats: clipData.lengthBeats,
            notes: notesWithIds,
          };
          return {
            ...prev,
            tracks: prev.tracks.map((t) =>
              t.id === targetTrack.id ? { ...t, clips: [...t.clips, newClip] } : t
            ),
            selectedTrackId: targetTrack.id,
            selectedClipId: newClipId,
          };
        }

        // If dropped on empty space or onto an Audio Track, create a new Instrument track automatically
        const newTrackId = createId('trk');
        const newClip: MidiClip = {
          id: newClipId,
          trackId: newTrackId,
          name: clipData.name,
          startBeat: safeStart,
          lengthBeats: clipData.lengthBeats,
          notes: notesWithIds,
        };
        const newTrack: Track = {
          id: newTrackId,
          name: clipData.name || 'Imported MIDI',
          kind: 'instrument',
          color: TRACK_COLORS[prev.tracks.length % TRACK_COLORS.length],
          volume: 0.8,
          muted: false,
          solo: false,
          pianoParams: { ...DEFAULT_PIANO_PARAMS },
          vstParams: { ...DEFAULT_VST_PARAMS },
          clips: [newClip],
        };
        return {
          ...prev,
          tracks: [...prev.tracks, newTrack],
          selectedTrackId: newTrackId,
          selectedClipId: newClipId,
        };
      });
    },
    []
  );

  const handleDropAudioItem = useCallback(
    (targetTrackId: string | null, item: ExplorerAudioItem, startBeat: number) => {
      const applyDrop = (readyItem: ExplorerAudioItem) => {
        // Ensure directly-dropped OS files & recordings also appear in the explorer list
        if (!readyItem.builtIn) {
          setExplorerItems((prev) =>
            prev.some((i) => i.id === readyItem.id) ? prev : [...prev, readyItem]
          );
        }

        const safeStart = Math.max(0, startBeat);
        const safeDur = Math.max(0.05, readyItem.durationSec || 0.5);
        const lengthBeats = Math.max(0.5, safeDur * (stateRef.current.bpm / 60));

        setState((prev) => {
          const targetTrack = targetTrackId
            ? prev.tracks.find((t) => t.id === targetTrackId)
            : undefined;

          if (targetTrack && targetTrack.kind === 'audio') {
            const newClip: AudioClip = {
              id: createId('aclip'),
              trackId: targetTrack.id,
              audioAssetId: readyItem.id,
              name: readyItem.name,
              startBeat: safeStart,
              durationSec: safeDur,
              offsetSec: 0,
              lengthBeats,
              peaks: readyItem.peaks,
            };
            return {
              ...prev,
              tracks: prev.tracks.map((t) =>
                t.id === targetTrack.id
                  ? { ...t, audioClips: [...(t.audioClips ?? []), newClip] }
                  : t
              ),
              selectedTrackId: targetTrack.id,
              selectedClipId: null,
            };
          }

          // Create a new Sound Track automatically when dropping onto empty space or a non-audio track
          const newTrackId = createId('trk');
          const cleanName = readyItem.name.replace(/\.(mp3|wav|ogg|webm)$/i, '').slice(0, 28) || 'Sound Track';
          const newClip: AudioClip = {
            id: createId('aclip'),
            trackId: newTrackId,
            audioAssetId: readyItem.id,
            name: readyItem.name,
            startBeat: safeStart,
            durationSec: safeDur,
            offsetSec: 0,
            lengthBeats,
            peaks: readyItem.peaks,
          };
          const newTrack: Track = {
            id: newTrackId,
            name: cleanName,
            kind: 'audio',
            color: TRACK_COLORS[prev.tracks.length % TRACK_COLORS.length],
            volume: 0.85,
            muted: false,
            solo: false,
            pianoParams: { ...DEFAULT_PIANO_PARAMS },
            vstParams: { ...DEFAULT_VST_PARAMS },
            clips: [],
            audioClips: [newClip],
          };
          return {
            ...prev,
            tracks: [...prev.tracks, newTrack],
            selectedTrackId: newTrackId,
            selectedClipId: null,
          };
        });
      };

      if (item.builtIn && item.peaks.length === 0) {
        void ensureBundledAudioLoaded(item).then((ready) => {
          setBundledExplorerItems((prev) =>
            prev.map((p) => (p.id === ready.id ? ready : p))
          );
          applyDrop(ready);
        });
        return;
      }
      applyDrop(item);
    },
    []
  );

  const handleQuickAddAudioClip = useCallback(
    (item: ExplorerAudioItem) => {
      const sel = stateRef.current.tracks.find((t) => t.id === stateRef.current.selectedTrackId);
      const targetId = sel?.kind === 'audio' ? sel.id : null;
      handleDropAudioItem(targetId, item, Math.max(0, Math.round(playheadRef.current)));
    },
    [handleDropAudioItem]
  );

  const handleMoveAudioClip = useCallback((trackId: string, clipId: string, newStartBeat: number) => {
    const safeStart = Math.max(0, newStartBeat);
    setState((prev) => ({
      ...prev,
      tracks: prev.tracks.map((t) =>
        t.id !== trackId
          ? t
          : {
              ...t,
              audioClips: (t.audioClips ?? []).map((c) =>
                c.id === clipId ? { ...c, startBeat: safeStart } : c
              ),
            }
      ),
    }));
  }, []);

  const handleResizeAudioClip = useCallback((trackId: string, clipId: string, newLengthBeats: number) => {
    const safeLen = Math.max(0.25, newLengthBeats);
    setState((prev) => ({
      ...prev,
      tracks: prev.tracks.map((t) =>
        t.id !== trackId
          ? t
          : {
              ...t,
              audioClips: (t.audioClips ?? []).map((c) => {
                if (c.id !== clipId) return c;
                let fadeIn = Math.max(0, c.fadeInBeats ?? 0);
                let fadeOut = Math.max(0, c.fadeOutBeats ?? 0);
                if (fadeIn + fadeOut > safeLen) {
                  const scale = safeLen / Math.max(0.001, fadeIn + fadeOut);
                  fadeIn *= scale;
                  fadeOut *= scale;
                }
                return {
                  ...c,
                  lengthBeats: safeLen,
                  ...(c.fadeInBeats !== undefined ? { fadeInBeats: fadeIn } : {}),
                  ...(c.fadeOutBeats !== undefined ? { fadeOutBeats: fadeOut } : {}),
                };
              }),
            }
      ),
    }));
  }, []);

  const handleUpdateAudioClip = useCallback(
    (trackId: string, clipId: string, patch: Partial<AudioClip>) => {
      setState((prev) => ({
        ...prev,
        tracks: prev.tracks.map((t) =>
          t.id !== trackId
            ? t
            : {
                ...t,
                audioClips: (t.audioClips ?? []).map((c) => {
                  if (c.id !== clipId) return c;
                  const next: AudioClip = { ...c, ...patch };
                  const len = Math.max(0.25, next.lengthBeats);
                  let fadeIn = Math.max(0, next.fadeInBeats ?? 0);
                  let fadeOut = Math.max(0, next.fadeOutBeats ?? 0);
                  if (fadeIn + fadeOut > len) {
                    if (patch.fadeInBeats !== undefined && patch.fadeOutBeats === undefined) {
                      fadeIn = Math.min(len, fadeIn);
                      fadeOut = Math.max(0, len - fadeIn);
                    } else if (patch.fadeOutBeats !== undefined && patch.fadeInBeats === undefined) {
                      fadeOut = Math.min(len, fadeOut);
                      fadeIn = Math.max(0, len - fadeOut);
                    } else {
                      const scale = len / Math.max(0.001, fadeIn + fadeOut);
                      fadeIn *= scale;
                      fadeOut *= scale;
                    }
                  }
                  if (next.fadeInBeats !== undefined) next.fadeInBeats = fadeIn;
                  if (next.fadeOutBeats !== undefined) next.fadeOutBeats = fadeOut;
                  next.lengthBeats = len;
                  return next;
                }),
              }
        ),
      }));
    },
    []
  );

  const handleDeleteAudioClip = useCallback((trackId: string, clipId: string) => {
    setSelectedClipIds((prev) => {
      if (!prev.has(clipId)) return prev;
      const next = new Set(prev);
      next.delete(clipId);
      return next;
    });
    setState((prev) => ({
      ...prev,
      tracks: prev.tracks.map((t) =>
        t.id !== trackId
          ? t
          : {
              ...t,
              audioClips: (t.audioClips ?? []).filter((c) => c.id !== clipId),
            }
      ),
    }));
  }, []);

  const handleUpdateTrackAutoTune = useCallback(
    (trackId: string, patch: Partial<TrackAutoTuneConfig>) => {
      setState((prev) => ({
        ...prev,
        tracks: prev.tracks.map((t) => {
          if (t.id !== trackId) return t;
          const current: TrackAutoTuneConfig = t.autoTune ?? {
            enabled: false,
            root: null,
            scaleId: null,
            retuneSpeed: 0.75,
          };
          return {
            ...t,
            autoTune: { ...current, ...patch },
          };
        }),
      }));
    },
    []
  );

  const handleMoveMultipleAudioClips = useCallback(
    (moves: Array<{ trackId: string; clipId: string; newStartBeat: number }>) => {
      if (moves.length === 0) return;
      const byClipId = new Map(moves.map((m) => [m.clipId, Math.max(0, m.newStartBeat)]));
      setState((prev) => ({
        ...prev,
        tracks: prev.tracks.map((t) => {
          const aClips = t.audioClips ?? [];
          if (!aClips.some((c) => byClipId.has(c.id))) return t;
          return {
            ...t,
            audioClips: aClips.map((c) =>
              byClipId.has(c.id) ? { ...c, startBeat: byClipId.get(c.id)! } : c
            ),
          };
        }),
      }));
    },
    []
  );

  const handleResizeMultipleAudioClips = useCallback(
    (updates: Array<{ trackId: string; clipId: string; newLengthBeats: number }>) => {
      if (updates.length === 0) return;
      const byClipId = new Map(updates.map((u) => [u.clipId, Math.max(0.25, u.newLengthBeats)]));
      setState((prev) => ({
        ...prev,
        tracks: prev.tracks.map((t) => {
          const aClips = t.audioClips ?? [];
          if (!aClips.some((c) => byClipId.has(c.id))) return t;
          return {
            ...t,
            audioClips: aClips.map((c) => {
              const safeLen = byClipId.get(c.id);
              if (safeLen === undefined) return c;
              let fadeIn = Math.max(0, c.fadeInBeats ?? 0);
              let fadeOut = Math.max(0, c.fadeOutBeats ?? 0);
              if (fadeIn + fadeOut > safeLen) {
                const scale = safeLen / Math.max(0.001, fadeIn + fadeOut);
                fadeIn *= scale;
                fadeOut *= scale;
              }
              return {
                ...c,
                lengthBeats: safeLen,
                ...(c.fadeInBeats !== undefined ? { fadeInBeats: fadeIn } : {}),
                ...(c.fadeOutBeats !== undefined ? { fadeOutBeats: fadeOut } : {}),
              };
            }),
          };
        }),
      }));
    },
    []
  );

  const handleUpdateMultipleAudioClips = useCallback(
    (updates: Array<{ trackId: string; clipId: string; patch: Partial<AudioClip> }>) => {
      if (updates.length === 0) return;
      const byClipId = new Map(updates.map((u) => [u.clipId, u.patch]));
      setState((prev) => ({
        ...prev,
        tracks: prev.tracks.map((t) => {
          const aClips = t.audioClips ?? [];
          if (!aClips.some((c) => byClipId.has(c.id))) return t;
          return {
            ...t,
            audioClips: aClips.map((c) => {
              const patch = byClipId.get(c.id);
              if (!patch) return c;
              const next: AudioClip = { ...c, ...patch };
              const len = Math.max(0.25, next.lengthBeats);
              let fadeIn = Math.max(0, next.fadeInBeats ?? 0);
              let fadeOut = Math.max(0, next.fadeOutBeats ?? 0);
              if (fadeIn + fadeOut > len) {
                if (patch.fadeInBeats !== undefined && patch.fadeOutBeats === undefined) {
                  fadeIn = Math.min(len, fadeIn);
                  fadeOut = Math.max(0, len - fadeIn);
                } else if (patch.fadeOutBeats !== undefined && patch.fadeInBeats === undefined) {
                  fadeOut = Math.min(len, fadeOut);
                  fadeIn = Math.max(0, len - fadeOut);
                } else {
                  const scale = len / Math.max(0.001, fadeIn + fadeOut);
                  fadeIn *= scale;
                  fadeOut *= scale;
                }
              }
              if (next.fadeInBeats !== undefined) next.fadeInBeats = fadeIn;
              if (next.fadeOutBeats !== undefined) next.fadeOutBeats = fadeOut;
              next.lengthBeats = len;
              return next;
            }),
          };
        }),
      }));
    },
    []
  );

  const handleAddVstTrack = useCallback(
    (plugin: VstPluginRef) => {
      const newTrackId = createId('trk');
      const nextGlobal = mergeVstLibraries(globalVstLibraryRef.current, [plugin]);
      globalVstLibraryRef.current = nextGlobal;
      saveGlobalVstLibrary(nextGlobal);
      setGlobalVstLibrary(nextGlobal);

      setState((prev) => {
        const sameNameCount = prev.tracks.filter((t) => t.vstPluginName === plugin.name).length + 1;
        const color = TRACK_COLORS[prev.tracks.length % TRACK_COLORS.length];
        const newTrack: Track = {
          id: newTrackId,
          name: sameNameCount === 1 ? plugin.name : `${plugin.name} ${sameNameCount}`,
          kind: 'vst',
          color,
          volume: 0.8,
          muted: false,
          solo: false,
          vstPluginId: plugin.id,
          vstPluginName: plugin.name,
          vstPluginPath: plugin.path,
          pianoParams: { ...DEFAULT_PIANO_PARAMS },
          vstParams: { ...DEFAULT_VST_PARAMS },
          clips: [],
        };
        return {
          ...prev,
          vstLibrary: nextGlobal,
          tracks: [...prev.tracks, newTrack],
          selectedTrackId: newTrack.id,
          selectedClipId: null,
        };
      });
      setDockCollapsed((prev) => (stateRef.current.bottomTab === 'midi' ? prev : true));

      if (hostStatus.connected) {
        const trackToLoad: Track = {
          id: newTrackId,
          name: plugin.name,
          kind: 'vst',
          color: TRACK_COLORS[0],
          volume: 0.8,
          muted: false,
          solo: false,
          vstPluginId: plugin.id,
          vstPluginName: plugin.name,
          vstPluginPath: plugin.path,
          pianoParams: { ...DEFAULT_PIANO_PARAMS },
          vstParams: { ...DEFAULT_VST_PARAMS },
          clips: [],
        };
        void loadSingleVstTrack(trackToLoad, true);
      }
    },
    [hostStatus.connected, loadSingleVstTrack]
  );

  const handleToggleStarPlugin = useCallback((id: string) => {
    setStarredPluginIds((prev) => {
      const next = prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id];
      saveStarredPluginIds(next);
      return next;
    });
  }, []);

  const handleSelectCatalogPlugin = useCallback(
    (item: CatalogPluginItem) => {
      if (item.kind === 'core') {
        switch (item.coreId) {
          case 'instrument':
            handleAddInstrumentTrack();
            break;
          case 'dompicwave':
            handleAddDompicWaveTrack();
            break;
          case 'dompicdrums':
            handleAddDompicDrumsTrack();
            break;
          case 'sampler':
            handleAddSamplerTrack();
            break;
          case 'soundtrack':
            handleAddSoundTrack();
            break;
        }
        return;
      }
      if (item.kind === 'plugin' && item.pluginId) {
        handleAddMiniPluginTrack(item.pluginId);
        return;
      }
      if (item.kind === 'vst' && item.vst) {
        handleAddVstTrack(item.vst);
      }
    },
    [
      handleAddInstrumentTrack,
      handleAddDompicWaveTrack,
      handleAddDompicDrumsTrack,
      handleAddSamplerTrack,
      handleAddSoundTrack,
      handleAddMiniPluginTrack,
      handleAddVstTrack,
    ]
  );

  const handleAddVstToLibrary = useCallback((plugin: VstPluginRef) => {
    const nextGlobal = mergeVstLibraries(globalVstLibraryRef.current, [plugin]);
    globalVstLibraryRef.current = nextGlobal;
    saveGlobalVstLibrary(nextGlobal);
    setGlobalVstLibrary(nextGlobal);
    setStarredPluginIds((prev) => {
      const starId = `vst:${plugin.id}`;
      if (prev.includes(starId)) return prev;
      const next = [...prev, starId];
      saveStarredPluginIds(next);
      return next;
    });
    setState((prev) => ({
      ...prev,
      vstLibrary: nextGlobal,
    }));
  }, []);

  const handleRemoveVstFromLibrary = useCallback((pluginId: string) => {
    const target = globalVstLibraryRef.current.find((p) => p.id === pluginId);
    const targetPath = target?.path?.toLowerCase() ?? '';
    const nextGlobal = globalVstLibraryRef.current.filter(
      (p) => p.id !== pluginId && (!targetPath || p.path.toLowerCase() !== targetPath)
    );
    globalVstLibraryRef.current = nextGlobal;
    saveGlobalVstLibrary(nextGlobal);
    setGlobalVstLibrary(nextGlobal);
    setStarredPluginIds((prev) => {
      const starId = `vst:${pluginId}`;
      if (!prev.includes(starId)) return prev;
      const next = prev.filter((id) => id !== starId);
      saveStarredPluginIds(next);
      return next;
    });
    setState((prev) => ({
      ...prev,
      vstLibrary: nextGlobal,
    }));
  }, []);

  const handleRenameTrack = useCallback((trackId: string, name: string) => {
    setState((prev) => ({
      ...prev,
      tracks: prev.tracks.map((t) => (t.id === trackId ? { ...t, name } : t)),
    }));
  }, []);

  const handleUpdateTrack = useCallback(
    (
      trackId: string,
      patch: Partial<
        Pick<
          Track,
          'volume' | 'pan' | 'muted' | 'solo' | 'color' | 'groupParentId' | 'groupCollapsed' | 'mergeGroupEffects'
        >
      >
    ) => {
      setState((prev) => {
        const tracks = prev.tracks.map((t) => (t.id === trackId ? { ...t, ...patch } : t));
        const updated = tracks.find((t) => t.id === trackId);
        if (updated && hostStatus.connected) {
          const anySolo = tracks.some((t) => t.solo);
          const effMuted = updated.muted || (anySolo && !updated.solo);
          void vstBridge.setTrackVolume(trackId, updated.volume, effMuted);
        }
        return { ...prev, tracks };
      });
    },
    [hostStatus.connected]
  );

  const handleUpdateMultipleTracks = useCallback(
    (
      updates: Array<{
        trackId: string;
        patch: Partial<
          Pick<
            Track,
            'volume' | 'pan' | 'muted' | 'solo' | 'color' | 'groupParentId' | 'groupCollapsed' | 'mergeGroupEffects'
          >
        >;
      }>
    ) => {
      if (updates.length === 0) return;
      const byTrackId = new Map(updates.map((u) => [u.trackId, u.patch]));
      setState((prev) => {
        const tracks = prev.tracks.map((t) => {
          const patch = byTrackId.get(t.id);
          return patch ? { ...t, ...patch } : t;
        });
        if (hostStatus.connected) {
          const anySolo = tracks.some((t) => t.solo);
          tracks.forEach((t) => {
            if (!byTrackId.has(t.id)) return;
            const effMuted = t.muted || (anySolo && !t.solo);
            void vstBridge.setTrackVolume(t.id, t.volume, effMuted);
          });
        }
        return { ...prev, tracks };
      });
    },
    [hostStatus.connected]
  );

  const handleDuplicateTrack = useCallback((trackId: string) => {
    setState((prev) => {
      const idx = prev.tracks.findIndex((t) => t.id === trackId);
      if (idx === -1) return prev;
      const source = prev.tracks[idx];
      const newTrackId = createId('trk');
      const cloned: Track = {
        ...(JSON.parse(JSON.stringify(source)) as Track),
        id: newTrackId,
        name: `${source.name} (Copy)`,
        groupCollapsed: false,
        clips: source.clips.map((c) => ({
          ...(JSON.parse(JSON.stringify(c)) as typeof c),
          id: createId('clip'),
        })),
        audioClips: (source.audioClips ?? []).map((ac) => ({
          ...(JSON.parse(JSON.stringify(ac)) as typeof ac),
          id: createId('aclip'),
        })),
      };
      const nextTracks = [...prev.tracks];
      nextTracks.splice(idx + 1, 0, cloned);
      return {
        ...prev,
        tracks: nextTracks,
        selectedTrackId: newTrackId,
        selectedClipId: cloned.clips[0]?.id ?? null,
      };
    });
  }, []);

  const handleDeleteTrack = useCallback(
    (trackId: string) => {
      audioEngine.disposeDompicWaveTrack(trackId);
      audioEngine.disposeTrackFx(trackId);
      setDompicWaveTrackId((cur) => (cur === trackId ? null : cur));
      if (hostStatus.connected) {
        void vstBridge.removePlugin(trackId);
        const pid = activeProjectIdRef.current ?? '';
        if (pid) {
          void vstBridge.deleteTrackState(pid, trackId);
        }
      }
      setVstLoadStates((prev) => {
        if (!(trackId in prev)) return prev;
        const next = { ...prev };
        delete next[trackId];
        return next;
      });
      setSelectedTrackIds((prev) => {
        if (!prev.has(trackId)) return prev;
        const next = new Set(prev);
        next.delete(trackId);
        return next;
      });
      setState((prev) => {
        const nextTracks = prev.tracks
          .filter((t) => t.id !== trackId)
          .map((t) => (t.groupParentId === trackId ? { ...t, groupParentId: null } : t));
        const nextSelectedTrack = prev.selectedTrackId === trackId ? nextTracks[0]?.id ?? null : prev.selectedTrackId;
        const nextSelectedClip = prev.selectedTrackId === trackId ? nextTracks[0]?.clips[0]?.id ?? null : prev.selectedClipId;
        return {
          ...prev,
          tracks: nextTracks,
          selectedTrackId: nextSelectedTrack,
          selectedClipId: nextSelectedClip,
        };
      });
    },
    [hostStatus.connected]
  );

  const handleDeleteTracksBatch = useCallback(
    (trackIds: string[]) => {
      if (trackIds.length === 0) return;
      const idSet = new Set(trackIds);
      const pid = activeProjectIdRef.current ?? '';
      trackIds.forEach((tid) => {
        audioEngine.disposeDompicWaveTrack(tid);
        audioEngine.disposeTrackFx(tid);
        if (hostStatus.connected) {
          void vstBridge.removePlugin(tid);
          if (pid) void vstBridge.deleteTrackState(pid, tid);
        }
      });
      setDompicWaveTrackId((cur) => (cur && idSet.has(cur) ? null : cur));
      setVstLoadStates((prev) => {
        let changed = false;
        const next = { ...prev };
        trackIds.forEach((tid) => {
          if (tid in next) {
            delete next[tid];
            changed = true;
          }
        });
        return changed ? next : prev;
      });
      setSelectedTrackIds(new Set());
      setState((prev) => {
        const nextTracks = prev.tracks
          .filter((t) => !idSet.has(t.id))
          .map((t) => (t.groupParentId && idSet.has(t.groupParentId) ? { ...t, groupParentId: null } : t));
        const nextSelectedTrack =
          prev.selectedTrackId && idSet.has(prev.selectedTrackId)
            ? nextTracks[0]?.id ?? null
            : prev.selectedTrackId;
        const nextSelectedClip =
          prev.selectedTrackId && idSet.has(prev.selectedTrackId)
            ? nextTracks[0]?.clips[0]?.id ?? null
            : prev.selectedClipId;
        return {
          ...prev,
          tracks: nextTracks,
          selectedTrackId: nextSelectedTrack,
          selectedClipId: nextSelectedClip,
        };
      });
    },
    [hostStatus.connected]
  );

  const handleToggleTrackAutomation = useCallback((trackId: string) => {
    setState((prev) => ({
      ...prev,
      tracks: prev.tracks.map((t) => {
        if (t.id !== trackId) return t;
        const currentOpen = t.automation?.isOpen ?? false;
        return {
          ...t,
          automation: {
            isOpen: !currentOpen,
            activeTargetId: t.automation?.activeTargetId ?? DEFAULT_AUTOMATION_TARGET_ID,
            lanes: t.automation?.lanes ?? {},
          },
        };
      }),
    }));
  }, []);

  const handleUpdateTrackAutomationPoints = useCallback(
    (trackId: string, targetId: string, points: AutomationPoint[]) => {
      setState((prev) => ({
        ...prev,
        tracks: prev.tracks.map((t) => {
          if (t.id !== trackId) return t;
          const lanes = { ...(t.automation?.lanes ?? {}) };
          lanes[targetId] = points;
          return {
            ...t,
            automation: {
              isOpen: t.automation?.isOpen ?? true,
              activeTargetId: targetId,
              lanes,
            },
          };
        }),
      }));
    },
    []
  );

  const handleSelectTrackAutomationTarget = useCallback(
    (trackId: string, targetId: string) => {
      setState((prev) => ({
        ...prev,
        tracks: prev.tracks.map((t) => {
          if (t.id !== trackId) return t;
          return {
            ...t,
            automation: {
              isOpen: t.automation?.isOpen ?? true,
              activeTargetId: targetId,
              lanes: t.automation?.lanes ?? {},
            },
          };
        }),
      }));
    },
    []
  );

  const handleConnectSidechain = useCallback((sourceTrackId: string, targetTrackId: string) => {
    // User specification:
    // "drag a cable from one tracks volume cable thingy to anothers. The first one is the one getting effected by the other. So when the other one has a higher volume the first one gets lowered volume by how much the other went up. So you can sidechain!"
    setState((prev) => ({
      ...prev,
      tracks: prev.tracks.map((t) => {
        if (t.id !== sourceTrackId) return t;
        return {
          ...t,
          sidechain: {
            sourceTrackId: targetTrackId,
            amount: 0.75,
            releaseMs: 180,
          },
        };
      }),
    }));
  }, []);

  const handleDisconnectSidechain = useCallback((trackId: string) => {
    setState((prev) => ({
      ...prev,
      tracks: prev.tracks.map((t) => {
        if (t.id !== trackId) return t;
        return {
          ...t,
          sidechain: undefined,
        };
      }),
    }));
  }, []);

  const handleUpdateSidechain = useCallback(
    (trackId: string, patch: Partial<{ amount: number; releaseMs: number }>) => {
      setState((prev) => ({
        ...prev,
        tracks: prev.tracks.map((t) => {
          if (t.id !== trackId || !t.sidechain) return t;
          return {
            ...t,
            sidechain: {
              ...t.sidechain,
              ...(patch.amount !== undefined ? { amount: Math.max(0, Math.min(1, patch.amount)) } : {}),
              ...(patch.releaseMs !== undefined
                ? { releaseMs: Math.max(20, Math.min(800, patch.releaseMs)) }
                : {}),
            },
          };
        }),
      }));
    },
    []
  );

  const handleOpenVstWindow = useCallback(
    async (trackId: string) => {
      if (!hostStatus.connected) {
        setVstHostModalOpen(true);
        return;
      }
      const track = stateRef.current.tracks.find((t) => t.id === trackId);
      if (!track || track.kind !== 'vst') return;
      const loadState = vstLoadStates[trackId];
      if (!loadState || loadState.status === 'error') {
        await loadSingleVstTrack(track, true);
        return;
      }
      const opened = await vstBridge.openPluginEditor(trackId);
      if (!opened) {
        await loadSingleVstTrack(track, true);
      }
    },
    [hostStatus.connected, vstLoadStates, loadSingleVstTrack]
  );

  const handleCloseVstWindow = useCallback(
    (trackId: string) => {
      if (!hostStatus.connected) return;
      void vstBridge.closePluginEditor(trackId);
    },
    [hostStatus.connected]
  );

  const handleReloadVst = useCallback(
    (trackId: string) => {
      if (!hostStatus.connected) {
        setVstHostModalOpen(true);
        return;
      }
      const track = stateRef.current.tracks.find((t) => t.id === trackId);
      if (!track || track.kind !== 'vst') return;
      const pid = activeProjectIdRef.current ?? '';
      void vstBridge
        .saveTrackState(trackId, pid)
        .then(() => vstBridge.removePlugin(trackId))
        .then(() => loadSingleVstTrack(track, false, pid));
    },
    [hostStatus.connected, loadSingleVstTrack]
  );

  const handlePanicVst = useCallback(
    (trackId: string) => {
      if (!hostStatus.connected) return;
      void vstBridge.panicTrack(trackId);
    },
    [hostStatus.connected]
  );

  // Clip (MIDI Zone) CRUD
  const handleCreateClipAt = useCallback((trackId: string, startBeat: number) => {
    const newClipId = createId('clip');
    setState((prev) => {
      const tracks = prev.tracks.map((t) => {
        if (t.id !== trackId) return t;
        const newClip: MidiClip = {
          id: newClipId,
          trackId,
          name: `MIDI ${t.clips.length + 1}`,
          startBeat,
          lengthBeats: DEFAULT_CLIP_BEATS, // Always starts as 1 Bar
          notes: [],
        };
        return { ...t, clips: [...t.clips, newClip] };
      });
      return {
        ...prev,
        tracks,
        selectedTrackId: trackId,
        selectedClipId: newClipId,
        bottomTab: 'midi', // Automatically open Piano Roll
      };
    });
    setDockCollapsed(false);
  }, []);

  const handleSelectClip = useCallback((trackId: string, clipId: string, openMidi = false) => {
    // When opening a clip directly into MIDI editing, keep the track/clip active for editing
    // without arming the timeline clip for accidental Delete/Backspace deletion.
    setSelectedClipIds(openMidi ? new Set() : new Set([clipId]));
    setState((prev) => ({
      ...prev,
      selectedTrackId: trackId,
      selectedClipId: clipId,
      bottomTab: openMidi ? 'midi' : prev.bottomTab,
    }));
    if (openMidi) setDockCollapsed(false);
  }, []);

  const handleSelectClips = useCallback(
    (clipIds: string[], primaryTrackId?: string, primaryClipId?: string) => {
      setSelectedClipIds(new Set(clipIds));
      if (primaryTrackId || primaryClipId) {
        setState((prev) => ({
          ...prev,
          selectedTrackId: primaryTrackId ?? prev.selectedTrackId,
          selectedClipId: primaryClipId ?? (clipIds.length === 1 ? clipIds[0] : prev.selectedClipId),
        }));
      }
    },
    []
  );

  const handleMoveClip = useCallback(
    (sourceTrackId: string, clipId: string, newStartBeat: number, targetTrackId?: string) => {
      const safeStart = Math.max(0, newStartBeat);
      setState((prev) => {
        const destId = targetTrackId ?? sourceTrackId;
        if (destId === sourceTrackId) {
          return {
            ...prev,
            tracks: prev.tracks.map((t) =>
              t.id !== sourceTrackId
                ? t
                : {
                    ...t,
                    clips: t.clips.map((c) => (c.id === clipId ? { ...c, startBeat: safeStart } : c)),
                  }
            ),
          };
        }

        const sourceTrack = prev.tracks.find((t) => t.id === sourceTrackId);
        const destTrack = prev.tracks.find((t) => t.id === destId);
        if (!sourceTrack || !destTrack || destTrack.kind === 'audio') {
          return prev;
        }
        const movingClip = sourceTrack.clips.find((c) => c.id === clipId);
        if (!movingClip) return prev;

        const movedClip: MidiClip = { ...movingClip, trackId: destId, startBeat: safeStart };
        return {
          ...prev,
          tracks: prev.tracks.map((t) => {
            if (t.id === sourceTrackId) {
              return { ...t, clips: t.clips.filter((c) => c.id !== clipId) };
            }
            if (t.id === destId) {
              return { ...t, clips: [...t.clips, movedClip] };
            }
            return t;
          }),
          selectedTrackId: prev.selectedClipId === clipId ? destId : prev.selectedTrackId,
        };
      });
    },
    []
  );

  const handleMoveMultipleClips = useCallback(
    (moves: Array<{ sourceTrackId: string; clipId: string; targetTrackId: string; newStartBeat: number }>) => {
      if (moves.length === 0) return;
      setState((prev) => {
        const trackMap = new Map(prev.tracks.map((t) => [t.id, t]));
        // Validate every target track exists and accepts MIDI
        for (const m of moves) {
          const target = trackMap.get(m.targetTrackId);
          if (!target || target.kind === 'audio') return prev;
        }

        const moveByClipId = new Map(moves.map((m) => [m.clipId, m]));
        const extractedByTarget = new Map<string, MidiClip[]>();

        for (const t of prev.tracks) {
          for (const c of t.clips) {
            const m = moveByClipId.get(c.id);
            if (!m || m.targetTrackId === t.id) continue;
            const list = extractedByTarget.get(m.targetTrackId) ?? [];
            list.push({ ...c, trackId: m.targetTrackId, startBeat: Math.max(0, m.newStartBeat) });
            extractedByTarget.set(m.targetTrackId, list);
          }
        }

        let nextSelectedTrackId = prev.selectedTrackId;
        const primaryMove = prev.selectedClipId ? moveByClipId.get(prev.selectedClipId) : undefined;
        if (primaryMove) {
          nextSelectedTrackId = primaryMove.targetTrackId;
        }

        return {
          ...prev,
          selectedTrackId: nextSelectedTrackId,
          tracks: prev.tracks.map((t) => {
            const kept = t.clips
              .filter((c) => {
                const m = moveByClipId.get(c.id);
                return !m || m.targetTrackId === t.id;
              })
              .map((c) => {
                const m = moveByClipId.get(c.id);
                if (!m) return c;
                return { ...c, startBeat: Math.max(0, m.newStartBeat) };
              });
            const incoming = extractedByTarget.get(t.id) ?? [];
            return incoming.length > 0 || kept.length !== t.clips.length
              ? { ...t, clips: [...kept, ...incoming] }
              : t;
          }),
        };
      });
    },
    []
  );

  const handleResizeClip = useCallback(
    (trackId: string, clipId: string, newStartBeat: number, newLengthBeats: number, clearLoop = false) => {
      const safeStart = Math.max(0, newStartBeat);
      const safeLen = Math.max(MIN_CLIP_BEATS, newLengthBeats);
      setState((prev) => ({
        ...prev,
        tracks: prev.tracks.map((t) =>
          t.id !== trackId
            ? t
            : {
                ...t,
                clips: t.clips.map((c) => {
                  if (c.id !== clipId) return c;
                  const startDelta = safeStart - c.startBeat;
                  const shiftedNotes =
                    Math.abs(startDelta) > 0.0001
                      ? c.notes.map((n) => ({ ...n, startBeat: n.startBeat - startDelta }))
                      : c.notes;
                  const nextLoopBeats = clearLoop
                    ? undefined
                    : c.loopBeats !== undefined && c.loopBeats > safeLen
                    ? c.loopBeats
                    : undefined;
                  return {
                    ...c,
                    startBeat: safeStart,
                    lengthBeats: safeLen,
                    loopBeats: nextLoopBeats,
                    notes: shiftedNotes,
                  };
                }),
              }
        ),
      }));
    },
    []
  );

  const handleLoopResizeClip = useCallback((trackId: string, clipId: string, newLoopBeats: number) => {
    setState((prev) => ({
      ...prev,
      tracks: prev.tracks.map((t) =>
        t.id !== trackId
          ? t
          : {
              ...t,
              clips: t.clips.map((c) => {
                if (c.id !== clipId) return c;
                const clamped = Math.max(c.lengthBeats, newLoopBeats);
                return {
                  ...c,
                  loopBeats: clamped > c.lengthBeats + 0.01 ? clamped : undefined,
                };
              }),
            }
      ),
    }));
  }, []);

  const handleResizeMultipleClips = useCallback(
    (
      updates: Array<{
        trackId: string;
        clipId: string;
        newStartBeat: number;
        newLengthBeats: number;
        clearLoop?: boolean;
      }>
    ) => {
      if (updates.length === 0) return;
      const byClipId = new Map(updates.map((u) => [u.clipId, u]));
      setState((prev) => ({
        ...prev,
        tracks: prev.tracks.map((t) => {
          if (!t.clips.some((c) => byClipId.has(c.id))) return t;
          return {
            ...t,
            clips: t.clips.map((c) => {
              const u = byClipId.get(c.id);
              if (!u) return c;
              const safeStart = Math.max(0, u.newStartBeat);
              const safeLen = Math.max(MIN_CLIP_BEATS, u.newLengthBeats);
              const startDelta = safeStart - c.startBeat;
              const shiftedNotes =
                Math.abs(startDelta) > 0.0001
                  ? c.notes.map((n) => ({ ...n, startBeat: n.startBeat - startDelta }))
                  : c.notes;
              const nextLoopBeats = u.clearLoop
                ? undefined
                : c.loopBeats !== undefined && c.loopBeats > safeLen
                ? c.loopBeats
                : undefined;
              return {
                ...c,
                startBeat: safeStart,
                lengthBeats: safeLen,
                loopBeats: nextLoopBeats,
                notes: shiftedNotes,
              };
            }),
          };
        }),
      }));
    },
    []
  );

  const handleLoopResizeMultipleClips = useCallback(
    (updates: Array<{ trackId: string; clipId: string; newLoopBeats: number }>) => {
      if (updates.length === 0) return;
      const byClipId = new Map(updates.map((u) => [u.clipId, u.newLoopBeats]));
      setState((prev) => ({
        ...prev,
        tracks: prev.tracks.map((t) => {
          if (!t.clips.some((c) => byClipId.has(c.id))) return t;
          return {
            ...t,
            clips: t.clips.map((c) => {
              const req = byClipId.get(c.id);
              if (req === undefined) return c;
              const clamped = Math.max(c.lengthBeats, req);
              return {
                ...c,
                loopBeats: clamped > c.lengthBeats + 0.01 ? clamped : undefined,
              };
            }),
          };
        }),
      }));
    },
    []
  );

  const handleDeleteClipsBatch = useCallback(
    (clipIds: string[]) => {
      if (clipIds.length === 0) return;
      const idsCopy = new Set(clipIds);
      if (hostStatus.connected) {
        const affectedTracks = new Set<string>();
        for (const t of stateRef.current.tracks) {
          if (t.kind === 'vst' && t.clips.some((c) => idsCopy.has(c.id))) {
            affectedTracks.add(t.id);
          }
        }
        affectedTracks.forEach((tid) => void vstBridge.panicTrack(tid));
      }
      setSelectedClipIds((prev) => {
        const next = new Set(prev);
        let changed = false;
        idsCopy.forEach((id) => {
          if (next.delete(id)) changed = true;
        });
        return changed ? next : prev;
      });
      setState((prev) => ({
        ...prev,
        tracks: prev.tracks.map((t) => ({
          ...t,
          clips: t.clips.filter((c) => !idsCopy.has(c.id)),
          ...(t.audioClips
            ? { audioClips: t.audioClips.filter((c) => !idsCopy.has(c.id)) }
            : {}),
        })),
        selectedClipId: prev.selectedClipId && idsCopy.has(prev.selectedClipId) ? null : prev.selectedClipId,
      }));
    },
    [hostStatus.connected]
  );

  const handleDeleteClip = useCallback((trackId: string, clipId: string) => {
    if (hostStatus.connected) {
      void vstBridge.panicTrack(trackId);
    }
    setSelectedClipIds((prev) => {
      if (!prev.has(clipId)) return prev;
      const next = new Set(prev);
      next.delete(clipId);
      return next;
    });
    setState((prev) => ({
      ...prev,
      tracks: prev.tracks.map((t) =>
        t.id !== trackId ? t : { ...t, clips: t.clips.filter((c) => c.id !== clipId) }
      ),
      selectedClipId: prev.selectedClipId === clipId ? null : prev.selectedClipId,
    }));
  }, [hostStatus.connected]);

  const handleCopySelectedClips = useCallback(() => {
    const current = stateRef.current;
    const ids = new Set(selectedClipIdsRef.current);
    if (ids.size === 0 && current.selectedClipId) {
      ids.add(current.selectedClipId);
    }
    if (ids.size === 0) return;

    const copied: Array<
      | { kind: 'midi'; trackId: string; clip: MidiClip }
      | { kind: 'audio'; trackId: string; clip: AudioClip }
    > = [];
    for (const track of current.tracks) {
      for (const clip of track.clips) {
        if (ids.has(clip.id)) {
          copied.push({
            kind: 'midi',
            trackId: track.id,
            clip: {
              ...clip,
              notes: clip.notes.map((n) => ({ ...n })),
            },
          });
        }
      }
      for (const aClip of track.audioClips ?? []) {
        if (ids.has(aClip.id)) {
          copied.push({
            kind: 'audio',
            trackId: track.id,
            clip: { ...aClip },
          });
        }
      }
    }
    if (copied.length > 0) {
      clipboardClipsRef.current = copied;
    }
  }, []);

  const handlePasteClips = useCallback(() => {
    const copied = clipboardClipsRef.current;
    if (copied.length === 0) return;

    const current = stateRef.current;
    const minStart = Math.min(...copied.map((item) => item.clip.startBeat));
    const pasteBaseBeat = Math.max(0, snapBeat(playheadRef.current, current.snapBeats));
    const selectedTrackObj = current.tracks.find((t) => t.id === current.selectedTrackId);
    const firstMidiTrack = current.tracks.find((t) => t.kind !== 'audio');
    const firstAudioTrack = current.tracks.find((t) => t.kind === 'audio');

    const midiAdditionsByTrack = new Map<string, MidiClip[]>();
    const audioAdditionsByTrack = new Map<string, AudioClip[]>();
    const newClipIds: string[] = [];
    let primaryTrackId: string | null = null;
    let primaryClipId: string | null = null;

    for (const item of copied) {
      if (item.kind === 'midi') {
        let targetTrackId = item.trackId;
        if (copied.length === 1 && selectedTrackObj && selectedTrackObj.kind !== 'audio') {
          targetTrackId = selectedTrackObj.id;
        } else {
          const origTrack = current.tracks.find((t) => t.id === item.trackId);
          if (!origTrack || origTrack.kind === 'audio') {
            targetTrackId =
              selectedTrackObj && selectedTrackObj.kind !== 'audio'
                ? selectedTrackObj.id
                : firstMidiTrack?.id ?? '';
          }
        }
        if (!targetTrackId) continue;

        const newId = createId('clip');
        const relOffset = item.clip.startBeat - minStart;
        const newClip: MidiClip = {
          ...item.clip,
          id: newId,
          trackId: targetTrackId,
          startBeat: Math.max(0, pasteBaseBeat + relOffset),
          notes: item.clip.notes.map((n) => ({ ...n, id: createId('n') })),
        };
        const list = midiAdditionsByTrack.get(targetTrackId) ?? [];
        list.push(newClip);
        midiAdditionsByTrack.set(targetTrackId, list);
        newClipIds.push(newId);
        if (!primaryClipId) {
          primaryClipId = newId;
          primaryTrackId = targetTrackId;
        }
      } else {
        let targetTrackId = item.trackId;
        if (copied.length === 1 && selectedTrackObj && selectedTrackObj.kind === 'audio') {
          targetTrackId = selectedTrackObj.id;
        } else {
          const origTrack = current.tracks.find((t) => t.id === item.trackId);
          if (!origTrack || origTrack.kind !== 'audio') {
            targetTrackId =
              selectedTrackObj && selectedTrackObj.kind === 'audio'
                ? selectedTrackObj.id
                : firstAudioTrack?.id ?? '';
          }
        }
        if (!targetTrackId) continue;

        const newId = createId('aclip');
        const relOffset = item.clip.startBeat - minStart;
        const newAudioClip: AudioClip = {
          ...item.clip,
          id: newId,
          trackId: targetTrackId,
          startBeat: Math.max(0, pasteBaseBeat + relOffset),
        };
        const list = audioAdditionsByTrack.get(targetTrackId) ?? [];
        list.push(newAudioClip);
        audioAdditionsByTrack.set(targetTrackId, list);
        newClipIds.push(newId);
        if (!primaryClipId) {
          primaryClipId = newId;
          primaryTrackId = targetTrackId;
        }
      }
    }

    if (newClipIds.length === 0) return;
    setSelectedClipIds(new Set(newClipIds));
    setState((prev) => ({
      ...prev,
      tracks: prev.tracks.map((t) => {
        const addedMidi = midiAdditionsByTrack.get(t.id);
        const addedAudio = audioAdditionsByTrack.get(t.id);
        if (!addedMidi && !addedAudio) return t;
        return {
          ...t,
          ...(addedMidi ? { clips: [...t.clips, ...addedMidi] } : {}),
          ...(addedAudio ? { audioClips: [...(t.audioClips ?? []), ...addedAudio] } : {}),
        };
      }),
      selectedTrackId: primaryTrackId ?? prev.selectedTrackId,
      selectedClipId: primaryClipId ?? prev.selectedClipId,
    }));
  }, []);

  const handleDuplicateSelectedClips = useCallback(() => {
    const current = stateRef.current;
    const ids = new Set(selectedClipIdsRef.current);
    if (ids.size === 0 && current.selectedClipId) {
      ids.add(current.selectedClipId);
    }
    if (ids.size === 0) return;

    const chosen: Array<
      | { kind: 'midi'; trackId: string; clip: MidiClip }
      | { kind: 'audio'; trackId: string; clip: AudioClip }
    > = [];
    for (const track of current.tracks) {
      for (const clip of track.clips) {
        if (ids.has(clip.id)) {
          chosen.push({ kind: 'midi', trackId: track.id, clip });
        }
      }
      for (const aClip of track.audioClips ?? []) {
        if (ids.has(aClip.id)) {
          chosen.push({ kind: 'audio', trackId: track.id, clip: aClip });
        }
      }
    }
    if (chosen.length === 0) return;

    const minStart = Math.min(...chosen.map((item) => item.clip.startBeat));
    const maxEnd = Math.max(
      ...chosen.map((item) =>
        item.kind === 'midi'
          ? item.clip.startBeat + getClipTotalBeats(item.clip)
          : item.clip.startBeat + item.clip.lengthBeats
      )
    );
    const shift = Math.max(current.snapBeats, maxEnd - minStart);

    const midiAdditionsByTrack = new Map<string, MidiClip[]>();
    const audioAdditionsByTrack = new Map<string, AudioClip[]>();
    const newClipIds: string[] = [];
    let primaryTrackId: string | null = null;
    let primaryClipId: string | null = null;

    for (const item of chosen) {
      if (item.kind === 'midi') {
        const newId = createId('clip');
        const dup: MidiClip = {
          ...item.clip,
          id: newId,
          startBeat: Math.max(0, item.clip.startBeat + shift),
          notes: item.clip.notes.map((n) => ({ ...n, id: createId('n') })),
        };
        const list = midiAdditionsByTrack.get(item.trackId) ?? [];
        list.push(dup);
        midiAdditionsByTrack.set(item.trackId, list);
        newClipIds.push(newId);
        if (!primaryClipId) {
          primaryClipId = newId;
          primaryTrackId = item.trackId;
        }
      } else {
        const newId = createId('aclip');
        const dup: AudioClip = {
          ...item.clip,
          id: newId,
          startBeat: Math.max(0, item.clip.startBeat + shift),
        };
        const list = audioAdditionsByTrack.get(item.trackId) ?? [];
        list.push(dup);
        audioAdditionsByTrack.set(item.trackId, list);
        newClipIds.push(newId);
        if (!primaryClipId) {
          primaryClipId = newId;
          primaryTrackId = item.trackId;
        }
      }
    }

    setSelectedClipIds(new Set(newClipIds));
    setState((prev) => ({
      ...prev,
      tracks: prev.tracks.map((t) => {
        const addedMidi = midiAdditionsByTrack.get(t.id);
        const addedAudio = audioAdditionsByTrack.get(t.id);
        if (!addedMidi && !addedAudio) return t;
        return {
          ...t,
          ...(addedMidi ? { clips: [...t.clips, ...addedMidi] } : {}),
          ...(addedAudio ? { audioClips: [...(t.audioClips ?? []), ...addedAudio] } : {}),
        };
      }),
      selectedTrackId: primaryTrackId ?? prev.selectedTrackId,
      selectedClipId: primaryClipId ?? prev.selectedClipId,
    }));
  }, []);

  // Global Ctrl+Z / Ctrl+Y / Ctrl+C / Ctrl+V / Ctrl+D / Delete shortcuts
  useEffect(() => {
    if (!activeProjectId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) {
        return;
      }

      const isMod = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();

      if (isMod && key === 'z' && !e.shiftKey) {
        e.preventDefault();
        handleUndo();
        return;
      }

      if ((isMod && key === 'y') || (isMod && e.shiftKey && key === 'z')) {
        e.preventDefault();
        handleRedo();
        return;
      }

      if (isMod && key === 'd') {
        if (selectedClipIdsRef.current.size > 0 || stateRef.current.selectedClipId) {
          e.preventDefault();
          handleDuplicateSelectedClips();
        }
        return;
      }

      if (isMod && key === 'c') {
        if (selectedClipIdsRef.current.size > 0 || stateRef.current.selectedClipId) {
          e.preventDefault();
          handleCopySelectedClips();
        }
        return;
      }

      if (isMod && key === 'v') {
        if (clipboardClipsRef.current.length > 0) {
          e.preventDefault();
          handlePasteClips();
        }
        return;
      }

      if (e.key === 'Delete' || e.key === 'Backspace') {
        if (
          target?.closest?.('[data-piano-roll="true"]') ||
          document.activeElement?.closest?.('[data-piano-roll="true"]')
        ) {
          return;
        }
        const ids = selectedClipIdsRef.current;
        if (ids.size === 0) return;
        e.preventDefault();
        const affectedTracks = new Set<string>();
        for (const t of stateRef.current.tracks) {
          if (t.kind === 'vst' && t.clips.some((c) => ids.has(c.id))) {
            affectedTracks.add(t.id);
          }
        }
        if (hostStatus.connected) {
          affectedTracks.forEach((tid) => void vstBridge.panicTrack(tid));
        }
        const idsCopy = new Set(ids);
        setSelectedClipIds(new Set());
        setState((prev) => ({
          ...prev,
          tracks: prev.tracks.map((t) => ({
            ...t,
            clips: t.clips.filter((c) => !idsCopy.has(c.id)),
            ...(t.audioClips
              ? { audioClips: t.audioClips.filter((c) => !idsCopy.has(c.id)) }
              : {}),
          })),
          selectedClipId: prev.selectedClipId && idsCopy.has(prev.selectedClipId) ? null : prev.selectedClipId,
        }));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    activeProjectId,
    hostStatus.connected,
    handleUndo,
    handleRedo,
    handleDuplicateSelectedClips,
    handleCopySelectedClips,
    handlePasteClips,
  ]);

  // MIDI Note CRUD
  const handleAddNote = useCallback((trackId: string, clipId: string, note: Omit<MidiNote, 'id'>) => {
    const newNote: MidiNote = { ...note, id: createId('n') };
    setState((prev) => ({
      ...prev,
      tracks: prev.tracks.map((t) =>
        t.id !== trackId
          ? t
          : {
              ...t,
              clips: t.clips.map((c) => (c.id === clipId ? { ...c, notes: [...c.notes, newNote] } : c)),
            }
      ),
    }));
  }, []);

  const handleAddNotesBatch = useCallback(
    (trackId: string, clipId: string, notes: Array<Omit<MidiNote, 'id'>>): string[] => {
      const created: MidiNote[] = notes.map((n) => ({ ...n, id: createId('n') }));
      if (created.length === 0) return [];
      setState((prev) => ({
        ...prev,
        tracks: prev.tracks.map((t) =>
          t.id !== trackId
            ? t
            : {
                ...t,
                clips: t.clips.map((c) => (c.id === clipId ? { ...c, notes: [...c.notes, ...created] } : c)),
              }
        ),
      }));
      return created.map((n) => n.id);
    },
    []
  );

  const handleUpdateNote = useCallback(
    (trackId: string, clipId: string, noteId: string, patch: Partial<MidiNote>) => {
      setState((prev) => ({
        ...prev,
        tracks: prev.tracks.map((t) =>
          t.id !== trackId
            ? t
            : {
                ...t,
                clips: t.clips.map((c) =>
                  c.id !== clipId
                    ? c
                    : { ...c, notes: c.notes.map((n) => (n.id === noteId ? { ...n, ...patch } : n)) }
                ),
              }
        ),
      }));
    },
    []
  );

  const handleUpdateNotesBatch = useCallback(
    (trackId: string, clipId: string, updates: Array<{ id: string; patch: Partial<MidiNote> }>) => {
      if (updates.length === 0) return;
      const patchMap = new Map(updates.map((u) => [u.id, u.patch]));
      setState((prev) => ({
        ...prev,
        tracks: prev.tracks.map((t) =>
          t.id !== trackId
            ? t
            : {
                ...t,
                clips: t.clips.map((c) =>
                  c.id !== clipId
                    ? c
                    : {
                        ...c,
                        notes: c.notes.map((n) => {
                          const p = patchMap.get(n.id);
                          return p ? { ...n, ...p } : n;
                        }),
                      }
                ),
              }
        ),
      }));
    },
    []
  );

  const handleDeleteNote = useCallback((trackId: string, clipId: string, noteId: string) => {
    setState((prev) => ({
      ...prev,
      tracks: prev.tracks.map((t) =>
        t.id !== trackId
          ? t
          : {
              ...t,
              clips: t.clips.map((c) =>
                c.id !== clipId ? c : { ...c, notes: c.notes.filter((n) => n.id !== noteId) }
              ),
            }
      ),
    }));
  }, []);

  const handleDeleteNotesBatch = useCallback((trackId: string, clipId: string, noteIds: string[]) => {
    if (noteIds.length === 0) return;
    const idSet = new Set(noteIds);
    setState((prev) => ({
      ...prev,
      tracks: prev.tracks.map((t) =>
        t.id !== trackId
          ? t
          : {
              ...t,
              clips: t.clips.map((c) =>
                c.id !== clipId ? c : { ...c, notes: c.notes.filter((n) => !idSet.has(n.id)) }
              ),
            }
      ),
    }));
  }, []);

  const handleClearClip = useCallback((trackId: string, clipId: string) => {
    if (hostStatus.connected) {
      void vstBridge.panicTrack(trackId);
    }
    setState((prev) => ({
      ...prev,
      tracks: prev.tracks.map((t) =>
        t.id !== trackId
          ? t
          : { ...t, clips: t.clips.map((c) => (c.id === clipId ? { ...c, notes: [] } : c)) }
      ),
    }));
  }, [hostStatus.connected]);

  // Instrument / VST params updates
  const handleUpdatePianoParams = useCallback((trackId: string, patch: Partial<PianoParams>) => {
    setState((prev) => ({
      ...prev,
      tracks: prev.tracks.map((t) => {
        if (t.id !== trackId) return t;
        const updated = { ...t, pianoParams: { ...t.pianoParams, ...patch } };
        audioEngine.syncInstrumentTrack(updated, prev.bpm);
        return updated;
      }),
    }));
  }, []);

  const handleUpdateVstParams = useCallback((trackId: string, patch: Partial<VstPreviewParams>) => {
    setState((prev) => ({
      ...prev,
      tracks: prev.tracks.map((t) =>
        t.id === trackId ? { ...t, vstParams: { ...t.vstParams, ...patch } } : t
      ),
    }));
  }, []);

  const handleUpdateDompicWaveParams = useCallback((trackId: string, next: DompicWaveParams) => {
    setState((prev) => {
      const tracks = prev.tracks.map((t) => {
        if (t.id !== trackId) return t;
        const updated = { ...t, dompicWaveParams: next };
        audioEngine.syncDompicWaveTrack(updated, prev.bpm);
        return updated;
      });
      return { ...prev, tracks };
    });
  }, []);

  const handleUpdateDompicDrumsParams = useCallback((trackId: string, next: DompicDrumsParams) => {
    setState((prev) => ({
      ...prev,
      tracks: prev.tracks.map((t) =>
        t.id === trackId ? { ...t, dompicDrumsParams: next } : t
      ),
    }));
  }, []);

  const handleUpdateTrackFx = useCallback((trackId: string, nextFx: TrackFxParams) => {
    setState((prev) => {
      const tracks = prev.tracks.map((t) => {
        if (t.id !== trackId) return t;
        const updated = { ...t, fx: nextFx };
        audioEngine.syncTrackFx(updated, prev.bpm);
        return updated;
      });
      return { ...prev, tracks };
    });
  }, []);

  const handleToggleMergeGroupEffects = useCallback((parentTrackId: string) => {
    setState((prev) => {
      const tracks = prev.tracks.map((t) =>
        t.id === parentTrackId ? { ...t, mergeGroupEffects: !t.mergeGroupEffects } : t
      );
      audioEngine.syncProjectTracks(tracks);
      return { ...prev, tracks };
    });
  }, []);

  const handleOpenTrackEffects = useCallback((trackId: string) => {
    setState((prev) => {
      const target = prev.tracks.find((t) => t.id === trackId);
      return {
        ...prev,
        selectedTrackId: trackId,
        selectedClipId: target?.clips[0]?.id ?? prev.selectedClipId,
        bottomTab: 'effects',
      };
    });
    setDockCollapsed(false);
  }, []);

  const applySingleFxFromSource = useCallback(
    (targetFx: TrackFxParams, sourceFx: TrackFxParams, fxId: TrackFxId): TrackFxParams => {
      const next = cloneTrackFxParams(targetFx);
      const src = cloneTrackFxParams(sourceFx);
      if (!next.chain.includes(fxId)) {
        next.chain.push(fxId);
      }
      if (src.bypassed[fxId]) {
        next.bypassed[fxId] = true;
      } else {
        delete next.bypassed[fxId];
      }
      (next as unknown as Record<string, unknown>)[fxId] = (
        src as unknown as Record<string, unknown>
      )[fxId];
      return next;
    },
    []
  );

  const handleCloneTrackFx = useCallback(
    (sourceTrackId: string, targetTrackId: string, singleFxId?: TrackFxId) => {
      setDraggingFxSource(null);
      if (sourceTrackId === targetTrackId) return;
      const sourceTrack = stateRef.current.tracks.find((t) => t.id === sourceTrackId);
      const targetTrack = stateRef.current.tracks.find((t) => t.id === targetTrackId);
      if (!sourceTrack || !targetTrack) return;

      const srcFx = getTrackFxParams(sourceTrack);
      const nextTargetFx = singleFxId
        ? applySingleFxFromSource(getTrackFxParams(targetTrack), srcFx, singleFxId)
        : cloneTrackFxParams(srcFx);

      handleUpdateTrackFx(targetTrackId, nextTargetFx);
      const label = singleFxId
        ? TRACK_FX_CATALOG.find((item) => item.id === singleFxId)?.shortLabel ?? singleFxId
        : 'FX chain';
      showExportNotice(
        'info',
        `Cloned ${label} from "${sourceTrack.name}" to "${targetTrack.name}".`
      );
    },
    [applySingleFxFromSource, handleUpdateTrackFx, showExportNotice]
  );

  const handleCopyFxChain = useCallback((track: Track) => {
    const params = cloneTrackFxParams(getTrackFxParams(track));
    setCopiedTrackFx({
      label: `${track.name} (${params.chain.length} FX)`,
      mode: 'chain',
      params,
    });
  }, []);

  const handleCopySingleFx = useCallback((track: Track, fxId: TrackFxId) => {
    const params = cloneTrackFxParams(getTrackFxParams(track));
    const shortLabel = TRACK_FX_CATALOG.find((item) => item.id === fxId)?.shortLabel ?? fxId;
    setCopiedTrackFx({
      label: shortLabel,
      mode: 'single',
      fxId,
      params,
    });
  }, []);

  const handlePasteFx = useCallback(
    (targetTrackId: string) => {
      if (!copiedTrackFx) return;
      const targetTrack = stateRef.current.tracks.find((t) => t.id === targetTrackId);
      if (!targetTrack) return;

      const nextFx =
        copiedTrackFx.mode === 'single' && copiedTrackFx.fxId
          ? applySingleFxFromSource(
              getTrackFxParams(targetTrack),
              copiedTrackFx.params,
              copiedTrackFx.fxId
            )
          : cloneTrackFxParams(copiedTrackFx.params);

      handleUpdateTrackFx(targetTrackId, nextFx);
    },
    [copiedTrackFx, applySingleFxFromSource, handleUpdateTrackFx]
  );

  // Bottom dock drag-resize splitter
  const handleDockSplitterDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const startY = e.clientY;
    const startHeight = dockHeight;

    const onMove = (moveEvt: PointerEvent) => {
      const delta = startY - moveEvt.clientY;
      const maxHeight = Math.max(260, window.innerHeight - 200);
      setDockHeight(Math.max(210, Math.min(maxHeight, startHeight + delta)));
      setDockCollapsed(false);
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const switchBottomTab = (tab: BottomDockTab) => {
    if (tab === 'instrument' && selectedTrack?.kind === 'vst') {
      void handleOpenVstWindow(selectedTrack.id);
      return;
    }
    if (tab === 'instrument' && selectedTrack?.kind === 'dompicwave') {
      setDompicWaveTrackId(selectedTrack.id);
      return;
    }
    if (tab === 'instrument' && selectedTrack?.kind === 'plugin') {
      setPluginModalTrackId(selectedTrack.id);
      return;
    }
    if (!dockCollapsed && state.bottomTab === tab) {
      setDockCollapsed(true);
      return;
    }
    setState((prev) => ({ ...prev, bottomTab: tab }));
    setDockCollapsed(false);
  };

  const popoutInstrumentSelected =
    (selectedTrack?.kind === 'vst' ||
      selectedTrack?.kind === 'dompicwave' ||
      selectedTrack?.kind === 'plugin') &&
    state.bottomTab === 'instrument';
  const showDockBody = !dockCollapsed && !popoutInstrumentSelected;

  const handleNoteOn = useCallback((track: Track, pitch: number, vel: number) => {
    audioEngine.noteOn(track, pitch, vel);
  }, []);

  const handleNoteOff = useCallback((track: Track, pitch: number) => {
    audioEngine.noteOff(track, pitch);
  }, []);

  // Global computer-keyboard piano playing across MIDI, Effects, DompicDrums, Sampler, and collapsed dock
  const instrumentDockPianoMounted =
    !dockCollapsed &&
    !popoutInstrumentSelected &&
    state.bottomTab === 'instrument' &&
    selectedTrack?.kind === 'instrument';
  const miniDockPianoMounted =
    !dockCollapsed &&
    dockKeysOpen &&
    (state.bottomTab === 'midi' || state.bottomTab === 'effects') &&
    Boolean(selectedTrack && selectedTrack.kind !== 'audio');

  useEffect(() => {
    if (
      !activeProjectId ||
      dompicWaveTrackId ||
      pluginModalTrackId ||
      instrumentDockPianoMounted ||
      miniDockPianoMounted ||
      !selectedTrack ||
      selectedTrack.kind === 'audio'
    ) {
      setLiveKeyboardNotes([]);
      return;
    }

    const baseOct =
      selectedTrack.kind === 'dompicdrums' || selectedTrack.kind === 'sampler'
        ? 2
        : selectedTrack.kind === 'plugin'
        ? selectedTrack.pluginParams?.octave ?? 3
        : selectedTrack.pianoParams?.octave ?? 3;
    const startMidi = (baseOct + 1) * 12;
    const heldMap = new Map<string, number>();

    const syncLiveNotes = () => {
      setLiveKeyboardNotes(Array.from(new Set(heldMap.values())));
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      const activeEl = document.activeElement as HTMLElement | null;
      const tag = target?.tagName;
      const activeTag = activeEl?.tagName;
      if (
        tag === 'INPUT' ||
        tag === 'TEXTAREA' ||
        tag === 'SELECT' ||
        target?.isContentEditable ||
        activeTag === 'INPUT' ||
        activeTag === 'TEXTAREA' ||
        activeTag === 'SELECT' ||
        activeEl?.isContentEditable
      ) {
        return;
      }

      const offset = COMPUTER_KEY_OFFSETS[e.code];
      if (offset === undefined) return;
      const pitch = startMidi + offset;
      if (pitch < 0 || pitch > 127) return;
      if (heldMap.has(e.code)) return;

      heldMap.set(e.code, pitch);
      syncLiveNotes();
      handleNoteOn(selectedTrack, pitch, 106);
    };

    const onKeyUp = (e: KeyboardEvent) => {
      const pitch = heldMap.get(e.code);
      if (pitch === undefined) return;
      heldMap.delete(e.code);
      syncLiveNotes();
      handleNoteOff(selectedTrack, pitch);
    };

    const onBlur = () => {
      if (heldMap.size === 0) return;
      heldMap.forEach((pitch) => handleNoteOff(selectedTrack, pitch));
      heldMap.clear();
      setLiveKeyboardNotes([]);
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
      heldMap.forEach((pitch) => handleNoteOff(selectedTrack, pitch));
      heldMap.clear();
      setLiveKeyboardNotes([]);
    };
  }, [
    activeProjectId,
    dompicWaveTrackId,
    pluginModalTrackId,
    instrumentDockPianoMounted,
    miniDockPianoMounted,
    selectedTrack,
    handleNoteOn,
    handleNoteOff,
  ]);

  const activeTutorialDef = useMemo(
    () =>
      activeTutorial
        ? TUTORIAL_DEFINITIONS.find((t) => t.id === activeTutorial.id) ?? null
        : null,
    [activeTutorial]
  );

  const buildStarterChordNotes = useCallback((): MidiNote[] => {
    // 4-bar C Minor progression: Cm -> Ab -> Eb -> Bb
    const progression: Array<{ beat: number; pitches: number[]; vel: number }> = [
      { beat: 0, pitches: [48, 60, 63, 67], vel: 88 },
      { beat: 2, pitches: [60, 63, 67], vel: 72 },
      { beat: 4, pitches: [44, 56, 60, 63], vel: 88 },
      { beat: 6, pitches: [56, 60, 63], vel: 72 },
      { beat: 8, pitches: [51, 63, 67, 70], vel: 90 },
      { beat: 10, pitches: [63, 67, 70], vel: 74 },
      { beat: 12, pitches: [46, 58, 62, 65], vel: 88 },
      { beat: 14, pitches: [58, 62, 65], vel: 76 },
    ];
    const notes: MidiNote[] = [];
    for (const chord of progression) {
      for (const pitch of chord.pitches) {
        notes.push({
          id: createId('n'),
          pitch,
          startBeat: chord.beat,
          durationBeats: 1.75,
          velocity: chord.vel,
        });
      }
    }
    return notes;
  }, []);

  const ensureMidiZoneOpen = useCallback((presetNotes?: MidiNote[]) => {
    let ensuredTrackId: string | null = null;
    let ensuredClipId: string | null = null;
    setState((prev) => {
      const existing =
        prev.tracks.find((t) => t.id === prev.selectedTrackId && (t.kind === 'instrument' || t.kind === 'dompicwave')) ??
        prev.tracks.find((t) => t.kind === 'instrument' || t.kind === 'dompicwave');

      let tracks = prev.tracks;
      let targetTrack = existing ?? null;
      if (!targetTrack) {
        const newTrackId = createId('trk');
        targetTrack = {
          id: newTrackId,
          name: 'Piano',
          kind: 'instrument',
          color: TRACK_COLORS[prev.tracks.length % TRACK_COLORS.length],
          volume: 0.82,
          muted: false,
          solo: false,
          pianoParams: { ...DEFAULT_PIANO_PARAMS },
          vstParams: { ...DEFAULT_VST_PARAMS },
          clips: [],
        };
        tracks = [...tracks, targetTrack];
      }

      ensuredTrackId = targetTrack.id;
      let targetClip =
        targetTrack.clips.find((c) => c.id === prev.selectedClipId) ??
        targetTrack.clips[0] ??
        null;

      if (!targetClip) {
        const newClip: MidiClip = {
          id: createId('clp'),
          trackId: ensuredTrackId,
          name: 'Starter Chords',
          startBeat: 0,
          lengthBeats: 16,
          notes: presetNotes ?? [],
        };
        targetClip = newClip;
        tracks = tracks.map((t) =>
          t.id === targetTrack!.id ? { ...t, clips: [...t.clips, newClip] } : t
        );
      } else if (presetNotes && presetNotes.length > 0 && targetClip.notes.length === 0) {
        targetClip = {
          ...targetClip,
          lengthBeats: Math.max(16, targetClip.lengthBeats),
          notes: presetNotes,
        };
        tracks = tracks.map((t) =>
          t.id === targetTrack!.id
            ? {
                ...t,
                clips: t.clips.map((c) => (c.id === targetClip!.id ? targetClip! : c)),
              }
            : t
        );
      }

      ensuredClipId = targetClip.id;
      return {
        ...prev,
        tracks,
        selectedTrackId: ensuredTrackId,
        selectedClipId: ensuredClipId,
        bottomTab: 'midi',
      };
    });
    setDockCollapsed(false);
  }, []);

  const buildAndPlayFinishedSong = useCallback(() => {
    stopScheduler(true);
    const chordNotes = buildStarterChordNotes();

    const melodyPattern: Array<[number, number, number, number]> = [
      // [pitch, startBeat, durationBeats, velocity] - strictly C Minor
      [72, 0, 0.75, 96],
      [74, 0.75, 0.75, 92],
      [75, 1.5, 1.0, 102],
      [74, 2.5, 0.5, 88],
      [72, 3.0, 1.0, 94],
      [68, 4.0, 1.5, 96],
      [72, 5.5, 0.5, 90],
      [75, 6.0, 1.0, 100],
      [74, 7.0, 1.0, 92],
      [75, 8.0, 0.75, 104],
      [79, 8.75, 0.75, 106],
      [77, 9.5, 1.0, 98],
      [75, 10.5, 0.5, 90],
      [74, 11.0, 1.0, 96],
      [74, 12.0, 1.5, 96],
      [72, 13.5, 0.5, 88],
      [70, 14.0, 1.0, 94],
      [67, 15.0, 1.0, 90],
    ];
    const melodyNotes: MidiNote[] = melodyPattern.map(([pitch, startBeat, durationBeats, velocity]) => ({
      id: createId('n'),
      pitch,
      startBeat,
      durationBeats,
      velocity,
    }));

    const bassPattern: Array<[number, number, number, number]> = [
      [36, 0, 1.5, 108],
      [36, 2.0, 0.75, 94],
      [43, 3.0, 0.75, 96],
      [44, 4.0, 1.5, 106],
      [44, 6.0, 0.75, 92],
      [43, 7.0, 0.75, 94],
      [39, 8.0, 1.5, 108],
      [39, 10.0, 0.75, 94],
      [43, 11.0, 0.75, 96],
      [46, 12.0, 1.5, 106],
      [46, 14.0, 0.75, 94],
      [43, 15.0, 0.75, 98],
    ];
    const bassNotes: MidiNote[] = bassPattern.map(([pitch, startBeat, durationBeats, velocity]) => ({
      id: createId('n'),
      pitch,
      startBeat,
      durationBeats,
      velocity,
    }));

    const stringPadPattern: Array<[number, number, number, number]> = [
      [67, 0, 3.85, 76],
      [72, 0, 3.85, 72],
      [68, 4, 3.85, 76],
      [75, 4, 3.85, 72],
      [70, 8, 3.85, 78],
      [79, 8, 3.85, 74],
      [65, 12, 3.85, 76],
      [74, 12, 3.85, 72],
    ];
    const stringNotes: MidiNote[] = stringPadPattern.map(([pitch, startBeat, durationBeats, velocity]) => ({
      id: createId('n'),
      pitch,
      startBeat,
      durationBeats,
      velocity,
    }));

    setState((prev) => {
      let nextTracks = [...prev.tracks];

      // 1. Piano Chords Track
      const existingPianoIdx = nextTracks.findIndex(
        (t) => t.kind === 'instrument' && (t.pianoParams.preset === 'grand' || t.name.startsWith('Piano'))
      );
      const pianoClipId = createId('clp');
      if (existingPianoIdx >= 0) {
        const existingPiano = nextTracks[existingPianoIdx];
        const firstClip = existingPiano.clips[0];
        const updatedClip: MidiClip = firstClip
          ? {
              ...firstClip,
              trackId: existingPiano.id,
              name: 'C Minor Chords',
              startBeat: 0,
              lengthBeats: 16,
              notes: chordNotes,
            }
          : {
              id: pianoClipId,
              trackId: existingPiano.id,
              name: 'C Minor Chords',
              startBeat: 0,
              lengthBeats: 16,
              notes: chordNotes,
            };
        nextTracks[existingPianoIdx] = {
          ...existingPiano,
          muted: false,
          clips: firstClip
            ? existingPiano.clips.map((c, idx) => (idx === 0 ? updatedClip : c))
            : [updatedClip],
        };
      } else {
        const pianoTrackId = createId('trk');
        nextTracks.push({
          id: pianoTrackId,
          name: 'Piano Chords',
          kind: 'instrument',
          color: TRACK_COLORS[0],
          volume: 0.78,
          muted: false,
          solo: false,
          pianoParams: { ...DEFAULT_PIANO_PARAMS, preset: 'grand' },
          vstParams: { ...DEFAULT_VST_PARAMS },
          clips: [
            {
              id: pianoClipId,
              trackId: pianoTrackId,
              name: 'C Minor Chords',
              startBeat: 0,
              lengthBeats: 16,
              notes: chordNotes,
            },
          ],
        });
      }

      // 2. Pluck Melody Track
      const leadClipId = createId('clp');
      let leadTrackId = '';
      const existingLeadIdx = nextTracks.findIndex((t) => t.name === 'Melody Pluck');
      if (existingLeadIdx >= 0) {
        leadTrackId = nextTracks[existingLeadIdx].id;
        nextTracks[existingLeadIdx] = {
          ...nextTracks[existingLeadIdx],
          muted: false,
          clips: [
            {
              id: leadClipId,
              trackId: leadTrackId,
              name: 'Main Melody',
              startBeat: 0,
              lengthBeats: 16,
              notes: melodyNotes,
            },
          ],
        };
      } else {
        leadTrackId = createId('trk');
        nextTracks.push({
          id: leadTrackId,
          name: 'Melody Pluck',
          kind: 'instrument',
          color: '#E86BB8',
          volume: 0.84,
          muted: false,
          solo: false,
          pianoParams: { ...DEFAULT_PIANO_PARAMS, preset: 'str-pluck' },
          vstParams: { ...DEFAULT_VST_PARAMS },
          clips: [
            {
              id: leadClipId,
              trackId: leadTrackId,
              name: 'Main Melody',
              startBeat: 0,
              lengthBeats: 16,
              notes: melodyNotes,
            },
          ],
        });
      }

      // 3. 808 Bass Track
      const existingBassIdx = nextTracks.findIndex((t) => t.name === '808 Bass');
      const bassTrackId = existingBassIdx >= 0 ? nextTracks[existingBassIdx].id : createId('trk');
      const bassClip: MidiClip = {
        id: createId('clp'),
        trackId: bassTrackId,
        name: 'Bassline',
        startBeat: 0,
        lengthBeats: 16,
        notes: bassNotes,
      };
      if (existingBassIdx >= 0) {
        nextTracks[existingBassIdx] = {
          ...nextTracks[existingBassIdx],
          muted: false,
          clips: [bassClip],
        };
      } else {
        nextTracks.push({
          id: bassTrackId,
          name: '808 Bass',
          kind: 'instrument',
          color: '#4FA686',
          volume: 0.8,
          muted: false,
          solo: false,
          pianoParams: { ...DEFAULT_PIANO_PARAMS, preset: 'bass-808' },
          vstParams: { ...DEFAULT_VST_PARAMS },
          clips: [bassClip],
        });
      }

      // 4. Warm Strings Layer
      const existingStringsIdx = nextTracks.findIndex((t) => t.name === 'Strings Pad');
      const stringsTrackId = existingStringsIdx >= 0 ? nextTracks[existingStringsIdx].id : createId('trk');
      const stringsClip: MidiClip = {
        id: createId('clp'),
        trackId: stringsTrackId,
        name: 'Strings Harmony',
        startBeat: 0,
        lengthBeats: 16,
        notes: stringNotes,
      };
      if (existingStringsIdx >= 0) {
        nextTracks[existingStringsIdx] = {
          ...nextTracks[existingStringsIdx],
          muted: false,
          clips: [stringsClip],
        };
      } else {
        nextTracks.push({
          id: stringsTrackId,
          name: 'Strings Pad',
          kind: 'instrument',
          color: '#A76FF0',
          volume: 0.62,
          muted: false,
          solo: false,
          pianoParams: { ...DEFAULT_PIANO_PARAMS, preset: 'str-ensemble' },
          vstParams: { ...DEFAULT_VST_PARAMS },
          clips: [stringsClip],
        });
      }

      return {
        ...prev,
        bpm: 120,
        loopEnabled: true,
        tracks: nextTracks,
        selectedTrackId: leadTrackId,
        selectedClipId: leadClipId,
        bottomTab: 'midi',
      };
    });

    setDockCollapsed(false);
    setDompicWaveTrackId(null);
    setTutorialScaleCommand({
      enabled: true,
      root: 0,
      scaleId: 'minor',
      seq: Date.now(),
    });
    audioEngine.setBpm(120);
    playheadRef.current = 0;
    setPlayheadBeat(0);

    window.setTimeout(() => {
      if (!isPlayingRef.current) {
        startScheduler();
      }
    }, 80);
  }, [buildStarterChordNotes, startScheduler, stopScheduler]);

  const handleTutorialAction = useCallback(
    (actionId: TutorialActionId) => {
      switch (actionId) {
        case 'add-instrument': {
          const existingInst = stateRef.current.tracks.find((t) => t.kind === 'instrument');
          if (existingInst) {
            setState((prev) => ({
              ...prev,
              selectedTrackId: existingInst.id,
              selectedClipId: existingInst.clips[0]?.id ?? null,
              bottomTab: 'instrument',
            }));
            setDockCollapsed(false);
          } else {
            handleAddInstrumentTrack();
          }
          break;
        }
        case 'open-midi-zone': {
          ensureMidiZoneOpen();
          break;
        }
        case 'activate-c-minor-key': {
          ensureMidiZoneOpen();
          setTutorialScaleCommand({
            enabled: true,
            root: 0,
            scaleId: 'minor',
            seq: Date.now(),
          });
          break;
        }
        case 'add-starter-chords': {
          ensureMidiZoneOpen(buildStarterChordNotes());
          setTutorialScaleCommand({
            enabled: true,
            root: 0,
            scaleId: 'minor',
            seq: Date.now(),
          });
          break;
        }
        case 'finish-song': {
          buildAndPlayFinishedSong();
          break;
        }
        case 'add-open-dompicwave': {
          const existingDw = stateRef.current.tracks.find((t) => t.kind === 'dompicwave');
          if (existingDw) {
            setDompicWaveTrackId(existingDw.id);
          } else {
            handleAddDompicWaveTrack();
          }
          setDompicWaveTabReq({ tab: 'voice', seq: Date.now() });
          break;
        }
        case 'open-dw-effects': {
          const existingDw = stateRef.current.tracks.find((t) => t.kind === 'dompicwave');
          if (existingDw) {
            setDompicWaveTrackId(existingDw.id);
          } else {
            handleAddDompicWaveTrack();
          }
          setDompicWaveTabReq({ tab: 'effects', seq: Date.now() });
          break;
        }
      }
    },
    [
      buildAndPlayFinishedSong,
      buildStarterChordNotes,
      ensureMidiZoneOpen,
      handleAddDompicWaveTrack,
      handleAddInstrumentTrack,
    ]
  );

  const prepareTutorialStepContext = useCallback(
    (tutId: TutorialId, stepIdx: number) => {
      if (tutId === 'welcome-dompicstudio') {
        setDompicWaveTrackId(null);
        if (stepIdx >= 1 && stepIdx <= 3) {
          ensureMidiZoneOpen();
        }
        if (stepIdx === 2 || stepIdx === 3) {
          setTutorialScaleCommand({
            enabled: true,
            root: 0,
            scaleId: 'minor',
            seq: Date.now(),
          });
        }
      } else if (tutId === 'how-to-dompicwave') {
        if (stepIdx === 0) {
          setDompicWaveTrackId(null);
        } else {
          const dw = stateRef.current.tracks.find((t) => t.kind === 'dompicwave');
          if (dw) {
            setDompicWaveTrackId(dw.id);
            setDompicWaveTabReq({
              tab: stepIdx === 4 ? 'effects' : 'voice',
              seq: Date.now(),
            });
          }
        }
      }
    },
    [ensureMidiZoneOpen]
  );

  const handleStartTutorial = useCallback(
    (id: TutorialId) => {
      setActiveTutorial({ id, stepIdx: 0 });
      prepareTutorialStepContext(id, 0);
    },
    [prepareTutorialStepContext]
  );

  const handleStepTutorial = useCallback(
    (delta: number) => {
      setActiveTutorial((prev) => {
        if (!prev) return null;
        const def = TUTORIAL_DEFINITIONS.find((t) => t.id === prev.id);
        if (!def) return null;
        const nextIdx = Math.max(0, Math.min(def.steps.length - 1, prev.stepIdx + delta));
        window.setTimeout(() => prepareTutorialStepContext(prev.id, nextIdx), 0);
        return { ...prev, stepIdx: nextIdx };
      });
    },
    [prepareTutorialStepContext]
  );

  const handleFinishTutorial = useCallback(() => {
    if (activeTutorial?.id === 'welcome-dompicstudio') {
      buildAndPlayFinishedSong();
    }
    setActiveTutorial(null);
  }, [activeTutorial?.id, buildAndPlayFinishedSong]);

  const handleBackToProjects = useCallback(async () => {
    setActiveTutorial(null);
    stopScheduler(true);
    if (hostStatus.connected) {
      if (activeProjectId) {
        await vstBridge.saveAllStates(activeProjectId);
      }
      await vstBridge.clearAllPlugins();
    }
    loadedProjectHostRef.current = null;
    setVstLoadStates({});
    if (activeProjectId) {
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      const sig = buildSaveSignature(stateRef.current);
      const currentRecord = projectsRef.current.find((p) => p.id === activeProjectId);
      if (sig !== lastSavedSignatureRef.current && currentRecord) {
        setSaveStatus('saving');
        try {
          await saveProjectState(currentRecord, stateRef.current);
          lastSavedSignatureRef.current = sig;
          setSaveStatus('saved');
        } catch {
          setSaveStatus('error');
        }
      }
      void listProjects()
        .then((list) => {
          projectsRef.current = list;
          setProjects(list);
        })
        .catch(() => {});
    }
    setActiveProjectId(null);
  }, [stopScheduler, hostStatus.connected, activeProjectId, buildSaveSignature]);

  const updateBanner = updateInfo ? (
    <div className="shrink-0 px-4 py-1.5 bg-[#23192C] border-b border-[#D96BC9]/40 flex items-center justify-between gap-3 text-xs">
      <div className="text-[#ECEEF2] flex items-center gap-2 min-w-0">
        <span className="truncate">
          Update available: <span className="font-semibold text-[#E86BB8]">Build #{updateInfo.buildId}</span>
          {updateInfo.commit ? <span className="text-[#8E96A4] ml-1">({updateInfo.commit})</span> : null}
        </span>
        {updateError && <span className="text-[#F87171] truncate">{updateError}</span>}
      </div>
      <div className="flex items-center gap-2 shrink-0">
        <button
          type="button"
          onClick={() => void handleInstallUpdate()}
          disabled={isUpdating}
          className="h-6 px-3 rounded bg-gradient-to-r from-[#E86BB8] to-[#A76FF0] text-white font-semibold hover:brightness-110 disabled:opacity-50 transition-all"
        >
          {isUpdating ? 'Downloading...' : 'Update now'}
        </button>
        <button
          type="button"
          onClick={() => setUpdateInfo(null)}
          className="h-6 px-2 rounded text-[#8E96A4] hover:text-[#ECEEF2]"
        >
          Later
        </button>
      </div>
    </div>
  ) : null;

  if (!activeProjectId) {
    return (
      <div className="min-h-screen w-screen bg-[#111317] flex flex-col">
        {updateBanner}
        <div className="flex-1">
          <ProjectsDashboard
            projects={projects}
            loading={projectsLoading}
            error={projectsError}
            libraryStatus={libraryStatus}
            onConfigureFolder={handleConfigureFolder}
            onCreateProject={handleCreateProject}
            onImportDspFile={handleImportDspFile}
            onOpenProject={handleOpenProject}
            onRenameProject={handleRenameProject}
            onDeleteProject={handleDeleteProject}
            onCheckForUpdates={() => runUpdateCheck(true)}
          />
        </div>
      </div>
    );
  }

  return (
    <div className="h-screen w-screen flex flex-col overflow-hidden bg-[#111317] text-[#ECEEF2]">
      {updateBanner}
      {/* Top Transport & BPM Bar */}
      <TopTransportBar
        projectName={state.projectName}
        onRenameProject={(name) => {
          const currentRecord = activeProjectId
            ? projectsRef.current.find((p) => p.id === activeProjectId)
            : undefined;
          if (currentRecord) {
            void handleRenameProject(currentRecord, name);
          } else {
            setState((prev) => ({ ...prev, projectName: name }));
          }
        }}
        saveStatus={saveStatus}
        onBackToProjects={() => void handleBackToProjects()}
        onExportDsp={handleExportDsp}
        bpm={state.bpm}
        onChangeBpm={handleChangeBpm}
        isPlaying={isPlaying}
        onTogglePlay={handleTogglePlay}
        onStop={() => stopScheduler(true)}
        onRewind={() => handleSeekBeat(0)}
        playheadBeat={playheadBeat}
        loopEnabled={state.loopEnabled}
        onToggleLoop={() => setState((prev) => ({ ...prev, loopEnabled: !prev.loopEnabled }))}
        metronomeEnabled={state.metronomeEnabled}
        onToggleMetronome={() => setState((prev) => ({ ...prev, metronomeEnabled: !prev.metronomeEnabled }))}
        snapBeats={state.snapBeats}
        onChangeSnapBeats={(snapBeats) => setState((prev) => ({ ...prev, snapBeats }))}
        onExportMidi={() => exportProjectToMidiFile(state.projectName, state.bpm, state.tracks)}
        onExportAudio={handleExportAudio}
        isExportingAudio={isExportingAudio}
        hasNotes={hasAnyNotes}
        hasAudioClips={hasAnyAudioClips}
        canUndo={historyCounts.undoCount > 0}
        canRedo={historyCounts.redoCount > 0}
        undoCount={historyCounts.undoCount}
        redoCount={historyCounts.redoCount}
        onUndo={handleUndo}
        onRedo={handleRedo}
        onCheckForUpdates={() => runUpdateCheck(true)}
        activeTutorialId={activeTutorial?.id ?? null}
        onStartTutorial={handleStartTutorial}
      />

      {/* Main Arrangement / File Explorer + Track Scene */}
      <div className="flex-1 min-h-0 flex overflow-hidden">
        <FileExplorerSidebar
          items={allExplorerItems}
          lyrics={state.lyrics}
          onLyricsChange={(lyrics) => setState((prev) => ({ ...prev, lyrics }))}
          explorerEnabled={isDesktopApp()}
          onAddItems={handleAddExplorerItems}
          onRemoveItem={handleRemoveExplorerItem}
          onQuickAddAudioClip={handleQuickAddAudioClip}
          onDropAudioItem={handleDropAudioItem}
          onAudioDragTargetChange={setExternalAudioDropTarget}
          onDropAudioToSamplerPad={handleAssignSamplerPad}
          onSamplerPadHoverChange={setExternalSamplerPadHover}
        />

        <TrackTimelineScene
          tracks={state.tracks}
          selectedTrackId={state.selectedTrackId}
          selectedTrackIds={selectedTrackIds}
          selectedClipId={selectedClip?.id ?? null}
          selectedClipIds={selectedClipIds}
          vstLibrary={globalVstLibrary}
          bpm={state.bpm}
          isPlaying={isPlaying}
          playheadBeat={playheadBeat}
          scrollResetToken={scrollResetToken}
          loopEnabled={state.loopEnabled}
          loopStartBeat={state.loopStartBeat}
          loopEndBeat={effectiveLoopEnd}
          snapBeats={state.snapBeats}
          totalBars={state.totalBars}
          onSelectTrack={(trackId, mods) => {
            const tracksList = stateRef.current.tracks;
            const target = tracksList.find((t) => t.id === trackId);
            if (mods?.shiftKey && lastSelectedTrackAnchorRef.current) {
              const aIdx = tracksList.findIndex((t) => t.id === lastSelectedTrackAnchorRef.current);
              const bIdx = tracksList.findIndex((t) => t.id === trackId);
              if (aIdx >= 0 && bIdx >= 0) {
                const start = Math.min(aIdx, bIdx);
                const end = Math.max(aIdx, bIdx);
                const range = new Set<string>(tracksList.slice(start, end + 1).map((t) => t.id));
                setSelectedTrackIds(range);
              } else {
                setSelectedTrackIds(new Set([trackId]));
                lastSelectedTrackAnchorRef.current = trackId;
              }
            } else if (mods?.metaOrCtrl) {
              setSelectedTrackIds((prev) => {
                const next = new Set(prev.size > 0 ? prev : stateRef.current.selectedTrackId ? [stateRef.current.selectedTrackId] : []);
                if (next.has(trackId) && next.size > 1) {
                  next.delete(trackId);
                } else {
                  next.add(trackId);
                }
                return next;
              });
              lastSelectedTrackAnchorRef.current = trackId;
            } else {
              setSelectedTrackIds(new Set([trackId]));
              lastSelectedTrackAnchorRef.current = trackId;
            }
            setState((prev) => {
              const track = prev.tracks.find((t) => t.id === trackId);
              return {
                ...prev,
                selectedTrackId: trackId,
                selectedClipId: track?.clips[0]?.id ?? null,
              };
            });
            if (
              (target?.kind === 'vst' || target?.kind === 'dompicwave') &&
              stateRef.current.bottomTab === 'instrument'
            ) {
              setDockCollapsed(true);
            }
          }}
          onSelectClip={handleSelectClip}
          onSelectClips={handleSelectClips}
          onAddInstrumentTrack={() => handleAddInstrumentTrack()}
          onAddDompicWaveTrack={() => handleAddDompicWaveTrack()}
          onAddDompicDrumsTrack={() => handleAddDompicDrumsTrack()}
          onAddSamplerTrack={handleAddSamplerTrack}
          onAddSoundTrack={handleAddSoundTrack}
          onOpenAddVstModal={() => setAddVstOpen(true)}
          onAddExistingVstTrack={handleAddVstTrack}
          onRemoveVstFromLibrary={handleRemoveVstFromLibrary}
          pluginCatalog={pluginCatalog}
          starredPluginIds={starredPluginIds}
          onToggleStarPlugin={handleToggleStarPlugin}
          onSelectCatalogPlugin={handleSelectCatalogPlugin}
          onOpenMorePlugins={() => setMorePluginsOpen(true)}
          onRenameTrack={handleRenameTrack}
          onUpdateTrack={handleUpdateTrack}
          onUpdateMultipleTracks={handleUpdateMultipleTracks}
          onDuplicateTrack={handleDuplicateTrack}
          onDeleteTrack={handleDeleteTrack}
          onDeleteTracksBatch={handleDeleteTracksBatch}
          onCreateClipAt={handleCreateClipAt}
          onMoveClip={handleMoveClip}
          onMoveMultipleClips={handleMoveMultipleClips}
          onResizeClip={handleResizeClip}
          onResizeMultipleClips={handleResizeMultipleClips}
          onLoopResizeClip={handleLoopResizeClip}
          onLoopResizeMultipleClips={handleLoopResizeMultipleClips}
          onDeleteClip={handleDeleteClip}
          onDeleteClipsBatch={handleDeleteClipsBatch}
          onDropMidiClip={handleDropMidiClip}
          onDropAudioItem={handleDropAudioItem}
          onMoveAudioClip={handleMoveAudioClip}
          onMoveMultipleAudioClips={handleMoveMultipleAudioClips}
          onResizeAudioClip={handleResizeAudioClip}
          onResizeMultipleAudioClips={handleResizeMultipleAudioClips}
          onUpdateAudioClip={handleUpdateAudioClip}
          onUpdateMultipleAudioClips={handleUpdateMultipleAudioClips}
          onDeleteAudioClip={handleDeleteAudioClip}
          onCopySelectedClips={handleCopySelectedClips}
          onDuplicateSelectedClips={handleDuplicateSelectedClips}
          onSeekBeat={handleSeekBeat}
          vstLoadStates={vstLoadStates}
          onOpenVstWindow={(trackId) => void handleOpenVstWindow(trackId)}
          onOpenDompicWave={(trackId) => setDompicWaveTrackId(trackId)}
          onOpenPluginWindow={(trackId) => setPluginModalTrackId(trackId)}
          onOpenTrackEffects={handleOpenTrackEffects}
          activeEffectsTrackId={
            state.bottomTab === 'effects' && showDockBody ? effectiveEffectsTrack?.id ?? null : null
          }
          draggingFxSource={draggingFxSource}
          onCloneTrackFx={handleCloneTrackFx}
          externalAudioDropTarget={externalAudioDropTarget}
          onToggleTrackAutomation={handleToggleTrackAutomation}
          onUpdateTrackAutomationPoints={handleUpdateTrackAutomationPoints}
          onSelectTrackAutomationTarget={handleSelectTrackAutomationTarget}
          onConnectSidechain={handleConnectSidechain}
          onDisconnectSidechain={handleDisconnectSidechain}
          onUpdateSidechain={handleUpdateSidechain}
        />
      </div>

      {/* Bottom Dock Resizer Handle */}
      <div
        onPointerDown={handleDockSplitterDown}
        className="h-1 shrink-0 bg-[#2B303A] hover:bg-[#E88D3F] cursor-ns-resize transition-colors"
        title="Drag to resize bottom panel"
      />

      {/* Bottom Dock: Switch between "Instrument", "MIDI", and "Effects" */}
      <section
        className="shrink-0 flex flex-col bg-[#181B21] overflow-hidden"
        style={{ height: showDockBody ? dockHeight : 40 }}
      >
        <div className="h-10 shrink-0 px-3 bg-[#15181E] border-b border-[#2B303A] flex items-center justify-between gap-4 select-none">
          {/* Primary Segmented Switch: Instrument | MIDI | Effects */}
          <div className="flex items-center gap-1 bg-[#111317] border border-[#2B303A] rounded-md p-0.5">
            <button
              type="button"
              onClick={() => switchBottomTab('instrument')}
              title={
                selectedTrack?.kind === 'vst'
                  ? `Pop out ${selectedTrack.vstPluginName || selectedTrack.name} window`
                  : selectedTrack?.kind === 'dompicwave'
                  ? 'Pop out DompicWAVE synth window'
                  : selectedTrack?.kind === 'plugin'
                  ? `Pop out ${selectedTrack.name} plugin window`
                  : 'Open instrument panel'
              }
              className={`h-7 px-3 rounded text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                selectedTrack?.kind === 'vst'
                  ? 'text-[#7FD1B0] hover:bg-[#1E2A26] hover:text-[#A3E5CB]'
                  : selectedTrack?.kind === 'dompicwave'
                  ? 'text-[#FCA5A5] hover:bg-[#2A151B] hover:text-white'
                  : selectedTrack?.kind === 'plugin'
                  ? 'text-[#FDE68A] hover:bg-[#262319] hover:text-white'
                  : state.bottomTab === 'instrument' && showDockBody
                  ? 'bg-[#262B36] text-[#ECEEF2]'
                  : 'text-[#8E96A4] hover:text-[#ECEEF2]'
              }`}
            >
              {selectedTrack?.kind === 'vst' ? (
                <Plug className="w-3.5 h-3.5 text-[#4FA686]" />
              ) : selectedTrack?.kind === 'dompicwave' ? (
                <Waves className="w-3.5 h-3.5 text-[#EF4444]" />
              ) : selectedTrack?.kind === 'dompicdrums' ? (
                <Drum className="w-3.5 h-3.5 text-[#F97316]" />
              ) : selectedTrack?.kind === 'sampler' ? (
                <LayoutGrid className="w-3.5 h-3.5 text-[#A76FF0]" />
              ) : selectedTrack?.kind === 'audio' ? (
                <AudioWaveform className="w-3.5 h-3.5 text-[#4FA686]" />
              ) : selectedTrack?.kind === 'plugin' ? (
                <Plug className="w-3.5 h-3.5" style={{ color: selectedTrack.color }} />
              ) : (
                <Piano className="w-3.5 h-3.5 text-[#E88D3F]" />
              )}
              <span>Instrument</span>
            </button>
            <button
              type="button"
              data-tutorial="bottom-tab-midi"
              onClick={() => switchBottomTab('midi')}
              className={`h-7 px-3 rounded text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                state.bottomTab === 'midi' && showDockBody
                  ? 'bg-[#262B36] text-[#ECEEF2]'
                  : 'text-[#8E96A4] hover:text-[#ECEEF2]'
              }`}
            >
              <Sliders className="w-3.5 h-3.5 text-[#4E8CC7]" />
              <span>MIDI</span>
            </button>
            <button
              type="button"
              onClick={() => switchBottomTab('effects')}
              className={`h-7 px-3 rounded text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                state.bottomTab === 'effects' && showDockBody
                  ? 'bg-[#262B36] text-[#ECEEF2]'
                  : 'text-[#8E96A4] hover:text-[#ECEEF2]'
              }`}
              title={
                selectedParentTrack?.mergeGroupEffects
                  ? `Open Shared Group Effects (${selectedParentTrack.name})`
                  : 'Open Track Effects Rack'
              }
            >
              <Sparkles className="w-3.5 h-3.5 text-[#E88D3F]" />
              <span>Effects</span>
              {(effectiveEffectsTrack?.fx?.chain?.length ?? 0) > 0 && (
                <span className="px-1 py-0.2 rounded bg-[#E88D3F]/20 text-[#E88D3F] text-[10px] font-mono leading-tight">
                  {effectiveEffectsTrack?.fx?.chain.length}
                </span>
              )}
            </button>
          </div>

          {/* Active Track / Clip Context */}
          <div className="flex items-center gap-2 text-xs text-[#8E96A4] min-w-0">
            {selectedTrack ? (
              <>
                <span
                  className="w-2 h-2 rounded-[2px] shrink-0"
                  style={{ backgroundColor: selectedTrack.color }}
                  aria-hidden="true"
                />
                <span className="text-[#ECEEF2] font-medium truncate">{selectedTrack.name}</span>
                {state.bottomTab === 'midi' && selectedClip && (
                  <>
                    <span className="text-[#454D5E]">·</span>
                    <span className="font-mono whitespace-nowrap">
                      {selectedClip.name} ({formatBarLength(selectedClip.lengthBeats)})
                    </span>
                  </>
                )}
                {state.bottomTab === 'effects' && (
                  <>
                    <span className="text-[#454D5E]">·</span>
                    <span className="whitespace-nowrap text-[#E88D3F]">
                      {selectedParentTrack?.mergeGroupEffects && effectiveEffectsTrack
                        ? `Group FX: ${effectiveEffectsTrack.name}${effectiveEffectsTrack.fx?.chain.length ? ` (${effectiveEffectsTrack.fx.chain.length})` : ''}`
                        : effectiveEffectsTrack?.mergeGroupEffects && effectiveEffectsChildCount > 0
                        ? `Shared Group FX (${effectiveEffectsTrack.fx?.chain.length ?? 0})`
                        : effectiveEffectsTrack?.fx?.chain.length
                        ? `${effectiveEffectsTrack.fx.chain.length} Track FX`
                        : 'Track Effects'}
                    </span>
                  </>
                )}
              </>
            ) : (
              <span className="truncate">No track selected</span>
            )}
          </div>

          {/* Collapse / Expand Dock + Always-Playable Keys Toggle */}
          <div className="flex items-center gap-1.5 shrink-0">
            {liveKeyboardNotes.length > 0 && (
              <span className="h-6 px-2 rounded bg-[#E88D3F]/15 border border-[#E88D3F]/40 text-[10px] font-mono text-[#E88D3F] flex items-center whitespace-nowrap">
                {liveKeyboardNotes.map((p) => midiToNoteName(p)).join(' ')}
              </span>
            )}
            {selectedTrack && selectedTrack.kind !== 'audio' && (state.bottomTab === 'midi' || state.bottomTab === 'effects') && (
              <button
                type="button"
                onClick={() => {
                  setDockKeysOpen((o) => !o);
                  setDockCollapsed(false);
                }}
                className={`h-6 px-2 rounded border text-[11px] font-medium flex items-center gap-1 transition-colors whitespace-nowrap ${
                  dockKeysOpen && showDockBody
                    ? 'bg-[#E88D3F]/20 border-[#E88D3F]/60 text-[#E88D3F]'
                    : 'bg-[#111317] border-[#2B303A] text-[#8E96A4] hover:text-[#ECEEF2]'
                }`}
                title="Show clickable mini piano keys (Computer keyboard Z–M / Q–P is always active)"
              >
                <Piano className="w-3 h-3" />
                <span>Keys</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                if (popoutInstrumentSelected) {
                  setState((prev) => ({ ...prev, bottomTab: 'midi' }));
                  setDockCollapsed(false);
                  return;
                }
                setDockCollapsed((c) => !c);
              }}
              className="w-7 h-7 flex items-center justify-center rounded text-[#8E96A4] hover:text-[#ECEEF2] hover:bg-[#1E222A] transition-colors shrink-0"
              title={showDockBody ? 'Collapse bottom panel' : 'Expand bottom panel'}
              aria-label={showDockBody ? 'Collapse panel' : 'Expand panel'}
            >
              {showDockBody ? <ChevronDown className="w-4 h-4" /> : <ChevronUp className="w-4 h-4" />}
            </button>
          </div>
        </div>

        {/* Dock Body */}
        {showDockBody && (
          <div className="flex-1 min-h-0 flex flex-col overflow-hidden bg-[#181B21]">
            <div className="flex-1 min-h-0 overflow-hidden">
            {state.bottomTab === 'effects' ? (
              <TrackEffectsDock
                track={effectiveEffectsTrack}
                bpm={state.bpm}
                clipboard={copiedTrackFx}
                onUpdateTrackFx={handleUpdateTrackFx}
                onCopyFxChain={handleCopyFxChain}
                onCopySingleFx={handleCopySingleFx}
                onPasteFx={handlePasteFx}
                onFxDragStart={(info) => setDraggingFxSource(info)}
                onFxDragEnd={() => setDraggingFxSource(null)}
                groupChildCount={effectiveEffectsChildCount}
                isGroupEffectsMerged={Boolean(effectiveEffectsTrack?.mergeGroupEffects)}
                onToggleMergeGroupEffects={handleToggleMergeGroupEffects}
              />
            ) : state.bottomTab === 'instrument' ? (
              selectedTrack?.kind === 'audio' ? (
                <SoundTrackDock
                  track={selectedTrack}
                  bpm={state.bpm}
                  playheadBeat={playheadBeat}
                  onAddRecordedClip={(trackId, item, startBeat) =>
                    handleDropAudioItem(trackId, item, startBeat)
                  }
                  onDeleteAudioClip={handleDeleteAudioClip}
                  onUpdateAutoTune={handleUpdateTrackAutoTune}
                />
              ) : selectedTrack?.kind === 'sampler' ? (
                <SamplerDock
                  track={selectedTrack}
                  externalPadHover={externalSamplerPadHover}
                  onAssignPad={handleAssignSamplerPad}
                  onUpdatePad={handleUpdateSamplerPad}
                  onClearPad={handleClearSamplerPad}
                  onTriggerPad={handleNoteOn}
                />
              ) : selectedTrack?.kind === 'dompicdrums' ? (
                <DompicDrumsDock
                  track={selectedTrack}
                  onUpdateParams={handleUpdateDompicDrumsParams}
                  onTriggerPad={handleNoteOn}
                />
              ) : (
                <InstrumentDock
                  track={selectedTrack}
                  hostStatus={hostStatus}
                  vstLoadState={selectedTrack ? vstLoadStates[selectedTrack.id] : undefined}
                  onUpdatePianoParams={handleUpdatePianoParams}
                  onUpdateVstParams={handleUpdateVstParams}
                  onNoteOn={handleNoteOn}
                  onNoteOff={handleNoteOff}
                  onOpenVstGuide={() => setVstHostModalOpen(true)}
                  onOpenVstWindow={(trackId) => void handleOpenVstWindow(trackId)}
                  onCloseVstWindow={handleCloseVstWindow}
                  onReloadVst={handleReloadVst}
                  onPanicVst={handlePanicVst}
                  onQuickAddInstrument={() => handleAddInstrumentTrack()}
                />
              )
            ) : (
              <PianoRollEditor
                track={selectedTrack}
                clip={selectedClip}
                snapBeats={state.pianoRollSnapBeats}
                playheadBeat={playheadBeat}
                onChangeSnapBeats={(beats) => setState((prev) => ({ ...prev, pianoRollSnapBeats: beats }))}
                onAddNote={handleAddNote}
                onAddNotesBatch={handleAddNotesBatch}
                onUpdateNote={handleUpdateNote}
                onUpdateNotesBatch={handleUpdateNotesBatch}
                onDeleteNote={handleDeleteNote}
                onDeleteNotesBatch={handleDeleteNotesBatch}
                onClearClip={handleClearClip}
                onResizeClipLength={(trackId, clipId, newLengthBeats) => {
                  const target = state.tracks
                    .find((t) => t.id === trackId)
                    ?.clips.find((c) => c.id === clipId);
                  if (target) {
                    handleResizeClip(trackId, clipId, target.startBeat, newLengthBeats);
                  }
                }}
                onCreateClip={(trackId) => handleCreateClipAt(trackId, 0)}
                onAuditionNoteOn={(track, pitch) => handleNoteOn(track, pitch, 100)}
                onAuditionNoteOff={handleNoteOff}
                onSeekBeat={handleSeekBeat}
                onEnterMidiEdit={() => {
                  if (selectedClipIdsRef.current.size > 0) {
                    setSelectedClipIds(new Set());
                  }
                }}
                tutorialScaleCommand={tutorialScaleCommand}
              />
            )}
            </div>
            {dockKeysOpen &&
              (state.bottomTab === 'midi' || state.bottomTab === 'effects') &&
              selectedTrack &&
              selectedTrack.kind !== 'audio' && (
                <div className="shrink-0 border-t border-[#2B303A] bg-[#13161C] px-2.5 py-1.5">
                  <PlayablePiano
                    size="mini"
                    baseOctave={
                      selectedTrack.kind === 'dompicdrums' || selectedTrack.kind === 'sampler'
                        ? 2
                        : selectedTrack.pianoParams?.octave ?? 3
                    }
                    octaveCount={selectedTrack.kind === 'dompicdrums' || selectedTrack.kind === 'sampler' ? 2 : 3}
                    onChangeOctave={
                      selectedTrack.kind === 'dompicdrums' || selectedTrack.kind === 'sampler'
                        ? undefined
                        : (oct) => handleUpdatePianoParams(selectedTrack.id, { octave: oct })
                    }
                    onNoteOn={(pitch, vel) => handleNoteOn(selectedTrack, pitch, vel)}
                    onNoteOff={(pitch) => handleNoteOff(selectedTrack, pitch)}
                  />
                </div>
              )}
          </div>
        )}
      </section>

      {/* Modals */}
      <MiniPluginModal
        isOpen={Boolean(pluginModalTrackId)}
        track={state.tracks.find((t) => t.id === pluginModalTrackId) ?? null}
        onClose={() => setPluginModalTrackId(null)}
        onUpdatePluginParams={handleUpdateMiniPluginParams}
        onNoteOn={handleNoteOn}
        onNoteOff={handleNoteOff}
      />

      <MorePluginsModal
        isOpen={morePluginsOpen}
        onClose={() => setMorePluginsOpen(false)}
        catalog={pluginCatalog}
        starredIds={starredPluginIds}
        onToggleStar={handleToggleStarPlugin}
        onSelectPlugin={handleSelectCatalogPlugin}
        onOpenAddVstModal={() => setAddVstOpen(true)}
        onRemoveVst={handleRemoveVstFromLibrary}
      />

      <AddVstModal
        isOpen={addVstOpen}
        onClose={() => setAddVstOpen(false)}
        hostStatus={hostStatus}
        onRetryHost={probeHost}
        existingLibrary={globalVstLibrary}
        onAddToLibrary={handleAddVstToLibrary}
      />

      <VstHostModal
        isOpen={vstHostModalOpen}
        onClose={() => setVstHostModalOpen(false)}
        hostStatus={hostStatus}
        onRetryConnection={async () => {
          await probeHost();
        }}
      />

      <DompicWaveModal
        isOpen={Boolean(dompicWaveTrackId)}
        track={state.tracks.find((t) => t.id === dompicWaveTrackId) ?? null}
        bpm={state.bpm}
        requestedTab={dompicWaveTabReq}
        onClose={() => setDompicWaveTrackId(null)}
        onUpdateParams={handleUpdateDompicWaveParams}
        onNoteOn={handleNoteOn}
        onNoteOff={handleNoteOff}
      />

      {activeTutorial && activeTutorialDef && (
        <TutorialCoachmark
          tutorial={activeTutorialDef}
          stepIndex={activeTutorial.stepIdx}
          onPrev={() => handleStepTutorial(-1)}
          onNext={() => handleStepTutorial(1)}
          onClose={() => setActiveTutorial(null)}
          onTriggerAction={handleTutorialAction}
          onFinishTutorial={handleFinishTutorial}
        />
      )}

      {exportNotice && (
        <div
          className={`fixed bottom-14 right-4 z-50 px-3.5 py-2 rounded-md border text-xs shadow-xl ${
            exportNotice.kind === 'error'
              ? 'bg-[#2A181B] border-[#EF4444]/50 text-[#FCA5A5]'
              : 'bg-[#181B21] border-[#4FA686]/50 text-[#ECEEF2]'
          }`}
          role="status"
        >
          {exportNotice.text}
        </div>
      )}
    </div>
  );
}
