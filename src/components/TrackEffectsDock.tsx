import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronDown,
  Clipboard,
  ClipboardPaste,
  FolderOpen,
  GripVertical,
  Plus,
  Power,
  Save,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { audioEngine } from '../audio/audioEngine';
import {
  DompicLibraryStatus,
  deleteUserTrackFxPreset,
  getDompicLibraryStatus,
  listUserTrackFxPresets,
  pickDompicFolderOnPc,
  saveUserTrackFxPreset,
  setDompicLibraryRoot,
} from '../services/dompicWaveLibrary';
import {
  DompicDistortionMode,
  DompicEqBandType,
  DompicLfoTempo,
  DompicWaveTheme,
  createDefaultMultibandBands,
} from '../types/dompicWave';
import { Track, getTrackFxParams } from '../types/daw';
import {
  FACTORY_TRACK_FX_PRESETS,
  TRACK_FX_CATALOG,
  TRACK_FX_MIME_CHAIN,
  TRACK_FX_MIME_SINGLE,
  TrackFilterMode,
  TrackFxEqBand,
  TrackFxId,
  TrackFxParams,
  TrackFxPresetDef,
  cloneTrackFxParams,
  createDefaultTrackFxParams,
  normalizeTrackFxParams,
} from '../types/trackFx';
import { DompicWaveUiProvider } from './dompicwave/DompicWaveContext';
import { RotaryKnob } from './dompicwave/RotaryKnob';
import { MultibandCompVisualizer } from './fx/MultibandCompVisualizer';
import { DistortionVisualizer } from './fx/DistortionVisualizer';

export interface CopiedTrackFxClipboard {
  label: string;
  mode: 'chain' | 'single';
  fxId?: TrackFxId;
  params: TrackFxParams;
}

interface TrackEffectsDockProps {
  track: Track | null;
  bpm: number;
  clipboard: CopiedTrackFxClipboard | null;
  onUpdateTrackFx: (trackId: string, nextFx: TrackFxParams) => void;
  onCopyFxChain: (track: Track) => void;
  onCopySingleFx: (track: Track, fxId: TrackFxId) => void;
  onPasteFx: (trackId: string) => void;
  onFxDragStart?: (info: { sourceTrackId: string; fxId?: TrackFxId; label: string }) => void;
  onFxDragEnd?: () => void;
}

const STUDIO_KNOB_THEME: DompicWaveTheme = {
  bgPrimary: '#181B21',
  bgDeep: '#111317',
  bgSurface: '#1D2129',
  borderColor: '#2B303A',
  buttonAccent: '#4E8CC7',
  envLfoColor: '#E88D3F',
  filterColor: '#FBBF24',
  modColor: '#38BDF8',
};

const EQ_BAND_TYPES: Array<{ id: DompicEqBandType; label: string }> = [
  { id: 'highpass', label: 'Low Cut' },
  { id: 'lowshelf', label: 'Low Shelf' },
  { id: 'peaking', label: 'Bell' },
  { id: 'highshelf', label: 'High Shelf' },
  { id: 'lowpass', label: 'High Cut' },
];

const DIST_MODES: Array<{ id: DompicDistortionMode; label: string }> = [
  { id: 'softClip', label: 'Soft' },
  { id: 'hardClip', label: 'Hard' },
  { id: 'tube', label: 'Tube' },
  { id: 'fold', label: 'Fold' },
  { id: 'fuzz', label: 'Fuzz' },
  { id: 'bitcrush', label: 'Crush' },
];

const FILTER_MODES: Array<{ id: TrackFilterMode; label: string }> = [
  { id: 'lowpass', label: 'LP' },
  { id: 'highpass', label: 'HP' },
  { id: 'bandpass', label: 'BP' },
];

const DELAY_TEMPOS: DompicLfoTempo[] = ['1/1', '1/2', '1/4', '1/8', '1/16'];

const LOG_MIN = Math.log10(20);
const LOG_MAX = Math.log10(20000);

function freqToNormX(freqHz: number): number {
  const clamped = Math.max(20, Math.min(20000, freqHz));
  return (Math.log10(clamped) - LOG_MIN) / (LOG_MAX - LOG_MIN);
}

function normXToFreq(nx: number): number {
  const c = Math.max(0, Math.min(1, nx));
  return Math.round(Math.pow(10, LOG_MIN + c * (LOG_MAX - LOG_MIN)));
}

function evalBandDb(band: TrackFxEqBand, freqHz: number): number {
  if (!band.enabled) return 0;
  const logRatio = Math.log2(Math.max(1, freqHz) / Math.max(20, band.freqHz));
  const qScale = Math.max(0.25, band.q);

  if (band.type === 'lowshelf') {
    const trans = 1 / (1 + Math.pow(freqHz / Math.max(20, band.freqHz), 2 * Math.min(3, qScale)));
    const resPeak = Math.max(0, qScale - 0.8) * 2.2 * Math.exp(-logRatio * logRatio * 4.5);
    return band.gainDb * trans + (band.gainDb >= 0 ? resPeak : -resPeak);
  }
  if (band.type === 'highshelf') {
    const trans = 1 / (1 + Math.pow(Math.max(20, band.freqHz) / freqHz, 2 * Math.min(3, qScale)));
    const resPeak = Math.max(0, qScale - 0.8) * 2.2 * Math.exp(-logRatio * logRatio * 4.5);
    return band.gainDb * trans + (band.gainDb >= 0 ? resPeak : -resPeak);
  }
  if (band.type === 'highpass') {
    if (freqHz < band.freqHz) return Math.max(-24, logRatio * 12);
    return Math.min(12, Math.max(0, qScale - 0.7) * 3.5 * Math.exp(-logRatio * logRatio * 6));
  }
  if (band.type === 'lowpass') {
    if (freqHz > band.freqHz) return Math.max(-24, -logRatio * 12);
    return Math.min(12, Math.max(0, qScale - 0.7) * 3.5 * Math.exp(-logRatio * logRatio * 6));
  }
  const d = logRatio * qScale * 1.45;
  return band.gainDb * Math.exp(-d * d);
}

const CATALOG_MAP = new Map(TRACK_FX_CATALOG.map((item) => [item.id, item]));

export const TrackEffectsDock: React.FC<TrackEffectsDockProps> = ({
  track,
  bpm,
  clipboard,
  onUpdateTrackFx,
  onCopyFxChain,
  onCopySingleFx,
  onPasteFx,
  onFxDragStart,
  onFxDragEnd,
}) => {
  const [addMenuOpen, setAddMenuOpen] = useState(false);
  const [presetMenuOpen, setPresetMenuOpen] = useState(false);
  const [userPresets, setUserPresets] = useState<TrackFxPresetDef[]>([]);
  const [activePresetName, setActivePresetName] = useState<string>('Custom Chain');
  const [savingPreset, setSavingPreset] = useState(false);
  const [saveNameDraft, setSaveNameDraft] = useState('');
  const [saveFeedback, setSaveFeedback] = useState<string | null>(null);
  const [libraryStatus, setLibraryStatus] = useState<DompicLibraryStatus | null>(null);
  const [folderSetupOpen, setFolderSetupOpen] = useState(false);
  const [folderBusy, setFolderBusy] = useState(false);
  const [folderError, setFolderError] = useState<string | null>(null);

  const [selectedEqDot, setSelectedEqDot] = useState(2);
  const [selectedCompBand, setSelectedCompBand] = useState(1);
  const eqBoxRef = useRef<HTMLDivElement>(null);
  const eqCanvasRef = useRef<HTMLCanvasElement>(null);
  const [eqSize, setEqSize] = useState({ w: 420, h: 112 });

  const fx = useMemo(() => (track ? getTrackFxParams(track) : createDefaultTrackFxParams()), [track]);
  const hasEq = Boolean(track && fx.chain.includes('eq'));

  const refreshPresets = async () => {
    const [status, list] = await Promise.all([
      getDompicLibraryStatus().catch(() => null),
      listUserTrackFxPresets().catch(() => []),
    ]);
    if (status) setLibraryStatus(status);
    setUserPresets(list);
  };

  useEffect(() => {
    void refreshPresets();
  }, []);

  useEffect(() => {
    setAddMenuOpen(false);
    setPresetMenuOpen(false);
  }, [track?.id]);

  // Keep analyser alive when EQ is visible on any track
  useEffect(() => {
    if (!track || !hasEq) return;
    try {
      audioEngine.ensureTrackFxAnalyser(track);
    } catch {
      // Context starts on first user gesture if suspended
    }
  }, [track, hasEq]);

  useEffect(() => {
    if (!hasEq) return;
    const el = eqBoxRef.current;
    if (!el) return;
    const updateSize = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 40 && rect.height > 40) {
        setEqSize({ w: Math.round(rect.width), h: Math.round(rect.height) });
      }
    };
    updateSize();
    const ro = new ResizeObserver(updateSize);
    ro.observe(el);
    return () => ro.disconnect();
  }, [hasEq]);

  // Live 60fps per-track FFT spectrum behind the 6-dot EQ curve
  useEffect(() => {
    if (!hasEq || !track) return;
    let rafId = 0;
    let freqData: Uint8Array<ArrayBuffer> | null = null;
    const numCols = Math.max(96, Math.floor(eqSize.w / 3));
    const smooth = new Float32Array(numCols);
    const peakHold = new Float32Array(numCols);

    const drawFrame = () => {
      if (document.hidden) {
        rafId = window.requestAnimationFrame(drawFrame);
        return;
      }
      const canvas = eqCanvasRef.current;
      const analyser = audioEngine.getTrackFxAnalyser(track.id);
      if (canvas) {
        const ctx = canvas.getContext('2d');
        if (ctx) {
          const w = canvas.width;
          const h = canvas.height;
          ctx.clearRect(0, 0, w, h);

          let hasEnergy = false;
          if (analyser) {
            const binCount = analyser.frequencyBinCount;
            if (!freqData || freqData.length !== binCount) {
              freqData = new Uint8Array(new ArrayBuffer(binCount));
            }
            analyser.getByteFrequencyData(freqData);
            const sr = analyser.context.sampleRate || 48000;
            const fftSize = analyser.fftSize || binCount * 2;
            const hzPerBin = sr / fftSize;

            for (let i = 0; i < numCols; i++) {
              const t0 = i / (numCols - 1);
              const t1 = Math.min(1, (i + 1) / (numCols - 1));
              const f0 = Math.pow(10, LOG_MIN + t0 * (LOG_MAX - LOG_MIN));
              const f1 = Math.pow(10, LOG_MIN + t1 * (LOG_MAX - LOG_MIN));
              const exactBin = f0 / hzPerBin;
              const lo = Math.max(0, Math.min(binCount - 1, Math.floor(exactBin)));
              const hi = Math.max(lo, Math.min(binCount - 1, Math.ceil(f1 / hzPerBin)));

              let raw = 0;
              if (hi <= lo + 1) {
                const frac = Math.max(0, Math.min(1, exactBin - lo));
                const nextIdx = Math.min(binCount - 1, lo + 1);
                raw = freqData[lo] * (1 - frac) + freqData[nextIdx] * frac;
              } else {
                for (let b = lo; b <= hi; b++) {
                  if (freqData[b] > raw) raw = freqData[b];
                }
              }

              const norm = Math.pow(Math.max(0, Math.min(1, raw / 255)), 0.85);
              smooth[i] = norm > smooth[i] ? smooth[i] + (norm - smooth[i]) * 0.45 : smooth[i] * 0.85;
              peakHold[i] = Math.max(smooth[i], peakHold[i] * 0.986);
              if (smooth[i] > 0.01) hasEnergy = true;
            }
          } else {
            for (let i = 0; i < numCols; i++) {
              smooth[i] *= 0.85;
              peakHold[i] *= 0.97;
            }
          }

          if (hasEnergy || peakHold.some((v) => v > 0.012)) {
            const grad = ctx.createLinearGradient(0, h, 0, 0);
            grad.addColorStop(0, 'rgba(78, 140, 199, 0.04)');
            grad.addColorStop(0.5, 'rgba(78, 140, 199, 0.25)');
            grad.addColorStop(1, 'rgba(56, 189, 248, 0.52)');

            ctx.beginPath();
            ctx.moveTo(0, h);
            for (let i = 0; i < numCols; i++) {
              const x = (i / (numCols - 1)) * w;
              const y = h - smooth[i] * (h - 4);
              ctx.lineTo(x, y);
            }
            ctx.lineTo(w, h);
            ctx.closePath();
            ctx.fillStyle = grad;
            ctx.fill();

            ctx.beginPath();
            for (let i = 0; i < numCols; i++) {
              const x = (i / (numCols - 1)) * w;
              const y = h - peakHold[i] * (h - 4);
              if (i === 0) ctx.moveTo(x, y);
              else ctx.lineTo(x, y);
            }
            ctx.strokeStyle = 'rgba(125, 211, 252, 0.72)';
            ctx.lineWidth = 1.1;
            ctx.stroke();
          }
        }
      }
      rafId = window.requestAnimationFrame(drawFrame);
    };

    rafId = window.requestAnimationFrame(drawFrame);
    return () => window.cancelAnimationFrame(rafId);
  }, [hasEq, track, eqSize.w]);

  const knobUiCtx = useMemo(
    () => ({
      trackId: track?.id ?? null,
      params: null,
      bpm,
      theme: STUDIO_KNOB_THEME,
    }),
    [track?.id, bpm]
  );

  if (!track) {
    return (
      <div className="h-full flex items-center justify-center text-xs text-[#8E96A4]">
        Select a track to add and edit track effects.
      </div>
    );
  }

  const commitFx = (mutator: (draft: TrackFxParams) => void, presetLabel?: string) => {
    const next = cloneTrackFxParams(fx);
    mutator(next);
    if (presetLabel !== undefined) setActivePresetName(presetLabel);
    onUpdateTrackFx(track.id, normalizeTrackFxParams(next));
  };

  const addEffect = (id: TrackFxId) => {
    setAddMenuOpen(false);
    if (fx.chain.includes(id)) return;
    commitFx((draft) => {
      draft.chain.push(id);
      delete draft.bypassed[id];
    });
  };

  const removeEffect = (id: TrackFxId) => {
    commitFx((draft) => {
      draft.chain = draft.chain.filter((item) => item !== id);
      delete draft.bypassed[id];
    });
  };

  const toggleBypass = (id: TrackFxId) => {
    commitFx((draft) => {
      if (draft.bypassed[id]) {
        delete draft.bypassed[id];
      } else {
        draft.bypassed[id] = true;
      }
    });
  };

  const moveEffect = (id: TrackFxId, dir: -1 | 1) => {
    const idx = fx.chain.indexOf(id);
    if (idx < 0) return;
    const target = idx + dir;
    if (target < 0 || target >= fx.chain.length) return;
    commitFx((draft) => {
      const [item] = draft.chain.splice(idx, 1);
      draft.chain.splice(target, 0, item);
    });
  };

  const handleApplyPreset = (preset: TrackFxPresetDef) => {
    setPresetMenuOpen(false);
    setActivePresetName(preset.name);
    onUpdateTrackFx(track.id, cloneTrackFxParams(preset.fx));
  };

  const handleStartSavePreset = async () => {
    const status = await getDompicLibraryStatus().catch(() => null);
    if (status) setLibraryStatus(status);
    if (status?.isDesktop && !status.configured) {
      setFolderError(null);
      setFolderSetupOpen(true);
      return;
    }
    setSaveNameDraft(
      activePresetName !== 'Custom Chain' ? activePresetName : `${track.name} FX`
    );
    setSavingPreset(true);
  };

  const handleConfirmSavePreset = async () => {
    const clean = saveNameDraft.trim();
    if (!clean) return;
    try {
      await saveUserTrackFxPreset(clean, fx);
      setSavingPreset(false);
      setActivePresetName(clean);
      setSaveFeedback(`Saved "${clean}" to DompicStudio > Effects`);
      setTimeout(() => setSaveFeedback(null), 2600);
      await refreshPresets();
    } catch (err) {
      setSaveFeedback(err instanceof Error ? err.message : 'Could not save FX preset.');
      setTimeout(() => setSaveFeedback(null), 3200);
    }
  };

  const handleChooseDompicFolder = async () => {
    setFolderBusy(true);
    setFolderError(null);
    try {
      const picked = await pickDompicFolderOnPc();
      if (!picked) {
        setFolderBusy(false);
        return;
      }
      const nextStatus = await setDompicLibraryRoot(picked);
      setLibraryStatus(nextStatus);
      setFolderSetupOpen(false);
      await refreshPresets();
      setSaveNameDraft(
        activePresetName !== 'Custom Chain' ? activePresetName : `${track.name} FX`
      );
      setSavingPreset(true);
    } catch (err) {
      setFolderError(err instanceof Error ? err.message : 'Could not create DompicStudio folder.');
    } finally {
      setFolderBusy(false);
    }
  };

  const handleQuickCreateDocuments = async () => {
    if (!libraryStatus?.suggestedParentDir) return;
    setFolderBusy(true);
    setFolderError(null);
    try {
      const nextStatus = await setDompicLibraryRoot(libraryStatus.suggestedParentDir);
      setLibraryStatus(nextStatus);
      setFolderSetupOpen(false);
      await refreshPresets();
      setSaveNameDraft(
        activePresetName !== 'Custom Chain' ? activePresetName : `${track.name} FX`
      );
      setSavingPreset(true);
    } catch (err) {
      setFolderError(err instanceof Error ? err.message : 'Could not create DompicStudio folder.');
    } finally {
      setFolderBusy(false);
    }
  };

  const handleDeleteUserPreset = async (name: string) => {
    await deleteUserTrackFxPreset(name);
    if (activePresetName === name) setActivePresetName('Custom Chain');
    await refreshPresets();
  };

  const unusedEffects = TRACK_FX_CATALOG.filter((item) => !fx.chain.includes(item.id));
  const selectedBand = fx.eq.bands[selectedEqDot] ?? fx.eq.bands[0];

  const handleEqDotPointerDown = (bandIdx: number, e: React.PointerEvent<SVGCircleElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setSelectedEqDot(bandIdx);
    const box = eqBoxRef.current;
    if (!box) return;

    const updateFromClient = (clientX: number, clientY: number) => {
      const rect = box.getBoundingClientRect();
      const nx = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
      const ny = Math.max(0, Math.min(1, (clientY - rect.top) / Math.max(1, rect.height)));
      const nextFreq = normXToFreq(nx);
      const nextGain = Math.round((18 - ny * 36) * 10) / 10;

      commitFx((draft) => {
        draft.eq.bands[bandIdx] = {
          ...draft.eq.bands[bandIdx],
          enabled: true,
          freqHz: nextFreq,
          gainDb: nextGain,
        };
      });
    };

    updateFromClient(e.clientX, e.clientY);
    const onMove = (ev: PointerEvent) => updateFromClient(ev.clientX, ev.clientY);
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  // Build EQ total SVG curve
  const eqCurvePath = (() => {
    const w = eqSize.w;
    const h = eqSize.h;
    const pts: string[] = [];
    for (let i = 0; i <= 72; i++) {
      const nx = i / 72;
      const freq = normXToFreq(nx);
      let db = 0;
      for (const b of fx.eq.bands) db += evalBandDb(b, freq);
      db = Math.max(-18, Math.min(18, db));
      const x = nx * w;
      const y = ((18 - db) / 36) * h;
      pts.push(`${i === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`);
    }
    return pts.join(' ');
  })();

  return (
    <DompicWaveUiProvider value={knobUiCtx}>
      <div className="h-full flex flex-col bg-[#14171D] select-none overflow-hidden relative">
        {/* Top Effects Toolbar */}
        <div className="h-9 shrink-0 px-3 bg-[#181B21] border-b border-[#2B303A] flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-[#ECEEF2] shrink-0">
              <Sparkles className="w-3.5 h-3.5 text-[#E88D3F]" />
              <span>Track FX</span>
              <span className="px-1.5 py-0.5 rounded bg-[#111317] border border-[#2B303A] text-[10px] font-mono text-[#8E96A4]">
                {fx.chain.length}
              </span>
            </div>

            {/* + Add Effect */}
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setAddMenuOpen((o) => !o);
                  setPresetMenuOpen(false);
                }}
                disabled={unusedEffects.length === 0}
                className="h-6 px-2.5 rounded bg-[#232834] hover:bg-[#2C3342] border border-[#353C4B] text-[11px] font-medium text-[#ECEEF2] flex items-center gap-1 disabled:opacity-40 transition-colors"
              >
                <Plus className="w-3 h-3 text-[#4FA686]" />
                <span>Add Effect</span>
                <ChevronDown className="w-3 h-3 text-[#8E96A4]" />
              </button>

              {addMenuOpen && (
                <div className="absolute left-0 top-7 z-40 w-72 max-h-64 overflow-y-auto daw-scroll rounded-lg bg-[#1A1E26] border border-[#323846] shadow-2xl p-1.5 grid grid-cols-1 gap-0.5">
                  {unusedEffects.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => addEffect(item.id)}
                      className="w-full text-left px-2.5 py-1.5 rounded hover:bg-[#252B37] flex items-center justify-between gap-2 transition-colors"
                    >
                      <div className="min-w-0">
                        <div className="text-[11px] font-semibold text-[#ECEEF2] flex items-center gap-1.5">
                          <span
                            className="w-2 h-2 rounded-full shrink-0"
                            style={{ backgroundColor: item.accent }}
                          />
                          <span>{item.label}</span>
                        </div>
                        <div className="text-[10px] text-[#8E96A4] truncate pl-3.5">{item.summary}</div>
                      </div>
                      <Plus className="w-3 h-3 text-[#8E96A4] shrink-0" />
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Drag Whole Chain -> Track Header */}
            <div
              draggable={fx.chain.length > 0}
              onDragStart={(e) => {
                if (fx.chain.length === 0) return;
                e.dataTransfer.effectAllowed = 'copy';
                e.dataTransfer.setData(
                  TRACK_FX_MIME_CHAIN,
                  JSON.stringify({ sourceTrackId: track.id })
                );
                e.dataTransfer.setData('text/plain', `FX:${track.id}`);
                onFxDragStart?.({
                  sourceTrackId: track.id,
                  label: `All FX (${fx.chain.length})`,
                });
              }}
              onDragEnd={() => onFxDragEnd?.()}
              title={
                fx.chain.length > 0
                  ? 'Drag onto any track header to clone all track effects'
                  : 'Add at least one effect to drag chain'
              }
              className={`h-6 px-2 rounded border text-[11px] flex items-center gap-1 transition-colors ${
                fx.chain.length > 0
                  ? 'bg-[#111317] border-[#2B303A] hover:border-[#E88D3F] text-[#CBD5E1] cursor-grab active:cursor-grabbing'
                  : 'bg-[#111317]/60 border-[#232730] text-[#5B6372] cursor-not-allowed'
              }`}
            >
              <GripVertical className="w-3 h-3 text-[#E88D3F]" />
              <span>Drag All FX</span>
            </div>

            {/* Copy / Paste Chain */}
            <button
              type="button"
              onClick={() => onCopyFxChain(track)}
              disabled={fx.chain.length === 0}
              className="h-6 px-2 rounded bg-[#111317] hover:bg-[#1E232B] border border-[#2B303A] text-[11px] text-[#CBD5E1] flex items-center gap-1 disabled:opacity-40 transition-colors"
              title="Copy all effects on this track"
            >
              <Clipboard className="w-3 h-3 text-[#4E8CC7]" />
              <span>Copy</span>
            </button>

            <button
              type="button"
              onClick={() => onPasteFx(track.id)}
              disabled={!clipboard}
              className="h-6 px-2 rounded bg-[#111317] hover:bg-[#1E232B] border border-[#2B303A] text-[11px] text-[#CBD5E1] flex items-center gap-1 disabled:opacity-40 transition-colors"
              title={clipboard ? `Paste ${clipboard.label} onto ${track.name}` : 'Copy an effect or chain first'}
            >
              <ClipboardPaste className="w-3 h-3 text-[#4FA686]" />
              <span>Paste{clipboard ? ` (${clipboard.label})` : ''}</span>
            </button>
          </div>

          {/* Right: DompicStudio > Effects Preset Controls */}
          <div className="flex items-center gap-1.5 shrink-0">
            {saveFeedback && (
              <span className="text-[10px] text-[#4FA686] bg-[#4FA686]/10 border border-[#4FA686]/30 px-2 py-0.5 rounded max-w-[220px] truncate">
                {saveFeedback}
              </span>
            )}

            {savingPreset ? (
              <div className="flex items-center gap-1">
                <input
                  type="text"
                  value={saveNameDraft}
                  autoFocus
                  onChange={(e) => setSaveNameDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void handleConfirmSavePreset();
                    if (e.key === 'Escape') setSavingPreset(false);
                  }}
                  placeholder="FX preset name..."
                  className="h-6 w-36 px-2 rounded bg-[#111317] border border-[#E88D3F] text-[11px] text-[#ECEEF2] focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => void handleConfirmSavePreset()}
                  className="h-6 px-2 rounded bg-[#4FA686] text-[#111317] text-[11px] font-semibold flex items-center gap-1"
                >
                  <Check className="w-3 h-3" />
                  <span>Save</span>
                </button>
                <button
                  type="button"
                  onClick={() => setSavingPreset(false)}
                  className="h-6 w-6 flex items-center justify-center rounded text-[#8E96A4] hover:text-[#ECEEF2]"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            ) : (
              <>
                <div className="relative">
                  <button
                    type="button"
                    onClick={() => {
                      setPresetMenuOpen((o) => !o);
                      setAddMenuOpen(false);
                    }}
                    className="h-6 px-2.5 rounded bg-[#111317] hover:bg-[#1E232B] border border-[#2B303A] text-[11px] text-[#ECEEF2] flex items-center gap-1.5 max-w-[190px] transition-colors"
                    title="Load Effects Preset from DompicStudio > Effects"
                  >
                    <FolderOpen className="w-3 h-3 text-[#E88D3F] shrink-0" />
                    <span className="truncate">{activePresetName}</span>
                    <ChevronDown className="w-3 h-3 text-[#8E96A4] shrink-0" />
                  </button>

                  {presetMenuOpen && (
                    <div className="absolute right-0 top-7 z-40 w-64 max-h-64 overflow-y-auto daw-scroll rounded-lg bg-[#1A1E26] border border-[#323846] shadow-2xl p-1.5 space-y-1">
                      <div className="px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-[#8E96A4]">
                        DompicStudio &gt; Effects ({userPresets.length})
                      </div>
                      {userPresets.length === 0 ? (
                        <div className="px-2 py-1 text-[10px] text-[#64748B]">
                          No saved Effects presets yet.
                        </div>
                      ) : (
                        userPresets.map((p) => (
                          <div
                            key={`user-${p.name}`}
                            className="flex items-center justify-between gap-1 px-2 py-1 rounded hover:bg-[#252B37] group"
                          >
                            <button
                              type="button"
                              onClick={() => handleApplyPreset(p)}
                              className="flex-1 text-left text-[11px] text-[#ECEEF2] truncate"
                            >
                              {p.name}
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                void handleDeleteUserPreset(p.name);
                              }}
                              className="opacity-0 group-hover:opacity-100 text-[#8E96A4] hover:text-[#EF4444] p-0.5"
                              title="Delete saved preset"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </div>
                        ))
                      )}
                      <div className="border-t border-[#2B303A] pt-1 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-[#8E96A4]">
                        Factory Chains
                      </div>
                      {FACTORY_TRACK_FX_PRESETS.map((p) => (
                        <button
                          key={`fac-${p.name}`}
                          type="button"
                          onClick={() => handleApplyPreset(p)}
                          className="w-full text-left px-2 py-1 rounded hover:bg-[#252B37] text-[11px] text-[#CBD5E1] flex items-center justify-between"
                        >
                          <span className="truncate">{p.name}</span>
                          <span className="text-[9px] text-[#64748B] font-mono">{p.fx.chain.length} FX</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => void handleStartSavePreset()}
                  disabled={fx.chain.length === 0}
                  className="h-6 px-2.5 rounded bg-[#232834] hover:bg-[#2C3342] border border-[#353C4B] text-[11px] font-medium text-[#ECEEF2] flex items-center gap-1 disabled:opacity-40 transition-colors"
                  title="Save all track effects as a preset in DompicStudio > Effects"
                >
                  <Save className="w-3 h-3 text-[#E88D3F]" />
                  <span>Save FX</span>
                </button>

                {fx.chain.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setActivePresetName('Clean (Empty Rack)');
                      onUpdateTrackFx(track.id, createDefaultTrackFxParams());
                    }}
                    className="h-6 px-2 rounded bg-[#111317] hover:bg-[#281A1E] border border-[#2B303A] text-[11px] text-[#8E96A4] hover:text-[#FCA5A5] transition-colors"
                    title="Remove all effects from this track"
                  >
                    Clear
                  </button>
                )}
              </>
            )}
          </div>
        </div>

        {/* Effects Chain Horizontal Rack */}
        <div className="flex-1 min-h-0 overflow-x-auto overflow-y-hidden daw-scroll p-2.5 flex items-stretch gap-2.5">
          {fx.chain.length === 0 ? (
            <div className="w-full h-full rounded-lg border border-dashed border-[#2B303A] bg-[#161920] flex flex-col items-center justify-center gap-2.5 px-4 text-center">
              <div className="text-xs text-[#CBD5E1] font-medium">
                No effects on <span className="text-white">{track.name}</span> yet
              </div>
              <div className="flex flex-wrap items-center justify-center gap-1.5 max-w-2xl">
                {TRACK_FX_CATALOG.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => addEffect(item.id)}
                    className="h-6 px-2.5 rounded bg-[#1E232D] hover:bg-[#272D3A] border border-[#2F3644] text-[11px] text-[#E2E8F0] flex items-center gap-1.5 transition-colors"
                  >
                    <span
                      className="w-2 h-2 rounded-full"
                      style={{ backgroundColor: item.accent }}
                    />
                    <span>+ {item.shortLabel}</span>
                  </button>
                ))}
              </div>
            </div>
          ) : (
            fx.chain.map((fxId, index) => {
              const meta = CATALOG_MAP.get(fxId)!;
              const isBypassed = Boolean(fx.bypassed[fxId]);
              const isEq = fxId === 'eq';
              const isComp = fxId === 'compressor';
              const isDist = fxId === 'distortion';
              const cardWidthClass = isEq
                ? 'w-[430px]'
                : isComp
                  ? 'w-[356px]'
                  : isDist
                    ? 'w-[300px]'
                    : 'w-[260px]';

              return (
                <div
                  key={fxId}
                  className={`shrink-0 h-full rounded-lg border flex flex-col overflow-hidden transition-opacity ${cardWidthClass} ${
                    isBypassed
                      ? 'bg-[#161920]/70 border-[#262B35] opacity-65'
                      : 'bg-[#181B21] border-[#2E3440]'
                  }`}
                >
                  {/* Module Card Header */}
                  <div className="h-7 shrink-0 px-2 bg-[#1D2129] border-b border-[#2B303A] flex items-center justify-between gap-1">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <button
                        type="button"
                        onClick={() => toggleBypass(fxId)}
                        className={`w-5 h-5 rounded flex items-center justify-center transition-colors ${
                          isBypassed
                            ? 'bg-[#111317] text-[#64748B]'
                            : 'text-[#111317]'
                        }`}
                        style={!isBypassed ? { backgroundColor: meta.accent } : undefined}
                        title={isBypassed ? 'Enable effect' : 'Bypass effect'}
                      >
                        <Power className="w-3 h-3" />
                      </button>

                      {/* Drag single effect onto another track */}
                      <div
                        draggable
                        onDragStart={(e) => {
                          e.stopPropagation();
                          e.dataTransfer.effectAllowed = 'copy';
                          e.dataTransfer.setData(
                            TRACK_FX_MIME_SINGLE,
                            JSON.stringify({ sourceTrackId: track.id, fxId })
                          );
                          e.dataTransfer.setData('text/plain', `FX:${track.id}:${fxId}`);
                          onFxDragStart?.({
                            sourceTrackId: track.id,
                            fxId,
                            label: meta.shortLabel,
                          });
                        }}
                        onDragEnd={() => onFxDragEnd?.()}
                        className="cursor-grab active:cursor-grabbing text-[#8E96A4] hover:text-[#ECEEF2] p-0.5 rounded"
                        title={`Drag ${meta.shortLabel} onto another track header to clone it`}
                      >
                        <GripVertical className="w-3 h-3" />
                      </div>

                      <span className="text-[11px] font-semibold text-[#ECEEF2] truncate">
                        {meta.shortLabel}
                      </span>
                    </div>

                    <div className="flex items-center gap-0.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => onCopySingleFx(track, fxId)}
                        className="w-5 h-5 flex items-center justify-center rounded text-[#8E96A4] hover:text-[#4E8CC7] hover:bg-[#111317]"
                        title={`Copy ${meta.shortLabel}`}
                      >
                        <Clipboard className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        disabled={index === 0}
                        onClick={() => moveEffect(fxId, -1)}
                        className="w-5 h-5 flex items-center justify-center rounded text-[#8E96A4] hover:text-[#ECEEF2] disabled:opacity-25"
                        title="Move earlier in chain"
                      >
                        <ArrowLeft className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        disabled={index === fx.chain.length - 1}
                        onClick={() => moveEffect(fxId, 1)}
                        className="w-5 h-5 flex items-center justify-center rounded text-[#8E96A4] hover:text-[#ECEEF2] disabled:opacity-25"
                        title="Move later in chain"
                      >
                        <ArrowRight className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => removeEffect(fxId)}
                        className="w-5 h-5 flex items-center justify-center rounded text-[#8E96A4] hover:text-[#EF4444] hover:bg-[#111317]"
                        title={`Remove ${meta.shortLabel}`}
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  </div>

                  {/* Module Card Body */}
                  <div className="flex-1 min-h-0 p-2 overflow-y-auto daw-scroll flex flex-col justify-between gap-1.5">
                    {fxId === 'eq' && (
                      <>
                        <div
                          ref={eqBoxRef}
                          className="relative flex-1 min-h-[92px] rounded bg-[#111317] border border-[#2B303A] overflow-hidden"
                        >
                          <canvas
                            ref={eqCanvasRef}
                            width={eqSize.w}
                            height={eqSize.h}
                            className="absolute inset-0 w-full h-full pointer-events-none"
                          />
                          <svg
                            viewBox={`0 0 ${eqSize.w} ${eqSize.h}`}
                            className="relative z-10 w-full h-full"
                          >
                            {[100, 500, 1000, 5000, 10000].map((hz) => {
                              const x = freqToNormX(hz) * eqSize.w;
                              return (
                                <line
                                  key={hz}
                                  x1={x}
                                  y1={0}
                                  x2={x}
                                  y2={eqSize.h}
                                  stroke="#232834"
                                  strokeWidth={1}
                                />
                              );
                            })}
                            <line
                              x1={0}
                              y1={eqSize.h / 2}
                              x2={eqSize.w}
                              y2={eqSize.h / 2}
                              stroke="#2C3340"
                              strokeDasharray="3 3"
                            />
                            <path
                              d={eqCurvePath}
                              fill="none"
                              stroke="#4E8CC7"
                              strokeWidth={2}
                            />
                            {fx.eq.bands.map((band, bIdx) => {
                              const cx = freqToNormX(band.freqHz) * eqSize.w;
                              const cy = ((18 - band.gainDb) / 36) * eqSize.h;
                              const active = selectedEqDot === bIdx;
                              return (
                                <g key={bIdx}>
                                  <circle
                                    cx={cx}
                                    cy={cy}
                                    r={active ? 6.5 : 5}
                                    fill={band.enabled ? (active ? '#FFFFFF' : '#4E8CC7') : '#334155'}
                                    stroke="#0F172A"
                                    strokeWidth={1.6}
                                    className="cursor-grab active:cursor-grabbing"
                                    onPointerDown={(ev) => handleEqDotPointerDown(bIdx, ev)}
                                  />
                                  <text
                                    x={cx}
                                    y={cy - 8}
                                    textAnchor="middle"
                                    fill="#94A3B8"
                                    fontSize={9}
                                    className="pointer-events-none font-mono"
                                  >
                                    {bIdx + 1}
                                  </text>
                                </g>
                              );
                            })}
                          </svg>
                        </div>

                        <div className="flex items-center justify-between gap-2 text-[10px]">
                          <div className="flex items-center gap-1">
                            {fx.eq.bands.map((b, bIdx) => (
                              <button
                                key={bIdx}
                                type="button"
                                onClick={() => setSelectedEqDot(bIdx)}
                                className={`w-5 h-5 rounded font-mono text-[10px] ${
                                  selectedEqDot === bIdx
                                    ? 'bg-[#4E8CC7] text-[#111317] font-bold'
                                    : b.enabled
                                    ? 'bg-[#222733] text-[#CBD5E1]'
                                    : 'bg-[#14171D] text-[#64748B]'
                                }`}
                              >
                                {bIdx + 1}
                              </button>
                            ))}
                          </div>

                          <button
                            type="button"
                            onClick={() =>
                              commitFx((d) => {
                                d.eq.bands[selectedEqDot].enabled = !d.eq.bands[selectedEqDot].enabled;
                              })
                            }
                            className={`h-5 px-1.5 rounded text-[10px] font-medium ${
                              selectedBand.enabled
                                ? 'bg-[#4FA686]/20 text-[#4FA686]'
                                : 'bg-[#111317] text-[#64748B]'
                            }`}
                          >
                            {selectedBand.enabled ? 'On' : 'Off'}
                          </button>

                          <select
                            value={selectedBand.type}
                            onChange={(e) =>
                              commitFx((d) => {
                                d.eq.bands[selectedEqDot].type = e.target.value as DompicEqBandType;
                                d.eq.bands[selectedEqDot].enabled = true;
                              })
                            }
                            className="h-5 px-1 rounded bg-[#111317] border border-[#2B303A] text-[10px] text-[#ECEEF2]"
                          >
                            {EQ_BAND_TYPES.map((t) => (
                              <option key={t.id} value={t.id}>
                                {t.label}
                              </option>
                            ))}
                          </select>

                          <div className="flex items-center gap-1.5">
                            <span className="font-mono text-[#8E96A4]">
                              {selectedBand.freqHz >= 1000
                                ? `${(selectedBand.freqHz / 1000).toFixed(1)}k`
                                : `${selectedBand.freqHz}`}Hz
                            </span>
                            <span className="font-mono text-[#ECEEF2]">
                              {selectedBand.gainDb >= 0 ? `+${selectedBand.gainDb.toFixed(1)}` : selectedBand.gainDb.toFixed(1)}dB
                            </span>
                          </div>
                        </div>

                        <div className="flex items-center gap-2 text-[10px] text-[#8E96A4]">
                          <span>Resonance (Q)</span>
                          <input
                            type="range"
                            min={0.25}
                            max={10}
                            step={0.05}
                            value={selectedBand.q}
                            onChange={(e) =>
                              commitFx((d) => {
                                d.eq.bands[selectedEqDot].q = Number(e.target.value);
                                d.eq.bands[selectedEqDot].enabled = true;
                              })
                            }
                            className="flex-1 accent-[#4E8CC7] h-1"
                          />
                          <span className="font-mono text-[#ECEEF2] w-7 text-right">
                            {selectedBand.q.toFixed(1)}
                          </span>
                        </div>
                      </>
                    )}

                    {fxId === 'ott' && (
                      <>
                        <div className="rounded bg-[#111317] border border-[#2B303A] p-2 flex items-end justify-between gap-2 h-14">
                          {[
                            { lbl: 'LOW', db: fx.ott.lowGainDb, color: '#E88D3F' },
                            { lbl: 'MID', db: fx.ott.midGainDb, color: '#FBBF24' },
                            { lbl: 'HIGH', db: fx.ott.highGainDb, color: '#38BDF8' },
                          ].map((b) => {
                            const hPct = Math.max(18, Math.min(100, 50 + (b.db / 12) * 45));
                            return (
                              <div key={b.lbl} className="flex-1 flex flex-col items-center gap-0.5 h-full justify-end">
                                <div
                                  className="w-full rounded-sm transition-all"
                                  style={{
                                    height: `${hPct * fx.ott.depth + (1 - fx.ott.depth) * 35}%`,
                                    backgroundColor: b.color,
                                    opacity: 0.85,
                                  }}
                                />
                                <span className="text-[8px] font-mono text-[#8E96A4]">{b.lbl}</span>
                              </div>
                            );
                          })}
                        </div>
                        <div className="grid grid-cols-4 gap-1 justify-items-center">
                          <RotaryKnob
                            label="Depth"
                            value={fx.ott.depth * 100}
                            min={0}
                            max={100}
                            defaultValue={55}
                            size={34}
                            accentColor={meta.accent}
                            formatValue={(v) => `${Math.round(v)}%`}
                            onChange={(v) => commitFx((d) => { d.ott.depth = v / 100; })}
                          />
                          <RotaryKnob
                            label="Time"
                            value={fx.ott.time}
                            min={0.15}
                            max={2.0}
                            defaultValue={0.8}
                            size={34}
                            accentColor={meta.accent}
                            formatValue={(v) => `${v.toFixed(1)}x`}
                            onChange={(v) => commitFx((d) => { d.ott.time = v; })}
                          />
                          <RotaryKnob
                            label="In"
                            value={fx.ott.inGainDb}
                            min={-12}
                            max={12}
                            defaultValue={0}
                            size={34}
                            accentColor={meta.accent}
                            formatValue={(v) => `${v.toFixed(1)}`}
                            onChange={(v) => commitFx((d) => { d.ott.inGainDb = v; })}
                          />
                          <RotaryKnob
                            label="Out"
                            value={fx.ott.outGainDb}
                            min={-12}
                            max={12}
                            defaultValue={2}
                            size={34}
                            accentColor={meta.accent}
                            formatValue={(v) => `${v.toFixed(1)}`}
                            onChange={(v) => commitFx((d) => { d.ott.outGainDb = v; })}
                          />
                          <RotaryKnob
                            label="Low"
                            value={fx.ott.lowGainDb}
                            min={-12}
                            max={12}
                            defaultValue={1.5}
                            size={32}
                            accentColor="#E88D3F"
                            onChange={(v) => commitFx((d) => { d.ott.lowGainDb = v; })}
                          />
                          <RotaryKnob
                            label="Mid"
                            value={fx.ott.midGainDb}
                            min={-12}
                            max={12}
                            defaultValue={0.5}
                            size={32}
                            accentColor="#FBBF24"
                            onChange={(v) => commitFx((d) => { d.ott.midGainDb = v; })}
                          />
                          <RotaryKnob
                            label="High"
                            value={fx.ott.highGainDb}
                            min={-12}
                            max={12}
                            defaultValue={2}
                            size={32}
                            accentColor="#38BDF8"
                            onChange={(v) => commitFx((d) => { d.ott.highGainDb = v; })}
                          />
                        </div>
                      </>
                    )}

                    {fxId === 'compressor' && (() => {
                      const mbEnabled = fx.compressor.multibandEnabled !== false;
                      const bands = fx.compressor.bands ?? createDefaultMultibandBands();
                      const activeBand = bands[selectedCompBand] ?? bands[0];
                      const bandLabel = selectedCompBand === 0 ? 'Low' : selectedCompBand === 1 ? 'Mid' : 'High';
                      return (
                        <div className="flex flex-col gap-1.5">
                          <div className="flex items-center justify-between gap-1">
                            <div className="flex items-center gap-0.5 bg-[#111317] p-0.5 rounded border border-[#2B303A]">
                              {([
                                { id: true, label: '3-Band' },
                                { id: false, label: '1-Band' },
                              ] as const).map((opt) => (
                                <button
                                  key={String(opt.id)}
                                  type="button"
                                  onClick={() =>
                                    commitFx((d) => {
                                      d.compressor.multibandEnabled = opt.id;
                                    })
                                  }
                                  className={`h-4 px-1.5 rounded text-[10px] font-medium transition-colors ${
                                    mbEnabled === opt.id
                                      ? 'bg-[#4FA686] text-[#111317] font-semibold'
                                      : 'text-[#8E96A4] hover:text-[#ECEEF2]'
                                  }`}
                                >
                                  {opt.label}
                                </button>
                              ))}
                            </div>

                            {mbEnabled && (
                              <div className="flex items-center gap-1">
                                {(['Low', 'Mid', 'High'] as const).map((lbl, idx) => (
                                  <button
                                    key={lbl}
                                    type="button"
                                    onClick={() => setSelectedCompBand(idx)}
                                    className={`h-4 px-1.5 rounded text-[10px] font-medium border ${
                                      selectedCompBand === idx
                                        ? 'border-[#4FA686] bg-[#4FA686]/20 text-[#ECEEF2]'
                                        : 'border-[#2B303A] bg-[#111317] text-[#8E96A4]'
                                    }`}
                                  >
                                    {lbl}
                                  </button>
                                ))}
                                <button
                                  type="button"
                                  onClick={() =>
                                    commitFx((d) => {
                                      const next = d.compressor.bands ?? createDefaultMultibandBands();
                                      next[selectedCompBand].solo = !next[selectedCompBand].solo;
                                      d.compressor.bands = next;
                                    })
                                  }
                                  className={`h-4 w-4 rounded text-[9px] font-bold border ${
                                    activeBand.solo
                                      ? 'border-[#F59E0B] bg-[#F59E0B] text-[#111317]'
                                      : 'border-[#2B303A] bg-[#111317] text-[#8E96A4]'
                                  }`}
                                  title={`Solo ${bandLabel} band`}
                                >
                                  S
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    commitFx((d) => {
                                      const next = d.compressor.bands ?? createDefaultMultibandBands();
                                      next[selectedCompBand].muted = !next[selectedCompBand].muted;
                                      d.compressor.bands = next;
                                    })
                                  }
                                  className={`h-4 w-4 rounded text-[9px] font-bold border ${
                                    activeBand.muted
                                      ? 'border-[#EF4444] bg-[#EF4444] text-white'
                                      : 'border-[#2B303A] bg-[#111317] text-[#8E96A4]'
                                  }`}
                                  title={`Mute ${bandLabel} band`}
                                >
                                  M
                                </button>
                              </div>
                            )}
                          </div>

                          <MultibandCompVisualizer
                            trackId={track.id}
                            source="trackFx"
                            enabled={!isBypassed}
                            multibandEnabled={mbEnabled}
                            lowCrossHz={fx.compressor.lowCrossHz ?? 180}
                            highCrossHz={fx.compressor.highCrossHz ?? 2600}
                            kneeDb={fx.compressor.kneeDb ?? 8}
                            upwardAmount={fx.compressor.upwardAmount ?? 0}
                            bands={bands}
                            selectedBand={selectedCompBand}
                            singleThresholdDb={fx.compressor.thresholdDb}
                            singleRatio={fx.compressor.ratio}
                            accentColor={meta.accent}
                            height={82}
                            onSelectBand={setSelectedCompBand}
                            onChangeCrossovers={(lowHz, highHz) =>
                              commitFx((d) => {
                                d.compressor.lowCrossHz = lowHz;
                                d.compressor.highCrossHz = highHz;
                              })
                            }
                            onChangeBandThreshold={(idx, th) =>
                              commitFx((d) => {
                                const next = d.compressor.bands ?? createDefaultMultibandBands();
                                next[idx].thresholdDb = th;
                                d.compressor.bands = next;
                              })
                            }
                            onChangeSingleThreshold={(th) =>
                              commitFx((d) => {
                                d.compressor.thresholdDb = th;
                              })
                            }
                          />

                          {mbEnabled ? (
                            <div className="grid grid-cols-5 gap-1 justify-items-center pt-0.5">
                              <RotaryKnob
                                label="Thresh"
                                value={activeBand.thresholdDb}
                                min={-48}
                                max={0}
                                defaultValue={-18}
                                size={29}
                                accentColor={meta.accent}
                                formatValue={(v) => `${Math.round(v)}dB`}
                                onChange={(v) =>
                                  commitFx((d) => {
                                    const next = d.compressor.bands ?? createDefaultMultibandBands();
                                    next[selectedCompBand].thresholdDb = v;
                                    d.compressor.bands = next;
                                  })
                                }
                              />
                              <RotaryKnob
                                label="Ratio"
                                value={activeBand.ratio}
                                min={1}
                                max={20}
                                defaultValue={3}
                                size={29}
                                accentColor={meta.accent}
                                formatValue={(v) => `${v.toFixed(1)}:1`}
                                onChange={(v) =>
                                  commitFx((d) => {
                                    const next = d.compressor.bands ?? createDefaultMultibandBands();
                                    next[selectedCompBand].ratio = v;
                                    d.compressor.bands = next;
                                  })
                                }
                              />
                              <RotaryKnob
                                label="Upward"
                                value={activeBand.upRatio * 100}
                                min={0}
                                max={100}
                                defaultValue={20}
                                size={29}
                                accentColor={meta.accent}
                                formatValue={(v) => `${Math.round(v)}%`}
                                onChange={(v) =>
                                  commitFx((d) => {
                                    const next = d.compressor.bands ?? createDefaultMultibandBands();
                                    next[selectedCompBand].upRatio = v / 100;
                                    d.compressor.bands = next;
                                  })
                                }
                              />
                              <RotaryKnob
                                label="Gain"
                                value={activeBand.gainDb}
                                min={-12}
                                max={18}
                                defaultValue={1}
                                size={29}
                                accentColor={meta.accent}
                                formatValue={(v) => `${v >= 0 ? '+' : ''}${v.toFixed(1)}`}
                                onChange={(v) =>
                                  commitFx((d) => {
                                    const next = d.compressor.bands ?? createDefaultMultibandBands();
                                    next[selectedCompBand].gainDb = v;
                                    d.compressor.bands = next;
                                  })
                                }
                              />
                              <RotaryKnob
                                label="Glue"
                                value={(fx.compressor.satDrive ?? 0) * 100}
                                min={0}
                                max={100}
                                defaultValue={8}
                                size={29}
                                accentColor={meta.accent}
                                formatValue={(v) => `${Math.round(v)}%`}
                                onChange={(v) =>
                                  commitFx((d) => {
                                    d.compressor.satDrive = v / 100;
                                  })
                                }
                              />
                              <RotaryKnob
                                label="Atk"
                                value={activeBand.attackMs}
                                min={1}
                                max={150}
                                defaultValue={12}
                                size={27}
                                accentColor={meta.accent}
                                formatValue={(v) => `${Math.round(v)}ms`}
                                onChange={(v) =>
                                  commitFx((d) => {
                                    const next = d.compressor.bands ?? createDefaultMultibandBands();
                                    next[selectedCompBand].attackMs = v;
                                    d.compressor.bands = next;
                                  })
                                }
                              />
                              <RotaryKnob
                                label="Rel"
                                value={activeBand.releaseMs}
                                min={20}
                                max={800}
                                defaultValue={130}
                                size={27}
                                accentColor={meta.accent}
                                formatValue={(v) => `${Math.round(v)}ms`}
                                onChange={(v) =>
                                  commitFx((d) => {
                                    const next = d.compressor.bands ?? createDefaultMultibandBands();
                                    next[selectedCompBand].releaseMs = v;
                                    d.compressor.bands = next;
                                  })
                                }
                              />
                              <RotaryKnob
                                label="Knee"
                                value={fx.compressor.kneeDb ?? 8}
                                min={0}
                                max={30}
                                defaultValue={8}
                                size={27}
                                accentColor={meta.accent}
                                formatValue={(v) => `${Math.round(v)}dB`}
                                onChange={(v) =>
                                  commitFx((d) => {
                                    d.compressor.kneeDb = v;
                                  })
                                }
                              />
                              <RotaryKnob
                                label="Out"
                                value={fx.compressor.makeupDb}
                                min={-6}
                                max={18}
                                defaultValue={2}
                                size={27}
                                accentColor={meta.accent}
                                formatValue={(v) => `${v >= 0 ? '+' : ''}${v.toFixed(1)}`}
                                onChange={(v) =>
                                  commitFx((d) => {
                                    d.compressor.makeupDb = v;
                                  })
                                }
                              />
                              <RotaryKnob
                                label="Mix"
                                value={fx.compressor.mix * 100}
                                min={0}
                                max={100}
                                defaultValue={100}
                                size={27}
                                accentColor={meta.accent}
                                formatValue={(v) => `${Math.round(v)}%`}
                                onChange={(v) =>
                                  commitFx((d) => {
                                    d.compressor.mix = v / 100;
                                  })
                                }
                              />
                            </div>
                          ) : (
                            <div className="grid grid-cols-6 gap-1 justify-items-center pt-1">
                              <RotaryKnob
                                label="Thresh"
                                value={fx.compressor.thresholdDb}
                                min={-48}
                                max={0}
                                defaultValue={-18}
                                size={30}
                                accentColor={meta.accent}
                                formatValue={(v) => `${Math.round(v)}dB`}
                                onChange={(v) => commitFx((d) => { d.compressor.thresholdDb = v; })}
                              />
                              <RotaryKnob
                                label="Ratio"
                                value={fx.compressor.ratio}
                                min={1}
                                max={20}
                                defaultValue={3.5}
                                size={30}
                                accentColor={meta.accent}
                                formatValue={(v) => `${v.toFixed(1)}:1`}
                                onChange={(v) => commitFx((d) => { d.compressor.ratio = v; })}
                              />
                              <RotaryKnob
                                label="Knee"
                                value={fx.compressor.kneeDb ?? 8}
                                min={0}
                                max={30}
                                defaultValue={8}
                                size={30}
                                accentColor={meta.accent}
                                formatValue={(v) => `${Math.round(v)}dB`}
                                onChange={(v) => commitFx((d) => { d.compressor.kneeDb = v; })}
                              />
                              <RotaryKnob
                                label="Atk"
                                value={fx.compressor.attackMs}
                                min={1}
                                max={150}
                                defaultValue={12}
                                size={30}
                                accentColor={meta.accent}
                                formatValue={(v) => `${Math.round(v)}ms`}
                                onChange={(v) => commitFx((d) => { d.compressor.attackMs = v; })}
                              />
                              <RotaryKnob
                                label="Rel"
                                value={fx.compressor.releaseMs}
                                min={20}
                                max={800}
                                defaultValue={140}
                                size={30}
                                accentColor={meta.accent}
                                formatValue={(v) => `${Math.round(v)}ms`}
                                onChange={(v) => commitFx((d) => { d.compressor.releaseMs = v; })}
                              />
                              <RotaryKnob
                                label="Mix"
                                value={fx.compressor.mix * 100}
                                min={0}
                                max={100}
                                defaultValue={100}
                                size={30}
                                accentColor={meta.accent}
                                formatValue={(v) => `${Math.round(v)}%`}
                                onChange={(v) => commitFx((d) => { d.compressor.mix = v / 100; })}
                              />
                            </div>
                          )}
                        </div>
                      );
                    })()}

                    {fxId === 'limiter' && (
                      <>
                        <svg viewBox="0 0 180 54" className="w-full h-14 rounded bg-[#111317] border border-[#2B303A]">
                          {(() => {
                            const ceilY = Math.max(4, Math.min(48, ((-fx.limiter.ceilingDb) / 12) * 40 + 5));
                            return (
                              <>
                                <line x1={0} y1={ceilY} x2={180} y2={ceilY} stroke="#EF4444" strokeDasharray="3 3" strokeWidth={1.2} />
                                <polyline
                                  points={`0,52 95,${ceilY} 180,${ceilY}`}
                                  fill="none"
                                  stroke="#FCA5A5"
                                  strokeWidth={2}
                                />
                              </>
                            );
                          })()}
                        </svg>
                        <div className="grid grid-cols-4 gap-1 justify-items-center">
                          <RotaryKnob
                            label="Gain"
                            value={fx.limiter.gainDb}
                            min={0}
                            max={18}
                            defaultValue={3}
                            size={35}
                            accentColor={meta.accent}
                            formatValue={(v) => `+${v.toFixed(1)}`}
                            onChange={(v) => commitFx((d) => { d.limiter.gainDb = v; })}
                          />
                          <RotaryKnob
                            label="Ceil"
                            value={fx.limiter.ceilingDb}
                            min={-12}
                            max={-0.1}
                            defaultValue={-0.8}
                            size={35}
                            accentColor={meta.accent}
                            formatValue={(v) => `${v.toFixed(1)}`}
                            onChange={(v) => commitFx((d) => { d.limiter.ceilingDb = v; })}
                          />
                          <RotaryKnob
                            label="Rel"
                            value={fx.limiter.releaseMs}
                            min={10}
                            max={400}
                            defaultValue={85}
                            size={35}
                            accentColor={meta.accent}
                            formatValue={(v) => `${Math.round(v)}ms`}
                            onChange={(v) => commitFx((d) => { d.limiter.releaseMs = v; })}
                          />
                          <RotaryKnob
                            label="Mix"
                            value={fx.limiter.mix * 100}
                            min={0}
                            max={100}
                            defaultValue={100}
                            size={35}
                            accentColor={meta.accent}
                            formatValue={(v) => `${Math.round(v)}%`}
                            onChange={(v) => commitFx((d) => { d.limiter.mix = v / 100; })}
                          />
                        </div>
                      </>
                    )}

                    {fxId === 'deesser' && (
                      <>
                        <div className="rounded bg-[#111317] border border-[#2B303A] px-2.5 py-2 flex flex-col justify-between h-14">
                          <div className="flex items-center justify-between text-[10px] text-[#8E96A4]">
                            <span>Split Focus</span>
                            <span className="font-mono text-[#E86BB8]">{(fx.deesser.freqHz / 1000).toFixed(1)} kHz</span>
                          </div>
                          <div className="h-2 rounded-full bg-[#1E232D] overflow-hidden relative">
                            <div
                              className="h-full bg-[#E86BB8]"
                              style={{
                                marginLeft: `${((fx.deesser.freqHz - 2500) / 9500) * 70}%`,
                                width: `${Math.max(12, 32 / fx.deesser.q)}%`,
                                opacity: 0.35 + fx.deesser.amount * 0.65,
                              }}
                            />
                          </div>
                        </div>
                        <div className="grid grid-cols-4 gap-1 justify-items-center">
                          <RotaryKnob
                            label="Freq"
                            value={fx.deesser.freqHz}
                            min={2500}
                            max={12000}
                            defaultValue={6500}
                            logarithmic
                            size={35}
                            accentColor={meta.accent}
                            onChange={(v) => commitFx((d) => { d.deesser.freqHz = Math.round(v); })}
                          />
                          <RotaryKnob
                            label="Thresh"
                            value={fx.deesser.thresholdDb}
                            min={-45}
                            max={0}
                            defaultValue={-22}
                            size={35}
                            accentColor={meta.accent}
                            formatValue={(v) => `${Math.round(v)}dB`}
                            onChange={(v) => commitFx((d) => { d.deesser.thresholdDb = v; })}
                          />
                          <RotaryKnob
                            label="Amount"
                            value={fx.deesser.amount * 100}
                            min={0}
                            max={100}
                            defaultValue={65}
                            size={35}
                            accentColor={meta.accent}
                            formatValue={(v) => `${Math.round(v)}%`}
                            onChange={(v) => commitFx((d) => { d.deesser.amount = v / 100; })}
                          />
                          <RotaryKnob
                            label="Width Q"
                            value={fx.deesser.q}
                            min={0.6}
                            max={4}
                            defaultValue={1.8}
                            size={35}
                            accentColor={meta.accent}
                            onChange={(v) => commitFx((d) => { d.deesser.q = v; })}
                          />
                        </div>
                      </>
                    )}

                    {fxId === 'distortion' && (
                      <div className="flex flex-col gap-1.5">
                        <div className="grid grid-cols-6 gap-0.5">
                          {DIST_MODES.map((m) => (
                            <button
                              key={m.id}
                              type="button"
                              onClick={() => commitFx((d) => { d.distortion.mode = m.id; })}
                              className={`h-5 rounded text-[9px] font-medium transition-colors ${
                                fx.distortion.mode === m.id
                                  ? 'bg-[#F97316] text-[#111317] font-semibold'
                                  : 'bg-[#111317] text-[#8E96A4] hover:text-[#ECEEF2]'
                              }`}
                            >
                              {m.label}
                            </button>
                          ))}
                        </div>
                        <DistortionVisualizer
                          trackId={track.id}
                          source="trackFx"
                          enabled={!isBypassed}
                          mode={fx.distortion.mode}
                          drive={fx.distortion.drive}
                          bitCrush={fx.distortion.bitCrush ?? 0}
                          downsample={fx.distortion.downsample ?? 0}
                          mix={fx.distortion.mix}
                          accentColor={meta.accent}
                          height={76}
                          onChangeDriveAndCrush={(drv, crush) =>
                            commitFx((d) => {
                              d.distortion.drive = drv;
                              d.distortion.bitCrush = crush;
                            })
                          }
                        />
                        <div className="grid grid-cols-5 gap-1 justify-items-center pt-0.5">
                          <RotaryKnob
                            label="Drive"
                            value={fx.distortion.drive * 100}
                            min={0}
                            max={100}
                            defaultValue={35}
                            size={30}
                            accentColor={meta.accent}
                            formatValue={(v) => `${Math.round(v)}%`}
                            onChange={(v) => commitFx((d) => { d.distortion.drive = v / 100; })}
                          />
                          <RotaryKnob
                            label="Crush"
                            value={(fx.distortion.bitCrush ?? 0) * 100}
                            min={0}
                            max={100}
                            defaultValue={0}
                            size={30}
                            accentColor={meta.accent}
                            formatValue={(v) => `${Math.round(16 - (v / 100) * 14)}b`}
                            onChange={(v) => commitFx((d) => { d.distortion.bitCrush = v / 100; })}
                          />
                          <RotaryKnob
                            label="Down"
                            value={(fx.distortion.downsample ?? 0) * 100}
                            min={0}
                            max={100}
                            defaultValue={0}
                            size={30}
                            accentColor={meta.accent}
                            formatValue={(v) => `${Math.round(v)}%`}
                            onChange={(v) => commitFx((d) => { d.distortion.downsample = v / 100; })}
                          />
                          <RotaryKnob
                            label="Tone"
                            value={fx.distortion.toneHz}
                            min={400}
                            max={16000}
                            defaultValue={9500}
                            logarithmic
                            size={30}
                            accentColor={meta.accent}
                            onChange={(v) => commitFx((d) => { d.distortion.toneHz = Math.round(v); })}
                          />
                          <RotaryKnob
                            label="Mix"
                            value={fx.distortion.mix * 100}
                            min={0}
                            max={100}
                            defaultValue={45}
                            size={30}
                            accentColor={meta.accent}
                            formatValue={(v) => `${Math.round(v)}%`}
                            onChange={(v) => commitFx((d) => { d.distortion.mix = v / 100; })}
                          />
                        </div>
                      </div>
                    )}

                    {fxId === 'chorus' && (
                      <>
                        <div className="flex items-center gap-1">
                          {([2, 4] as const).map((vCount) => (
                            <button
                              key={vCount}
                              type="button"
                              onClick={() => commitFx((d) => { d.chorus.voices = vCount; })}
                              className={`flex-1 h-5 rounded text-[10px] font-medium ${
                                fx.chorus.voices === vCount
                                  ? 'bg-[#38BDF8] text-[#111317] font-semibold'
                                  : 'bg-[#111317] text-[#8E96A4]'
                              }`}
                            >
                              {vCount} Voices
                            </button>
                          ))}
                        </div>
                        <div className="grid grid-cols-3 gap-1 justify-items-center">
                          <RotaryKnob
                            label="Rate"
                            value={fx.chorus.rateHz}
                            min={0.05}
                            max={6}
                            defaultValue={0.75}
                            size={34}
                            accentColor={meta.accent}
                            formatValue={(v) => `${v.toFixed(1)}Hz`}
                            onChange={(v) => commitFx((d) => { d.chorus.rateHz = v; })}
                          />
                          <RotaryKnob
                            label="Depth"
                            value={fx.chorus.depth * 100}
                            min={0}
                            max={100}
                            defaultValue={48}
                            size={34}
                            accentColor={meta.accent}
                            formatValue={(v) => `${Math.round(v)}%`}
                            onChange={(v) => commitFx((d) => { d.chorus.depth = v / 100; })}
                          />
                          <RotaryKnob
                            label="Delay"
                            value={fx.chorus.delayMs}
                            min={1}
                            max={25}
                            defaultValue={8}
                            size={34}
                            accentColor={meta.accent}
                            formatValue={(v) => `${v.toFixed(0)}ms`}
                            onChange={(v) => commitFx((d) => { d.chorus.delayMs = v; })}
                          />
                          <RotaryKnob
                            label="Feedback"
                            value={fx.chorus.feedback * 100}
                            min={0}
                            max={75}
                            defaultValue={16}
                            size={32}
                            accentColor={meta.accent}
                            formatValue={(v) => `${Math.round(v)}%`}
                            onChange={(v) => commitFx((d) => { d.chorus.feedback = v / 100; })}
                          />
                          <RotaryKnob
                            label="Mix"
                            value={fx.chorus.mix * 100}
                            min={0}
                            max={100}
                            defaultValue={42}
                            size={32}
                            accentColor={meta.accent}
                            formatValue={(v) => `${Math.round(v)}%`}
                            onChange={(v) => commitFx((d) => { d.chorus.mix = v / 100; })}
                          />
                        </div>
                      </>
                    )}

                    {fxId === 'phaser' && (
                      <>
                        <div className="flex items-center gap-1">
                          {([4, 6] as const).map((st) => (
                            <button
                              key={st}
                              type="button"
                              onClick={() => commitFx((d) => { d.phaser.stages = st; })}
                              className={`flex-1 h-5 rounded text-[10px] font-medium ${
                                fx.phaser.stages === st
                                  ? 'bg-[#A76FF0] text-[#111317] font-semibold'
                                  : 'bg-[#111317] text-[#8E96A4]'
                              }`}
                            >
                              {st} Stages
                            </button>
                          ))}
                        </div>
                        <div className="grid grid-cols-3 gap-1 justify-items-center">
                          <RotaryKnob
                            label="Rate"
                            value={fx.phaser.rateHz}
                            min={0.05}
                            max={6}
                            defaultValue={0.55}
                            size={34}
                            accentColor={meta.accent}
                            formatValue={(v) => `${v.toFixed(1)}Hz`}
                            onChange={(v) => commitFx((d) => { d.phaser.rateHz = v; })}
                          />
                          <RotaryKnob
                            label="Depth"
                            value={fx.phaser.depth * 100}
                            min={0}
                            max={100}
                            defaultValue={55}
                            size={34}
                            accentColor={meta.accent}
                            formatValue={(v) => `${Math.round(v)}%`}
                            onChange={(v) => commitFx((d) => { d.phaser.depth = v / 100; })}
                          />
                          <RotaryKnob
                            label="Center"
                            value={fx.phaser.centerHz}
                            min={120}
                            max={3600}
                            defaultValue={950}
                            logarithmic
                            size={34}
                            accentColor={meta.accent}
                            onChange={(v) => commitFx((d) => { d.phaser.centerHz = Math.round(v); })}
                          />
                          <RotaryKnob
                            label="Feedback"
                            value={fx.phaser.feedback * 100}
                            min={0}
                            max={85}
                            defaultValue={38}
                            size={32}
                            accentColor={meta.accent}
                            formatValue={(v) => `${Math.round(v)}%`}
                            onChange={(v) => commitFx((d) => { d.phaser.feedback = v / 100; })}
                          />
                          <RotaryKnob
                            label="Mix"
                            value={fx.phaser.mix * 100}
                            min={0}
                            max={100}
                            defaultValue={48}
                            size={32}
                            accentColor={meta.accent}
                            formatValue={(v) => `${Math.round(v)}%`}
                            onChange={(v) => commitFx((d) => { d.phaser.mix = v / 100; })}
                          />
                        </div>
                      </>
                    )}

                    {fxId === 'reverb' && (
                      <>
                        <svg viewBox="0 0 180 46" className="w-full h-12 rounded bg-[#111317] border border-[#2B303A]">
                          {(() => {
                            const tailX = 24 + (fx.reverb.decaySec / 6) * 145;
                            const dampY = 10 + fx.reverb.damping * 24;
                            const preX = Math.max(8, (fx.reverb.preDelayMs / 120) * 32);
                            const d = `M ${preX.toFixed(1)},42 L ${(preX + 6).toFixed(1)},8 Q ${((preX + tailX) * 0.48).toFixed(1)},${dampY.toFixed(1)} ${tailX.toFixed(1)},42 Z`;
                            return <path d={d} fill="rgba(168, 85, 247, 0.32)" stroke="#A855F7" strokeWidth={1.6} />;
                          })()}
                        </svg>
                        <div className="grid grid-cols-3 gap-1 justify-items-center">
                          <RotaryKnob
                            label="Size"
                            value={fx.reverb.size * 100}
                            min={10}
                            max={100}
                            defaultValue={56}
                            size={34}
                            accentColor={meta.accent}
                            formatValue={(v) => `${Math.round(v)}%`}
                            onChange={(v) => commitFx((d) => { d.reverb.size = v / 100; })}
                          />
                          <RotaryKnob
                            label="Decay"
                            value={fx.reverb.decaySec}
                            min={0.2}
                            max={6}
                            defaultValue={2.1}
                            size={34}
                            accentColor={meta.accent}
                            formatValue={(v) => `${v.toFixed(1)}s`}
                            onChange={(v) => commitFx((d) => { d.reverb.decaySec = v; })}
                          />
                          <RotaryKnob
                            label="Damp"
                            value={fx.reverb.damping * 100}
                            min={0}
                            max={100}
                            defaultValue={42}
                            size={34}
                            accentColor={meta.accent}
                            formatValue={(v) => `${Math.round(v)}%`}
                            onChange={(v) => commitFx((d) => { d.reverb.damping = v / 100; })}
                          />
                          <RotaryKnob
                            label="LowCut"
                            value={fx.reverb.lowCutHz}
                            min={20}
                            max={800}
                            defaultValue={140}
                            logarithmic
                            size={32}
                            accentColor={meta.accent}
                            onChange={(v) => commitFx((d) => { d.reverb.lowCutHz = Math.round(v); })}
                          />
                          <RotaryKnob
                            label="PreDly"
                            value={fx.reverb.preDelayMs}
                            min={0}
                            max={120}
                            defaultValue={18}
                            size={32}
                            accentColor={meta.accent}
                            formatValue={(v) => `${Math.round(v)}ms`}
                            onChange={(v) => commitFx((d) => { d.reverb.preDelayMs = v; })}
                          />
                          <RotaryKnob
                            label="Mix"
                            value={fx.reverb.mix * 100}
                            min={0}
                            max={100}
                            defaultValue={28}
                            size={32}
                            accentColor={meta.accent}
                            formatValue={(v) => `${Math.round(v)}%`}
                            onChange={(v) => commitFx((d) => { d.reverb.mix = v / 100; })}
                          />
                        </div>
                      </>
                    )}

                    {fxId === 'delay' && (
                      <>
                        <div className="flex items-center justify-between gap-1">
                          <select
                            value={fx.delay.tempo}
                            onChange={(e) => commitFx((d) => { d.delay.tempo = e.target.value as DompicLfoTempo; })}
                            className="h-6 px-2 rounded bg-[#111317] border border-[#2B303A] text-[11px] font-mono text-[#ECEEF2]"
                          >
                            {DELAY_TEMPOS.map((t) => (
                              <option key={t} value={t}>{t}</option>
                            ))}
                          </select>
                          <button
                            type="button"
                            onClick={() => commitFx((d) => { d.delay.pingPong = !d.delay.pingPong; })}
                            className={`h-6 px-2.5 rounded text-[10px] font-semibold ${
                              fx.delay.pingPong
                                ? 'bg-[#34D399] text-[#111317]'
                                : 'bg-[#111317] text-[#8E96A4]'
                            }`}
                          >
                            Ping-Pong
                          </button>
                        </div>
                        <div className="grid grid-cols-3 gap-2 justify-items-center">
                          <RotaryKnob
                            label="Feedback"
                            value={fx.delay.feedback * 100}
                            min={0}
                            max={88}
                            defaultValue={36}
                            size={38}
                            accentColor={meta.accent}
                            formatValue={(v) => `${Math.round(v)}%`}
                            onChange={(v) => commitFx((d) => { d.delay.feedback = v / 100; })}
                          />
                          <RotaryKnob
                            label="Cutoff"
                            value={fx.delay.cutoffHz}
                            min={300}
                            max={14000}
                            defaultValue={4600}
                            logarithmic
                            size={38}
                            accentColor={meta.accent}
                            onChange={(v) => commitFx((d) => { d.delay.cutoffHz = Math.round(v); })}
                          />
                          <RotaryKnob
                            label="Mix"
                            value={fx.delay.mix * 100}
                            min={0}
                            max={100}
                            defaultValue={24}
                            size={38}
                            accentColor={meta.accent}
                            formatValue={(v) => `${Math.round(v)}%`}
                            onChange={(v) => commitFx((d) => { d.delay.mix = v / 100; })}
                          />
                        </div>
                      </>
                    )}

                    {fxId === 'width' && (
                      <>
                        <div className="rounded bg-[#111317] border border-[#2B303A] px-2.5 py-2 flex flex-col justify-between h-14">
                          <div className="flex items-center justify-between text-[10px] text-[#8E96A4]">
                            <span>Stereo Field</span>
                            <span className="font-mono text-[#60A5FA]">{Math.round(fx.width.widthPct)}%</span>
                          </div>
                          <div className="h-2 rounded-full bg-[#1E232D] flex items-center justify-center">
                            <div
                              className="h-full rounded-full bg-[#60A5FA] transition-all"
                              style={{ width: `${Math.max(8, Math.min(100, fx.width.widthPct / 2))}%` }}
                            />
                          </div>
                        </div>
                        <div className="grid grid-cols-2 gap-2 justify-items-center">
                          <RotaryKnob
                            label="Width"
                            value={fx.width.widthPct}
                            min={0}
                            max={200}
                            defaultValue={120}
                            size={40}
                            accentColor={meta.accent}
                            formatValue={(v) => `${Math.round(v)}%`}
                            onChange={(v) => commitFx((d) => { d.width.widthPct = v; })}
                          />
                          <RotaryKnob
                            label="Bass Mono"
                            value={fx.width.bassMonoHz}
                            min={20}
                            max={300}
                            defaultValue={110}
                            size={40}
                            accentColor={meta.accent}
                            formatValue={(v) => `${Math.round(v)}Hz`}
                            onChange={(v) => commitFx((d) => { d.width.bassMonoHz = Math.round(v); })}
                          />
                        </div>
                      </>
                    )}

                    {fxId === 'filter' && (
                      <>
                        <div className="grid grid-cols-3 gap-1">
                          {FILTER_MODES.map((m) => (
                            <button
                              key={m.id}
                              type="button"
                              onClick={() => commitFx((d) => { d.filter.mode = m.id; })}
                              className={`h-5 rounded text-[10px] font-semibold ${
                                fx.filter.mode === m.id
                                  ? 'bg-[#FBBF24] text-[#111317]'
                                  : 'bg-[#111317] text-[#8E96A4]'
                              }`}
                            >
                              {m.label}
                            </button>
                          ))}
                        </div>
                        <div className="grid grid-cols-3 gap-2 justify-items-center">
                          <RotaryKnob
                            label="Cutoff"
                            value={fx.filter.cutoffHz}
                            min={40}
                            max={18000}
                            defaultValue={8500}
                            logarithmic
                            size={38}
                            accentColor={meta.accent}
                            onChange={(v) => commitFx((d) => { d.filter.cutoffHz = Math.round(v); })}
                          />
                          <RotaryKnob
                            label="Res"
                            value={fx.filter.q}
                            min={0.4}
                            max={12}
                            defaultValue={1.1}
                            size={38}
                            accentColor={meta.accent}
                            onChange={(v) => commitFx((d) => { d.filter.q = v; })}
                          />
                          <RotaryKnob
                            label="Mix"
                            value={fx.filter.mix * 100}
                            min={0}
                            max={100}
                            defaultValue={100}
                            size={38}
                            accentColor={meta.accent}
                            formatValue={(v) => `${Math.round(v)}%`}
                            onChange={(v) => commitFx((d) => { d.filter.mix = v / 100; })}
                          />
                        </div>
                      </>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Desktop DompicStudio > Effects Folder Setup Modal */}
        {folderSetupOpen && (
          <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
            <div className="w-full max-w-md rounded-xl bg-[#181B21] border border-[#2B303A] shadow-2xl p-5 space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-lg bg-[#E88D3F]/15 border border-[#E88D3F]/40 flex items-center justify-center">
                    <FolderOpen className="w-4 h-4 text-[#E88D3F]" />
                  </div>
                  <div>
                    <h3 className="text-sm font-semibold text-[#ECEEF2]">
                      Set up DompicStudio Folder
                    </h3>
                    <p className="text-[11px] text-[#8E96A4]">
                      Effects presets save to <span className="font-mono text-[#ECEEF2]">DompicStudio &gt; Effects</span>
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setFolderSetupOpen(false)}
                  className="text-[#8E96A4] hover:text-[#ECEEF2]"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {folderError && (
                <div className="p-2.5 rounded bg-[#EF4444]/10 border border-[#EF4444]/30 text-xs text-[#FCA5A5]">
                  {folderError}
                </div>
              )}

              <div className="flex items-center justify-end gap-2">
                {libraryStatus?.suggestedParentDir && (
                  <button
                    type="button"
                    disabled={folderBusy}
                    onClick={() => void handleQuickCreateDocuments()}
                    className="h-8 px-3 rounded bg-[#232834] hover:bg-[#2C3342] text-xs font-medium text-[#ECEEF2] disabled:opacity-50"
                  >
                    Create in Documents
                  </button>
                )}
                <button
                  type="button"
                  disabled={folderBusy}
                  onClick={() => void handleChooseDompicFolder()}
                  className="h-8 px-3.5 rounded bg-[#E88D3F] hover:brightness-110 text-xs font-semibold text-[#111317] disabled:opacity-50"
                >
                  {folderBusy ? 'Saving...' : 'Choose Folder on PC'}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </DompicWaveUiProvider>
  );
};
