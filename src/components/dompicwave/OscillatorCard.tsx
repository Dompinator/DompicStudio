import React, { useEffect, useMemo, useRef } from 'react';
import { ChevronLeft, ChevronRight, Pencil } from 'lucide-react';
import { dompicModRuntime } from '../../audio/dompicModRuntime';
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
import { useDompicWaveUi } from './DompicWaveContext';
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
  const { trackId, params, bpm, theme } = useDompicWaveUi();
  const oscNum = index + 1;
  const prefix = `osc${oscNum}` as 'osc1' | 'osc2' | 'osc3';
  const waveBoxRef = useRef<HTMLDivElement>(null);
  const wtModIndicatorRef = useRef<HTMLDivElement>(null);
  const accent = theme.buttonAccent;

  const wtTargetId = `${prefix}.wtPos` as DompicModTargetId;
  const pitchTargetId = `${prefix}.pitchSemis` as DompicModTargetId;
  const hasWtMod = mods.some((m) => m.target === wtTargetId);
  const hasPitchMod = mods.some((m) => m.target === pitchTargetId);

  // Live animated marker on the vertical wavetable slider when modulated
  useEffect(() => {
    if (!hasWtMod || !trackId || !params) {
      if (wtModIndicatorRef.current) wtModIndicatorRef.current.style.opacity = '0';
      return;
    }
    let rafId = 0;
    const tick = () => {
      const el = wtModIndicatorRef.current;
      if (el) {
        const delta = dompicModRuntime.computeTargetModDelta(wtTargetId, params, trackId, bpm);
        const effPos = Math.max(0, Math.min(1, osc.wtPos + delta));
        el.style.opacity = '1';
        el.style.bottom = `${Math.max(2, Math.min(94, effPos * 100))}%`;
      }
      rafId = window.requestAnimationFrame(tick);
    };
    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [hasWtMod, trackId, params, bpm, osc.wtPos, wtTargetId]);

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
    onChange({
      warpMode: next.id,
      warpAmount: next.id !== 'none' && osc.warpAmount < 0.05 ? 0.45 : osc.warpAmount,
    });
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
      className={`rounded-md border flex items-stretch overflow-hidden transition-opacity ${
        osc.enabled ? 'opacity-100' : 'opacity-60'
      }`}
      style={{ backgroundColor: theme.bgSurface, borderColor: theme.borderColor }}
    >
      {/* Left Power + Vertical OSC Label Strip */}
      <button
        type="button"
        onClick={() => onChange({ enabled: !osc.enabled })}
        className="w-7 shrink-0 border-r flex flex-col items-center justify-between py-2 transition-colors"
        style={{ backgroundColor: theme.bgDeep, borderColor: theme.borderColor }}
        title={`Toggle Oscillator ${oscNum}`}
      >
        <span
          className="w-3 h-3 rounded-full border transition-colors"
          style={
            osc.enabled
              ? {
                  backgroundColor: accent,
                  borderColor: '#FFFFFF',
                  boxShadow: `0 0 8px ${accent}`,
                }
              : {
                  backgroundColor: theme.bgPrimary,
                  borderColor: theme.borderColor,
                }
          }
        />
        <span className="text-[10px] font-bold tracking-widest text-[#94A3B8] [writing-mode:vertical-rl] rotate-180 select-none">
          OSC {oscNum}
        </span>
        <span className="h-2" />
      </button>

      {/* Left Pitch / Level / Pan / Destination */}
      <div
        className="w-[118px] shrink-0 p-1.5 flex flex-col justify-between border-r"
        style={{ borderColor: theme.borderColor }}
      >
        <div
          className="border rounded px-1.5 py-0.5 flex items-center justify-between text-[11px] font-mono tabular-nums relative"
          style={{
            backgroundColor: theme.bgDeep,
            borderColor: hasPitchMod ? theme.modColor : theme.borderColor,
          }}
          data-mod-target={pitchTargetId}
          onDragOver={(e) => {
            if (!draggingModSource) return;
            e.preventDefault();
          }}
          onDrop={(e) => {
            if (!draggingModSource) return;
            e.preventDefault();
            onDropModSource(draggingModSource, pitchTargetId);
          }}
          title="Pitch semitones (-24..+24) · Drag LFO/ENV onto pitch for vibrato or pitch drops"
        >
          <span
            onPointerDown={(e) =>
              handleDragInt(e, osc.pitchSemis, -24, 24, 6, (v) => onChange({ pitchSemis: v }))
            }
            onDoubleClick={() => onChange({ pitchSemis: 0 })}
            className="cursor-ns-resize text-[#F1F5F9] px-1"
          >
            {osc.pitchSemis > 0 ? `+${osc.pitchSemis}` : osc.pitchSemis}
          </span>
          <span className="text-[8px] font-sans font-semibold text-[#64748B] tracking-wider">PITCH</span>
          <span
            onPointerDown={(e) =>
              handleDragInt(e, osc.fineCents, -100, 100, 3, (v) => onChange({ fineCents: v }))
            }
            onDoubleClick={() => onChange({ fineCents: 0 })}
            className="cursor-ns-resize text-[#CBD5E1] px-1"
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
            accentColor={accent}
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
            accentColor={accent}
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

        <div
          className="h-5 border rounded flex items-center justify-between px-1 text-[9px] font-semibold text-[#CBD5E1]"
          style={{ backgroundColor: theme.bgDeep, borderColor: theme.borderColor }}
        >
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
      <div
        className="flex-1 min-w-[155px] p-1.5 flex items-stretch gap-1.5 border-r"
        style={{ borderColor: theme.borderColor }}
      >
        <div
          ref={waveBoxRef}
          onPointerDown={handleWaveScrub}
          className="flex-1 border rounded flex flex-col justify-between overflow-hidden cursor-ns-resize relative"
          style={{ backgroundColor: theme.bgDeep, borderColor: theme.borderColor }}
          title="Drag vertically to morph Basic Shapes, or click the Pen icon to draw your own wavetable"
        >
          <div
            className="h-5 px-2 border-b flex items-center justify-between text-[10px]"
            style={{ backgroundColor: theme.bgPrimary, borderColor: theme.borderColor }}
          >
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
              <line x1={0} y1={38} x2={220} y2={38} stroke={theme.borderColor} strokeWidth={0.8} opacity={0.7} />
              <line x1={110} y1={0} x2={110} y2={76} stroke={theme.borderColor} strokeWidth={0.7} opacity={0.5} />
              <path
                d={wavePath.fillPath}
                fill={osc.enabled ? accent : '#475569'}
                fillOpacity={osc.enabled ? 0.24 : 0.08}
              />
              <path
                d={wavePath.linePath}
                fill="none"
                stroke={osc.enabled ? accent : '#475569'}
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
              className="absolute bottom-1 right-1 w-5 h-5 rounded border text-[#94A3B8] hover:text-white flex items-center justify-center transition-colors"
              style={{ backgroundColor: theme.bgSurface, borderColor: theme.borderColor }}
              title={`Draw custom wavetable for OSC ${oscNum}`}
              aria-label={`Edit custom wavetable for OSC ${oscNum}`}
            >
              <Pencil className="w-3 h-3" />
            </button>
          </div>
        </div>

        {/* Vertical Wavetable Frame Slider + Live Mod Marker */}
        <div
          className="w-3.5 border rounded relative flex flex-col justify-end overflow-hidden cursor-ns-resize"
          style={{
            backgroundColor: theme.bgDeep,
            borderColor: hasWtMod ? theme.modColor : theme.borderColor,
          }}
          data-mod-target={wtTargetId}
          onDragOver={(e) => {
            if (!draggingModSource) return;
            e.preventDefault();
          }}
          onDrop={(e) => {
            if (!draggingModSource) return;
            e.preventDefault();
            onDropModSource(draggingModSource, wtTargetId);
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
            className="w-full transition-all duration-75"
            style={{ height: `${Math.max(4, osc.wtPos * 100)}%`, backgroundColor: accent }}
          />
          <div
            ref={wtModIndicatorRef}
            className="absolute left-0 right-0 h-1 pointer-events-none"
            style={{ backgroundColor: theme.modColor, opacity: 0, boxShadow: `0 0 6px ${theme.modColor}` }}
          />
        </div>
      </div>

      {/* Right Unison, Phase & Warp Controls */}
      <div className="w-[154px] shrink-0 p-1.5 flex flex-col justify-between">
        <div className="grid grid-cols-2 gap-1">
          <div
            className="border rounded px-1.5 py-0.5 flex items-center justify-between text-[10px] font-mono tabular-nums"
            style={{ backgroundColor: theme.bgDeep, borderColor: theme.borderColor }}
          >
            <span
              onPointerDown={(e) =>
                handleDragInt(e, osc.unisonVoices, 1, 8, 12, (v) => onChange({ unisonVoices: v }))
              }
              className="cursor-ns-resize text-[#F1F5F9]"
              title="Unison voices (1v..8v, drag up/down)"
            >
              {osc.unisonVoices}v
            </span>
            <span className="text-[#94A3B8]">{Math.round(osc.unisonDetune * 100)}%</span>
          </div>

          <div
            className="border rounded px-1.5 py-0.5 flex items-center justify-between text-[10px] font-mono tabular-nums"
            style={{ backgroundColor: theme.bgDeep, borderColor: theme.borderColor }}
          >
            <span className="text-[#F1F5F9]">{Math.round(osc.phase * 360)}°</span>
            <span className="text-[#94A3B8]">{Math.round(osc.warpAmount * 100)}%</span>
          </div>
        </div>

        <div className="flex items-center justify-around py-0.5">
          <RotaryKnob
            label="UNISON"
            value={osc.unisonDetune}
            min={0}
            max={1}
            defaultValue={0}
            size={28}
            accentColor={accent}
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
            size={28}
            accentColor={accent}
            formatValue={(v) => `${Math.round(v * 360)}°`}
            onChange={(v) => onChange({ phase: v })}
          />
          <RotaryKnob
            label="WARP"
            value={osc.warpAmount}
            min={0}
            max={1}
            defaultValue={0}
            size={28}
            accentColor={accent}
            formatValue={(v) => `${Math.round(v * 100)}%`}
            onChange={(v) => onChange({ warpAmount: v })}
            modTargetId={`${prefix}.warpAmount` as DompicModTargetId}
            activeMods={mods}
            draggingModSource={draggingModSource}
            onDropModSource={onDropModSource}
            onRemoveMod={onRemoveMod}
          />
        </div>

        <div className="grid grid-cols-2 gap-1">
          <div
            className="h-5 border rounded flex items-center justify-between px-1 text-[9px] font-medium text-[#CBD5E1]"
            style={{ backgroundColor: theme.bgDeep, borderColor: theme.borderColor }}
          >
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
          <div
            className="h-5 border rounded flex items-center justify-center text-[9px] font-mono text-[#94A3B8]"
            style={{ backgroundColor: theme.bgDeep, borderColor: theme.borderColor }}
          >
            {osc.unisonVoices > 1 ? `${osc.unisonVoices} Voices` : 'Mono'}
          </div>
        </div>
      </div>
    </div>
  );
};
