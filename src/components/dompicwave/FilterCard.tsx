import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { dompicModRuntime } from '../../audio/dompicModRuntime';
import {
  DompicFilterParams,
  DompicFilterType,
  DompicModRoute,
  DompicModSourceId,
  DompicModTargetId,
  computeFilterBlendWeights,
  getDefaultFilterBlend,
  isBlendableFilterType,
} from '../../types/dompicWave';
import { useDompicWaveUi } from './DompicWaveContext';
import { ModAmountPopover } from './ModAmountPopover';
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

const formatFilterFreq = (hz: number): string =>
  hz >= 1000 ? `${(hz / 1000).toFixed(2)} kHz` : `${Math.round(hz)} Hz`;

const formatBlendLabel = (type: DompicFilterType, blend: number): string => {
  const b = Math.max(0, Math.min(1, blend));
  const midLabel = type === 'notchBlend' ? 'NT' : 'BP';
  if (b <= 0.06) return 'LP';
  if (b >= 0.94) return 'HP';
  if (Math.abs(b - 0.5) <= 0.08) return midLabel;
  return b < 0.5 ? `LP/${midLabel}` : `${midLabel}/HP`;
};

const evalStandardFilterDb = (
  kind: 'lp' | 'hp' | 'bp' | 'notch',
  dist: number,
  slope: number,
  qGain: number,
  resonance: number
): number => {
  if (kind === 'lp') {
    let db = dist > 0 ? -dist * slope : 0;
    db += Math.exp(-Math.pow(dist / 0.055, 2)) * qGain;
    return db;
  }
  if (kind === 'hp') {
    let db = dist < 0 ? dist * slope : 0;
    db += Math.exp(-Math.pow(dist / 0.055, 2)) * qGain;
    return db;
  }
  if (kind === 'bp') {
    return -Math.abs(dist) * 85 + Math.exp(-Math.pow(dist / 0.055, 2)) * qGain;
  }
  return -Math.exp(-Math.pow(dist / 0.045, 2)) * (26 - resonance * 8);
};

const buildFilterResponsePaths = (
  type: DompicFilterType,
  cutoffNorm: number,
  resonance: number,
  blend: number
): { linePath: string; fillPath: string } => {
  const w = 240;
  const h = 84;
  const midY = 38;
  const pts: string[] = [];
  const steps = 64;
  const cutX = Math.max(0.02, Math.min(0.98, cutoffNorm));
  const qGain = resonance * 24;
  const blendable = isBlendableFilterType(type);
  const weights = blendable ? computeFilterBlendWeights(blend) : null;
  const slope = type === 'analog24' ? 115 : 68;
  const midKind: 'bp' | 'notch' = type === 'notchBlend' ? 'notch' : 'bp';

  for (let i = 0; i <= steps; i++) {
    const xNorm = i / steps;
    const dist = xNorm - cutX;
    let db = 0;

    if (weights) {
      let amp = 0;
      if (weights.lp > 0.001) {
        amp += weights.lp * Math.pow(10, evalStandardFilterDb('lp', dist, slope, qGain, resonance) / 20);
      }
      if (weights.mid > 0.001) {
        amp += weights.mid * Math.pow(10, evalStandardFilterDb(midKind, dist, slope, qGain, resonance) / 20);
      }
      if (weights.hp > 0.001) {
        amp += weights.hp * Math.pow(10, evalStandardFilterDb('hp', dist, slope, qGain, resonance) / 20);
      }
      db = 20 * Math.log10(Math.max(0.015, amp));
    } else if (type === 'formant') {
      const p1 = Math.exp(-Math.pow((xNorm - (0.18 + cutX * 0.45)) / 0.045, 2)) * (10 + qGain * 0.55);
      const p2 = Math.exp(-Math.pow((xNorm - (0.42 + Math.sin(cutX * Math.PI) * 0.35)) / 0.045, 2)) * (8 + qGain * 0.48);
      const p3 = Math.exp(-Math.pow((xNorm - (0.76 + cutX * 0.1)) / 0.05, 2)) * 6;
      db = -18 + p1 + p2 + p3;
    } else {
      const density = 6 + (1 - cutX) * 26;
      const phase = type === 'combPlus' ? 0 : Math.PI;
      db = Math.cos(xNorm * Math.PI * density + phase) * (8 + resonance * 14);
    }

    const clampedDb = Math.max(-36, Math.min(18, db));
    const y = midY - clampedDb * 1.15;
    const x = xNorm * w;
    pts.push(`${i === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${Math.max(4, Math.min(h - 2, y)).toFixed(1)}`);
  }

  const linePath = pts.join(' ');
  const fillPath = `${linePath} L ${w} ${h} L 0 ${h} Z`;
  return { linePath, fillPath };
};

export const FilterCard: React.FC<FilterCardProps> = ({
  index,
  filter,
  mods,
  draggingModSource,
  onChange,
  onDropModSource,
  onRemoveMod,
}) => {
  const {
    trackId,
    params,
    bpm,
    theme,
    onUpdateModAmount: ctxUpdateModAmount,
    onRemoveMod: ctxRemoveMod,
  } = useDompicWaveUi();
  const effectiveUpdateMod = ctxUpdateModAmount;
  const effectiveRemoveMod = onRemoveMod ?? ctxRemoveMod;
  const [isGraphModOver, setIsGraphModOver] = useState(false);
  const [isGraphHoverOpen, setIsGraphHoverOpen] = useState(false);
  const [isGraphPopoverDragging, setIsGraphPopoverDragging] = useState(false);
  const graphRef = useRef<HTMLDivElement>(null);
  const graphHideTimerRef = useRef<number | null>(null);
  const liveFillRef = useRef<SVGPathElement>(null);
  const liveLineRef = useRef<SVGPathElement>(null);
  const freqLabelRef = useRef<HTMLSpanElement>(null);
  const num = index + 1;
  const prefix = index === 0 ? 'filter1' : 'filter2';
  const accent = theme.filterColor;

  const openGraphPopover = () => {
    if (graphHideTimerRef.current !== null) {
      window.clearTimeout(graphHideTimerRef.current);
      graphHideTimerRef.current = null;
    }
    setIsGraphHoverOpen(true);
  };

  const scheduleCloseGraphPopover = () => {
    if (graphHideTimerRef.current !== null) {
      window.clearTimeout(graphHideTimerRef.current);
    }
    graphHideTimerRef.current = window.setTimeout(() => {
      setIsGraphHoverOpen(false);
      graphHideTimerRef.current = null;
    }, 150);
  };

  useEffect(() => {
    return () => {
      if (graphHideTimerRef.current !== null) window.clearTimeout(graphHideTimerRef.current);
    };
  }, []);

  const blendable = isBlendableFilterType(filter.type);
  const blend =
    typeof filter.blend === 'number' && Number.isFinite(filter.blend)
      ? Math.max(0, Math.min(1, filter.blend))
      : getDefaultFilterBlend(filter.type);
  const defaultBlend = getDefaultFilterBlend(filter.type);

  const cutoffTargetId = `${prefix}.cutoff` as DompicModTargetId;
  const resTargetId = `${prefix}.resonance` as DompicModTargetId;
  const blendTargetId = `${prefix}.blend` as DompicModTargetId;
  const cutoffMods = useMemo(
    () => mods.filter((m) => m.target === cutoffTargetId),
    [mods, cutoffTargetId]
  );
  const resMods = useMemo(
    () => mods.filter((m) => m.target === resTargetId),
    [mods, resTargetId]
  );
  const blendMods = useMemo(
    () => mods.filter((m) => m.target === blendTargetId),
    [mods, blendTargetId]
  );
  const graphMods = useMemo(
    () => (blendable ? [...cutoffMods, ...resMods, ...blendMods] : [...cutoffMods, ...resMods]),
    [blendable, cutoffMods, resMods, blendMods]
  );
  const hasCutoffMod = cutoffMods.length > 0;
  const hasResMod = resMods.length > 0;
  const hasBlendMod = blendable && blendMods.length > 0;
  const isModulated = hasCutoffMod || hasResMod || hasBlendMod;
  const cutoffNorm = Math.log(Math.max(20, filter.cutoffHz) / 20) / Math.log(20000 / 20);

  const responseCurve = useMemo(
    () => buildFilterResponsePaths(filter.type, cutoffNorm, filter.resonance, blend),
    [cutoffNorm, filter.resonance, filter.type, blend]
  );

  // 60fps live filter frequency-response animation when cutoff, resonance, or blend is modulated
  useEffect(() => {
    const baseFreqText = formatFilterFreq(filter.cutoffHz);
    if (!isModulated || !trackId || !params) {
      if (liveFillRef.current) liveFillRef.current.setAttribute('d', responseCurve.fillPath);
      if (liveLineRef.current) liveLineRef.current.setAttribute('d', responseCurve.linePath);
      if (freqLabelRef.current) freqLabelRef.current.textContent = baseFreqText;
      return;
    }

    let rafId = 0;
    const logSpan = Math.log(20000 / 20);
    const tick = () => {
      if (!document.hidden) {
        const cutoffDelta = hasCutoffMod
          ? dompicModRuntime.computeTargetModDelta(cutoffTargetId, params, trackId, bpm)
          : 0;
        const resDelta = hasResMod
          ? dompicModRuntime.computeTargetModDelta(resTargetId, params, trackId, bpm)
          : 0;
        const blendDelta = hasBlendMod
          ? dompicModRuntime.computeTargetModDelta(blendTargetId, params, trackId, bpm)
          : 0;

        const effCutoffNorm = Math.max(0, Math.min(1, cutoffNorm + cutoffDelta * 0.65));
        const effRes = Math.max(0, Math.min(1, filter.resonance + resDelta));
        const effBlend = Math.max(0, Math.min(1, blend + blendDelta));
        const effPaths = buildFilterResponsePaths(filter.type, effCutoffNorm, effRes, effBlend);

        if (liveFillRef.current) liveFillRef.current.setAttribute('d', effPaths.fillPath);
        if (liveLineRef.current) liveLineRef.current.setAttribute('d', effPaths.linePath);
        if (freqLabelRef.current) {
          const effHz = 20 * Math.exp(effCutoffNorm * logSpan);
          freqLabelRef.current.textContent = formatFilterFreq(effHz);
        }
      }
      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      window.cancelAnimationFrame(rafId);
      if (liveFillRef.current) liveFillRef.current.setAttribute('d', responseCurve.fillPath);
      if (liveLineRef.current) liveLineRef.current.setAttribute('d', responseCurve.linePath);
      if (freqLabelRef.current) freqLabelRef.current.textContent = baseFreqText;
    };
  }, [
    isModulated,
    hasCutoffMod,
    hasResMod,
    hasBlendMod,
    cutoffTargetId,
    resTargetId,
    blendTargetId,
    trackId,
    params,
    bpm,
    cutoffNorm,
    filter.cutoffHz,
    filter.resonance,
    filter.type,
    blend,
    responseCurve.fillPath,
    responseCurve.linePath,
  ]);

  const cycleType = (dir: -1 | 1) => {
    const idx = FILTER_TYPES.findIndex((t) => t.id === filter.type);
    const next = FILTER_TYPES[(idx + dir + FILTER_TYPES.length) % FILTER_TYPES.length];
    onChange({ type: next.id, blend: getDefaultFilterBlend(next.id) });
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
  const freqLabel = formatFilterFreq(filter.cutoffHz);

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
          ref={graphRef}
          onPointerDown={handleGraphDrag}
          onPointerEnter={() => {
            if (graphMods.length > 0) openGraphPopover();
          }}
          onPointerLeave={() => {
            if (!isGraphPopoverDragging) scheduleCloseGraphPopover();
          }}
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
          title={
            graphMods.length > 0
              ? 'Drag horizontally for Cutoff, vertically for Resonance · Hover to adjust mod amounts · Drop modulators here'
              : 'Drag horizontally for Cutoff, vertically for Resonance · Drop modulators here'
          }
        >
          <svg
            viewBox="0 0 240 84"
            preserveAspectRatio="none"
            className="w-full h-full pointer-events-none"
          >
            <line x1={0} y1={38} x2={240} y2={38} stroke={theme.borderColor} strokeWidth={0.9} opacity={0.7} />
            {isModulated && (
              <path
                d={responseCurve.linePath}
                fill="none"
                stroke={filter.enabled ? accent : '#475569'}
                strokeWidth={1.25}
                strokeDasharray="3 3"
                opacity={0.32}
              />
            )}
            <path
              ref={liveFillRef}
              d={responseCurve.fillPath}
              fill={filter.enabled ? accent : '#475569'}
              fillOpacity={filter.enabled ? 0.25 : 0.08}
            />
            <path
              ref={liveLineRef}
              d={responseCurve.linePath}
              fill="none"
              stroke={filter.enabled ? accent : '#475569'}
              strokeWidth={2}
            />
          </svg>
          <span
            ref={freqLabelRef}
            className="pointer-events-none absolute top-1 right-1.5 text-[9px] font-mono tabular-nums text-[#94A3B8]"
          >
            {freqLabel}
          </span>

          {(isGraphHoverOpen || isGraphPopoverDragging) &&
            graphMods.length > 0 &&
            effectiveUpdateMod && (
              <ModAmountPopover
                anchorEl={graphRef.current}
                mods={graphMods}
                showTargetTag
                onUpdateModAmount={effectiveUpdateMod}
                onRemoveMod={effectiveRemoveMod}
                onPointerEnter={openGraphPopover}
                onPointerLeave={() => {
                  if (!isGraphPopoverDragging) scheduleCloseGraphPopover();
                }}
                onDragActiveChange={setIsGraphPopoverDragging}
              />
            )}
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

      {/* Horizontal Filter Blend / Morph Slider (LP <-> BP/Notch <-> HP, Vital-style) */}
      <div className="flex items-center gap-1.5">
        <span className="text-[8px] font-bold tracking-wider text-[#64748B] shrink-0 select-none">
          LP
        </span>
        <ModSlider
          orientation="horizontal"
          label={filter.type === 'notchBlend' ? 'BLEND (LP-NOTCH-HP)' : 'BLEND (LP-BP-HP)'}
          value={blend}
          min={0}
          max={1}
          defaultValue={defaultBlend}
          disabled={!blendable}
          accentColor={filter.enabled && blendable ? accent : '#475569'}
          className="flex-1 h-2.5 rounded-full"
          formatValue={(v) => (blendable ? formatBlendLabel(filter.type, v) : 'N/A')}
          onChange={(nextBlend) => onChange({ blend: nextBlend })}
          modTargetId={blendable ? blendTargetId : undefined}
          activeMods={mods}
          draggingModSource={draggingModSource}
          onDropModSource={onDropModSource}
          onRemoveMod={onRemoveMod}
        />
        <span className="text-[8px] font-bold tracking-wider text-[#64748B] shrink-0 select-none">
          HP
        </span>
        <span className="text-[8px] font-mono tabular-nums text-[#94A3B8] w-8 text-right shrink-0 select-none">
          {blendable ? formatBlendLabel(filter.type, blend) : '—'}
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
