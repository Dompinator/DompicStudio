import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { DompicModRoute, getModSourceMeta } from '../../types/dompicWave';
import { useDompicWaveUi } from './DompicWaveContext';

interface ModAmountPopoverProps {
  anchorEl: HTMLElement | null;
  mods: DompicModRoute[];
  onUpdateModAmount: (modId: string, amount: number) => void;
  onRemoveMod?: (modId: string) => void;
  onPointerEnter: () => void;
  onPointerLeave: () => void;
  onDragActiveChange: (active: boolean) => void;
  showTargetTag?: boolean;
}

const getShortTargetTag = (target: string): string => {
  if (target.endsWith('.cutoff')) return 'CUT';
  if (target.endsWith('.resonance')) return 'RES';
  if (target.endsWith('.blend')) return 'BLD';
  if (target.endsWith('.drive')) return 'DRV';
  if (target.endsWith('.mix')) return 'MIX';
  const dot = target.lastIndexOf('.');
  return (dot >= 0 ? target.slice(dot + 1, dot + 4) : target.slice(0, 3)).toUpperCase();
};

const MiniModDial: React.FC<{
  mod: DompicModRoute;
  accent: string;
  bgDeep: string;
  borderColor: string;
  showTargetTag?: boolean;
  onUpdate: (next: number) => void;
  onRemove?: () => void;
  onDragActiveChange: (active: boolean) => void;
}> = ({ mod, accent, bgDeep, borderColor, showTargetTag, onUpdate, onRemove, onDragActiveChange }) => {
  const srcMeta = getModSourceMeta(mod.source);
  const targetTag = showTargetTag ? getShortTargetTag(mod.target) : null;
  const [dragging, setDragging] = useState(false);

  const size = 28;
  const cx = size / 2;
  const cy = size / 2;
  const r = size / 2 - 3.5;
  const startAngle = -135;
  const endAngle = 135;
  const sweep = endAngle - startAngle;
  const norm = Math.max(-1, Math.min(1, mod.amount));
  const currentAngle = norm * (sweep / 2);

  const polar = (deg: number) => {
    const rad = ((deg - 90) * Math.PI) / 180;
    return { x: cx + r * Math.cos(rad), y: cy + r * Math.sin(rad) };
  };

  const arc = (a1: number, a2: number) => {
    if (Math.abs(a2 - a1) < 1) return '';
    const lo = Math.min(a1, a2);
    const hi = Math.max(a1, a2);
    const s = polar(lo);
    const e = polar(hi);
    const large = hi - lo > 180 ? 1 : 0;
    return `M ${s.x.toFixed(2)} ${s.y.toFixed(2)} A ${r} ${r} 0 ${large} 1 ${e.x.toFixed(2)} ${e.y.toFixed(2)}`;
  };

  const trackArc = arc(startAngle, endAngle);
  const valArc = arc(0, currentAngle);
  const dot = polar(currentAngle);

  const handlePointerDown = (e: React.PointerEvent) => {
    if (e.button === 2 && onRemove) {
      e.preventDefault();
      e.stopPropagation();
      onRemove();
      return;
    }
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    setDragging(true);
    onDragActiveChange(true);
    const startY = e.clientY;
    const startAmt = mod.amount;

    const onMove = (ev: PointerEvent) => {
      const sens = ev.shiftKey ? 280 : 100;
      const next = Math.max(-1, Math.min(1, startAmt + (startY - ev.clientY) / sens));
      onUpdate(Math.round(next * 100) / 100);
    };

    const onUp = () => {
      setDragging(false);
      onDragActiveChange(false);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const pctText = `${norm >= 0 ? '+' : ''}${Math.round(norm * 100)}%`;

  return (
    <div
      className="flex flex-col items-center gap-0.5 px-1 py-0.5 rounded relative group/dial"
      title={`${srcMeta.label}${targetTag ? ` → ${targetTag}` : ''}: ${pctText} · Drag up/down (Shift for fine) · Double-click 0% · Right-click remove`}
    >
      <div className="flex items-center gap-1">
        <span
          className="text-[8.5px] font-bold tracking-wider uppercase leading-none"
          style={{ color: srcMeta.color }}
        >
          {srcMeta.short}
        </span>
        {onRemove && (
          <button
            type="button"
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onRemove();
            }}
            className="w-3 h-3 rounded-full flex items-center justify-center text-[#64748B] hover:text-[#FCA5A5] hover:bg-[#361C22] transition-colors"
            title={`Remove ${srcMeta.label} connection`}
            aria-label={`Remove ${srcMeta.label} modulation`}
          >
            <X className="w-2.5 h-2.5" />
          </button>
        )}
      </div>

      {targetTag && (
        <span className="text-[7px] font-mono tracking-wider text-[#94A3B8] leading-none -mt-0.5">
          {targetTag}
        </span>
      )}

      <div
        onPointerDown={handlePointerDown}
        onDoubleClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          onUpdate(0);
        }}
        onContextMenu={(e) => {
          if (!onRemove) return;
          e.preventDefault();
          e.stopPropagation();
          onRemove();
        }}
        className="cursor-ns-resize rounded-full relative"
        style={{
          width: size,
          height: size,
          boxShadow: dragging ? `0 0 8px ${accent}` : undefined,
        }}
      >
        <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
          <circle cx={cx} cy={cy} r={r - 2.5} fill={bgDeep} stroke={borderColor} strokeWidth={1} />
          <path d={trackArc} fill="none" stroke={borderColor} strokeWidth={2.2} strokeLinecap="round" />
          {valArc && (
            <path d={valArc} fill="none" stroke={norm >= 0 ? accent : '#FB7185'} strokeWidth={2.4} strokeLinecap="round" />
          )}
          <circle cx={dot.x} cy={dot.y} r={2} fill="#FFFFFF" stroke={norm >= 0 ? accent : '#FB7185'} strokeWidth={1} />
        </svg>
      </div>

      <div className="flex items-center gap-0.5">
        <span className="text-[8.5px] font-mono tabular-nums text-[#E2E8F0] leading-none">
          {pctText}
        </span>
        <button
          type="button"
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            onUpdate(Math.round(-mod.amount * 100) / 100);
          }}
          className="text-[8px] px-0.5 rounded text-[#94A3B8] hover:text-white hover:bg-white/10 leading-none"
          title="Flip polarity (±)"
        >
          ±
        </button>
      </div>
    </div>
  );
};

export const ModAmountPopover: React.FC<ModAmountPopoverProps> = ({
  anchorEl,
  mods,
  onUpdateModAmount,
  onRemoveMod,
  onPointerEnter,
  onPointerLeave,
  onDragActiveChange,
  showTargetTag = false,
}) => {
  const { theme } = useDompicWaveUi();
  const [coords, setCoords] = useState<{ left: number; top: number; below: boolean } | null>(null);

  useEffect(() => {
    if (!anchorEl) return;
    const updatePos = () => {
      const rect = anchorEl.getBoundingClientRect();
      const approxWidth = Math.max(56, mods.length * 52 + 12);
      const centerX = rect.left + rect.width / 2;
      const left = Math.max(8, Math.min(window.innerWidth - approxWidth - 8, centerX - approxWidth / 2));
      const below = rect.top < 78;
      const top = below ? rect.bottom + 6 : rect.top - 6;
      setCoords({ left, top, below });
    };
    updatePos();
    window.addEventListener('scroll', updatePos, true);
    window.addEventListener('resize', updatePos);
    return () => {
      window.removeEventListener('scroll', updatePos, true);
      window.removeEventListener('resize', updatePos);
    };
  }, [anchorEl, mods.length]);

  if (!anchorEl || !coords || mods.length === 0) return null;

  return createPortal(
    <div
      onPointerEnter={onPointerEnter}
      onPointerLeave={onPointerLeave}
      onMouseDown={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
      className="fixed z-[120] flex items-center gap-1 px-1.5 py-1 rounded-md border shadow-2xl select-none"
      style={{
        left: coords.left,
        top: coords.top,
        transform: coords.below ? 'translateY(0)' : 'translateY(-100%)',
        backgroundColor: '#0E131D',
        borderColor: theme.modColor,
        boxShadow: `0 8px 24px rgba(0,0,0,0.65), 0 0 0 1px ${theme.modColor}33`,
      }}
    >
      {mods.map((mod) => (
        <MiniModDial
          key={mod.id}
          mod={mod}
          accent={theme.modColor}
          bgDeep={theme.bgDeep}
          borderColor={theme.borderColor}
          showTargetTag={showTargetTag}
          onUpdate={(amt) => onUpdateModAmount(mod.id, amt)}
          onRemove={onRemoveMod ? () => onRemoveMod(mod.id) : undefined}
          onDragActiveChange={onDragActiveChange}
        />
      ))}
    </div>,
    document.body
  );
};
