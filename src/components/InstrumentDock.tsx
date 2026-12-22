import React, { useEffect, useRef, useState } from 'react';
import {
  Plug,
  Piano,
  RefreshCw,
  Folder,
  ChevronRight,
  Check,
  ChevronDown,
} from 'lucide-react';
import {
  INSTRUMENT_CATEGORIES,
  InstrumentCategoryId,
  PianoParams,
  PianoPresetId,
  Track,
  VstPreviewParams,
  getInstrumentMeta,
} from '../types/daw';
import {
  HostHealthStatus,
  MidiOutputInfo,
  getWindowClientOrigin,
  vstBridge,
  webMidiManager,
} from '../audio/vstBridge';
import { PlayablePiano } from './PlayablePiano';

interface InstrumentDockProps {
  track: Track | null;
  hostStatus: HostHealthStatus;
  onUpdatePianoParams: (trackId: string, patch: Partial<PianoParams>) => void;
  onUpdateVstParams: (trackId: string, patch: Partial<VstPreviewParams>) => void;
  onNoteOn: (track: Track, pitch: number, velocity: number) => void;
  onNoteOff: (track: Track, pitch: number) => void;
  onOpenVstGuide: () => void;
  onQuickAddInstrument: () => void;
  suspendEmbed?: boolean;
}

export const InstrumentDock: React.FC<InstrumentDockProps> = ({
  track,
  hostStatus,
  onUpdatePianoParams,
  onUpdateVstParams,
  onNoteOn,
  onNoteOff,
  onOpenVstGuide,
  onQuickAddInstrument,
  suspendEmbed = false,
}) => {
  const [midiOutputs, setMidiOutputs] = useState<MidiOutputInfo[]>([]);
  const [midiChecked, setMidiChecked] = useState(false);
  const [browserOpen, setBrowserOpen] = useState(false);
  const [hoveredCategory, setHoveredCategory] = useState<InstrumentCategoryId>('piano');
  const [popupPos, setPopupPos] = useState<{ left: number; bottom: number } | null>(null);
  const browserRef = useRef<HTMLDivElement>(null);
  const triggerBtnRef = useRef<HTMLButtonElement>(null);
  const popupRef = useRef<HTMLDivElement>(null);
  const vstEmbedHostRef = useRef<HTMLDivElement>(null);

  const refreshMidiOutputs = async () => {
    const outputs = await webMidiManager.init();
    setMidiOutputs(outputs);
    setMidiChecked(true);
  };

  useEffect(() => {
    if (track?.kind === 'vst' && !midiChecked) {
      void refreshMidiOutputs();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [track?.id, track?.kind]);

  // Keep native VST3 plugin UI docked seamlessly inside the Instrument section on Windows
  const activeTrackId = track?.id ?? null;
  const activeTrackKind = track?.kind ?? null;
  useEffect(() => {
    if (!hostStatus.connected) return;
    if (!activeTrackId || activeTrackKind !== 'vst' || suspendEmbed) {
      void vstBridge.hideAllEditors();
      return;
    }

    let cancelled = false;

    const syncBounds = async () => {
      if (cancelled) return;
      const el = vstEmbedHostRef.current;
      if (!el || document.hidden) {
        await vstBridge.hideAllEditors();
        return;
      }
      const rect = el.getBoundingClientRect();
      if (rect.width < 40 || rect.height < 40) {
        await vstBridge.hideAllEditors();
        return;
      }
      const origin = await getWindowClientOrigin();
      if (cancelled) return;
      if (origin && origin.minimized) {
        await vstBridge.hideAllEditors();
        return;
      }
      const baseX = origin ? origin.x : window.screenX;
      const baseY = origin ? origin.y : window.screenY;
      await vstBridge.syncEmbeddedEditor(
        activeTrackId,
        baseX + rect.left,
        baseY + rect.top,
        rect.width,
        rect.height,
        true
      );
    };

    void syncBounds();
    const ro = new ResizeObserver(() => {
      void syncBounds();
    });
    if (vstEmbedHostRef.current) {
      ro.observe(vstEmbedHostRef.current);
    }
    const onResize = () => void syncBounds();
    const onVisibility = () => void syncBounds();
    window.addEventListener('resize', onResize);
    document.addEventListener('visibilitychange', onVisibility);
    const interval = window.setInterval(() => void syncBounds(), 350);

    return () => {
      cancelled = true;
      ro.disconnect();
      window.removeEventListener('resize', onResize);
      document.removeEventListener('visibilitychange', onVisibility);
      window.clearInterval(interval);
      void vstBridge.hideAllEditors();
    };
  }, [activeTrackId, activeTrackKind, hostStatus.connected, suspendEmbed]);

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

  if (track.kind === 'instrument') {
    const p = track.pianoParams;
    const activeMeta = getInstrumentMeta(p.preset);
    const activeCategoryObj =
      INSTRUMENT_CATEGORIES.find((c) => c.id === hoveredCategory) ?? INSTRUMENT_CATEGORIES[0];

    const handlePickPreset = (presetId: PianoPresetId) => {
      onUpdatePianoParams(track.id, { preset: presetId });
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
                setHoveredCategory(activeMeta.category);
                if (!browserOpen && triggerBtnRef.current) {
                  const rect = triggerBtnRef.current.getBoundingClientRect();
                  const left = Math.max(12, Math.min(rect.left, window.innerWidth - 384));
                  const bottom = Math.max(12, window.innerHeight - rect.top + 8);
                  setPopupPos({ left, bottom });
                  setBrowserOpen(true);
                } else {
                  setBrowserOpen(false);
                }
              }}
              className={`h-9 px-3 rounded-md border flex items-center gap-2.5 text-xs transition-colors ${
                browserOpen
                  ? 'bg-[#252A35] border-[#D96BC9] text-[#ECEEF2]'
                  : 'bg-[#111317] border-[#2B303A] hover:border-[#41495A] text-[#ECEEF2]'
              }`}
              title="Open built-in instrument library"
            >
              <Folder className="w-4 h-4 text-[#D96BC9] shrink-0" />
              <div className="flex items-center gap-1.5 whitespace-nowrap">
                <span className="font-semibold text-[#ECEEF2]">{activeMeta.label}</span>
                <span className="text-[#565F70]">/</span>
                <span className="text-[#8E96A4] capitalize">{activeMeta.category}</span>
              </div>
              <ChevronDown className="w-3.5 h-3.5 text-[#8E96A4] shrink-0" />
            </button>

            {/* Hover-Expanding Two-Column Instrument Folder Popup (fixed height so buttons never jump) */}
            {browserOpen && popupPos && (
              <div
                ref={popupRef}
                className="fixed z-50 flex items-stretch h-[252px] rounded-lg bg-[#1E222A] border border-[#343A47] shadow-2xl overflow-hidden"
                style={{ left: popupPos.left, bottom: popupPos.bottom }}
              >
                {/* Categories column — locked height & top-aligned */}
                <div className="w-40 h-full py-1.5 border-r border-[#2B303A] bg-[#181B21] flex flex-col">
                  {INSTRUMENT_CATEGORIES.map((cat) => {
                    const isHovered = cat.id === hoveredCategory;
                    const containsActive = cat.id === activeMeta.category;
                    return (
                      <button
                        key={cat.id}
                        type="button"
                        onMouseEnter={() => setHoveredCategory(cat.id)}
                        onFocus={() => setHoveredCategory(cat.id)}
                        onClick={() => setHoveredCategory(cat.id)}
                        className={`w-full px-3 py-2 flex items-center justify-between text-xs font-medium transition-colors shrink-0 ${
                          isHovered
                            ? 'bg-[#282D38] text-[#ECEEF2]'
                            : containsActive
                            ? 'text-[#ECEEF2]'
                            : 'text-[#9AA2B1] hover:text-[#ECEEF2]'
                        }`}
                      >
                        <span>{cat.label}</span>
                        <ChevronRight className={`w-3.5 h-3.5 ${isHovered ? 'text-[#D96BC9]' : 'text-[#6B7382]'}`} />
                      </button>
                    );
                  })}
                </div>

                {/* Hovered category instruments submenu — matching fixed height */}
                <div className="w-56 h-full py-1.5 bg-[#1E222A] overflow-y-auto daw-scroll flex flex-col">
                  <div className="px-3 pb-1 pt-0.5 text-[11px] font-medium text-[#8E96A4] shrink-0">
                    {activeCategoryObj.label}
                  </div>
                  {activeCategoryObj.items.map((item) => {
                    const isSelected = p.preset === item.id;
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

  // VST3 Track Instrument Panel (embedded directly inside the Instrument section on Windows)
  if (hostStatus.connected) {
    return (
      <div className="h-full w-full flex flex-col bg-[#111317] overflow-hidden">
        <div
          ref={vstEmbedHostRef}
          className="flex-1 min-h-[160px] w-full flex items-center justify-center bg-[#111317] text-xs text-[#6B7382]"
        >
          <span>Loading {track.vstPluginName || track.name}...</span>
        </div>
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
