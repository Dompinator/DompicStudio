import React, { useEffect, useRef, useState } from 'react';
import {
  Plug,
  Piano,
  RefreshCw,
  Folder,
  ChevronRight,
  Check,
  ChevronDown,
  ExternalLink,
  EyeOff,
  OctagonAlert,
  Loader2,
  AlertCircle,
  Trash2,
} from 'lucide-react';
import type { User } from 'firebase/auth';
import {
  ArpControls,
  ArpModeId,
  ArpRateId,
  DEFAULT_ARP_CONTROLS,
  INSTRUMENT_CATEGORIES,
  InstrumentPresetMeta,
  PianoParams,
  PianoPresetId,
  Track,
  VstPreviewParams,
  cloneDompicWaveParams,
  getTrackInstrumentDisplay,
} from '../types/daw';
import {
  HostHealthStatus,
  MidiOutputInfo,
  webMidiManager,
} from '../audio/vstBridge';
import { audioEngine } from '../audio/audioEngine';
import {
  PresetSampleLoadState,
  getPresetSampleLoadState,
  subscribeSampleLoadStatus,
} from '../audio/realSamples';
import {
  PublicInstrumentItem,
  deletePublicInstrument,
  fetchPublicInstruments,
  getCachedPublicInstruments,
  isStudioOwner,
  subscribeAuthUser,
  subscribePublicInstruments,
} from '../services/publicInstrumentService';
import { PlayablePiano } from './PlayablePiano';

export interface VstTrackLoadState {
  status: 'loading' | 'loaded' | 'error';
  error?: string;
}

interface InstrumentDockProps {
  track: Track | null;
  hostStatus: HostHealthStatus;
  vstLoadState?: VstTrackLoadState;
  onUpdatePianoParams: (trackId: string, patch: Partial<PianoParams>) => void;
  onUpdateVstParams: (trackId: string, patch: Partial<VstPreviewParams>) => void;
  onNoteOn: (track: Track, pitch: number, velocity: number) => void;
  onNoteOff: (track: Track, pitch: number) => void;
  onOpenVstGuide: () => void;
  onOpenVstWindow: (trackId: string) => void;
  onCloseVstWindow: (trackId: string) => void;
  onReloadVst: (trackId: string) => void;
  onPanicVst: (trackId: string) => void;
  onQuickAddInstrument: () => void;
}

export const InstrumentDock: React.FC<InstrumentDockProps> = ({
  track,
  hostStatus,
  vstLoadState,
  onUpdatePianoParams,
  onUpdateVstParams,
  onNoteOn,
  onNoteOff,
  onOpenVstGuide,
  onOpenVstWindow,
  onCloseVstWindow,
  onReloadVst,
  onPanicVst,
  onQuickAddInstrument,
}) => {
  const [midiOutputs, setMidiOutputs] = useState<MidiOutputInfo[]>([]);
  const [midiChecked, setMidiChecked] = useState(false);
  const [browserOpen, setBrowserOpen] = useState(false);
  const [hoveredCategory, setHoveredCategory] = useState<string>('piano');
  const [popupPos, setPopupPos] = useState<{ left: number; bottom: number } | null>(null);
  const [sampleState, setSampleState] = useState<PresetSampleLoadState | null>(null);
  const [publicInstruments, setPublicInstruments] = useState<PublicInstrumentItem[]>(() =>
    getCachedPublicInstruments()
  );
  const [authUser, setAuthUser] = useState<User | null>(null);
  const browserRef = useRef<HTMLDivElement>(null);
  const triggerBtnRef = useRef<HTMLButtonElement>(null);
  const popupRef = useRef<HTMLDivElement>(null);

  const refreshMidiOutputs = async () => {
    const outputs = await webMidiManager.init();
    setMidiOutputs(outputs);
    setMidiChecked(true);
  };

  useEffect(() => {
    const unsubPub = subscribePublicInstruments(() => {
      setPublicInstruments(getCachedPublicInstruments());
    });
    const unsubAuth = subscribeAuthUser(setAuthUser);
    void fetchPublicInstruments().catch(() => {});
    return () => {
      unsubPub();
      unsubAuth();
    };
  }, []);

  useEffect(() => {
    if (track?.kind === 'vst' && !midiChecked) {
      void refreshMidiOutputs();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [track?.id, track?.kind]);

  const activePreset =
    track?.kind === 'instrument' && !track.pianoParams.dompicWaveParams
      ? track.pianoParams.preset
      : null;
  useEffect(() => {
    if (!activePreset) {
      setSampleState(null);
      return;
    }
    audioEngine.prepareInstrumentTrack(activePreset);
    setSampleState(getPresetSampleLoadState(activePreset));
    return subscribeSampleLoadStatus(() => {
      setSampleState(getPresetSampleLoadState(activePreset));
    });
  }, [activePreset]);



  // Close instrument browser popup on outside click or Escape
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

  if (!track) {
    return (
      <div className="h-full flex flex-col items-center justify-center px-6 text-center gap-3">
        <Piano className="w-6 h-6 text-[#6B7382]" />
        <div>
          <p className="text-sm font-medium text-[#ECEEF2]">No track selected</p>
          <p className="text-xs text-[#8E96A4] mt-0.5">
            Add an Instrument or VST track on the left to play its keyboard or open the plugin.
          </p>
        </div>
        <button
          type="button"
          onClick={onQuickAddInstrument}
          className="h-8 px-3.5 rounded-md bg-[#E88D3F] text-[#111317] text-xs font-semibold hover:bg-[#F09B52] transition-colors"
        >
          Add Instrument Track
        </button>
      </div>
    );
  }

  if (track.kind === 'dompicwave') {
    return null;
  }

  if (track.kind === 'instrument') {
    const p = track.pianoParams;
    const display = getTrackInstrumentDisplay(p);

    type MergedCategory = {
      id: string;
      label: string;
      isCustomSection: boolean;
      builtins: InstrumentPresetMeta[];
      community: PublicInstrumentItem[];
    };

    const mergedCategories: MergedCategory[] = INSTRUMENT_CATEGORIES.map((cat) => ({
      id: cat.id,
      label: cat.label,
      isCustomSection: false,
      builtins: cat.items,
      community: [],
    }));
    const customMap = new Map<string, MergedCategory>();

    for (const pub of publicInstruments) {
      const catClean = pub.category.trim() || 'Synths';
      const catKey = catClean.toLowerCase();
      const builtinTarget = mergedCategories.find(
        (c) => c.id === catKey || c.label.toLowerCase() === catKey
      );
      if (builtinTarget) {
        builtinTarget.community.push(pub);
      } else {
        let customCat = customMap.get(catKey);
        if (!customCat) {
          customCat = {
            id: `custom:${catKey}`,
            label: catClean,
            isCustomSection: true,
            builtins: [],
            community: [],
          };
          customMap.set(catKey, customCat);
          mergedCategories.push(customCat);
        }
        customCat.community.push(pub);
      }
    }

    const activeCatKey = display.isPublicDompic
      ? mergedCategories.find(
          (c) =>
            c.id === display.categoryKey ||
            c.label.toLowerCase() === display.categoryKey ||
            c.id === `custom:${display.categoryKey}`
        )?.id ?? mergedCategories[0].id
      : display.categoryKey;

    const activeCategoryObj =
      mergedCategories.find((c) => c.id === hoveredCategory) ?? mergedCategories[0];

    const handlePickPreset = (presetId: PianoPresetId) => {
      onUpdatePianoParams(track.id, {
        preset: presetId,
        publishedInstrumentId: undefined,
        publishedName: undefined,
        publishedCategory: undefined,
        publishedAuthor: undefined,
        dompicWaveParams: undefined,
      });
      setBrowserOpen(false);
    };

    const handlePickPublicInstrument = (item: PublicInstrumentItem) => {
      onUpdatePianoParams(track.id, {
        publishedInstrumentId: item.id,
        publishedName: item.name,
        publishedCategory: item.category,
        publishedAuthor: item.authorName,
        dompicWaveParams: cloneDompicWaveParams(item.waveParams),
      });
      setBrowserOpen(false);
    };

    return (
      <div className="h-full flex flex-col gap-3 px-4 py-3 overflow-y-auto daw-scroll">
        {/* Folder Instrument Browser Button & Tone Controls Row */}
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="relative" ref={browserRef}>
            <button
              ref={triggerBtnRef}
              type="button"
              onClick={() => {
                setHoveredCategory(activeCatKey);
                if (!browserOpen && triggerBtnRef.current) {
                  const rect = triggerBtnRef.current.getBoundingClientRect();
                  const left = Math.max(12, Math.min(rect.left, window.innerWidth - 416));
                  const bottom = Math.max(12, window.innerHeight - rect.top + 8);
                  setPopupPos({ left, bottom });
                  setBrowserOpen(true);
                  void fetchPublicInstruments().catch(() => {});
                } else {
                  setBrowserOpen(false);
                }
              }}
              className={`h-9 px-3 rounded-md border flex items-center gap-2.5 text-xs transition-colors ${
                browserOpen
                  ? 'bg-[#252A35] border-[#D96BC9] text-[#ECEEF2]'
                  : 'bg-[#111317] border-[#2B303A] hover:border-[#41495A] text-[#ECEEF2]'
              }`}
              title="Open instrument library"
            >
              <Folder className="w-4 h-4 text-[#D96BC9] shrink-0" />
              <div className="flex items-center gap-1.5 whitespace-nowrap">
                <span className="font-semibold text-[#ECEEF2]">{display.label}</span>
                <span className="text-[#565F70]">/</span>
                <span className="text-[#8E96A4] capitalize">{display.categoryLabel}</span>
                {sampleState?.supported && sampleState.status === 'loading' && (
                  <span className="ml-1 inline-flex items-center gap-1 text-[10px] text-[#E88D3F]">
                    <Loader2 className="w-3 h-3 animate-spin" />
                    <span>{sampleState.loaded}/{sampleState.total}</span>
                  </span>
                )}
              </div>
              <ChevronDown className="w-3.5 h-3.5 text-[#8E96A4] shrink-0" />
            </button>

            {/* Hover-Expanding Two-Column Instrument Folder Popup (supports built-in + public sections) */}
            {browserOpen && popupPos && (
              <div
                ref={popupRef}
                className="fixed z-50 flex items-stretch h-[356px] rounded-lg bg-[#1E222A] border border-[#343A47] shadow-2xl overflow-hidden"
                style={{ left: popupPos.left, bottom: popupPos.bottom }}
              >
                {/* Categories column — scrollable when creators add custom sections */}
                <div className="w-44 h-full py-1.5 border-r border-[#2B303A] bg-[#181B21] flex flex-col overflow-y-auto daw-scroll">
                  {mergedCategories.map((cat) => {
                    const isHovered = cat.id === hoveredCategory;
                    const containsActive = cat.id === activeCatKey;
                    const count = cat.builtins.length + cat.community.length;
                    return (
                      <button
                        key={cat.id}
                        type="button"
                        onMouseEnter={() => setHoveredCategory(cat.id)}
                        onFocus={() => setHoveredCategory(cat.id)}
                        onClick={() => setHoveredCategory(cat.id)}
                        className={`w-full px-3 py-1.5 flex items-center justify-between gap-1.5 text-xs font-medium transition-colors shrink-0 ${
                          isHovered
                            ? 'bg-[#282D38] text-[#ECEEF2]'
                            : containsActive
                            ? 'text-[#ECEEF2]'
                            : 'text-[#9AA2B1] hover:text-[#ECEEF2]'
                        }`}
                      >
                        <span className="truncate">{cat.label}</span>
                        <span className="flex items-center gap-1 shrink-0">
                          <span className="text-[10px] tabular-nums text-[#6B7382]">{count}</span>
                          <ChevronRight className={`w-3.5 h-3.5 ${isHovered ? 'text-[#D96BC9]' : 'text-[#6B7382]'}`} />
                        </span>
                      </button>
                    );
                  })}
                </div>

                {/* Hovered category instruments submenu */}
                <div className="w-60 h-full py-1.5 bg-[#1E222A] overflow-y-auto daw-scroll flex flex-col">
                  <div className="px-3 pb-1 pt-0.5 text-[11px] font-medium text-[#8E96A4] shrink-0 flex items-center justify-between">
                    <span className="truncate">{activeCategoryObj.label}</span>
                  </div>
                  {activeCategoryObj.builtins.map((item) => {
                    const isSelected = !p.dompicWaveParams && p.preset === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => handlePickPreset(item.id)}
                        className={`w-full px-3 py-2 flex items-center justify-between gap-2 text-left transition-colors shrink-0 ${
                          isSelected
                            ? 'bg-[#D96BC9]/15 text-[#ECEEF2]'
                            : 'text-[#C5CBD6] hover:bg-[#282D38] hover:text-[#ECEEF2]'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-medium truncate">{item.label}</div>
                          <div className="text-[11px] text-[#8E96A4] truncate">{item.detail}</div>
                        </div>
                        {isSelected && <Check className="w-3.5 h-3.5 text-[#D96BC9] shrink-0" />}
                      </button>
                    );
                  })}

                  {activeCategoryObj.community.length > 0 && (
                    <>
                      {activeCategoryObj.community.map((pub) => {
                        const isSelected =
                          Boolean(p.dompicWaveParams) && p.publishedInstrumentId === pub.id;
                        const canManage = isStudioOwner(authUser);
                        return (
                          <div
                            key={pub.id}
                            className={`w-full px-3 py-2 flex items-center justify-between gap-1.5 transition-colors shrink-0 ${
                              isSelected
                                ? 'bg-[#D96BC9]/15 text-[#ECEEF2]'
                                : 'text-[#C5CBD6] hover:bg-[#282D38] hover:text-[#ECEEF2]'
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => handlePickPublicInstrument(pub)}
                              className="min-w-0 flex-1 text-left"
                            >
                              <div className="text-xs font-medium truncate">
                                {pub.name}
                              </div>
                              <div className="text-[11px] text-[#8E96A4] truncate">
                                {pub.detail}
                              </div>
                            </button>
                            <div className="flex items-center gap-1 shrink-0">
                              {isSelected && <Check className="w-3.5 h-3.5 text-[#D96BC9]" />}
                              {canManage && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.preventDefault();
                                    e.stopPropagation();
                                    void deletePublicInstrument(pub.id);
                                  }}
                                  className="p-1 rounded text-[#8E96A4] hover:text-[#FCA5A5] hover:bg-[#2E2025] transition-colors"
                                  title={`Delete "${pub.name}"`}
                                  aria-label={`Delete ${pub.name}`}
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </>
                  )}
                </div>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-5 text-xs">
            <label className="flex items-center gap-2 text-[#8E96A4]">
              <span>Tone</span>
              <input
                type="range"
                min={0.05}
                max={1}
                step={0.01}
                value={p.brightness}
                onChange={(e) => onUpdatePianoParams(track.id, { brightness: Number(e.target.value) })}
                className="studio-slider w-20"
              />
            </label>
            <label className="flex items-center gap-2 text-[#8E96A4]">
              <span>Attack</span>
              <input
                type="range"
                min={0.004}
                max={0.4}
                step={0.004}
                value={p.attack}
                onChange={(e) => onUpdatePianoParams(track.id, { attack: Number(e.target.value) })}
                className="studio-slider w-20"
              />
            </label>
            <label className="flex items-center gap-2 text-[#8E96A4]">
              <span>Release</span>
              <input
                type="range"
                min={0.06}
                max={1.8}
                step={0.02}
                value={p.release}
                onChange={(e) => onUpdatePianoParams(track.id, { release: Number(e.target.value) })}
                className="studio-slider w-20"
              />
            </label>
            <label className="flex items-center gap-2 text-[#8E96A4]">
              <span>Reverb</span>
              <input
                type="range"
                min={0}
                max={0.85}
                step={0.01}
                value={p.reverb}
                onChange={(e) => onUpdatePianoParams(track.id, { reverb: Number(e.target.value) })}
                className="studio-slider w-20"
              />
            </label>
          </div>
        </div>

        {/* Arp Controls Strip */}
        {!p.dompicWaveParams && p.preset.startsWith('arp-') && (() => {
          const arpCtrl: ArpControls = { ...DEFAULT_ARP_CONTROLS, ...p.arpControls };
          const updateArp = (patch: Partial<ArpControls>) =>
            onUpdatePianoParams(track.id, { arpControls: { ...arpCtrl, ...patch } });
          return (
            <div className="flex flex-wrap items-center gap-4 px-3 py-2 rounded-md bg-[#111317] border border-[#2B303A] text-xs">
              <span className="text-[10px] font-bold uppercase tracking-wider text-[#D96BC9] shrink-0">
                Arp Controls
              </span>

              <label className="flex items-center gap-1.5 text-[#8E96A4]">
                <span>Rate</span>
                <select
                  value={arpCtrl.rate}
                  onChange={(e) => updateArp({ rate: e.target.value as ArpRateId })}
                  className="h-6 bg-[#181B21] border border-[#2B303A] rounded px-2 text-[11px] text-[#ECEEF2] focus:outline-none focus:border-[#D96BC9]"
                >
                  <option value="default">Default</option>
                  <option value="1/4">1/4</option>
                  <option value="1/8">1/8</option>
                  <option value="1/8T">1/8T</option>
                  <option value="1/16">1/16</option>
                  <option value="1/16T">1/16T</option>
                </select>
              </label>

              <label className="flex items-center gap-1.5 text-[#8E96A4]">
                <span>Mode</span>
                <select
                  value={arpCtrl.mode}
                  onChange={(e) => updateArp({ mode: e.target.value as ArpModeId })}
                  className="h-6 bg-[#181B21] border border-[#2B303A] rounded px-2 text-[11px] text-[#ECEEF2] focus:outline-none focus:border-[#D96BC9]"
                >
                  <option value="default">Default</option>
                  <option value="up">Up</option>
                  <option value="down">Down</option>
                  <option value="up-down">Up-Down</option>
                  <option value="random">Random</option>
                </select>
              </label>

              <label className="flex items-center gap-2 text-[#8E96A4]">
                <span>Gate</span>
                <input
                  type="range"
                  min={0.2}
                  max={1.2}
                  step={0.05}
                  value={arpCtrl.gate}
                  onChange={(e) => updateArp({ gate: Number(e.target.value) })}
                  className="studio-slider w-16"
                />
                <span className="w-8 text-[10px] font-mono tabular-nums text-[#C5CBD6]">
                  {Math.round(arpCtrl.gate * 100)}%
                </span>
              </label>

              <label className="flex items-center gap-2 text-[#8E96A4]">
                <span>Swing</span>
                <input
                  type="range"
                  min={0}
                  max={0.65}
                  step={0.01}
                  value={arpCtrl.swing}
                  onChange={(e) => updateArp({ swing: Number(e.target.value) })}
                  className="studio-slider w-16"
                />
                <span className="w-7 text-[10px] font-mono tabular-nums text-[#C5CBD6]">
                  {Math.round(arpCtrl.swing * 100)}%
                </span>
              </label>

              <label className="flex items-center gap-2 text-[#8E96A4]">
                <span>Delay</span>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.01}
                  value={arpCtrl.delay}
                  onChange={(e) => updateArp({ delay: Number(e.target.value) })}
                  className="studio-slider w-16"
                />
                <span className="w-8 text-[10px] font-mono tabular-nums text-[#C5CBD6]">
                  {Math.round(arpCtrl.delay * 100)}%
                </span>
              </label>

              {(arpCtrl.rate !== 'default' ||
                arpCtrl.mode !== 'default' ||
                Math.abs(arpCtrl.gate - DEFAULT_ARP_CONTROLS.gate) > 0.001 ||
                arpCtrl.swing > 0.001 ||
                Math.abs(arpCtrl.delay - DEFAULT_ARP_CONTROLS.delay) > 0.001) && (
                <button
                  type="button"
                  onClick={() => onUpdatePianoParams(track.id, { arpControls: { ...DEFAULT_ARP_CONTROLS } })}
                  className="ml-auto h-6 px-2 rounded bg-[#1E232C] hover:bg-[#2A303D] border border-[#343B4A] text-[10px] font-medium text-[#C5CBD6] transition-colors"
                >
                  Reset
                </button>
              )}
            </div>
          );
        })()}

        {/* Playable Piano */}
        <PlayablePiano
          baseOctave={p.octave}
          octaveCount={3}
          onChangeOctave={(oct) => onUpdatePianoParams(track.id, { octave: oct })}
          onNoteOn={(pitch, vel) => onNoteOn(track, pitch, vel)}
          onNoteOff={(pitch) => onNoteOff(track, pitch)}
        />
      </div>
    );
  }

  // VST3 Track Panel (launches movable floating plugin window on Windows + built-in keyboard)
  if (hostStatus.connected) {
    const status = vstLoadState?.status;
    const isLoading = status === 'loading';
    const isError = status === 'error';
    const isLoaded = status === 'loaded';

    return (
      <div className="h-full flex flex-col gap-3 px-4 py-3 overflow-y-auto daw-scroll">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#2B303A] pb-3">
          <div className="flex items-start gap-3 min-w-0">
            <Plug className="w-5 h-5 text-[#4FA686] mt-0.5 shrink-0" />
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-sm font-semibold text-[#ECEEF2]">
                  {track.vstPluginName || track.name}
                </span>
                <span className="text-xs text-[#8E96A4]">VST3</span>
                <span className="text-[#454D5E]">·</span>
                {isLoading ? (
                  <span className="text-xs text-[#E88D3F] flex items-center gap-1">
                    <Loader2 className="w-3 h-3 animate-spin" />
                    Loading...
                  </span>
                ) : isError ? (
                  <span className="text-xs text-[#FCA5A5] flex items-center gap-1" title={vstLoadState?.error}>
                    <AlertCircle className="w-3 h-3" />
                    Failed to load
                  </span>
                ) : isLoaded ? (
                  <span className="text-xs text-[#4FA686] flex items-center gap-1">
                    <span className="w-1.5 h-1.5 rounded-full bg-[#4FA686]" />
                    Loaded
                  </span>
                ) : (
                  <span className="text-xs text-[#8E96A4]">Ready</span>
                )}
              </div>
              <p className="text-[11px] font-mono text-[#8E96A4] truncate mt-0.5 max-w-[480px]">
                {isError && vstLoadState?.error
                  ? vstLoadState.error
                  : track.vstPluginPath || 'VST3 Plugin'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap shrink-0">
            <button
              type="button"
              disabled={isLoading || isError}
              onClick={() => onOpenVstWindow(track.id)}
              className="h-8 px-3.5 rounded-md bg-gradient-to-r from-[#E86BB8] to-[#A76FF0] text-white text-xs font-semibold hover:brightness-110 disabled:opacity-45 flex items-center gap-1.5 transition-all whitespace-nowrap"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span>Open {track.vstPluginName || 'Plugin'}</span>
            </button>
            <button
              type="button"
              disabled={isLoading}
              onClick={() => onCloseVstWindow(track.id)}
              className="h-8 px-2.5 rounded-md bg-[#232832] border border-[#343A47] text-xs font-medium text-[#C5CBD6] hover:text-white hover:bg-[#2C3240] disabled:opacity-45 flex items-center gap-1.5 transition-colors whitespace-nowrap"
              title="Hide floating plugin window (keeps synth loaded)"
            >
              <EyeOff className="w-3.5 h-3.5" />
              <span>Hide</span>
            </button>
            <button
              type="button"
              disabled={isLoading}
              onClick={() => onReloadVst(track.id)}
              className="h-8 px-2.5 rounded-md bg-[#232832] border border-[#343A47] text-xs font-medium text-[#C5CBD6] hover:text-white hover:bg-[#2C3240] disabled:opacity-45 flex items-center gap-1.5 transition-colors whitespace-nowrap"
              title="Reload VST3 plugin from disk"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
              <span>Reload</span>
            </button>
            <button
              type="button"
              onClick={() => onPanicVst(track.id)}
              className="h-8 px-2.5 rounded-md bg-[#232832] border border-[#343A47] text-xs font-medium text-[#FCA5A5] hover:bg-[#DC2626]/20 hover:border-[#EF4444]/40 flex items-center gap-1.5 transition-colors whitespace-nowrap"
              title="Stop all hanging notes (All Notes Off)"
            >
              <OctagonAlert className="w-3.5 h-3.5" />
              <span>Panic</span>
            </button>
          </div>
        </div>

        <div className="flex items-center justify-between gap-2 text-[11px] text-[#8E96A4]">
          <span>
            Move the floating plugin window anywhere. While focused, your computer keyboard plays the plugin directly (toggle{' '}
            <span className="text-[#ECEEF2] font-medium">Keys → MIDI</span> in its top bar to type preset names).
          </span>
          <button
            type="button"
            onClick={onOpenVstGuide}
            className="text-[#A76FF0] hover:text-[#E86BB8] whitespace-nowrap shrink-0 transition-colors"
          >
            Host info
          </button>
        </div>

        <PlayablePiano
          baseOctave={track.pianoParams.octave}
          octaveCount={3}
          compact
          onChangeOctave={(oct) => onUpdatePianoParams(track.id, { octave: oct })}
          onNoteOn={(pitch, vel) => onNoteOn(track, pitch, vel)}
          onNoteOff={(pitch) => onNoteOff(track, pitch)}
        />
      </div>
    );
  }

  const vp = track.vstParams;
  return (
    <div className="h-full flex flex-col gap-3 px-4 py-3 overflow-y-auto daw-scroll">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#2B303A] pb-3">
        <div className="flex items-start gap-3 min-w-0">
          <Plug className="w-5 h-5 text-[#4FA686] mt-0.5 shrink-0" />
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-sm font-semibold text-[#ECEEF2]">
                {track.vstPluginName || track.name}
              </span>
              <span className="text-xs text-[#8E96A4]">VST3</span>
              <span className="text-[#454D5E]">·</span>
              <span className="text-xs text-[#E88D3F]">
                Web Preview Mode
              </span>
            </div>
            <p className="text-[11px] font-mono text-[#8E96A4] truncate mt-0.5">
              {track.vstPluginPath || 'C:\\Program Files\\Common Files\\VST3\\Vital.vst3'}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={onOpenVstGuide}
          className="h-8 px-3 rounded-md bg-[#232832] border border-[#343A47] text-xs font-medium text-[#ECEEF2] hover:bg-[#2C3240] transition-colors whitespace-nowrap shrink-0"
        >
          Windows VST3 Setup
        </button>
      </div>

      {/* Preview Synth + Optional Web MIDI Output */}
      <div className="flex flex-wrap items-center justify-between gap-4 text-xs">
        <div className="flex flex-wrap items-center gap-4">
          <label className="flex items-center gap-2 cursor-pointer text-[#ECEEF2]">
            <input
              type="checkbox"
              checked={vp.previewEnabled}
              onChange={(e) => onUpdateVstParams(track.id, { previewEnabled: e.target.checked })}
              className="accent-[#E88D3F] rounded"
            />
            <span>Preview Synth</span>
          </label>

          <label className="flex items-center gap-1.5 text-[#8E96A4]">
            <span>Osc A</span>
            <select
              value={vp.waveformA}
              onChange={(e) => onUpdateVstParams(track.id, { waveformA: e.target.value as OscillatorType })}
              className="h-7 bg-[#111317] border border-[#2B303A] rounded px-2 text-xs text-[#ECEEF2] focus:outline-none focus:border-[#E88D3F]"
            >
              <option value="sawtooth">Saw</option>
              <option value="square">Square</option>
              <option value="triangle">Triangle</option>
              <option value="sine">Sine</option>
            </select>
          </label>

          <label className="flex items-center gap-2 text-[#8E96A4]">
            <span>Detune</span>
            <input
              type="range"
              min={0}
              max={40}
              step={1}
              value={vp.detune}
              onChange={(e) => onUpdateVstParams(track.id, { detune: Number(e.target.value) })}
              className="studio-slider w-16"
            />
          </label>

          <label className="flex items-center gap-2 text-[#8E96A4]">
            <span>Cutoff</span>
            <input
              type="range"
              min={160}
              max={10000}
              step={20}
              value={vp.cutoff}
              onChange={(e) => onUpdateVstParams(track.id, { cutoff: Number(e.target.value) })}
              className="studio-slider w-20"
            />
          </label>
        </div>

        {/* Web MIDI Output for Vital Standalone via loopMIDI */}
        <div className="flex items-center gap-2">
          <span className="text-[#8E96A4] whitespace-nowrap">Web MIDI Out</span>
          <select
            value={vp.midiOutputId ?? ''}
            onChange={(e) => onUpdateVstParams(track.id, { midiOutputId: e.target.value || null })}
            className="h-7 bg-[#111317] border border-[#2B303A] rounded px-2 text-xs text-[#ECEEF2] max-w-[170px] focus:outline-none focus:border-[#E88D3F]"
          >
            <option value="">None</option>
            {midiOutputs.map((out) => (
              <option key={out.id} value={out.id}>
                {out.name}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => void refreshMidiOutputs()}
            className="w-7 h-7 rounded bg-[#111317] border border-[#2B303A] text-[#8E96A4] hover:text-[#ECEEF2] flex items-center justify-center transition-colors"
            title="Refresh MIDI devices (e.g. loopMIDI → Vital Standalone)"
            aria-label="Refresh MIDI devices"
          >
            <RefreshCw className="w-3 h-3" />
          </button>
        </div>
      </div>

      {/* Playable mini keyboard so user can immediately test notes */}
      <PlayablePiano
        baseOctave={3}
        octaveCount={3}
        compact
        onNoteOn={(pitch, vel) => onNoteOn(track, pitch, vel)}
        onNoteOff={(pitch) => onNoteOff(track, pitch)}
      />
    </div>
  );
};
