import React, { useMemo, useRef } from 'react';
import { ChevronLeft, ChevronRight, Pencil } from 'lucide-react';
import {
  CustomWavetableDef,
  DompicModRoute,
  DompicModSourceId,
  DompicModTargetId,
  DompicOscDest,
  DompicOscParams,
  DompicWarpMode,
  evaluateOscSample,
  getOscWavetableLabel,
} from '../../types/dompicWave';
import { RotaryKnob } from './RotaryKnob';

interface OscillatorCardProps {
  index: 0 | 1 | 2;
  osc: DompicOscParams;
  mods: DompicModRoute[];
  userWavetables: CustomWavetableDef[];
  draggingModSource: DompicModSourceId | null;
  onChange: (patch: Partial<DompicOscParams>) => void;
  onOpenWaveEditor: (index: 0 | 1 | 2) => void;
  onDropModSource: (source: DompicModSourceId, target: DompicModTargetId) => void;
  onRemoveMod: (modId: string) => void;
}

const DEST_OPTIONS: Array<{ id: DompicOscDest; label: string }> = [
  { id: 'filter1', label: 'FILTER 1' },
  { id: 'filter2', label: 'FILTER 2' },
  { id: 'filter1+2', label: 'FILTER 1+2' },
  { id: 'effects', label: 'EFFECTS' },
  { id: 'direct', label: 'DIRECT OUT' },
];

const WARP_OPTIONS: Array<{ id: DompicWarpMode; label: string }> = [
  { id: 'none', label: '---' },
  { id: 'sync', label: 'Sync' },
  { id: 'fm', label: 'FM' },
  { id: 'bend', label: 'Bend' },
  { id: 'pwm', label: 'PWM' },
];

export const OscillatorCard: React.FC<OscillatorCardProps> = ({
  index,
  osc,
  mods,
  userWavetables,
  draggingModSource,
  onChange,
  onOpenWaveEditor,
  onDropModSource,
  onRemoveMod,
}) => {
  const oscNum = index + 1;
  const prefix = `osc${oscNum}` as 'osc1' | 'osc2' | 'osc3';
  const waveBoxRef = useRef<HTMLDivElement>(null);

  const wavePath = useMemo(() => {
    const w = 220;
    const h = 76;
    const mid = h / 2;
    const amp = 27;
    const pts: string[] = [];
    const steps = 96;
    for (let i = 0; i <= steps; i++) {
      const xNorm = i / steps;
      const sample = evaluateOscSample(osc, xNorm);
      const x = xNorm * w;
      const y = mid - sample * amp;
      pts.push(`${i === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`);
    }
    const linePath = pts.join(' ');
    const fillPath = `${linePath} L ${w} ${mid} L 0 ${mid} Z`;
    return { linePath, fillPath };
  }, [osc]);

  // Built-in wavetable choices (only 1 Basic Shapes wavetable + Init + user saved custom wavetables)
  const wavetableOptions = useMemo(() => {
    const opts: Array<{ id: string; name: string; samples?: number[] }> = [
      { id: 'basic', name: 'Basic Shapes' },
      { id: 'init', name: 'Init' },
    ];
    for (const wt of userWavetables) {
      opts.push({ id: wt.id, name: wt.name, samples: wt.samples });
    }
    return opts;
  }, [userWavetables]);

  const cycleWavetable = (dir: -1 | 1) => {
    const curIdx = wavetableOptions.findIndex(
      (w) => w.id === osc.wavetableId || w.name === osc.wavetableName
    );
    const baseIdx = curIdx >= 0 ? curIdx : 0;
    const next = wavetableOptions[(baseIdx + dir + wavetableOptions.length) % wavetableOptions.length];
    onChange({
      wavetableId: next.id,
      wavetableName: next.name,
      customWave: next.samples ? [...next.samples] : undefined,
    });
  };

  const cycleDest = (dir: -1 | 1) => {
    const idx = DEST_OPTIONS.findIndex((d) => d.id === osc.destination);
    const next = DEST_OPTIONS[(idx + dir + DEST_OPTIONS.length) % DEST_OPTIONS.length];
    onChange({ destination: next.id });
  };

  const cycleWarp = (dir: -1 | 1) => {
    const idx = WARP_OPTIONS.findIndex((w) => w.id === osc.warpMode);
    const next = WARP_OPTIONS[(idx + dir + WARP_OPTIONS.length) % WARP_OPTIONS.length];
    onChange({ warpMode: next.id });
  };

  const handleDragInt = (
    e: React.PointerEvent,
    current: number,
    min: number,
    max: number,
    pxPerStep: number,
    apply: (val: number) => void
  ) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const startY = e.clientY;
    const onMove = (ev: PointerEvent) => {
      const delta = Math.round((startY - ev.clientY) / pxPerStep);
      apply(Math.max(min, Math.min(max, current + delta)));
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const handleWaveScrub = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    if (osc.customWave && osc.customWave.length > 0) return;
    e.preventDefault();
    const startY = e.clientY;
    const startPos = osc.wtPos;
    const onMove = (ev: PointerEvent) => {
      const delta = (startY - ev.clientY) / 90;
      onChange({
        wavetableId: 'basic',
        wavetableName: 'Basic Shapes',
        customWave: undefined,
        wtPos: Math.max(0, Math.min(1, startPos + delta)),
      });
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const destLabel = DEST_OPTIONS.find((d) => d.id === osc.destination)?.label ?? 'FILTER 1';
  const warpLabel = WARP_OPTIONS.find((w) => w.id === osc.warpMode)?.label ?? '---';
  const wtLabel = getOscWavetableLabel(osc);

  return (
    <div
      className={`rounded-md border border-[#243552] bg-[#152036] flex items-stretch overflow-hidden transition-opacity ${
        osc.enabled ? 'opacity-100' : 'opacity-60'
      }`}
    >
      {/* Left Power + Vertical OSC Label Strip (RED) */}
      <button
        type="button"
        onClick={() => onChange({ enabled: !osc.enabled })}
        className="w-7 shrink-0 bg-[#10192B] border-r border-[#243552] flex flex-col items-center justify-between py-2 hover:bg-[#192640] transition-colors"
        title={`Toggle Oscillator ${oscNum}`}
      >
        <span
          className={`w-3 h-3 rounded-full border transition-colors ${
            osc.enabled
              ? 'bg-[#EF4444] border-[#FCA5A5] shadow-[0_0_8px_rgba(239,68,68,0.75)]'
              : 'bg-[#0C1424] border-[#3B527A]'
          }`}
        />
        <span className="text-[10px] font-bold tracking-widest text-[#94A3B8] [writing-mode:vertical-rl] rotate-180 select-none">
          OSC {oscNum}
        </span>
        <span className="h-2" />
      </button>

      {/* Left Pitch / Level / Pan / Destination */}
      <div className="w-[118px] shrink-0 p-1.5 flex flex-col justify-between border-r border-[#1E2D45]">
        <div className="bg-[#0C1424] border border-[#1E2D45] rounded px-1.5 py-0.5 flex items-center justify-between text-[11px] font-mono tabular-nums">
          <span
            onPointerDown={(e) =>
              handleDragInt(e, osc.pitchSemis, -24, 24, 6, (v) => onChange({ pitchSemis: v }))
            }
            onDoubleClick={() => onChange({ pitchSemis: 0 })}
            className="cursor-ns-resize text-[#F1F5F9] hover:text-[#F87171] px-1"
            title="Pitch semitones (-24..+24, drag up/down, double-click reset)"
          >
            {osc.pitchSemis > 0 ? `+${osc.pitchSemis}` : osc.pitchSemis}
          </span>
          <span className="text-[8px] font-sans font-semibold text-[#64748B] tracking-wider">PITCH</span>
          <span
            onPointerDown={(e) =>
              handleDragInt(e, osc.fineCents, -100, 100, 3, (v) => onChange({ fineCents: v }))
            }
            onDoubleClick={() => onChange({ fineCents: 0 })}
            className="cursor-ns-resize text-[#CBD5E1] hover:text-[#F87171] px-1"
            title="Fine tune cents (-100..+100, drag up/down, double-click reset)"
          >
            {osc.fineCents}
          </span>
        </div>

        <div className="flex items-center justify-around py-0.5">
          <RotaryKnob
            label="LEVEL"
            value={osc.level}
            min={0}
            max={1}
            defaultValue={0.78}
            size={32}
            accentColor="#EF4444"
            formatValue={(v) => `${Math.round(v * 100)}%`}
            onChange={(v) => onChange({ level: v })}
            modTargetId={`${prefix}.level` as DompicModTargetId}
            activeMods={mods}
            draggingModSource={draggingModSource}
            onDropModSource={onDropModSource}
            onRemoveMod={onRemoveMod}
          />
          <RotaryKnob
            label="PAN"
            value={osc.pan}
            min={-1}
            max={1}
            defaultValue={0}
            size={32}
            accentColor="#EF4444"
            formatValue={(v) =>
              Math.abs(v) < 0.03 ? 'C' : v < 0 ? `L${Math.round(-v * 100)}` : `R${Math.round(v * 100)}`
            }
            onChange={(v) => onChange({ pan: v })}
            modTargetId={`${prefix}.pan` as DompicModTargetId}
            activeMods={mods}
            draggingModSource={draggingModSource}
            onDropModSource={onDropModSource}
            onRemoveMod={onRemoveMod}
          />
        </div>

        <div className="h-5 bg-[#0C1424] border border-[#1E2D45] rounded flex items-center justify-between px-1 text-[9px] font-semibold text-[#CBD5E1]">
          <button
            type="button"
            onClick={() => cycleDest(-1)}
            className="text-[#64748B] hover:text-white"
            aria-label="Previous destination"
          >
            <ChevronLeft className="w-3 h-3" />
          </button>
          <span className="truncate tracking-wider">{destLabel}</span>
          <button
            type="button"
            onClick={() => cycleDest(1)}
            className="text-[#64748B] hover:text-white"
            aria-label="Next destination"
          >
            <ChevronRight className="w-3 h-3" />
          </button>
        </div>
      </div>

      {/* Center Wavetable Display + Pen Button + Vertical Frame Slider */}
      <div className="flex-1 min-w-[160px] p-1.5 flex items-stretch gap-1.5 border-r border-[#1E2D45]">
        <div
          ref={waveBoxRef}
          onPointerDown={handleWaveScrub}
          className="flex-1 bg-[#0C1424] border border-[#1E2D45] rounded flex flex-col justify-between overflow-hidden cursor-ns-resize relative"
          title="Drag vertically to morph Basic Shapes, or click the Pen icon to draw your own wavetable"
        >
          <div className="h-5 px-2 bg-[#10192B] border-b border-[#1E2D45] flex items-center justify-between text-[10px]">
            <button
              type="button"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                cycleWavetable(-1);
              }}
              className="text-[#64748B] hover:text-white"
              title="Previous wavetable"
            >
              <ChevronLeft className="w-3 h-3" />
            </button>
            <span className="font-medium text-[#F1F5F9] truncate px-1">{wtLabel}</span>
            <button
              type="button"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                cycleWavetable(1);
              }}
              className="text-[#64748B] hover:text-white"
              title="Next wavetable"
            >
              <ChevronRight className="w-3 h-3" />
            </button>
          </div>

          <div className="flex-1 relative flex items-center justify-center px-1">
            <svg viewBox="0 0 220 76" preserveAspectRatio="none" className="w-full h-full">
              <line x1={0} y1={38} x2={220} y2={38} stroke="#1D2C46" strokeWidth={1} />
              <line x1={110} y1={0} x2={110} y2={76} stroke="#17243B" strokeWidth={1} />
              <path
                d={wavePath.fillPath}
                fill={osc.enabled ? 'rgba(239, 68, 68, 0.28)' : 'rgba(100,116,139,0.08)'}
              />
              <path
                d={wavePath.linePath}
                fill="none"
                stroke={osc.enabled ? '#F87171' : '#475569'}
                strokeWidth={1.8}
              />
            </svg>
            <span className="absolute bottom-1 left-1.5 text-[9px] font-mono text-[#64748B]">2D</span>
            <button
              type="button"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                onOpenWaveEditor(index);
              }}
              className="absolute bottom-1 right-1 w-5 h-5 rounded bg-[#152036] border border-[#243552] text-[#94A3B8] hover:text-white hover:border-[#EF4444] flex items-center justify-center transition-colors"
              title={`Draw custom wavetable for OSC ${oscNum}`}
              aria-label={`Edit custom wavetable for OSC ${oscNum}`}
            >
              <Pencil className="w-3 h-3" />
            </button>
          </div>
        </div>

        {/* Vertical Wavetable Frame Slider (RED) */}
        <div
          className="w-3.5 bg-[#090F1D] border border-[#1E2D45] rounded relative flex flex-col justify-end overflow-hidden cursor-ns-resize"
          data-mod-target={`${prefix}.wtPos`}
          onDragOver={(e) => {
            if (!draggingModSource) return;
            e.preventDefault();
          }}
          onDrop={(e) => {
            if (!draggingModSource) return;
            e.preventDefault();
            onDropModSource(draggingModSource, `${prefix}.wtPos` as DompicModTargetId);
          }}
          onPointerDown={(e) => {
            if (e.button !== 0) return;
            const rect = e.currentTarget.getBoundingClientRect();
            const update = (clientY: number) => {
              const frac = 1 - (clientY - rect.top) / rect.height;
              onChange({
                wavetableId: 'basic',
                wavetableName: 'Basic Shapes',
                customWave: undefined,
                wtPos: Math.max(0, Math.min(1, frac)),
              });
            };
            update(e.clientY);
            const onMove = (ev: PointerEvent) => update(ev.clientY);
            const onUp = () => {
              window.removeEventListener('pointermove', onMove);
              window.removeEventListener('pointerup', onUp);
            };
            window.addEventListener('pointermove', onMove);
            window.addEventListener('pointerup', onUp);
          }}
          title={`Wavetable Position: ${Math.round(osc.wtPos * 100)}%`}
        >
          <div
            className="w-full bg-gradient-to-t from-[#DC2626] to-[#FCA5A5] transition-all duration-75"
            style={{ height: `${Math.max(4, osc.wtPos * 100)}%` }}
          />
        </div>
      </div>

      {/* Right Unison & Phase / Warp Block */}
      <div className="w-[144px] shrink-0 p-1.5 flex flex-col justify-between">
        <div className="grid grid-cols-2 gap-1.5">
          <div className="bg-[#0C1424] border border-[#1E2D45] rounded px-1.5 py-0.5 flex items-center justify-between text-[10px] font-mono tabular-nums">
            <span
              onPointerDown={(e) =>
                handleDragInt(e, osc.unisonVoices, 1, 8, 12, (v) => onChange({ unisonVoices: v }))
              }
              className="cursor-ns-resize text-[#F1F5F9] hover:text-[#F87171]"
              title="Unison voices (1v..8v, drag up/down)"
            >
              {osc.unisonVoices}v
            </span>
            <span className="text-[#94A3B8]">{Math.round(osc.unisonDetune * 100)}%</span>
          </div>

          <div className="bg-[#0C1424] border border-[#1E2D45] rounded px-1.5 py-0.5 flex items-center justify-between text-[10px] font-mono tabular-nums">
            <span className="text-[#F1F5F9]">{Math.round(osc.phase * 360)}</span>
            <span className="text-[#94A3B8]">{Math.round(osc.phaseRand * 100)}%</span>
          </div>
        </div>

        <div className="flex items-center justify-around py-0.5">
          <RotaryKnob
            label="UNISON"
            value={osc.unisonDetune}
            min={0}
            max={1}
            defaultValue={0}
            size={32}
            accentColor="#EF4444"
            formatValue={(v) => `${Math.round(v * 100)}%`}
            onChange={(v) => onChange({ unisonDetune: v })}
            modTargetId={`${prefix}.unisonDetune` as DompicModTargetId}
            activeMods={mods}
            draggingModSource={draggingModSource}
            onDropModSource={onDropModSource}
            onRemoveMod={onRemoveMod}
          />
          <RotaryKnob
            label="PHASE"
            value={osc.phase}
            min={0}
            max={1}
            defaultValue={0.5}
            size={32}
            accentColor="#EF4444"
            formatValue={(v) => `${Math.round(v * 360)}°`}
            onChange={(v) => onChange({ phase: v })}
          />
        </div>

        <div className="grid grid-cols-2 gap-1">
          <div className="h-5 bg-[#0C1424] border border-[#1E2D45] rounded flex items-center justify-between px-1 text-[9px] font-medium text-[#CBD5E1]">
            <button
              type="button"
              onClick={() => cycleWarp(-1)}
              className="text-[#64748B] hover:text-white"
              aria-label="Previous warp mode"
            >
              <ChevronLeft className="w-2.5 h-2.5" />
            </button>
            <span className="truncate">{warpLabel}</span>
            <button
              type="button"
              onClick={() => cycleWarp(1)}
              className="text-[#64748B] hover:text-white"
              aria-label="Next warp mode"
            >
              <ChevronRight className="w-2.5 h-2.5" />
            </button>
          </div>
          <div className="h-5 bg-[#0C1424] border border-[#1E2D45] rounded flex items-center justify-center text-[9px] font-mono text-[#94A3B8]">
            {osc.unisonVoices > 1 ? `${osc.unisonVoices} Voices` : 'Mono'}
          </div>
        </div>
      </div>
    </div>
  );
};
