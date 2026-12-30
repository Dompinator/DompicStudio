import React, { useEffect } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Dices,
  Gamepad2,
  Guitar,
  Layers,
  RotateCcw,
  Sparkles,
  Waves,
  X,
} from 'lucide-react';
import { Track } from '../types/daw';
import {
  AUTOGUN_MAX_SEED,
  MiniOscWave,
  MiniPluginParams,
  createDefaultMiniPluginParams,
  describeAutogunSeed,
  getMiniPluginDef,
  normalizeMiniPluginParams,
} from '../types/miniPlugins';
import { PlayablePiano } from './PlayablePiano';

interface MiniPluginModalProps {
  isOpen: boolean;
  track: Track | null;
  onClose: () => void;
  onUpdatePluginParams: (trackId: string, patch: Partial<MiniPluginParams>) => void;
  onNoteOn: (track: Track, pitch: number, velocity: number) => void;
  onNoteOff: (track: Track, pitch: number) => void;
}

const WAVES: Array<{ id: MiniOscWave; label: string }> = [
  { id: 'sine', label: 'Sin' },
  { id: 'triangle', label: 'Tri' },
  { id: 'sawtooth', label: 'Saw' },
  { id: 'square', label: 'Sqr' },
];

export const MiniPluginModal: React.FC<MiniPluginModalProps> = ({
  isOpen,
  track,
  onClose,
  onUpdatePluginParams,
  onNoteOn,
  onNoteOff,
}) => {
  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  if (!isOpen || !track || track.kind !== 'plugin') return null;

  const params = normalizeMiniPluginParams(track.pluginParams, track.pluginId);
  const def = getMiniPluginDef(params.pluginId);

  const update = (patch: Partial<MiniPluginParams>) => {
    onUpdatePluginParams(track.id, patch);
  };

  const handleRandomize = () => {
    const pickWave = (): MiniOscWave => WAVES[Math.floor(Math.random() * WAVES.length)].id;
    const rnd01 = (min = 0.05, max = 0.95) =>
      Number((min + Math.random() * (max - min)).toFixed(2));
    const seed = 1 + Math.floor(Math.random() * 9999);

    if (def.id === '3xosc') {
      const semiChoices = [-24, -12, -7, 0, 0, 7, 12];
      update({
        mode: Math.floor(Math.random() * def.modes.length),
        osc1Wave: pickWave(),
        osc2Wave: pickWave(),
        osc3Wave: pickWave(),
        osc2Semi: semiChoices[Math.floor(Math.random() * semiChoices.length)],
        osc3Semi: semiChoices[Math.floor(Math.random() * semiChoices.length)],
        osc1Detune: Math.round(-28 + Math.random() * 56),
        osc2Detune: Math.round(-28 + Math.random() * 56),
        osc3Detune: Math.round(-16 + Math.random() * 32),
        osc1Level: rnd01(0.45, 1.0),
        osc2Level: rnd01(0.2, 0.95),
        osc3Level: rnd01(0.2, 0.95),
        k1: rnd01(0.25, 0.98),
        k2: rnd01(0.05, 0.72),
        k3: rnd01(0.01, 0.45),
        k4: rnd01(0.1, 0.8),
        seed,
      });
    } else if (def.id === 'retro') {
      update({
        mode: Math.floor(Math.random() * def.modes.length),
        k1: rnd01(0.05, 0.85),
        k2: rnd01(0.0, 0.65),
        k3: rnd01(0.0, 0.7),
        k4: rnd01(0.0, 0.35),
        glideEnabled: Math.random() > 0.25,
        glideMs: Math.round(25 + Math.random() * 190),
        seed,
      });
    } else if (def.id === 'autogun') {
      const safeBigSeed = 1 + Math.floor(Math.random() * AUTOGUN_MAX_SEED);
      update({
        seed: safeBigSeed,
      });
    } else {
      update({
        mode: Math.floor(Math.random() * def.modes.length),
        k1: rnd01(0.25, 0.95),
        k2: rnd01(0.05, 0.95),
        k3: rnd01(0.05, 0.8),
        k4: rnd01(0.1, 0.95),
        seed,
      });
    }
  };

  const handleReset = () => {
    update(createDefaultMiniPluginParams(def.id));
  };

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label={`${def.name} Plugin Window`}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[780px] rounded-xl bg-[#161A22] border border-[#323846] shadow-2xl flex flex-col overflow-hidden"
      >
        {/* Window Title Bar */}
        <div className="shrink-0 px-4 py-2.5 bg-[#1B2029] border-b border-[#2B303A] flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <div
              className="w-8 h-8 rounded-lg flex items-center justify-center border border-[#323947] shrink-0"
              style={{ backgroundColor: `${def.accent}1E` }}
            >
              {def.id === '3xosc' ? (
                <Layers className="w-4 h-4" style={{ color: def.accent }} />
              ) : def.id === 'retro' ? (
                <Gamepad2 className="w-4 h-4" style={{ color: def.accent }} />
              ) : def.id === 'autogun' ? (
                <Dices className="w-4 h-4" style={{ color: def.accent }} />
              ) : (
                <Guitar className="w-4 h-4" style={{ color: def.accent }} />
              )}
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="text-sm font-bold text-[#ECEEF2] tracking-wide">
                  {def.name}
                </span>
                <span
                  className="px-1.5 py-0.5 rounded text-[9.5px] font-semibold uppercase tracking-wider border"
                  style={{
                    color: def.accent,
                    borderColor: `${def.accent}55`,
                    backgroundColor: `${def.accent}15`,
                  }}
                >
                  {def.category} VST
                </span>
                <span className="text-[11px] text-[#8E96A4] truncate">
                  · {track.name}
                </span>
              </div>
              <p className="text-[11px] text-[#8E96A4] truncate">{def.tagline}</p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={handleRandomize}
              className="h-7 px-2.5 rounded bg-[#232834] hover:bg-[#2D3445] border border-[#353C4B] hover:border-[#E86BB8]/70 text-[11px] font-semibold text-[#ECEEF2] flex items-center gap-1.5 transition-colors"
              title="Generate a random sound preset"
            >
              <Dices className="w-3.5 h-3.5 text-[#E86BB8]" />
              <span>Randomize</span>
            </button>

            <button
              type="button"
              onClick={handleReset}
              className="w-7 h-7 rounded bg-[#111317] hover:bg-[#232834] border border-[#2B303A] text-[#8E96A4] hover:text-[#ECEEF2] flex items-center justify-center transition-colors"
              title="Reset plugin to default preset"
              aria-label="Reset plugin"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              onClick={onClose}
              className="w-7 h-7 rounded flex items-center justify-center text-[#8E96A4] hover:text-[#ECEEF2] hover:bg-[#232834] transition-colors"
              title="Close plugin window (Esc)"
              aria-label="Close"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Mode Bar */}
        <div className="shrink-0 px-4 py-2 bg-[#13171F] border-b border-[#252A34] flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-[#6B7382]">
              {def.modeLabel}:
            </span>
            <div className="flex items-center gap-1 flex-wrap">
              {def.modes.map((m, idx) => {
                const active = params.mode === idx;
                return (
                  <button
                    key={m}
                    type="button"
                    onClick={() => update({ mode: idx })}
                    className={`px-2 py-1 rounded text-[11px] font-medium transition-colors border ${
                      active
                        ? 'text-[#ECEEF2] border-[#3F485A]'
                        : 'bg-[#111317] text-[#8E96A4] border-[#262B36] hover:text-[#ECEEF2]'
                    }`}
                    style={
                      active
                        ? { backgroundColor: `${def.accent}24`, borderColor: `${def.accent}88` }
                        : undefined
                    }
                  >
                    {m}
                  </button>
                );
              })}
            </div>
          </div>
          <span className="text-[10px] font-mono text-[#64748B]">
            Preset #{params.seed.toLocaleString()}
          </span>
        </div>

        {/* Plugin Specific Faceplate */}
        <div className="p-4 space-y-3.5 bg-[#151922]">
          {def.id === '3xosc' && (
            <>
              {/* 3 Independent Oscillators */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
                {[
                  {
                    idx: 1,
                    title: 'OSC 1 · Lead',
                    wave: params.osc1Wave ?? 'sawtooth',
                    onWave: (w: MiniOscWave) => update({ osc1Wave: w }),
                    semi: 0,
                    onSemi: undefined,
                    detune: params.osc1Detune ?? -8,
                    onDetune: (v: number) => update({ osc1Detune: v }),
                    level: params.osc1Level ?? 0.85,
                    onLevel: (v: number) => update({ osc1Level: v }),
                  },
                  {
                    idx: 2,
                    title: 'OSC 2 · Layer',
                    wave: params.osc2Wave ?? 'square',
                    onWave: (w: MiniOscWave) => update({ osc2Wave: w }),
                    semi: params.osc2Semi ?? 0,
                    onSemi: (v: number) => update({ osc2Semi: v }),
                    detune: params.osc2Detune ?? 8,
                    onDetune: (v: number) => update({ osc2Detune: v }),
                    level: params.osc2Level ?? 0.55,
                    onLevel: (v: number) => update({ osc2Level: v }),
                  },
                  {
                    idx: 3,
                    title: 'OSC 3 · Sub/Harm',
                    wave: params.osc3Wave ?? 'sine',
                    onWave: (w: MiniOscWave) => update({ osc3Wave: w }),
                    semi: params.osc3Semi ?? -12,
                    onSemi: (v: number) => update({ osc3Semi: v }),
                    detune: params.osc3Detune ?? 0,
                    onDetune: (v: number) => update({ osc3Detune: v }),
                    level: params.osc3Level ?? 0.65,
                    onLevel: (v: number) => update({ osc3Level: v }),
                  },
                ].map((osc) => (
                  <div
                    key={osc.idx}
                    className="rounded-lg bg-[#111317] border border-[#262B36] p-2.5 space-y-2.5"
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-bold text-[#F59E0B] tracking-wide">
                        {osc.title}
                      </span>
                      <div className="flex items-center gap-0.5">
                        {WAVES.map((w) => (
                          <button
                            key={w.id}
                            type="button"
                            onClick={() => osc.onWave(w.id)}
                            className={`px-1.5 py-0.5 rounded text-[10px] font-medium transition-colors ${
                              osc.wave === w.id
                                ? 'bg-[#F59E0B] text-[#111317] font-semibold'
                                : 'bg-[#1A1F28] text-[#8E96A4] hover:text-[#ECEEF2]'
                            }`}
                          >
                            {w.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      {osc.onSemi && (
                        <label
                          className="block space-y-0.5"
                          onDoubleClick={() => osc.onSemi!(0)}
                          title="Pitch (Double-click to reset to 0 st)"
                        >
                          <div className="flex justify-between text-[10.5px]">
                            <span className="text-[#8E96A4]">Pitch (Semi)</span>
                            <span className="font-mono text-[#ECEEF2]">
                              {osc.semi > 0 ? `+${osc.semi}` : osc.semi} st
                            </span>
                          </div>
                          <input
                            type="range"
                            min={-24}
                            max={24}
                            step={1}
                            value={osc.semi}
                            onChange={(e) => osc.onSemi!(Number(e.target.value))}
                            onDoubleClick={(e) => {
                              e.stopPropagation();
                              osc.onSemi!(0);
                            }}
                            className="w-full h-1.5 accent-[#F59E0B] cursor-pointer"
                          />
                        </label>
                      )}

                      <label
                        className="block space-y-0.5"
                        onDoubleClick={() => osc.onDetune(0)}
                        title="Detune (Double-click to reset to 0 ct)"
                      >
                        <div className="flex justify-between text-[10.5px]">
                          <span className="text-[#8E96A4]">Detune</span>
                          <span className="font-mono text-[#ECEEF2]">
                            {osc.detune > 0 ? `+${osc.detune}` : osc.detune} ct
                          </span>
                        </div>
                        <input
                          type="range"
                          min={-50}
                          max={50}
                          step={1}
                          value={osc.detune}
                          onChange={(e) => osc.onDetune(Number(e.target.value))}
                          onDoubleClick={(e) => {
                            e.stopPropagation();
                            osc.onDetune(0);
                          }}
                          className="w-full h-1.5 accent-[#F59E0B] cursor-pointer"
                        />
                      </label>

                      <label
                        className="block space-y-0.5"
                        onDoubleClick={() => {
                          const defLvl =
                            osc.idx === 1
                              ? def.defaults.osc1Level ?? 0.8
                              : osc.idx === 2
                              ? def.defaults.osc2Level ?? 0.6
                              : def.defaults.osc3Level ?? 0.5;
                          osc.onLevel(defLvl);
                        }}
                        title="Mix Level (Double-click to reset)"
                      >
                        <div className="flex justify-between text-[10.5px]">
                          <span className="text-[#8E96A4]">Mix Level</span>
                          <span className="font-mono text-[#ECEEF2]">
                            {Math.round(osc.level * 100)}%
                          </span>
                        </div>
                        <input
                          type="range"
                          min={0}
                          max={1}
                          step={0.01}
                          value={osc.level}
                          onChange={(e) => osc.onLevel(Number(e.target.value))}
                          onDoubleClick={(e) => {
                            e.stopPropagation();
                            const defLvl =
                              osc.idx === 1
                                ? def.defaults.osc1Level ?? 0.8
                                : osc.idx === 2
                                ? def.defaults.osc2Level ?? 0.6
                                : def.defaults.osc3Level ?? 0.5;
                            osc.onLevel(defLvl);
                          }}
                          className="w-full h-1.5 accent-[#F59E0B] cursor-pointer"
                        />
                      </label>
                    </div>
                  </div>
                ))}
              </div>

              {/* Filter & Envelope */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 rounded-lg bg-[#111317] border border-[#262B36] p-3">
                {[
                  { key: 'k1' as const, label: 'Filter Cutoff', val: params.k1 },
                  { key: 'k2' as const, label: 'Resonance', val: params.k2 },
                  { key: 'k3' as const, label: 'Attack', val: params.k3 },
                  { key: 'k4' as const, label: 'Release', val: params.k4 },
                ].map((s) => (
                  <label
                    key={s.key}
                    className="block space-y-1 cursor-pointer"
                    onDoubleClick={() => update({ [s.key]: def.defaults[s.key] })}
                    title={`${s.label} (Double-click to reset)`}
                  >
                    <div className="flex justify-between text-[11px]">
                      <span className="text-[#C5CBD6] font-medium">{s.label}</span>
                      <span className="font-mono text-[10px] text-[#8E96A4]">
                        {Math.round(s.val * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.01}
                      value={s.val}
                      onChange={(e) => update({ [s.key]: Number(e.target.value) })}
                      onDoubleClick={(e) => {
                        e.stopPropagation();
                        update({ [s.key]: def.defaults[s.key] });
                      }}
                      className="w-full h-1.5 accent-[#F59E0B] cursor-pointer"
                    />
                  </label>
                ))}
              </div>
            </>
          )}

          {def.id === 'retro' && (
            <>
              {/* Dedicated Glide Control Strip */}
              <div className="rounded-lg bg-[#111317] border border-[#262B36] p-3 flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => update({ glideEnabled: !params.glideEnabled })}
                    className={`h-8 px-3 rounded-md text-xs font-bold tracking-wide uppercase border transition-colors ${
                      params.glideEnabled
                        ? 'bg-[#34D399]/20 border-[#34D399] text-[#6EE7B7]'
                        : 'bg-[#181C24] border-[#2E3442] text-[#8E96A4] hover:text-[#ECEEF2]'
                    }`}
                  >
                    Glide: {params.glideEnabled ? 'ON' : 'OFF'}
                  </button>
                  <span className="text-[11px] text-[#8E96A4]">
                    Smoothly slides pitch from the previous played note
                  </span>
                </div>

                <label
                  className="flex items-center gap-3 min-w-[220px] flex-1 max-w-xs cursor-pointer"
                  onDoubleClick={() => update({ glideMs: def.defaults.glideMs ?? 75 })}
                  title="Glide Time (Double-click to reset)"
                >
                  <span className="text-[11px] font-medium text-[#C5CBD6] whitespace-nowrap">
                    Glide Time
                  </span>
                  <input
                    type="range"
                    min={10}
                    max={350}
                    step={5}
                    disabled={!params.glideEnabled}
                    value={params.glideMs ?? 75}
                    onChange={(e) => update({ glideMs: Number(e.target.value) })}
                    onDoubleClick={(e) => {
                      e.stopPropagation();
                      update({ glideMs: def.defaults.glideMs ?? 75 });
                    }}
                    className="flex-1 h-1.5 accent-[#34D399] cursor-pointer disabled:opacity-40"
                  />
                  <span className="font-mono text-[11px] text-[#6EE7B7] w-12 text-right tabular-nums">
                    {params.glideMs ?? 75}ms
                  </span>
                </label>
              </div>

              {/* Chip Shaping Sliders */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 rounded-lg bg-[#111317] border border-[#262B36] p-3">
                {[
                  { key: 'k1' as const, label: 'Bit Crunch / Drive', val: params.k1 },
                  { key: 'k2' as const, label: 'Chip Vibrato', val: params.k2 },
                  { key: 'k3' as const, label: 'Pitch Snap', val: params.k3 },
                  { key: 'k4' as const, label: 'Chip Noise Mix', val: params.k4 },
                ].map((s) => (
                  <label
                    key={s.key}
                    className="block space-y-1 cursor-pointer"
                    onDoubleClick={() => update({ [s.key]: def.defaults[s.key] })}
                    title={`${s.label} (Double-click to reset)`}
                  >
                    <div className="flex justify-between text-[11px]">
                      <span className="text-[#C5CBD6] font-medium">{s.label}</span>
                      <span className="font-mono text-[10px] text-[#8E96A4]">
                        {Math.round(s.val * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.01}
                      value={s.val}
                      onChange={(e) => update({ [s.key]: Number(e.target.value) })}
                      onDoubleClick={(e) => {
                        e.stopPropagation();
                        update({ [s.key]: def.defaults[s.key] });
                      }}
                      className="w-full h-1.5 accent-[#34D399] cursor-pointer"
                    />
                  </label>
                ))}
              </div>
            </>
          )}

          {def.id === 'pluck' && (
            <>
              {/* Visual Physical String Waveguide Preview */}
              <div className="rounded-lg bg-[#111317] border border-[#262B36] px-4 py-3 space-y-2">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="font-semibold text-[#38BDF8] flex items-center gap-1.5">
                    <Waves className="w-3.5 h-3.5" />
                    Karplus-Strong Waveguide String Model
                  </span>
                  <span className="text-[10.5px] font-mono text-[#8E96A4]">
                    Pick Pos: {Math.round((0.06 + params.k2 * 0.44) * 100)}% · Decay:{' '}
                    {(0.3 + params.k1 * 2.4).toFixed(1)}s
                  </span>
                </div>
                <svg viewBox="0 0 600 54" className="w-full h-12 rounded bg-[#0C0E13] border border-[#212632]">
                  {/* Bridge & Nut markers */}
                  <line x1="16" y1="8" x2="16" y2="46" stroke="#475569" strokeWidth="2" />
                  <line x1="584" y1="8" x2="584" y2="46" stroke="#475569" strokeWidth="2" />
                  {/* Plucked Triangle String */}
                  {(() => {
                    const pickX = 16 + (0.06 + params.k2 * 0.44) * 568;
                    const amp = 12 + (1 - params.k3 * 0.5) * 8;
                    return (
                      <>
                        <polyline
                          fill="none"
                          stroke="#38BDF8"
                          strokeWidth="2"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          points={`16,27 ${pickX.toFixed(1)},${(27 - amp).toFixed(1)} 584,27`}
                        />
                        <polyline
                          fill="none"
                          stroke="#38BDF8"
                          strokeOpacity="0.3"
                          strokeWidth="1.5"
                          strokeDasharray="4 3"
                          points={`16,27 ${pickX.toFixed(1)},${(27 + amp).toFixed(1)} 584,27`}
                        />
                        <circle cx={pickX} cy={27 - amp} r="4.5" fill="#FBBF24" />
                      </>
                    );
                  })()}
                </svg>
              </div>

              {/* Physical Waveguide Sliders */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 rounded-lg bg-[#111317] border border-[#262B36] p-3">
                {[
                  { key: 'k1' as const, label: 'String Decay', val: params.k1 },
                  { key: 'k2' as const, label: 'Pick Position', val: params.k2 },
                  { key: 'k3' as const, label: 'String Damping', val: params.k3 },
                  { key: 'k4' as const, label: 'Body Resonance', val: params.k4 },
                ].map((s) => (
                  <label
                    key={s.key}
                    className="block space-y-1 cursor-pointer"
                    onDoubleClick={() => update({ [s.key]: def.defaults[s.key] })}
                    title={`${s.label} (Double-click to reset)`}
                  >
                    <div className="flex justify-between text-[11px]">
                      <span className="text-[#C5CBD6] font-medium">{s.label}</span>
                      <span className="font-mono text-[10px] text-[#8E96A4]">
                        {Math.round(s.val * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.01}
                      value={s.val}
                      onChange={(e) => update({ [s.key]: Number(e.target.value) })}
                      onDoubleClick={(e) => {
                        e.stopPropagation();
                        update({ [s.key]: def.defaults[s.key] });
                      }}
                      className="w-full h-1.5 accent-[#38BDF8] cursor-pointer"
                    />
                  </label>
                ))}
              </div>
            </>
          )}

          {def.id === 'autogun' && (() => {
            const meta = describeAutogunSeed(params.seed, params.mode);
            const stepSeed = (delta: number) => {
              const next = Math.max(1, Math.min(AUTOGUN_MAX_SEED, params.seed + delta));
              update({ seed: next });
            };
            return (
              <>
                {/* Central Autogun Preset Browser & Harmonic DNA */}
                <div className="rounded-lg bg-[#111317] border border-[#262B36] p-4 flex flex-col gap-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-base font-bold text-[#ECEEF2] tracking-tight">
                          {meta.name}
                        </span>
                        <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-[#E86BB8]/15 border border-[#E86BB8]/45 text-[#F4A6D6]">
                          {meta.engineLabel}
                        </span>
                        <span className="text-[11px] text-[#8E96A4]">· {meta.character}</span>
                      </div>
                      <p className="text-[11px] text-[#6B7382] mt-0.5">
                        Preset #{meta.seed.toLocaleString()} of 4,294,967,295 — same number always recalls the exact same sound
                      </p>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => stepSeed(-1)}
                        className="w-8 h-8 rounded bg-[#1A1F28] hover:bg-[#252C3B] border border-[#2F3747] text-[#C5CBD6] hover:text-[#ECEEF2] flex items-center justify-center transition-colors"
                        title="Previous preset seed"
                        aria-label="Previous preset"
                      >
                        <ChevronLeft className="w-4 h-4" />
                      </button>

                      <input
                        type="number"
                        min={1}
                        max={AUTOGUN_MAX_SEED}
                        value={params.seed}
                        onChange={(e) => {
                          const raw = Math.round(Number(e.target.value));
                          if (!Number.isFinite(raw)) return;
                          update({ seed: Math.max(1, Math.min(AUTOGUN_MAX_SEED, raw)) });
                        }}
                        className="w-32 h-8 px-2 rounded bg-[#0C0E13] border border-[#323A4A] focus:border-[#E86BB8] text-xs font-mono tabular-nums text-center text-[#ECEEF2] focus:outline-none"
                        aria-label="Preset seed number"
                      />

                      <button
                        type="button"
                        onClick={() => stepSeed(1)}
                        className="w-8 h-8 rounded bg-[#1A1F28] hover:bg-[#252C3B] border border-[#2F3747] text-[#C5CBD6] hover:text-[#ECEEF2] flex items-center justify-center transition-colors"
                        title="Next preset seed"
                        aria-label="Next preset"
                      >
                        <ChevronRight className="w-4 h-4" />
                      </button>

                      <button
                        type="button"
                        onClick={handleRandomize}
                        className="h-8 px-3 rounded bg-[#E86BB8]/20 hover:bg-[#E86BB8]/30 border border-[#E86BB8]/70 text-xs font-bold text-[#F9C6E5] flex items-center gap-1.5 transition-colors"
                        title="Roll a brand new random sound from 4.29 billion seeds"
                      >
                        <Dices className="w-3.5 h-3.5" />
                        <span>Randomize</span>
                      </button>
                    </div>
                  </div>

                  {/* Deterministic Harmonic DNA Fingerprint */}
                  <div className="h-14 rounded bg-[#0C0E13] border border-[#212632] px-3 py-2 flex items-end gap-1.5">
                    {meta.bars.map((h, i) => (
                      <div
                        key={i}
                        className="flex-1 rounded-t transition-all duration-150"
                        style={{
                          height: `${Math.round(h * 100)}%`,
                          backgroundColor: i % 2 === 0 ? '#E86BB8' : '#A78BFA',
                          opacity: 0.45 + h * 0.55,
                        }}
                      />
                    ))}
                  </div>
                </div>

                {/* 4 Minimal Autogun Macro Controls */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 rounded-lg bg-[#111317] border border-[#262B36] p-3">
                  {[
                    { key: 'k1' as const, label: 'Level', val: params.k1 },
                    { key: 'k2' as const, label: 'Body / Presence', val: params.k2 },
                    { key: 'k3' as const, label: 'Space / Shimmer', val: params.k3 },
                    { key: 'k4' as const, label: 'Tone', val: params.k4 },
                  ].map((s) => (
                    <label
                      key={s.key}
                      className="block space-y-1 cursor-pointer"
                      onDoubleClick={() => update({ [s.key]: def.defaults[s.key] })}
                      title={`${s.label} (Double-click to reset)`}
                    >
                      <div className="flex justify-between text-[11px]">
                        <span className="text-[#C5CBD6] font-medium">{s.label}</span>
                        <span className="font-mono text-[10px] text-[#8E96A4]">
                          {Math.round(s.val * 100)}%
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={1}
                        step={0.01}
                        value={s.val}
                        onChange={(e) => update({ [s.key]: Number(e.target.value) })}
                        onDoubleClick={(e) => {
                          e.stopPropagation();
                          update({ [s.key]: def.defaults[s.key] });
                        }}
                        className="w-full h-1.5 accent-[#E86BB8] cursor-pointer"
                      />
                    </label>
                  ))}
                </div>
              </>
            );
          })()}
        </div>

        {/* Built-in Popout Playable Keyboard */}
        <div className="shrink-0 px-4 pb-3 pt-2 bg-[#12151C] border-t border-[#262B36]">
          <PlayablePiano
            baseOctave={params.octave}
            size="compact"
            onChangeOctave={(oct) => update({ octave: oct })}
            onNoteOn={(pitch, vel) => onNoteOn(track, pitch, vel)}
            onNoteOff={(pitch) => onNoteOff(track, pitch)}
          />
          <div className="mt-1.5 flex items-center justify-between text-[10px] text-[#64748B]">
            <span className="flex items-center gap-1">
              <Sparkles className="w-3 h-3 text-[#E88D3F]" />
              Play keys with mouse or Z–M / Q–P · Track Effects work in the bottom Effects rack
            </span>
            <span>Standalone Plugin Window</span>
          </div>
        </div>
      </div>
    </div>
  );
};
