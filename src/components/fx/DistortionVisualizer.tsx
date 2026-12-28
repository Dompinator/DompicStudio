import React, { useEffect, useRef, useState } from 'react';
import { audioEngine } from '../../audio/audioEngine';
import { downsampleNormToFactor, evaluateDistortionSample } from '../../audio/dspHelpers';
import { DompicDistortionMode } from '../../types/dompicWave';

interface DistortionVisualizerProps {
  trackId: string;
  source: 'trackFx' | 'dompicWave';
  enabled: boolean;
  mode: DompicDistortionMode;
  drive: number;
  bitCrush: number;
  downsample: number;
  mix: number;
  accentColor: string;
  bgColor?: string;
  borderColor?: string;
  height?: number;
  onChangeDriveAndCrush?: (drive: number, bitCrush: number) => void;
}

export const DistortionVisualizer: React.FC<DistortionVisualizerProps> = ({
  trackId,
  source,
  enabled,
  mode,
  drive,
  bitCrush,
  downsample,
  mix,
  accentColor,
  bgColor = '#0D1016',
  borderColor = '#2B303A',
  height = 84,
  onChangeDriveAndCrush,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const dragRef = useRef<{ startX: number; startY: number; drive: number; crush: number } | null>(null);
  const [size, setSize] = useState({ w: 240, h: height });

  const propsRef = useRef({
    trackId,
    source,
    enabled,
    mode,
    drive,
    bitCrush,
    downsample,
    mix,
    accentColor,
    bgColor,
  });
  propsRef.current = {
    trackId,
    source,
    enabled,
    mode,
    drive,
    bitCrush,
    downsample,
    mix,
    accentColor,
    bgColor,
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

    const timeBuf = new Float32Array(512);
    let rafId = 0;

    const draw = () => {
      if (document.hidden) {
        rafId = requestAnimationFrame(draw);
        return;
      }
      const p = propsRef.current;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.max(80, size.w);
      const h = Math.max(44, size.h);
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      ctx.fillStyle = p.bgColor;
      ctx.fillRect(0, 0, w, h);

      // Split canvas: left 42% = Transfer Curve, right 58% = Live / Preview Waveform
      const curveW = Math.round(w * 0.42);
      const waveX = curveW + 4;
      const waveW = Math.max(40, w - waveX - 4);
      const midY = h / 2;

      // Divider
      ctx.strokeStyle = 'rgba(255,255,255,0.08)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(curveW + 0.5, 4);
      ctx.lineTo(curveW + 0.5, h - 4);
      ctx.stroke();

      // --- Left: Transfer Curve ---
      const cPad = 6;
      const cInnerW = curveW - cPad * 2;
      const cInnerH = h - cPad * 2;

      // Zero cross & dry diagonal
      ctx.strokeStyle = 'rgba(255,255,255,0.08)';
      ctx.beginPath();
      ctx.moveTo(cPad, midY);
      ctx.lineTo(curveW - cPad, midY);
      ctx.moveTo(cPad + cInnerW / 2, cPad);
      ctx.lineTo(cPad + cInnerW / 2, h - cPad);
      ctx.stroke();

      ctx.strokeStyle = 'rgba(255,255,255,0.16)';
      ctx.setLineDash([2, 2]);
      ctx.beginPath();
      ctx.moveTo(cPad, h - cPad);
      ctx.lineTo(cPad + cInnerW, cPad);
      ctx.stroke();
      ctx.setLineDash([]);

      // Shaped transfer curve (exact match to DSP WaveShaperNode!)
      ctx.strokeStyle = p.enabled ? p.accentColor : '#64748B';
      ctx.lineWidth = 2;
      ctx.beginPath();
      const steps = 96;
      for (let i = 0; i <= steps; i++) {
        const xNorm = (i / steps) * 2 - 1;
        const yWet = evaluateDistortionSample(xNorm, p.mode, p.drive, p.bitCrush);
        const yOut = xNorm * (1 - p.mix) + yWet * p.mix;
        const px = cPad + (i / steps) * cInnerW;
        const py = midY - yOut * (cInnerH / 2);
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.stroke();

      // --- Right: Live Waveform / Shaped Sine Preview ---
      ctx.strokeStyle = 'rgba(255,255,255,0.08)';
      ctx.beginPath();
      ctx.moveTo(waveX, midY);
      ctx.lineTo(waveX + waveW, midY);
      ctx.stroke();

      const analyser =
        p.source === 'dompicWave'
          ? audioEngine.getDompicWaveAnalyser(p.trackId)
          : audioEngine.getTrackFxAnalyser(p.trackId);

      let hasLiveSignal = false;
      if (analyser) {
        analyser.getFloatTimeDomainData(timeBuf);
        let maxAbs = 0;
        for (let i = 0; i < timeBuf.length; i++) {
          const a = Math.abs(timeBuf[i]);
          if (a > maxAbs) maxAbs = a;
        }
        hasLiveSignal = maxAbs > 0.004;
      }

      if (hasLiveSignal) {
        // Real live post-FX waveform
        ctx.strokeStyle = p.enabled ? p.accentColor : '#64748B';
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        for (let i = 0; i < waveW; i++) {
          const idx = Math.min(timeBuf.length - 1, Math.floor((i / waveW) * timeBuf.length));
          const s = Math.max(-1, Math.min(1, timeBuf[idx] * 1.4));
          const px = waveX + i;
          const py = midY - s * (h / 2 - 7);
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.stroke();
      } else {
        // Clean reference sine vs shaped + bitcrushed + downsampled preview wave
        ctx.strokeStyle = 'rgba(255,255,255,0.16)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        for (let i = 0; i <= waveW; i += 2) {
          const dry = Math.sin((i / waveW) * Math.PI * 2 * 1.5);
          const px = waveX + i;
          const py = midY - dry * (h / 2 - 9);
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.stroke();

        const effDown = p.mode === 'downsample' ? Math.max(p.drive, p.downsample) : p.downsample;
        const factor = downsampleNormToFactor(effDown);
        // Visualize downsample hold interval clearly on the preview waveform
        const samplePeriodPx = Math.max(1, factor * 1.45);
        let heldSample = 0;
        let lastHoldStep = -1;

        ctx.strokeStyle = p.enabled ? p.accentColor : '#64748B';
        ctx.lineWidth = 2;
        ctx.beginPath();
        for (let i = 0; i <= waveW; i++) {
          const holdStep = Math.floor(i / samplePeriodPx);
          if (holdStep !== lastHoldStep) {
            lastHoldStep = holdStep;
            const dry = Math.sin(((holdStep * samplePeriodPx) / waveW) * Math.PI * 2 * 1.5);
            const wet = evaluateDistortionSample(dry, p.mode, p.drive, p.bitCrush);
            heldSample = dry * (1 - p.mix) + wet * p.mix;
          }
          const px = waveX + i;
          const py = midY - heldSample * (h / 2 - 9);
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.stroke();
      }

      // Corner telemetry labels
      const bits = Math.round(16 - p.bitCrush * 14);
      const effDownReadout = p.mode === 'downsample' ? Math.max(p.drive, p.downsample) : p.downsample;
      const factor = downsampleNormToFactor(effDownReadout);
      ctx.font = '9px ui-monospace, SFMono-Regular, monospace';
      ctx.fillStyle = 'rgba(226,232,240,0.68)';
      ctx.textAlign = 'left';
      ctx.fillText(p.mode === 'downsample' ? 'DOWNSAMP' : 'CURVE', 6, 11);
      ctx.textAlign = 'right';
      ctx.fillText(`${bits}b · ${factor.toFixed(factor >= 10 ? 0 : 1)}x`, w - 6, 11);

      rafId = requestAnimationFrame(draw);
    };

    rafId = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(rafId);
  }, [size.w, size.h]);

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!onChangeDriveAndCrush) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      drive,
      crush: bitCrush,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!dragRef.current || !onChangeDriveAndCrush) return;
    const dx = (e.clientX - dragRef.current.startX) / 140;
    const dy = (dragRef.current.startY - e.clientY) / 110;
    const nextDrive = Math.max(0, Math.min(1, dragRef.current.drive + dx));
    const nextCrush = Math.max(0, Math.min(1, dragRef.current.crush + dy));
    onChangeDriveAndCrush(nextDrive, nextCrush);
  };

  const handlePointerUp = () => {
    dragRef.current = null;
  };

  return (
    <div
      ref={containerRef}
      className="w-full rounded overflow-hidden border select-none"
      style={{ height, backgroundColor: bgColor, borderColor }}
    >
      <canvas
        ref={canvasRef}
        className={`w-full h-full block touch-none ${onChangeDriveAndCrush ? 'cursor-crosshair' : ''}`}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        title="Drag horizontally for Drive · Drag vertically for Bit Crush"
      />
    </div>
  );
};
