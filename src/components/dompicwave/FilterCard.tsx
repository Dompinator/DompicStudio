import React, { useEffect, useMemo, useRef } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { dompicModRuntime } from '../../audio/dompicModRuntime';
import {
  DompicFilterParams,
  DompicFilterType,
  DompicModRoute,
  DompicModSourceId,
  DompicModTargetId,
} from '../../types/dompicWave';
import { useDompicWaveUi } from './DompicWaveContext';
import { RotaryKnob } from './RotaryKnob';

interface FilterCardProps {
  index: 0 | 1;
  filter: DompicFilterParams;
  mods: DompicModRoute[];
  draggingModSource: DompicModSourceId | null;
  onChange: (patch: Partial<DompicFilterParams>) => void;
  onDropModSource: (source: DompicModSourceId, target: DompicModTargetId) => void;
  onRemoveMod: (modId: string) => void;
}

const FILTER_TYPES: Array<{ id: DompicFilterType; label: string }> = [
  { id: 'analog12', label: 'Analog : 12dB' },
  { id: 'analog24', label: 'Analog : 24dB' },
  { id: 'notchBlend', label: 'Analog : Notch' },
  { id: 'bandpass', label: 'Dirty : Bandpass' },
  { id: 'highpass', label: 'Analog : Highpass' },
];

export const FilterCard: React.FC<FilterCardProps> = ({
  index,
  filter,
  mods,
  draggingModSource,
  onChange,
  onDropModSource,
  onRemoveMod,
}) => {
  const { trackId, params, bpm, theme } = useDompicWaveUi();
  const num = index + 1;
  const prefix = index === 0 ? 'filter1' : 'filter2';
  const accent = theme.filterColor;
  const modCutoffMarkerRef = useRef<HTMLDivElement>(null);

  const cutoffTargetId = `${prefix}.cutoff` as DompicModTargetId;
  const hasCutoffMod = mods.some((m) => m.target === cutoffTargetId);
  const cutoffNorm = Math.log(Math.max(20, filter.cutoffHz) / 20) / Math.log(20000 / 20);

  // Live animated cutoff marker on Filter horizontal slider when modulated
  useEffect(() => {
    if (!hasCutoffMod || !trackId || !params) {
      if (modCutoffMarkerRef.current) modCutoffMarkerRef.current.style.opacity = '0';
      return;
    }
    let rafId = 0;
    const tick = () => {
      const el = modCutoffMarkerRef.current;
      if (el) {
        const delta = dompicModRuntime.computeTargetModDelta(cutoffTargetId, params, trackId, bpm);
        const effNorm = Math.max(0, Math.min(1, cutoffNorm + delta * 0.65));
        el.style.opacity = '1';
        el.style.left = `calc(${(effNorm * 100).toFixed(1)}% - 2px)`;
      }
      rafId = window.requestAnimationFrame(tick);
    };
    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [hasCutoffMod, trackId, params, bpm, cutoffNorm, cutoffTargetId]);

  const responseCurve = useMemo(() => {
    const w = 240;
    const h = 84;
    const midY = 38;
    const pts: string[] = [];
    const steps = 64;
    const cutX = Math.max(0.02, Math.min(0.98, cutoffNorm));
    const qGain = filter.resonance * 24;

    for (let i = 0; i <= steps; i++) {
      const xNorm = i / steps;
      const dist = xNorm - cutX;
      let db = 0;

      if (filter.type === 'analog12' || filter.type === 'analog24') {
        const slope = filter.type === 'analog24' ? 115 : 68;
        if (dist > 0) db = -dist * slope;
        const peak = Math.exp(-Math.pow(dist / 0.055, 2)) * qGain;
        db += peak;
      } else if (filter.type === 'highpass') {
        if (dist < 0) db = dist * 78;
        const peak = Math.exp(-Math.pow(dist / 0.055, 2)) * qGain;
        db += peak;
      } else if (filter.type === 'bandpass') {
        db = -Math.abs(dist) * 85 + Math.exp(-Math.pow(dist / 0.055, 2)) * qGain;
      } else {
        const notch = -Math.exp(-Math.pow(dist / 0.045, 2)) * (26 - filter.resonance * 8);
        db = notch;
      }

      const clampedDb = Math.max(-36, Math.min(18, db));
      const y = midY - clampedDb * 1.15;
      const x = xNorm * w;
      pts.push(`${i === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${Math.max(4, Math.min(h - 2, y)).toFixed(1)}`);
    }

    const linePath = pts.join(' ');
    const fillPath = `${linePath} L ${w} ${h} L 0 ${h} Z`;
    return { linePath, fillPath };
  }, [cutoffNorm, filter.resonance, filter.type]);

  const cycleType = (dir: -1 | 1) => {
    const idx = FILTER_TYPES.findIndex((t) => t.id === filter.type);
    const next = FILTER_TYPES[(idx + dir + FILTER_TYPES.length) % FILTER_TYPES.length];
    onChange({ type: next.id });
  };

  const handleGraphDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const apply = (clientX: number, clientY: number) => {
      const nx = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
      const ny = Math.max(0, Math.min(1, 1 - (clientY - rect.top) / rect.height));
      const hz = Math.round(20 * Math.pow(20000 / 20, nx));
      onChange({ cutoffHz: hz, resonance: ny });
    };
    apply(e.clientX, e.clientY);
    const onMove = (ev: PointerEvent) => apply(ev.clientX, ev.clientY);
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const typeLabel = FILTER_TYPES.find((t) => t.id === filter.type)?.label ?? 'Analog : 12dB';
  const freqLabel =
    filter.cutoffHz >= 1000
      ? `${(filter.cutoffHz / 1000).toFixed(2)} kHz`
      : `${Math.round(filter.cutoffHz)} Hz`;

  return (
    <div
      className={`rounded-md border p-2 flex flex-col justify-between gap-1.5 transition-opacity ${
        filter.enabled ? 'opacity-100' : 'opacity-60'
      }`}
      style={{ backgroundColor: theme.bgSurface, borderColor: theme.borderColor }}
    >
      {/* Header Row */}
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => onChange({ enabled: !filter.enabled })}
          className="flex items-center gap-1.5 text-[11px] font-bold tracking-wider text-[#F1F5F9] hover:opacity-85"
          title={`Toggle Filter ${num}`}
        >
          <span
            className="w-3 h-3 rounded-full border transition-colors"
            style={{
              backgroundColor: filter.enabled ? accent : theme.bgDeep,
              borderColor: filter.enabled ? '#FFFFFF' : theme.borderColor,
              boxShadow: filter.enabled ? `0 0 8px ${accent}` : 'none',
            }}
          />
          <span>FILTER {num}</span>
        </button>

        <div
          className="h-5 flex-1 max-w-[160px] border rounded flex items-center justify-between px-1 text-[10px] text-[#CBD5E1]"
          style={{ backgroundColor: theme.bgDeep, borderColor: theme.borderColor }}
        >
          <button
            type="button"
            onClick={() => cycleType(-1)}
            className="text-[#64748B] hover:text-white"
            aria-label="Previous filter type"
          >
            <ChevronLeft className="w-3 h-3" />
          </button>
          <span className="truncate font-medium">{typeLabel}</span>
          <button
            type="button"
            onClick={() => cycleType(1)}
            className="text-[#64748B] hover:text-white"
            aria-label="Next filter type"
          >
            <ChevronRight className="w-3 h-3" />
          </button>
        </div>
      </div>

      {/* Horizontal Cutoff Slider Bar + Live Animated Mod Marker */}
      <div
        className="h-2.5 border rounded-full relative cursor-ew-resize overflow-hidden"
        style={{
          backgroundColor: theme.bgDeep,
          borderColor: hasCutoffMod ? theme.modColor : theme.borderColor,
        }}
        data-mod-target={cutoffTargetId}
        onDragOver={(e) => {
          if (!draggingModSource) return;
          e.preventDefault();
        }}
        onDrop={(e) => {
          if (!draggingModSource) return;
          e.preventDefault();
          onDropModSource(draggingModSource, cutoffTargetId);
        }}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          const rect = e.currentTarget.getBoundingClientRect();
          const update = (clientX: number) => {
            const nx = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
            onChange({ cutoffHz: Math.round(20 * Math.pow(20000 / 20, nx)) });
          };
          update(e.clientX);
          const onMove = (ev: PointerEvent) => update(ev.clientX);
          const onUp = () => {
            window.removeEventListener('pointermove', onMove);
            window.removeEventListener('pointerup', onUp);
          };
          window.addEventListener('pointermove', onMove);
          window.addEventListener('pointerup', onUp);
        }}
        title={`Cutoff: ${freqLabel} · Drag any modulator here`}
      >
        <div
          className="h-full rounded-full"
          style={{
            width: `${Math.max(4, cutoffNorm * 100)}%`,
            backgroundColor: filter.enabled ? accent : '#475569',
          }}
        />
        <div
          ref={modCutoffMarkerRef}
          className="absolute top-0 bottom-0 w-1 rounded-full pointer-events-none"
          style={{
            backgroundColor: theme.modColor,
            opacity: 0,
            boxShadow: `0 0 6px ${theme.modColor}`,
          }}
        />
      </div>

      {/* Interactive Filter Graph */}
      <div
        onPointerDown={handleGraphDrag}
        data-mod-target={cutoffTargetId}
        onDragOver={(e) => {
          if (!draggingModSource) return;
          e.preventDefault();
        }}
        onDrop={(e) => {
          if (!draggingModSource) return;
          e.preventDefault();
          onDropModSource(draggingModSource, cutoffTargetId);
        }}
        className="h-[68px] border rounded relative cursor-crosshair overflow-hidden"
        style={{ backgroundColor: theme.bgDeep, borderColor: theme.borderColor }}
        title="Drag horizontally for Cutoff, vertically for Resonance"
      >
        <svg viewBox="0 0 240 84" preserveAspectRatio="none" className="w-full h-full">
          <line x1={0} y1={38} x2={240} y2={38} stroke={theme.borderColor} strokeWidth={0.9} opacity={0.7} />
          <path
            d={responseCurve.fillPath}
            fill={filter.enabled ? accent : '#475569'}
            fillOpacity={filter.enabled ? 0.25 : 0.08}
          />
          <path
            d={responseCurve.linePath}
            fill="none"
            stroke={filter.enabled ? accent : '#475569'}
            strokeWidth={2}
          />
        </svg>
        <span className="absolute top-1 right-1.5 text-[9px] font-mono tabular-nums text-[#94A3B8]">
          {freqLabel}
        </span>
      </div>

      {/* Bottom Source Toggles + Drive / Mix / KeyTrk Knobs */}
      <div className="flex items-center justify-between gap-2 pt-0.5">
        <div className="grid grid-cols-2 gap-1 shrink-0">
          {[
            { key: 'routeOsc1', label: 'OSC1', active: filter.routeOsc1 },
            { key: 'routeOsc2', label: 'OSC2', active: filter.routeOsc2 },
            { key: 'routeOsc3', label: 'OSC3', active: filter.routeOsc3 },
            { key: 'routeOtherFilter', label: index === 0 ? 'FIL2' : 'FIL1', active: filter.routeOtherFilter },
          ].map((btn) => (
            <button
              key={btn.key}
              type="button"
              onClick={() => onChange({ [btn.key]: !btn.active } as Partial<DompicFilterParams>)}
              className="h-[18px] px-1.5 rounded text-[9px] font-bold tracking-wider border transition-colors"
              style={
                btn.active
                  ? {
                      backgroundColor: `${accent}22`,
                      borderColor: accent,
                      color: accent,
                    }
                  : {
                      backgroundColor: theme.bgDeep,
                      borderColor: theme.borderColor,
                      color: '#64748B',
                    }
              }
            >
              {btn.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <RotaryKnob
            label="DRIVE"
            value={filter.drive}
            min={0}
            max={1}
            defaultValue={0}
            size={30}
            accentColor={accent}
            formatValue={(v) => `${Math.round(v * 100)}%`}
            onChange={(v) => onChange({ drive: v })}
            modTargetId={`${prefix}.drive` as DompicModTargetId}
            activeMods={mods}
            draggingModSource={draggingModSource}
            onDropModSource={onDropModSource}
            onRemoveMod={onRemoveMod}
          />
          <RotaryKnob
            label="MIX"
            value={filter.mix}
            min={0}
            max={1}
            defaultValue={1}
            size={30}
            accentColor={accent}
            formatValue={(v) => `${Math.round(v * 100)}%`}
            onChange={(v) => onChange({ mix: v })}
            modTargetId={`${prefix}.mix` as DompicModTargetId}
            activeMods={mods}
            draggingModSource={draggingModSource}
            onDropModSource={onDropModSource}
            onRemoveMod={onRemoveMod}
          />
          <RotaryKnob
            label="KEY TRK"
            value={filter.keyTrack}
            min={0}
            max={1}
            defaultValue={0}
            size={30}
            accentColor={accent}
            formatValue={(v) => `${Math.round(v * 100)}%`}
            onChange={(v) => onChange({ keyTrack: v })}
          />
        </div>
      </div>
    </div>
  );
};
