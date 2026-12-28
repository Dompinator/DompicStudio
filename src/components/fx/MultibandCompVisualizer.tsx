import React, { useEffect, useRef, useState } from 'react';
import { audioEngine } from '../../audio/audioEngine';
import { DompicCompressorMode, MultibandBandParams } from '../../types/dompicWave';

interface MultibandCompVisualizerProps {
  trackId: string;
  source: 'trackFx' | 'dompicWave';
  enabled: boolean;
  mode?: DompicCompressorMode;
  multibandEnabled?: boolean;
  lowCrossHz: number;
  highCrossHz: number;
  kneeDb?: number;
  upwardAmount?: number;
  bands: [MultibandBandParams, MultibandBandParams, MultibandBandParams];
  selectedBand?: number;
  singleThresholdDb: number;
  singleLowerThresholdDb?: number;
  singleRatio?: number;
  accentColor?: string;
  bgColor?: string;
  borderColor?: string;
  height?: number;
  onSelectBand?: (idx: number) => void;
  onChangeCrossovers?: (lowHz: number, highHz: number) => void;
  onChangeBandThreshold: (idx: number, thresholdDb: number) => void;
  onChangeBandLowerThreshold?: (idx: number, lowerThresholdDb: number) => void;
  onChangeSingleThreshold: (thresholdDb: number) => void;
  onChangeSingleLowerThreshold?: (lowerThresholdDb: number) => void;
}

const DB_TOP = 0;
const DB_BOTTOM = -72;
const DEFAULT_UPPER_DB: [number, number, number] = [-22, -18, -24];
const DEFAULT_LOWER_DB: [number, number, number] = [-34, -36, -32];
const BAND_NAMES = ['LOW', 'BAND', 'HIGH'] as const;

function dbToY(db: number, height: number): number {
  const padY = 4;
  const norm = Math.max(0, Math.min(1, (DB_TOP - db) / (DB_TOP - DB_BOTTOM)));
  return padY + norm * Math.max(10, height - padY * 2);
}

function yToDb(y: number, height: number): number {
  const padY = 4;
  const norm = Math.max(0, Math.min(1, (y - padY) / Math.max(10, height - padY * 2)));
  return DB_TOP - norm * (DB_TOP - DB_BOTTOM);
}

type DragTarget =
  | { kind: 'upper'; idx: number }
  | { kind: 'lower'; idx: number }
  | { kind: 'singleUpper' }
  | { kind: 'singleLower' }
  | null;

function drawScanlineBlock(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  isTop: boolean,
  active: boolean,
  accent: string,
  energyBoost: number
) {
  if (h <= 1 || w <= 2) return;
  const baseColor = active ? accent : '#475569';

  // Solid gradient body
  const grad = ctx.createLinearGradient(0, isTop ? y : y + h, 0, isTop ? y + h : y);
  if (active) {
    const solidAlpha = Math.min(0.96, 0.72 + energyBoost * 0.24);
    const fadeAlpha = Math.min(0.75, 0.28 + energyBoost * 0.22);
    grad.addColorStop(0, baseColor);
    grad.addColorStop(0.55, `${baseColor}${Math.round(solidAlpha * 255).toString(16).padStart(2, '0')}`);
    grad.addColorStop(1, `${baseColor}${Math.round(fadeAlpha * 255).toString(16).padStart(2, '0')}`);
  } else {
    grad.addColorStop(0, 'rgba(71,85,105,0.42)');
    grad.addColorStop(1, 'rgba(71,85,105,0.12)');
  }

  // Draw crisp Vital-style horizontal scanlines fading near the threshold edge
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();

  // Fill background wash subtly so blocks always read solid yet crisp
  ctx.fillStyle = active ? 'rgba(18, 28, 34, 0.75)' : 'rgba(18, 22, 28, 0.5)';
  ctx.fillRect(x, y, w, h);

  const lineStep = 3;
  const fadeZone = Math.min(h, Math.max(18, h * 0.65));

  if (isTop) {
    // Upper (downward) block: solid near top, striped toward bottom threshold edge
    const solidH = Math.max(0, h - fadeZone);
    if (solidH > 0) {
      ctx.fillStyle = active ? `${baseColor}A8` : 'rgba(71,85,105,0.34)';
      ctx.fillRect(x, y, w, solidH);
    }
    for (let ly = y + solidH; ly < y + h; ly += lineStep) {
      const distFromEdge = (y + h - ly) / Math.max(1, fadeZone);
      const alpha = active
        ? Math.min(0.95, 0.22 + (1 - distFromEdge) * 0.2 + distFromEdge * 0.52 + energyBoost * 0.18)
        : 0.18;
      ctx.fillStyle = active ? baseColor : '#64748B';
      ctx.globalAlpha = alpha;
      const barH = Math.max(1, lineStep - (distFromEdge < 0.5 ? 1.15 : 0.85));
      ctx.fillRect(x, ly, w, barH);
    }
    // Crisp Vital bright bottom edge bar
    ctx.globalAlpha = active ? 0.92 : 0.45;
    ctx.fillStyle = active ? '#D8FFF4' : '#94A3B8';
    ctx.fillRect(x, y + h - 1.5, w, 1.5);
  } else {
    // Lower (upward) block: bright scanlines rising toward top threshold edge, darker toward bottom
    for (let ly = y; ly < y + h; ly += lineStep) {
      const distFromEdge = (ly - y) / Math.max(1, fadeZone);
      const t = Math.max(0, Math.min(1, distFromEdge));
      const alpha = active
        ? Math.min(0.9, 0.52 * (1 - t * 0.72) + 0.14 + energyBoost * 0.22)
        : 0.16;
      ctx.fillStyle = active ? baseColor : '#64748B';
      ctx.globalAlpha = alpha;
      ctx.fillRect(x, ly, w, Math.max(1, lineStep - 1.15));
    }
    // Crisp top edge bar
    ctx.globalAlpha = active ? 0.9 : 0.42;
    ctx.fillStyle = active ? '#9EF5DF' : '#94A3B8';
    ctx.fillRect(x, y, w, 1.5);
  }

  ctx.restore();
}

export const MultibandCompVisualizer: React.FC<MultibandCompVisualizerProps> = ({
  trackId,
  source,
  enabled,
  mode,
  multibandEnabled,
  lowCrossHz,
  highCrossHz,
  bands,
  selectedBand = 1,
  singleThresholdDb,
  singleLowerThresholdDb = -36,
  accentColor = '#00E5B0',
  bgColor = '#14191F',
  borderColor = '#2A313C',
  height = 84,
  onSelectBand,
  onChangeBandThreshold,
  onChangeBandLowerThreshold,
  onChangeSingleThreshold,
  onChangeSingleLowerThreshold,
}) => {
  const effectiveMode: DompicCompressorMode =
    mode ?? (multibandEnabled === false ? 'singleBand' : 'multiband');

  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const dragRef = useRef<DragTarget>(null);
  const [size, setSize] = useState({ w: 220, h: height });
  const [hoverInfo, setHoverInfo] = useState<{ label: string; x: number; y: number } | null>(null);

  const propsRef = useRef({
    trackId,
    source,
    enabled,
    effectiveMode,
    lowCrossHz,
    highCrossHz,
    bands,
    selectedBand,
    singleThresholdDb,
    singleLowerThresholdDb,
    accentColor,
    bgColor,
    borderColor,
  });
  propsRef.current = {
    trackId,
    source,
    enabled,
    effectiveMode,
    lowCrossHz,
    highCrossHz,
    bands,
    selectedBand,
    singleThresholdDb,
    singleLowerThresholdDb,
    accentColor,
    bgColor,
    borderColor,
  };

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 20) {
        setSize({ w: Math.round(rect.width), h: height });
      }
    });
    ro.observe(el);
    const r = el.getBoundingClientRect();
    if (r.width > 20) setSize({ w: Math.round(r.width), h: height });
    return () => ro.disconnect();
  }, [height]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const fftBuf = new Uint8Array(1024);
    const smoothLevel: [number, number, number] = [0, 0, 0];
    const smoothGr: [number, number, number] = [0, 0, 0];
    let smoothSingleGr = 0;
    let smoothSingleLevel = 0;
    let rafId = 0;

    const draw = () => {
      if (document.hidden) {
        rafId = requestAnimationFrame(draw);
        return;
      }
      const p = propsRef.current;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.max(80, size.w);
      const h = Math.max(48, size.h);
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      // Deep Vital slate recess background
      ctx.fillStyle = p.bgColor;
      ctx.fillRect(0, 0, w, h);

      const analyser =
        p.source === 'dompicWave'
          ? audioEngine.getDompicWaveAnalyser(p.trackId)
          : audioEngine.getTrackFxAnalyser(p.trackId);
      const telemetry =
        p.source === 'dompicWave'
          ? audioEngine.getDompicWaveCompressorTelemetry(p.trackId)
          : audioEngine.getTrackCompressorTelemetry(p.trackId);

      // Compute live per-band energy directly from existing analyser FFT
      if (analyser) {
        analyser.getByteFrequencyData(fftBuf);
        const nyq = analyser.context.sampleRate / 2;
        const n = fftBuf.length;
        const lowBin = Math.max(1, Math.min(n - 2, Math.round((p.lowCrossHz / nyq) * n)));
        const highBin = Math.max(lowBin + 1, Math.min(n - 1, Math.round((p.highCrossHz / nyq) * n)));
        const ranges: Array<[number, number]> = [
          [1, lowBin],
          [lowBin, highBin],
          [highBin, Math.min(n, Math.round((16000 / nyq) * n))],
        ];
        let totalPeak = 0;
        for (let i = 0; i < 3; i++) {
          const [a, b] = ranges[i];
          let sum = 0;
          let count = 0;
          for (let k = a; k < b; k++) {
            sum += fftBuf[k] / 255;
            count++;
          }
          const avg = count > 0 ? sum / count : 0;
          const boosted = Math.min(1, avg * 1.9);
          totalPeak = Math.max(totalPeak, boosted);
          smoothLevel[i] =
            boosted > smoothLevel[i] ? smoothLevel[i] + (boosted - smoothLevel[i]) * 0.45 : smoothLevel[i] * 0.88;
        }
        smoothSingleLevel =
          totalPeak > smoothSingleLevel
            ? smoothSingleLevel + (totalPeak - smoothSingleLevel) * 0.45
            : smoothSingleLevel * 0.88;
      } else {
        for (let i = 0; i < 3; i++) smoothLevel[i] *= 0.85;
        smoothSingleLevel *= 0.85;
      }

      for (let i = 0; i < 3; i++) {
        const raw = telemetry?.bandGrDb[i] ?? 0;
        smoothGr[i] = raw > smoothGr[i] ? raw : smoothGr[i] * 0.86;
      }
      const rawSingleGr = telemetry?.singleGrDb ?? 0;
      smoothSingleGr = rawSingleGr > smoothSingleGr ? rawSingleGr : smoothSingleGr * 0.86;

      // Subtle Vital teal accent (falls back neatly to theme accent)
      const vitalTeal = '#00E5B0';
      const activeColor = p.accentColor === '#4FA686' || p.accentColor === '#00E5B0' ? vitalTeal : p.accentColor;

      if (p.effectiveMode === 'singleBand') {
        const padX = 8;
        const colW = Math.max(24, w - padX * 2);
        const upperDb = Math.max(-48, Math.min(0, p.singleThresholdDb));
        const lowerDb = Math.max(-72, Math.min(upperDb - 4, p.singleLowerThresholdDb));
        const topEdgeY = dbToY(upperDb, h);
        const botEdgeY = dbToY(lowerDb, h);
        const grBoost = Math.min(1, smoothSingleGr / 14);
        const active = p.enabled;

        drawScanlineBlock(ctx, padX, 2, colW, Math.max(4, topEdgeY - 2), true, active, activeColor, grBoost);
        drawScanlineBlock(
          ctx,
          padX,
          botEdgeY,
          colW,
          Math.max(4, h - botEdgeY - 2),
          false,
          active,
          activeColor,
          smoothSingleLevel * 0.6
        );

        // Live meter bar inside center gap
        if (active && smoothSingleLevel > 0.02) {
          const lvlH = smoothSingleLevel * (h - 6);
          ctx.fillStyle = activeColor;
          ctx.globalAlpha = 0.14;
          ctx.fillRect(padX + colW * 0.25, h - 3 - lvlH, colW * 0.5, lvlH);
          ctx.globalAlpha = 1;
        }
      } else {
        const gap = 8;
        const padX = 8;
        const colW = Math.max(16, (w - padX * 2 - gap * 2) / 3);

        for (let i = 0; i < 3; i++) {
          const x = padX + i * (colW + gap);
          const b = p.bands[i];
          const bandActiveInMode =
            p.effectiveMode === 'multiband' ||
            (p.effectiveMode === 'lowBand' && i === 0) ||
            (p.effectiveMode === 'highBand' && i === 2);
          const anySolo = p.bands.some((bd) => bd.solo);
          const isAudible = anySolo ? b.solo && !b.muted : !b.muted;
          const active = p.enabled && bandActiveInMode && isAudible;

          const upperDb = Math.max(-48, Math.min(0, b.thresholdDb));
          const lowerDb = Math.max(-72, Math.min(upperDb - 4, b.lowerThresholdDb ?? DEFAULT_LOWER_DB[i]));
          const topEdgeY = dbToY(upperDb, h);
          const botEdgeY = dbToY(lowerDb, h);
          const grBoost = Math.min(1, smoothGr[i] / 12);

          // Upper (downward compression) hanging block
          drawScanlineBlock(ctx, x, 2, colW, Math.max(4, topEdgeY - 2), true, active, activeColor, grBoost);

          // Live gain reduction flash right below top edge
          if (active && smoothGr[i] > 0.15) {
            const grH = Math.min(h * 0.45, (smoothGr[i] / 24) * (h - 8));
            ctx.fillStyle = '#E6FFF8';
            ctx.globalAlpha = 0.24;
            ctx.fillRect(x, topEdgeY, colW, grH);
            ctx.globalAlpha = 1;
          }

          // Lower (upward compression) rising block
          drawScanlineBlock(
            ctx,
            x,
            botEdgeY,
            colW,
            Math.max(4, h - botEdgeY - 2),
            false,
            active,
            activeColor,
            smoothLevel[i] * 0.65
          );

          // Live subtle level strip behind scanlines when active
          if (active && smoothLevel[i] > 0.025) {
            const meterH = smoothLevel[i] * (h - 8);
            ctx.fillStyle = activeColor;
            ctx.globalAlpha = 0.11;
            ctx.fillRect(x + 2, h - 3 - meterH, colW - 4, meterH);
            ctx.globalAlpha = 1;
          }

          // Vital tiny twin footer notches at very bottom of each band column
          const notchW = Math.min(10, colW * 0.22);
          ctx.fillStyle = active ? 'rgba(216,255,244,0.55)' : 'rgba(148,163,184,0.22)';
          ctx.fillRect(x + colW / 2 - notchW - 1, h - 3, notchW, 1.5);
          ctx.fillRect(x + colW / 2 + 1, h - 3, notchW, 1.5);

          // Selected subtle rim when hovering/editing
          if (p.effectiveMode === 'multiband' && p.selectedBand === i && active) {
            ctx.strokeStyle = 'rgba(255,255,255,0.12)';
            ctx.lineWidth = 1;
            ctx.strokeRect(x + 0.5, 1.5, colW - 1, h - 3);
          }
        }
      }

      rafId = requestAnimationFrame(draw);
    };

    rafId = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(rafId);
  }, [size.w, size.h]);

  const getLocalPos = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top, w: rect.width, h: rect.height };
  };

  const resolveColumn = (x: number, w: number) => {
    if (effectiveMode === 'singleBand') return 0;
    const gap = 8;
    const padX = 8;
    const colW = Math.max(16, (w - padX * 2 - gap * 2) / 3);
    const rel = x - padX;
    return Math.max(0, Math.min(2, Math.floor(rel / (colW + gap))));
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const { x, y, w, h } = getLocalPos(e);
    e.currentTarget.setPointerCapture(e.pointerId);

    if (effectiveMode === 'singleBand') {
      const topY = dbToY(Math.max(-48, Math.min(0, singleThresholdDb)), h);
      const botY = dbToY(Math.max(-72, Math.min(singleThresholdDb - 4, singleLowerThresholdDb)), h);
      const isTop = Math.abs(y - topY) <= Math.abs(y - botY);
      dragRef.current = { kind: isTop ? 'singleUpper' : 'singleLower' };
      const db = yToDb(y, h);
      if (isTop) {
        onChangeSingleThreshold(Math.round(Math.max(-48, Math.min(0, db))));
      } else if (onChangeSingleLowerThreshold) {
        onChangeSingleLowerThreshold(Math.round(Math.max(-72, Math.min(singleThresholdDb - 4, db))));
      }
      return;
    }

    const idx = resolveColumn(x, w);
    onSelectBand?.(idx);
    const b = bands[idx] ?? bands[0];
    const upperDb = Math.max(-48, Math.min(0, b.thresholdDb));
    const lowerDb = Math.max(-72, Math.min(upperDb - 4, b.lowerThresholdDb ?? DEFAULT_LOWER_DB[idx]));
    const topY = dbToY(upperDb, h);
    const botY = dbToY(lowerDb, h);
    const isTop = Math.abs(y - topY) <= Math.abs(y - botY);

    dragRef.current = { kind: isTop ? 'upper' : 'lower', idx };
    const db = yToDb(y, h);
    if (isTop) {
      onChangeBandThreshold(idx, Math.round(Math.max(-48, Math.min(0, db))));
    } else if (onChangeBandLowerThreshold) {
      onChangeBandLowerThreshold(idx, Math.round(Math.max(-72, Math.min(upperDb - 4, db))));
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const { x, y, w, h } = getLocalPos(e);
    const d = dragRef.current;

    if (!d) {
      if (effectiveMode === 'singleBand') {
        setHoverInfo({
          label: `HI ${Math.round(singleThresholdDb)}dB · LO ${Math.round(singleLowerThresholdDb)}dB`,
          x,
          y,
        });
      } else {
        const idx = resolveColumn(x, w);
        const b = bands[idx] ?? bands[0];
        setHoverInfo({
          label: `${BAND_NAMES[idx]}  HI ${Math.round(b.thresholdDb)} · LO ${Math.round(b.lowerThresholdDb ?? DEFAULT_LOWER_DB[idx])}`,
          x,
          y,
        });
      }
      return;
    }

    const db = yToDb(y, h);
    if (d.kind === 'singleUpper') {
      const next = Math.round(Math.max(-48, Math.min(0, db)));
      onChangeSingleThreshold(next);
      setHoverInfo({ label: `UPPER ${next} dB`, x, y });
    } else if (d.kind === 'singleLower') {
      const next = Math.round(Math.max(-72, Math.min(singleThresholdDb - 4, db)));
      onChangeSingleLowerThreshold?.(next);
      setHoverInfo({ label: `LOWER ${next} dB`, x, y });
    } else if (d.kind === 'upper') {
      const next = Math.round(Math.max(-48, Math.min(0, db)));
      onChangeBandThreshold(d.idx, next);
      setHoverInfo({ label: `${BAND_NAMES[d.idx]} UPPER ${next} dB`, x, y });
    } else if (d.kind === 'lower') {
      const b = bands[d.idx] ?? bands[0];
      const next = Math.round(Math.max(-72, Math.min(b.thresholdDb - 4, db)));
      onChangeBandLowerThreshold?.(d.idx, next);
      setHoverInfo({ label: `${BAND_NAMES[d.idx]} LOWER ${next} dB`, x, y });
    }
  };

  const handlePointerUp = () => {
    dragRef.current = null;
  };

  const handleDoubleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const midY = rect.height / 2;
    if (effectiveMode === 'singleBand') {
      if (y < midY) onChangeSingleThreshold(-18);
      else onChangeSingleLowerThreshold?.(-36);
      return;
    }
    const idx = resolveColumn(x, rect.width);
    if (y < midY) onChangeBandThreshold(idx, DEFAULT_UPPER_DB[idx]);
    else onChangeBandLowerThreshold?.(idx, DEFAULT_LOWER_DB[idx]);
  };

  return (
    <div
      ref={containerRef}
      className="w-full rounded-md overflow-hidden border select-none relative"
      style={{ height, backgroundColor: bgColor, borderColor }}
    >
      <canvas
        ref={canvasRef}
        className="w-full h-full block touch-none cursor-ns-resize"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onPointerLeave={() => {
          dragRef.current = null;
          setHoverInfo(null);
        }}
        onDoubleClick={handleDoubleClick}
        title="Drag upper block for downward threshold · Drag lower block for upward threshold · Double-click to reset"
      />
      {hoverInfo && (
        <div
          className="pointer-events-none absolute top-1 right-1.5 px-1.5 py-0.5 rounded bg-black/70 text-[9px] font-mono text-[#D8FFF4] border border-white/10"
        >
          {hoverInfo.label}
        </div>
      )}
    </div>
  );
};
