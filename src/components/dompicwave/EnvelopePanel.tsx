import React, { useMemo } from 'react';
import { GripVertical } from 'lucide-react';
import { DompicEnvelopeParams, DompicModSourceId } from '../../types/dompicWave';
import { RotaryKnob } from './RotaryKnob';

interface EnvelopePanelProps {
  env: DompicEnvelopeParams;
  onChange: (patch: Partial<DompicEnvelopeParams>) => void;
  onStartModDrag: (source: DompicModSourceId) => void;
  onEndModDrag: () => void;
}

export const EnvelopePanel: React.FC<EnvelopePanelProps> = ({
  env,
  onChange,
  onStartModDrag,
  onEndModDrag,
}) => {
  const totalTime = Math.max(
    1.2,
    env.delay + env.attack + env.hold + env.decay + env.release + 0.4
  );

  const geometry = useMemo(() => {
    const w = 320;
    const h = 92;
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

    return { w, h, innerW, innerH, padX, padY, pPeak, pSus, pRel, linePath, fillPath };
  }, [env, totalTime]);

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
        onChange({ attack: Math.max(0.003, Math.min(4, timeAtX - env.delay)) });
      } else if (mode === 'decaySustain') {
        const dec = Math.max(0.01, Math.min(5, timeAtX - (env.delay + env.attack + env.hold)));
        onChange({ decay: dec, sustain: ny });
      } else {
        const rel = Math.max(0.01, Math.min(5, timeAtX - (env.delay + env.attack + env.hold + env.decay)));
        onChange({ release: rel });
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
    <div className="rounded-md border border-[#243552] bg-[#152036] flex overflow-hidden">
      {/* Left ENV 1 Tab + Drag Handle (RED) */}
      <div className="w-[62px] shrink-0 bg-[#10192B] border-r border-[#243552] flex flex-col justify-between p-1.5">
        <div
          draggable
          onDragStart={(e) => {
            e.dataTransfer.setData('text/dompic-mod', 'env1');
            onStartModDrag('env1');
          }}
          onDragEnd={onEndModDrag}
          className="px-1.5 py-2 rounded bg-[#231524] border border-[#EF4444]/60 text-[#F87171] text-[10px] font-bold flex items-center justify-between cursor-grab active:cursor-grabbing select-none"
          title="Drag ENV 1 onto any knob (like Filter Cutoff) to modulate it"
        >
          <span>ENV 1</span>
          <GripVertical className="w-3 h-3 opacity-80" />
        </div>
        <div className="text-[9px] text-[#64748B] leading-tight px-0.5">
          Drag onto knobs
        </div>
      </div>

      {/* Right Graph + 6 Red Knobs */}
      <div className="flex-1 min-w-0 p-2 flex flex-col justify-between gap-2">
        <div className="h-[88px] bg-[#0C1424] border border-[#1E2D45] rounded overflow-hidden relative">
          <svg viewBox={`0 0 ${geometry.w} ${geometry.h}`} className="w-full h-full">
            {[0.25, 0.5, 0.75].map((x) => (
              <line
                key={x}
                x1={x * geometry.w}
                y1={0}
                x2={x * geometry.w}
                y2={geometry.h}
                stroke="#1D2C46"
                strokeWidth={1}
              />
            ))}
            <path d={geometry.fillPath} fill="rgba(239, 68, 68, 0.24)" />
            <path d={geometry.linePath} fill="none" stroke="#EF4444" strokeWidth={2} />

            {/* Draggable Attack Peak */}
            <circle
              cx={geometry.pPeak.x}
              cy={geometry.pPeak.y}
              r={4.5}
              fill="#0C1424"
              stroke="#F87171"
              strokeWidth={2}
              className="cursor-ew-resize"
              onPointerDown={(e) => startDragHandle(e, 'attack')}
            />
            {/* Draggable Decay / Sustain */}
            <circle
              cx={geometry.pSus.x}
              cy={geometry.pSus.y}
              r={4.5}
              fill="#0C1424"
              stroke="#F87171"
              strokeWidth={2}
              className="cursor-move"
              onPointerDown={(e) => startDragHandle(e, 'decaySustain')}
            />
            {/* Draggable Release */}
            <circle
              cx={geometry.pRel.x}
              cy={geometry.pRel.y}
              r={4.5}
              fill="#0C1424"
              stroke="#F87171"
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
            size={32}
            accentColor="#EF4444"
            formatValue={(v) => `${(v * 1000).toFixed(0)}ms`}
            onChange={(v) => onChange({ delay: v })}
          />
          <RotaryKnob
            label="ATTACK"
            value={env.attack}
            min={0.003}
            max={3}
            defaultValue={0.005}
            logarithmic
            size={32}
            accentColor="#EF4444"
            formatValue={(v) => (v < 1 ? `${(v * 1000).toFixed(0)}ms` : `${v.toFixed(2)}s`)}
            onChange={(v) => onChange({ attack: v })}
          />
          <RotaryKnob
            label="HOLD"
            value={env.hold}
            min={0}
            max={2}
            defaultValue={0}
            size={32}
            accentColor="#EF4444"
            formatValue={(v) => `${(v * 1000).toFixed(0)}ms`}
            onChange={(v) => onChange({ hold: v })}
          />
          <RotaryKnob
            label="DECAY"
            value={env.decay}
            min={0.01}
            max={4}
            defaultValue={0.35}
            logarithmic
            size={32}
            accentColor="#EF4444"
            formatValue={(v) => (v < 1 ? `${(v * 1000).toFixed(0)}ms` : `${v.toFixed(2)}s`)}
            onChange={(v) => onChange({ decay: v })}
          />
          <RotaryKnob
            label="SUSTAIN"
            value={env.sustain}
            min={0}
            max={1}
            defaultValue={0.85}
            size={32}
            accentColor="#EF4444"
            formatValue={(v) => `${Math.round(v * 100)}%`}
            onChange={(v) => onChange({ sustain: v })}
          />
          <RotaryKnob
            label="RELEASE"
            value={env.release}
            min={0.01}
            max={4}
            defaultValue={0.25}
            logarithmic
            size={32}
            accentColor="#EF4444"
            formatValue={(v) => (v < 1 ? `${(v * 1000).toFixed(0)}ms` : `${v.toFixed(2)}s`)}
            onChange={(v) => onChange({ release: v })}
          />
        </div>
      </div>
    </div>
  );
};
