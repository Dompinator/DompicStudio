import React, { useEffect, useRef } from 'react';
import { evaluateDistortionSample, evaluateExciterSample, evaluateTapeSaturatorSample } from '../../audio/dspHelpers';
import { DompicDistortionMode } from '../../types/dompicWave';
import {
  TrackFilterMode,
  TrackFxId,
  TrackFxParams,
  TrackTremoloMode,
  TrackTremoloShape,
  getDompicMultiAmpPreset,
} from '../../types/trackFx';

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function useDragCanvas(
  interactive: boolean,
  onDrag: (nx: number, ny: number, e: PointerEvent | React.PointerEvent) => void
) {
  const ref = useRef<HTMLDivElement>(null);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!interactive) return;
    e.preventDefault();
    e.stopPropagation();
    const el = ref.current;
    if (!el) return;

    const emit = (clientX: number, clientY: number, ev: PointerEvent | React.PointerEvent) => {
      const rect = el.getBoundingClientRect();
      const nx = clamp((clientX - rect.left) / Math.max(1, rect.width), 0, 1);
      const ny = clamp((clientY - rect.top) / Math.max(1, rect.height), 0, 1);
      onDrag(nx, ny, ev);
    };

    emit(e.clientX, e.clientY, e);

    const onMove = (ev: PointerEvent) => emit(ev.clientX, ev.clientY, ev);
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  return { ref, handlePointerDown };
}

/* ============================================================================
 * 1. OTT MULTIBAND VISUALIZER (Drag column Y = Band Gain, Shift/X = Depth)
 * ============================================================================ */
export const OttVisualizer: React.FC<{
  enabled?: boolean;
  depth: number;
  lowGainDb: number;
  midGainDb: number;
  highGainDb: number;
  accentColor?: string;
  height?: number;
  interactive?: boolean;
  onChange?: (next: { depth?: number; lowGainDb?: number; midGainDb?: number; highGainDb?: number }) => void;
}> = ({
  enabled = true,
  depth,
  lowGainDb,
  midGainDb,
  highGainDb,
  accentColor = '#E88D3F',
  height = 68,
  interactive = true,
  onChange,
}) => {
  const bands = [
    { label: 'LOW', db: lowGainDb, key: 'lowGainDb' as const, color: '#E88D3F' },
    { label: 'MID', db: midGainDb, key: 'midGainDb' as const, color: '#FBBF24' },
    { label: 'HIGH', db: highGainDb, key: 'highGainDb' as const, color: '#38BDF8' },
  ];

  const boxRef = useRef<HTMLDivElement>(null);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!interactive || !onChange) return;
    e.preventDefault();
    e.stopPropagation();
    const el = boxRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const startCol = Math.min(2, Math.max(0, Math.floor(((e.clientX - rect.left) / Math.max(1, rect.width)) * 3)));
    const bandKey = bands[startCol].key;
    const startX = e.clientX;
    const startDepth = depth;

    const apply = (clientX: number, clientY: number, shiftKey: boolean) => {
      const r = el.getBoundingClientRect();
      const ny = clamp((clientY - r.top) / Math.max(1, r.height), 0, 1);
      if (shiftKey) {
        onChange({ depth: Math.round((1 - ny) * 100) / 100 });
        return;
      }
      const nextDb = Math.round((12 - ny * 24) * 10) / 10;
      const dx = (clientX - startX) / Math.max(60, r.width);
      const nextDepth = clamp(Math.round((startDepth + dx * 0.5) * 100) / 100, 0, 1);
      onChange({ [bandKey]: nextDb, depth: nextDepth });
    };

    apply(e.clientX, e.clientY, e.shiftKey);
    const onMove = (ev: PointerEvent) => apply(ev.clientX, ev.clientY, ev.shiftKey);
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  return (
    <div
      ref={boxRef}
      onPointerDown={handlePointerDown}
      style={{ height }}
      className={`relative w-full rounded bg-[#0D1016] border border-[#2B303A] p-1.5 flex flex-col justify-between overflow-hidden select-none touch-none ${
        interactive ? 'cursor-ns-resize' : ''
      }`}
      title={interactive ? 'Drag vertically to set band gain · Drag horizontally for depth' : undefined}
    >
      <div className="flex items-center justify-between text-[9px] font-mono text-[#8E96A4] px-0.5 leading-none">
        <span>UP/DN OTT</span>
        <span style={{ color: enabled ? accentColor : '#64748B' }}>{Math.round(depth * 100)}%</span>
      </div>
      <div className="flex-1 flex items-end gap-1.5 pt-1">
        {bands.map((b) => {
          const norm = clamp((b.db + 12) / 24, 0, 1);
          const barH = 18 + norm * 78;
          const compWindow = Math.round(14 + depth * 28);
          return (
            <div key={b.label} className="flex-1 h-full flex flex-col justify-end items-center gap-0.5">
              <div className="w-full flex-1 bg-[#141820] rounded-sm relative overflow-hidden flex items-end">
                <div
                  className="absolute inset-x-0 top-1/2 -translate-y-1/2 border-y border-dashed border-white/15 pointer-events-none"
                  style={{ height: `${compWindow}%` }}
                />
                <div
                  className="w-full rounded-sm transition-all duration-75"
                  style={{
                    height: `${barH}%`,
                    backgroundColor: enabled ? b.color : '#475569',
                    opacity: 0.4 + depth * 0.55,
                  }}
                />
              </div>
              <span className="text-[8px] font-mono text-[#8E96A4] leading-none">{b.label}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
};

/* ============================================================================
 * 2. BRICKWALL LIMITER VISUALIZER (Drag X = Gain, Y = Ceiling)
 * ============================================================================ */
export const LimiterVisualizer: React.FC<{
  enabled?: boolean;
  gainDb: number;
  ceilingDb: number;
  accentColor?: string;
  height?: number;
  interactive?: boolean;
  onChange?: (gainDb: number, ceilingDb: number) => void;
}> = ({
  enabled = true,
  gainDb,
  ceilingDb,
  accentColor = '#EF4444',
  height = 68,
  interactive = true,
  onChange,
}) => {
  const { ref, handlePointerDown } = useDragCanvas(interactive, (nx, ny) => {
    if (!onChange) return;
    const nextGain = Math.round(nx * 18 * 10) / 10;
    const nextCeil = Math.round((-0.1 - ny * 11.9) * 10) / 10;
    onChange(nextGain, nextCeil);
  });

  const w = 220;
  const h = 68;
  const pad = 6;
  const innerW = w - pad * 2;
  const innerH = h - pad * 2;

  const dbToY = (db: number) => pad + clamp(-db / 24, 0, 1) * innerH;
  const ceilY = dbToY(ceilingDb);
  const gainShiftX = (gainDb / 18) * innerW * 0.55;
  const kneeX = clamp(pad + innerW - gainShiftX - (-ceilingDb / 24) * innerW, pad + 18, w - pad - 14);

  const color = enabled ? accentColor : '#64748B';

  return (
    <div
      ref={ref}
      onPointerDown={handlePointerDown}
      style={{ height }}
      className={`relative w-full rounded bg-[#0D1016] border border-[#2B303A] overflow-hidden select-none touch-none ${
        interactive ? 'cursor-crosshair' : ''
      }`}
      title={interactive ? 'Drag X for Drive Gain · Drag Y for Ceiling' : undefined}
    >
      <svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" className="w-full h-full">
        <line x1={pad} y1={h - pad} x2={w - pad} y2={pad} stroke="rgba(255,255,255,0.12)" strokeDasharray="3 3" />
        <line x1={pad} y1={ceilY} x2={w - pad} y2={ceilY} stroke={color} strokeDasharray="3 2" strokeOpacity={0.65} />
        <path
          d={`M ${pad},${h - pad} L ${kneeX.toFixed(1)},${ceilY.toFixed(1)} L ${w - pad},${ceilY.toFixed(1)} L ${w - pad},${h - pad} Z`}
          fill={color}
          fillOpacity={0.14}
        />
        <polyline
          points={`${pad},${h - pad} ${kneeX.toFixed(1)},${ceilY.toFixed(1)} ${w - pad},${ceilY.toFixed(1)}`}
          fill="none"
          stroke={enabled ? '#FCA5A5' : '#94A3B8'}
          strokeWidth={2}
        />
        <circle cx={kneeX} cy={ceilY} r={3.6} fill={color} stroke="#0D1016" strokeWidth={1.2} />
      </svg>
      <div className="pointer-events-none absolute top-1 left-1.5 text-[9px] font-mono text-[#8E96A4]">
        +{gainDb.toFixed(1)}dB
      </div>
      <div className="pointer-events-none absolute top-1 right-1.5 text-[9px] font-mono" style={{ color }}>
        {ceilingDb.toFixed(1)}dB
      </div>
    </div>
  );
};

/* ============================================================================
 * 3. DE-ESSER VISUALIZER (Drag X = Freq, Y = Amount)
 * ============================================================================ */
export const DeEsserVisualizer: React.FC<{
  enabled?: boolean;
  freqHz: number;
  thresholdDb: number;
  amount: number;
  q: number;
  accentColor?: string;
  height?: number;
  interactive?: boolean;
  onChange?: (freqHz: number, amount: number) => void;
}> = ({
  enabled = true,
  freqHz,
  thresholdDb,
  amount,
  q,
  accentColor = '#E86BB8',
  height = 68,
  interactive = true,
  onChange,
}) => {
  const { ref, handlePointerDown } = useDragCanvas(interactive, (nx, ny) => {
    if (!onChange) return;
    const nextFreq = Math.round(2500 + nx * 9500);
    const nextAmount = Math.round((1 - ny) * 100) / 100;
    onChange(nextFreq, nextAmount);
  });

  const w = 220;
  const h = 68;
  const pad = 6;
  const innerW = w - pad * 2;
  const color = enabled ? accentColor : '#64748B';
  const centerX = pad + clamp((freqHz - 2500) / 9500, 0, 1) * innerW;
  const depthY = 18 + amount * 36;
  const thY = 12 + clamp(-thresholdDb / 45, 0, 1) * 38;

  const pts: string[] = [];
  for (let i = 0; i <= 56; i++) {
    const t = i / 56;
    const f = 2500 + t * 9500;
    const dist = Math.abs(f - freqHz) / (2600 / Math.max(0.6, q));
    const bell = Math.exp(-dist * dist * 1.4);
    const y = 16 + bell * (depthY - 12);
    pts.push(`${i === 0 ? 'M' : 'L'} ${(pad + t * innerW).toFixed(1)},${y.toFixed(1)}`);
  }

  return (
    <div
      ref={ref}
      onPointerDown={handlePointerDown}
      style={{ height }}
      className={`relative w-full rounded bg-[#0D1016] border border-[#2B303A] overflow-hidden select-none touch-none ${
        interactive ? 'cursor-crosshair' : ''
      }`}
      title={interactive ? 'Drag X for Sibilance Freq · Drag Y for Duck Amount' : undefined}
    >
      <svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" className="w-full h-full">
        <line x1={pad} y1={thY} x2={w - pad} y2={thY} stroke="rgba(255,255,255,0.16)" strokeDasharray="3 3" />
        <line x1={centerX} y1={pad} x2={centerX} y2={h - pad} stroke={color} strokeOpacity={0.35} />
        <path d={`${pts.join(' ')} L ${w - pad},16 L ${pad},16 Z`} fill={color} fillOpacity={0.2} />
        <path d={pts.join(' ')} fill="none" stroke={color} strokeWidth={2} />
        <circle cx={centerX} cy={16 + (depthY - 12)} r={3.6} fill={color} stroke="#0D1016" strokeWidth={1.2} />
      </svg>
      <div className="pointer-events-none absolute bottom-1 left-1.5 text-[9px] font-mono text-[#8E96A4]">
        {(freqHz / 1000).toFixed(1)}kHz
      </div>
      <div className="pointer-events-none absolute bottom-1 right-1.5 text-[9px] font-mono" style={{ color }}>
        {Math.round(amount * 100)}%
      </div>
    </div>
  );
};

/* ============================================================================
 * 4. NOISE GATE VISUALIZER (Drag X = Threshold, Y = Range Floor)
 * ============================================================================ */
export const GateVisualizer: React.FC<{
  enabled?: boolean;
  thresholdDb: number;
  rangeDb: number;
  holdMs: number;
  accentColor?: string;
  height?: number;
  interactive?: boolean;
  onChange?: (thresholdDb: number, rangeDb: number) => void;
}> = ({
  enabled = true,
  thresholdDb,
  rangeDb,
  accentColor = '#2DD4BF',
  height = 68,
  interactive = true,
  onChange,
}) => {
  const { ref, handlePointerDown } = useDragCanvas(interactive, (nx, ny) => {
    if (!onChange) return;
    const nextThresh = Math.round(-60 + nx * 60);
    const nextRange = Math.round(-ny * 60);
    onChange(nextThresh, nextRange);
  });

  const w = 220;
  const h = 68;
  const pad = 6;
  const innerW = w - pad * 2;
  const innerH = h - pad * 2;
  const color = enabled ? accentColor : '#64748B';

  const thNorm = clamp((thresholdDb + 60) / 60, 0.05, 0.95);
  const thX = pad + thNorm * innerW;
  const openY = pad + (1 - thNorm) * innerH;
  const floorDrop = clamp(-rangeDb / 60, 0, 1);
  const closedY = clamp(openY + floorDrop * (h - pad - openY), openY, h - pad);

  return (
    <div
      ref={ref}
      onPointerDown={handlePointerDown}
      style={{ height }}
      className={`relative w-full rounded bg-[#0D1016] border border-[#2B303A] overflow-hidden select-none touch-none ${
        interactive ? 'cursor-crosshair' : ''
      }`}
      title={interactive ? 'Drag X for Gate Threshold · Drag Y for Floor Cut' : undefined}
    >
      <svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" className="w-full h-full">
        <line x1={pad} y1={h - pad} x2={w - pad} y2={pad} stroke="rgba(255,255,255,0.12)" strokeDasharray="2 2" />
        <line x1={thX} y1={pad} x2={thX} y2={h - pad} stroke={color} strokeOpacity={0.35} strokeDasharray="2 2" />
        <path
          d={`M ${pad},${h - pad} L ${thX},${closedY} L ${thX},${openY} L ${w - pad},${pad} L ${w - pad},${h - pad} Z`}
          fill={color}
          fillOpacity={0.14}
        />
        <polyline
          points={`${pad},${Math.min(h - pad, closedY + 6)} ${thX},${closedY} ${thX},${openY} ${w - pad},${pad}`}
          fill="none"
          stroke={color}
          strokeWidth={2}
        />
        <circle cx={thX} cy={openY} r={3.6} fill={color} stroke="#0D1016" strokeWidth={1.2} />
      </svg>
      <div className="pointer-events-none absolute top-1 left-1.5 text-[9px] font-mono text-[#8E96A4]">
        TH {Math.round(thresholdDb)}dB
      </div>
      <div className="pointer-events-none absolute bottom-1 right-1.5 text-[9px] font-mono" style={{ color }}>
        RNG {Math.round(rangeDb)}dB
      </div>
    </div>
  );
};

/* ============================================================================
 * 5. TAPE SATURATOR VISUALIZER (Drag X = Drive, Y = Mix)
 * ============================================================================ */
export const SaturatorVisualizer: React.FC<{
  enabled?: boolean;
  drive: number;
  bias: number;
  mix: number;
  accentColor?: string;
  height?: number;
  interactive?: boolean;
  onChange?: (drive: number, mix: number) => void;
}> = ({
  enabled = true,
  drive,
  bias,
  mix,
  accentColor = '#FB7185',
  height = 68,
  interactive = true,
  onChange,
}) => {
  const { ref, handlePointerDown } = useDragCanvas(interactive, (nx, ny) => {
    if (!onChange) return;
    onChange(Math.round(nx * 100) / 100, Math.round((1 - ny) * 100) / 100);
  });

  const w = 220;
  const h = 68;
  const pad = 6;
  const midY = h / 2;
  const curveW = 84;
  const waveX = curveW + 8;
  const waveW = w - waveX - pad;
  const color = enabled ? accentColor : '#64748B';

  const curvePts: string[] = [];
  for (let i = 0; i <= 40; i++) {
    const xNorm = (i / 40) * 2 - 1;
    const wet = evaluateTapeSaturatorSample(xNorm, drive, bias);
    const out = xNorm * (1 - mix) + wet * mix;
    const px = pad + (i / 40) * (curveW - pad * 2);
    const py = midY - out * (h / 2 - pad);
    curvePts.push(`${i === 0 ? 'M' : 'L'} ${px.toFixed(1)},${py.toFixed(1)}`);
  }

  const wavePts: string[] = [];
  for (let i = 0; i <= 60; i++) {
    const dry = Math.sin((i / 60) * Math.PI * 2 * 1.6);
    const wet = evaluateTapeSaturatorSample(dry, drive, bias);
    const out = dry * (1 - mix) + wet * mix;
    const px = waveX + (i / 60) * waveW;
    const py = midY - out * (h / 2 - pad - 1);
    wavePts.push(`${i === 0 ? 'M' : 'L'} ${px.toFixed(1)},${py.toFixed(1)}`);
  }

  return (
    <div
      ref={ref}
      onPointerDown={handlePointerDown}
      style={{ height }}
      className={`relative w-full rounded bg-[#0D1016] border border-[#2B303A] overflow-hidden select-none touch-none ${
        interactive ? 'cursor-crosshair' : ''
      }`}
      title={interactive ? 'Drag X for Tape Drive · Drag Y for Wet Mix' : undefined}
    >
      <svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" className="w-full h-full">
        <line x1={curveW} y1={4} x2={curveW} y2={h - 4} stroke="rgba(255,255,255,0.08)" />
        <line x1={pad} y1={midY} x2={w - pad} y2={midY} stroke="rgba(255,255,255,0.08)" />
        <line x1={pad} y1={h - pad} x2={curveW - pad} y2={pad} stroke="rgba(255,255,255,0.14)" strokeDasharray="2 2" />
        <path d={curvePts.join(' ')} fill="none" stroke={color} strokeWidth={1.8} />
        <path d={wavePts.join(' ')} fill="none" stroke={color} strokeWidth={2} />
      </svg>
      <div className="pointer-events-none absolute top-1 right-1.5 text-[9px] font-mono text-[#8E96A4]">
        DRV {Math.round(drive * 100)}%
      </div>
    </div>
  );
};

/* ============================================================================
 * 6. HARMONIC EXCITER VISUALIZER (Drag X = Crossover Freq, Y = Drive)
 * ============================================================================ */
export const ExciterVisualizer: React.FC<{
  enabled?: boolean;
  freqHz: number;
  drive: number;
  airDb: number;
  accentColor?: string;
  height?: number;
  interactive?: boolean;
  onChange?: (freqHz: number, drive: number) => void;
}> = ({
  enabled = true,
  freqHz,
  drive,
  airDb,
  accentColor = '#C084FC',
  height = 68,
  interactive = true,
  onChange,
}) => {
  const { ref, handlePointerDown } = useDragCanvas(interactive, (nx, ny) => {
    if (!onChange) return;
    const nextFreq = Math.round(1500 + nx * 8500);
    const nextDrive = Math.round((1 - ny) * 100) / 100;
    onChange(nextFreq, nextDrive);
  });

  const w = 220;
  const h = 68;
  const pad = 6;
  const innerW = w - pad * 2;
  const color = enabled ? accentColor : '#64748B';
  const crossX = pad + clamp((freqHz - 1500) / 8500, 0, 1) * innerW;

  const sampleShaped = Math.abs(evaluateExciterSample(0.65, drive));
  const airLift = clamp(airDb / 12, 0, 1);

  return (
    <div
      ref={ref}
      onPointerDown={handlePointerDown}
      style={{ height }}
      className={`relative w-full rounded bg-[#0D1016] border border-[#2B303A] overflow-hidden select-none touch-none ${
        interactive ? 'cursor-crosshair' : ''
      }`}
      title={interactive ? 'Drag X for Crossover Freq · Drag Y for Harmonic Drive' : undefined}
    >
      <svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" className="w-full h-full">
        <line x1={crossX} y1={pad} x2={crossX} y2={h - pad} stroke={color} strokeOpacity={0.5} strokeDasharray="3 2" />
        {/* Harmonic overtone bars generated above crossover */}
        {[0.12, 0.28, 0.46, 0.65, 0.84].map((offset, i) => {
          const bx = crossX + offset * Math.max(24, w - pad - crossX);
          if (bx > w - pad - 4) return null;
          const barH = clamp((0.28 + drive * 0.65) * (1 - i * 0.13) * (0.65 + sampleShaped * 0.55) * 38, 6, 44);
          return (
            <rect
              key={i}
              x={bx}
              y={h - pad - barH}
              width={5}
              height={barH}
              rx={1.5}
              fill={color}
              fillOpacity={0.35 + (1 - i * 0.15) * 0.55}
            />
          );
        })}
        <path
          d={`M ${pad},${h - 18} Q ${crossX},${h - 20} ${w - pad},${Math.max(10, h - 22 - airLift * 28 - drive * 12)}`}
          fill="none"
          stroke={color}
          strokeWidth={2}
        />
        <circle
          cx={crossX}
          cy={Math.max(14, h - 22 - drive * 26)}
          r={3.6}
          fill={color}
          stroke="#0D1016"
          strokeWidth={1.2}
        />
      </svg>
      <div className="pointer-events-none absolute top-1 left-1.5 text-[9px] font-mono text-[#8E96A4]">
        {(freqHz / 1000).toFixed(1)}kHz
      </div>
      <div className="pointer-events-none absolute top-1 right-1.5 text-[9px] font-mono" style={{ color }}>
        AIR +{airDb.toFixed(1)}dB
      </div>
    </div>
  );
};

/* ============================================================================
 * 7. TONE FILTER BODE VISUALIZER (Drag X = Cutoff Log, Y = Resonance Q)
 * ============================================================================ */
export const FilterVisualizer: React.FC<{
  enabled?: boolean;
  mode: TrackFilterMode;
  cutoffHz: number;
  q: number;
  accentColor?: string;
  height?: number;
  interactive?: boolean;
  onChange?: (cutoffHz: number, q: number) => void;
}> = ({
  enabled = true,
  mode,
  cutoffHz,
  q,
  accentColor = '#FBBF24',
  height = 68,
  interactive = true,
  onChange,
}) => {
  const minLog = Math.log10(40);
  const maxLog = Math.log10(18000);

  const { ref, handlePointerDown } = useDragCanvas(interactive, (nx, ny) => {
    if (!onChange) return;
    const nextFreq = Math.round(Math.pow(10, minLog + nx * (maxLog - minLog)));
    const nextQ = Math.round((0.4 + (1 - ny) * 11.6) * 10) / 10;
    onChange(nextFreq, nextQ);
  });

  const w = 220;
  const h = 68;
  const pad = 6;
  const innerW = w - pad * 2;
  const midY = h * 0.56;
  const color = enabled ? accentColor : '#64748B';

  const evalFilterDb = (f: number) => {
    const w0 = cutoffHz;
    const r = f / Math.max(20, w0);
    const invQ = 1 / Math.max(0.4, q);
    const denom = Math.hypot(1 - r * r, r * invQ);
    let mag = 1;
    if (mode === 'lowpass') mag = 1 / Math.max(0.02, denom);
    else if (mode === 'highpass') mag = (r * r) / Math.max(0.02, denom);
    else mag = (r * invQ) / Math.max(0.02, denom);
    return clamp(20 * Math.log10(Math.max(0.01, mag)), -24, 18);
  };

  const pts: string[] = [];
  for (let i = 0; i <= 64; i++) {
    const nx = i / 64;
    const f = Math.pow(10, minLog + nx * (maxLog - minLog));
    const db = evalFilterDb(f);
    const x = pad + nx * innerW;
    const y = clamp(midY - (db / 22) * (h * 0.44), pad, h - pad);
    pts.push(`${i === 0 ? 'M' : 'L'} ${x.toFixed(1)},${y.toFixed(1)}`);
  }

  const cutNx = clamp((Math.log10(Math.max(40, cutoffHz)) - minLog) / (maxLog - minLog), 0, 1);
  const dotX = pad + cutNx * innerW;
  const dotY = clamp(midY - (evalFilterDb(cutoffHz) / 22) * (h * 0.44), pad, h - pad);

  return (
    <div
      ref={ref}
      onPointerDown={handlePointerDown}
      style={{ height }}
      className={`relative w-full rounded bg-[#0D1016] border border-[#2B303A] overflow-hidden select-none touch-none ${
        interactive ? 'cursor-crosshair' : ''
      }`}
      title={interactive ? 'Drag X for Cutoff Frequency · Drag Y for Resonance Q' : undefined}
    >
      <svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" className="w-full h-full">
        <line x1={pad} y1={midY} x2={w - pad} y2={midY} stroke="rgba(255,255,255,0.1)" strokeDasharray="2 2" />
        <path d={`${pts.join(' ')} L ${w - pad},${h - pad} L ${pad},${h - pad} Z`} fill={color} fillOpacity={0.14} />
        <path d={pts.join(' ')} fill="none" stroke={color} strokeWidth={2} />
        <circle cx={dotX} cy={dotY} r={3.8} fill={color} stroke="#0D1016" strokeWidth={1.3} />
      </svg>
      <div className="pointer-events-none absolute top-1 left-1.5 text-[9px] font-mono text-[#8E96A4]">
        {cutoffHz >= 1000 ? `${(cutoffHz / 1000).toFixed(1)}kHz` : `${cutoffHz}Hz`}
      </div>
      <div className="pointer-events-none absolute top-1 right-1.5 text-[9px] font-mono" style={{ color }}>
        Q {q.toFixed(1)}
      </div>
    </div>
  );
};

/* ============================================================================
 * 8. CHORUS VISUALIZER (Multi-Voice Shimmer Waves — Drag X = Rate, Y = Depth)
 * ============================================================================ */
export const ChorusVisualizer: React.FC<{
  enabled?: boolean;
  voices: 2 | 4;
  rateHz: number;
  depth: number;
  accentColor?: string;
  height?: number;
  interactive?: boolean;
  onChange?: (rateHz: number, depth: number) => void;
}> = ({
  enabled = true,
  voices,
  rateHz,
  depth,
  accentColor = '#38BDF8',
  height = 68,
  interactive = true,
  onChange,
}) => {
  const { ref, handlePointerDown } = useDragCanvas(interactive, (nx, ny) => {
    if (!onChange) return;
    const nextRate = Math.round((0.05 + nx * 5.95) * 100) / 100;
    const nextDepth = Math.round((1 - ny) * 100) / 100;
    onChange(nextRate, nextDepth);
  });

  const w = 220;
  const h = 68;
  const midY = h / 2;
  const color = enabled ? accentColor : '#64748B';
  const amp = 5 + depth * (h * 0.34);
  const cycles = 1.4 + (rateHz / 6) * 2.8;

  return (
    <div
      ref={ref}
      onPointerDown={handlePointerDown}
      style={{ height }}
      className={`relative w-full rounded bg-[#0D1016] border border-[#2B303A] overflow-hidden select-none touch-none ${
        interactive ? 'cursor-crosshair' : ''
      }`}
      title={interactive ? 'Drag X for Rate · Drag Y for Depth' : undefined}
    >
      <svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" className="w-full h-full">
        <line x1={6} y1={midY} x2={w - 6} y2={midY} stroke="rgba(255,255,255,0.08)" />
        {Array.from({ length: voices }).map((_, vIdx) => {
          const phase = (vIdx / voices) * Math.PI * 1.4;
          const pts: string[] = [];
          for (let i = 0; i <= 52; i++) {
            const x = 6 + (i / 52) * (w - 12);
            const y = midY - Math.sin((i / 52) * Math.PI * 2 * cycles + phase) * amp;
            pts.push(`${i === 0 ? 'M' : 'L'} ${x.toFixed(1)},${y.toFixed(1)}`);
          }
          return (
            <path
              key={vIdx}
              d={pts.join(' ')}
              fill="none"
              stroke={color}
              strokeOpacity={0.35 + (vIdx / voices) * 0.55}
              strokeWidth={vIdx === 0 ? 1.9 : 1.3}
            />
          );
        })}
      </svg>
      <div className="pointer-events-none absolute top-1 left-1.5 text-[9px] font-mono text-[#8E96A4]">
        {rateHz.toFixed(2)}Hz
      </div>
      <div className="pointer-events-none absolute top-1 right-1.5 text-[9px] font-mono" style={{ color }}>
        {Math.round(depth * 100)}%
      </div>
    </div>
  );
};

/* ============================================================================
 * 9. JET FLANGER VISUALIZER (Comb Filter Notches — Drag X = Rate, Y = Depth)
 * ============================================================================ */
export const FlangerVisualizer: React.FC<{
  enabled?: boolean;
  rateHz: number;
  depth: number;
  delayMs: number;
  feedback: number;
  accentColor?: string;
  height?: number;
  interactive?: boolean;
  onChange?: (rateHz: number, depth: number) => void;
}> = ({
  enabled = true,
  rateHz,
  depth,
  delayMs,
  feedback,
  accentColor = '#22D3EE',
  height = 68,
  interactive = true,
  onChange,
}) => {
  const { ref, handlePointerDown } = useDragCanvas(interactive, (nx, ny) => {
    if (!onChange) return;
    const nextRate = Math.round((0.05 + nx * 5.95) * 100) / 100;
    const nextDepth = Math.round((1 - ny) * 100) / 100;
    onChange(nextRate, nextDepth);
  });

  const w = 220;
  const h = 68;
  const pad = 6;
  const color = enabled ? accentColor : '#64748B';
  const combDensity = 2.5 + clamp(delayMs / 8, 0.1, 1) * 5.5;
  const fbSharp = Math.abs(feedback);

  const pts: string[] = [];
  for (let i = 0; i <= 76; i++) {
    const t = i / 76;
    const comb = Math.abs(Math.cos(t * Math.PI * combDensity + rateHz * 0.4));
    const shaped = Math.pow(comb, 0.65 + fbSharp * 1.8);
    const x = pad + t * (w - pad * 2);
    const y = h - pad - (1 - depth * 0.25 + shaped * (0.2 + depth * 0.72) - 0.15) * (h - pad * 2);
    pts.push(`${i === 0 ? 'M' : 'L'} ${x.toFixed(1)},${clamp(y, pad, h - pad).toFixed(1)}`);
  }

  return (
    <div
      ref={ref}
      onPointerDown={handlePointerDown}
      style={{ height }}
      className={`relative w-full rounded bg-[#0D1016] border border-[#2B303A] overflow-hidden select-none touch-none ${
        interactive ? 'cursor-crosshair' : ''
      }`}
      title={interactive ? 'Drag X for Rate · Drag Y for Jet Sweep Depth' : undefined}
    >
      <svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" className="w-full h-full">
        <path d={`${pts.join(' ')} L ${w - pad},${h - pad} L ${pad},${h - pad} Z`} fill={color} fillOpacity={0.14} />
        <path d={pts.join(' ')} fill="none" stroke={color} strokeWidth={2} />
      </svg>
      <div className="pointer-events-none absolute top-1 left-1.5 text-[9px] font-mono text-[#8E96A4]">
        {rateHz.toFixed(2)}Hz
      </div>
      <div className="pointer-events-none absolute top-1 right-1.5 text-[9px] font-mono" style={{ color }}>
        FB {Math.round(feedback * 100)}%
      </div>
    </div>
  );
};

/* ============================================================================
 * 10. PHASER VISUALIZER (Allpass Notch Spectrum — Drag X = Center, Y = Depth)
 * ============================================================================ */
export const PhaserVisualizer: React.FC<{
  enabled?: boolean;
  stages: 4 | 6;
  centerHz: number;
  depth: number;
  feedback: number;
  accentColor?: string;
  height?: number;
  interactive?: boolean;
  onChange?: (centerHz: number, depth: number) => void;
}> = ({
  enabled = true,
  stages,
  centerHz,
  depth,
  feedback,
  accentColor = '#A76FF0',
  height = 68,
  interactive = true,
  onChange,
}) => {
  const minLog = Math.log10(120);
  const maxLog = Math.log10(3600);

  const { ref, handlePointerDown } = useDragCanvas(interactive, (nx, ny) => {
    if (!onChange) return;
    const nextCenter = Math.round(Math.pow(10, minLog + nx * (maxLog - minLog)));
    const nextDepth = Math.round((1 - ny) * 100) / 100;
    onChange(nextCenter, nextDepth);
  });

  const w = 220;
  const h = 68;
  const pad = 6;
  const innerW = w - pad * 2;
  const color = enabled ? accentColor : '#64748B';
  const centerNorm = clamp((Math.log10(Math.max(120, centerHz)) - minLog) / (maxLog - minLog), 0.1, 0.9);
  const notches = stages === 6 ? 3 : 2;
  const span = 0.16 + depth * 0.34;

  const pts: string[] = [];
  for (let i = 0; i <= 76; i++) {
    const t = i / 76;
    let notchDip = 0;
    for (let k = 0; k < notches; k++) {
      const pos = clamp(centerNorm - span * 0.5 + (k / Math.max(1, notches - 1)) * span, 0.05, 0.95);
      const d = (t - pos) / 0.065;
      notchDip = Math.max(notchDip, Math.exp(-d * d));
    }
    const base = 22 - feedback * 8;
    const y = clamp(base + notchDip * (16 + depth * 22), pad + 4, h - pad);
    pts.push(`${i === 0 ? 'M' : 'L'} ${(pad + t * innerW).toFixed(1)},${y.toFixed(1)}`);
  }

  return (
    <div
      ref={ref}
      onPointerDown={handlePointerDown}
      style={{ height }}
      className={`relative w-full rounded bg-[#0D1016] border border-[#2B303A] overflow-hidden select-none touch-none ${
        interactive ? 'cursor-crosshair' : ''
      }`}
      title={interactive ? 'Drag X for Center Freq · Drag Y for Notch Depth' : undefined}
    >
      <svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" className="w-full h-full">
        <path d={`${pts.join(' ')} L ${w - pad},${h - pad} L ${pad},${h - pad} Z`} fill={color} fillOpacity={0.14} />
        <path d={pts.join(' ')} fill="none" stroke={color} strokeWidth={2} />
        <circle
          cx={pad + centerNorm * innerW}
          cy={20 + depth * 12}
          r={3.5}
          fill={color}
          stroke="#0D1016"
          strokeWidth={1.2}
        />
      </svg>
      <div className="pointer-events-none absolute bottom-1 left-1.5 text-[9px] font-mono text-[#8E96A4]">
        {Math.round(centerHz)}Hz
      </div>
      <div className="pointer-events-none absolute bottom-1 right-1.5 text-[9px] font-mono" style={{ color }}>
        {stages} STG
      </div>
    </div>
  );
};

/* ============================================================================
 * 11. TREMOLO / AUTO-PAN VISUALIZER (Dual L/R Pulse — Drag X = Rate, Y = Depth)
 * ============================================================================ */
export const TremoloVisualizer: React.FC<{
  enabled?: boolean;
  mode: TrackTremoloMode;
  shape: TrackTremoloShape;
  rateHz: number;
  depth: number;
  accentColor?: string;
  height?: number;
  interactive?: boolean;
  onChange?: (rateHz: number, depth: number) => void;
}> = ({
  enabled = true,
  mode,
  shape,
  rateHz,
  depth,
  accentColor = '#FACC15',
  height = 68,
  interactive = true,
  onChange,
}) => {
  const { ref, handlePointerDown } = useDragCanvas(interactive, (nx, ny) => {
    if (!onChange) return;
    const nextRate = Math.round((0.2 + nx * 15.8) * 10) / 10;
    const nextDepth = Math.round((1 - ny) * 100) / 100;
    onChange(nextRate, nextDepth);
  });

  const w = 220;
  const h = 68;
  const midY = h / 2;
  const pad = 6;
  const cycles = 1.5 + (rateHz / 16) * 4.5;
  const color = enabled ? accentColor : '#64748B';

  const evalShape = (phaseRad: number) => {
    const p = ((phaseRad / (Math.PI * 2)) % 1 + 1) % 1;
    if (shape === 'square') return p < 0.5 ? 1 : -1;
    if (shape === 'triangle') return 1 - 4 * Math.abs(Math.round(p - 0.25) - (p - 0.25));
    return Math.sin(phaseRad);
  };

  const buildCurve = (phaseOffset: number) => {
    const pts: string[] = [];
    for (let i = 0; i <= 76; i++) {
      const t = i / 76;
      const val = evalShape(t * Math.PI * 2 * cycles + phaseOffset) * depth;
      const x = pad + t * (w - pad * 2);
      const y = midY - val * (h / 2 - pad - 2);
      pts.push(`${i === 0 ? 'M' : 'L'} ${x.toFixed(1)},${y.toFixed(1)}`);
    }
    return pts.join(' ');
  };

  const lPath = buildCurve(0);
  const rPath = mode === 'autopan' ? buildCurve(Math.PI) : null;

  return (
    <div
      ref={ref}
      onPointerDown={handlePointerDown}
      style={{ height }}
      className={`relative w-full rounded bg-[#0D1016] border border-[#2B303A] overflow-hidden select-none touch-none ${
        interactive ? 'cursor-crosshair' : ''
      }`}
      title={interactive ? 'Drag X for Rate · Drag Y for Depth' : undefined}
    >
      <svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" className="w-full h-full">
        <line x1={pad} y1={midY} x2={w - pad} y2={midY} stroke="rgba(255,255,255,0.1)" />
        {rPath && <path d={rPath} fill="none" stroke="#38BDF8" strokeOpacity={0.7} strokeWidth={1.6} strokeDasharray="3 2" />}
        <path d={lPath} fill="none" stroke={color} strokeWidth={2} />
      </svg>
      <div className="pointer-events-none absolute top-1 left-1.5 text-[9px] font-mono text-[#8E96A4]">
        {rateHz.toFixed(1)}Hz
      </div>
      <div className="pointer-events-none absolute top-1 right-1.5 text-[9px] font-mono" style={{ color }}>
        {mode === 'autopan' ? 'L/R' : 'MONO'} {Math.round(depth * 100)}%
      </div>
    </div>
  );
};

/* ============================================================================
 * 12. REVERB VISUALIZER (Room Decay Tail — Drag X = Decay, Y = Size)
 * ============================================================================ */
export const ReverbVisualizer: React.FC<{
  enabled?: boolean;
  size: number;
  decaySec: number;
  damping: number;
  preDelayMs: number;
  accentColor?: string;
  height?: number;
  interactive?: boolean;
  onChange?: (decaySec: number, size: number) => void;
}> = ({
  enabled = true,
  size,
  decaySec,
  damping,
  preDelayMs,
  accentColor = '#A855F7',
  height = 64,
  interactive = true,
  onChange,
}) => {
  const { ref, handlePointerDown } = useDragCanvas(interactive, (nx, ny) => {
    if (!onChange) return;
    const nextDecay = Math.round((0.2 + nx * 5.8) * 10) / 10;
    const nextSize = Math.round((0.1 + (1 - ny) * 0.9) * 100) / 100;
    onChange(nextDecay, nextSize);
  });

  const w = 220;
  const h = 64;
  const pad = 6;
  const innerW = w - pad * 2;
  const color = enabled ? accentColor : '#64748B';
  const preX = pad + clamp(preDelayMs / 120, 0, 1) * 32;
  const tailX = clamp(preX + 26 + (decaySec / 6) * (innerW - 44), preX + 24, w - pad);
  const peakY = Math.max(8, h - pad - (0.35 + size * 0.65) * (h - pad * 2));
  const dampY = peakY + damping * (h - pad - peakY) * 0.55;

  return (
    <div
      ref={ref}
      onPointerDown={handlePointerDown}
      style={{ height }}
      className={`relative w-full rounded bg-[#0D1016] border border-[#2B303A] overflow-hidden select-none touch-none ${
        interactive ? 'cursor-crosshair' : ''
      }`}
      title={interactive ? 'Drag X for Decay Time · Drag Y for Room Size' : undefined}
    >
      <svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" className="w-full h-full">
        <line x1={pad} y1={pad} x2={pad} y2={h - pad} stroke="#F8FAFC" strokeOpacity={0.35} strokeWidth={1.5} />
        <path
          d={`M ${preX.toFixed(1)},${h - pad} L ${(preX + 7).toFixed(1)},${peakY.toFixed(1)} Q ${((preX + tailX) * 0.45).toFixed(1)},${dampY.toFixed(1)} ${tailX.toFixed(1)},${h - pad} Z`}
          fill={color}
          fillOpacity={0.28}
          stroke={color}
          strokeWidth={1.8}
        />
      </svg>
      <div className="pointer-events-none absolute top-1 left-2 text-[9px] font-mono text-[#8E96A4]">
        {decaySec.toFixed(1)}s
      </div>
      <div className="pointer-events-none absolute top-1 right-1.5 text-[9px] font-mono" style={{ color }}>
        SZ {Math.round(size * 100)}%
      </div>
    </div>
  );
};

/* ============================================================================
 * 13. DELAY VISUALIZER (Ping-Pong Echo Taps — Drag X = Feedback, Y = Mix)
 * ============================================================================ */
export const DelayVisualizer: React.FC<{
  enabled?: boolean;
  feedback: number;
  mix: number;
  pingPong: boolean;
  tempo: string;
  accentColor?: string;
  height?: number;
  interactive?: boolean;
  onChange?: (feedback: number, mix: number) => void;
}> = ({
  enabled = true,
  feedback,
  mix,
  pingPong,
  tempo,
  accentColor = '#34D399',
  height = 68,
  interactive = true,
  onChange,
}) => {
  const { ref, handlePointerDown } = useDragCanvas(interactive, (nx, ny) => {
    if (!onChange) return;
    const nextFb = Math.round(clamp(nx * 0.88, 0, 0.88) * 100) / 100;
    const nextMix = Math.round((1 - ny) * 100) / 100;
    onChange(nextFb, nextMix);
  });

  const color = enabled ? accentColor : '#64748B';
  const tapCount = 6;
  const maxBarH = 44;

  return (
    <div
      ref={ref}
      onPointerDown={handlePointerDown}
      style={{ height }}
      className={`relative w-full rounded bg-[#0D1016] border border-[#2B303A] px-2 py-1.5 flex flex-col justify-between overflow-hidden select-none touch-none ${
        interactive ? 'cursor-crosshair' : ''
      }`}
      title={interactive ? 'Drag X for Feedback · Drag Y for Wet Mix' : undefined}
    >
      <div className="flex items-center justify-between text-[9px] font-mono text-[#8E96A4] leading-none">
        <span>{tempo} · {pingPong ? 'L/R' : 'DUAL'}</span>
        <span style={{ color }}>FB {Math.round(feedback * 100)}%</span>
      </div>
      <div className="flex-1 flex items-end justify-between gap-2 pt-1.5">
        {Array.from({ length: tapCount }).map((_, idx) => {
          const amp = idx === 0 ? 1 : Math.pow(Math.max(0.18, feedback), idx * 0.85) * (0.35 + mix * 0.65);
          const barPx = Math.max(4, Math.round(amp * maxBarH));
          const isRight = pingPong && idx % 2 === 1;
          return (
            <div key={idx} className="flex-1 flex flex-col items-center justify-end h-full">
              <div
                className="w-full rounded-t-sm transition-all duration-75"
                style={{
                  height: `${Math.min(100, (barPx / maxBarH) * 100)}%`,
                  backgroundColor: isRight ? '#38BDF8' : color,
                  opacity: idx === 0 ? 0.45 : 0.35 + amp * 0.6,
                }}
              />
            </div>
          );
        })}
      </div>
    </div>
  );
};

/* ============================================================================
 * 14. STEREO WIDTH VISUALIZER (Goniometer — Drag X = Width, Y = Bass Mono)
 * ============================================================================ */
export const WidthVisualizer: React.FC<{
  enabled?: boolean;
  widthPct: number;
  bassMonoHz: number;
  accentColor?: string;
  height?: number;
  interactive?: boolean;
  onChange?: (widthPct: number, bassMonoHz: number) => void;
}> = ({
  enabled = true,
  widthPct,
  bassMonoHz,
  accentColor = '#60A5FA',
  height = 68,
  interactive = true,
  onChange,
}) => {
  const { ref, handlePointerDown } = useDragCanvas(interactive, (nx, ny) => {
    if (!onChange) return;
    const nextWidth = Math.round(nx * 200);
    const nextMono = Math.round(20 + (1 - ny) * 280);
    onChange(nextWidth, nextMono);
  });

  const w = 220;
  const h = 68;
  const cx = w / 2;
  const cy = h / 2;
  const color = enabled ? accentColor : '#64748B';
  const sideSpan = Math.max(4, (widthPct / 200) * 86);
  const midSpan = Math.max(10, 26 - Math.max(0, (widthPct - 100) / 100) * 8);

  return (
    <div
      ref={ref}
      onPointerDown={handlePointerDown}
      style={{ height }}
      className={`relative w-full rounded bg-[#0D1016] border border-[#2B303A] overflow-hidden select-none touch-none ${
        interactive ? 'cursor-crosshair' : ''
      }`}
      title={interactive ? 'Drag X for Stereo Width · Drag Y for Bass Mono Cutoff' : undefined}
    >
      <svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" className="w-full h-full">
        <line x1={cx} y1={6} x2={cx} y2={h - 6} stroke="rgba(255,255,255,0.12)" />
        <line x1={12} y1={cy} x2={w - 12} y2={cy} stroke="rgba(255,255,255,0.08)" />
        <polygon
          points={`${cx},${cy - midSpan} ${cx + sideSpan},${cy} ${cx},${cy + midSpan} ${cx - sideSpan},${cy}`}
          fill={color}
          fillOpacity={0.2}
          stroke={color}
          strokeWidth={1.8}
        />
        <ellipse
          cx={cx}
          cy={cy}
          rx={Math.max(4, sideSpan * 0.68)}
          ry={Math.max(4, midSpan * 0.55)}
          fill="none"
          stroke="#93C5FD"
          strokeOpacity={0.55}
          strokeDasharray="2 2"
        />
      </svg>
      <div className="pointer-events-none absolute top-1 left-1.5 text-[9px] font-mono text-[#8E96A4]">
        MONO &lt;{Math.round(bassMonoHz)}Hz
      </div>
      <div className="pointer-events-none absolute top-1 right-1.5 text-[9px] font-mono" style={{ color }}>
        {Math.round(widthPct)}%
      </div>
    </div>
  );
};

/* ============================================================================
 * CATALOG PREVIEW DISPATCHER (Static crisp visual squares for ALL 17 FX!)
 * ============================================================================ */
export const EffectCatalogPreview: React.FC<{
  fxId: TrackFxId;
  fx: TrackFxParams;
  accent: string;
}> = ({ fxId, fx, accent }) => {
  if (fxId === 'eq') {
    const w = 360;
    const h = 64;
    const dots = fx.eq.bands;
    const logMin = Math.log10(20);
    const logMax = Math.log10(20000);
    const pts: string[] = [];
    for (let i = 0; i <= 48; i++) {
      const nx = i / 48;
      const y = h / 2 - Math.sin(nx * Math.PI * 2.2) * 10 - Math.cos(nx * Math.PI * 3.1) * 5;
      pts.push(`${i === 0 ? 'M' : 'L'} ${(nx * w).toFixed(1)},${y.toFixed(1)}`);
    }
    return (
      <div className="w-full h-16 rounded bg-[#0D1016] border border-[#2B303A] overflow-hidden relative">
        <svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" className="w-full h-full">
          <line x1={0} y1={h / 2} x2={w} y2={h / 2} stroke="rgba(255,255,255,0.1)" strokeDasharray="3 3" />
          <path d={`${pts.join(' ')} L ${w},${h} L 0,${h} Z`} fill={accent} fillOpacity={0.14} />
          <path d={pts.join(' ')} fill="none" stroke={accent} strokeWidth={2} />
          {dots.map((b, idx) => {
            const nx = (Math.log10(Math.max(20, b.freqHz)) - logMin) / (logMax - logMin);
            return (
              <circle
                key={idx}
                cx={nx * w}
                cy={h / 2 - (b.gainDb / 18) * (h * 0.35)}
                r={3.5}
                fill={b.enabled ? '#ECEEF2' : '#475569'}
                stroke={accent}
                strokeWidth={1.3}
              />
            );
          })}
        </svg>
      </div>
    );
  }

  if (fxId === 'compressor') {
    const w = 360;
    const h = 64;
    const topHeights = [20, 17, 25];
    const botHeights = [29, 27, 25];
    return (
      <div className="w-full h-16 rounded bg-[#14191F] border border-[#2B303A] overflow-hidden relative px-2 py-1 flex items-center gap-2">
        <svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" className="w-full h-full">
          {[0.08, 0.39, 0.70].map((xStart, idx) => {
            const x = xStart * w;
            const bw = w * 0.22;
            const tH = topHeights[idx];
            const bH = botHeights[idx];
            return (
              <g key={idx}>
                <rect x={x} y={2} width={bw} height={tH} fill="#00E5B0" fillOpacity={0.55} />
                <line x1={x} y1={2 + tH} x2={x + bw} y2={2 + tH} stroke="#D8FFF4" strokeWidth={1.5} />
                {[0, 4, 8, 12, 16, 20].map((dy) =>
                  dy < bH ? (
                    <line
                      key={dy}
                      x1={x}
                      y1={h - bH + dy}
                      x2={x + bw}
                      y2={h - bH + dy}
                      stroke="#00E5B0"
                      strokeWidth={1.6}
                      strokeOpacity={Math.max(0.2, 0.65 - (dy / Math.max(1, bH)) * 0.4)}
                    />
                  ) : null
                )}
              </g>
            );
          })}
        </svg>
      </div>
    );
  }

  if (fxId === 'distortion') {
    const w = 220;
    const h = 58;
    const pad = 6;
    const midY = h / 2;
    const curveW = 84;
    const waveX = curveW + 8;
    const waveW = w - waveX - pad;
    const mode: DompicDistortionMode = fx.distortion.mode;
    const drv = fx.distortion.drive;
    const crush = fx.distortion.bitCrush ?? 0;

    const cPts: string[] = [];
    for (let i = 0; i <= 36; i++) {
      const xNorm = (i / 36) * 2 - 1;
      const y = evaluateDistortionSample(xNorm, mode, drv, crush);
      cPts.push(`${i === 0 ? 'M' : 'L'} ${(pad + (i / 36) * (curveW - pad * 2)).toFixed(1)},${(midY - y * (h / 2 - pad)).toFixed(1)}`);
    }
    const wPts: string[] = [];
    const step = mode === 'downsample' ? Math.max(2, Math.round(2 + Math.max(drv, fx.distortion.downsample ?? 0) * 6)) : 1;
    let lastY = 0;
    for (let i = 0; i <= 54; i++) {
      if (i % step === 0) {
        const dry = Math.sin((i / 54) * Math.PI * 2 * 1.5);
        lastY = evaluateDistortionSample(dry, mode, drv, crush);
      }
      wPts.push(`${i === 0 ? 'M' : 'L'} ${(waveX + (i / 54) * waveW).toFixed(1)},${(midY - lastY * (h / 2 - pad)).toFixed(1)}`);
    }
    return (
      <div className="w-full h-[58px] rounded bg-[#0D1016] border border-[#2B303A] overflow-hidden">
        <svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" className="w-full h-full">
          <line x1={curveW} y1={4} x2={curveW} y2={h - 4} stroke="rgba(255,255,255,0.08)" />
          <path d={cPts.join(' ')} fill="none" stroke={accent} strokeWidth={1.8} />
          <path d={wPts.join(' ')} fill="none" stroke={accent} strokeWidth={2} />
        </svg>
      </div>
    );
  }

  if (fxId === 'ott') {
    return (
      <OttVisualizer
        depth={fx.ott.depth}
        lowGainDb={fx.ott.lowGainDb}
        midGainDb={fx.ott.midGainDb}
        highGainDb={fx.ott.highGainDb}
        accentColor={accent}
        height={58}
        interactive={false}
      />
    );
  }

  if (fxId === 'limiter') {
    return (
      <LimiterVisualizer
        gainDb={fx.limiter.gainDb}
        ceilingDb={fx.limiter.ceilingDb}
        accentColor={accent}
        height={58}
        interactive={false}
      />
    );
  }

  if (fxId === 'deesser') {
    return (
      <DeEsserVisualizer
        freqHz={fx.deesser.freqHz}
        thresholdDb={fx.deesser.thresholdDb}
        amount={fx.deesser.amount}
        q={fx.deesser.q}
        accentColor={accent}
        height={58}
        interactive={false}
      />
    );
  }

  if (fxId === 'gate') {
    return (
      <GateVisualizer
        thresholdDb={fx.gate.thresholdDb}
        rangeDb={fx.gate.rangeDb}
        holdMs={fx.gate.holdMs}
        accentColor={accent}
        height={58}
        interactive={false}
      />
    );
  }

  if (fxId === 'multiamp') {
    const presetMeta = getDompicMultiAmpPreset(fx.multiamp.preset);
    return (
      <div className="h-[58px] w-full rounded bg-[#0D1016] border border-[#2B303A] px-2.5 py-1.5 flex flex-col justify-between select-none">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[10px] font-semibold text-[#ECEEF2] truncate">
            {presetMeta.name}
          </span>
          <span className="text-[9px] font-mono uppercase px-1.5 py-0.5 rounded bg-[#EF4444]/15 text-[#FCA5A5] shrink-0">
            10 AMPS
          </span>
        </div>
        <div className="grid grid-cols-5 gap-1.5 items-center pt-1">
          {[
            { k: 'GAIN', v: `${Math.round(fx.multiamp.gain * 100)}%` },
            { k: 'BASS', v: `${fx.multiamp.bassDb >= 0 ? '+' : ''}${fx.multiamp.bassDb.toFixed(0)}` },
            { k: 'MID', v: `${fx.multiamp.midDb >= 0 ? '+' : ''}${fx.multiamp.midDb.toFixed(0)}` },
            { k: 'TREB', v: `${fx.multiamp.trebleDb >= 0 ? '+' : ''}${fx.multiamp.trebleDb.toFixed(0)}` },
            { k: 'CAB', v: `${(fx.multiamp.cabHz / 1000).toFixed(1)}k` },
          ].map((item) => (
            <div key={item.k} className="rounded bg-[#151922] border border-[#232834] px-1 py-0.5 text-center">
              <div className="text-[7px] text-[#7D8594] leading-tight">{item.k}</div>
              <div className="text-[9px] font-mono text-[#ECEEF2] leading-tight">{item.v}</div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (fxId === 'saturator') {
    return (
      <SaturatorVisualizer
        drive={fx.saturator.drive}
        bias={fx.saturator.bias}
        mix={fx.saturator.mix}
        accentColor={accent}
        height={58}
        interactive={false}
      />
    );
  }

  if (fxId === 'exciter') {
    return (
      <ExciterVisualizer
        freqHz={fx.exciter.freqHz}
        drive={fx.exciter.drive}
        airDb={fx.exciter.airDb}
        accentColor={accent}
        height={58}
        interactive={false}
      />
    );
  }

  if (fxId === 'filter') {
    return (
      <FilterVisualizer
        mode={fx.filter.mode}
        cutoffHz={fx.filter.cutoffHz}
        q={fx.filter.q}
        accentColor={accent}
        height={58}
        interactive={false}
      />
    );
  }

  if (fxId === 'chorus') {
    return (
      <ChorusVisualizer
        voices={fx.chorus.voices}
        rateHz={fx.chorus.rateHz}
        depth={fx.chorus.depth}
        accentColor={accent}
        height={58}
        interactive={false}
      />
    );
  }

  if (fxId === 'flanger') {
    return (
      <FlangerVisualizer
        rateHz={fx.flanger.rateHz}
        depth={fx.flanger.depth}
        delayMs={fx.flanger.delayMs}
        feedback={fx.flanger.feedback}
        accentColor={accent}
        height={58}
        interactive={false}
      />
    );
  }

  if (fxId === 'phaser') {
    return (
      <PhaserVisualizer
        stages={fx.phaser.stages}
        centerHz={fx.phaser.centerHz}
        depth={fx.phaser.depth}
        feedback={fx.phaser.feedback}
        accentColor={accent}
        height={58}
        interactive={false}
      />
    );
  }

  if (fxId === 'tremolo') {
    return (
      <TremoloVisualizer
        mode={fx.tremolo.mode}
        shape={fx.tremolo.shape}
        rateHz={fx.tremolo.rateHz}
        depth={fx.tremolo.depth}
        accentColor={accent}
        height={58}
        interactive={false}
      />
    );
  }

  if (fxId === 'reverb') {
    return (
      <ReverbVisualizer
        size={fx.reverb.size}
        decaySec={fx.reverb.decaySec}
        damping={fx.reverb.damping}
        preDelayMs={fx.reverb.preDelayMs}
        accentColor={accent}
        height={58}
        interactive={false}
      />
    );
  }

  if (fxId === 'delay') {
    return (
      <DelayVisualizer
        feedback={fx.delay.feedback}
        mix={fx.delay.mix}
        pingPong={fx.delay.pingPong}
        tempo={fx.delay.tempo}
        accentColor={accent}
        height={58}
        interactive={false}
      />
    );
  }

  return (
    <WidthVisualizer
      widthPct={fx.width.widthPct}
      bassMonoHz={fx.width.bassMonoHz}
      accentColor={accent}
      height={58}
      interactive={false}
    />
  );
};
