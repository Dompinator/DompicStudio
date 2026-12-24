import React, { useEffect, useRef, useState } from 'react';
import { audioEngine } from '../../audio/audioEngine';
import { MultibandBandParams } from '../../types/dompicWave';

interface MultibandCompVisualizerProps {
  trackId: string;
  source: 'trackFx' | 'dompicWave';
  enabled: boolean;
  multibandEnabled: boolean;
  lowCrossHz: number;
  highCrossHz: number;
  kneeDb: number;
  upwardAmount: number;
  bands: [MultibandBandParams, MultibandBandParams, MultibandBandParams];
  selectedBand: number;
  singleThresholdDb: number;
  singleRatio: number;
  accentColor: string;
  bgColor?: string;
  borderColor?: string;
  height?: number;
  onSelectBand: (idx: number) => void;
  onChangeCrossovers: (lowHz: number, highHz: number) => void;
  onChangeBandThreshold: (idx: number, thresholdDb: number) => void;
  onChangeSingleThreshold: (thresholdDb: number) => void;
}

const LOG_MIN = Math.log10(20);
const LOG_MAX = Math.log10(20000);

function freqToX(freqHz: number, width: number): number {
  const c = Math.max(20, Math.min(20000, freqHz));
  return ((Math.log10(c) - LOG_MIN) / (LOG_MAX - LOG_MIN)) * width;
}

function xToFreq(x: number, width: number): number {
  const nx = Math.max(0, Math.min(1, x / Math.max(1, width)));
  return Math.round(Math.pow(10, LOG_MIN + nx * (LOG_MAX - LOG_MIN)));
}

function dbToY(db: number, height: number): number {
  const norm = Math.max(0, Math.min(1, -db / 48));
  return 6 + norm * (height - 14);
}

function yToDb(y: number, height: number): number {
  const norm = Math.max(0, Math.min(1, (y - 6) / Math.max(1, height - 14)));
  return Math.round(-norm * 48);
}

function formatHz(hz: number): string {
  return hz >= 1000 ? `${(hz / 1000).toFixed(hz >= 10000 ? 0 : 1)}k` : `${Math.round(hz)}`;
}

const BAND_LABELS = ['LOW', 'MID', 'HIGH'] as const;
const BAND_TINTS = ['rgba(56,189,248,0.16)', 'rgba(79,166,134,0.16)', 'rgba(232,107,184,0.16)'] as const;
const BAND_STROKES = ['#38BDF8', '#4FA686', '#E86BB8'] as const;

type DragKind =
  | { kind: 'crossLow' }
  | { kind: 'crossHigh' }
  | { kind: 'bandThresh'; idx: number }
  | { kind: 'singleThresh' }
  | null;

export const MultibandCompVisualizer: React.FC<MultibandCompVisualizerProps> = ({
  trackId,
  source,
  enabled,
  multibandEnabled,
  lowCrossHz,
  highCrossHz,
  kneeDb,
  upwardAmount,
  bands,
  selectedBand,
  singleThresholdDb,
  singleRatio,
  accentColor,
  bgColor = '#0D1016',
  borderColor = '#2B303A',
  height = 96,
  onSelectBand,
  onChangeCrossovers,
  onChangeBandThreshold,
  onChangeSingleThreshold,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const dragRef = useRef<DragKind>(null);
  const [size, setSize] = useState({ w: 300, h: height });
  const [cursorMode, setCursorMode] = useState<'default' | 'ew-resize' | 'ns-resize'>('default');

  const propsRef = useRef({
    trackId,
    source,
    enabled,
    multibandEnabled,
    lowCrossHz,
    highCrossHz,
    kneeDb,
    upwardAmount,
    bands,
    selectedBand,
    singleThresholdDb,
    singleRatio,
    accentColor,
    bgColor,
    borderColor,
  });
  propsRef.current = {
    trackId,
    source,
    enabled,
    multibandEnabled,
    lowCrossHz,
    highCrossHz,
    kneeDb,
    upwardAmount,
    bands,
    selectedBand,
    singleThresholdDb,
    singleRatio,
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
    const smoothBandGr: [number, number, number] = [0, 0, 0];
    let smoothSingleGr = 0;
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

      // Background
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

      // Smooth live gain reduction values
      for (let i = 0; i < 3; i++) {
        const raw = telemetry?.bandGrDb[i] ?? 0;
        smoothBandGr[i] = raw > smoothBandGr[i] ? raw : smoothBandGr[i] * 0.86;
      }
      const rawSingle = telemetry?.singleGrDb ?? 0;
      smoothSingleGr = rawSingle > smoothSingleGr ? rawSingle : smoothSingleGr * 0.86;

      // Subtle dB horizontal grid
      ctx.strokeStyle = 'rgba(255,255,255,0.05)';
      ctx.lineWidth = 1;
      for (const db of [-12, -24, -36]) {
        const y = Math.round(dbToY(db, h)) + 0.5;
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(w, y);
        ctx.stroke();
      }

      if (p.multibandEnabled) {
        // Live FFT spectrum behind pillars
        if (analyser) {
          analyser.getByteFrequencyData(fftBuf);
          const sr = analyser.context.sampleRate;
          const bins = fftBuf.length;
          ctx.beginPath();
          ctx.moveTo(0, h);
          for (let px = 0; px <= w; px += 3) {
            const freq = xToFreq(px, w);
            const bin = Math.min(bins - 1, Math.max(0, Math.round((freq / (sr / 2)) * bins)));
            const v = fftBuf[bin] / 255;
            const y = h - v * (h - 6);
            ctx.lineTo(px, y);
          }
          ctx.lineTo(w, h);
          ctx.closePath();
          ctx.fillStyle = p.enabled ? 'rgba(255,255,255,0.07)' : 'rgba(255,255,255,0.03)';
          ctx.fill();
        }

        const x1 = freqToX(p.lowCrossHz, w);
        const x2 = freqToX(p.highCrossHz, w);
        const edges = [0, x1, x2, w];

        for (let i = 0; i < 3; i++) {
          const left = edges[i];
          const right = edges[i + 1];
          const bw = Math.max(12, right - left);
          const band = p.bands[i];
          const isSel = p.selectedBand === i;
          const anySolo = p.bands.some((b) => b.solo);
          const isAudible = anySolo ? band.solo && !band.muted : !band.muted;
          const tint = p.enabled && isAudible ? BAND_TINTS[i] : 'rgba(100,116,139,0.08)';
          const stroke = p.enabled && isAudible ? BAND_STROKES[i] : '#475569';
          const threshY = dbToY(band.thresholdDb, h);

          // Pillar fill above threshold
          ctx.fillStyle = tint;
          ctx.fillRect(left + 1, threshY, bw - 2, Math.max(0, h - threshY));

          // Active band highlight border
          if (isSel && p.enabled) {
            ctx.strokeStyle = stroke;
            ctx.globalAlpha = 0.5;
            ctx.lineWidth = 1.5;
            ctx.strokeRect(left + 1.5, 1.5, bw - 3, h - 3);
            ctx.globalAlpha = 1;
          }

          // Upward lift glow at bottom
          const upAmt = Math.max(band.upRatio, p.upwardAmount);
          if (p.enabled && isAudible && upAmt > 0.02) {
            const upH = Math.min(26, upAmt * 24);
            const grad = ctx.createLinearGradient(0, h, 0, h - upH);
            grad.addColorStop(0, stroke);
            grad.addColorStop(1, 'transparent');
            ctx.globalAlpha = 0.28;
            ctx.fillStyle = grad;
            ctx.fillRect(left + 2, h - upH, bw - 4, upH);
            ctx.globalAlpha = 1;
          }

          // Live Gain Reduction pillar dropping from top!
          const grDb = Math.min(24, smoothBandGr[i]);
          if (p.enabled && isAudible && grDb > 0.08) {
            const grH = Math.min(h - 6, (grDb / 24) * (h - 6));
            ctx.fillStyle = '#F59E0B';
            ctx.globalAlpha = 0.38;
            ctx.fillRect(left + bw - 9, 2, 6, grH);
            ctx.globalAlpha = 0.9;
            ctx.fillRect(left + bw - 9, 2 + grH - 2, 6, 2);
            ctx.globalAlpha = 1;
          }

          // Draggable Threshold pillar line & handle pill
          ctx.strokeStyle = stroke;
          ctx.lineWidth = isSel ? 2.2 : 1.5;
          ctx.beginPath();
          ctx.moveTo(left + 2, threshY);
          ctx.lineTo(right - 2, threshY);
          ctx.stroke();

          // Small centered grip bar on threshold line
          const gripW = Math.min(22, bw * 0.45);
          ctx.fillStyle = stroke;
          ctx.fillRect(left + bw / 2 - gripW / 2, threshY - 2, gripW, 4);

          // Makeup gain indicator tick
          const gainOffsetY = Math.max(8, Math.min(h - 8, threshY - band.gainDb * 1.1));
          ctx.fillStyle = 'rgba(255,255,255,0.6)';
          ctx.beginPath();
          ctx.arc(left + 7, gainOffsetY, 2.1, 0, Math.PI * 2);
          ctx.fill();

          // Label + threshold dB readout
          ctx.font = 'bold 9px ui-monospace, SFMono-Regular, monospace';
          ctx.fillStyle = isSel ? '#F8FAFC' : 'rgba(226,232,240,0.68)';
          ctx.textAlign = 'left';
          const statusTag = band.muted ? ' M' : band.solo ? ' S' : '';
          ctx.fillText(`${BAND_LABELS[i]}${statusTag}`, left + 5, 11);
          ctx.fillStyle = stroke;
          ctx.textAlign = 'right';
          ctx.fillText(`${Math.round(band.thresholdDb)}dB`, right - 5, Math.max(21, threshY - 5));
        }

        // Draggable crossover divider lines
        for (const [cx, hz] of [
          [x1, p.lowCrossHz],
          [x2, p.highCrossHz],
        ] as const) {
          ctx.strokeStyle = 'rgba(226,232,240,0.55)';
          ctx.lineWidth = 1.5;
          ctx.setLineDash([3, 3]);
          ctx.beginPath();
          ctx.moveTo(cx, 0);
          ctx.lineTo(cx, h);
          ctx.stroke();
          ctx.setLineDash([]);

          // Handle diamond at top
          ctx.fillStyle = '#111317';
          ctx.strokeStyle = p.accentColor;
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.arc(cx, h - 10, 4, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();

          ctx.font = '9px ui-monospace, SFMono-Regular, monospace';
          ctx.fillStyle = '#E2E8F0';
          ctx.textAlign = 'center';
          ctx.fillText(formatHz(hz), cx, h - 17);
        }
      } else {
        // 1-Band interactive transfer curve + live GR meter pillar
        const grColW = 14;
        const graphW = w - grColW - 6;
        const pad = 6;
        const innerW = graphW - pad * 2;
        const innerH = h - pad * 2;

        // 1:1 diagonal reference
        ctx.strokeStyle = 'rgba(255,255,255,0.12)';
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(pad, h - pad);
        ctx.lineTo(pad + innerW, pad);
        ctx.stroke();
        ctx.setLineDash([]);

        // Soft knee curve
        const threshNorm = Math.max(0, Math.min(1, (p.singleThresholdDb + 48) / 48));
        const ratio = Math.max(1, p.singleRatio);
        const kneeNorm = (Math.max(0, p.kneeDb) / 48) * 0.5;
        ctx.strokeStyle = p.enabled ? p.accentColor : '#64748B';
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        for (let i = 0; i <= 60; i++) {
          const inN = i / 60;
          let outN = inN;
          if (inN > threshNorm + kneeNorm) {
            outN = threshNorm + (inN - threshNorm) / ratio;
          } else if (kneeNorm > 0.001 && inN > threshNorm - kneeNorm) {
            const t = (inN - (threshNorm - kneeNorm)) / (2 * kneeNorm);
            const hard = threshNorm + (inN - threshNorm) / ratio;
            outN = inN * (1 - t * t) + hard * (t * t);
          }
          const px = pad + inN * innerW;
          const py = h - pad - outN * innerH;
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.stroke();

        // Draggable threshold dot
        const kx = pad + threshNorm * innerW;
        const ky = h - pad - threshNorm * innerH;
        ctx.fillStyle = '#0D1016';
        ctx.strokeStyle = p.enabled ? p.accentColor : '#64748B';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(kx, ky, 5, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        // Live GR meter pillar on right
        const mx = w - grColW;
        ctx.fillStyle = 'rgba(255,255,255,0.06)';
        ctx.fillRect(mx, pad, grColW - 3, innerH);
        const grNorm = Math.min(1, smoothSingleGr / 24);
        if (p.enabled && grNorm > 0.005) {
          ctx.fillStyle = '#F59E0B';
          ctx.fillRect(mx, pad, grColW - 3, grNorm * innerH);
        }

        ctx.font = 'bold 9px ui-monospace, SFMono-Regular, monospace';
        ctx.fillStyle = '#E2E8F0';
        ctx.textAlign = 'left';
        ctx.fillText(`1-BAND  ${Math.round(p.singleThresholdDb)}dB  ${ratio.toFixed(1)}:1`, 8, 13);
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

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const { x, y, w, h } = getLocalPos(e);
    e.currentTarget.setPointerCapture(e.pointerId);

    if (!multibandEnabled) {
      dragRef.current = { kind: 'singleThresh' };
      const graphW = Math.max(20, w - 26);
      const norm = Math.max(0, Math.min(1, (x - 6) / graphW));
      onChangeSingleThreshold(Math.round(-48 + norm * 48));
      return;
    }

    const x1 = freqToX(lowCrossHz, w);
    const x2 = freqToX(highCrossHz, w);
    if (Math.abs(x - x1) <= 8) {
      dragRef.current = { kind: 'crossLow' };
      return;
    }
    if (Math.abs(x - x2) <= 8) {
      dragRef.current = { kind: 'crossHigh' };
      return;
    }

    const idx = x < x1 ? 0 : x < x2 ? 1 : 2;
    onSelectBand(idx);
    dragRef.current = { kind: 'bandThresh', idx };
    onChangeBandThreshold(idx, yToDb(y, h));
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const { x, y, w, h } = getLocalPos(e);
    const d = dragRef.current;

    if (!d) {
      if (!multibandEnabled) {
        setCursorMode('ew-resize');
        return;
      }
      const x1 = freqToX(lowCrossHz, w);
      const x2 = freqToX(highCrossHz, w);
      if (Math.abs(x - x1) <= 8 || Math.abs(x - x2) <= 8) {
        setCursorMode('ew-resize');
      } else {
        setCursorMode('ns-resize');
      }
      return;
    }

    if (d.kind === 'crossLow') {
      const nextLow = Math.max(60, Math.min(highCrossHz - 140, Math.min(1200, xToFreq(x, w))));
      onChangeCrossovers(nextLow, highCrossHz);
    } else if (d.kind === 'crossHigh') {
      const nextHigh = Math.max(lowCrossHz + 140, Math.min(10000, Math.max(800, xToFreq(x, w))));
      onChangeCrossovers(lowCrossHz, nextHigh);
    } else if (d.kind === 'bandThresh') {
      onChangeBandThreshold(d.idx, yToDb(y, h));
    } else if (d.kind === 'singleThresh') {
      const graphW = Math.max(20, w - 26);
      const norm = Math.max(0, Math.min(1, (x - 6) / graphW));
      onChangeSingleThreshold(Math.round(-48 + norm * 48));
    }
  };

  const handlePointerUp = () => {
    dragRef.current = null;
  };

  return (
    <div
      ref={containerRef}
      className="w-full rounded overflow-hidden border select-none relative"
      style={{ height, backgroundColor: bgColor, borderColor }}
    >
      <canvas
        ref={canvasRef}
        className="w-full h-full block touch-none"
        style={{ cursor: cursorMode }}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        title={
          multibandEnabled
            ? 'Drag pillars vertically to set band threshold · Drag dotted lines horizontally to move crossovers'
            : 'Drag horizontally to set threshold'
        }
      />
    </div>
  );
};
