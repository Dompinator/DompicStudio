import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  FolderOpen,
  GripVertical,
  Plus,
  Save,
  Trash2,
  X,
} from 'lucide-react';
import {
  CustomWavetableDef,
  DOMPIC_WAVE_PRESETS,
  DompicFilterParams,
  DompicFxParams,
  DompicLfoParams,
  DompicModRoute,
  DompicModSourceId,
  DompicModTargetId,
  DompicOscParams,
  DompicWaveParams,
  DompicWavePresetDef,
  MOD_SOURCE_META,
  MOD_TARGET_LABELS,
  Track,
  cloneDompicWaveParams,
  getTrackDompicWaveParams,
} from '../../types/daw';
import { audioEngine } from '../../audio/audioEngine';
import { createId } from '../../utils/music';
import {
  DompicLibraryStatus,
  deleteUserWavePreset,
  deleteUserWavetable,
  getDompicLibraryStatus,
  listUserWavePresets,
  listUserWavetables,
  pickDompicFolderOnPc,
  saveUserWavePreset,
  saveUserWavetable,
  setDompicLibraryRoot,
} from '../../services/dompicWaveLibrary';
import { PlayablePiano } from '../PlayablePiano';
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
  onClose: () => void;
  onUpdateParams: (trackId: string, next: DompicWaveParams) => void;
  onNoteOn: (track: Track, pitch: number, velocity: number) => void;
  onNoteOff: (track: Track, pitch: number) => void;
}

type SynthTab = 'voice' | 'effects' | 'matrix';

export const DompicWaveModal: React.FC<DompicWaveModalProps> = ({
  isOpen,
  track,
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
  const scopeCanvasRef = useRef<HTMLCanvasElement>(null);
  const [meterLevel, setMeterLevel] = useState(0);

  // Presets, Wavetables & Desktop DompicStudio Folder State
  const [libraryStatus, setLibraryStatus] = useState<DompicLibraryStatus | null>(null);
  const [showFolderPrompt, setShowFolderPrompt] = useState(false);
  const [userPresets, setUserPresets] = useState<DompicWavePresetDef[]>([]);
  const [userWavetables, setUserWavetables] = useState<CustomWavetableDef[]>([]);
  const [showSavePreset, setShowSavePreset] = useState(false);
  const [savePresetDraft, setSavePresetDraft] = useState('');
  const [editingWaveOscIdx, setEditingWaveOscIdx] = useState<0 | 1 | 2 | null>(null);
  const [pendingActionAfterFolder, setPendingActionAfterFolder] = useState<'savePreset' | null>(null);

  const refreshLibrary = async () => {
    const [status, presets, wavetables] = await Promise.all([
      getDompicLibraryStatus(),
      listUserWavePresets(),
      listUserWavetables(),
    ]);
    setLibraryStatus(status);
    setUserPresets(presets);
    setUserWavetables(wavetables);
    if (status.isDesktop && !status.configured) {
      setShowFolderPrompt(true);
    }
  };

  useEffect(() => {
    if (!isOpen) return;
    void refreshLibrary();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (editingWaveOscIdx !== null) setEditingWaveOscIdx(null);
        else if (showFolderPrompt) setShowFolderPrompt(false);
        else if (showSavePreset) setShowSavePreset(false);
        else onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose, editingWaveOscIdx, showFolderPrompt, showSavePreset]);

  // Real-time oscilloscope & stereo level meter polling (RED trace on blueish well)
  useEffect(() => {
    if (!isOpen || !track) return;
    let rafId = 0;
    const dataArray = new Uint8Array(128);

    const draw = () => {
      const analyser = audioEngine.getDompicWaveAnalyser(track.id);
      const canvas = scopeCanvasRef.current;
      if (canvas) {
        const ctx = canvas.getContext('2d');
        if (ctx) {
          const w = canvas.width;
          const h = canvas.height;
          ctx.clearRect(0, 0, w, h);
          ctx.fillStyle = '#090F1D';
          ctx.fillRect(0, 0, w, h);
          ctx.strokeStyle = '#1E2D45';
          ctx.beginPath();
          ctx.moveTo(0, h / 2);
          ctx.lineTo(w, h / 2);
          ctx.stroke();

          if (analyser) {
            analyser.getByteTimeDomainData(dataArray);
            let peak = 0;
            ctx.strokeStyle = '#EF4444';
            ctx.lineWidth = 1.6;
            ctx.beginPath();
            for (let i = 0; i < dataArray.length; i++) {
              const v = (dataArray[i] - 128) / 128;
              peak = Math.max(peak, Math.abs(v));
              const x = (i / (dataArray.length - 1)) * w;
              const y = h / 2 - v * (h * 0.44);
              if (i === 0) ctx.moveTo(x, y);
              else ctx.lineTo(x, y);
            }
            ctx.stroke();
            setMeterLevel((prev) => Math.max(peak, prev * 0.86));
          } else {
            setMeterLevel((prev) => (prev > 0.01 ? prev * 0.8 : 0));
          }
        }
      }
      rafId = window.requestAnimationFrame(draw);
    };

    rafId = window.requestAnimationFrame(draw);
    return () => window.cancelAnimationFrame(rafId);
  }, [isOpen, track?.id]);

  const params = useMemo(
    () => (track ? getTrackDompicWaveParams(track) : null),
    [track]
  );

  const allPresets = useMemo(
    () => [...DOMPIC_WAVE_PRESETS, ...userPresets],
    [userPresets]
  );

  if (!isOpen || !track || !params) return null;

  const commit = (updater: (cur: DompicWaveParams) => DompicWaveParams) => {
    onUpdateParams(track.id, updater(params));
  };

  const updateOsc = (idx: 0 | 1 | 2, patch: Partial<DompicOscParams>) => {
    commit((cur) => {
      const nextOsc = [...cur.oscillators] as DompicWaveParams['oscillators'];
      nextOsc[idx] = { ...nextOsc[idx], ...patch };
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

  const updateLfo = (idx: 0 | 1 | 2 | 3, patch: Partial<DompicLfoParams>) => {
    commit((cur) => {
      const nextLfos = [...cur.lfos] as DompicWaveParams['lfos'];
      nextLfos[idx] = { ...nextLfos[idx], ...patch };
      return { ...cur, lfos: nextLfos };
    });
  };

  const updateFx = (patch: Partial<DompicFxParams>) => {
    commit((cur) => ({ ...cur, fx: { ...cur.fx, ...patch } }));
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

  const isCurrentUserPreset = userPresets.some((p) => p.name === params.presetName);

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-2.5"
      role="dialog"
      aria-modal="true"
      aria-label="DompicWAVE Wavetable Synthesizer"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-[min(1180px,97vw)] h-[min(740px,93vh)] rounded-xl bg-[#0F172A] border border-[#24344D] shadow-2xl flex flex-col overflow-hidden select-none relative">
        {/* Top Bar: Logo | VOICE · EFFECTS · MATRIX | < Preset > Save Folder | Master + Scope + Close */}
        <header className="h-11 shrink-0 px-3 bg-[#0B1220] border-b border-[#1E2D45] flex items-center justify-between gap-3">
          <div className="flex items-center gap-4">
            <div className="flex items-center gap-2 shrink-0">
              <svg width="24" height="24" viewBox="0 0 28 28" aria-hidden="true">
                <defs>
                  <linearGradient id="dpwLogoGradRed" x1="0%" y1="0%" x2="100%" y2="100%">
                    <stop offset="0%" stopColor="#EF4444" />
                    <stop offset="100%" stopColor="#F87171" />
                  </linearGradient>
                </defs>
                <path
                  d="M4 7 L14 23 L24 7 L19 7 L14 15.5 L9 7 Z"
                  fill="url(#dpwLogoGradRed)"
                />
                <path d="M9 12 L14 20 L19 12" fill="none" stroke="#F8FAFC" strokeWidth="1.2" opacity="0.55" />
              </svg>
              <span className="text-xs font-bold tracking-wide text-[#F1F5F9] whitespace-nowrap">
                Dompic<span className="text-[#EF4444]">WAVE</span>
              </span>
            </div>

            <nav className="flex items-center gap-1">
              {(['voice', 'effects', 'matrix'] as SynthTab[]).map((tab) => {
                const active = activeTab === tab;
                return (
                  <button
                    key={tab}
                    type="button"
                    onClick={() => setActiveTab(tab)}
                    className={`px-3 py-1.5 text-xs font-bold tracking-wider uppercase rounded transition-colors whitespace-nowrap ${
                      active
                        ? 'text-[#F87171] bg-[#192338] border-b-2 border-[#EF4444]'
                        : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                    }`}
                  >
                    {tab}
                    {tab === 'matrix' && params.mods.length > 0 ? ` (${params.mods.length})` : ''}
                  </button>
                );
              })}
            </nav>
          </div>

          {/* Center Preset Switcher + Save / Delete / DompicStudio Folder */}
          <div className="flex items-center gap-1.5">
            <div className="flex items-center gap-1 bg-[#090F1D] border border-[#1E2D45] rounded-md px-1.5 h-7 min-w-[210px] max-w-[260px]">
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
              className="h-7 px-2.5 rounded bg-[#EF4444] text-white text-[11px] font-bold hover:bg-[#DC2626] flex items-center gap-1 transition-colors"
              title="Save preset to DompicStudio > DompicWave > Presets"
            >
              <Save className="w-3 h-3" />
              <span>Save</span>
            </button>

            {isCurrentUserPreset && (
              <button
                type="button"
                onClick={async () => {
                  await deleteUserWavePreset(params.presetName);
                  await refreshLibrary();
                }}
                className="h-7 w-7 rounded bg-[#152036] border border-[#243552] text-[#94A3B8] hover:text-[#FCA5A5] flex items-center justify-center"
                title={`Delete saved preset "${params.presetName}"`}
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            )}

            {libraryStatus?.isDesktop && (
              <button
                type="button"
                onClick={() => setShowFolderPrompt(true)}
                className="h-7 w-7 rounded bg-[#152036] border border-[#243552] text-[#94A3B8] hover:text-white flex items-center justify-center"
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

          {/* Right Master Slider + Live Oscilloscope + Close */}
          <div className="flex items-center gap-3 shrink-0">
            <label className="flex items-center gap-2 text-[10px] font-semibold text-[#94A3B8]">
              <span>OUT</span>
              <input
                type="range"
                min={0.05}
                max={1}
                step={0.01}
                value={params.masterGain}
                onChange={(e) => commit((cur) => ({ ...cur, masterGain: Number(e.target.value) }))}
                className="studio-slider w-20 accent-[#EF4444]"
              />
            </label>

            <canvas
              ref={scopeCanvasRef}
              width={116}
              height={26}
              className="rounded border border-[#1E2D45] bg-[#090F1D]"
              title="Live output oscilloscope"
            />

            <button
              type="button"
              onClick={onClose}
              className="w-7 h-7 rounded bg-[#152036] border border-[#243552] text-[#94A3B8] hover:text-white hover:bg-[#1E2D4A] flex items-center justify-center transition-colors"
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
            className="px-4 py-2 bg-[#111C33] border-b border-[#243552] flex items-center justify-between gap-3 shrink-0"
          >
            <div className="flex items-center gap-2 text-xs text-[#CBD5E1]">
              <Save className="w-3.5 h-3.5 text-[#EF4444]" />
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
                className="h-7 w-52 bg-[#090F1D] border border-[#243552] rounded px-2 text-xs text-white focus:outline-none focus:border-[#EF4444]"
              />
              <button
                type="submit"
                className="h-7 px-3 rounded bg-[#EF4444] text-white text-xs font-bold hover:bg-[#DC2626]"
              >
                Save Preset
              </button>
              <button
                type="button"
                onClick={() => setShowSavePreset(false)}
                className="h-7 px-2.5 rounded bg-[#152036] border border-[#243552] text-xs text-[#94A3B8] hover:text-white"
              >
                Cancel
              </button>
            </div>
          </form>
        )}

        {/* Main Workspace Body */}
        <div className="flex-1 min-h-0 flex overflow-hidden">
          {/* Far-Left Macros & Output Meter Column (Blueish surface + RED knobs) */}
          <aside className="w-[92px] shrink-0 bg-[#10192B] border-r border-[#1E2D45] p-1.5 flex flex-col justify-between gap-1.5">
            <div className="flex flex-col gap-1.5">
              {params.macros.map((macro, idx) => (
                <div
                  key={macro.id}
                  draggable
                  onDragStart={(e) => {
                    e.dataTransfer.setData('text/dompic-mod', macro.id);
                    setDraggingModSource(macro.id);
                  }}
                  onDragEnd={() => setDraggingModSource(null)}
                  className="rounded border border-[#243552] bg-[#152036] px-1 py-1.5 flex flex-col items-center gap-1 relative group"
                  title="Turn knob or drag Macro handle onto any target knob"
                >
                  <GripVertical className="w-3 h-3 text-[#64748B] group-hover:text-[#F87171] absolute top-1 right-1 cursor-grab" />
                  <RotaryKnob
                    label=""
                    value={macro.value}
                    min={0}
                    max={1}
                    defaultValue={0}
                    size={36}
                    accentColor="#EF4444"
                    formatValue={(v) => `${Math.round(v * 100)}%`}
                    onChange={(val) =>
                      commit((cur) => {
                        const nextMacros = [...cur.macros] as DompicWaveParams['macros'];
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
                            const nextMacros = [...cur.macros] as DompicWaveParams['macros'];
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
                      className="w-full bg-[#090F1D] border border-[#EF4444] rounded px-1 text-[9px] text-center text-white focus:outline-none"
                    />
                  ) : (
                    <button
                      type="button"
                      onDoubleClick={() => {
                        setEditingMacroIdx(idx);
                        setMacroDraft(macro.name);
                      }}
                      className="text-[9px] font-bold tracking-wider text-[#CBD5E1] hover:text-[#F87171] truncate max-w-full"
                      title="Double-click to rename macro"
                    >
                      {macro.name}
                    </button>
                  )}
                </div>
              ))}
            </div>

            {/* Bend Range & Stereo Output Level Meter (Red/Yellow gradient) */}
            <div className="flex flex-col gap-1.5">
              <div className="rounded border border-[#243552] bg-[#152036] px-1.5 py-1 text-center">
                <div className="text-[8px] font-bold text-[#94A3B8] tracking-wider">BEND RANGE</div>
                <div className="text-[10px] font-mono text-[#F1F5F9] tabular-nums">
                  ±{params.bendRange} st
                </div>
              </div>

              <div className="h-14 rounded border border-[#243552] bg-[#090F1D] p-1.5 flex items-end justify-center gap-1.5">
                {[0, 1].map((ch) => {
                  const pct = Math.min(100, Math.round(meterLevel * (ch === 0 ? 145 : 138)));
                  return (
                    <div
                      key={ch}
                      className="w-3 h-full rounded-sm bg-[#152036] overflow-hidden flex flex-col justify-end"
                    >
                      <div
                        className="w-full transition-all duration-75 bg-gradient-to-t from-[#DC2626] via-[#EF4444] to-[#FACC15]"
                        style={{ height: `${pct}%` }}
                      />
                    </div>
                  );
                })}
              </div>
            </div>
          </aside>

          {/* Main Tab Content */}
          {activeTab === 'voice' ? (
            <div className="flex-1 min-w-0 p-2 grid grid-cols-[1.35fr_1fr] gap-2 overflow-hidden">
              {/* Center-Left: OSC 1, 2, 3 + FILTER 1, 2 */}
              <div className="flex flex-col gap-1.5 min-h-0">
                <div className="grid grid-rows-3 gap-1.5 flex-1 min-h-0">
                  <OscillatorCard
                    index={0}
                    osc={params.oscillators[0]}
                    mods={params.mods}
                    userWavetables={userWavetables}
                    draggingModSource={draggingModSource}
                    onChange={(p) => updateOsc(0, p)}
                    onOpenWaveEditor={setEditingWaveOscIdx}
                    onDropModSource={handleDropModSource}
                    onRemoveMod={handleRemoveMod}
                  />
                  <OscillatorCard
                    index={1}
                    osc={params.oscillators[1]}
                    mods={params.mods}
                    userWavetables={userWavetables}
                    draggingModSource={draggingModSource}
                    onChange={(p) => updateOsc(1, p)}
                    onOpenWaveEditor={setEditingWaveOscIdx}
                    onDropModSource={handleDropModSource}
                    onRemoveMod={handleRemoveMod}
                  />
                  <OscillatorCard
                    index={2}
                    osc={params.oscillators[2]}
                    mods={params.mods}
                    userWavetables={userWavetables}
                    draggingModSource={draggingModSource}
                    onChange={(p) => updateOsc(2, p)}
                    onOpenWaveEditor={setEditingWaveOscIdx}
                    onDropModSource={handleDropModSource}
                    onRemoveMod={handleRemoveMod}
                  />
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

              {/* Right: ENV 1 (Red) + LFO 1..4 (Red) + Voice Globals (Red) */}
              <div className="flex flex-col gap-1.5 min-h-0">
                <EnvelopePanel
                  env={params.env1}
                  onChange={(patch) =>
                    commit((cur) => ({ ...cur, env1: { ...cur.env1, ...patch } }))
                  }
                  onStartModDrag={setDraggingModSource}
                  onEndModDrag={() => setDraggingModSource(null)}
                />

                <LfoPanel
                  lfos={params.lfos}
                  onChangeLfo={updateLfo}
                  onStartModDrag={setDraggingModSource}
                  onEndModDrag={() => setDraggingModSource(null)}
                />

                <div className="rounded-md border border-[#243552] bg-[#152036] px-2.5 py-1.5 flex items-center justify-between gap-2 shrink-0">
                  <div className="flex items-center gap-1.5">
                    <div className="bg-[#0C1424] border border-[#1E2D45] rounded px-2 py-1 text-center">
                      <select
                        value={params.voices}
                        onChange={(e) =>
                          commit((cur) => ({ ...cur, voices: Number(e.target.value) }))
                        }
                        className="bg-transparent text-xs font-mono font-bold text-[#F1F5F9] focus:outline-none cursor-pointer"
                      >
                        {[1, 2, 4, 6, 8, 12, 16].map((v) => (
                          <option key={v} value={v} className="bg-[#0B1220]">
                            {v}
                          </option>
                        ))}
                      </select>
                      <div className="text-[8px] font-bold text-[#64748B] tracking-wider">VOICES</div>
                    </div>

                    <div className="bg-[#0C1424] border border-[#1E2D45] rounded px-2 py-1 text-center">
                      <select
                        value={params.bendRange}
                        onChange={(e) =>
                          commit((cur) => ({ ...cur, bendRange: Number(e.target.value) }))
                        }
                        className="bg-transparent text-xs font-mono font-bold text-[#F1F5F9] focus:outline-none cursor-pointer"
                      >
                        {[2, 5, 7, 12, 24].map((b) => (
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
                    accentColor="#EF4444"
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
                    accentColor="#EF4444"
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
                    accentColor="#EF4444"
                    formatValue={(v) => `${Math.round(v * 100)}%`}
                    onChange={(v) => commit((cur) => ({ ...cur, glide: v }))}
                  />

                  <button
                    type="button"
                    onClick={() => commit((cur) => ({ ...cur, legato: !cur.legato }))}
                    className={`h-7 px-2 rounded border text-[9px] font-bold tracking-wider transition-colors ${
                      params.legato
                        ? 'bg-[#231524] border-[#EF4444] text-[#FCA5A5]'
                        : 'bg-[#0C1424] border-[#1E2D45] text-[#94A3B8] hover:text-white'
                    }`}
                  >
                    LEGATO
                  </button>
                </div>
              </div>
            </div>
          ) : activeTab === 'effects' ? (
            <EffectsRack
              fx={params.fx}
              mods={params.mods}
              draggingModSource={draggingModSource}
              onChangeFx={updateFx}
              onDropModSource={handleDropModSource}
              onRemoveMod={handleRemoveMod}
            />
          ) : (
            /* MATRIX Tab */
            <div className="flex-1 min-h-0 p-4 flex flex-col gap-3 overflow-y-auto daw-scroll">
              <div className="flex items-center justify-between gap-4 border-b border-[#1E2D45] pb-3">
                <div>
                  <h3 className="text-sm font-semibold text-[#F1F5F9]">Modulation Matrix</h3>
                  <p className="text-xs text-[#94A3B8]">
                    Drag any Macro, ENV 1, or LFO 1–4 onto a knob in Voice/Effects, or add routes below.
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  <select
                    value={newModSource}
                    onChange={(e) => setNewModSource(e.target.value as DompicModSourceId)}
                    className="h-8 bg-[#090F1D] border border-[#1E2D45] rounded px-2 text-xs text-[#F1F5F9]"
                  >
                    {(Object.keys(MOD_SOURCE_META) as DompicModSourceId[]).map((src) => (
                      <option key={src} value={src}>
                        {MOD_SOURCE_META[src].label}
                      </option>
                    ))}
                  </select>
                  <span className="text-xs text-[#64748B]">→</span>
                  <select
                    value={newModTarget}
                    onChange={(e) => setNewModTarget(e.target.value as DompicModTargetId)}
                    className="h-8 bg-[#090F1D] border border-[#1E2D45] rounded px-2 text-xs text-[#F1F5F9]"
                  >
                    {(Object.keys(MOD_TARGET_LABELS) as DompicModTargetId[]).map((tgt) => (
                      <option key={tgt} value={tgt}>
                        {MOD_TARGET_LABELS[tgt]}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => handleDropModSource(newModSource, newModTarget)}
                    className="h-8 px-3 rounded bg-[#EF4444] text-white text-xs font-bold hover:bg-[#DC2626] flex items-center gap-1"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add Link</span>
                  </button>
                </div>
              </div>

              {params.mods.length === 0 ? (
                <div className="flex-1 flex items-center justify-center text-xs text-[#94A3B8]">
                  No active modulations yet. Drag LFO 1 or ENV 1 onto Filter 1 Cutoff or add one above.
                </div>
              ) : (
                <div className="divide-y divide-[#1E2D45] border border-[#243552] rounded-md bg-[#152036]">
                  {params.mods.map((mod) => (
                    <div key={mod.id} className="px-3 py-2 flex items-center justify-between gap-4 text-xs">
                      <div className="flex items-center gap-3 min-w-[240px]">
                        <span
                          className="px-2 py-0.5 rounded text-[10px] font-bold text-white"
                          style={{ backgroundColor: MOD_SOURCE_META[mod.source].color }}
                        >
                          {MOD_SOURCE_META[mod.source].label}
                        </span>
                        <span className="text-[#64748B]">→</span>
                        <span className="text-[#F1F5F9] font-medium">
                          {MOD_TARGET_LABELS[mod.target] ?? mod.target}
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
                          className="studio-slider flex-1 accent-[#EF4444]"
                        />
                        <span className="w-12 text-right font-mono tabular-nums text-[#CBD5E1]">
                          {mod.amount >= 0 ? '+' : ''}
                          {Math.round(mod.amount * 100)}%
                        </span>
                      </div>

                      <button
                        type="button"
                        onClick={() => handleRemoveMod(mod.id)}
                        className="p-1.5 rounded text-[#94A3B8] hover:text-[#FCA5A5] hover:bg-[#0C1424]"
                        aria-label="Remove modulation route"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Bottom Playable Mini Keyboard Bar (ALOT smaller!) */}
        <footer className="shrink-0 bg-[#0B1220] border-t border-[#1E2D45] px-2 py-1">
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

        {/* Desktop DompicStudio Folder Setup Prompt Overlay */}
        {showFolderPrompt && (
          <div className="absolute inset-0 z-40 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
            <div className="w-full max-w-md rounded-xl bg-[#0F172A] border border-[#243552] shadow-2xl p-5 flex flex-col gap-3">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-lg bg-[#231524] border border-[#EF4444]/60 flex items-center justify-center">
                  <FolderOpen className="w-5 h-5 text-[#EF4444]" />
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
                Choose where to create (or select) your <span className="font-semibold text-white">DompicStudio</span> folder so your custom presets and drawn wavetables are saved locally on your PC:
              </p>

              <div className="rounded bg-[#090F1D] border border-[#1E2D45] p-2.5 text-[11px] font-mono text-[#94A3B8] space-y-1">
                <div>DompicStudio &gt; DompicWave &gt; Presets</div>
                <div>DompicStudio &gt; DompicWave &gt; Wavetables</div>
              </div>

              <div className="flex flex-col gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => void handleChoosePcFolder()}
                  className="h-9 px-4 rounded-md bg-[#EF4444] text-white text-xs font-bold hover:bg-[#DC2626] flex items-center justify-center gap-2"
                >
                  <FolderOpen className="w-4 h-4" />
                  <span>Choose Location on PC...</span>
                </button>

                {libraryStatus?.suggestedParentDir && (
                  <button
                    type="button"
                    onClick={() => void handleCreateInSuggestedFolder()}
                    className="h-8 px-3 rounded-md bg-[#152036] border border-[#243552] text-xs font-semibold text-[#E2E8F0] hover:border-[#EF4444]"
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
      </div>
    </div>
  );
};
