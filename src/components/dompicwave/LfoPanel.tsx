import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, GripVertical, Plus, X } from 'lucide-react';
import { dompicModRuntime } from '../../audio/dompicModRuntime';
import {
  DompicLfoMode,
  DompicLfoParams,
  DompicLfoPoint,
  DompicLfoShape,
  DompicLfoTempo,
  DompicModSourceId,
  DompicRandParams,
  evaluateLfoCurve,
  getPresetLfoPoints,
  tempoToSeconds,
} from '../../types/dompicWave';
import { useDompicWaveUi } from './DompicWaveContext';
import { RotaryKnob } from './RotaryKnob';

interface LfoPanelProps {
  lfos: DompicLfoParams[];
  rands: [DompicRandParams, DompicRandParams];
  onChangeLfo: (index: number, patch: Partial<DompicLfoParams>) => void;
  onAddLfo: () => void;
  onRemoveLfo: (index: number) => void;
  onChangeRand: (index: 0 | 1, patch: Partial<DompicRandParams>) => void;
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

const LFO_TEMPOS: DompicLfoTempo[] = [
  '1/1',
  '1/2',
  '1/4',
  '1/4T',
  '1/8',
  '1/8D',
  '1/8T',
  '1/16',
  '1/16T',
  '1/32',
];

export const LfoPanel: React.FC<LfoPanelProps> = ({
  lfos,
  rands,
  onChangeLfo,
  onAddLfo,
  onRemoveLfo,
  onChangeRand,
  onStartModDrag,
  onEndModDrag,
}) => {
  const { trackId, params, bpm, theme } = useDompicWaveUi();
  const [activeIdx, setActiveIdx] = useState<number>(0);
  const [activeRandIdx, setActiveRandIdx] = useState<0 | 1>(0);
  const safeIdx = activeIdx < lfos.length ? activeIdx : 0;
  const lfo = lfos[safeIdx] ?? lfos[0];
  const rand = rands[activeRandIdx] ?? rands[0];
  const lfoDotRef = useRef<SVGCircleElement>(null);
  const lfoCol = theme.envLfoColor;

  const sortedPoints = useMemo(
    () =>
      lfo.points
        .map((p, origIdx) => ({ ...p, origIdx }))
        .sort((a, b) => a.x - b.x),
    [lfo.points]
  );

  const svgGeom = useMemo(() => {
    const w = 320;
    const h = 110;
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

  // Animate moving LFO phase dot at 60fps ONLY while notes are actively playing/releasing
  useEffect(() => {
    let rafId = 0;
    const animate = () => {
      if (document.hidden) {
        rafId = window.requestAnimationFrame(animate);
        return;
      }
      const dot = lfoDotRef.current;
      if (dot) {
        const now = performance.now();
        const voice = trackId ? dompicModRuntime.getActiveVoice(trackId, params, now) : null;
        if (!voice) {
          dot.setAttribute('opacity', '0');
        } else {
          const periodSec = Math.max(0.04, tempoToSeconds(lfo.tempo, bpm));
          let timeSec = Math.max(0, (now - voice.startPerfMs) / 1000 - lfo.delay);
          if (lfo.mode === 'sync') {
            timeSec = Math.max(0, now / 1000 - lfo.delay);
          }
          let phase = (timeSec / periodSec) % 1;
          if (lfo.mode === 'env' && timeSec >= periodSec) phase = 1;
          const amp = evaluateLfoCurve(lfo.points, phase);
          const cx = svgGeom.padX + phase * svgGeom.iw;
          const cy = svgGeom.padY + (1 - amp) * svgGeom.ih;
          dot.setAttribute('cx', cx.toFixed(1));
          dot.setAttribute('cy', cy.toFixed(1));
          dot.setAttribute('opacity', '1');
        }
      }
      rafId = window.requestAnimationFrame(animate);
    };
    rafId = window.requestAnimationFrame(animate);
    return () => window.cancelAnimationFrame(rafId);
  }, [lfo, params, bpm, trackId, svgGeom]);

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

  const cycleRandTempo = () => {
    const idx = LFO_TEMPOS.indexOf(rand.tempo);
    const next = LFO_TEMPOS[(idx + 1) % LFO_TEMPOS.length];
    onChangeRand(activeRandIdx, { tempo: next });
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
    <div className="flex flex-col gap-1.5 flex-1 min-h-0">
      {/* LFO 1..4 Editor Card */}
      <div
        className="rounded-md border flex overflow-hidden flex-1 min-h-0"
        style={{ backgroundColor: theme.bgSurface, borderColor: theme.borderColor }}
      >
        {/* Left Vertical LFO 1..N Switcher + Drag Handles */}
        <div
          className="w-[70px] shrink-0 border-r flex flex-col p-1 gap-1 overflow-y-auto daw-scroll"
          style={{ backgroundColor: theme.bgDeep, borderColor: theme.borderColor }}
        >
          {lfos.map((_, idx) => {
            const isActive = safeIdx === idx;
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
                className="h-7 shrink-0 rounded px-1 flex items-center justify-between text-[10px] font-bold cursor-pointer select-none border transition-colors group"
                style={
                  isActive
                    ? {
                        backgroundColor: `${lfoCol}22`,
                        borderColor: lfoCol,
                        color: '#F8FAFC',
                      }
                    : {
                        backgroundColor: theme.bgPrimary,
                        borderColor: theme.borderColor,
                        color: '#94A3B8',
                      }
                }
                title={`Click to edit LFO ${idx + 1} · Drag onto any knob to modulate`}
              >
                <span className="truncate">LFO{idx + 1}</span>
                <span className="flex items-center gap-0.5 shrink-0">
                  {idx >= 4 && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onRemoveLfo(idx);
                        if (safeIdx >= lfos.length - 1) setActiveIdx(Math.max(0, lfos.length - 2));
                      }}
                      className="opacity-0 group-hover:opacity-100 text-[#94A3B8] hover:text-[#FCA5A5]"
                      title={`Remove LFO ${idx + 1}`}
                    >
                      <X className="w-2.5 h-2.5" />
                    </button>
                  )}
                  <GripVertical className="w-2.5 h-2.5 opacity-70 cursor-grab" />
                </span>
              </div>
            );
          })}
          <button
            type="button"
            onClick={() => {
              onAddLfo();
              setActiveIdx(lfos.length);
            }}
            className="h-6 shrink-0 rounded border border-dashed text-[10px] font-bold text-[#94A3B8] hover:text-white flex items-center justify-center gap-0.5 transition-colors"
            style={{ borderColor: theme.borderColor, backgroundColor: theme.bgPrimary }}
            title="Add another LFO"
          >
            <Plus className="w-3 h-3" />
            <span>LFO</span>
          </button>
        </div>

        {/* Right LFO Editor Body */}
        <div className="flex-1 min-w-0 p-1.5 flex flex-col justify-between gap-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] font-mono text-[#64748B] tabular-nums">
              {lfo.points.length} pts · dbl-click add
            </span>
            <div
              className="h-5 flex-1 max-w-[170px] border rounded flex items-center justify-between px-1 text-[10px] text-[#F1F5F9]"
              style={{ backgroundColor: theme.bgDeep, borderColor: theme.borderColor }}
            >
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

          {/* Interactive Draggable Breakpoint Curve + Live Phase Dot */}
          <div
            className="flex-1 min-h-[82px] border rounded overflow-hidden relative"
            style={{ backgroundColor: theme.bgDeep, borderColor: theme.borderColor }}
          >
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
                    stroke={theme.borderColor}
                    strokeWidth={0.8}
                    opacity={0.7}
                  />
                  <line
                    x1={0}
                    y1={f * svgGeom.h}
                    x2={svgGeom.w}
                    y2={f * svgGeom.h}
                    stroke={theme.borderColor}
                    strokeWidth={0.8}
                    opacity={0.7}
                  />
                </React.Fragment>
              ))}

              {svgGeom.fillPath && (
                <path d={svgGeom.fillPath} fill={lfoCol} fillOpacity={0.22} />
              )}
              {svgGeom.linePath && (
                <path d={svgGeom.linePath} fill="none" stroke={lfoCol} strokeWidth={2} />
              )}

              <circle
                ref={lfoDotRef}
                cx={0}
                cy={0}
                r={3.5}
                fill="#FFFFFF"
                stroke={theme.modColor}
                strokeWidth={1.6}
              />

              {svgGeom.mapped.map((pt) => (
                <circle
                  key={`${pt.origIdx}`}
                  cx={pt.sx}
                  cy={pt.sy}
                  r={4.2}
                  fill={theme.bgDeep}
                  stroke={lfoCol}
                  strokeWidth={2}
                  className="cursor-move"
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
                className="h-8 px-2 border rounded flex flex-col items-center justify-center transition-colors"
                style={{ backgroundColor: theme.bgDeep, borderColor: theme.borderColor }}
                title="Click to cycle LFO Trigger / Sync / Envelope mode"
              >
                <span className="text-[10px] font-semibold text-[#F1F5F9]">{modeLabel}</span>
                <span className="text-[7.5px] font-bold text-[#64748B] tracking-wider">MODE</span>
              </button>
              <button
                type="button"
                onClick={cycleTempo}
                className="h-8 px-2 border rounded flex flex-col items-center justify-center transition-colors min-w-[48px]"
                style={{ backgroundColor: theme.bgDeep, borderColor: theme.borderColor }}
                title="Click to cycle LFO synced tempo rate"
              >
                <span className="text-[10px] font-mono font-semibold text-[#F1F5F9]">
                  {lfo.tempo}
                </span>
                <span className="text-[7.5px] font-bold text-[#64748B] tracking-wider">TEMPO</span>
              </button>
            </div>

            <div className="flex items-center gap-2">
              <RotaryKnob
                label="SMOOTH"
                value={lfo.smooth}
                min={0}
                max={1}
                defaultValue={0}
                size={28}
                accentColor={lfoCol}
                formatValue={(v) => `${Math.round(v * 100)}%`}
                onChange={(v) => onChangeLfo(activeIdx, { smooth: v })}
              />
              <RotaryKnob
                label="DELAY"
                value={lfo.delay}
                min={0}
                max={2}
                defaultValue={0}
                size={28}
                accentColor={lfoCol}
                formatValue={(v) => `${(v * 1000).toFixed(0)}ms`}
                onChange={(v) => onChangeLfo(activeIdx, { delay: v })}
              />
              <RotaryKnob
                label="STEREO"
                value={lfo.stereo}
                min={0}
                max={1}
                defaultValue={0}
                size={28}
                accentColor={lfoCol}
                formatValue={(v) => `${Math.round(v * 100)}%`}
                onChange={(v) => onChangeLfo(activeIdx, { stereo: v })}
              />
            </div>
          </div>
        </div>
      </div>

      {/* RAND 1 / RAND 2 + VELOCITY Modulator Bar */}
      <div
        className="rounded-md border px-2 py-1.5 flex items-center justify-between gap-2 shrink-0"
        style={{ backgroundColor: theme.bgSurface, borderColor: theme.borderColor }}
      >
        {/* Switchable + Draggable RAND 1 & RAND 2 */}
        <div className="flex items-center gap-1.5">
          {([0, 1] as const).map((rIdx) => {
            const isSel = activeRandIdx === rIdx;
            const modId = `rand${rIdx + 1}` as DompicModSourceId;
            return (
              <div
                key={modId}
                draggable
                onDragStart={(e) => {
                  e.dataTransfer.setData('text/dompic-mod', modId);
                  onStartModDrag(modId);
                }}
                onDragEnd={onEndModDrag}
                onClick={() => setActiveRandIdx(rIdx)}
                className="h-7 px-2 rounded border text-[10px] font-bold flex items-center gap-1 cursor-pointer select-none"
                style={
                  isSel
                    ? {
                        backgroundColor: `${lfoCol}22`,
                        borderColor: lfoCol,
                        color: '#F8FAFC',
                      }
                    : {
                        backgroundColor: theme.bgDeep,
                        borderColor: theme.borderColor,
                        color: '#94A3B8',
                      }
                }
                title={`Click to configure RAND ${rIdx + 1} · Drag onto any knob`}
              >
                <span>RAND {rIdx + 1}</span>
                <GripVertical className="w-3 h-3 opacity-70 cursor-grab" />
              </div>
            );
          })}

          <button
            type="button"
            onClick={() =>
              onChangeRand(activeRandIdx, {
                style: rand.style === 'perlin' ? 'sampleHold' : 'perlin',
              })
            }
            className="h-7 px-2 rounded border text-[10px] font-semibold text-[#E2E8F0]"
            style={{ backgroundColor: theme.bgDeep, borderColor: theme.borderColor }}
            title="Toggle Perlin smooth drift vs Sample & Hold stepped random"
          >
            {rand.style === 'perlin' ? 'Perlin' : 'S & H'}
          </button>

          <button
            type="button"
            onClick={cycleRandTempo}
            className="h-7 px-2 rounded border text-[10px] font-mono text-[#E2E8F0]"
            style={{ backgroundColor: theme.bgDeep, borderColor: theme.borderColor }}
            title="Cycle random modulation rate"
          >
            {rand.tempo}
          </button>
        </div>

        {/* Draggable VELOCITY Modulator */}
        <div
          draggable
          onDragStart={(e) => {
            e.dataTransfer.setData('text/dompic-mod', 'velocity');
            onStartModDrag('velocity');
          }}
          onDragEnd={onEndModDrag}
          className="h-7 px-2.5 rounded border text-[10px] font-bold flex items-center gap-1.5 cursor-grab active:cursor-grabbing select-none"
          style={{
            backgroundColor: `${theme.modColor}20`,
            borderColor: theme.modColor,
            color: '#F8FAFC',
          }}
          title="Drag VELOCITY onto any knob (e.g. Filter Cutoff or Drive) to scale by note velocity"
        >
          <span>VELOCITY</span>
          <GripVertical className="w-3 h-3 opacity-80" />
        </div>
      </div>
    </div>
  );
};
