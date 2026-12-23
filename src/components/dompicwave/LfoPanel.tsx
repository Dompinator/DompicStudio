import React, { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, GripVertical } from 'lucide-react';
import {
  DompicLfoMode,
  DompicLfoParams,
  DompicLfoPoint,
  DompicLfoShape,
  DompicLfoTempo,
  DompicModSourceId,
  getPresetLfoPoints,
} from '../../types/dompicWave';
import { RotaryKnob } from './RotaryKnob';

interface LfoPanelProps {
  lfos: [DompicLfoParams, DompicLfoParams, DompicLfoParams, DompicLfoParams];
  onChangeLfo: (index: 0 | 1 | 2 | 3, patch: Partial<DompicLfoParams>) => void;
  onStartModDrag: (source: DompicModSourceId) => void;
  onEndModDrag: () => void;
}

const SHAPE_PRESETS: Array<{ id: DompicLfoShape; label: string }> = [
  { id: 'triangle', label: 'Triangle' },
  { id: 'sine', label: 'Sine' },
  { id: 'sawDown', label: 'Saw Down' },
  { id: 'sawUp', label: 'Saw Up' },
  { id: 'square', label: 'Square' },
  { id: 'custom', label: 'Custom' },
];

const LFO_MODES: Array<{ id: DompicLfoMode; label: string }> = [
  { id: 'trigger', label: 'Trigger' },
  { id: 'sync', label: 'Sync' },
  { id: 'env', label: 'Envelope' },
];

const LFO_TEMPOS: DompicLfoTempo[] = ['1/1', '1/2', '1/4', '1/8', '1/16'];

export const LfoPanel: React.FC<LfoPanelProps> = ({
  lfos,
  onChangeLfo,
  onStartModDrag,
  onEndModDrag,
}) => {
  const [activeIdx, setActiveIdx] = useState<0 | 1 | 2 | 3>(0);
  const lfo = lfos[activeIdx];

  const sortedPoints = useMemo(
    () =>
      lfo.points
        .map((p, origIdx) => ({ ...p, origIdx }))
        .sort((a, b) => a.x - b.x),
    [lfo.points]
  );

  const svgGeom = useMemo(() => {
    const w = 320;
    const h = 128;
    const padX = 8;
    const padY = 8;
    const iw = w - padX * 2;
    const ih = h - padY * 2;

    const mapped = sortedPoints.map((pt) => ({
      ...pt,
      sx: padX + pt.x * iw,
      sy: padY + (1 - pt.y) * ih,
    }));

    const linePath = mapped
      .map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.sx.toFixed(1)} ${p.sy.toFixed(1)}`)
      .join(' ');
    const fillPath =
      mapped.length > 0
        ? `${linePath} L ${mapped[mapped.length - 1].sx.toFixed(1)} ${padY + ih} L ${mapped[0].sx.toFixed(1)} ${padY + ih} Z`
        : '';

    return { w, h, padX, padY, iw, ih, mapped, linePath, fillPath };
  }, [sortedPoints]);

  const selectShape = (shape: DompicLfoShape) => {
    if (shape === 'custom') {
      onChangeLfo(activeIdx, { shape });
      return;
    }
    onChangeLfo(activeIdx, { shape, points: getPresetLfoPoints(shape) });
  };

  const cycleShape = (dir: -1 | 1) => {
    const presets = SHAPE_PRESETS.filter((s) => s.id !== 'custom');
    const idx = Math.max(0, presets.findIndex((s) => s.id === lfo.shape));
    const next = presets[(idx + dir + presets.length) % presets.length];
    selectShape(next.id);
  };

  const cycleMode = () => {
    const idx = LFO_MODES.findIndex((m) => m.id === lfo.mode);
    const next = LFO_MODES[(idx + 1) % LFO_MODES.length];
    onChangeLfo(activeIdx, { mode: next.id });
  };

  const cycleTempo = () => {
    const idx = LFO_TEMPOS.indexOf(lfo.tempo);
    const next = LFO_TEMPOS[(idx + 1) % LFO_TEMPOS.length];
    onChangeLfo(activeIdx, { tempo: next });
  };

  const handleDragPoint = (e: React.PointerEvent, origIdx: number) => {
    if (e.button === 2) {
      e.preventDefault();
      if (lfo.points.length > 2 && origIdx > 0 && origIdx < lfo.points.length - 1) {
        const nextPts = lfo.points.filter((_, i) => i !== origIdx);
        onChangeLfo(activeIdx, { shape: 'custom', points: nextPts });
      }
      return;
    }
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();

    const svg = e.currentTarget.closest('svg');
    if (!svg) return;
    const rect = svg.getBoundingClientRect();
    const isFirst = lfo.points[origIdx].x <= 0.001;
    const isLast = lfo.points[origIdx].x >= 0.999;

    const onMove = (ev: PointerEvent) => {
      const nx = Math.max(0, Math.min(1, (ev.clientX - rect.left - 4) / (rect.width - 8)));
      const ny = Math.max(0, Math.min(1, 1 - (ev.clientY - rect.top - 4) / (rect.height - 8)));
      const nextPts: DompicLfoPoint[] = lfo.points.map((pt, i) => {
        if (i !== origIdx) return pt;
        return {
          x: isFirst ? 0 : isLast ? 1 : Math.max(0.01, Math.min(0.99, nx)),
          y: ny,
        };
      });
      onChangeLfo(activeIdx, { shape: 'custom', points: nextPts });
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const handleSvgDoubleClick = (e: React.MouseEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const nx = Math.max(0.02, Math.min(0.98, (e.clientX - rect.left - 4) / (rect.width - 8)));
    const ny = Math.max(0, Math.min(1, 1 - (e.clientY - rect.top - 4) / (rect.height - 8)));
    const nextPts = [...lfo.points, { x: nx, y: ny }].sort((a, b) => a.x - b.x);
    onChangeLfo(activeIdx, { shape: 'custom', points: nextPts });
  };

  const shapeLabel = SHAPE_PRESETS.find((s) => s.id === lfo.shape)?.label ?? 'Triangle';
  const modeLabel = LFO_MODES.find((m) => m.id === lfo.mode)?.label ?? 'Trigger';

  return (
    <div className="rounded-md border border-[#243552] bg-[#152036] flex overflow-hidden flex-1 min-h-0">
      {/* Left Vertical LFO 1..4 Switcher + Drag-to-Modulate Handles (RED) */}
      <div className="w-[62px] shrink-0 bg-[#10192B] border-r border-[#243552] flex flex-col p-1 gap-1">
        {([0, 1, 2, 3] as const).map((idx) => {
          const isActive = activeIdx === idx;
          const modId = `lfo${idx + 1}` as DompicModSourceId;
          return (
            <div
              key={modId}
              draggable
              onDragStart={(e) => {
                e.dataTransfer.setData('text/dompic-mod', modId);
                onStartModDrag(modId);
              }}
              onDragEnd={onEndModDrag}
              onClick={() => setActiveIdx(idx)}
              className={`flex-1 rounded px-1.5 flex items-center justify-between text-[10px] font-bold cursor-pointer select-none border transition-colors ${
                isActive
                  ? 'bg-[#231524] border-[#EF4444]/70 text-[#F87171]'
                  : 'bg-[#0C1424] border-[#1E2D45] text-[#94A3B8] hover:text-[#F1F5F9]'
              }`}
              title={`Click to edit LFO ${idx + 1} · Drag onto any knob to modulate`}
            >
              <span>LFO {idx + 1}</span>
              <GripVertical className="w-3 h-3 opacity-70 cursor-grab" />
            </div>
          );
        })}
      </div>

      {/* Right LFO Editor Body (RED) */}
      <div className="flex-1 min-w-0 p-2 flex flex-col justify-between gap-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[10px] font-mono text-[#64748B] tabular-nums">
            {lfo.points.length} pts · dbl-click add
          </span>
          <div className="h-5 flex-1 max-w-[175px] bg-[#0C1424] border border-[#1E2D45] rounded flex items-center justify-between px-1 text-[10px] text-[#F1F5F9]">
            <button
              type="button"
              onClick={() => cycleShape(-1)}
              className="text-[#64748B] hover:text-white"
              aria-label="Previous LFO shape"
            >
              <ChevronLeft className="w-3 h-3" />
            </button>
            <span className="truncate font-medium">{shapeLabel}</span>
            <button
              type="button"
              onClick={() => cycleShape(1)}
              className="text-[#64748B] hover:text-white"
              aria-label="Next LFO shape"
            >
              <ChevronRight className="w-3 h-3" />
            </button>
          </div>
        </div>

        {/* Interactive Draggable Breakpoint Curve */}
        <div className="flex-1 min-h-[110px] bg-[#0C1424] border border-[#1E2D45] rounded overflow-hidden relative">
          <svg
            viewBox={`0 0 ${svgGeom.w} ${svgGeom.h}`}
            className="w-full h-full cursor-crosshair"
            onDoubleClick={handleSvgDoubleClick}
            onContextMenu={(e) => e.preventDefault()}
          >
            {[0.25, 0.5, 0.75].map((f) => (
              <React.Fragment key={f}>
                <line
                  x1={f * svgGeom.w}
                  y1={0}
                  x2={f * svgGeom.w}
                  y2={svgGeom.h}
                  stroke="#1D2C46"
                  strokeWidth={1}
                />
                <line
                  x1={0}
                  y1={f * svgGeom.h}
                  x2={svgGeom.w}
                  y2={f * svgGeom.h}
                  stroke="#1D2C46"
                  strokeWidth={1}
                />
              </React.Fragment>
            ))}

            {svgGeom.fillPath && (
              <path d={svgGeom.fillPath} fill="rgba(239, 68, 68, 0.24)" />
            )}
            {svgGeom.linePath && (
              <path d={svgGeom.linePath} fill="none" stroke="#EF4444" strokeWidth={2} />
            )}

            {svgGeom.mapped.map((pt) => (
              <circle
                key={`${pt.origIdx}`}
                cx={pt.sx}
                cy={pt.sy}
                r={4.5}
                fill="#0C1424"
                stroke="#F87171"
                strokeWidth={2}
                className="cursor-move hover:fill-[#EF4444]"
                onPointerDown={(e) => handleDragPoint(e, pt.origIdx)}
              />
            ))}
          </svg>
        </div>

        {/* Bottom Controls */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={cycleMode}
              className="h-9 px-2.5 bg-[#0C1424] border border-[#1E2D45] rounded flex flex-col items-center justify-center hover:border-[#EF4444]/60 transition-colors"
              title="Click to cycle LFO Trigger / Sync / Envelope mode"
            >
              <span className="text-[11px] font-semibold text-[#F1F5F9]">{modeLabel}</span>
              <span className="text-[8px] font-bold text-[#64748B] tracking-wider">MODE</span>
            </button>
            <button
              type="button"
              onClick={cycleTempo}
              className="h-9 px-2.5 bg-[#0C1424] border border-[#1E2D45] rounded flex flex-col items-center justify-center hover:border-[#EF4444]/60 transition-colors min-w-[54px]"
              title="Click to cycle LFO synced tempo rate"
            >
              <span className="text-[11px] font-mono font-semibold text-[#F1F5F9]">{lfo.tempo}</span>
              <span className="text-[8px] font-bold text-[#64748B] tracking-wider">TEMPO</span>
            </button>
          </div>

          <div className="flex items-center gap-2">
            <RotaryKnob
              label="SMOOTH"
              value={lfo.smooth}
              min={0}
              max={1}
              defaultValue={0}
              size={30}
              accentColor="#EF4444"
              formatValue={(v) => `${Math.round(v * 100)}%`}
              onChange={(v) => onChangeLfo(activeIdx, { smooth: v })}
            />
            <RotaryKnob
              label="DELAY"
              value={lfo.delay}
              min={0}
              max={2}
              defaultValue={0}
              size={30}
              accentColor="#EF4444"
              formatValue={(v) => `${(v * 1000).toFixed(0)}ms`}
              onChange={(v) => onChangeLfo(activeIdx, { delay: v })}
            />
            <RotaryKnob
              label="STEREO"
              value={lfo.stereo}
              min={0}
              max={1}
              defaultValue={0}
              size={30}
              accentColor="#EF4444"
              formatValue={(v) => `${Math.round(v * 100)}%`}
              onChange={(v) => onChangeLfo(activeIdx, { stereo: v })}
            />
          </div>
        </div>
      </div>
    </div>
  );
};
