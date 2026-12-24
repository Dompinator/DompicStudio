import React, { useEffect, useMemo, useRef, useState } from 'react';
import { GripVertical, Plus, X } from 'lucide-react';
import { dompicModRuntime, evaluateEnvelopeLevel } from '../../audio/dompicModRuntime';
import { DompicEnvelopeParams, DompicModSourceId } from '../../types/dompicWave';
import { useDompicWaveUi } from './DompicWaveContext';
import { RotaryKnob } from './RotaryKnob';

interface EnvelopePanelProps {
  envelopes: DompicEnvelopeParams[];
  onChangeEnvelope: (index: number, patch: Partial<DompicEnvelopeParams>) => void;
  onAddEnvelope: () => void;
  onRemoveEnvelope: (index: number) => void;
  onStartModDrag: (source: DompicModSourceId) => void;
  onEndModDrag: () => void;
}

export const EnvelopePanel: React.FC<EnvelopePanelProps> = ({
  envelopes,
  onChangeEnvelope,
  onAddEnvelope,
  onRemoveEnvelope,
  onStartModDrag,
  onEndModDrag,
}) => {
  const { trackId, params, theme } = useDompicWaveUi();
  const [activeIdx, setActiveIdx] = useState<number>(0);
  const safeIdx = activeIdx < envelopes.length ? activeIdx : 0;
  const env = envelopes[safeIdx] ?? envelopes[0];
  const liveDotRef = useRef<SVGCircleElement>(null);

  const envCol = theme.envLfoColor;
  const totalTime = Math.max(
    1.2,
    env.delay + env.attack + env.hold + env.decay + env.release + 0.4
  );

  const geometry = useMemo(() => {
    const w = 320;
    const h = 86;
    const padX = 8;
    const padY = 8;
    const innerW = w - padX * 2;
    const innerH = h - padY * 2;

    const toX = (sec: number) => padX + (sec / totalTime) * innerW;
    const toY = (lvl: number) => padY + (1 - Math.max(0, Math.min(1, lvl))) * innerH;

    const tDelay = env.delay;
    const tPeak = tDelay + env.attack;
    const tHold = tPeak + env.hold;
    const tDecay = tHold + env.decay;
    const tRel = tDecay + env.release;

    const p0 = { x: toX(0), y: toY(0) };
    const pDelay = { x: toX(tDelay), y: toY(0) };
    const pPeak = { x: toX(tPeak), y: toY(1) };
    const pHold = { x: toX(tHold), y: toY(1) };
    const pSus = { x: toX(tDecay), y: toY(env.sustain) };
    const pRel = { x: toX(tRel), y: toY(0) };

    const linePath = `M ${p0.x} ${p0.y} L ${pDelay.x} ${pDelay.y} L ${pPeak.x} ${pPeak.y} L ${pHold.x} ${pHold.y} L ${pSus.x} ${pSus.y} L ${pRel.x} ${pRel.y}`;
    const fillPath = `${linePath} L ${pRel.x} ${toY(0)} L ${p0.x} ${toY(0)} Z`;

    return {
      w,
      h,
      innerW,
      innerH,
      padX,
      padY,
      tDecay,
      pPeak,
      pSus,
      pRel,
      linePath,
      fillPath,
    };
  }, [env, totalTime]);

  // Animate playback cursor dot along active envelope curve when notes play
  useEffect(() => {
    if (!trackId) return;
    let rafId = 0;

    const animateDot = () => {
      if (document.hidden) {
        rafId = window.requestAnimationFrame(animateDot);
        return;
      }
      const dot = liveDotRef.current;
      if (dot) {
        const now = performance.now();
        const voice = dompicModRuntime.getActiveVoice(trackId, params, now);
        if (voice) {
          const elapsed = (now - voice.startPerfMs) / 1000;
          const relElapsed =
            voice.releasePerfMs !== null && now >= voice.releasePerfMs
              ? (now - voice.releasePerfMs) / 1000
              : null;
          const lvl = evaluateEnvelopeLevel(env, elapsed, relElapsed);
          const timeOnGraph =
            relElapsed !== null
              ? geometry.tDecay + Math.min(env.release, relElapsed)
              : Math.min(geometry.tDecay, elapsed);
          const cx = geometry.padX + (timeOnGraph / totalTime) * geometry.innerW;
          const cy = geometry.padY + (1 - lvl) * geometry.innerH;
          if (relElapsed !== null && relElapsed > env.release + 0.05) {
            dot.setAttribute('opacity', '0');
          } else {
            dot.setAttribute('cx', cx.toFixed(1));
            dot.setAttribute('cy', cy.toFixed(1));
            dot.setAttribute('opacity', '1');
          }
        } else {
          dot.setAttribute('opacity', '0');
        }
      }
      rafId = window.requestAnimationFrame(animateDot);
    };

    rafId = window.requestAnimationFrame(animateDot);
    return () => window.cancelAnimationFrame(rafId);
  }, [trackId, params, env, geometry, totalTime]);

  const startDragHandle = (
    e: React.PointerEvent,
    mode: 'attack' | 'decaySustain' | 'release'
  ) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const svg = e.currentTarget.closest('svg');
    if (!svg) return;
    const rect = svg.getBoundingClientRect();

    const onMove = (ev: PointerEvent) => {
      const nx = Math.max(0, Math.min(1, (ev.clientX - rect.left) / rect.width));
      const ny = Math.max(0, Math.min(1, 1 - (ev.clientY - rect.top) / rect.height));
      const timeAtX = nx * totalTime;
      if (mode === 'attack') {
        onChangeEnvelope(activeIdx, { attack: Math.max(0.003, Math.min(4, timeAtX - env.delay)) });
      } else if (mode === 'decaySustain') {
        const dec = Math.max(0.01, Math.min(5, timeAtX - (env.delay + env.attack + env.hold)));
        onChangeEnvelope(activeIdx, { decay: dec, sustain: ny });
      } else {
        const rel = Math.max(
          0.01,
          Math.min(5, timeAtX - (env.delay + env.attack + env.hold + env.decay))
        );
        onChangeEnvelope(activeIdx, { release: rel });
      }
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  return (
    <div
      className="rounded-md border flex overflow-hidden shrink-0"
      style={{ backgroundColor: theme.bgSurface, borderColor: theme.borderColor }}
    >
      {/* Left Switchable & Draggable ENV 1..N Tabs */}
      <div
        className="w-[70px] shrink-0 border-r flex flex-col p-1 gap-1 max-h-[144px] overflow-y-auto daw-scroll"
        style={{ backgroundColor: theme.bgDeep, borderColor: theme.borderColor }}
      >
        {envelopes.map((_, idx) => {
          const isActive = safeIdx === idx;
          const modId = `env${idx + 1}` as DompicModSourceId;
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
              className="h-7 shrink-0 rounded px-1 text-[10px] font-bold flex items-center justify-between cursor-pointer select-none border transition-colors group"
              style={
                isActive
                  ? {
                      backgroundColor: `${envCol}22`,
                      borderColor: envCol,
                      color: '#F8FAFC',
                    }
                  : {
                      backgroundColor: theme.bgPrimary,
                      borderColor: theme.borderColor,
                      color: '#94A3B8',
                    }
              }
              title={`Click to edit ENV ${idx + 1} · Drag onto any knob to modulate`}
            >
              <span className="truncate">ENV{idx + 1}</span>
              <span className="flex items-center gap-0.5 shrink-0">
                {idx >= 3 && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onRemoveEnvelope(idx);
                      if (safeIdx >= envelopes.length - 1) setActiveIdx(Math.max(0, envelopes.length - 2));
                    }}
                    className="opacity-0 group-hover:opacity-100 text-[#94A3B8] hover:text-[#FCA5A5]"
                    title={`Remove ENV ${idx + 1}`}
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
            onAddEnvelope();
            setActiveIdx(envelopes.length);
          }}
          className="h-6 shrink-0 rounded border border-dashed text-[10px] font-bold text-[#94A3B8] hover:text-white flex items-center justify-center gap-0.5 transition-colors"
          style={{ borderColor: theme.borderColor, backgroundColor: theme.bgPrimary }}
          title="Add another Envelope"
        >
          <Plus className="w-3 h-3" />
          <span>ENV</span>
        </button>
      </div>

      {/* Right Graph + 6 Knobs */}
      <div className="flex-1 min-w-0 p-2 flex flex-col justify-between gap-1.5">
        <div
          className="h-[80px] border rounded overflow-hidden relative"
          style={{ backgroundColor: theme.bgDeep, borderColor: theme.borderColor }}
        >
          <svg viewBox={`0 0 ${geometry.w} ${geometry.h}`} className="w-full h-full">
            {[0.25, 0.5, 0.75].map((x) => (
              <line
                key={x}
                x1={x * geometry.w}
                y1={0}
                x2={x * geometry.w}
                y2={geometry.h}
                stroke={theme.borderColor}
                strokeWidth={0.8}
                opacity={0.7}
              />
            ))}
            <path d={geometry.fillPath} fill={envCol} fillOpacity={0.22} />
            <path d={geometry.linePath} fill="none" stroke={envCol} strokeWidth={2} />

            {/* Live animated voice position dot */}
            <circle
              ref={liveDotRef}
              cx={0}
              cy={0}
              r={3.5}
              fill="#FFFFFF"
              stroke={theme.modColor}
              strokeWidth={1.6}
              opacity={0}
            />

            {/* Draggable Attack Peak */}
            <circle
              cx={geometry.pPeak.x}
              cy={geometry.pPeak.y}
              r={4.2}
              fill={theme.bgDeep}
              stroke={envCol}
              strokeWidth={2}
              className="cursor-ew-resize"
              onPointerDown={(e) => startDragHandle(e, 'attack')}
            />
            {/* Draggable Decay / Sustain */}
            <circle
              cx={geometry.pSus.x}
              cy={geometry.pSus.y}
              r={4.2}
              fill={theme.bgDeep}
              stroke={envCol}
              strokeWidth={2}
              className="cursor-move"
              onPointerDown={(e) => startDragHandle(e, 'decaySustain')}
            />
            {/* Draggable Release */}
            <circle
              cx={geometry.pRel.x}
              cy={geometry.pRel.y}
              r={4.2}
              fill={theme.bgDeep}
              stroke={envCol}
              strokeWidth={2}
              className="cursor-ew-resize"
              onPointerDown={(e) => startDragHandle(e, 'release')}
            />
          </svg>
        </div>

        <div className="grid grid-cols-6 gap-1">
          <RotaryKnob
            label="DELAY"
            value={env.delay}
            min={0}
            max={2}
            defaultValue={0}
            size={30}
            accentColor={envCol}
            formatValue={(v) => `${(v * 1000).toFixed(0)}ms`}
            onChange={(v) => onChangeEnvelope(activeIdx, { delay: v })}
          />
          <RotaryKnob
            label="ATTACK"
            value={env.attack}
            min={0.003}
            max={3}
            defaultValue={0.005}
            logarithmic
            size={30}
            accentColor={envCol}
            formatValue={(v) => (v < 1 ? `${(v * 1000).toFixed(0)}ms` : `${v.toFixed(2)}s`)}
            onChange={(v) => onChangeEnvelope(activeIdx, { attack: v })}
          />
          <RotaryKnob
            label="HOLD"
            value={env.hold}
            min={0}
            max={2}
            defaultValue={0}
            size={30}
            accentColor={envCol}
            formatValue={(v) => `${(v * 1000).toFixed(0)}ms`}
            onChange={(v) => onChangeEnvelope(activeIdx, { hold: v })}
          />
          <RotaryKnob
            label="DECAY"
            value={env.decay}
            min={0.01}
            max={4}
            defaultValue={0.35}
            logarithmic
            size={30}
            accentColor={envCol}
            formatValue={(v) => (v < 1 ? `${(v * 1000).toFixed(0)}ms` : `${v.toFixed(2)}s`)}
            onChange={(v) => onChangeEnvelope(activeIdx, { decay: v })}
          />
          <RotaryKnob
            label="SUSTAIN"
            value={env.sustain}
            min={0}
            max={1}
            defaultValue={0.85}
            size={30}
            accentColor={envCol}
            formatValue={(v) => `${Math.round(v * 100)}%`}
            onChange={(v) => onChangeEnvelope(activeIdx, { sustain: v })}
          />
          <RotaryKnob
            label="RELEASE"
            value={env.release}
            min={0.01}
            max={4}
            defaultValue={0.25}
            logarithmic
            size={30}
            accentColor={envCol}
            formatValue={(v) => (v < 1 ? `${(v * 1000).toFixed(0)}ms` : `${v.toFixed(2)}s`)}
            onChange={(v) => onChangeEnvelope(activeIdx, { release: v })}
          />
        </div>
      </div>
    </div>
  );
};
