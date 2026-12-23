import React, { useMemo, useRef, useState } from 'react';
import { ChevronDown, Plus, RotateCcw, Sliders, Trash2 } from 'lucide-react';
import {
  AutomationPoint,
  AutomationTargetMeta,
  DEFAULT_AUTOMATION_TARGET_ID,
  getAvailableAutomationTargets,
} from '../types/automation';
import { AudioClip, MidiClip, Track, getTrackAutomationPoints } from '../types/daw';
import { createId, snapBeat } from '../utils/music';

interface AutomationLaneProps {
  track: Track;
  beatWidth: number;
  snapBeats: number;
  totalBeats: number;
  playheadBeat: number;
  renderGhostClips?: () => React.ReactNode;
  onUpdatePoints: (targetId: string, points: AutomationPoint[]) => void;
  onSelectTarget: (targetId: string) => void;
}

export const AutomationLane: React.FC<AutomationLaneProps> = ({
  track,
  beatWidth,
  snapBeats,
  totalBeats,
  playheadBeat,
  renderGhostClips,
  onUpdatePoints,
  onSelectTarget,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const targets = useMemo(() => getAvailableAutomationTargets(track), [track]);
  const activeTargetId = track.automation?.activeTargetId ?? DEFAULT_AUTOMATION_TARGET_ID;

  const currentMeta = useMemo(() => {
    return (
      targets.find((t) => t.id === activeTargetId) ??
      targets[0] ?? {
        id: 'volume',
        label: 'Volume',
        group: 'Mixer',
        min: 0,
        max: 100,
        unit: '%',
        accent: '#E88D3F',
        formatValue: (n: number) => `${Math.round(n * 100)}%`,
      }
    );
  }, [targets, activeTargetId]);

  const rawPoints = getTrackAutomationPoints(track, currentMeta.id);
  const points = useMemo(() => {
    return [...rawPoints].sort((a, b) => a.beat - b.beat);
  }, [rawPoints]);

  const [activePointId, setActivePointId] = useState<string | null>(null);
  const [hoverPos, setHoverPos] = useState<{ x: number; y: number; beat: number; val: number } | null>(null);
  const [targetMenuOpen, setTargetMenuOpen] = useState(false);

  const laneHeight = 76; // matches TRACK_HEIGHT
  const padTop = 22; // space for top mini-bar
  const padBottom = 8;
  const drawHeight = laneHeight - padTop - padBottom;

  const valToY = (normVal: number) => {
    const clamped = Math.max(0, Math.min(1, normVal));
    return padTop + (1 - clamped) * drawHeight;
  };

  const yToVal = (yPx: number) => {
    const raw = 1 - (yPx - padTop) / drawHeight;
    return Math.max(0, Math.min(1, raw));
  };

  const beatToX = (beat: number) => beat * beatWidth;
  const xToBeat = (xPx: number) => Math.max(0, xPx / beatWidth);

  // Build SVG path string with optional curved segments
  const svgPath = useMemo(() => {
    if (points.length === 0) return '';
    const d: string[] = [];
    const firstX = beatToX(points[0].beat);
    const firstY = valToY(points[0].value);

    // If first point is after 0, start flat from 0
    if (points[0].beat > 0) {
      d.push(`M 0 ${firstY.toFixed(1)}`);
      d.push(`L ${firstX.toFixed(1)} ${firstY.toFixed(1)}`);
    } else {
      d.push(`M ${firstX.toFixed(1)} ${firstY.toFixed(1)}`);
    }

    for (let i = 0; i < points.length - 1; i++) {
      const p0 = points[i];
      const p1 = points[i + 1];
      const x0 = beatToX(p0.beat);
      const y0 = valToY(p0.value);
      const x1 = beatToX(p1.beat);
      const y1 = valToY(p1.value);

      const curve = p0.curve ?? 0;
      if (Math.abs(curve) > 0.05) {
        const cx = x0 + (x1 - x0) * (curve > 0 ? 0.75 : 0.25);
        const cy = curve > 0 ? y0 : y1;
        d.push(`Q ${cx.toFixed(1)} ${cy.toFixed(1)} ${x1.toFixed(1)} ${y1.toFixed(1)}`);
      } else {
        d.push(`L ${x1.toFixed(1)} ${y1.toFixed(1)}`);
      }
    }

    // Extend flat to total timeline length
    const lastP = points[points.length - 1];
    const lastX = beatToX(lastP.beat);
    const lastY = valToY(lastP.value);
    const endX = totalBeats * beatWidth;
    if (lastX < endX) {
      d.push(`L ${endX.toFixed(1)} ${lastY.toFixed(1)}`);
    }

    return d.join(' ');
  }, [points, beatWidth, totalBeats, drawHeight]);

  const svgAreaPath = useMemo(() => {
    if (!svgPath) return '';
    const endX = Math.max(points[points.length - 1]?.beat ?? 0, totalBeats) * beatWidth;
    const bottomY = padTop + drawHeight;
    return `${svgPath} L ${endX.toFixed(1)} ${bottomY} L 0 ${bottomY} Z`;
  }, [svgPath, points, totalBeats, beatWidth, drawHeight]);

  // Current value at playhead
  const currentPlayheadVal = useMemo(() => {
    if (points.length === 0) return 0.5;
    if (playheadBeat <= points[0].beat) return points[0].value;
    if (playheadBeat >= points[points.length - 1].beat) return points[points.length - 1].value;

    for (let i = 0; i < points.length - 1; i++) {
      const p0 = points[i];
      const p1 = points[i + 1];
      if (playheadBeat >= p0.beat && playheadBeat <= p1.beat) {
        const span = p1.beat - p0.beat;
        const t = span <= 0 ? 0 : (playheadBeat - p0.beat) / span;
        const c = p0.curve ?? 0;
        const curvedT = Math.abs(c) > 0.01 ? (c > 0 ? Math.pow(t, 1 + c * 3) : 1 - Math.pow(1 - t, 1 - c * 3)) : t;
        return p0.value + curvedT * (p1.value - p0.value);
      }
    }
    return points[0].value;
  }, [points, playheadBeat]);

  const handlePointerDownCanvas = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.button !== 0) return;
    if ((e.target as HTMLElement).closest('[data-point="true"]')) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = Math.max(0, e.clientX - rect.left);
    const y = Math.max(0, Math.min(laneHeight, e.clientY - rect.top));

    const rawBeat = xToBeat(x);
    const snap = e.shiftKey ? rawBeat : snapBeat(rawBeat, Math.min(1, snapBeats));
    const val = yToVal(y);

    const newPt: AutomationPoint = {
      id: createId('pt'),
      beat: Math.max(0, snap),
      value: Math.max(0, Math.min(1, val)),
      curve: 0,
    };

    const nextPoints = [...points, newPt].sort((a, b) => a.beat - b.beat);
    onUpdatePoints(currentMeta.id, nextPoints);
    setActivePointId(newPt.id);
  };

  const handlePointDrag = (ptId: string, startEvent: React.PointerEvent) => {
    startEvent.preventDefault();
    startEvent.stopPropagation();
    setActivePointId(ptId);

    const container = containerRef.current;
    if (!container) return;

    const onPointerMove = (ev: PointerEvent) => {
      const rect = container.getBoundingClientRect();
      const x = Math.max(0, ev.clientX - rect.left);
      const y = Math.max(0, Math.min(laneHeight, ev.clientY - rect.top));

      const rawBeat = xToBeat(x);
      const snap = ev.shiftKey ? rawBeat : snapBeat(rawBeat, Math.min(1, snapBeats));
      const val = yToVal(y);

      setHoverPos({
        x,
        y,
        beat: snap,
        val,
      });

      const nextPoints = points.map((p) => {
        if (p.id !== ptId) return p;
        return {
          ...p,
          beat: Math.max(0, Math.round(snap * 100) / 100),
          value: Math.max(0, Math.min(1, Math.round(val * 1000) / 1000)),
        };
      });

      onUpdatePoints(currentMeta.id, nextPoints);
    };

    const onPointerUp = () => {
      setHoverPos(null);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
    };

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);
  };

  const handleDeletePoint = (ptId: string, e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (points.length <= 1) return;
    const nextPoints = points.filter((p) => p.id !== ptId);
    onUpdatePoints(currentMeta.id, nextPoints);
  };

  const handleResetPoints = () => {
    const baseVal = currentMeta.id === 'volume' ? track.volume : currentMeta.id === 'pan' ? 0.5 : 0.5;
    const defaultPts: AutomationPoint[] = [
      { id: createId('pt'), beat: 0, value: baseVal, curve: 0 },
      { id: createId('pt'), beat: Math.max(32, totalBeats), value: baseVal, curve: 0 },
    ];
    onUpdatePoints(currentMeta.id, defaultPts);
  };

  const formattedPlayhead = currentMeta.formatValue
    ? currentMeta.formatValue(currentPlayheadVal)
    : `${Math.round(currentPlayheadVal * 100)}%`;

  return (
    <div
      ref={containerRef}
      className="relative w-full h-full bg-[#12151B] overflow-hidden select-none"
      style={{ height: laneHeight }}
    >
      {/* Ghost clips in the background so user can see musical timing */}
      {renderGhostClips && (
        <div className="absolute inset-0 opacity-25 pointer-events-none">
          {renderGhostClips()}
        </div>
      )}

      {/* Subtle Horizontal Reference Guidelines */}
      <div className="absolute inset-x-0 top-[22px] bottom-[8px] pointer-events-none flex flex-col justify-between">
        <div className="w-full border-t border-[#232936]/60" />
        <div className="w-full border-t border-dashed border-[#232936]" />
        <div className="w-full border-t border-[#232936]/60" />
      </div>

      {/* Top Mini-Toolbar: Parameter Selector Dropdown + Value Readout */}
      <div className="absolute left-2 top-1 z-30 flex items-center gap-2">
        <div className="relative">
          <button
            type="button"
            onClick={() => setTargetMenuOpen((v) => !v)}
            className="h-5 px-2 rounded bg-[#1A1F29]/95 border border-[#343D4E] hover:border-[#E88D3F] text-[10px] font-semibold text-[#ECEEF2] flex items-center gap-1 shadow-md transition-colors backdrop-blur-sm"
          >
            <span
              className="w-1.5 h-1.5 rounded-full"
              style={{ backgroundColor: currentMeta.accent }}
            />
            <span>{currentMeta.label}</span>
            <ChevronDown className="w-2.5 h-2.5 text-[#8E96A4]" />
          </button>

          {targetMenuOpen && (
            <div className="absolute left-0 top-6 z-50 w-56 max-h-52 overflow-y-auto daw-scroll rounded-lg bg-[#181D26] border border-[#343D4E] shadow-2xl p-1 space-y-0.5">
              {targets.map((tgt) => (
                <button
                  key={tgt.id}
                  type="button"
                  onClick={() => {
                    onSelectTarget(tgt.id);
                    setTargetMenuOpen(false);
                  }}
                  className={`w-full text-left px-2 py-1 rounded text-[10px] flex items-center justify-between transition-colors ${
                    tgt.id === currentMeta.id
                      ? 'bg-[#E88D3F]/20 text-[#E88D3F] font-semibold'
                      : 'text-[#C5CBD6] hover:bg-[#222834]'
                  }`}
                >
                  <div className="flex items-center gap-1.5">
                    <span
                      className="w-1.5 h-1.5 rounded-full"
                      style={{ backgroundColor: tgt.accent }}
                    />
                    <span>{tgt.label}</span>
                  </div>
                  <span className="text-[9px] text-[#64748B] font-mono">{tgt.group}</span>
                </button>
              ))}
            </div>
          )}
        </div>

        <span className="text-[10px] font-mono font-medium text-[#ECEEF2] bg-[#11141A]/80 px-1.5 py-0.5 rounded border border-[#2B303A]">
          {formattedPlayhead}
        </span>

        <button
          type="button"
          onClick={handleResetPoints}
          className="h-5 px-1.5 rounded bg-[#1A1F29]/80 border border-[#2B303A] text-[9px] text-[#8E96A4] hover:text-[#ECEEF2] flex items-center gap-0.5"
          title="Reset to default straight line"
        >
          <RotateCcw className="w-2.5 h-2.5" />
          <span>Reset</span>
        </button>
      </div>

      {/* SVG Canvas with Automation Curve and Points */}
      <svg
        className="absolute inset-0 w-full h-full cursor-crosshair z-10"
        onPointerDown={handlePointerDownCanvas}
      >
        <defs>
          <linearGradient id={`grad_auto_${track.id}_${currentMeta.id}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={currentMeta.accent} stopOpacity={0.38} />
            <stop offset="100%" stopColor={currentMeta.accent} stopOpacity={0.03} />
          </linearGradient>
        </defs>

        {/* Gradient fill under curve */}
        {svgAreaPath && (
          <path
            d={svgAreaPath}
            fill={`url(#grad_auto_${track.id}_${currentMeta.id})`}
            className="pointer-events-none"
          />
        )}

        {/* The Automation Line */}
        {svgPath && (
          <path
            d={svgPath}
            fill="none"
            stroke={currentMeta.accent}
            strokeWidth={2.4}
            strokeLinecap="round"
            strokeLinejoin="round"
            className="pointer-events-none drop-shadow"
          />
        )}

        {/* Draggable Points */}
        {points.map((pt, idx) => {
          const cx = beatToX(pt.beat);
          const cy = valToY(pt.value);
          const isSelected = activePointId === pt.id;

          return (
            <g key={pt.id} data-point="true">
              {/* Invisible larger hit target for easy clicking */}
              <circle
                cx={cx}
                cy={cy}
                r={12}
                fill="transparent"
                className="cursor-grab active:cursor-grabbing"
                onPointerDown={(e) => handlePointDrag(pt.id, e)}
                onContextMenu={(e) => handleDeletePoint(pt.id, e)}
                onDoubleClick={(e) => handleDeletePoint(pt.id, e)}
              />
              <circle
                cx={cx}
                cy={cy}
                r={isSelected ? 5.5 : 4.5}
                fill="#FFFFFF"
                stroke={currentMeta.accent}
                strokeWidth={2}
                className="pointer-events-none transition-transform"
              />
            </g>
          );
        })}
      </svg>

      {/* Dragging Tooltip */}
      {hoverPos && (
        <div
          className="absolute z-40 px-2 py-0.5 rounded bg-[#111317] border border-[#E88D3F] text-[9px] font-mono text-white shadow-xl pointer-events-none -translate-x-1/2 -translate-y-7"
          style={{ left: hoverPos.x, top: hoverPos.y }}
        >
          {currentMeta.formatValue ? currentMeta.formatValue(hoverPos.val) : `${Math.round(hoverPos.val * 100)}%`} · Bar {(hoverPos.beat / 4 + 1).toFixed(1)}
        </div>
      )}
    </div>
  );
};
