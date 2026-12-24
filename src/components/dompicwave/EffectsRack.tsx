import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, ChevronDown, Plus, Trash2 } from 'lucide-react';
import { audioEngine } from '../../audio/audioEngine';
import {
  DompicDistortionMode,
  DompicEqBand,
  DompicEqBandType,
  DompicFxId,
  DompicFxParams,
  DompicLfoTempo,
  DompicModRoute,
  DompicModSourceId,
  DompicModTargetId,
  createDefaultMultibandBands,
} from '../../types/dompicWave';
import { useDompicWaveUi } from './DompicWaveContext';
import { RotaryKnob } from './RotaryKnob';
import { MultibandCompVisualizer } from '../fx/MultibandCompVisualizer';
import { DistortionVisualizer } from '../fx/DistortionVisualizer';

interface EffectsRackProps {
  trackId: string;
  fx: DompicFxParams;
  mods: DompicModRoute[];
  draggingModSource: DompicModSourceId | null;
  onChangeFx: (patch: Partial<DompicFxParams>) => void;
  onDropModSource: (source: DompicModSourceId, target: DompicModTargetId) => void;
  onRemoveMod: (modId: string) => void;
}

const DELAY_TEMPOS: DompicLfoTempo[] = [
  '1/1',
  '1/2',
  '1/4',
  '1/4T',
  '1/8',
  '1/8D',
  '1/8T',
  '1/16',
  '1/16T',
  '1/32',
];

const AVAILABLE_EFFECTS: Array<{
  id: DompicFxId;
  label: string;
  summary: string;
  category: string;
  dotColor: string;
}> = [
  // Dynamics
  { id: 'compressor', label: 'Multiband Compressor', summary: '3-band OTT upward/downward dynamics & glue', category: 'Dynamics', dotColor: '#F59E0B' },
  // Tone & Filter
  { id: 'eq', label: 'EQ (6-Dot Parametric)', summary: '6 interactive frequency & resonance dots + live spectrum', category: 'Tone & Filter', dotColor: '#10B981' },
  // Drive & Grit
  { id: 'distortion', label: 'Distortion', summary: 'Soft/Hard Clip, Wavefold, Bitcrush, Downsample & Sub-Safe', category: 'Drive & Grit', dotColor: '#F43F5E' },
  // Modulation & Width
  { id: 'chorus', label: 'Chorus', summary: '2/4-voice stereo shimmer & detune ensemble', category: 'Modulation & Width', dotColor: '#22D3EE' },
  { id: 'phaser', label: 'Phaser', summary: '4/6-stage sweeping allpass notch filter', category: 'Modulation & Width', dotColor: '#22D3EE' },
  { id: 'hyper', label: 'Hyper / Dimension', summary: 'Ultra-wide stereo micro-detune & short room spreader', category: 'Modulation & Width', dotColor: '#22D3EE' },
  // Space & Time
  { id: 'delay', label: 'Delay', summary: 'Tempo-synced stereo / ping-pong echo', category: 'Space & Time', dotColor: '#A855F7' },
  { id: 'reverb', label: 'Reverb', summary: 'Lush room / hall decay & damping', category: 'Space & Time', dotColor: '#A855F7' },
];

const FX_META_BY_ID: Record<DompicFxId, { label: string; dotColor: string; category: string }> =
  AVAILABLE_EFFECTS.reduce((acc, item) => {
    acc[item.id] = { label: item.label, dotColor: item.dotColor, category: item.category };
    return acc;
  }, {} as Record<DompicFxId, { label: string; dotColor: string; category: string }>);

const EQ_BAND_TYPES: Array<{ id: DompicEqBandType; label: string }> = [
  { id: 'lowshelf', label: 'Low Shelf' },
  { id: 'peaking', label: 'Bell' },
  { id: 'highshelf', label: 'High Shelf' },
  { id: 'highpass', label: 'Low Cut' },
  { id: 'lowpass', label: 'High Cut' },
];

const DIST_MODES: Array<{ id: DompicDistortionMode; label: string }> = [
  { id: 'softClip', label: 'Soft Clip' },
  { id: 'hardClip', label: 'Hard Clip' },
  { id: 'tube', label: 'Tube' },
  { id: 'fold', label: 'Wavefold' },
  { id: 'fuzz', label: 'Fuzz' },
  { id: 'bitcrush', label: 'Bitcrush' },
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
  const d = logRatio * qScale * 1.45;
  return band.gainDb * Math.exp(-d * d);
}

export const EffectsRack: React.FC<EffectsRackProps> = ({
  trackId,
  fx,
  mods,
  draggingModSource,
  onChangeFx,
  onDropModSource,
  onRemoveMod,
}) => {
  const { theme } = useDompicWaveUi();
  const [addMenuOpen, setAddMenuOpen] = useState(false);
  const [selectedEqDot, setSelectedEqDot] = useState(0);
  const [selectedCompBand, setSelectedCompBand] = useState(1);
  const eqBoxRef = useRef<HTMLDivElement>(null);
  const eqCanvasRef = useRef<HTMLCanvasElement>(null);
  const [eqSize, setEqSize] = useState({ w: 960, h: 144 });

  const accent = theme.buttonAccent;
  const chain: DompicFxId[] = Array.isArray(fx.chain) ? fx.chain : [];
  const hasEq = chain.includes('eq');
  const unusedEffects = AVAILABLE_EFFECTS.filter((e) => !chain.includes(e.id));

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

  // Live 60fps FFT spectrum analyzer behind the 6-dot EQ curve
  useEffect(() => {
    if (!hasEq) return;
    let rafId = 0;
    let freqData: Uint8Array<ArrayBuffer> | null = null;
    const numCols = Math.max(120, Math.floor(eqSize.w / 3));
    const smooth = new Float32Array(numCols);
    const peakHold = new Float32Array(numCols);

    const renderFrame = () => {
      const canvas = eqCanvasRef.current;
      const analyser = audioEngine.getDompicWaveAnalyser(trackId);
      if (document.hidden) {
        rafId = window.requestAnimationFrame(renderFrame);
        return;
      }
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
            const sampleRate = analyser.context.sampleRate || 48000;
            const fftSize = analyser.fftSize || binCount * 2;
            const hzPerBin = sampleRate / fftSize;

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
              smooth[i] = norm > smooth[i] ? smooth[i] + (norm - smooth[i]) * 0.58 : smooth[i] * 0.84;
              peakHold[i] = norm > peakHold[i] ? norm : Math.max(smooth[i], peakHold[i] - 0.006);
              if (smooth[i] > 0.004 || peakHold[i] > 0.006) hasEnergy = true;
            }
          } else {
            for (let i = 0; i < numCols; i++) {
              smooth[i] *= 0.8;
              peakHold[i] *= 0.85;
              if (smooth[i] > 0.004) hasEnergy = true;
            }
          }

          if (hasEnergy) {
            const bottomY = h - 1;
            const usableH = h - 10;

            ctx.beginPath();
            for (let i = 0; i < numCols; i++) {
              const x = (i / (numCols - 1)) * w;
              const y = bottomY - peakHold[i] * usableH;
              if (i === 0) ctx.moveTo(x, y);
              else ctx.lineTo(x, y);
            }
            ctx.strokeStyle = 'rgba(251, 191, 36, 0.36)';
            ctx.lineWidth = 1;
            ctx.stroke();

            ctx.beginPath();
            ctx.moveTo(0, bottomY);
            for (let i = 0; i < numCols; i++) {
              const x = (i / (numCols - 1)) * w;
              const y = bottomY - smooth[i] * usableH;
              ctx.lineTo(x, y);
            }
            ctx.lineTo(w, bottomY);
            ctx.closePath();
            ctx.fillStyle = `${accent}44`;
            ctx.fill();

            ctx.beginPath();
            for (let i = 0; i < numCols; i++) {
              const x = (i / (numCols - 1)) * w;
              const y = bottomY - smooth[i] * usableH;
              if (i === 0) ctx.moveTo(x, y);
              else ctx.lineTo(x, y);
            }
            ctx.strokeStyle = accent;
            ctx.lineWidth = 1.5;
            ctx.stroke();
          }
        }
      }
      rafId = window.requestAnimationFrame(renderFrame);
    };

    rafId = window.requestAnimationFrame(renderFrame);
    return () => window.cancelAnimationFrame(rafId);
  }, [trackId, hasEq, eqSize.w, eqSize.h, accent]);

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

  const eqCurve = useMemo(() => {
    const w = eqSize.w;
    const h = eqSize.h;
    const midY = h / 2;
    const steps = 112;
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
  }, [fx.eq.bands, eqSize.w, eqSize.h]);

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
        const qDelta = (startY - ev.clientY) / 16;
        updateEqBand(bandIdx, {
          q: Math.max(0.3, Math.min(12, startBand.q + qDelta)),
        });
        return;
      }
      const nx = Math.max(0, Math.min(1, (ev.clientX - rect.left) / rect.width));
      const ny = Math.max(0, Math.min(1, (ev.clientY - rect.top) / rect.height));
      const freqHz = normXToFreq(nx);
      const gainDb = Math.max(-18, Math.min(18, (0.5 - ny) * 36 * (eqSize.h / Math.max(60, eqSize.h - 24))));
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

  const renderToggleLamp = (on: boolean) => (
    <span
      className="w-3 h-3 rounded-full border transition-all"
      style={
        on
          ? {
              backgroundColor: accent,
              borderColor: '#FFFFFF',
              boxShadow: `0 0 8px ${accent}`,
            }
          : {
              backgroundColor: theme.bgDeep,
              borderColor: theme.borderColor,
            }
      }
    />
  );

  return (
    <div className="flex-1 min-h-0 p-3 flex flex-col gap-2.5 overflow-hidden">
      {/* Top Toolbar: + Add Effect Button */}
      <div
        className="flex items-center justify-between gap-3 shrink-0 pb-1.5 border-b"
        style={{ borderColor: theme.borderColor }}
      >
        <div className="flex items-center gap-2">
          <div className="relative">
            <button
              type="button"
              disabled={unusedEffects.length === 0}
              onClick={() => setAddMenuOpen((v) => !v)}
              className="h-8 px-3 rounded-md text-white text-xs font-bold disabled:opacity-40 flex items-center gap-1.5 transition-colors"
              style={{ backgroundColor: accent }}
            >
              <Plus className="w-4 h-4" />
              <span>Add Effect</span>
              <ChevronDown className="w-3.5 h-3.5 opacity-80" />
            </button>

            {addMenuOpen && unusedEffects.length > 0 && (
              <div
                className="absolute left-0 top-9 z-30 w-80 rounded-lg border shadow-2xl py-1 max-h-[360px] overflow-y-auto daw-scroll"
                style={{ backgroundColor: theme.bgDeep, borderColor: theme.borderColor }}
              >
                {unusedEffects.map((eff, idx) => {
                  const prevCat = idx > 0 ? unusedEffects[idx - 1].category : null;
                  const showHeader = eff.category !== prevCat;
                  return (
                    <React.Fragment key={eff.id}>
                      {showHeader && (
                        <div
                          className="px-3 pt-2 pb-1 text-[9px] font-bold tracking-widest uppercase flex items-center gap-1.5"
                          style={{ color: eff.dotColor }}
                        >
                          <span
                            className="w-1.5 h-1.5 rounded-full shrink-0"
                            style={{ backgroundColor: eff.dotColor }}
                          />
                          <span>{eff.category}</span>
                        </div>
                      )}
                      <button
                        type="button"
                        onClick={() => addEffect(eff.id)}
                        className="w-full px-3 py-1.5 text-left hover:bg-white/5 transition-colors flex items-start gap-2.5"
                      >
                        <span
                          className="w-2.5 h-2.5 rounded-full shrink-0 mt-1"
                          style={{
                            backgroundColor: eff.dotColor,
                            boxShadow: `0 0 6px ${eff.dotColor}88`,
                          }}
                        />
                        <span className="flex flex-col min-w-0">
                          <span className="text-xs font-semibold text-[#F1F5F9]">{eff.label}</span>
                          <span className="text-[10px] text-[#94A3B8] leading-snug">{eff.summary}</span>
                        </span>
                      </button>
                    </React.Fragment>
                  );
                })}
              </div>
            )}
          </div>
          <span className="text-xs text-[#94A3B8]">
            {chain.length === 0
              ? 'No effects active — click + Add Effect to insert Dynamics, EQ, Drive, Modulation, or Space effects.'
              : `${chain.length} effect${chain.length === 1 ? '' : 's'} in chain (ordered top to bottom)`}
          </span>
        </div>
      </div>

      {/* Scrollable Vertical FX Chain List */}
      {chain.length === 0 ? (
        <div
          className="flex-1 rounded-lg border border-dashed flex flex-col items-center justify-center gap-3 p-6 text-center"
          style={{ backgroundColor: theme.bgDeep, borderColor: theme.borderColor }}
        >
          <p className="text-sm font-semibold text-[#E2E8F0]">Empty Effects Chain</p>
          <p className="text-xs text-[#94A3B8] max-w-md">
            Start clean or add any mix of Multiband Compressor, EQ, Distortion, Chorus, Phaser, Hyper, Delay, and Reverb.
          </p>
          <div className="flex flex-wrap items-center justify-center gap-2 pt-1 max-w-2xl">
            {AVAILABLE_EFFECTS.map((eff) => (
              <button
                key={eff.id}
                type="button"
                onClick={() => addEffect(eff.id)}
                className="h-8 px-3 rounded-md border text-xs font-semibold text-[#F1F5F9] hover:brightness-110 flex items-center gap-2 transition-colors"
                style={{ backgroundColor: theme.bgSurface, borderColor: theme.borderColor }}
              >
                <span
                  className="w-2.5 h-2.5 rounded-full shrink-0"
                  style={{ backgroundColor: eff.dotColor, boxShadow: `0 0 6px ${eff.dotColor}88` }}
                />
                <span>{eff.id === 'eq' ? 'EQ' : eff.id === 'hyper' ? 'Hyper' : eff.label.split(' ')[0]}</span>
              </button>
            ))}
          </div>
        </div>
      ) : (
        <div className="flex-1 min-h-0 flex flex-col gap-2.5 overflow-y-auto daw-scroll pr-1">
          {chain.map((fxId, chainIdx) => {
            const HeaderActions = (
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  disabled={chainIdx === 0}
                  onClick={() => moveEffect(chainIdx, -1)}
                  className="p-1 rounded text-[#94A3B8] hover:text-white disabled:opacity-30 hover:bg-black/20"
                  title="Move effect earlier in signal chain"
                >
                  <ArrowUp className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  disabled={chainIdx === chain.length - 1}
                  onClick={() => moveEffect(chainIdx, 1)}
                  className="p-1 rounded text-[#94A3B8] hover:text-white disabled:opacity-30 hover:bg-black/20"
                  title="Move effect later in signal chain"
                >
                  <ArrowDown className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => removeEffect(fxId)}
                  className="p-1 rounded text-[#94A3B8] hover:text-[#FCA5A5] hover:bg-black/20"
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
                  className={`rounded-md border p-3 flex flex-col gap-2.5 shrink-0 transition-opacity ${
                    fx.eq.enabled ? 'opacity-100' : 'opacity-55'
                  }`}
                  style={{ backgroundColor: theme.bgSurface, borderColor: theme.borderColor }}
                >
                  <div className="flex items-center justify-between">
                    <button
                      type="button"
                      onClick={() => onChangeFx({ eq: { ...fx.eq, enabled: !fx.eq.enabled } })}
                      className="flex items-center gap-2 text-xs font-bold tracking-wider text-[#F1F5F9]"
                    >
                      {renderToggleLamp(fx.eq.enabled)}
                      <span>EQ · 6 BANDS</span>
                    </button>

                    <div className="flex items-center gap-3">
                      <span className="text-[10px] font-mono text-[#94A3B8]">
                        Drag dots for Freq/Gain · Wheel or Resonance knobs for Q
                      </span>
                      {HeaderActions}
                    </div>
                  </div>

                  {/* 6-Dot Interactive Frequency Graph + Live Active Sound Spectrum */}
                  <div
                    ref={eqBoxRef}
                    className="h-[144px] border rounded overflow-hidden relative"
                    style={{ backgroundColor: theme.bgDeep, borderColor: theme.borderColor }}
                  >
                    <canvas
                      ref={eqCanvasRef}
                      width={eqSize.w}
                      height={eqSize.h}
                      className="absolute inset-0 w-full h-full pointer-events-none"
                    />
                    <svg viewBox={`0 0 ${eqCurve.w} ${eqCurve.h}`} className="relative z-10 w-full h-full">
                      {[50, 100, 200, 500, 1000, 2000, 5000, 10000].map((hz) => {
                        const x = freqToNormX(hz) * eqCurve.w;
                        return (
                          <g key={hz}>
                            <line x1={x} y1={0} x2={x} y2={eqCurve.h} stroke={theme.borderColor} strokeWidth={0.8} opacity={0.6} />
                            <text x={x + 3} y={11} fill="#64748B" fontSize="9" fontFamily="monospace">
                              {hz >= 1000 ? `${hz / 1000}k` : hz}
                            </text>
                          </g>
                        );
                      })}
                      <line x1={0} y1={eqCurve.midY} x2={eqCurve.w} y2={eqCurve.midY} stroke={theme.borderColor} strokeWidth={1.1} />

                      <path
                        d={eqCurve.fillPath}
                        fill={fx.eq.enabled ? accent : '#475569'}
                        fillOpacity={fx.eq.enabled ? 0.22 : 0.08}
                      />
                      <path
                        d={eqCurve.linePath}
                        fill="none"
                        stroke={fx.eq.enabled ? accent : '#475569'}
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
                              fill={isSel ? accent : theme.bgDeep}
                              stroke="#FFFFFF"
                              strokeWidth={isSel ? 2 : 1.3}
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

                  {/* Dot Selector + Freq/Gain/Resonance + All 6 Resonance Strip */}
                  <div
                    className="flex flex-wrap items-center justify-between gap-3 border rounded p-2"
                    style={{ backgroundColor: theme.bgDeep, borderColor: theme.borderColor }}
                  >
                    <div className="flex items-center gap-1">
                      {fx.eq.bands.map((b, idx) => (
                        <button
                          key={b.id}
                          type="button"
                          onClick={() => setSelectedEqDot(idx)}
                          className="px-2 py-1 rounded text-[10px] font-mono border transition-colors"
                          style={
                            selectedEqDot === idx
                              ? { backgroundColor: accent, borderColor: '#FFFFFF', color: '#FFFFFF', fontWeight: 700 }
                              : { backgroundColor: theme.bgSurface, borderColor: theme.borderColor, color: '#94A3B8' }
                          }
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
                        className="ml-2 h-7 border rounded px-2 text-[11px] text-[#F1F5F9] focus:outline-none"
                        style={{ backgroundColor: theme.bgSurface, borderColor: theme.borderColor }}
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
                        accentColor={accent}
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
                        accentColor={accent}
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
                        accentColor={accent}
                        formatValue={(v) => v.toFixed(2)}
                        onChange={(v) => updateEqBand(selectedEqDot, { q: v })}
                      />
                    </div>

                    <div
                      className="flex items-center gap-2 border-l pl-3"
                      style={{ borderColor: theme.borderColor }}
                    >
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
                          accentColor={accent}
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

            if (fxId === 'distortion') {
              return (
                <div
                  key="distortion"
                  className={`rounded-md border p-3 flex flex-wrap items-center justify-between gap-4 shrink-0 transition-opacity ${
                    fx.distortion.enabled ? 'opacity-100' : 'opacity-55'
                  }`}
                  style={{ backgroundColor: theme.bgSurface, borderColor: theme.borderColor }}
                >
                  <div className="flex items-center gap-3 min-w-[300px] flex-1 max-w-[440px]">
                    <div className="flex flex-col gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          onChangeFx({ distortion: { ...fx.distortion, enabled: !fx.distortion.enabled } })
                        }
                        className="flex items-center gap-2 text-xs font-bold tracking-wider text-[#F1F5F9]"
                      >
                        {renderToggleLamp(fx.distortion.enabled)}
                        <span>DISTORTION</span>
                      </button>

                      <select
                        value={fx.distortion.mode}
                        onChange={(e) =>
                          onChangeFx({
                            distortion: { ...fx.distortion, mode: e.target.value as DompicDistortionMode },
                          })
                        }
                        className="h-6 border rounded px-1.5 text-[10px] text-[#F1F5F9] focus:outline-none"
                        style={{ backgroundColor: theme.bgDeep, borderColor: theme.borderColor }}
                      >
                        {DIST_MODES.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.label}
                          </option>
                        ))}
                      </select>

                      <button
                        type="button"
                        onClick={() =>
                          onChangeFx({
                            distortion: { ...fx.distortion, subSafe: !fx.distortion.subSafe },
                          })
                        }
                        className="h-6 px-2 rounded border text-[9px] font-bold tracking-wider transition-colors"
                        style={{
                          backgroundColor: fx.distortion.subSafe ? `${FX_META_BY_ID.distortion.dotColor}24` : theme.bgDeep,
                          borderColor: fx.distortion.subSafe ? FX_META_BY_ID.distortion.dotColor : theme.borderColor,
                          color: fx.distortion.subSafe ? '#FFE4E6' : '#94A3B8',
                        }}
                        title="Sub-Safe: keeps bass below 120 Hz clean & mono while saturating mids and highs"
                      >
                        {fx.distortion.subSafe ? 'SUB-SAFE ON' : 'SUB-SAFE'}
                      </button>
                    </div>

                    <div className="flex-1 min-w-[190px]">
                      <DistortionVisualizer
                        trackId={trackId}
                        source="dompicWave"
                        enabled={fx.distortion.enabled}
                        mode={fx.distortion.mode}
                        drive={fx.distortion.drive}
                        bitCrush={fx.distortion.bitCrush ?? 0}
                        downsample={fx.distortion.downsample ?? 0}
                        mix={fx.distortion.mix}
                        accentColor={accent}
                        bgColor={theme.bgDeep}
                        borderColor={theme.borderColor}
                        height={74}
                        onChangeDriveAndCrush={(drv, crush) =>
                          onChangeFx({ distortion: { ...fx.distortion, drive: drv, bitCrush: crush } })
                        }
                      />
                    </div>
                  </div>

                  <div className="flex items-center gap-4">
                    <RotaryKnob
                      label="DRIVE"
                      value={fx.distortion.drive}
                      min={0}
                      max={1}
                      defaultValue={0.42}
                      size={34}
                      accentColor={accent}
                      formatValue={(v) => `${Math.round(v * 100)}%`}
                      onChange={(v) => onChangeFx({ distortion: { ...fx.distortion, drive: v } })}
                      modTargetId="fx.distortionDrive"
                      activeMods={mods}
                      draggingModSource={draggingModSource}
                      onDropModSource={onDropModSource}
                      onRemoveMod={onRemoveMod}
                    />
                    <RotaryKnob
                      label="BIT CRUSH"
                      value={fx.distortion.bitCrush ?? 0}
                      min={0}
                      max={1}
                      defaultValue={0}
                      size={34}
                      accentColor={accent}
                      formatValue={(v) => `${Math.round(16 - v * 14)}b`}
                      onChange={(v) => onChangeFx({ distortion: { ...fx.distortion, bitCrush: v } })}
                    />
                    <RotaryKnob
                      label="DOWNSAMP"
                      value={fx.distortion.downsample ?? 0}
                      min={0}
                      max={1}
                      defaultValue={0}
                      size={34}
                      accentColor={accent}
                      formatValue={(v) => `${Math.round(v * 100)}%`}
                      onChange={(v) => onChangeFx({ distortion: { ...fx.distortion, downsample: v } })}
                    />
                    <RotaryKnob
                      label="TONE"
                      value={fx.distortion.toneHz}
                      min={600}
                      max={18000}
                      defaultValue={6800}
                      logarithmic
                      size={34}
                      accentColor={accent}
                      formatValue={(v) => (v >= 1000 ? `${(v / 1000).toFixed(1)}k` : `${Math.round(v)}Hz`)}
                      onChange={(v) => onChangeFx({ distortion: { ...fx.distortion, toneHz: v } })}
                    />
                    <RotaryKnob
                      label="MIX"
                      value={fx.distortion.mix}
                      min={0}
                      max={1}
                      defaultValue={0.65}
                      size={34}
                      accentColor={accent}
                      formatValue={(v) => `${Math.round(v * 100)}%`}
                      onChange={(v) => onChangeFx({ distortion: { ...fx.distortion, mix: v } })}
                      modTargetId="fx.distortionMix"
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

            if (fxId === 'chorus') {
              return (
                <div
                  key="chorus"
                  className={`rounded-md border p-3 flex items-center justify-between gap-4 shrink-0 transition-opacity ${
                    fx.chorus.enabled ? 'opacity-100' : 'opacity-55'
                  }`}
                  style={{ backgroundColor: theme.bgSurface, borderColor: theme.borderColor }}
                >
                  <div className="flex items-center gap-3 min-w-[200px]">
                    <button
                      type="button"
                      onClick={() => onChangeFx({ chorus: { ...fx.chorus, enabled: !fx.chorus.enabled } })}
                      className="flex items-center gap-2 text-xs font-bold tracking-wider text-[#F1F5F9]"
                    >
                      {renderToggleLamp(fx.chorus.enabled)}
                      <span>CHORUS</span>
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        onChangeFx({ chorus: { ...fx.chorus, voices: fx.chorus.voices === 4 ? 2 : 4 } })
                      }
                      className="h-6 px-2 rounded text-[10px] font-mono border text-[#E2E8F0]"
                      style={{ backgroundColor: theme.bgDeep, borderColor: theme.borderColor }}
                    >
                      {fx.chorus.voices} Voices
                    </button>
                  </div>

                  <div className="flex items-center gap-4">
                    <RotaryKnob
                      label="RATE"
                      value={fx.chorus.rateHz}
                      min={0.1}
                      max={6}
                      defaultValue={0.85}
                      logarithmic
                      size={34}
                      accentColor={accent}
                      formatValue={(v) => `${v.toFixed(2)}Hz`}
                      onChange={(v) => onChangeFx({ chorus: { ...fx.chorus, rateHz: v } })}
                    />
                    <RotaryKnob
                      label="DEPTH"
                      value={fx.chorus.depth}
                      min={0}
                      max={1}
                      defaultValue={0.48}
                      size={34}
                      accentColor={accent}
                      formatValue={(v) => `${Math.round(v * 100)}%`}
                      onChange={(v) => onChangeFx({ chorus: { ...fx.chorus, depth: v } })}
                    />
                    <RotaryKnob
                      label="DELAY"
                      value={fx.chorus.delayMs}
                      min={4}
                      max={28}
                      defaultValue={12}
                      size={34}
                      accentColor={accent}
                      formatValue={(v) => `${v.toFixed(0)}ms`}
                      onChange={(v) => onChangeFx({ chorus: { ...fx.chorus, delayMs: v } })}
                    />
                    <RotaryKnob
                      label="FEEDBACK"
                      value={fx.chorus.feedback}
                      min={0}
                      max={0.75}
                      defaultValue={0.18}
                      size={34}
                      accentColor={accent}
                      formatValue={(v) => `${Math.round(v * 100)}%`}
                      onChange={(v) => onChangeFx({ chorus: { ...fx.chorus, feedback: v } })}
                    />
                    <RotaryKnob
                      label="MIX"
                      value={fx.chorus.mix}
                      min={0}
                      max={1}
                      defaultValue={0.42}
                      size={34}
                      accentColor={accent}
                      formatValue={(v) => `${Math.round(v * 100)}%`}
                      onChange={(v) => onChangeFx({ chorus: { ...fx.chorus, mix: v } })}
                      modTargetId="fx.chorusMix"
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

            if (fxId === 'phaser') {
              return (
                <div
                  key="phaser"
                  className={`rounded-md border p-3 flex items-center justify-between gap-4 shrink-0 transition-opacity ${
                    fx.phaser.enabled ? 'opacity-100' : 'opacity-55'
                  }`}
                  style={{ backgroundColor: theme.bgSurface, borderColor: theme.borderColor }}
                >
                  <div className="flex items-center gap-3 min-w-[200px]">
                    <button
                      type="button"
                      onClick={() => onChangeFx({ phaser: { ...fx.phaser, enabled: !fx.phaser.enabled } })}
                      className="flex items-center gap-2 text-xs font-bold tracking-wider text-[#F1F5F9]"
                    >
                      {renderToggleLamp(fx.phaser.enabled)}
                      <span>PHASER</span>
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        onChangeFx({ phaser: { ...fx.phaser, stages: fx.phaser.stages === 6 ? 4 : 6 } })
                      }
                      className="h-6 px-2 rounded text-[10px] font-mono border text-[#E2E8F0]"
                      style={{ backgroundColor: theme.bgDeep, borderColor: theme.borderColor }}
                    >
                      {fx.phaser.stages} Stages
                    </button>
                  </div>

                  <div className="flex items-center gap-4">
                    <RotaryKnob
                      label="RATE"
                      value={fx.phaser.rateHz}
                      min={0.05}
                      max={6}
                      defaultValue={0.55}
                      logarithmic
                      size={34}
                      accentColor={accent}
                      formatValue={(v) => `${v.toFixed(2)}Hz`}
                      onChange={(v) => onChangeFx({ phaser: { ...fx.phaser, rateHz: v } })}
                      modTargetId="fx.phaserRate"
                      activeMods={mods}
                      draggingModSource={draggingModSource}
                      onDropModSource={onDropModSource}
                      onRemoveMod={onRemoveMod}
                    />
                    <RotaryKnob
                      label="DEPTH"
                      value={fx.phaser.depth}
                      min={0}
                      max={1}
                      defaultValue={0.62}
                      size={34}
                      accentColor={accent}
                      formatValue={(v) => `${Math.round(v * 100)}%`}
                      onChange={(v) => onChangeFx({ phaser: { ...fx.phaser, depth: v } })}
                    />
                    <RotaryKnob
                      label="CENTER"
                      value={fx.phaser.centerHz}
                      min={120}
                      max={4500}
                      defaultValue={950}
                      logarithmic
                      size={34}
                      accentColor={accent}
                      formatValue={(v) => (v >= 1000 ? `${(v / 1000).toFixed(1)}k` : `${Math.round(v)}Hz`)}
                      onChange={(v) => onChangeFx({ phaser: { ...fx.phaser, centerHz: v } })}
                    />
                    <RotaryKnob
                      label="FEEDBACK"
                      value={fx.phaser.feedback}
                      min={0}
                      max={0.82}
                      defaultValue={0.45}
                      size={34}
                      accentColor={accent}
                      formatValue={(v) => `${Math.round(v * 100)}%`}
                      onChange={(v) => onChangeFx({ phaser: { ...fx.phaser, feedback: v } })}
                    />
                    <RotaryKnob
                      label="MIX"
                      value={fx.phaser.mix}
                      min={0}
                      max={1}
                      defaultValue={0.5}
                      size={34}
                      accentColor={accent}
                      formatValue={(v) => `${Math.round(v * 100)}%`}
                      onChange={(v) => onChangeFx({ phaser: { ...fx.phaser, mix: v } })}
                      modTargetId="fx.phaserMix"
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

            if (fxId === 'hyper') {
              const hyper = fx.hyper ?? {
                enabled: true,
                rateHz: 1.2,
                detune: 0.35,
                size: 0.28,
                width: 0.72,
                mix: 0.45,
              };
              return (
                <div
                  key="hyper"
                  className={`rounded-md border p-3 flex items-center justify-between gap-4 shrink-0 transition-opacity ${
                    hyper.enabled ? 'opacity-100' : 'opacity-55'
                  }`}
                  style={{ backgroundColor: theme.bgSurface, borderColor: theme.borderColor }}
                >
                  <div className="flex items-center gap-3 min-w-[200px]">
                    <button
                      type="button"
                      onClick={() => onChangeFx({ hyper: { ...hyper, enabled: !hyper.enabled } })}
                      className="flex items-center gap-2 text-xs font-bold tracking-wider text-[#F1F5F9]"
                    >
                      {renderToggleLamp(hyper.enabled)}
                      <span
                        className="w-2 h-2 rounded-full"
                        style={{ backgroundColor: FX_META_BY_ID.hyper.dotColor }}
                      />
                      <span>HYPER / DIM</span>
                    </button>
                  </div>

                  <div className="flex items-center gap-4">
                    <RotaryKnob
                      label="RATE"
                      value={hyper.rateHz}
                      min={0.1}
                      max={5}
                      defaultValue={1.2}
                      logarithmic
                      size={34}
                      accentColor={FX_META_BY_ID.hyper.dotColor}
                      formatValue={(v) => `${v.toFixed(2)}Hz`}
                      onChange={(v) => onChangeFx({ hyper: { ...hyper, rateHz: v } })}
                    />
                    <RotaryKnob
                      label="DETUNE"
                      value={hyper.detune}
                      min={0}
                      max={1}
                      defaultValue={0.35}
                      size={34}
                      accentColor={FX_META_BY_ID.hyper.dotColor}
                      formatValue={(v) => `${Math.round(v * 100)}%`}
                      onChange={(v) => onChangeFx({ hyper: { ...hyper, detune: v } })}
                    />
                    <RotaryKnob
                      label="SIZE"
                      value={hyper.size}
                      min={0}
                      max={1}
                      defaultValue={0.28}
                      size={34}
                      accentColor={FX_META_BY_ID.hyper.dotColor}
                      formatValue={(v) => `${Math.round(v * 100)}%`}
                      onChange={(v) => onChangeFx({ hyper: { ...hyper, size: v } })}
                    />
                    <RotaryKnob
                      label="WIDTH"
                      value={hyper.width}
                      min={0}
                      max={1}
                      defaultValue={0.72}
                      size={34}
                      accentColor={FX_META_BY_ID.hyper.dotColor}
                      formatValue={(v) => `${Math.round(v * 100)}%`}
                      onChange={(v) => onChangeFx({ hyper: { ...hyper, width: v } })}
                    />
                    <RotaryKnob
                      label="MIX"
                      value={hyper.mix}
                      min={0}
                      max={1}
                      defaultValue={0.45}
                      size={34}
                      accentColor={FX_META_BY_ID.hyper.dotColor}
                      formatValue={(v) => `${Math.round(v * 100)}%`}
                      onChange={(v) => onChangeFx({ hyper: { ...hyper, mix: v } })}
                      modTargetId="fx.hyperMix"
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

            if (fxId === 'compressor') {
              const mbEnabled = fx.compressor.multibandEnabled !== false;
              const bands = fx.compressor.bands ?? createDefaultMultibandBands();
              const activeBand = bands[selectedCompBand] ?? bands[0];
              const updateBand = (idx: number, patch: Partial<typeof activeBand>) => {
                const nextBands = bands.map((b, i) => (i === idx ? { ...b, ...patch } : { ...b })) as typeof bands;
                onChangeFx({ compressor: { ...fx.compressor, bands: nextBands } });
              };
              return (
                <div
                  key="compressor"
                  className={`rounded-md border p-3 flex flex-col gap-2.5 shrink-0 transition-opacity ${
                    fx.compressor.enabled ? 'opacity-100' : 'opacity-55'
                  }`}
                  style={{ backgroundColor: theme.bgSurface, borderColor: theme.borderColor }}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-3">
                      <button
                        type="button"
                        onClick={() =>
                          onChangeFx({ compressor: { ...fx.compressor, enabled: !fx.compressor.enabled } })
                        }
                        className="flex items-center gap-2 text-xs font-bold tracking-wider text-[#F1F5F9]"
                      >
                        {renderToggleLamp(fx.compressor.enabled)}
                        <span>{mbEnabled ? 'MULTIBAND COMP' : 'COMPRESSOR'}</span>
                      </button>

                      <div
                        className="flex items-center gap-0.5 p-0.5 rounded border"
                        style={{ backgroundColor: theme.bgDeep, borderColor: theme.borderColor }}
                      >
                        {([
                          { id: true, label: '3-BAND' },
                          { id: false, label: '1-BAND' },
                        ] as const).map((opt) => (
                          <button
                            key={String(opt.id)}
                            type="button"
                            onClick={() =>
                              onChangeFx({ compressor: { ...fx.compressor, multibandEnabled: opt.id } })
                            }
                            className="h-5 px-2 rounded text-[10px] font-semibold transition-colors"
                            style={
                              mbEnabled === opt.id
                                ? { backgroundColor: accent, color: '#0F172A' }
                                : { color: '#94A3B8' }
                            }
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>

                      {mbEnabled && (
                        <div className="flex items-center gap-1">
                          {(['LOW', 'MID', 'HIGH'] as const).map((lbl, idx) => (
                            <button
                              key={lbl}
                              type="button"
                              onClick={() => setSelectedCompBand(idx)}
                              className="h-5 px-2 rounded text-[10px] font-semibold border transition-colors"
                              style={{
                                backgroundColor: selectedCompBand === idx ? `${accent}28` : theme.bgDeep,
                                borderColor: selectedCompBand === idx ? accent : theme.borderColor,
                                color: selectedCompBand === idx ? '#F8FAFC' : '#94A3B8',
                              }}
                            >
                              {lbl}
                            </button>
                          ))}
                          <button
                            type="button"
                            onClick={() => updateBand(selectedCompBand, { solo: !activeBand.solo })}
                            className="h-5 w-5 rounded text-[9px] font-bold border"
                            style={{
                              backgroundColor: activeBand.solo ? '#F59E0B' : theme.bgDeep,
                              borderColor: activeBand.solo ? '#F59E0B' : theme.borderColor,
                              color: activeBand.solo ? '#0F172A' : '#94A3B8',
                            }}
                            title="Solo selected band"
                          >
                            S
                          </button>
                          <button
                            type="button"
                            onClick={() => updateBand(selectedCompBand, { muted: !activeBand.muted })}
                            className="h-5 w-5 rounded text-[9px] font-bold border"
                            style={{
                              backgroundColor: activeBand.muted ? '#EF4444' : theme.bgDeep,
                              borderColor: activeBand.muted ? '#EF4444' : theme.borderColor,
                              color: activeBand.muted ? '#FFFFFF' : '#94A3B8',
                            }}
                            title="Mute selected band"
                          >
                            M
                          </button>
                        </div>
                      )}
                    </div>

                    {HeaderActions}
                  </div>

                  <div className="flex flex-wrap items-center gap-4">
                    <div className="flex-1 min-w-[260px]">
                      <MultibandCompVisualizer
                        trackId={trackId}
                        source="dompicWave"
                        enabled={fx.compressor.enabled}
                        multibandEnabled={mbEnabled}
                        lowCrossHz={fx.compressor.lowCrossHz ?? 180}
                        highCrossHz={fx.compressor.highCrossHz ?? 2600}
                        kneeDb={fx.compressor.kneeDb ?? 8}
                        upwardAmount={fx.compressor.upwardAmount ?? 0}
                        bands={bands}
                        selectedBand={selectedCompBand}
                        singleThresholdDb={fx.compressor.thresholdDb}
                        singleRatio={fx.compressor.ratio}
                        accentColor={accent}
                        bgColor={theme.bgDeep}
                        borderColor={theme.borderColor}
                        height={94}
                        onSelectBand={setSelectedCompBand}
                        onChangeCrossovers={(lowHz, highHz) =>
                          onChangeFx({
                            compressor: { ...fx.compressor, lowCrossHz: lowHz, highCrossHz: highHz },
                          })
                        }
                        onChangeBandThreshold={(idx, th) => updateBand(idx, { thresholdDb: th })}
                        onChangeSingleThreshold={(th) =>
                          onChangeFx({ compressor: { ...fx.compressor, thresholdDb: th } })
                        }
                      />
                    </div>

                    {mbEnabled ? (
                      <div className="flex items-center gap-3.5 shrink-0">
                        <RotaryKnob
                          label="THRESH"
                          value={activeBand.thresholdDb}
                          min={-48}
                          max={0}
                          defaultValue={-18}
                          size={33}
                          accentColor={accent}
                          formatValue={(v) => `${v.toFixed(0)}dB`}
                          onChange={(v) => updateBand(selectedCompBand, { thresholdDb: v })}
                        />
                        <RotaryKnob
                          label="RATIO"
                          value={activeBand.ratio}
                          min={1}
                          max={20}
                          defaultValue={3}
                          size={33}
                          accentColor={accent}
                          formatValue={(v) => `${v.toFixed(1)}:1`}
                          onChange={(v) => updateBand(selectedCompBand, { ratio: v })}
                        />
                        <RotaryKnob
                          label="UPWARD"
                          value={activeBand.upRatio}
                          min={0}
                          max={1}
                          defaultValue={0.2}
                          size={33}
                          accentColor={accent}
                          formatValue={(v) => `${Math.round(v * 100)}%`}
                          onChange={(v) => updateBand(selectedCompBand, { upRatio: v })}
                        />
                        <RotaryKnob
                          label="ATK"
                          value={activeBand.attackMs}
                          min={1}
                          max={150}
                          defaultValue={12}
                          size={33}
                          accentColor={accent}
                          formatValue={(v) => `${Math.round(v)}ms`}
                          onChange={(v) => updateBand(selectedCompBand, { attackMs: v })}
                        />
                        <RotaryKnob
                          label="REL"
                          value={activeBand.releaseMs}
                          min={20}
                          max={800}
                          defaultValue={130}
                          size={33}
                          accentColor={accent}
                          formatValue={(v) => `${Math.round(v)}ms`}
                          onChange={(v) => updateBand(selectedCompBand, { releaseMs: v })}
                        />
                        <RotaryKnob
                          label="BAND"
                          value={activeBand.gainDb}
                          min={-12}
                          max={18}
                          defaultValue={1}
                          size={33}
                          accentColor={accent}
                          formatValue={(v) => `${v >= 0 ? '+' : ''}${v.toFixed(1)}`}
                          onChange={(v) => updateBand(selectedCompBand, { gainDb: v })}
                        />
                        <RotaryKnob
                          label="KNEE"
                          value={fx.compressor.kneeDb ?? 8}
                          min={0}
                          max={30}
                          defaultValue={8}
                          size={33}
                          accentColor={accent}
                          formatValue={(v) => `${Math.round(v)}dB`}
                          onChange={(v) => onChangeFx({ compressor: { ...fx.compressor, kneeDb: v } })}
                        />
                        <RotaryKnob
                          label="GLUE"
                          value={fx.compressor.satDrive ?? 0}
                          min={0}
                          max={1}
                          defaultValue={0.08}
                          size={33}
                          accentColor={accent}
                          formatValue={(v) => `${Math.round(v * 100)}%`}
                          onChange={(v) => onChangeFx({ compressor: { ...fx.compressor, satDrive: v } })}
                        />
                        <RotaryKnob
                          label="OUT"
                          value={fx.compressor.gainDb}
                          min={-12}
                          max={24}
                          defaultValue={2.5}
                          size={33}
                          accentColor={accent}
                          formatValue={(v) => `${v >= 0 ? '+' : ''}${v.toFixed(1)}`}
                          onChange={(v) => onChangeFx({ compressor: { ...fx.compressor, gainDb: v } })}
                        />
                      </div>
                    ) : (
                      <div className="flex items-center gap-4 shrink-0">
                        <RotaryKnob
                          label="THRESH"
                          value={fx.compressor.thresholdDb}
                          min={-48}
                          max={0}
                          defaultValue={-16}
                          size={34}
                          accentColor={accent}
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
                          accentColor={accent}
                          formatValue={(v) => `${v.toFixed(1)}:1`}
                          onChange={(v) => onChangeFx({ compressor: { ...fx.compressor, ratio: v } })}
                        />
                        <RotaryKnob
                          label="KNEE"
                          value={fx.compressor.kneeDb ?? 8}
                          min={0}
                          max={30}
                          defaultValue={8}
                          size={34}
                          accentColor={accent}
                          formatValue={(v) => `${Math.round(v)}dB`}
                          onChange={(v) => onChangeFx({ compressor: { ...fx.compressor, kneeDb: v } })}
                        />
                        <RotaryKnob
                          label="ATTACK"
                          value={fx.compressor.attackMs}
                          min={1}
                          max={100}
                          defaultValue={12}
                          size={34}
                          accentColor={accent}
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
                          accentColor={accent}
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
                          accentColor={accent}
                          formatValue={(v) => `${v >= 0 ? '+' : ''}${v.toFixed(1)}dB`}
                          onChange={(v) => onChangeFx({ compressor: { ...fx.compressor, gainDb: v } })}
                        />
                      </div>
                    )}
                  </div>
                </div>
              );
            }

            if (fxId === 'delay') {
              return (
                <div
                  key="delay"
                  className={`rounded-md border p-3 flex items-center justify-between gap-4 shrink-0 transition-opacity ${
                    fx.delay.enabled ? 'opacity-100' : 'opacity-55'
                  }`}
                  style={{ backgroundColor: theme.bgSurface, borderColor: theme.borderColor }}
                >
                  <div className="flex items-center gap-3 min-w-[230px]">
                    <button
                      type="button"
                      onClick={() => onChangeFx({ delay: { ...fx.delay, enabled: !fx.delay.enabled } })}
                      className="flex items-center gap-2 text-xs font-bold tracking-wider text-[#F1F5F9]"
                    >
                      {renderToggleLamp(fx.delay.enabled)}
                      <span>DELAY</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => onChangeFx({ delay: { ...fx.delay, pingPong: !fx.delay.pingPong } })}
                      className="h-6 px-2 rounded text-[10px] font-semibold border transition-colors"
                      style={
                        fx.delay.pingPong
                          ? { backgroundColor: `${accent}22`, borderColor: accent, color: '#F8FAFC' }
                          : { backgroundColor: theme.bgDeep, borderColor: theme.borderColor, color: '#94A3B8' }
                      }
                    >
                      {fx.delay.pingPong ? 'Ping-Pong' : 'Stereo'}
                    </button>

                    <select
                      value={fx.delay.tempo}
                      onChange={(e) =>
                        onChangeFx({ delay: { ...fx.delay, tempo: e.target.value as DompicLfoTempo } })
                      }
                      className="h-6 border rounded px-1.5 text-[10px] font-mono text-[#F1F5F9] focus:outline-none"
                      style={{ backgroundColor: theme.bgDeep, borderColor: theme.borderColor }}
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
                      accentColor={accent}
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
                      accentColor={accent}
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
                      accentColor={accent}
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
                className={`rounded-md border p-3 flex items-center justify-between gap-4 shrink-0 transition-opacity ${
                  fx.reverb.enabled ? 'opacity-100' : 'opacity-55'
                }`}
                style={{ backgroundColor: theme.bgSurface, borderColor: theme.borderColor }}
              >
                <div className="flex items-center gap-3 min-w-[200px]">
                  <button
                    type="button"
                    onClick={() => onChangeFx({ reverb: { ...fx.reverb, enabled: !fx.reverb.enabled } })}
                    className="flex items-center gap-2 text-xs font-bold tracking-wider text-[#F1F5F9]"
                  >
                    {renderToggleLamp(fx.reverb.enabled)}
                    <span>REVERB</span>
                  </button>
                  <div
                    className="w-28 h-14 border rounded overflow-hidden"
                    style={{ backgroundColor: theme.bgDeep, borderColor: theme.borderColor }}
                  >
                    <svg viewBox="0 0 300 72" preserveAspectRatio="none" className="w-full h-full">
                      <path
                        d={revPath.fillPath}
                        fill={fx.reverb.enabled ? accent : '#475569'}
                        fillOpacity={fx.reverb.enabled ? 0.22 : 0.08}
                      />
                      <path
                        d={revPath.linePath}
                        fill="none"
                        stroke={fx.reverb.enabled ? accent : '#475569'}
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
                    accentColor={accent}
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
                    accentColor={accent}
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
                    accentColor={accent}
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
                    accentColor={accent}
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
                    accentColor={accent}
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
