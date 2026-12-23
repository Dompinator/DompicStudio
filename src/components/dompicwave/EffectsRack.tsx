import React, { useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, ChevronDown, Plus, Trash2 } from 'lucide-react';
import {
  DompicEqBand,
  DompicEqBandType,
  DompicFxId,
  DompicFxParams,
  DompicLfoTempo,
  DompicModRoute,
  DompicModSourceId,
  DompicModTargetId,
} from '../../types/dompicWave';
import { RotaryKnob } from './RotaryKnob';

interface EffectsRackProps {
  fx: DompicFxParams;
  mods: DompicModRoute[];
  draggingModSource: DompicModSourceId | null;
  onChangeFx: (patch: Partial<DompicFxParams>) => void;
  onDropModSource: (source: DompicModSourceId, target: DompicModTargetId) => void;
  onRemoveMod: (modId: string) => void;
}

const DELAY_TEMPOS: DompicLfoTempo[] = ['1/1', '1/2', '1/4', '1/8', '1/16'];

const AVAILABLE_EFFECTS: Array<{ id: DompicFxId; label: string; summary: string }> = [
  { id: 'eq', label: 'EQ (6-Dot Parametric)', summary: '6 interactive frequency & resonance dots' },
  { id: 'compressor', label: 'Compressor', summary: 'Dynamics threshold, ratio, attack & release' },
  { id: 'delay', label: 'Delay', summary: 'Tempo-synced stereo / ping-pong echo' },
  { id: 'reverb', label: 'Reverb', summary: 'Lush room / hall decay & damping' },
];

const EQ_BAND_TYPES: Array<{ id: DompicEqBandType; label: string }> = [
  { id: 'lowshelf', label: 'Low Shelf' },
  { id: 'peaking', label: 'Bell' },
  { id: 'highshelf', label: 'High Shelf' },
  { id: 'highpass', label: 'Low Cut' },
  { id: 'lowpass', label: 'High Cut' },
];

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

function evalBandDb(band: DompicEqBand, freqHz: number): number {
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
    if (freqHz < band.freqHz) {
      return Math.max(-24, logRatio * 12);
    }
    return Math.min(12, Math.max(0, qScale - 0.7) * 3.5 * Math.exp(-logRatio * logRatio * 6));
  }
  if (band.type === 'lowpass') {
    if (freqHz > band.freqHz) {
      return Math.max(-24, -logRatio * 12);
    }
    return Math.min(12, Math.max(0, qScale - 0.7) * 3.5 * Math.exp(-logRatio * logRatio * 6));
  }
  // peaking bell
  const d = logRatio * qScale * 1.45;
  return band.gainDb * Math.exp(-d * d);
}

export const EffectsRack: React.FC<EffectsRackProps> = ({
  fx,
  mods,
  draggingModSource,
  onChangeFx,
  onDropModSource,
  onRemoveMod,
}) => {
  const [addMenuOpen, setAddMenuOpen] = useState(false);
  const [selectedEqDot, setSelectedEqDot] = useState(0);

  const chain: DompicFxId[] = Array.isArray(fx.chain) ? fx.chain : [];
  const unusedEffects = AVAILABLE_EFFECTS.filter((e) => !chain.includes(e.id));

  const addEffect = (id: DompicFxId) => {
    if (!chain.includes(id)) {
      onChangeFx({
        chain: [...chain, id],
        [id]: { ...fx[id], enabled: true },
      } as Partial<DompicFxParams>);
    }
    setAddMenuOpen(false);
  };

  const removeEffect = (id: DompicFxId) => {
    onChangeFx({ chain: chain.filter((c) => c !== id) });
  };

  const moveEffect = (idx: number, dir: -1 | 1) => {
    const target = idx + dir;
    if (target < 0 || target >= chain.length) return;
    const next = [...chain];
    const tmp = next[idx];
    next[idx] = next[target];
    next[target] = tmp;
    onChangeFx({ chain: next });
  };

  const updateEqBand = (idx: number, patch: Partial<DompicEqBand>) => {
    const nextBands = fx.eq.bands.map((b, i) =>
      i === idx ? { ...b, ...patch } : b
    ) as DompicFxParams['eq']['bands'];
    onChangeFx({ eq: { ...fx.eq, bands: nextBands } });
  };

  // 6-Dot EQ Frequency Curve
  const eqCurve = useMemo(() => {
    const w = 620;
    const h = 132;
    const midY = h / 2;
    const steps = 96;
    const pts: string[] = [];

    for (let i = 0; i <= steps; i++) {
      const f = Math.pow(10, LOG_MIN + (i / steps) * (LOG_MAX - LOG_MIN));
      let db = 0;
      for (const band of fx.eq.bands) {
        db += evalBandDb(band, f);
      }
      const clamped = Math.max(-18, Math.min(18, db));
      const x = (i / steps) * w;
      const y = midY - (clamped / 18) * (midY - 12);
      pts.push(`${i === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`);
    }

    const linePath = pts.join(' ');
    const fillPath = `${linePath} L ${w} ${midY} L 0 ${midY} Z`;

    const dots = fx.eq.bands.map((band) => ({
      band,
      x: freqToNormX(band.freqHz) * w,
      y:
        band.type === 'highpass' || band.type === 'lowpass'
          ? midY - Math.max(-18, Math.min(18, (band.q - 1) * 2.5)) * ((midY - 12) / 18)
          : midY - (Math.max(-18, Math.min(18, band.gainDb)) / 18) * (midY - 12),
    }));

    return { w, h, midY, linePath, fillPath, dots };
  }, [fx.eq.bands]);

  // Compressor Transfer Curve
  const compPath = useMemo(() => {
    const w = 180;
    const h = 72;
    const pts: string[] = [];
    const threshNorm = 1 + fx.compressor.thresholdDb / 48;
    for (let i = 0; i <= 40; i++) {
      const inNorm = i / 40;
      const outNorm =
        inNorm <= threshNorm
          ? inNorm
          : threshNorm + (inNorm - threshNorm) / Math.max(1, fx.compressor.ratio);
      const x = inNorm * w;
      const y = h - 4 - Math.max(0, Math.min(1, outNorm)) * (h - 10);
      pts.push(`${i === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`);
    }
    return pts.join(' ');
  }, [fx.compressor.thresholdDb, fx.compressor.ratio]);

  // Reverb Envelope Curve
  const revPath = useMemo(() => {
    const w = 300;
    const h = 72;
    const durFrac = Math.min(1, fx.reverb.decaySec / 6);
    const pts: string[] = [`M 4 ${h - 6}`, `L ${14 + fx.reverb.size * 18} 10`];
    for (let i = 1; i <= 24; i++) {
      const t = i / 24;
      const x = 14 + fx.reverb.size * 18 + t * (w - 30) * durFrac;
      const amp = Math.pow(1 - t, 1.8 + fx.reverb.damping * 1.6);
      const y = h - 6 - amp * (h - 18);
      pts.push(`L ${x.toFixed(1)} ${y.toFixed(1)}`);
    }
    const linePath = pts.join(' ');
    const lastX = 14 + fx.reverb.size * 18 + (w - 30) * durFrac;
    const fillPath = `${linePath} L ${lastX.toFixed(1)} ${h - 6} L 4 ${h - 6} Z`;
    return { linePath, fillPath };
  }, [fx.reverb]);

  const handleEqDotDrag = (e: React.PointerEvent, bandIdx: number) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    setSelectedEqDot(bandIdx);
    const svg = e.currentTarget.closest('svg');
    if (!svg) return;
    const rect = svg.getBoundingClientRect();
    const startBand = fx.eq.bands[bandIdx];
    const startY = e.clientY;

    const onMove = (ev: PointerEvent) => {
      if (ev.altKey || ev.shiftKey) {
        // Fine resonance adjustment when Alt/Shift held
        const qDelta = (startY - ev.clientY) / 16;
        updateEqBand(bandIdx, {
          q: Math.max(0.3, Math.min(12, startBand.q + qDelta)),
        });
        return;
      }
      const nx = Math.max(0, Math.min(1, (ev.clientX - rect.left) / rect.width));
      const ny = Math.max(0, Math.min(1, (ev.clientY - rect.top) / rect.height));
      const freqHz = normXToFreq(nx);
      const gainDb = Math.max(-18, Math.min(18, (0.5 - ny) * 36 * (132 / 108)));
      updateEqBand(bandIdx, { freqHz, gainDb });
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const activeDot = fx.eq.bands[selectedEqDot] ?? fx.eq.bands[0];

  return (
    <div className="flex-1 min-h-0 p-3 flex flex-col gap-2.5 overflow-hidden">
      {/* Top Toolbar: + Add Effect Button */}
      <div className="flex items-center justify-between gap-3 shrink-0 pb-1 border-b border-[#1E2D45]">
        <div className="flex items-center gap-2">
          <div className="relative">
            <button
              type="button"
              disabled={unusedEffects.length === 0}
              onClick={() => setAddMenuOpen((v) => !v)}
              className="h-8 px-3 rounded-md bg-[#EF4444] text-white text-xs font-bold hover:bg-[#DC2626] disabled:opacity-40 flex items-center gap-1.5 transition-colors"
            >
              <Plus className="w-4 h-4" />
              <span>Add Effect</span>
              <ChevronDown className="w-3.5 h-3.5 opacity-80" />
            </button>

            {addMenuOpen && unusedEffects.length > 0 && (
              <div className="absolute left-0 top-9 z-30 w-64 rounded-lg bg-[#10192B] border border-[#243552] shadow-2xl py-1">
                {unusedEffects.map((eff) => (
                  <button
                    key={eff.id}
                    type="button"
                    onClick={() => addEffect(eff.id)}
                    className="w-full px-3 py-2 text-left hover:bg-[#192640] transition-colors flex flex-col"
                  >
                    <span className="text-xs font-semibold text-[#F1F5F9]">{eff.label}</span>
                    <span className="text-[10px] text-[#94A3B8]">{eff.summary}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
          <span className="text-xs text-[#94A3B8]">
            {chain.length === 0
              ? 'No effects active — click + Add Effect to insert EQ, Compressor, Delay, or Reverb.'
              : `${chain.length} effect${chain.length === 1 ? '' : 's'} in chain`}
          </span>
        </div>
      </div>

      {/* Scrollable Vertical FX Chain List */}
      {chain.length === 0 ? (
        <div className="flex-1 rounded-lg border border-dashed border-[#243552] bg-[#0C1424]/70 flex flex-col items-center justify-center gap-3 p-6 text-center">
          <p className="text-sm font-semibold text-[#E2E8F0]">Empty Effects Chain</p>
          <p className="text-xs text-[#94A3B8] max-w-md">
            Start clean or click <span className="text-[#F87171] font-semibold">+ Add Effect</span> to stack EQ (6 resonance dots), Compressor, Delay, or Reverb.
          </p>
          <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
            {AVAILABLE_EFFECTS.map((eff) => (
              <button
                key={eff.id}
                type="button"
                onClick={() => addEffect(eff.id)}
                className="h-8 px-3 rounded-md bg-[#152036] border border-[#243552] hover:border-[#EF4444] text-xs font-semibold text-[#F1F5F9] flex items-center gap-1.5 transition-colors"
              >
                <Plus className="w-3.5 h-3.5 text-[#EF4444]" />
                <span>{eff.label.split(' ')[0]}</span>
              </button>
            ))}
          </div>
        </div>
      ) : (
        <div className="flex-1 min-h-0 flex flex-col gap-2.5 overflow-y-auto daw-scroll pr-1">
          {chain.map((fxId, chainIdx) => {
            const HeaderActions = (
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  disabled={chainIdx === 0}
                  onClick={() => moveEffect(chainIdx, -1)}
                  className="p-1 rounded text-[#94A3B8] hover:text-white disabled:opacity-30 hover:bg-[#0C1424]"
                  title="Move up"
                >
                  <ArrowUp className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  disabled={chainIdx === chain.length - 1}
                  onClick={() => moveEffect(chainIdx, 1)}
                  className="p-1 rounded text-[#94A3B8] hover:text-white disabled:opacity-30 hover:bg-[#0C1424]"
                  title="Move down"
                >
                  <ArrowDown className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => removeEffect(fxId)}
                  className="p-1 rounded text-[#94A3B8] hover:text-[#FCA5A5] hover:bg-[#0C1424]"
                  title="Remove effect from chain"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            );

            if (fxId === 'eq') {
              return (
                <div
                  key="eq"
                  className={`rounded-md border border-[#243552] bg-[#152036] p-3 flex flex-col gap-2.5 shrink-0 transition-opacity ${
                    fx.eq.enabled ? 'opacity-100' : 'opacity-55'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <button
                      type="button"
                      onClick={() => onChangeFx({ eq: { ...fx.eq, enabled: !fx.eq.enabled } })}
                      className="flex items-center gap-2 text-xs font-bold tracking-wider text-[#F1F5F9]"
                    >
                      <span
                        className={`w-3 h-3 rounded-full border ${
                          fx.eq.enabled
                            ? 'bg-[#EF4444] border-[#FCA5A5] shadow-[0_0_8px_rgba(239,68,68,0.7)]'
                            : 'bg-[#0C1424] border-[#3B527A]'
                        }`}
                      />
                      <span>EQ · 6 BANDS</span>
                    </button>

                    <div className="flex items-center gap-3">
                      <span className="text-[10px] font-mono text-[#94A3B8]">
                        Drag dots for Freq/Gain · Wheel or Resonance knobs for Q
                      </span>
                      {HeaderActions}
                    </div>
                  </div>

                  {/* 6-Dot Interactive Frequency Graph */}
                  <div className="h-[132px] bg-[#0C1424] border border-[#1E2D45] rounded overflow-hidden relative">
                    <svg viewBox={`0 0 ${eqCurve.w} ${eqCurve.h}`} className="w-full h-full">
                      {[50, 100, 200, 500, 1000, 2000, 5000, 10000].map((hz) => {
                        const x = freqToNormX(hz) * eqCurve.w;
                        return (
                          <g key={hz}>
                            <line x1={x} y1={0} x2={x} y2={eqCurve.h} stroke="#17243B" strokeWidth={1} />
                            <text x={x + 3} y={11} fill="#475569" fontSize="9" fontFamily="monospace">
                              {hz >= 1000 ? `${hz / 1000}k` : hz}
                            </text>
                          </g>
                        );
                      })}
                      <line x1={0} y1={eqCurve.midY} x2={eqCurve.w} y2={eqCurve.midY} stroke="#243552" strokeWidth={1.2} />

                      <path
                        d={eqCurve.fillPath}
                        fill={fx.eq.enabled ? 'rgba(239, 68, 68, 0.24)' : 'rgba(100,116,139,0.08)'}
                      />
                      <path
                        d={eqCurve.linePath}
                        fill="none"
                        stroke={fx.eq.enabled ? '#F87171' : '#475569'}
                        strokeWidth={2}
                      />

                      {eqCurve.dots.map((d, idx) => {
                        const isSel = selectedEqDot === idx;
                        return (
                          <g
                            key={d.band.id}
                            className="cursor-move"
                            onPointerDown={(e) => handleEqDotDrag(e, idx)}
                            onWheel={(e) => {
                              e.preventDefault();
                              setSelectedEqDot(idx);
                              const delta = e.deltaY < 0 ? 0.35 : -0.35;
                              updateEqBand(idx, {
                                q: Math.max(0.3, Math.min(12, d.band.q + delta)),
                              });
                            }}
                          >
                            <circle
                              cx={d.x}
                              cy={d.y}
                              r={isSel ? 11 : 8.5}
                              fill={isSel ? '#EF4444' : '#0F172A'}
                              stroke="#FCA5A5"
                              strokeWidth={isSel ? 2.2 : 1.5}
                            />
                            <text
                              x={d.x}
                              y={d.y + 3.2}
                              textAnchor="middle"
                              fill="#FFFFFF"
                              fontSize="9.5"
                              fontWeight="bold"
                            >
                              {idx + 1}
                            </text>
                          </g>
                        );
                      })}
                    </svg>
                  </div>

                  {/* Dot Selector + Selected Band Freq/Gain/Resonance + All 6 Resonance Quick Strip */}
                  <div className="flex flex-wrap items-center justify-between gap-3 bg-[#0C1424] border border-[#1E2D45] rounded p-2">
                    <div className="flex items-center gap-1">
                      {fx.eq.bands.map((b, idx) => (
                        <button
                          key={b.id}
                          type="button"
                          onClick={() => setSelectedEqDot(idx)}
                          className={`px-2 py-1 rounded text-[10px] font-mono border transition-colors ${
                            selectedEqDot === idx
                              ? 'bg-[#EF4444] border-[#FCA5A5] text-white font-bold'
                              : 'bg-[#152036] border-[#243552] text-[#94A3B8] hover:text-white'
                          }`}
                          title={`Dot ${idx + 1}: ${Math.round(b.freqHz)} Hz · Gain ${b.gainDb.toFixed(1)} dB · Res Q ${b.q.toFixed(2)}`}
                        >
                          D{idx + 1}
                        </button>
                      ))}

                      <select
                        value={activeDot.type}
                        onChange={(e) =>
                          updateEqBand(selectedEqDot, { type: e.target.value as DompicEqBandType })
                        }
                        className="ml-2 h-7 bg-[#152036] border border-[#243552] rounded px-2 text-[11px] text-[#F1F5F9] focus:outline-none"
                      >
                        {EQ_BAND_TYPES.map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.label}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="flex items-center gap-4">
                      <RotaryKnob
                        label={`D${selectedEqDot + 1} FREQ`}
                        value={activeDot.freqHz}
                        min={20}
                        max={20000}
                        logarithmic
                        size={32}
                        accentColor="#EF4444"
                        formatValue={(v) => (v >= 1000 ? `${(v / 1000).toFixed(1)}k` : `${Math.round(v)}Hz`)}
                        onChange={(v) => updateEqBand(selectedEqDot, { freqHz: v })}
                      />
                      <RotaryKnob
                        label={`D${selectedEqDot + 1} GAIN`}
                        value={activeDot.gainDb}
                        min={-18}
                        max={18}
                        defaultValue={0}
                        size={32}
                        accentColor="#EF4444"
                        formatValue={(v) => `${v >= 0 ? '+' : ''}${v.toFixed(1)}dB`}
                        onChange={(v) => updateEqBand(selectedEqDot, { gainDb: v })}
                      />
                      <RotaryKnob
                        label={`D${selectedEqDot + 1} RES (Q)`}
                        value={activeDot.q}
                        min={0.3}
                        max={12}
                        defaultValue={1}
                        logarithmic
                        size={32}
                        accentColor="#EF4444"
                        formatValue={(v) => v.toFixed(2)}
                        onChange={(v) => updateEqBand(selectedEqDot, { q: v })}
                      />
                    </div>

                    {/* All 6 Dots Resonance Quick Adjust */}
                    <div className="flex items-center gap-2 border-l border-[#1E2D45] pl-3">
                      {fx.eq.bands.map((b, idx) => (
                        <RotaryKnob
                          key={`q_${b.id}`}
                          label={`Q${idx + 1}`}
                          value={b.q}
                          min={0.3}
                          max={12}
                          defaultValue={idx === 0 || idx === 5 ? 0.75 : 1}
                          logarithmic
                          size={26}
                          accentColor={selectedEqDot === idx ? '#F87171' : '#EF4444'}
                          formatValue={(v) => v.toFixed(1)}
                          onChange={(v) => {
                            setSelectedEqDot(idx);
                            updateEqBand(idx, { q: v });
                          }}
                        />
                      ))}
                    </div>
                  </div>
                </div>
              );
            }

            if (fxId === 'compressor') {
              return (
                <div
                  key="compressor"
                  className={`rounded-md border border-[#243552] bg-[#152036] p-3 flex items-center justify-between gap-4 shrink-0 transition-opacity ${
                    fx.compressor.enabled ? 'opacity-100' : 'opacity-55'
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-[200px]">
                    <button
                      type="button"
                      onClick={() =>
                        onChangeFx({ compressor: { ...fx.compressor, enabled: !fx.compressor.enabled } })
                      }
                      className="flex items-center gap-2 text-xs font-bold tracking-wider text-[#F1F5F9]"
                    >
                      <span
                        className={`w-3 h-3 rounded-full border ${
                          fx.compressor.enabled
                            ? 'bg-[#EF4444] border-[#FCA5A5] shadow-[0_0_8px_rgba(239,68,68,0.7)]'
                            : 'bg-[#0C1424] border-[#3B527A]'
                        }`}
                      />
                      <span>COMPRESSOR</span>
                    </button>
                    <div className="w-28 h-14 bg-[#0C1424] border border-[#1E2D45] rounded overflow-hidden px-1">
                      <svg viewBox="0 0 180 72" className="w-full h-full">
                        <line x1={0} y1={68} x2={180} y2={4} stroke="#1D2C46" strokeDasharray="3 3" strokeWidth={1} />
                        <path
                          d={compPath}
                          fill="none"
                          stroke={fx.compressor.enabled ? '#EF4444' : '#475569'}
                          strokeWidth={2.2}
                        />
                      </svg>
                    </div>
                  </div>

                  <div className="flex items-center gap-4">
                    <RotaryKnob
                      label="THRESH"
                      value={fx.compressor.thresholdDb}
                      min={-48}
                      max={0}
                      defaultValue={-16}
                      size={34}
                      accentColor="#EF4444"
                      formatValue={(v) => `${v.toFixed(0)}dB`}
                      onChange={(v) => onChangeFx({ compressor: { ...fx.compressor, thresholdDb: v } })}
                    />
                    <RotaryKnob
                      label="RATIO"
                      value={fx.compressor.ratio}
                      min={1}
                      max={20}
                      defaultValue={3.2}
                      size={34}
                      accentColor="#EF4444"
                      formatValue={(v) => `${v.toFixed(1)}:1`}
                      onChange={(v) => onChangeFx({ compressor: { ...fx.compressor, ratio: v } })}
                    />
                    <RotaryKnob
                      label="ATTACK"
                      value={fx.compressor.attackMs}
                      min={1}
                      max={100}
                      defaultValue={12}
                      size={34}
                      accentColor="#EF4444"
                      formatValue={(v) => `${Math.round(v)}ms`}
                      onChange={(v) => onChangeFx({ compressor: { ...fx.compressor, attackMs: v } })}
                    />
                    <RotaryKnob
                      label="RELEASE"
                      value={fx.compressor.releaseMs}
                      min={20}
                      max={500}
                      defaultValue={140}
                      size={34}
                      accentColor="#EF4444"
                      formatValue={(v) => `${Math.round(v)}ms`}
                      onChange={(v) => onChangeFx({ compressor: { ...fx.compressor, releaseMs: v } })}
                    />
                    <RotaryKnob
                      label="GAIN"
                      value={fx.compressor.gainDb}
                      min={-12}
                      max={24}
                      defaultValue={2.5}
                      size={34}
                      accentColor="#EF4444"
                      formatValue={(v) => `${v >= 0 ? '+' : ''}${v.toFixed(1)}dB`}
                      onChange={(v) => onChangeFx({ compressor: { ...fx.compressor, gainDb: v } })}
                    />
                  </div>

                  {HeaderActions}
                </div>
              );
            }

            if (fxId === 'delay') {
              return (
                <div
                  key="delay"
                  className={`rounded-md border border-[#243552] bg-[#152036] p-3 flex items-center justify-between gap-4 shrink-0 transition-opacity ${
                    fx.delay.enabled ? 'opacity-100' : 'opacity-55'
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-[240px]">
                    <button
                      type="button"
                      onClick={() => onChangeFx({ delay: { ...fx.delay, enabled: !fx.delay.enabled } })}
                      className="flex items-center gap-2 text-xs font-bold tracking-wider text-[#F1F5F9]"
                    >
                      <span
                        className={`w-3 h-3 rounded-full border ${
                          fx.delay.enabled
                            ? 'bg-[#EF4444] border-[#FCA5A5] shadow-[0_0_8px_rgba(239,68,68,0.7)]'
                            : 'bg-[#0C1424] border-[#3B527A]'
                        }`}
                      />
                      <span>DELAY</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => onChangeFx({ delay: { ...fx.delay, pingPong: !fx.delay.pingPong } })}
                      className={`h-6 px-2 rounded text-[10px] font-semibold border transition-colors ${
                        fx.delay.pingPong
                          ? 'bg-[#231524] border-[#EF4444] text-[#FCA5A5]'
                          : 'bg-[#0C1424] border-[#1E2D45] text-[#94A3B8]'
                      }`}
                    >
                      {fx.delay.pingPong ? 'Ping-Pong' : 'Stereo'}
                    </button>

                    <select
                      value={fx.delay.tempo}
                      onChange={(e) =>
                        onChangeFx({ delay: { ...fx.delay, tempo: e.target.value as DompicLfoTempo } })
                      }
                      className="h-6 bg-[#0C1424] border border-[#1E2D45] rounded px-1.5 text-[10px] font-mono text-[#F1F5F9] focus:outline-none"
                    >
                      {DELAY_TEMPOS.map((t) => (
                        <option key={t} value={t}>
                          {t}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="flex items-center gap-4">
                    <RotaryKnob
                      label="FEEDBACK"
                      value={fx.delay.feedback}
                      min={0}
                      max={0.88}
                      defaultValue={0.32}
                      size={34}
                      accentColor="#EF4444"
                      formatValue={(v) => `${Math.round(v * 100)}%`}
                      onChange={(v) => onChangeFx({ delay: { ...fx.delay, feedback: v } })}
                    />
                    <RotaryKnob
                      label="CUTOFF"
                      value={fx.delay.cutoffHz}
                      min={250}
                      max={16000}
                      defaultValue={3800}
                      logarithmic
                      size={34}
                      accentColor="#EF4444"
                      formatValue={(v) => (v >= 1000 ? `${(v / 1000).toFixed(1)}k` : `${Math.round(v)}Hz`)}
                      onChange={(v) => onChangeFx({ delay: { ...fx.delay, cutoffHz: v } })}
                    />
                    <RotaryKnob
                      label="MIX"
                      value={fx.delay.mix}
                      min={0}
                      max={1}
                      defaultValue={0.22}
                      size={34}
                      accentColor="#EF4444"
                      formatValue={(v) => `${Math.round(v * 100)}%`}
                      onChange={(v) => onChangeFx({ delay: { ...fx.delay, mix: v } })}
                      modTargetId="fx.delayMix"
                      activeMods={mods}
                      draggingModSource={draggingModSource}
                      onDropModSource={onDropModSource}
                      onRemoveMod={onRemoveMod}
                    />
                  </div>

                  {HeaderActions}
                </div>
              );
            }

            // Reverb
            return (
              <div
                key="reverb"
                className={`rounded-md border border-[#243552] bg-[#152036] p-3 flex items-center justify-between gap-4 shrink-0 transition-opacity ${
                  fx.reverb.enabled ? 'opacity-100' : 'opacity-55'
                }`}
              >
                <div className="flex items-center gap-3 min-w-[200px]">
                  <button
                    type="button"
                    onClick={() => onChangeFx({ reverb: { ...fx.reverb, enabled: !fx.reverb.enabled } })}
                    className="flex items-center gap-2 text-xs font-bold tracking-wider text-[#F1F5F9]"
                  >
                    <span
                      className={`w-3 h-3 rounded-full border ${
                        fx.reverb.enabled
                          ? 'bg-[#EF4444] border-[#FCA5A5] shadow-[0_0_8px_rgba(239,68,68,0.7)]'
                          : 'bg-[#0C1424] border-[#3B527A]'
                      }`}
                    />
                    <span>REVERB</span>
                  </button>
                  <div className="w-28 h-14 bg-[#0C1424] border border-[#1E2D45] rounded overflow-hidden">
                    <svg viewBox="0 0 300 72" preserveAspectRatio="none" className="w-full h-full">
                      <path
                        d={revPath.fillPath}
                        fill={fx.reverb.enabled ? 'rgba(239, 68, 68, 0.24)' : 'rgba(100,116,139,0.08)'}
                      />
                      <path
                        d={revPath.linePath}
                        fill="none"
                        stroke={fx.reverb.enabled ? '#EF4444' : '#475569'}
                        strokeWidth={2}
                      />
                    </svg>
                  </div>
                </div>

                <div className="flex items-center gap-4">
                  <RotaryKnob
                    label="SIZE"
                    value={fx.reverb.size}
                    min={0.1}
                    max={1}
                    defaultValue={0.58}
                    size={34}
                    accentColor="#EF4444"
                    formatValue={(v) => `${Math.round(v * 100)}%`}
                    onChange={(v) => onChangeFx({ reverb: { ...fx.reverb, size: v } })}
                  />
                  <RotaryKnob
                    label="TIME"
                    value={fx.reverb.decaySec}
                    min={0.3}
                    max={6}
                    defaultValue={1.9}
                    size={34}
                    accentColor="#EF4444"
                    formatValue={(v) => `${v.toFixed(1)}s`}
                    onChange={(v) => onChangeFx({ reverb: { ...fx.reverb, decaySec: v } })}
                  />
                  <RotaryKnob
                    label="DAMPING"
                    value={fx.reverb.damping}
                    min={0}
                    max={1}
                    defaultValue={0.45}
                    size={34}
                    accentColor="#EF4444"
                    formatValue={(v) => `${Math.round(v * 100)}%`}
                    onChange={(v) => onChangeFx({ reverb: { ...fx.reverb, damping: v } })}
                  />
                  <RotaryKnob
                    label="LOW CUT"
                    value={fx.reverb.lowCutHz}
                    min={20}
                    max={800}
                    defaultValue={160}
                    logarithmic
                    size={34}
                    accentColor="#EF4444"
                    formatValue={(v) => `${Math.round(v)}Hz`}
                    onChange={(v) => onChangeFx({ reverb: { ...fx.reverb, lowCutHz: v } })}
                  />
                  <RotaryKnob
                    label="MIX"
                    value={fx.reverb.mix}
                    min={0}
                    max={1}
                    defaultValue={0.24}
                    size={34}
                    accentColor="#EF4444"
                    formatValue={(v) => `${Math.round(v * 100)}%`}
                    onChange={(v) => onChangeFx({ reverb: { ...fx.reverb, mix: v } })}
                    modTargetId="fx.reverbMix"
                    activeMods={mods}
                    draggingModSource={draggingModSource}
                    onDropModSource={onDropModSource}
                    onRemoveMod={onRemoveMod}
                  />
                </div>

                {HeaderActions}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
