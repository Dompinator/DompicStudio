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

interface ModSliderProps {
  orientation: 'horizontal' | 'vertical';
  label: string;
  value: number;
  min: number;
  max: number;
  defaultValue?: number;
  logarithmic?: boolean;
  accentColor?: string;
  modScale?: number;
  disabled?: boolean;
  className?: string;
  formatValue?: (val: number) => string;
  onChange: (next: number) => void;
  modTargetId?: DompicModTargetId;
  activeMods?: DompicModRoute[];
  draggingModSource?: DompicModSourceId | null;
  onDropModSource?: (source: DompicModSourceId, target: DompicModTargetId) => void;
  onUpdateModAmount?: (modId: string, amount: number) => void;
  onRemoveMod?: (modId: string) => void;
}

export const ModSlider: React.FC<ModSliderProps> = ({
  orientation,
  label,
  value,
  min,
  max,
  defaultValue,
  logarithmic = false,
  accentColor,
  modScale = 1,
  disabled = false,
  className = '',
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
  const [isModOver, setIsModOver] = useState(false);
  const [isHoverOpen, setIsHoverOpen] = useState(false);
  const [isPopoverDragging, setIsPopoverDragging] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const hideTimerRef = useRef<number | null>(null);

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

  const liveRangeRef = useRef<HTMLDivElement>(null);
  const liveMarkerRef = useRef<HTMLDivElement>(null);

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
  const targetMods = modTargetId
    ? activeMods.filter((m) => m.target === modTargetId)
    : [];

  // 60fps real-time modulation indicator along the slider track
  useEffect(() => {
    if (!modTargetId || targetMods.length === 0 || !trackId || !params) {
      if (liveRangeRef.current) liveRangeRef.current.style.opacity = '0';
      if (liveMarkerRef.current) liveMarkerRef.current.style.opacity = '0';
      return;
    }

    let rafId = 0;
    const tick = () => {
      if (document.hidden) {
        rafId = window.requestAnimationFrame(tick);
        return;
      }
      const modDelta = dompicModRuntime.computeTargetModDelta(modTargetId, params, trackId, bpm);
      const active = Math.abs(modDelta) > 0.004;
      const effNorm = Math.max(0, Math.min(1, norm + modDelta * modScale));

      if (liveRangeRef.current) {
        if (!active) {
          liveRangeRef.current.style.opacity = '0';
        } else {
          const lo = Math.min(norm, effNorm) * 100;
          const span = Math.abs(effNorm - norm) * 100;
          liveRangeRef.current.style.opacity = '0.85';
          if (orientation === 'horizontal') {
            liveRangeRef.current.style.left = `${lo.toFixed(1)}%`;
            liveRangeRef.current.style.width = `${Math.max(1.5, span).toFixed(1)}%`;
          } else {
            liveRangeRef.current.style.bottom = `${lo.toFixed(1)}%`;
            liveRangeRef.current.style.height = `${Math.max(1.5, span).toFixed(1)}%`;
          }
        }
      }

      if (liveMarkerRef.current) {
        if (!active) {
          liveMarkerRef.current.style.opacity = '0';
        } else {
          liveMarkerRef.current.style.opacity = '1';
          if (orientation === 'horizontal') {
            liveMarkerRef.current.style.left = `calc(${(effNorm * 100).toFixed(1)}% - 2px)`;
          } else {
            liveMarkerRef.current.style.bottom = `calc(${(effNorm * 100).toFixed(1)}% - 2px)`;
          }
        }
      }

      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [modTargetId, targetMods.length, trackId, params, bpm, norm, modScale, orientation]);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (disabled) return;
    if (e.button === 2 && targetMods.length > 0 && effectiveRemoveMod) {
      e.preventDefault();
      effectiveRemoveMod(targetMods[targetMods.length - 1].id);
      return;
    }
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();

    const rect = e.currentTarget.getBoundingClientRect();
    const calcNormFromEvent = (clientX: number, clientY: number) => {
      if (orientation === 'horizontal') {
        return Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
      }
      return Math.max(0, Math.min(1, 1 - (clientY - rect.top) / Math.max(1, rect.height)));
    };

    const initialNorm = calcNormFromEvent(e.clientX, e.clientY);
    onChange(fromNorm(initialNorm));

    let lastClientX = e.clientX;
    let lastClientY = e.clientY;
    let fineAnchorNorm = initialNorm;

    const onMove = (ev: PointerEvent) => {
      if (ev.shiftKey) {
        const deltaPx =
          orientation === 'horizontal'
            ? ev.clientX - lastClientX
            : lastClientY - ev.clientY;
        const sizePx = Math.max(60, orientation === 'horizontal' ? rect.width : rect.height);
        fineAnchorNorm = Math.max(0, Math.min(1, fineAnchorNorm + deltaPx / (sizePx * 3)));
        onChange(fromNorm(fineAnchorNorm));
      } else {
        const directNorm = calcNormFromEvent(ev.clientX, ev.clientY);
        fineAnchorNorm = directNorm;
        onChange(fromNorm(directNorm));
      }
      lastClientX = ev.clientX;
      lastClientY = ev.clientY;
    };

    const onUp = () => {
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
    : `${Math.round(norm * 100)}%`;

  const fillPct = Math.max(3, Math.min(100, norm * 100));

  return (
    <div
      ref={rootRef}
      data-mod-target={modTargetId}
      onPointerDown={handlePointerDown}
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
        const src = (e.dataTransfer.getData('text/dompic-mod') || draggingModSource) as
          | DompicModSourceId
          | '';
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
      className={`relative border overflow-hidden select-none transition-shadow ${
        orientation === 'horizontal' ? 'cursor-ew-resize' : 'cursor-ns-resize'
      } ${disabled ? 'opacity-45' : ''} ${className}`}
      style={{
        backgroundColor: theme.bgDeep,
        borderColor: isModOver
          ? modColor
          : targetMods.length > 0
          ? modColor
          : draggingModSource && modTargetId
          ? modColor
          : theme.borderColor,
        boxShadow: isModOver
          ? `0 0 0 2px ${modColor}, 0 0 10px ${modColor}`
          : draggingModSource && modTargetId
          ? `0 0 0 1px ${modColor}`
          : undefined,
      }}
      title={
        targetMods.length > 0
          ? `${label}: ${displayText} · Modulated by ${targetMods
              .map((m) => MOD_SOURCE_META[m.source].short)
              .join(', ')} (Hover to adjust amount · Right-click to clear)`
          : `${label}: ${displayText} · Double-click to reset · Drag any modulator here`
      }
    >
      {/* Static max mod range guides */}
      {targetMods.map((mod) => {
        const tgtNorm = Math.max(0, Math.min(1, norm + mod.amount * modScale));
        const lo = Math.min(norm, tgtNorm) * 100;
        const span = Math.abs(tgtNorm - norm) * 100;
        if (span < 0.8) return null;
        return (
          <div
            key={mod.id}
            className="absolute pointer-events-none"
            style={
              orientation === 'horizontal'
                ? {
                    top: 0,
                    bottom: 0,
                    left: `${lo.toFixed(1)}%`,
                    width: `${span.toFixed(1)}%`,
                    backgroundColor: modColor,
                    opacity: 0.24,
                  }
                : {
                    left: 0,
                    right: 0,
                    bottom: `${lo.toFixed(1)}%`,
                    height: `${span.toFixed(1)}%`,
                    backgroundColor: modColor,
                    opacity: 0.24,
                  }
            }
          />
        );
      })}

      {/* Base Fill Bar */}
      <div
        className="pointer-events-none absolute"
        style={
          orientation === 'horizontal'
            ? {
                left: 0,
                top: 0,
                bottom: 0,
                width: `${fillPct}%`,
                backgroundColor: effectiveAccent,
              }
            : {
                left: 0,
                right: 0,
                bottom: 0,
                height: `${fillPct}%`,
                backgroundColor: effectiveAccent,
              }
        }
      />

      {/* Live Animated Modulation Range Overlay */}
      <div
        ref={liveRangeRef}
        className="pointer-events-none absolute"
        style={
          orientation === 'horizontal'
            ? {
                top: 0,
                bottom: 0,
                backgroundColor: modColor,
                opacity: 0,
              }
            : {
                left: 0,
                right: 0,
                backgroundColor: modColor,
                opacity: 0,
              }
        }
      />

      {/* Live Animated Modulation Head Marker */}
      <div
        ref={liveMarkerRef}
        className="pointer-events-none absolute rounded-full"
        style={
          orientation === 'horizontal'
            ? {
                top: 0,
                bottom: 0,
                width: 4,
                backgroundColor: '#FFFFFF',
                border: `1px solid ${modColor}`,
                boxShadow: `0 0 6px ${modColor}`,
                opacity: 0,
              }
            : {
                left: 0,
                right: 0,
                height: 4,
                backgroundColor: '#FFFFFF',
                border: `1px solid ${modColor}`,
                boxShadow: `0 0 6px ${modColor}`,
                opacity: 0,
              }
        }
      />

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
