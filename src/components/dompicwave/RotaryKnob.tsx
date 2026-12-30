import React, { useEffect, useRef, useState } from 'react';
import { dompicModRuntime } from '../../audio/dompicModRuntime';
import {
  DompicModRoute,
  DompicModSourceId,
  DompicModTargetId,
  MOD_SOURCE_META,
} from '../../types/dompicWave';
import { useDompicWaveUi } from './DompicWaveContext';
import { ModAmountPopover } from './ModAmountPopover';

interface RotaryKnobProps {
  label: string;
  value: number;
  min: number;
  max: number;
  defaultValue?: number;
  step?: number;
  bipolar?: boolean;
  logarithmic?: boolean;
  accentColor?: string;
  size?: number;
  disabled?: boolean;
  formatValue?: (val: number) => string;
  onChange: (next: number) => void;
  modTargetId?: DompicModTargetId;
  activeMods?: DompicModRoute[];
  draggingModSource?: DompicModSourceId | null;
  onDropModSource?: (source: DompicModSourceId, target: DompicModTargetId) => void;
  onUpdateModAmount?: (modId: string, amount: number) => void;
  onRemoveMod?: (modId: string) => void;
}

export const RotaryKnob: React.FC<RotaryKnobProps> = ({
  label,
  value,
  min,
  max,
  defaultValue,
  logarithmic = false,
  accentColor,
  size = 38,
  disabled = false,
  formatValue,
  onChange,
  modTargetId,
  activeMods = [],
  draggingModSource = null,
  onDropModSource,
  onUpdateModAmount,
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
  const effectiveUpdateMod = onUpdateModAmount ?? ctxUpdateModAmount;
  const effectiveRemoveMod = onRemoveMod ?? ctxRemoveMod;
  const effectiveAccent = accentColor ?? theme.buttonAccent;
  const modColor = theme.modColor;

  const [isDragging, setIsDragging] = useState(false);
  const [isModOver, setIsModOver] = useState(false);
  const [isHoverOpen, setIsHoverOpen] = useState(false);
  const [isPopoverDragging, setIsPopoverDragging] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const hideTimerRef = useRef<number | null>(null);
  const dragStartRef = useRef<{ y: number; norm: number } | null>(null);
  const liveModArcRef = useRef<SVGPathElement>(null);
  const liveModDotRef = useRef<SVGCircleElement>(null);

  const openPopover = () => {
    if (hideTimerRef.current !== null) {
      window.clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
    setIsHoverOpen(true);
  };

  const scheduleClosePopover = () => {
    if (hideTimerRef.current !== null) {
      window.clearTimeout(hideTimerRef.current);
    }
    hideTimerRef.current = window.setTimeout(() => {
      setIsHoverOpen(false);
      hideTimerRef.current = null;
    }, 150);
  };

  useEffect(() => {
    return () => {
      if (hideTimerRef.current !== null) window.clearTimeout(hideTimerRef.current);
    };
  }, []);

  const toNorm = (v: number): number => {
    const clamped = Math.max(min, Math.min(max, v));
    if (logarithmic && min > 0 && max > min) {
      return Math.log(clamped / min) / Math.log(max / min);
    }
    return max === min ? 0 : (clamped - min) / (max - min);
  };

  const fromNorm = (n: number): number => {
    const c = Math.max(0, Math.min(1, n));
    if (logarithmic && min > 0 && max > min) {
      return min * Math.pow(max / min, c);
    }
    return min + c * (max - min);
  };

  const norm = toNorm(value);
  const startAngle = -135;
  const endAngle = 135;
  const totalSweep = endAngle - startAngle;
  const currentAngle = startAngle + norm * totalSweep;

  const r = size / 2 - 4;
  const cx = size / 2;
  const cy = size / 2;

  const polarToCartesian = (angleDeg: number, radius: number) => {
    const rad = ((angleDeg - 90) * Math.PI) / 180;
    return {
      x: cx + radius * Math.cos(rad),
      y: cy + radius * Math.sin(rad),
    };
  };

  const describeArc = (a1: number, a2: number, radius: number) => {
    if (Math.abs(a2 - a1) < 0.5) return '';
    const start = polarToCartesian(a1, radius);
    const end = polarToCartesian(a2, radius);
    const largeArc = Math.abs(a2 - a1) > 180 ? 1 : 0;
    const sweepFlag = a2 >= a1 ? 1 : 0;
    return `M ${start.x.toFixed(2)} ${start.y.toFixed(2)} A ${radius} ${radius} 0 ${largeArc} ${sweepFlag} ${end.x.toFixed(2)} ${end.y.toFixed(2)}`;
  };

  const trackArc = describeArc(startAngle, endAngle, r);
  const valueArc =
    Math.abs(currentAngle - (min < 0 && max > 0 ? 0 : startAngle)) > 0.5
      ? describeArc(min < 0 && max > 0 ? 0 : startAngle, currentAngle, r)
      : '';

  const pointerOuter = polarToCartesian(currentAngle, r - 4);
  const pointerInner = polarToCartesian(currentAngle, Math.max(3, r * 0.28));

  const targetMods = modTargetId
    ? activeMods.filter((m) => m.target === modTargetId)
    : [];

  // Real-time 60fps animated modulation arc & moving indicator dot
  useEffect(() => {
    if (!modTargetId || targetMods.length === 0 || !trackId || !params) {
      if (liveModArcRef.current) liveModArcRef.current.setAttribute('d', '');
      if (liveModDotRef.current) liveModDotRef.current.setAttribute('opacity', '0');
      return;
    }

    let rafId = 0;
    const updateLiveMod = () => {
      if (document.hidden) {
        rafId = window.requestAnimationFrame(updateLiveMod);
        return;
      }
      const modDelta = dompicModRuntime.computeTargetModDelta(modTargetId, params, trackId, bpm);
      const liveAngle = Math.max(
        startAngle,
        Math.min(endAngle, currentAngle + modDelta * totalSweep * 0.75)
      );

      if (liveModArcRef.current) {
        const d = Math.abs(liveAngle - currentAngle) >= 0.8
          ? describeArc(currentAngle, liveAngle, r + 1.4)
          : '';
        liveModArcRef.current.setAttribute('d', d);
      }

      if (liveModDotRef.current) {
        const pos = polarToCartesian(liveAngle, r + 1.4);
        liveModDotRef.current.setAttribute('cx', pos.x.toFixed(2));
        liveModDotRef.current.setAttribute('cy', pos.y.toFixed(2));
        liveModDotRef.current.setAttribute('opacity', Math.abs(modDelta) > 0.004 ? '1' : '0');
      }

      rafId = window.requestAnimationFrame(updateLiveMod);
    };

    rafId = window.requestAnimationFrame(updateLiveMod);
    return () => window.cancelAnimationFrame(rafId);
  }, [modTargetId, targetMods.length, trackId, params, bpm, currentAngle, startAngle, endAngle, totalSweep, r]);

  const handlePointerDown = (e: React.PointerEvent) => {
    if (disabled) return;
    if (e.button === 2 && targetMods.length > 0 && effectiveRemoveMod) {
      e.preventDefault();
      effectiveRemoveMod(targetMods[targetMods.length - 1].id);
      return;
    }
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(true);
    dragStartRef.current = { y: e.clientY, norm };

    const onMove = (ev: PointerEvent) => {
      if (!dragStartRef.current) return;
      const sensitivity = ev.shiftKey ? 360 : 150;
      const deltaNorm = (dragStartRef.current.y - ev.clientY) / sensitivity;
      const nextNorm = Math.max(0, Math.min(1, dragStartRef.current.norm + deltaNorm));
      onChange(fromNorm(nextNorm));
    };

    const onUp = () => {
      dragStartRef.current = null;
      setIsDragging(false);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const handleDoubleClick = (e: React.MouseEvent) => {
    if (disabled) return;
    e.stopPropagation();
    if (defaultValue !== undefined) {
      onChange(defaultValue);
    } else if (min < 0 && max > 0) {
      onChange(0);
    } else {
      onChange(min);
    }
  };

  const displayText = formatValue
    ? formatValue(value)
    : value >= 1000
    ? `${(value / 1000).toFixed(1)}k`
    : Math.abs(value) >= 10
    ? `${Math.round(value)}`
    : value.toFixed(2);

  return (
    <div
      ref={rootRef}
      className={`flex flex-col items-center select-none relative group ${
        disabled ? 'opacity-45' : ''
      }`}
      data-mod-target={modTargetId}
      onDoubleClick={handleDoubleClick}
      onPointerEnter={() => {
        if (targetMods.length > 0) openPopover();
      }}
      onPointerLeave={() => {
        if (!isPopoverDragging) scheduleClosePopover();
      }}
      onDragOver={(e) => {
        if (!modTargetId) return;
        if (!draggingModSource && !e.dataTransfer.types.includes('text/dompic-mod')) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
        setIsModOver(true);
      }}
      onDragLeave={() => setIsModOver(false)}
      onDrop={(e) => {
        if (!modTargetId || !onDropModSource) return;
        e.preventDefault();
        setIsModOver(false);
        const src = (e.dataTransfer.getData('text/dompic-mod') || draggingModSource) as DompicModSourceId | '';
        if (src) {
          onDropModSource(src, modTargetId);
        }
      }}
      onContextMenu={(e) => {
        if (targetMods.length > 0 && effectiveRemoveMod) {
          e.preventDefault();
          effectiveRemoveMod(targetMods[targetMods.length - 1].id);
        }
      }}
      title={
        targetMods.length > 0
          ? `${label}: ${displayText} · Modulated by ${targetMods
              .map((m) => MOD_SOURCE_META[m.source].short)
              .join(', ')} (Hover to adjust amount · Right-click to clear)`
          : `${label}: ${displayText} (Drag up/down, Shift for fine, double-click reset)`
      }
    >
      <div
        onPointerDown={handlePointerDown}
        className="relative cursor-ns-resize rounded-full transition-shadow"
        style={{
          width: size,
          height: size,
          boxShadow: isModOver
            ? `0 0 0 2px ${modColor}, 0 0 12px ${modColor}`
            : draggingModSource && modTargetId
            ? `0 0 0 1px ${modColor}`
            : undefined,
        }}
      >
        <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
          {/* Knob well */}
          <circle
            cx={cx}
            cy={cy}
            r={r - 3.5}
            fill={theme.bgDeep}
            stroke={theme.borderColor}
            strokeWidth={1}
          />
          {/* Background arc */}
          {trackArc && (
            <path
              d={trackArc}
              fill="none"
              stroke={theme.borderColor}
              strokeWidth={2.4}
              strokeLinecap="round"
            />
          )}
          {/* Subtle Max Modulation Range Guide Arcs */}
          {targetMods.map((mod) => {
            const modTargetAngle = Math.max(
              startAngle,
              Math.min(endAngle, currentAngle + mod.amount * totalSweep * 0.75)
            );
            const modArc = describeArc(currentAngle, modTargetAngle, r + 1.4);
            if (!modArc) return null;
            return (
              <path
                key={mod.id}
                d={modArc}
                fill="none"
                stroke={modColor}
                strokeWidth={1.6}
                strokeLinecap="round"
                opacity={0.28}
              />
            );
          })}
          {/* Live Real-Time Animated Modulation Arc + Sweeping Indicator Dot */}
          {targetMods.length > 0 && (
            <>
              <path
                ref={liveModArcRef}
                d=""
                fill="none"
                stroke={modColor}
                strokeWidth={2.4}
                strokeLinecap="round"
                opacity={0.95}
              />
              <circle
                ref={liveModDotRef}
                cx={cx}
                cy={cy}
                r={2.4}
                fill="#FFFFFF"
                stroke={modColor}
                strokeWidth={1.3}
                opacity={0}
              />
            </>
          )}
          {/* Active value arc */}
          {valueArc && (
            <path
              d={valueArc}
              fill="none"
              stroke={effectiveAccent}
              strokeWidth={2.6}
              strokeLinecap="round"
            />
          )}
          {/* Pointer line */}
          <line
            x1={pointerInner.x}
            y1={pointerInner.y}
            x2={pointerOuter.x}
            y2={pointerOuter.y}
            stroke="#F1F5F9"
            strokeWidth={1.8}
            strokeLinecap="round"
          />
        </svg>

        {targetMods.length > 0 && (
          <span
            className="absolute -top-0.5 -right-0.5 w-3 h-3 rounded-full text-[8px] font-bold flex items-center justify-center text-[#090F1D] pointer-events-none"
            style={{ backgroundColor: modColor }}
          >
            {targetMods.length}
          </span>
        )}
      </div>

      <span className="mt-0.5 text-[9px] font-semibold tracking-wider text-[#94A3B8] uppercase leading-tight whitespace-nowrap tabular-nums">
        {isDragging ? <span className="text-[#F1F5F9]">{displayText}</span> : label}
      </span>

      {(isHoverOpen || isPopoverDragging) && targetMods.length > 0 && effectiveUpdateMod && (
        <ModAmountPopover
          anchorEl={rootRef.current}
          mods={targetMods}
          onUpdateModAmount={effectiveUpdateMod}
          onRemoveMod={effectiveRemoveMod}
          onPointerEnter={openPopover}
          onPointerLeave={() => {
            if (!isPopoverDragging) scheduleClosePopover();
          }}
          onDragActiveChange={setIsPopoverDragging}
        />
      )}
    </div>
  );
};
