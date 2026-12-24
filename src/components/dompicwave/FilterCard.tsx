import React, { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import {
  DompicFilterParams,
  DompicFilterType,
  DompicModRoute,
  DompicModSourceId,
  DompicModTargetId,
} from '../../types/dompicWave';
import { useDompicWaveUi } from './DompicWaveContext';
import { ModSlider } from './ModSlider';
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
  { id: 'formant', label: 'Vowel : Formant' },
  { id: 'combPlus', label: 'Metal : Comb+' },
  { id: 'combMinus', label: 'Metal : Comb-' },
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
  const { theme } = useDompicWaveUi();
  const [isGraphModOver, setIsGraphModOver] = useState(false);
  const num = index + 1;
  const prefix = index === 0 ? 'filter1' : 'filter2';
  const accent = theme.filterColor;

  const cutoffTargetId = `${prefix}.cutoff` as DompicModTargetId;
  const resTargetId = `${prefix}.resonance` as DompicModTargetId;
  const cutoffMods = mods.filter((m) => m.target === cutoffTargetId);
  const cutoffNorm = Math.log(Math.max(20, filter.cutoffHz) / 20) / Math.log(20000 / 20);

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
      } else if (filter.type === 'formant') {
        const p1 = Math.exp(-Math.pow((xNorm - (0.18 + cutX * 0.45)) / 0.045, 2)) * (10 + qGain * 0.55);
        const p2 = Math.exp(-Math.pow((xNorm - (0.42 + Math.sin(cutX * Math.PI) * 0.35)) / 0.045, 2)) * (8 + qGain * 0.48);
        const p3 = Math.exp(-Math.pow((xNorm - (0.76 + cutX * 0.1)) / 0.05, 2)) * 6;
        db = -18 + p1 + p2 + p3;
      } else if (filter.type === 'combPlus' || filter.type === 'combMinus') {
        const density = 6 + (1 - cutX) * 26;
        const phase = filter.type === 'combPlus' ? 0 : Math.PI;
        db = Math.cos(xNorm * Math.PI * density + phase) * (8 + filter.resonance * 14);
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
    if (e.button === 2 && cutoffMods.length > 0) {
      e.preventDefault();
      onRemoveMod(cutoffMods[cutoffMods.length - 1].id);
      return;
    }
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

      {/* Horizontal Cutoff Slider Bar (Accepts Macro/LFO/ENV/Rand/Vel drops) */}
      <ModSlider
        orientation="horizontal"
        label="CUTOFF"
        value={filter.cutoffHz}
        min={20}
        max={20000}
        defaultValue={index === 0 ? 12000 : 1800}
        logarithmic
        modScale={0.65}
        accentColor={filter.enabled ? accent : '#475569'}
        className="h-2.5 rounded-full"
        formatValue={() => freqLabel}
        onChange={(hz) => onChange({ cutoffHz: Math.round(hz) })}
        modTargetId={cutoffTargetId}
        activeMods={mods}
        draggingModSource={draggingModSource}
        onDropModSource={onDropModSource}
        onRemoveMod={onRemoveMod}
      />

      {/* Interactive Filter Graph + Right-Side Vertical Resonance Slider */}
      <div className="flex items-stretch gap-1.5">
        <div
          onPointerDown={handleGraphDrag}
          data-mod-target={cutoffTargetId}
          onDragOver={(e) => {
            if (!draggingModSource && !e.dataTransfer.types.includes('text/dompic-mod')) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = 'copy';
            setIsGraphModOver(true);
          }}
          onDragLeave={() => setIsGraphModOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setIsGraphModOver(false);
            const src = (e.dataTransfer.getData('text/dompic-mod') || draggingModSource) as
              | DompicModSourceId
              | '';
            if (src) onDropModSource(src, cutoffTargetId);
          }}
          onContextMenu={(e) => {
            if (cutoffMods.length > 0) {
              e.preventDefault();
              onRemoveMod(cutoffMods[cutoffMods.length - 1].id);
            }
          }}
          className="flex-1 h-[68px] border rounded relative cursor-crosshair overflow-hidden"
          style={{
            backgroundColor: theme.bgDeep,
            borderColor: isGraphModOver ? theme.modColor : theme.borderColor,
            boxShadow: isGraphModOver ? `0 0 0 1px ${theme.modColor}` : undefined,
          }}
          title="Drag horizontally for Cutoff, vertically for Resonance · Drop modulators here"
        >
          <svg
            viewBox="0 0 240 84"
            preserveAspectRatio="none"
            className="w-full h-full pointer-events-none"
          >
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
          <span className="pointer-events-none absolute top-1 right-1.5 text-[9px] font-mono tabular-nums text-[#94A3B8]">
            {freqLabel}
          </span>
        </div>

        {/* Vertical Resonance Slider (Vital-style right side of filter display) */}
        <ModSlider
          orientation="vertical"
          label="RESONANCE"
          value={filter.resonance}
          min={0}
          max={1}
          defaultValue={index === 0 ? 0.12 : 0.25}
          accentColor={filter.enabled ? accent : '#475569'}
          className="w-3.5 h-[68px] rounded shrink-0"
          formatValue={(v) => `${Math.round(v * 100)}%`}
          onChange={(res) => onChange({ resonance: res })}
          modTargetId={resTargetId}
          activeMods={mods}
          draggingModSource={draggingModSource}
          onDropModSource={onDropModSource}
          onRemoveMod={onRemoveMod}
        />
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
