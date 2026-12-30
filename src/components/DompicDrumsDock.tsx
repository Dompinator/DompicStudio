import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Drum,
  Folder,
  ChevronDown,
  ChevronRight,
  Check,
  RotateCcw,
  Play,
  Volume2,
  VolumeX,
  Loader2,
} from 'lucide-react';
import {
  DEFAULT_DOMPIC_DRUMS_PAD_SETTING,
  DompicDrumsKitId,
  DompicDrumsPadSetting,
  DompicDrumsParams,
  SAMPLER_BASE_PITCH,
  Track,
  createDefaultDompicDrumsParams,
  getTrackDompicDrumsParams,
} from '../types/daw';
import {
  DOMPIC_DRUM_KITS,
  DRUM_KIT_CATEGORIES,
  getDompicDrumKit,
  getDrumKitCategory,
  getDrumKitLoadStatus,
  preloadDrumKitSamples,
  subscribeDrumLoadStatus,
} from '../audio/drumKits';
import { midiToNoteName } from '../utils/music';

interface DompicDrumsDockProps {
  track: Track;
  onUpdateParams: (trackId: string, next: DompicDrumsParams) => void;
  onTriggerPad: (track: Track, pitch: number, velocity: number) => void;
}

// MPC / Drum-Rack bottom-to-top rows: Kick (0) starts bottom-left, Crash (15) top-right
const PAD_GRID_ROWS = [
  [12, 13, 14, 15],
  [8, 9, 10, 11],
  [4, 5, 6, 7],
  [0, 1, 2, 3],
] as const;

export const DompicDrumsDock: React.FC<DompicDrumsDockProps> = ({
  track,
  onUpdateParams,
  onTriggerPad,
}) => {
  const params = getTrackDompicDrumsParams(track);
  const activeKit = getDompicDrumKit(params.kitId);

  const [selectedPadIndex, setSelectedPadIndex] = useState(0);
  const [flashingPadIndex, setFlashingPadIndex] = useState<number | null>(null);
  const [, setLoadVersion] = useState(0);
  const flashTimerRef = useRef<number | null>(null);

  // Folder Drum Browser State (mirrors InstrumentDock)
  const [browserOpen, setBrowserOpen] = useState(false);
  const [hoveredCategory, setHoveredCategory] = useState<string>('all');
  const [popupPos, setPopupPos] = useState<{ left: number; bottom: number } | null>(null);
  const browserRef = useRef<HTMLDivElement>(null);
  const triggerBtnRef = useRef<HTMLButtonElement>(null);
  const popupRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    void preloadDrumKitSamples(activeKit.id);
  }, [activeKit.id]);

  useEffect(() => {
    return subscribeDrumLoadStatus(() => setLoadVersion((v) => v + 1));
  }, []);

  // Close drum browser popup on outside click, Escape, or window resize
  useEffect(() => {
    if (!browserOpen) return;
    const onMouseDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        browserRef.current?.contains(target) ||
        popupRef.current?.contains(target)
      ) {
        return;
      }
      setBrowserOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setBrowserOpen(false);
    };
    const onResize = () => setBrowserOpen(false);
    window.addEventListener('mousedown', onMouseDown);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('resize', onResize);
    };
  }, [browserOpen]);

  const loadState = getDrumKitLoadStatus(activeKit.id);
  const selectedPadDef = activeKit.pads[selectedPadIndex] ?? activeKit.pads[0];
  const selectedPadSetting: DompicDrumsPadSetting = {
    ...DEFAULT_DOMPIC_DRUMS_PAD_SETTING,
    ...(params.padSettings[selectedPadIndex] ?? {}),
  };

  const activeCategoryObj = useMemo(() => {
    return (
      DRUM_KIT_CATEGORIES.find((c) => c.id === hoveredCategory) ??
      DRUM_KIT_CATEGORIES[0]
    );
  }, [hoveredCategory]);

  const activeCategoryKits = useMemo(() => {
    return activeCategoryObj.kitIds
      .map((id) => DOMPIC_DRUM_KITS.find((k) => k.id === id))
      .filter((k): k is typeof DOMPIC_DRUM_KITS[number] => Boolean(k));
  }, [activeCategoryObj]);

  const flashPad = (padIdx: number) => {
    setFlashingPadIndex(padIdx);
    if (flashTimerRef.current !== null) {
      window.clearTimeout(flashTimerRef.current);
    }
    flashTimerRef.current = window.setTimeout(() => {
      setFlashingPadIndex((cur) => (cur === padIdx ? null : cur));
    }, 135);
  };

  const handlePadHit = (padIdx: number) => {
    setSelectedPadIndex(padIdx);
    flashPad(padIdx);
    onTriggerPad(track, SAMPLER_BASE_PITCH + padIdx, 118);
  };

  /**
   * Reselecting or changing a Drum instrument resets all per-pad Level, Pitch, Pan, Decay,
   * Mute settings and global shaping back to clean defaults.
   */
  const handleSelectKit = (kitId: DompicDrumsKitId) => {
    void preloadDrumKitSamples(kitId);
    const freshParams = createDefaultDompicDrumsParams(kitId);
    onUpdateParams(track.id, freshParams);
    // Audition Kick on kit selection
    onTriggerPad(track, SAMPLER_BASE_PITCH, 118);
    setBrowserOpen(false);
  };

  const updateGlobal = (patch: Partial<Pick<DompicDrumsParams, 'punch' | 'tone' | 'reverb'>>) => {
    onUpdateParams(track.id, {
      ...params,
      ...patch,
    });
  };

  const updatePadSetting = (padIdx: number, patch: Partial<DompicDrumsPadSetting>) => {
    const prevSetting = {
      ...DEFAULT_DOMPIC_DRUMS_PAD_SETTING,
      ...(params.padSettings[padIdx] ?? {}),
    };
    onUpdateParams(track.id, {
      ...params,
      padSettings: {
        ...params.padSettings,
        [padIdx]: { ...prevSetting, ...patch },
      },
    });
  };

  const resetPadSetting = (padIdx: number) => {
    const nextMap = { ...params.padSettings };
    delete nextMap[padIdx];
    onUpdateParams(track.id, {
      ...params,
      padSettings: nextMap,
    });
  };

  const handleResetAllPads = () => {
    onUpdateParams(track.id, {
      ...params,
      padSettings: {},
      punch: 0.25,
      tone: 0.72,
      reverb: 0.12,
    });
  };

  return (
    <div className="h-full flex flex-col gap-2.5 px-4 py-2.5 overflow-hidden select-none">
      {/* Top Bar: Folder Instrument Browser + Global Kit Tone Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3 shrink-0">
        {/* Left: Plugin Badge + Folder Drum Browser Button (identical to Instrument Track) */}
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#111317] border border-[#2B303A] text-xs font-semibold text-[#ECEEF2] shrink-0">
            <Drum className="w-4 h-4 text-[#F97316] shrink-0" />
            <span>DompicDrums</span>
          </div>

          <div className="relative" ref={browserRef}>
            <button
              ref={triggerBtnRef}
              type="button"
              onClick={() => {
                const currentCat = getDrumKitCategory(activeKit.id);
                setHoveredCategory(currentCat);
                if (!browserOpen && triggerBtnRef.current) {
                  const rect = triggerBtnRef.current.getBoundingClientRect();
                  const left = Math.max(12, Math.min(rect.left, window.innerWidth - 440));
                  const bottom = Math.max(12, window.innerHeight - rect.top + 8);
                  setPopupPos({ left, bottom });
                  setBrowserOpen(true);
                } else {
                  setBrowserOpen(false);
                }
              }}
              className={`h-9 px-3 rounded-md border flex items-center gap-2.5 text-xs transition-colors ${
                browserOpen
                  ? 'bg-[#252A35] border-[#F97316] text-[#ECEEF2]'
                  : 'bg-[#111317] border-[#2B303A] hover:border-[#41495A] text-[#ECEEF2]'
              }`}
              title="Open drum kit library"
            >
              <Folder className="w-4 h-4 text-[#F97316] shrink-0" />
              <div className="flex items-center gap-1.5 whitespace-nowrap">
                <span className="font-semibold text-[#ECEEF2]">{activeKit.name}</span>
                <span className="text-[#565F70]">/</span>
                <span className="text-[#8E96A4] capitalize">{activeKit.genre}</span>
                {loadState.status === 'loading' && (
                  <span className="ml-1 inline-flex items-center gap-1 text-[10px] text-[#F59E0B]">
                    <Loader2 className="w-3 h-3 animate-spin" />
                    <span>{loadState.loaded}/{loadState.total}</span>
                  </span>
                )}
              </div>
              <ChevronDown className="w-3.5 h-3.5 text-[#8E96A4] shrink-0" />
            </button>

            {/* Hover-Expanding Two-Column Drum Folder Popup (matching Instrument Track exactly) */}
            {browserOpen && popupPos && (
              <div
                ref={popupRef}
                className="fixed z-50 flex items-stretch h-[288px] rounded-lg bg-[#1E222A] border border-[#343A47] shadow-2xl overflow-hidden"
                style={{ left: popupPos.left, bottom: popupPos.bottom }}
              >
                {/* Categories column */}
                <div className="w-44 h-full py-1.5 border-r border-[#2B303A] bg-[#181B21] flex flex-col overflow-y-auto daw-scroll">
                  {DRUM_KIT_CATEGORIES.map((cat) => {
                    const isHovered = cat.id === hoveredCategory;
                    const containsActive = cat.kitIds.includes(activeKit.id);
                    return (
                      <button
                        key={cat.id}
                        type="button"
                        onMouseEnter={() => setHoveredCategory(cat.id)}
                        onFocus={() => setHoveredCategory(cat.id)}
                        onClick={() => setHoveredCategory(cat.id)}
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
                            isHovered ? 'text-[#F97316]' : 'text-[#6B7382]'
                          }`}
                        />
                      </button>
                    );
                  })}
                </div>

                {/* Submenu of kits in hovered category */}
                <div className="w-64 h-full py-1.5 bg-[#1E222A] overflow-y-auto daw-scroll flex flex-col">
                  <div className="px-3 pb-1 pt-0.5 text-[11px] font-medium text-[#8E96A4] shrink-0 flex items-center justify-between">
                    <span className="truncate">{activeCategoryObj.label}</span>
                  </div>
                  {activeCategoryKits.map((item) => {
                    const isSelected = activeKit.id === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => handleSelectKit(item.id)}
                        className={`w-full px-3 py-2 flex items-center justify-between gap-2 text-left transition-colors shrink-0 ${
                          isSelected
                            ? 'bg-[#F97316]/15 text-[#ECEEF2]'
                            : 'text-[#C5CBD6] hover:bg-[#282D38] hover:text-[#ECEEF2]'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-medium truncate flex items-center gap-1.5">
                            <span
                              className="w-2 h-2 rounded-full shrink-0"
                              style={{ backgroundColor: item.accentColor }}
                            />
                            <span>{item.name}</span>
                          </div>
                          <div className="text-[11px] text-[#8E96A4] truncate">
                            {item.description}
                          </div>
                        </div>
                        {isSelected && (
                          <Check className="w-3.5 h-3.5 text-[#F97316] shrink-0" />
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Right: Master Drum Shaping Controls */}
        <div className="flex items-center gap-4 flex-wrap bg-[#111317] border border-[#2B303A] px-3 py-1.5 rounded-md">
          <label
            className="flex items-center gap-2 text-[10.5px] text-[#8E96A4]"
            onDoubleClick={() => updateGlobal({ punch: 0.25 })}
            title="Punch (Double-click to reset)"
          >
            <span className="shrink-0 font-medium text-[#C5CBD6]">Punch</span>
            <input
              type="range"
              min={0}
              max={1}
              step={0.01}
              value={params.punch}
              onChange={(e) => updateGlobal({ punch: Number(e.target.value) })}
              onDoubleClick={(e) => {
                e.stopPropagation();
                updateGlobal({ punch: 0.25 });
              }}
              className="studio-slider w-16"
            />
            <span className="w-7 font-mono text-[10px] text-[#C5CBD6] tabular-nums text-right">
              {Math.round(params.punch * 100)}%
            </span>
          </label>

          <label
            className="flex items-center gap-2 text-[10.5px] text-[#8E96A4]"
            onDoubleClick={() => updateGlobal({ tone: 0.72 })}
            title="Tone (Double-click to reset)"
          >
            <span className="shrink-0 font-medium text-[#C5CBD6]">Tone</span>
            <input
              type="range"
              min={0.15}
              max={1}
              step={0.01}
              value={params.tone}
              onChange={(e) => updateGlobal({ tone: Number(e.target.value) })}
              onDoubleClick={(e) => {
                e.stopPropagation();
                updateGlobal({ tone: 0.72 });
              }}
              className="studio-slider w-16"
            />
            <span className="w-7 font-mono text-[10px] text-[#C5CBD6] tabular-nums text-right">
              {Math.round(params.tone * 100)}%
            </span>
          </label>

          <label
            className="flex items-center gap-2 text-[10.5px] text-[#8E96A4]"
            onDoubleClick={() => updateGlobal({ reverb: 0.12 })}
            title="Room (Double-click to reset)"
          >
            <span className="shrink-0 font-medium text-[#C5CBD6]">Room</span>
            <input
              type="range"
              min={0}
              max={1}
              step={0.01}
              value={params.reverb}
              onChange={(e) => updateGlobal({ reverb: Number(e.target.value) })}
              onDoubleClick={(e) => {
                e.stopPropagation();
                updateGlobal({ reverb: 0.12 });
              }}
              className="studio-slider w-16"
            />
            <span className="w-7 font-mono text-[10px] text-[#C5CBD6] tabular-nums text-right">
              {Math.round(params.reverb * 100)}%
            </span>
          </label>

          <button
            type="button"
            onClick={handleResetAllPads}
            className="h-6 px-2 rounded bg-[#1C2029] border border-[#2E3442] text-[10.5px] text-[#8E96A4] hover:text-[#ECEEF2] flex items-center gap-1 transition-colors shrink-0"
            title="Reset all pad levels, pitch, pan, decay & mute"
          >
            <RotateCcw className="w-2.5 h-2.5" />
            <span>Reset All</span>
          </button>
        </div>
      </div>

      {/* Main Workstation: 4x4 Pads Matrix (Left/Center) + Selected Pad Inspector (Right) */}
      <div className="flex-1 min-h-0 flex gap-3 overflow-hidden">
        {/* Center 4x4 Drum Pad Matrix (Kick at bottom-left, Crash/Perc at top) */}
        <div className="flex-1 min-w-0 h-full flex flex-col gap-1.5">
          <div className="flex-1 min-h-0 grid grid-rows-4 gap-1.5">
            {PAD_GRID_ROWS.map((rowIndices, rIdx) => (
              <div key={rIdx} className="grid grid-cols-4 gap-1.5 min-h-0">
                {rowIndices.map((padIdx) => {
                  const padDef = activeKit.pads[padIdx];
                  if (!padDef) return null;
                  const padSetting = params.padSettings[padIdx];
                  const isMuted = Boolean(padSetting?.muted);
                  const isSelected = selectedPadIndex === padIdx;
                  const isFlashing = flashingPadIndex === padIdx;
                  const tuneSemis = padSetting?.tuneSemis ?? 0;
                  const gainVal = padSetting?.gain ?? 1;

                  return (
                    <div
                      key={padIdx}
                      role="button"
                      tabIndex={0}
                      onPointerDown={(e) => {
                        if (e.button !== 0) return;
                        if ((e.target as HTMLElement).closest('button')) return;
                        handlePadHit(padIdx);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          handlePadHit(padIdx);
                        }
                      }}
                      className={`group relative rounded-md border px-2.5 py-1.5 flex flex-col justify-between overflow-hidden transition-all cursor-pointer ${
                        isFlashing
                          ? 'ring-2 ring-white scale-[0.98]'
                          : isSelected
                          ? 'bg-[#212633] border-[#ECEEF2]/80 shadow-[0_0_12px_rgba(249,115,22,0.14)]'
                          : 'bg-[#191D26] border-[#2E3544] hover:border-[#495369] hover:bg-[#1E232E]'
                      } ${isMuted ? 'opacity-45' : ''}`}
                      style={
                        isFlashing
                          ? { backgroundColor: `${padDef.color}55`, borderColor: padDef.color }
                          : isSelected
                          ? { borderColor: padDef.color }
                          : undefined
                      }
                      title={`${padDef.name} (${midiToNoteName(
                        SAMPLER_BASE_PITCH + padIdx
                      )}) — Click to hit`}
                    >
                      {/* Top micro bar */}
                      <div className="flex items-center justify-between gap-1 min-w-0">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span
                            className="inline-flex items-center justify-center min-w-[18px] h-4 px-1 rounded-[3px] text-[9.5px] font-bold font-mono text-[#111317] shrink-0"
                            style={{ backgroundColor: padDef.color }}
                          >
                            {padIdx + 1}
                          </span>
                          <span className="text-[9.5px] font-mono text-[#737C8C] shrink-0">
                            {midiToNoteName(SAMPLER_BASE_PITCH + padIdx)}
                          </span>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          {tuneSemis !== 0 && (
                            <span className="text-[9px] font-mono text-[#F59E0B]">
                              {tuneSemis > 0 ? `+${tuneSemis}` : tuneSemis}st
                            </span>
                          )}
                          {Math.abs(gainVal - 1) > 0.04 && (
                            <span className="text-[9px] font-mono text-[#8E96A4]">
                              {Math.round(gainVal * 100)}%
                            </span>
                          )}
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              updatePadSetting(padIdx, { muted: !isMuted });
                            }}
                            className={`w-4 h-4 rounded flex items-center justify-center transition-opacity ${
                              isMuted
                                ? 'text-[#FCA5A5] opacity-100'
                                : 'opacity-0 group-hover:opacity-100 text-[#7D8594] hover:text-[#ECEEF2]'
                            }`}
                            title={isMuted ? `Unmute ${padDef.name}` : `Mute ${padDef.name}`}
                            aria-label={isMuted ? `Unmute ${padDef.name}` : `Mute ${padDef.name}`}
                          >
                            {isMuted ? (
                              <VolumeX className="w-2.5 h-2.5" />
                            ) : (
                              <Volume2 className="w-2.5 h-2.5" />
                            )}
                          </button>
                        </div>
                      </div>

                      {/* Drum Piece Name */}
                      <div className="mt-auto flex items-end justify-between gap-1">
                        <span className="text-xs font-semibold text-[#ECEEF2] truncate leading-tight">
                          {padDef.name}
                        </span>
                        {padDef.chokeGroup === 'hat' && (
                          <span className="text-[8.5px] font-mono uppercase text-[#64748B] shrink-0">
                            choke
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
        </div>

        {/* Right Column: Selected Pad Inspector */}
        <div className="w-64 shrink-0 bg-[#14171D] border border-[#2B303A] rounded-md p-3 flex flex-col justify-between gap-2.5 overflow-y-auto daw-scroll">
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <span
                  className="w-2.5 h-2.5 rounded-sm shrink-0"
                  style={{ backgroundColor: selectedPadDef.color }}
                />
                <span className="text-xs font-semibold text-[#ECEEF2] truncate">
                  {selectedPadIndex + 1}. {selectedPadDef.name}
                </span>
              </div>
              <span className="text-[10px] font-mono text-[#7D8594] shrink-0">
                {midiToNoteName(SAMPLER_BASE_PITCH + selectedPadIndex)}
              </span>
            </div>

            <div className="px-2.5 py-1.5 rounded bg-[#1A1E26] border border-[#282E3A] flex items-center justify-between gap-2">
              <span className="text-[10.5px] text-[#8E96A4] truncate">{activeKit.name}</span>
              <button
                type="button"
                onClick={() => handlePadHit(selectedPadIndex)}
                className="h-6 px-2.5 rounded bg-[#242A36] border border-[#363E4F] text-[10.5px] font-medium text-[#ECEEF2] hover:bg-[#2E3646] flex items-center gap-1 shrink-0 transition-colors"
              >
                <Play className="w-2.5 h-2.5 fill-current" />
                <span>Hit</span>
              </button>
            </div>

            <div className="space-y-2 pt-1">
              <label
                className="flex items-center justify-between gap-2 text-[10.5px] text-[#8E96A4]"
                onDoubleClick={() =>
                  updatePadSetting(selectedPadIndex, { gain: DEFAULT_DOMPIC_DRUMS_PAD_SETTING.gain })
                }
                title="Pad Level (Double-click to reset)"
              >
                <span className="w-11 shrink-0">Level</span>
                <input
                  type="range"
                  min={0}
                  max={1.5}
                  step={0.01}
                  value={selectedPadSetting.gain}
                  onChange={(e) =>
                    updatePadSetting(selectedPadIndex, { gain: Number(e.target.value) })
                  }
                  onDoubleClick={(e) => {
                    e.stopPropagation();
                    updatePadSetting(selectedPadIndex, { gain: DEFAULT_DOMPIC_DRUMS_PAD_SETTING.gain });
                  }}
                  className="studio-slider flex-1"
                />
                <span className="w-9 text-right font-mono text-[10px] text-[#C5CBD6] tabular-nums">
                  {Math.round(selectedPadSetting.gain * 100)}%
                </span>
              </label>

              <label
                className="flex items-center justify-between gap-2 text-[10.5px] text-[#8E96A4]"
                onDoubleClick={() =>
                  updatePadSetting(selectedPadIndex, {
                    tuneSemis: DEFAULT_DOMPIC_DRUMS_PAD_SETTING.tuneSemis,
                  })
                }
                title="Pad Pitch (Double-click to reset)"
              >
                <span className="w-11 shrink-0">Pitch</span>
                <input
                  type="range"
                  min={-12}
                  max={12}
                  step={1}
                  value={selectedPadSetting.tuneSemis}
                  onChange={(e) =>
                    updatePadSetting(selectedPadIndex, { tuneSemis: Number(e.target.value) })
                  }
                  onDoubleClick={(e) => {
                    e.stopPropagation();
                    updatePadSetting(selectedPadIndex, {
                      tuneSemis: DEFAULT_DOMPIC_DRUMS_PAD_SETTING.tuneSemis,
                    });
                  }}
                  className="studio-slider flex-1"
                />
                <span className="w-9 text-right font-mono text-[10px] text-[#C5CBD6] tabular-nums">
                  {selectedPadSetting.tuneSemis > 0
                    ? `+${selectedPadSetting.tuneSemis}`
                    : selectedPadSetting.tuneSemis}
                  st
                </span>
              </label>

              <label
                className="flex items-center justify-between gap-2 text-[10.5px] text-[#8E96A4]"
                onDoubleClick={() =>
                  updatePadSetting(selectedPadIndex, { pan: DEFAULT_DOMPIC_DRUMS_PAD_SETTING.pan })
                }
                title="Pad Pan (Double-click to reset)"
              >
                <span className="w-11 shrink-0">Pan</span>
                <input
                  type="range"
                  min={-1}
                  max={1}
                  step={0.02}
                  value={selectedPadSetting.pan}
                  onChange={(e) =>
                    updatePadSetting(selectedPadIndex, { pan: Number(e.target.value) })
                  }
                  onDoubleClick={(e) => {
                    e.stopPropagation();
                    updatePadSetting(selectedPadIndex, { pan: DEFAULT_DOMPIC_DRUMS_PAD_SETTING.pan });
                  }}
                  className="studio-slider flex-1"
                />
                <span className="w-9 text-right font-mono text-[10px] text-[#C5CBD6] tabular-nums">
                  {Math.abs(selectedPadSetting.pan) < 0.03
                    ? 'C'
                    : selectedPadSetting.pan < 0
                    ? `L${Math.round(Math.abs(selectedPadSetting.pan) * 100)}`
                    : `R${Math.round(selectedPadSetting.pan * 100)}`}
                </span>
              </label>

              <label
                className="flex items-center justify-between gap-2 text-[10.5px] text-[#8E96A4]"
                onDoubleClick={() =>
                  updatePadSetting(selectedPadIndex, {
                    decay: DEFAULT_DOMPIC_DRUMS_PAD_SETTING.decay,
                  })
                }
                title="Pad Decay (Double-click to reset)"
              >
                <span className="w-11 shrink-0">Decay</span>
                <input
                  type="range"
                  min={0.15}
                  max={1.5}
                  step={0.01}
                  value={selectedPadSetting.decay}
                  onChange={(e) =>
                    updatePadSetting(selectedPadIndex, { decay: Number(e.target.value) })
                  }
                  onDoubleClick={(e) => {
                    e.stopPropagation();
                    updatePadSetting(selectedPadIndex, {
                      decay: DEFAULT_DOMPIC_DRUMS_PAD_SETTING.decay,
                    });
                  }}
                  className="studio-slider flex-1"
                />
                <span className="w-9 text-right font-mono text-[10px] text-[#C5CBD6] tabular-nums">
                  {Math.round(selectedPadSetting.decay * 100)}%
                </span>
              </label>
            </div>

            <div className="flex items-center gap-1.5 pt-1">
              <button
                type="button"
                onClick={() =>
                  updatePadSetting(selectedPadIndex, { muted: !selectedPadSetting.muted })
                }
                className={`flex-1 h-7 px-2 rounded border text-[11px] font-medium transition-colors ${
                  selectedPadSetting.muted
                    ? 'bg-[#361C22] border-[#EF4444]/60 text-[#FCA5A5]'
                    : 'bg-[#1C2029] border-[#2E3442] text-[#C5CBD6] hover:text-white'
                }`}
              >
                {selectedPadSetting.muted ? 'Muted' : 'Mute Pad'}
              </button>
              <button
                type="button"
                onClick={() => resetPadSetting(selectedPadIndex)}
                className="h-7 px-2 rounded bg-[#1C2029] border border-[#2E3442] text-[11px] text-[#8E96A4] hover:text-[#ECEEF2] flex items-center gap-1 transition-colors"
                title="Reset pad Level, Pitch, Pan & Decay"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Reset</span>
              </button>
            </div>
          </div>

          <p className="text-[10.5px] text-[#6B7382] leading-snug border-t border-[#222731] pt-2">
            Open <span className="text-[#C5CBD6] font-medium">MIDI</span> to sequence beats —{' '}
            <span className="text-[#ECEEF2]">Kick</span> is at the bottom and drums go up.
          </p>
        </div>
      </div>
    </div>
  );
};
