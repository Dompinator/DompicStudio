import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Download,
  FolderOpen,
  Globe,
  GripVertical,
  Plus,
  RotateCcw,
  Save,
  Settings,
  Trash2,
  X,
} from 'lucide-react';
import {
  CustomWavetableDef,
  DEFAULT_DOMPIC_THEME,
  DOMPIC_THEME_PRESETS,
  DOMPIC_WAVE_PRESETS,
  DompicEnvelopeParams,
  DompicFilterParams,
  DompicFxParams,
  DompicLfoParams,
  DompicModRoute,
  DompicModSourceId,
  DompicModTargetId,
  DompicOscParams,
  DompicRandParams,
  DompicWaveParams,
  DompicWavePresetDef,
  DompicWaveTheme,
  Track,
  cloneDompicWaveParams,
  createDefaultEnvelope,
  createDefaultLfo,
  createDefaultMacro,
  createDefaultOsc,
  getModSourceMeta,
  getModTargetLabel,
  getTrackDompicWaveParams,
} from '../../types/daw';
import { audioEngine } from '../../audio/audioEngine';
import {
  getDecodedAudioBuffer,
  isSupportedAudioFile,
  registerAudioBlob,
} from '../../audio/audioStore';
import { detectAudioRootPitch } from '../../audio/pitchDetection';
import { createId } from '../../utils/music';
import {
  DOMPICWAVE_VST3_DOWNLOAD_URL,
  DompicLibraryStatus,
  StandaloneExportResult,
  deleteUserWavePreset,
  deleteUserWavetable,
  exportDompicWaveStandalone,
  getDompicLibraryStatus,
  listUserWavePresets,
  listUserWavetables,
  loadDompicWaveTheme,
  pickDompicFolderOnPc,
  saveDompicWaveTheme,
  saveUserWavePreset,
  saveUserWavetable,
  setDompicLibraryRoot,
} from '../../services/dompicWaveLibrary';
import {
  CLOUD_LIBRARY_ENABLED,
  PublicInstrumentItem,
  STUDIO_OWNER_EMAIL,
  fetchPublicInstruments,
  getCachedPublicInstruments,
  isStudioOwner,
  publishDompicWaveInstrument,
  signInWithGoogleForPublish,
  signOutCreator,
  subscribeAuthUser,
  subscribePublicInstruments,
} from '../../services/publicInstrumentService';
import { INSTRUMENT_CATEGORIES } from '../../types/daw';
import type { User } from 'firebase/auth';
import { PlayablePiano } from '../PlayablePiano';
import { DompicWaveUiProvider } from './DompicWaveContext';
import { ModSlider } from './ModSlider';
import { RotaryKnob } from './RotaryKnob';
import { OscillatorCard } from './OscillatorCard';
import { FilterCard } from './FilterCard';
import { EnvelopePanel } from './EnvelopePanel';
import { LfoPanel } from './LfoPanel';
import { EffectsRack } from './EffectsRack';
import { WavetableEditorModal } from './WavetableEditorModal';

interface DompicWaveModalProps {
  isOpen: boolean;
  track: Track | null;
  bpm?: number;
  requestedTab?: { tab: SynthTab; seq: number } | null;
  onClose: () => void;
  onUpdateParams: (trackId: string, next: DompicWaveParams) => void;
  onNoteOn: (track: Track, pitch: number, velocity: number) => void;
  onNoteOff: (track: Track, pitch: number) => void;
}

type SynthTab = 'voice' | 'effects' | 'matrix';

const THEME_COLOR_FIELDS: Array<{ key: keyof DompicWaveTheme; label: string; hint: string }> = [
  { key: 'bgPrimary', label: 'Background', hint: 'Main chassis backdrop' },
  { key: 'bgDeep', label: 'Deep Wells', hint: 'Displays, scopes & recessed slots' },
  { key: 'bgSurface', label: 'Panel Surface', hint: 'Oscillator, LFO & FX cards' },
  { key: 'borderColor', label: 'Borders', hint: 'Card outlines & dividers' },
  { key: 'buttonAccent', label: 'Buttons & Accents', hint: 'Primary buttons, macros & sliders' },
  { key: 'envLfoColor', label: 'Envelopes & LFOs', hint: 'ENV 1–3, LFO 1–4 & Rand graphs' },
  { key: 'filterColor', label: 'Filters', hint: 'Filter 1 & 2 curves and controls' },
  { key: 'modColor', label: 'Live Mod Rings', hint: 'Real-time moving knob indicators' },
];

export const DompicWaveModal: React.FC<DompicWaveModalProps> = ({
  isOpen,
  track,
  bpm = 120,
  requestedTab = null,
  onClose,
  onUpdateParams,
  onNoteOn,
  onNoteOff,
}) => {
  const [activeTab, setActiveTab] = useState<SynthTab>('voice');
  const [draggingModSource, setDraggingModSource] = useState<DompicModSourceId | null>(null);
  const [editingMacroIdx, setEditingMacroIdx] = useState<number | null>(null);
  const [macroDraft, setMacroDraft] = useState('');
  const [keyboardOctave, setKeyboardOctave] = useState(3);
  const [newModSource, setNewModSource] = useState<DompicModSourceId>('lfo1');
  const [newModTarget, setNewModTarget] = useState<DompicModTargetId>('filter1.cutoff');
  const [scopeMode, setScopeMode] = useState<'wave' | 'meter' | 'spectrum'>(() => {
    try {
      const saved = window.localStorage.getItem('dompicwave_scope_mode_v1');
      if (saved === 'meter' || saved === 'spectrum' || saved === 'wave') return saved;
    } catch {
      // Ignore
    }
    return 'wave';
  });
  const scopeCanvasRef = useRef<HTMLCanvasElement>(null);
  const meterLRef = useRef<HTMLDivElement>(null);
  const meterRRef = useRef<HTMLDivElement>(null);
  const audioSampleInputRef = useRef<HTMLInputElement>(null);

  const cycleScopeMode = () => {
    setScopeMode((prev) => {
      const next = prev === 'wave' ? 'meter' : prev === 'meter' ? 'spectrum' : 'wave';
      try {
        window.localStorage.setItem('dompicwave_scope_mode_v1', next);
      } catch {
        // Ignore
      }
      return next;
    });
  };

  // Theme, Presets, Wavetables, Standalone & Desktop DompicStudio Folder State
  const [theme, setTheme] = useState<DompicWaveTheme>(DEFAULT_DOMPIC_THEME);
  const [showSettings, setShowSettings] = useState(false);
  const [libraryStatus, setLibraryStatus] = useState<DompicLibraryStatus | null>(null);
  const [showFolderPrompt, setShowFolderPrompt] = useState(false);
  const [userPresets, setUserPresets] = useState<DompicWavePresetDef[]>([]);
  const [userWavetables, setUserWavetables] = useState<CustomWavetableDef[]>([]);
  const [showSavePreset, setShowSavePreset] = useState(false);
  const [savePresetDraft, setSavePresetDraft] = useState('');
  const [editingWaveOscIdx, setEditingWaveOscIdx] = useState<number | null>(null);
  const [pendingActionAfterFolder, setPendingActionAfterFolder] = useState<
    'savePreset' | 'exportStandalone' | null
  >(null);
  const [exportNotice, setExportNotice] = useState<{
    title: string;
    detail: string;
    isError?: boolean;
  } | null>(null);

  // Public Community Publish Dialog State
  const [showPublishDialog, setShowPublishDialog] = useState(false);
  const [publishName, setPublishName] = useState('');
  const [publishSectionChoice, setPublishSectionChoice] = useState('Synths');
  const [publishNewSection, setPublishNewSection] = useState('');
  const [publishDetail, setPublishDetail] = useState('');
  const [publishError, setPublishError] = useState<string | null>(null);
  const [isPublishing, setIsPublishing] = useState(false);
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [authUser, setAuthUser] = useState<User | null>(null);
  const [publicItems, setPublicItems] = useState<PublicInstrumentItem[]>(() =>
    getCachedPublicInstruments()
  );

  useEffect(() => {
    const unsubAuth = subscribeAuthUser(setAuthUser);
    const unsubPub = subscribePublicInstruments(() => {
      setPublicItems(getCachedPublicInstruments());
    });
    return () => {
      unsubAuth();
      unsubPub();
    };
  }, []);

  useEffect(() => {
    if (!requestedTab) return;
    setActiveTab(requestedTab.tab);
  }, [requestedTab?.seq]);

  const refreshLibrary = async () => {
    const [status, presets, wavetables, loadedTheme] = await Promise.all([
      getDompicLibraryStatus(),
      listUserWavePresets(),
      listUserWavetables(),
      loadDompicWaveTheme(),
    ]);
    setLibraryStatus(status);
    setUserPresets(presets);
    setUserWavetables(wavetables);
    setTheme(loadedTheme);
    if (status.isDesktop && !status.configured) {
      setShowFolderPrompt(true);
    }
  };

  useEffect(() => {
    if (!isOpen) return;
    void refreshLibrary();
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey && e.shiftKey && e.key.toLowerCase() === 'p') {
        e.preventDefault();
        const presetName = track?.dompicWaveParams?.presetName ?? '';
        setPublishName(presetName && presetName !== 'Init' ? presetName : '');
        setPublishDetail('');
        setPublishError(null);
        setPublishNewSection('');
        setShowPublishDialog(true);
        void fetchPublicInstruments().catch(() => {});
        return;
      }
      if (e.key === 'Escape') {
        if (editingWaveOscIdx !== null) setEditingWaveOscIdx(null);
        else if (showPublishDialog) setShowPublishDialog(false);
        else if (showSettings) setShowSettings(false);
        else if (showFolderPrompt) setShowFolderPrompt(false);
        else if (showSavePreset) setShowSavePreset(false);
        else if (exportNotice) setExportNotice(null);
        else onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose, editingWaveOscIdx, showPublishDialog, showSettings, showFolderPrompt, showSavePreset, exportNotice, track?.dompicWaveParams?.presetName]);

  // Real-time top-right oscilloscope & stereo meter polling (live keys + song MIDI playback)
  useEffect(() => {
    if (!isOpen || !track) return;
    audioEngine.ensureDompicWaveAnalyser(track);

    let rafId = 0;
    let floatBuf: Float32Array<ArrayBuffer> | null = null;
    let freqBuf: Uint8Array<ArrayBuffer> | null = null;
    let smoothedMeter = 0;
    let peakHold = 0;
    let peakHoldFrames = 0;

    const draw = () => {
      const analyser = audioEngine.getDompicWaveAnalyser(track.id);
      const canvas = scopeCanvasRef.current;

      if (document.hidden) {
        rafId = window.requestAnimationFrame(draw);
        return;
      }
      if (canvas) {
        const ctx = canvas.getContext('2d');
        if (ctx) {
          const w = canvas.width;
          const h = canvas.height;
          ctx.clearRect(0, 0, w, h);
          ctx.fillStyle = theme.bgDeep;
          ctx.fillRect(0, 0, w, h);

          let peak = 0;
          let rms = 0;
          if (analyser) {
            const fftSize = analyser.fftSize || 2048;
            if (!floatBuf || floatBuf.length !== fftSize) {
              floatBuf = new Float32Array(new ArrayBuffer(fftSize * 4));
            }
            analyser.getFloatTimeDomainData(floatBuf);
            let sumSq = 0;
            for (let i = 0; i < floatBuf.length; i++) {
              const s = floatBuf[i];
              const abs = Math.abs(s);
              if (abs > peak) peak = abs;
              sumSq += s * s;
            }
            rms = Math.sqrt(sumSq / floatBuf.length);
            smoothedMeter = Math.max(peak, smoothedMeter * 0.86);
            if (peak >= peakHold) {
              peakHold = peak;
              peakHoldFrames = 45;
            } else if (peakHoldFrames > 0) {
              peakHoldFrames -= 1;
            } else {
              peakHold *= 0.94;
            }
          } else {
            smoothedMeter = smoothedMeter > 0.005 ? smoothedMeter * 0.82 : 0;
            peakHold = peakHold > 0.005 ? peakHold * 0.88 : 0;
          }

          if (scopeMode === 'wave') {
            // Center baseline grid
            ctx.strokeStyle = theme.borderColor;
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(0, h / 2);
            ctx.lineTo(w, h / 2);
            ctx.stroke();

            if (floatBuf && peak > 0.0012) {
              const searchLimit = Math.floor(floatBuf.length * 0.5);
              let triggerIdx = 0;
              for (let i = 1; i < searchLimit; i++) {
                if (floatBuf[i - 1] < 0 && floatBuf[i] >= 0) {
                  triggerIdx = i;
                  break;
                }
              }

              const windowSamples = Math.min(340, floatBuf.length - triggerIdx);
              const autoGain = Math.min(9, 0.84 / Math.max(peak, 0.095));

              ctx.beginPath();
              ctx.moveTo(0, h / 2);
              for (let i = 0; i < windowSamples; i++) {
                const v = Math.max(-1, Math.min(1, floatBuf[triggerIdx + i] * autoGain));
                const x = (i / Math.max(1, windowSamples - 1)) * w;
                const y = h / 2 - v * (h * 0.43);
                ctx.lineTo(x, y);
              }
              ctx.lineTo(w, h / 2);
              ctx.closePath();
              ctx.fillStyle = `${theme.envLfoColor}2A`;
              ctx.fill();

              ctx.strokeStyle = theme.envLfoColor;
              ctx.lineWidth = 1.65;
              ctx.beginPath();
              for (let i = 0; i < windowSamples; i++) {
                const v = Math.max(-1, Math.min(1, floatBuf[triggerIdx + i] * autoGain));
                const x = (i / Math.max(1, windowSamples - 1)) * w;
                const y = h / 2 - v * (h * 0.43);
                if (i === 0) ctx.moveTo(x, y);
                else ctx.lineTo(x, y);
              }
              ctx.stroke();
            } else {
              ctx.strokeStyle = theme.envLfoColor;
              ctx.lineWidth = 1.25;
              ctx.globalAlpha = 0.6;
              ctx.beginPath();
              ctx.moveTo(0, h / 2);
              ctx.lineTo(w, h / 2);
              ctx.stroke();
              ctx.globalAlpha = 1;
            }
          } else if (scopeMode === 'meter') {
            // Stereo-style Volume / Peak LED Visualizer with live dB readout
            const db = smoothedMeter > 0.0005 ? 20 * Math.log10(smoothedMeter) : -60;
            const rmsNorm = Math.max(0, Math.min(1, rms * 2.1));
            const peakNorm = Math.max(0, Math.min(1, smoothedMeter * 1.15));
            const holdNorm = Math.max(0, Math.min(1, peakHold * 1.15));
            const barPad = 4;
            const barW = w - 42;
            const barH = 7;

            // Segmented tracks (Peak L & RMS R)
            const drawBar = (y: number, val: number, hold: number) => {
              ctx.fillStyle = '#0F1522';
              ctx.fillRect(barPad, y, barW, barH);
              const segs = 20;
              const segW = (barW - (segs - 1)) / segs;
              const lit = Math.round(val * segs);
              for (let s = 0; s < segs; s++) {
                if (s >= lit) continue;
                const ratio = s / (segs - 1);
                ctx.fillStyle = ratio > 0.85 ? '#EF4444' : ratio > 0.62 ? '#FBBF24' : '#34D399';
                ctx.fillRect(barPad + s * (segW + 1), y, segW, barH);
              }
              if (hold > 0.02) {
                const hx = barPad + Math.min(barW - 2, Math.round(hold * barW));
                ctx.fillStyle = hold > 0.92 ? '#FCA5A5' : '#FFFFFF';
                ctx.fillRect(hx, y - 0.5, 2, barH + 1);
              }
            };

            drawBar(5, peakNorm, holdNorm);
            drawBar(16, rmsNorm, Math.min(1, peakHold * 0.92));

            ctx.font = 'bold 8.5px ui-monospace, SFMono-Regular, monospace';
            ctx.textAlign = 'right';
            ctx.textBaseline = 'middle';
            ctx.fillStyle = db > -1 ? '#FCA5A5' : db > -6 ? '#FDE68A' : '#CBD5E1';
            ctx.fillText(db <= -55 ? '-∞' : `${db >= 0 ? '+' : ''}${db.toFixed(0)}dB`, w - 4, h / 2);
          } else {
            // Compact Real-Time Spectrum Analyzer Bars
            const bars = 24;
            if (analyser) {
              const binCount = analyser.frequencyBinCount;
              if (!freqBuf || freqBuf.length !== binCount) {
                freqBuf = new Uint8Array(new ArrayBuffer(binCount));
              }
              analyser.getByteFrequencyData(freqBuf);
              const bw = (w - 6) / bars;
              for (let i = 0; i < bars; i++) {
                const startBin = Math.floor(Math.pow(i / bars, 1.9) * (binCount * 0.55));
                const endBin = Math.max(startBin + 1, Math.floor(Math.pow((i + 1) / bars, 1.9) * (binCount * 0.55)));
                let maxV = 0;
                for (let b = startBin; b < endBin && b < binCount; b++) {
                  if (freqBuf[b] > maxV) maxV = freqBuf[b];
                }
                const norm = maxV / 255;
                const bh = Math.max(1.5, norm * (h - 4));
                ctx.fillStyle = norm > 0.78 ? '#FBBF24' : theme.modColor;
                ctx.globalAlpha = 0.35 + norm * 0.65;
                ctx.fillRect(3 + i * bw, h - 2 - bh, Math.max(2, bw - 1.5), bh);
              }
              ctx.globalAlpha = 1;
            }
          }

          const pctL = Math.min(100, Math.round(smoothedMeter * 165));
          const pctR = Math.min(100, Math.round(smoothedMeter * 155));
          if (meterLRef.current) meterLRef.current.style.height = `${pctL}%`;
          if (meterRRef.current) meterRRef.current.style.height = `${pctR}%`;
        }
      }
      rafId = window.requestAnimationFrame(draw);
    };

    rafId = window.requestAnimationFrame(draw);
    return () => window.cancelAnimationFrame(rafId);
  }, [isOpen, track, theme, scopeMode]);

  const params = useMemo(
    () => (track ? getTrackDompicWaveParams(track) : null),
    [track]
  );

  const allPresets = useMemo(
    () => [...DOMPIC_WAVE_PRESETS, ...userPresets],
    [userPresets]
  );

  const availableSectionLabels = useMemo(() => {
    const seen = new Set<string>();
    const list: string[] = [];
    for (const c of INSTRUMENT_CATEGORIES) {
      seen.add(c.label.toLowerCase());
      list.push(c.label);
    }
    for (const pub of publicItems) {
      const cat = pub.category.trim();
      if (cat && !seen.has(cat.toLowerCase())) {
        seen.add(cat.toLowerCase());
        list.push(cat);
      }
    }
    return list;
  }, [publicItems]);

  if (!isOpen || !track || !params) return null;

  const commit = (updater: (cur: DompicWaveParams) => DompicWaveParams) => {
    onUpdateParams(track.id, updater(params));
  };

  const updateOsc = (idx: number, patch: Partial<DompicOscParams>) => {
    commit((cur) => {
      const nextOsc = [...cur.oscillators];
      nextOsc[idx] = { ...nextOsc[idx], ...patch };
      return { ...cur, oscillators: nextOsc };
    });
  };

  const addOsc = () => {
    commit((cur) => {
      const nextIdx = cur.oscillators.length;
      const fresh = createDefaultOsc(nextIdx);
      fresh.enabled = true;
      fresh.pitchSemis = 0;
      return { ...cur, oscillators: [...cur.oscillators, fresh] };
    });
  };

  const handleLoadAudioSampleFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !isSupportedAudioFile(file)) return;
    try {
      const item = await registerAudioBlob(file, file.name, 'DompicWAVE Samples');
      const decoded = await getDecodedAudioBuffer(item.id);
      const detected = decoded
        ? detectAudioRootPitch(decoded)
        : { rootMidi: 60, centsOffset: 0, noteName: 'C4', confidence: 0 };
      const cleanName = file.name.replace(/\.[^.]+$/, '').slice(0, 28) || 'Audio Sample';

      commit((cur) => {
        const baseOsc = cur.oscillators[0] ?? createDefaultOsc(0);
        const sampleOsc: DompicOscParams = {
          ...baseOsc,
          enabled: true,
          wavetableId: 'audioSample',
          wavetableName: cleanName,
          audioFileName: file.name,
          customWave: undefined,
          sampleAssetId: item.id,
          sampleName: cleanName,
          sampleRootMidi: detected.rootMidi,
          sampleRootCents: detected.centsOffset,
          samplePeaks: item.peaks,
          sampleConfidence: detected.confidence,
          sampleLoop: false,
          pitchSemis: 0,
          fineCents: 0,
          level: Math.max(0.82, baseOsc.level),
          unisonVoices: 1,
          unisonDetune: 0,
          warpMode: 'none',
          warpAmount: 0,
        };
        const restOscs = cur.oscillators.slice(1).map((o) => ({ ...o, enabled: false }));
        return {
          ...cur,
          oscillators: [sampleOsc, ...restOscs],
          subOsc: cur.subOsc ? { ...cur.subOsc, enabled: false } : undefined,
        };
      });
    } catch {
      // Ignore undecodable files
    }
  };

  const removeOsc = (idx: number) => {
    commit((cur) => {
      if (cur.oscillators.length <= 1) return cur;
      const nextOsc = cur.oscillators.filter((_, i) => i !== idx);
      return { ...cur, oscillators: nextOsc };
    });
  };

  const updateFilter = (idx: 0 | 1, patch: Partial<DompicFilterParams>) => {
    commit((cur) => {
      const nextFilters = [...cur.filters] as DompicWaveParams['filters'];
      nextFilters[idx] = { ...nextFilters[idx], ...patch };
      return { ...cur, filters: nextFilters };
    });
  };

  const updateEnvelope = (idx: number, patch: Partial<DompicEnvelopeParams>) => {
    commit((cur) => {
      const nextEnvs = [...cur.envelopes];
      nextEnvs[idx] = { ...nextEnvs[idx], ...patch };
      return {
        ...cur,
        env1: idx === 0 ? nextEnvs[0] : cur.env1,
        envelopes: nextEnvs,
      };
    });
  };

  const addEnvelope = () => {
    commit((cur) => ({
      ...cur,
      envelopes: [...cur.envelopes, createDefaultEnvelope()],
    }));
  };

  const removeEnvelope = (idx: number) => {
    commit((cur) => {
      if (cur.envelopes.length <= 3) return cur;
      return { ...cur, envelopes: cur.envelopes.filter((_, i) => i !== idx) };
    });
  };

  const updateLfo = (idx: number, patch: Partial<DompicLfoParams>) => {
    commit((cur) => {
      const nextLfos = [...cur.lfos];
      nextLfos[idx] = { ...nextLfos[idx], ...patch };
      return { ...cur, lfos: nextLfos };
    });
  };

  const addLfo = () => {
    commit((cur) => ({
      ...cur,
      lfos: [...cur.lfos, createDefaultLfo(cur.lfos.length)],
    }));
  };

  const removeLfo = (idx: number) => {
    commit((cur) => {
      if (cur.lfos.length <= 4) return cur;
      return { ...cur, lfos: cur.lfos.filter((_, i) => i !== idx) };
    });
  };

  const addMacro = () => {
    commit((cur) => ({
      ...cur,
      macros: [...cur.macros, createDefaultMacro(cur.macros.length)],
    }));
  };

  const removeMacro = (idx: number) => {
    commit((cur) => {
      if (cur.macros.length <= 4) return cur;
      return { ...cur, macros: cur.macros.filter((_, i) => i !== idx) };
    });
  };

  const updateRand = (idx: 0 | 1, patch: Partial<DompicRandParams>) => {
    commit((cur) => {
      const nextRands = [...cur.rands] as DompicWaveParams['rands'];
      nextRands[idx] = { ...nextRands[idx], ...patch };
      return { ...cur, rands: nextRands };
    });
  };

  const updateFx = (patch: Partial<DompicFxParams>) => {
    commit((cur) => ({ ...cur, fx: { ...cur.fx, ...patch } }));
  };

  const applyThemeUpdate = (nextTheme: DompicWaveTheme) => {
    setTheme(nextTheme);
    void saveDompicWaveTheme(nextTheme);
  };

  const handleDropModSource = (source: DompicModSourceId, target: DompicModTargetId) => {
    commit((cur) => {
      const existing = cur.mods.find((m) => m.source === source && m.target === target);
      if (existing) return cur;
      const nextMod: DompicModRoute = {
        id: createId('mod'),
        source,
        target,
        amount: 0.35,
      };
      return { ...cur, mods: [...cur.mods, nextMod] };
    });
    setDraggingModSource(null);
  };

  const handleRemoveMod = (modId: string) => {
    commit((cur) => ({
      ...cur,
      mods: cur.mods.filter((m) => m.id !== modId),
    }));
  };

  const handleUpdateModAmount = (modId: string, amount: number) => {
    const clamped = Math.max(-1, Math.min(1, Number(amount.toFixed(2))));
    commit((cur) => ({
      ...cur,
      mods: cur.mods.map((m) => (m.id === modId ? { ...m, amount: clamped } : m)),
    }));
  };

  const cyclePreset = (dir: -1 | 1) => {
    const idx = allPresets.findIndex((p) => p.name === params.presetName);
    const nextIdx =
      idx < 0 ? 0 : (idx + dir + allPresets.length) % allPresets.length;
    onUpdateParams(track.id, cloneDompicWaveParams(allPresets[nextIdx].params));
  };

  const ensureFolderReady = (): boolean => {
    if (libraryStatus?.isDesktop && !libraryStatus.configured) {
      setShowFolderPrompt(true);
      return false;
    }
    return true;
  };

  const runStandaloneExport = async () => {
    if (!ensureFolderReady()) {
      setPendingActionAfterFolder('exportStandalone');
      return;
    }
    try {
      const res: StandaloneExportResult = await exportDompicWaveStandalone(params, theme);
      if (res.desktopSaved) {
        const nativeInfo =
          res.nativeCopied && res.nativeCopied.length > 0
            ? ` + native VST3/Standalone (${res.nativeCopied.length})`
            : '';
        setExportNotice({
          title: 'Standalone DompicWAVE Exported',
          detail: `Saved standalone synth & .dompicwave patch${nativeInfo} into ${res.standaloneDir}`,
        });
      } else {
        setExportNotice({
          title: 'Standalone DompicWAVE Downloaded',
          detail: 'Downloaded offline Standalone Synth (.html) and .dompicwave patch for external use.',
        });
      }
      await refreshLibrary();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('FOLDER_NOT_CONFIGURED')) {
        setPendingActionAfterFolder('exportStandalone');
        setShowFolderPrompt(true);
      } else {
        setExportNotice({
          title: 'Standalone Export Failed',
          detail: msg,
          isError: true,
        });
      }
    }
  };

  const handleChoosePcFolder = async () => {
    const chosen = await pickDompicFolderOnPc();
    if (!chosen) return;
    const updated = await setDompicLibraryRoot(chosen);
    setLibraryStatus(updated);
    setShowFolderPrompt(false);
    await refreshLibrary();
    if (pendingActionAfterFolder === 'savePreset') {
      setPendingActionAfterFolder(null);
      setSavePresetDraft(params.presetName === 'Init' ? 'My Preset' : params.presetName);
      setShowSavePreset(true);
    } else if (pendingActionAfterFolder === 'exportStandalone') {
      setPendingActionAfterFolder(null);
      void runStandaloneExport();
    }
  };

  const handleCreateInSuggestedFolder = async () => {
    if (!libraryStatus?.suggestedParentDir) return;
    const updated = await setDompicLibraryRoot(libraryStatus.suggestedParentDir);
    setLibraryStatus(updated);
    setShowFolderPrompt(false);
    await refreshLibrary();
    if (pendingActionAfterFolder === 'savePreset') {
      setPendingActionAfterFolder(null);
      setSavePresetDraft(params.presetName === 'Init' ? 'My Preset' : params.presetName);
      setShowSavePreset(true);
    } else if (pendingActionAfterFolder === 'exportStandalone') {
      setPendingActionAfterFolder(null);
      void runStandaloneExport();
    }
  };

  const handleOpenSavePreset = () => {
    if (!ensureFolderReady()) {
      setPendingActionAfterFolder('savePreset');
      return;
    }
    setSavePresetDraft(params.presetName === 'Init' ? 'My Preset' : params.presetName);
    setShowSavePreset(true);
  };

  const handleConfirmSavePreset = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = savePresetDraft.trim() || 'My Preset';
    const nextParams = { ...params, presetName: clean };
    await saveUserWavePreset(clean, nextParams);
    onUpdateParams(track.id, nextParams);
    setShowSavePreset(false);
    await refreshLibrary();
  };

  const handleOpenPublishDialog = () => {
    setPublishName(params.presetName === 'Init' ? '' : params.presetName);
    setPublishDetail('');
    setPublishError(null);
    setPublishNewSection('');
    setShowPublishDialog(true);
    void fetchPublicInstruments().catch(() => {});
  };

  const handleGoogleSignInForPublish = async () => {
    setIsSigningIn(true);
    setPublishError(null);
    try {
      await signInWithGoogleForPublish();
    } catch (err) {
      setPublishError(err instanceof Error ? err.message : 'Google sign-in failed.');
    } finally {
      setIsSigningIn(false);
    }
  };

  const handleConfirmPublish = async (e: React.FormEvent) => {
    e.preventDefault();
    setPublishError(null);
    const chosenSection =
      publishSectionChoice === '__new__' ? publishNewSection.trim() : publishSectionChoice;
    if (!publishName.trim()) {
      setPublishError('Please enter a name for your instrument.');
      return;
    }
    if (!chosenSection) {
      setPublishError('Please choose a section or type a new section name.');
      return;
    }
    setIsPublishing(true);
    try {
      const published = await publishDompicWaveInstrument({
        name: publishName,
        category: chosenSection,
        detail: publishDetail,
        waveParams: params,
      });
      setShowPublishDialog(false);
      setExportNotice({
        title: 'Published to Instruments',
        detail: `"${published.name}" is now live in the "${published.category}" section for all DompicSTUDIO users!`,
      });
    } catch (err) {
      setPublishError(err instanceof Error ? err.message : 'Failed to publish instrument.');
    } finally {
      setIsPublishing(false);
    }
  };

  const isCurrentUserPreset = userPresets.some((p) => p.name === params.presetName);

  return (
    <DompicWaveUiProvider
      value={{
        trackId: track.id,
        params,
        bpm,
        theme,
        onUpdateModAmount: handleUpdateModAmount,
        onRemoveMod: handleRemoveMod,
      }}
    >
      <div
        className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-2.5"
        role="dialog"
        aria-modal="true"
        aria-label="DompicWAVE Wavetable Synthesizer"
        onMouseDown={(e) => {
          if (e.target === e.currentTarget) onClose();
        }}
      >
        <div
          className="w-[min(1180px,97vw)] h-[min(740px,93vh)] rounded-xl border shadow-2xl flex flex-col overflow-hidden select-none relative"
          style={{ backgroundColor: theme.bgPrimary, borderColor: theme.borderColor }}
        >
          {/* Top Bar: Logo | VOICE · EFFECTS · MATRIX | < Preset > Save Settings Folder | Download Standalone + Scope + Close */}
          <header
            className="h-11 shrink-0 px-3 border-b flex items-center justify-between gap-3"
            style={{ backgroundColor: theme.bgDeep, borderColor: theme.borderColor }}
          >
            <div className="flex items-center gap-4">
              <div
                className="flex items-center gap-2 shrink-0"
                onClick={(e) => {
                  if (e.shiftKey) {
                    e.preventDefault();
                    e.stopPropagation();
                    handleOpenPublishDialog();
                  }
                }}
              >
                <svg width="24" height="24" viewBox="0 0 28 28" aria-hidden="true">
                  <path
                    d="M4 7 L14 23 L24 7 L19 7 L14 15.5 L9 7 Z"
                    fill={theme.buttonAccent}
                  />
                  <path d="M9 12 L14 20 L19 12" fill="none" stroke="#F8FAFC" strokeWidth="1.2" opacity="0.55" />
                </svg>
                <span className="text-xs font-bold tracking-wide text-[#F1F5F9] whitespace-nowrap">
                  Dompic<span style={{ color: theme.buttonAccent }}>WAVE</span>
                </span>
              </div>

              <nav className="flex items-center gap-1">
                {(['voice', 'effects', 'matrix'] as SynthTab[]).map((tab) => {
                  const active = activeTab === tab;
                  return (
                    <button
                      key={tab}
                      type="button"
                      data-tutorial={`dw-tab-${tab}`}
                      onClick={() => setActiveTab(tab)}
                      className={`px-3 py-1.5 text-xs font-bold tracking-wider uppercase rounded transition-colors whitespace-nowrap ${
                        active ? 'border-b-2 text-white' : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                      }`}
                      style={
                        active
                          ? { backgroundColor: theme.bgSurface, borderBottomColor: theme.buttonAccent }
                          : undefined
                      }
                    >
                      {tab}
                      {tab === 'matrix' && params.mods.length > 0 ? ` (${params.mods.length})` : ''}
                    </button>
                  );
                })}
              </nav>
            </div>

            {/* Center Preset Switcher + Save + Settings (Right of Save!) + Delete / Folder */}
            <div className="flex items-center gap-1.5">
              <div
                className="flex items-center gap-1 border rounded-md px-1.5 h-7 min-w-[200px] max-w-[250px]"
                style={{ backgroundColor: theme.bgPrimary, borderColor: theme.borderColor }}
              >
                <button
                  type="button"
                  onClick={() => cyclePreset(-1)}
                  className="text-[#64748B] hover:text-white p-0.5"
                  title="Previous preset"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                </button>
                <select
                  value={params.presetName}
                  onChange={(e) => {
                    const found = allPresets.find((p) => p.name === e.target.value);
                    if (found) {
                      onUpdateParams(track.id, cloneDompicWaveParams(found.params));
                    }
                  }}
                  className="flex-1 bg-transparent text-xs font-semibold text-[#F1F5F9] text-center focus:outline-none cursor-pointer"
                  aria-label="Select DompicWAVE preset"
                >
                  <optgroup label="Factory" className="bg-[#0B1220] text-[#94A3B8]">
                    {DOMPIC_WAVE_PRESETS.map((p) => (
                      <option key={p.name} value={p.name} className="bg-[#0B1220] text-[#F1F5F9]">
                        {p.name}
                      </option>
                    ))}
                  </optgroup>
                  {userPresets.length > 0 && (
                    <optgroup label="DompicStudio Saved" className="bg-[#0B1220] text-[#F87171]">
                      {userPresets.map((p) => (
                        <option key={`u_${p.name}`} value={p.name} className="bg-[#0B1220] text-[#F1F5F9]">
                          {p.name}
                        </option>
                      ))}
                    </optgroup>
                  )}
                </select>
                <button
                  type="button"
                  onClick={() => cyclePreset(1)}
                  className="text-[#64748B] hover:text-white p-0.5"
                  title="Next preset"
                >
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>

              <button
                type="button"
                onClick={handleOpenSavePreset}
                className="h-7 px-2.5 rounded text-white text-[11px] font-bold hover:brightness-110 flex items-center gap-1 transition-all"
                style={{ backgroundColor: theme.buttonAccent }}
                title="Save preset to DompicStudio > DompicWave > Presets"
              >
                <Save className="w-3 h-3" />
                <span>Save</span>
              </button>

              {isStudioOwner(authUser) && (
                <button
                  type="button"
                  onClick={handleOpenPublishDialog}
                  className="h-7 px-2.5 rounded border text-[#F1F5F9] hover:text-white text-[11px] font-bold flex items-center gap-1 transition-colors"
                  style={{ backgroundColor: theme.bgSurface, borderColor: theme.borderColor }}
                  title="Creator Studio Publish (Owner only)"
                >
                  <Globe className="w-3 h-3" style={{ color: theme.buttonAccent }} />
                  <span>Publish</span>
                </button>
              )}

              {/* Settings Button directly to the right of Publish */}
              <button
                type="button"
                onClick={() => setShowSettings(true)}
                className="h-7 w-7 rounded border text-[#CBD5E1] hover:text-white flex items-center justify-center transition-colors"
                style={{
                  backgroundColor: showSettings ? theme.buttonAccent : theme.bgSurface,
                  borderColor: theme.borderColor,
                }}
                title="Theme & Color Settings"
                aria-label="Theme & Color Settings"
              >
                <Settings className="w-3.5 h-3.5" />
              </button>

              {isCurrentUserPreset && (
                <button
                  type="button"
                  onClick={async () => {
                    await deleteUserWavePreset(params.presetName);
                    await refreshLibrary();
                  }}
                  className="h-7 w-7 rounded border text-[#94A3B8] hover:text-[#FCA5A5] flex items-center justify-center"
                  style={{ backgroundColor: theme.bgSurface, borderColor: theme.borderColor }}
                  title={`Delete saved preset "${params.presetName}"`}
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )}

              {libraryStatus?.isDesktop && (
                <button
                  type="button"
                  onClick={() => setShowFolderPrompt(true)}
                  className="h-7 w-7 rounded border text-[#94A3B8] hover:text-white flex items-center justify-center"
                  style={{ backgroundColor: theme.bgSurface, borderColor: theme.borderColor }}
                  title={
                    libraryStatus.rootPath
                      ? `DompicStudio folder: ${libraryStatus.rootPath}`
                      : 'Set up DompicStudio folder on PC'
                  }
                >
                  <FolderOpen className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {/* Right: Standalone Download & VST3 Download (Spacebar handles playback) + Master Slider + Scope + Close */}
            <div className="flex items-center gap-2 shrink-0">
              <a
                href={DOMPICWAVE_VST3_DOWNLOAD_URL}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() =>
                  setExportNotice({
                    title: 'Downloading DompicWAVE.vst3',
                    detail: 'Unzip and put DompicWAVE.vst3 in %LOCALAPPDATA%\\Programs\\Common\\VST3\\ (no admin needed) or Documents\\VST3\\. Add that parent folder in FL Studio Plugin Manager with Verify + Rescan checked.',
                  })
                }
                className="h-7 px-2.5 rounded border text-[11px] font-bold flex items-center gap-1.5 text-white transition-opacity hover:opacity-90"
                style={{
                  backgroundColor: theme.buttonAccent,
                  borderColor: theme.buttonAccent,
                }}
                title="Download DompicWAVE.vst3 for Windows (unzip into %LOCALAPPDATA%\Programs\Common\VST3\ — no admin needed)"
              >
                <Download className="w-3.5 h-3.5" />
                <span>VST3</span>
              </a>

              <button
                type="button"
                onClick={() => void runStandaloneExport()}
                className="h-7 px-2.5 rounded border text-[11px] font-bold flex items-center gap-1.5 text-[#E2E8F0] hover:text-white transition-colors"
                style={{
                  backgroundColor: theme.bgSurface,
                  borderColor: theme.borderColor,
                }}
                title="Export Standalone DompicWAVE & .dompicwave patch into DompicStudio > DompicWave > Standalone (Press Spacebar to Play/Stop DAW)"
              >
                <Download className="w-3.5 h-3.5" style={{ color: theme.buttonAccent }} />
                <span>Patch</span>
              </button>

              <div className="flex items-center gap-2 text-[10px] font-semibold text-[#94A3B8]">
                <span>OUT</span>
                <ModSlider
                  orientation="horizontal"
                  label="MASTER OUT"
                  value={params.masterGain}
                  min={0.05}
                  max={1}
                  defaultValue={0.78}
                  modScale={0.75}
                  accentColor={theme.buttonAccent}
                  className="w-20 h-3 rounded-full"
                  formatValue={(v) => `${Math.round(v * 100)}%`}
                  onChange={(masterGain) => commit((cur) => ({ ...cur, masterGain }))}
                  modTargetId="master.gain"
                  activeMods={params.mods}
                  draggingModSource={draggingModSource}
                  onDropModSource={handleDropModSource}
                  onRemoveMod={handleRemoveMod}
                />
              </div>

              <button
                type="button"
                onClick={cycleScopeMode}
                className="relative group rounded border overflow-hidden cursor-pointer focus:outline-none hover:brightness-110 transition-all"
                style={{ borderColor: theme.borderColor, backgroundColor: theme.bgDeep }}
                title={`Click to switch visualizer (Current: ${
                  scopeMode === 'wave'
                    ? 'Oscilloscope'
                    : scopeMode === 'meter'
                    ? 'Volume Meter'
                    : 'Spectrum'
                })`}
                aria-label="Toggle visualizer mode"
              >
                <canvas
                  ref={scopeCanvasRef}
                  width={148}
                  height={28}
                  className="block"
                />
                <span className="pointer-events-none absolute top-0.5 left-1 text-[7.5px] font-bold uppercase tracking-wider px-1 rounded bg-black/60 text-[#CBD5E1] opacity-0 group-hover:opacity-100 transition-opacity">
                  {scopeMode === 'wave' ? 'WAVE' : scopeMode === 'meter' ? 'METER' : 'SPEC'}
                </span>
              </button>

              <button
                type="button"
                onClick={onClose}
                className="w-7 h-7 rounded border text-[#94A3B8] hover:text-white flex items-center justify-center transition-colors"
                style={{ backgroundColor: theme.bgSurface, borderColor: theme.borderColor }}
                title="Close DompicWAVE (Esc)"
                aria-label="Close DompicWAVE"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </header>

          {/* Save Preset Inline Bar */}
          {showSavePreset && (
            <form
              onSubmit={handleConfirmSavePreset}
              className="px-4 py-2 border-b flex items-center justify-between gap-3 shrink-0"
              style={{ backgroundColor: theme.bgSurface, borderColor: theme.borderColor }}
            >
              <div className="flex items-center gap-2 text-xs text-[#CBD5E1]">
                <Save className="w-3.5 h-3.5" style={{ color: theme.buttonAccent }} />
                <span>Save preset to</span>
                <span className="font-mono text-[11px] text-[#94A3B8]">
                  {libraryStatus?.presetsDir || 'DompicStudio > DompicWave > Presets'}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  autoFocus
                  value={savePresetDraft}
                  onChange={(e) => setSavePresetDraft(e.target.value)}
                  placeholder="Preset name..."
                  className="h-7 w-52 border rounded px-2 text-xs text-white focus:outline-none"
                  style={{ backgroundColor: theme.bgDeep, borderColor: theme.borderColor }}
                />
                <button
                  type="submit"
                  className="h-7 px-3 rounded text-white text-xs font-bold hover:brightness-110"
                  style={{ backgroundColor: theme.buttonAccent }}
                >
                  Save Preset
                </button>
                <button
                  type="button"
                  onClick={() => setShowSavePreset(false)}
                  className="h-7 px-2.5 rounded border text-xs text-[#94A3B8] hover:text-white"
                  style={{ backgroundColor: theme.bgDeep, borderColor: theme.borderColor }}
                >
                  Cancel
                </button>
              </div>
            </form>
          )}

          {/* Export Confirmation Inline Banner */}
          {exportNotice && (
            <div
              className="px-4 py-2 border-b flex items-center justify-between gap-3 shrink-0 text-xs"
              style={{
                backgroundColor: exportNotice.isError ? '#2A181B' : theme.bgSurface,
                borderColor: exportNotice.isError ? '#EF4444' : theme.buttonAccent,
              }}
            >
              <div className="flex items-center gap-2 min-w-0">
                <Download
                  className="w-3.5 h-3.5 shrink-0"
                  style={{ color: exportNotice.isError ? '#FCA5A5' : theme.buttonAccent }}
                />
                <span className="font-bold text-white shrink-0">{exportNotice.title}:</span>
                <span className="text-[#CBD5E1] truncate font-mono text-[11px]">
                  {exportNotice.detail}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setExportNotice(null)}
                className="text-[#94A3B8] hover:text-white p-0.5 shrink-0"
                aria-label="Dismiss notice"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* Main Workspace Body */}
          <div className="flex-1 min-h-0 flex overflow-hidden">
            {/* Far-Left Macros & Output Meter Column */}
            <aside
              className="w-[92px] shrink-0 border-r p-1.5 flex flex-col justify-between gap-1.5"
              style={{ backgroundColor: theme.bgDeep, borderColor: theme.borderColor }}
            >
              <div className="flex-1 min-h-0 overflow-y-auto daw-scroll flex flex-col gap-1.5 pr-0.5">
                {params.macros.map((macro, idx) => (
                  <div
                    key={macro.id}
                    draggable
                    onDragStart={(e) => {
                      e.dataTransfer.setData('text/dompic-mod', macro.id);
                      setDraggingModSource(macro.id);
                    }}
                    onDragEnd={() => setDraggingModSource(null)}
                    className="rounded border px-1 py-1.5 flex flex-col items-center gap-1 relative group shrink-0"
                    style={{ backgroundColor: theme.bgSurface, borderColor: theme.borderColor }}
                    title="Turn knob or drag Macro handle onto any target knob"
                  >
                    {idx >= 4 && (
                      <button
                        type="button"
                        onClick={() => removeMacro(idx)}
                        className="opacity-0 group-hover:opacity-100 absolute top-0.5 left-0.5 text-[#64748B] hover:text-[#FCA5A5] p-0.5"
                        title={`Remove ${macro.name}`}
                      >
                        <X className="w-2.5 h-2.5" />
                      </button>
                    )}
                    <GripVertical className="w-3 h-3 text-[#64748B] group-hover:text-white absolute top-1 right-1 cursor-grab" />
                    <RotaryKnob
                      label=""
                      value={macro.value}
                      min={0}
                      max={1}
                      defaultValue={0}
                      size={36}
                      accentColor={theme.buttonAccent}
                      formatValue={(v) => `${Math.round(v * 100)}%`}
                      onChange={(val) =>
                        commit((cur) => {
                          const nextMacros = [...cur.macros];
                          nextMacros[idx] = { ...nextMacros[idx], value: val };
                          return { ...cur, macros: nextMacros };
                        })
                      }
                    />
                    {editingMacroIdx === idx ? (
                      <input
                        type="text"
                        value={macroDraft}
                        autoFocus
                        onChange={(e) => setMacroDraft(e.target.value)}
                        onBlur={() => {
                          const clean = macroDraft.trim().slice(0, 10).toUpperCase();
                          if (clean) {
                            commit((cur) => {
                              const nextMacros = [...cur.macros];
                              nextMacros[idx] = { ...nextMacros[idx], name: clean };
                              return { ...cur, macros: nextMacros };
                            });
                          }
                          setEditingMacroIdx(null);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                          if (e.key === 'Escape') setEditingMacroIdx(null);
                        }}
                        className="w-full border rounded px-1 text-[9px] text-center text-white focus:outline-none"
                        style={{ backgroundColor: theme.bgDeep, borderColor: theme.buttonAccent }}
                      />
                    ) : (
                      <button
                        type="button"
                        onDoubleClick={() => {
                          setEditingMacroIdx(idx);
                          setMacroDraft(macro.name);
                        }}
                        className="text-[9px] font-bold tracking-wider text-[#CBD5E1] hover:text-white truncate max-w-full"
                        title="Double-click to rename macro"
                      >
                        {macro.name}
                      </button>
                    )}
                  </div>
                ))}

                <button
                  type="button"
                  onClick={addMacro}
                  className="h-7 shrink-0 rounded border border-dashed text-[9px] font-bold tracking-wider text-[#94A3B8] hover:text-white flex items-center justify-center gap-1 transition-colors"
                  style={{ borderColor: theme.borderColor, backgroundColor: theme.bgSurface }}
                  title="Add another Macro knob"
                >
                  <Plus className="w-3 h-3" />
                  <span>MACRO</span>
                </button>
              </div>

              {/* Bend Range & Stereo Output Level Meter */}
              <div className="flex flex-col gap-1.5 shrink-0">
                <div
                  className="rounded border px-1.5 py-1 text-center"
                  style={{ backgroundColor: theme.bgSurface, borderColor: theme.borderColor }}
                >
                  <div className="text-[8px] font-bold text-[#94A3B8] tracking-wider">BEND RANGE</div>
                  <div className="text-[10px] font-mono text-[#F1F5F9] tabular-nums">
                    ±{params.bendRange} st
                  </div>
                </div>

                <div
                  className="h-14 rounded border p-1.5 flex items-end justify-center gap-1.5"
                  style={{ backgroundColor: theme.bgPrimary, borderColor: theme.borderColor }}
                >
                  <div
                    className="w-3 h-full rounded-sm overflow-hidden flex flex-col justify-end"
                    style={{ backgroundColor: theme.bgSurface }}
                  >
                    <div
                      ref={meterLRef}
                      className="w-full"
                      style={{
                        height: '0%',
                        background: `linear-gradient(to top, ${theme.buttonAccent}, ${theme.filterColor})`,
                      }}
                    />
                  </div>
                  <div
                    className="w-3 h-full rounded-sm overflow-hidden flex flex-col justify-end"
                    style={{ backgroundColor: theme.bgSurface }}
                  >
                    <div
                      ref={meterRRef}
                      className="w-full"
                      style={{
                        height: '0%',
                        background: `linear-gradient(to top, ${theme.buttonAccent}, ${theme.filterColor})`,
                      }}
                    />
                  </div>
                </div>
              </div>
            </aside>

            {/* Main Tab Content */}
          {activeTab === 'voice' ? (
            <div className="flex-1 min-w-0 p-2 grid grid-cols-[1.35fr_1fr] gap-2 overflow-hidden">
              {/* Center-Left: + Oscillator Button + Scrollable OSC Stack + Sub Osc / Serial Bar + FILTER 1, 2 */}
              <div className="flex flex-col gap-1.5 min-h-0">
                <div className="flex items-center justify-between gap-2 shrink-0 px-0.5">
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={addOsc}
                      className="h-6 px-2.5 rounded border text-[10px] font-bold tracking-wider text-[#F1F5F9] hover:text-white flex items-center gap-1 transition-colors"
                      style={{
                        backgroundColor: `${theme.buttonAccent}26`,
                        borderColor: theme.buttonAccent,
                      }}
                      title="Add a new Oscillator (scroll below to view all)"
                    >
                      <Plus className="w-3 h-3" />
                      <span>ADD OSCILLATOR</span>
                    </button>

                    <input
                      ref={audioSampleInputRef}
                      type="file"
                      accept="audio/*,.wav,.mp3,.ogg,.flac,.m4a"
                      className="hidden"
                      onChange={(e) => void handleLoadAudioSampleFile(e)}
                    />
                    <button
                      type="button"
                      onClick={() => audioSampleInputRef.current?.click()}
                      className="h-6 px-2 rounded border text-[10px] font-bold tracking-wider text-[#E2E8F0] hover:text-white flex items-center gap-1 transition-colors"
                      style={{
                        backgroundColor: theme.bgDeep,
                        borderColor: theme.borderColor,
                      }}
                      title="Load an audio file from PC — auto-detects its note & plays in-tune on 1 oscillator"
                      aria-label="Load audio sample oscillator"
                    >
                      <FolderOpen className="w-3.5 h-3.5" style={{ color: theme.buttonAccent }} />
                      <span>SAMPLE</span>
                    </button>
                  </div>

                  {/* Direct Sub Oscillator & Serial Filter Routing compact strip */}
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        commit((cur) => ({
                          ...cur,
                          subOsc: {
                            enabled: !cur.subOsc?.enabled,
                            octave: cur.subOsc?.octave ?? -1,
                            shape: cur.subOsc?.shape ?? 'sine',
                            level: cur.subOsc?.level ?? 0.55,
                            directOut: cur.subOsc?.directOut ?? true,
                          },
                        }))
                      }
                      className="h-6 px-2 rounded border text-[9px] font-bold tracking-wider transition-colors"
                      style={{
                        backgroundColor: params.subOsc?.enabled ? `${theme.buttonAccent}26` : theme.bgDeep,
                        borderColor: params.subOsc?.enabled ? theme.buttonAccent : theme.borderColor,
                        color: params.subOsc?.enabled ? '#FFFFFF' : '#94A3B8',
                      }}
                      title="Toggle clean mono Direct Sub Oscillator"
                    >
                      SUB {params.subOsc?.enabled ? 'ON' : 'OFF'}
                    </button>
                    {params.subOsc?.enabled && (
                      <>
                        <button
                          type="button"
                          onClick={() =>
                            commit((cur) => ({
                              ...cur,
                              subOsc: {
                                ...cur.subOsc!,
                                octave: cur.subOsc?.octave === -2 ? -1 : -2,
                              },
                            }))
                          }
                          className="h-6 px-1.5 rounded border text-[9px] font-mono text-[#E2E8F0]"
                          style={{ backgroundColor: theme.bgDeep, borderColor: theme.borderColor }}
                          title="Sub octave (-1 or -2)"
                        >
                          {params.subOsc.octave} oct
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            commit((cur) => ({
                              ...cur,
                              subOsc: {
                                ...cur.subOsc!,
                                shape: cur.subOsc?.shape === 'triangle' ? 'sine' : 'triangle',
                              },
                            }))
                          }
                          className="h-6 px-1.5 rounded border text-[9px] font-mono text-[#E2E8F0]"
                          style={{ backgroundColor: theme.bgDeep, borderColor: theme.borderColor }}
                          title="Sub waveform (Sine / Triangle)"
                        >
                          {params.subOsc.shape === 'triangle' ? 'Tri' : 'Sin'}
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            commit((cur) => ({
                              ...cur,
                              subOsc: {
                                ...cur.subOsc!,
                                directOut: !cur.subOsc?.directOut,
                              },
                            }))
                          }
                          className="h-6 px-1.5 rounded border text-[9px] font-semibold"
                          style={{
                            backgroundColor: params.subOsc.directOut ? `${theme.modColor}22` : theme.bgDeep,
                            borderColor: params.subOsc.directOut ? theme.modColor : theme.borderColor,
                            color: params.subOsc.directOut ? '#E0F2FE' : '#94A3B8',
                          }}
                          title="Bypass filters for a locked clean mono sub"
                        >
                          {params.subOsc.directOut ? 'Direct' : 'Filtered'}
                        </button>
                        <input
                          type="range"
                          min={0}
                          max={1}
                          step={0.01}
                          value={params.subOsc.level}
                          onChange={(e) =>
                            commit((cur) => ({
                              ...cur,
                              subOsc: { ...cur.subOsc!, level: Number(e.target.value) },
                            }))
                          }
                          onDoubleClick={(e) => {
                            e.stopPropagation();
                            commit((cur) => ({
                              ...cur,
                              subOsc: { ...cur.subOsc!, level: 0.5 },
                            }));
                          }}
                          className="studio-slider w-12"
                          style={{ accentColor: theme.buttonAccent }}
                          title={`Sub level: ${Math.round(params.subOsc.level * 100)}% (Double-click to reset)`}
                        />
                      </>
                    )}
                    <button
                      type="button"
                      onClick={() =>
                        commit((cur) => ({ ...cur, serialFilterRouting: !cur.serialFilterRouting }))
                      }
                      className="h-6 px-2 rounded border text-[9px] font-bold tracking-wider transition-colors"
                      style={{
                        backgroundColor: params.serialFilterRouting ? `${theme.filterColor}24` : theme.bgDeep,
                        borderColor: params.serialFilterRouting ? theme.filterColor : theme.borderColor,
                        color: params.serialFilterRouting ? theme.filterColor : '#94A3B8',
                      }}
                      title="Serial Filter Routing: feed Filter 1 output directly into Filter 2"
                    >
                      {params.serialFilterRouting ? 'F1→F2' : 'F1∥F2'}
                    </button>
                  </div>
                </div>

                <div
                  data-tutorial="dw-oscillators"
                  className="flex flex-col gap-1.5 flex-1 min-h-0 overflow-y-auto daw-scroll pr-0.5"
                >
                  {params.oscillators.map((osc, idx) => (
                    <OscillatorCard
                      key={`osc_${idx}`}
                      index={idx}
                      osc={osc}
                      mods={params.mods}
                      userWavetables={userWavetables}
                      draggingModSource={draggingModSource}
                      onChange={(p) => updateOsc(idx, p)}
                      onRemove={idx >= 3 || params.oscillators.length > 3 ? () => removeOsc(idx) : undefined}
                      onOpenWaveEditor={setEditingWaveOscIdx}
                      onDropModSource={handleDropModSource}
                      onRemoveMod={handleRemoveMod}
                    />
                  ))}
                </div>

                {/* Bottom Filters 1 & 2 (Yellow) */}
                <div className="grid grid-cols-2 gap-1.5 shrink-0">
                  <FilterCard
                    index={0}
                    filter={params.filters[0]}
                    mods={params.mods}
                    draggingModSource={draggingModSource}
                    onChange={(p) => updateFilter(0, p)}
                    onDropModSource={handleDropModSource}
                    onRemoveMod={handleRemoveMod}
                  />
                  <FilterCard
                    index={1}
                    filter={params.filters[1]}
                    mods={params.mods}
                    draggingModSource={draggingModSource}
                    onChange={(p) => updateFilter(1, p)}
                    onDropModSource={handleDropModSource}
                    onRemoveMod={handleRemoveMod}
                  />
                </div>
              </div>

              {/* Right: ENV 1..N + LFO 1..N + RAND 1-2 + Velocity + Voice Globals */}
              <div className="flex flex-col gap-1.5 min-h-0">
                <div data-tutorial="dw-envelopes" className="shrink-0 flex flex-col">
                  <EnvelopePanel
                    envelopes={params.envelopes}
                    onChangeEnvelope={updateEnvelope}
                    onAddEnvelope={addEnvelope}
                    onRemoveEnvelope={removeEnvelope}
                    onStartModDrag={setDraggingModSource}
                    onEndModDrag={() => setDraggingModSource(null)}
                  />
                </div>

                <div data-tutorial="dw-lfos" className="flex-1 min-h-0 flex flex-col">
                  <LfoPanel
                    lfos={params.lfos}
                    rands={params.rands}
                    onChangeLfo={updateLfo}
                    onAddLfo={addLfo}
                    onRemoveLfo={removeLfo}
                    onChangeRand={updateRand}
                    onStartModDrag={setDraggingModSource}
                    onEndModDrag={() => setDraggingModSource(null)}
                  />
                </div>

                <div
                  className="rounded-md border px-2.5 py-1.5 flex items-center justify-between gap-2 shrink-0"
                  style={{ backgroundColor: theme.bgSurface, borderColor: theme.borderColor }}
                >
                  <div className="flex items-center gap-1.5">
                    <div
                      className="border rounded px-2 py-1 text-center"
                      style={{ backgroundColor: theme.bgDeep, borderColor: theme.borderColor }}
                    >
                      <select
                        value={params.voices}
                        onChange={(e) =>
                          commit((cur) => ({ ...cur, voices: Number(e.target.value) }))
                        }
                        className="bg-transparent text-xs font-mono font-bold text-[#F1F5F9] focus:outline-none cursor-pointer"
                      >
                        {[1, 2, 4, 6, 8, 12, 16, 24, 32].map((v) => (
                          <option key={v} value={v} className="bg-[#0B1220]">
                            {v}
                          </option>
                        ))}
                      </select>
                      <div className="text-[8px] font-bold text-[#64748B] tracking-wider">VOICES</div>
                    </div>

                    <div
                      className="border rounded px-2 py-1 text-center"
                      style={{ backgroundColor: theme.bgDeep, borderColor: theme.borderColor }}
                    >
                      <select
                        value={params.bendRange}
                        onChange={(e) =>
                          commit((cur) => ({ ...cur, bendRange: Number(e.target.value) }))
                        }
                        className="bg-transparent text-xs font-mono font-bold text-[#F1F5F9] focus:outline-none cursor-pointer"
                      >
                        {[2, 5, 7, 12, 24, 36, 48].map((b) => (
                          <option key={b} value={b} className="bg-[#0B1220]">
                            {b}
                          </option>
                        ))}
                      </select>
                      <div className="text-[8px] font-bold text-[#64748B] tracking-wider">BEND</div>
                    </div>
                  </div>

                  <RotaryKnob
                    label="VEL TRK"
                    value={params.velTrack}
                    min={0}
                    max={1}
                    defaultValue={0.45}
                    size={30}
                    accentColor={theme.buttonAccent}
                    formatValue={(v) => `${Math.round(v * 100)}%`}
                    onChange={(v) => commit((cur) => ({ ...cur, velTrack: v }))}
                  />
                  <RotaryKnob
                    label="SPREAD"
                    value={params.spread}
                    min={0}
                    max={1}
                    defaultValue={0.65}
                    size={30}
                    accentColor={theme.buttonAccent}
                    formatValue={(v) => `${Math.round(v * 100)}%`}
                    onChange={(v) => commit((cur) => ({ ...cur, spread: v }))}
                  />
                  <RotaryKnob
                    label="GLIDE"
                    value={params.glide}
                    min={0}
                    max={1}
                    defaultValue={0}
                    size={30}
                    accentColor={theme.buttonAccent}
                    formatValue={(v) => `${Math.round(v * 100)}%`}
                    onChange={(v) => commit((cur) => ({ ...cur, glide: v }))}
                  />

                  <button
                    type="button"
                    onClick={() => commit((cur) => ({ ...cur, legato: !cur.legato }))}
                    className="h-7 px-2 rounded border text-[9px] font-bold tracking-wider transition-colors"
                    style={{
                      backgroundColor: params.legato ? `${theme.buttonAccent}26` : theme.bgDeep,
                      borderColor: params.legato ? theme.buttonAccent : theme.borderColor,
                      color: params.legato ? '#FFFFFF' : '#94A3B8',
                    }}
                  >
                    LEGATO
                  </button>
                </div>
              </div>
            </div>
          ) : activeTab === 'effects' ? (
            <div data-tutorial="dw-effects-rack" className="flex-1 min-h-0 flex flex-col overflow-hidden">
              <EffectsRack
                trackId={track.id}
                fx={params.fx}
                mods={params.mods}
                draggingModSource={draggingModSource}
                onChangeFx={updateFx}
                onDropModSource={handleDropModSource}
                onRemoveMod={handleRemoveMod}
              />
            </div>
          ) : (
            /* MATRIX Tab */
            <div className="flex-1 min-h-0 p-4 flex flex-col gap-3 overflow-y-auto daw-scroll">
              <div
                className="flex items-center justify-between gap-4 border-b pb-3"
                style={{ borderColor: theme.borderColor }}
              >
                <div>
                  <h3 className="text-sm font-semibold text-[#F1F5F9]">Modulation Matrix</h3>
                  <p className="text-xs text-[#94A3B8]">
                    Drag any Macro, ENV 1–3, LFO 1–4, RAND 1–2, or VELOCITY onto any knob or slider in Voice/Effects, or add routes below.
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  <select
                    value={newModSource}
                    onChange={(e) => setNewModSource(e.target.value as DompicModSourceId)}
                    className="h-8 border rounded px-2 text-xs text-[#F1F5F9]"
                    style={{ backgroundColor: theme.bgDeep, borderColor: theme.borderColor }}
                  >
                    {[
                      ...params.macros.map((m) => m.id),
                      ...params.envelopes.map((_, i) => `env${i + 1}`),
                      ...params.lfos.map((_, i) => `lfo${i + 1}`),
                      'rand1',
                      'rand2',
                      'velocity',
                    ].map((src) => (
                      <option key={src} value={src} className="bg-[#0B1220]">
                        {getModSourceMeta(src).label}
                      </option>
                    ))}
                  </select>
                  <span className="text-xs text-[#64748B]">→</span>
                  <select
                    value={newModTarget}
                    onChange={(e) => setNewModTarget(e.target.value as DompicModTargetId)}
                    className="h-8 border rounded px-2 text-xs text-[#F1F5F9]"
                    style={{ backgroundColor: theme.bgDeep, borderColor: theme.borderColor }}
                  >
                    {[
                      ...params.oscillators.flatMap((_, i) => [
                        `osc${i + 1}.wtPos`,
                        `osc${i + 1}.level`,
                        `osc${i + 1}.pan`,
                        `osc${i + 1}.unisonDetune`,
                        `osc${i + 1}.unisonBlend`,
                        `osc${i + 1}.warpAmount`,
                        `osc${i + 1}.pitchSemis`,
                      ]),
                      'filter1.cutoff',
                      'filter1.resonance',
                      'filter1.blend',
                      'filter1.drive',
                      'filter1.mix',
                      'filter2.cutoff',
                      'filter2.resonance',
                      'filter2.blend',
                      'filter2.drive',
                      'filter2.mix',
                      'fx.distortionDrive',
                      'fx.distortionMix',
                      'fx.chorusMix',
                      'fx.phaserRate',
                      'fx.phaserMix',
                      'fx.hyperMix',
                      'fx.delayMix',
                      'fx.reverbMix',
                      'master.gain',
                    ].map((tgt) => (
                      <option key={tgt} value={tgt} className="bg-[#0B1220]">
                        {getModTargetLabel(tgt)}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => handleDropModSource(newModSource, newModTarget)}
                    className="h-8 px-3 rounded text-white text-xs font-bold hover:brightness-110 flex items-center gap-1"
                    style={{ backgroundColor: theme.buttonAccent }}
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add Link</span>
                  </button>
                </div>
              </div>

              {params.mods.length === 0 ? (
                <div className="flex-1 flex items-center justify-center text-xs text-[#94A3B8]">
                  No active modulations yet. Drag LFO 1, ENV 1–3, RAND, or VEL onto any knob or add a link above.
                </div>
              ) : (
                <div
                  className="divide-y border rounded-md"
                  style={{
                    backgroundColor: theme.bgSurface,
                    borderColor: theme.borderColor,
                  }}
                >
                  {params.mods.map((mod) => {
                    const srcMeta = getModSourceMeta(mod.source);
                    return (
                    <div
                      key={mod.id}
                      className="px-3 py-2 flex items-center justify-between gap-4 text-xs"
                      style={{ borderColor: theme.borderColor }}
                    >
                      <div className="flex items-center gap-3 min-w-[240px]">
                        <span
                          className="px-2 py-0.5 rounded text-[10px] font-bold text-white"
                          style={{ backgroundColor: srcMeta.color }}
                        >
                          {srcMeta.label}
                        </span>
                        <span className="text-[#64748B]">→</span>
                        <span className="text-[#F1F5F9] font-medium">
                          {getModTargetLabel(mod.target)}
                        </span>
                      </div>

                      <div className="flex items-center gap-3 flex-1 max-w-sm">
                        <input
                          type="range"
                          min={-1}
                          max={1}
                          step={0.01}
                          value={mod.amount}
                          onChange={(e) => {
                            const amt = Number(e.target.value);
                            commit((cur) => ({
                              ...cur,
                              mods: cur.mods.map((m) =>
                                m.id === mod.id ? { ...m, amount: amt } : m
                              ),
                            }));
                          }}
                          onDoubleClick={(e) => {
                            e.stopPropagation();
                            commit((cur) => ({
                              ...cur,
                              mods: cur.mods.map((m) =>
                                m.id === mod.id ? { ...m, amount: 0 } : m
                              ),
                            }));
                          }}
                          title="Modulation Amount (Double-click to reset to 0%)"
                          className="studio-slider flex-1"
                          style={{ accentColor: theme.modColor }}
                        />
                        <span className="w-12 text-right font-mono tabular-nums text-[#CBD5E1]">
                          {mod.amount >= 0 ? '+' : ''}
                          {Math.round(mod.amount * 100)}%
                        </span>
                        <button
                          type="button"
                          onClick={() => handleUpdateModAmount(mod.id, -mod.amount)}
                          className="h-5 px-1.5 rounded border text-[9.5px] font-bold text-[#94A3B8] hover:text-white transition-colors"
                          style={{ borderColor: theme.borderColor, backgroundColor: theme.bgDeep }}
                          title="Invert modulation polarity (±)"
                        >
                          ±
                        </button>
                      </div>

                      <button
                        type="button"
                        onClick={() => handleRemoveMod(mod.id)}
                        className="p-1.5 rounded text-[#94A3B8] hover:text-[#FCA5A5]"
                        aria-label="Remove modulation route"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  );})}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Bottom Playable Mini Keyboard Bar (Spacebar plays DAW song) */}
        <footer
          className="shrink-0 border-t px-2 py-1"
          style={{ backgroundColor: theme.bgDeep, borderColor: theme.borderColor }}
        >
          <PlayablePiano
            baseOctave={keyboardOctave}
            octaveCount={4}
            size="mini"
            accent="red"
            onChangeOctave={setKeyboardOctave}
            onNoteOn={(pitch, vel) => onNoteOn(track, pitch, vel)}
            onNoteOff={(pitch) => onNoteOff(track, pitch)}
          />
        </footer>

        {/* Theme Customization Settings Modal */}
        {showSettings && (
          <div className="absolute inset-0 z-40 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
            <div
              className="w-full max-w-xl rounded-xl border shadow-2xl p-5 flex flex-col gap-4"
              style={{ backgroundColor: theme.bgPrimary, borderColor: theme.borderColor }}
            >
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2.5">
                  <div
                    className="w-8 h-8 rounded-lg border flex items-center justify-center"
                    style={{ backgroundColor: theme.bgSurface, borderColor: theme.buttonAccent }}
                  >
                    <Settings className="w-4 h-4" style={{ color: theme.buttonAccent }} />
                  </div>
                  <div>
                    <h3 className="text-sm font-bold text-[#F1F5F9]">DompicWAVE Theme &amp; Colors</h3>
                    <p className="text-[11px] text-[#94A3B8]">
                      Customize envelopes, filters, buttons, backgrounds, and modulation indicator colors.
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setShowSettings(false)}
                  className="p-1.5 rounded text-[#94A3B8] hover:text-white"
                  aria-label="Close theme settings"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Theme Presets */}
              <div className="flex flex-col gap-1.5">
                <div className="text-[10px] font-bold tracking-wider uppercase text-[#94A3B8]">
                  Quick Themes
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {DOMPIC_THEME_PRESETS.map((preset) => (
                    <button
                      key={preset.name}
                      type="button"
                      onClick={() => applyThemeUpdate({ ...preset.theme })}
                      className="px-2.5 py-1.5 rounded border text-[11px] font-semibold text-[#E2E8F0] hover:text-white flex items-center gap-2 transition-colors"
                      style={{ backgroundColor: theme.bgSurface, borderColor: theme.borderColor }}
                    >
                      <span className="flex items-center gap-0.5">
                        <span
                          className="w-2.5 h-2.5 rounded-sm"
                          style={{ backgroundColor: preset.theme.bgPrimary }}
                        />
                        <span
                          className="w-2.5 h-2.5 rounded-sm"
                          style={{ backgroundColor: preset.theme.buttonAccent }}
                        />
                        <span
                          className="w-2.5 h-2.5 rounded-sm"
                          style={{ backgroundColor: preset.theme.filterColor }}
                        />
                      </span>
                      <span>{preset.name}</span>
                    </button>
                  ))}
                </div>
              </div>

              {/* Custom Color Pickers */}
              <div className="grid grid-cols-2 gap-2.5">
                {THEME_COLOR_FIELDS.map((field) => (
                  <label
                    key={field.key}
                    className="rounded-lg border px-3 py-2 flex items-center justify-between gap-3 cursor-pointer"
                    style={{ backgroundColor: theme.bgSurface, borderColor: theme.borderColor }}
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-[#F1F5F9]">{field.label}</div>
                      <div className="text-[10px] text-[#94A3B8] truncate">{field.hint}</div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="text-[10px] font-mono text-[#CBD5E1] uppercase">
                        {theme[field.key]}
                      </span>
                      <input
                        type="color"
                        value={theme[field.key]}
                        onChange={(e) =>
                          applyThemeUpdate({ ...theme, [field.key]: e.target.value })
                        }
                        className="w-7 h-7 rounded cursor-pointer bg-transparent border-0 p-0"
                      />
                    </div>
                  </label>
                ))}
              </div>

              <div className="flex items-center justify-between pt-1">
                <button
                  type="button"
                  onClick={() => applyThemeUpdate({ ...DEFAULT_DOMPIC_THEME })}
                  className="h-8 px-3 rounded border text-xs font-semibold text-[#CBD5E1] hover:text-white flex items-center gap-1.5"
                  style={{ backgroundColor: theme.bgSurface, borderColor: theme.borderColor }}
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Reset to Default</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowSettings(false)}
                  className="h-8 px-4 rounded text-white text-xs font-bold hover:brightness-110"
                  style={{ backgroundColor: theme.buttonAccent }}
                >
                  Done
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Desktop DompicStudio Folder Setup Prompt Overlay */}
        {showFolderPrompt && (
          <div className="absolute inset-0 z-40 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
            <div
              className="w-full max-w-md rounded-xl border shadow-2xl p-5 flex flex-col gap-3"
              style={{ backgroundColor: theme.bgPrimary, borderColor: theme.borderColor }}
            >
              <div className="flex items-center gap-2.5">
                <div
                  className="w-9 h-9 rounded-lg border flex items-center justify-center"
                  style={{ backgroundColor: theme.bgSurface, borderColor: theme.buttonAccent }}
                >
                  <FolderOpen className="w-5 h-5" style={{ color: theme.buttonAccent }} />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-[#F1F5F9]">
                    Set Up Your DompicStudio Folder
                  </h3>
                  <p className="text-[11px] text-[#94A3B8]">
                    {libraryStatus?.configured
                      ? `Current folder: ${libraryStatus.rootPath}`
                      : 'No DompicStudio folder was found on your PC yet.'}
                  </p>
                </div>
              </div>

              <p className="text-xs text-[#CBD5E1] leading-relaxed">
                Choose where to create (or select) your <span className="font-semibold text-white">DompicStudio</span> folder so your presets, wavetables, theme, and standalone exports save locally:
              </p>

              <div
                className="rounded border p-2.5 text-[11px] font-mono text-[#94A3B8] space-y-1"
                style={{ backgroundColor: theme.bgDeep, borderColor: theme.borderColor }}
              >
                <div>DompicStudio &gt; DompicWave &gt; Presets</div>
                <div>DompicStudio &gt; DompicWave &gt; Wavetables</div>
                <div>DompicStudio &gt; DompicWave &gt; Standalone</div>
              </div>

              <div className="flex flex-col gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => void handleChoosePcFolder()}
                  className="h-9 px-4 rounded-md text-white text-xs font-bold hover:brightness-110 flex items-center justify-center gap-2"
                  style={{ backgroundColor: theme.buttonAccent }}
                >
                  <FolderOpen className="w-4 h-4" />
                  <span>Choose Location on PC...</span>
                </button>

                {libraryStatus?.suggestedParentDir && (
                  <button
                    type="button"
                    onClick={() => void handleCreateInSuggestedFolder()}
                    className="h-8 px-3 rounded-md border text-xs font-semibold text-[#E2E8F0] hover:text-white"
                    style={{ backgroundColor: theme.bgSurface, borderColor: theme.borderColor }}
                  >
                    Create in {libraryStatus.suggestedParentDir}\DompicStudio
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => {
                    setPendingActionAfterFolder(null);
                    setShowFolderPrompt(false);
                  }}
                  className="h-7 text-[11px] text-[#64748B] hover:text-[#CBD5E1]"
                >
                  Not now
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Custom Wavetable Pen Editor Modal */}
        {editingWaveOscIdx !== null && (
          <WavetableEditorModal
            isOpen
            oscIndex={editingWaveOscIdx}
            osc={params.oscillators[editingWaveOscIdx]}
            userWavetables={userWavetables}
            onClose={() => setEditingWaveOscIdx(null)}
            onApplySamples={(samples, wtName) => {
              updateOsc(editingWaveOscIdx, {
                enabled: true,
                wavetableId: `wt_${wtName.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`,
                wavetableName: wtName,
                customWave: samples,
              });
            }}
            onSaveWavetable={async (name, samples) => {
              if (libraryStatus?.isDesktop && !libraryStatus.configured) {
                setShowFolderPrompt(true);
              }
              await saveUserWavetable({
                id: `wt_${name.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`,
                name,
                samples,
              });
              await refreshLibrary();
            }}
            onDeleteWavetable={async (name) => {
              await deleteUserWavetable(name);
              await refreshLibrary();
            }}
          />
        )}

        {/* Hidden Creator-Only Publish Overlay */}
        {showPublishDialog && (
          <div
            className="absolute inset-0 z-40 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
            onMouseDown={(e) => {
              if (e.target === e.currentTarget) setShowPublishDialog(false);
            }}
          >
            <form
              onSubmit={(e) => void handleConfirmPublish(e)}
              className="w-full max-w-md rounded-xl border shadow-2xl p-5 flex flex-col gap-3.5"
              style={{ backgroundColor: theme.bgPrimary, borderColor: theme.borderColor }}
            >
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2.5">
                  <div
                    className="w-8 h-8 rounded-lg border flex items-center justify-center"
                    style={{ backgroundColor: theme.bgSurface, borderColor: theme.buttonAccent }}
                  >
                    <Globe className="w-4 h-4" style={{ color: theme.buttonAccent }} />
                  </div>
                  <div>
                    <h3 className="text-sm font-bold text-[#F1F5F9]">Creator Studio Publish</h3>
                    <p className="text-[11px] text-[#94A3B8]">
                      Owner-only release to the Normal Instrument library.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowPublishDialog(false)}
                  className="p-1.5 rounded text-[#94A3B8] hover:text-white"
                  aria-label="Close publish dialog"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {!authUser ? (
                <div
                  className="rounded-lg border p-3.5 flex flex-col gap-2.5 text-center"
                  style={{ backgroundColor: theme.bgSurface, borderColor: theme.borderColor }}
                >
                  {CLOUD_LIBRARY_ENABLED ? (
                    <>
                      <p className="text-xs text-[#CBD5E1]">
                        Sign in with the studio owner Google account to publish instruments to the Normal Instrument plugin.
                      </p>
                      <button
                        type="button"
                        disabled={isSigningIn}
                        onClick={() => void handleGoogleSignInForPublish()}
                        className="h-9 px-4 rounded-md text-white text-xs font-bold hover:brightness-110 disabled:opacity-50"
                        style={{ backgroundColor: theme.buttonAccent }}
                      >
                        {isSigningIn ? 'Signing in...' : 'Sign in with Google'}
                      </button>
                    </>
                  ) : (
                    <p className="text-xs text-[#94A3B8]">
                      Cloud publishing is disabled in this standalone web build. Save presets locally anytime using the <span className="font-semibold text-[#E2E8F0]">Save</span> button.
                    </p>
                  )}
                </div>
              ) : !isStudioOwner(authUser) ? (
                <div
                  className="rounded-lg border p-3.5 flex flex-col gap-2.5 text-center"
                  style={{ backgroundColor: theme.bgSurface, borderColor: theme.borderColor }}
                >
                  <p className="text-xs text-[#FCA5A5]">
                    Access Restricted: Signed in as <span className="font-semibold">{authUser.email}</span>. Only{' '}
                    <span className="font-mono">{STUDIO_OWNER_EMAIL}</span> can publish to the Normal Instrument library.
                  </p>
                  <button
                    type="button"
                    onClick={() => void signOutCreator()}
                    className="h-8 px-3 rounded-md border text-xs font-semibold text-[#CBD5E1] hover:text-white mx-auto"
                    style={{ backgroundColor: theme.bgDeep, borderColor: theme.borderColor }}
                  >
                    Switch Google Account
                  </button>
                </div>
              ) : (
                <>
                  <div
                    className="rounded border px-3 py-1.5 flex items-center justify-between text-[11px]"
                    style={{ backgroundColor: theme.bgDeep, borderColor: theme.borderColor }}
                  >
                    <span className="text-[#94A3B8]">
                      Owner: <span className="font-semibold text-[#F1F5F9]">{authUser.email}</span>
                    </span>
                    <button
                      type="button"
                      onClick={() => void signOutCreator()}
                      className="text-[#94A3B8] hover:text-white underline"
                    >
                      Sign out
                    </button>
                  </div>

                  <label className="flex flex-col gap-1 text-xs">
                    <span className="text-[11px] font-semibold text-[#CBD5E1]">Instrument Name</span>
                    <input
                      type="text"
                      autoFocus
                      maxLength={50}
                      value={publishName}
                      onChange={(e) => setPublishName(e.target.value)}
                      placeholder="e.g. Crystal Pluck, Hyper Lead..."
                      className="h-8 border rounded px-2.5 text-xs text-white focus:outline-none"
                      style={{ backgroundColor: theme.bgDeep, borderColor: theme.borderColor }}
                    />
                  </label>

                  <label className="flex flex-col gap-1 text-xs">
                    <span className="text-[11px] font-semibold text-[#CBD5E1]">Section in Instruments Tab</span>
                    <select
                      value={publishSectionChoice}
                      onChange={(e) => setPublishSectionChoice(e.target.value)}
                      className="h-8 border rounded px-2 text-xs text-white focus:outline-none cursor-pointer"
                      style={{ backgroundColor: theme.bgDeep, borderColor: theme.borderColor }}
                    >
                      {availableSectionLabels.map((sec) => (
                        <option key={sec} value={sec} className="bg-[#0B1220] text-[#F1F5F9]">
                          {sec}
                        </option>
                      ))}
                      <option value="__new__" className="bg-[#0B1220] text-[#F87171]">
                        + Create New Section...
                      </option>
                    </select>
                  </label>

                  {publishSectionChoice === '__new__' && (
                    <label className="flex flex-col gap-1 text-xs">
                      <span className="text-[11px] font-semibold text-[#CBD5E1]">New Section Name</span>
                      <input
                        type="text"
                        autoFocus
                        maxLength={36}
                        value={publishNewSection}
                        onChange={(e) => setPublishNewSection(e.target.value)}
                        placeholder="e.g. Hyperpop, Cinematic, Trap Bells..."
                        className="h-8 border rounded px-2.5 text-xs text-white focus:outline-none"
                        style={{ backgroundColor: theme.bgDeep, borderColor: theme.buttonAccent }}
                      />
                    </label>
                  )}

                  <label className="flex flex-col gap-1 text-xs">
                    <span className="text-[11px] font-semibold text-[#CBD5E1]">Short Description (optional)</span>
                    <input
                      type="text"
                      maxLength={80}
                      value={publishDetail}
                      onChange={(e) => setPublishDetail(e.target.value)}
                      placeholder="e.g. Warm detuned FM keys with plate reverb"
                      className="h-8 border rounded px-2.5 text-xs text-white focus:outline-none"
                      style={{ backgroundColor: theme.bgDeep, borderColor: theme.borderColor }}
                    />
                  </label>
                </>
              )}

              {publishError && (
                <div className="rounded border border-[#EF4444]/60 bg-[#2A181B] px-3 py-2 text-[11px] text-[#FCA5A5]">
                  {publishError}
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setShowPublishDialog(false)}
                  className="h-8 px-3 rounded border text-xs font-semibold text-[#CBD5E1] hover:text-white"
                  style={{ backgroundColor: theme.bgSurface, borderColor: theme.borderColor }}
                >
                  Cancel
                </button>
                {isStudioOwner(authUser) && (
                  <button
                    type="submit"
                    disabled={isPublishing}
                    className="h-8 px-4 rounded text-white text-xs font-bold hover:brightness-110 disabled:opacity-50 flex items-center gap-1.5"
                    style={{ backgroundColor: theme.buttonAccent }}
                  >
                    <Globe className="w-3.5 h-3.5" />
                    <span>{isPublishing ? 'Publishing...' : 'Publish to Instruments'}</span>
                  </button>
                )}
              </div>
            </form>
          </div>
        )}
        </div>
      </div>
    </DompicWaveUiProvider>
  );
};
