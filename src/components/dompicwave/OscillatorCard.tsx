import React, { useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Pencil, X } from 'lucide-react';
import {
  BUILTIN_WAVETABLES,
  CustomWavetableDef,
  DompicModRoute,
  DompicModSourceId,
  DompicModTargetId,
  DompicOscDest,
  DompicOscParams,
  DompicUnisonStack,
  DompicWarpMode,
  evaluateOscSample,
  getOscWavetableLabel,
} from '../../types/dompicWave';
import { midiToNoteLabel } from '../../audio/pitchDetection';
import { useDompicWaveUi } from './DompicWaveContext';
import { ModSlider } from './ModSlider';
import { RotaryKnob } from './RotaryKnob';

interface OscillatorCardProps {
  index: number;
  osc: DompicOscParams;
  mods: DompicModRoute[];
  userWavetables: CustomWavetableDef[];
  draggingModSource: DompicModSourceId | null;
  onChange: (patch: Partial<DompicOscParams>) => void;
  onRemove?: () => void;
  onOpenWaveEditor: (index: number) => void;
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
  { id: 'fm', label: 'FM Self' },
  { id: 'fmFromOsc2', label: 'FM B' },
  { id: 'fmFromOsc3', label: 'FM C' },
  { id: 'rmFromOsc2', label: 'RM B' },
  { id: 'rmFromOsc3', label: 'RM C' },
  { id: 'bend', label: 'Bend' },
  { id: 'pwm', label: 'PWM' },
];

const UNISON_STACK_OPTIONS: Array<{ id: DompicUnisonStack; label: string; title: string }> = [
  { id: 'normal', label: 'STD', title: 'Normal Unison' },
  { id: 'fifth', label: '5TH', title: 'Fifth Stack (+7 st)' },
  { id: 'octave', label: 'OCT', title: 'Octave Stack (±12 st)' },
  { id: 'power', label: 'PWR', title: 'Power Stack (0/+7/±12 st)' },
  { id: 'chord', label: 'CHD', title: 'Major Chord Stack (0/+4/+7/+12 st)' },
];

async function decodeDroppedAudioToWave(file: File): Promise<number[]> {
  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new AudioCtx();
  try {
    const ab = await file.arrayBuffer();
    const decoded = await ctx.decodeAudioData(ab.slice(0));
    const ch = decoded.getChannelData(0);
    const total = ch.length;
    if (total === 0) return Array(256).fill(0);

    // Find highest-energy segment up to 4096 samples (or full file if shorter)
    const winLen = Math.min(total, 4096);
    let bestStart = 0;
    if (total > winLen) {
      let bestEnergy = -1;
      const step = Math.max(1, Math.floor((total - winLen) / 24));
      for (let s = 0; s <= total - winLen; s += step) {
        let energy = 0;
        for (let i = 0; i < winLen; i += 16) {
          energy += Math.abs(ch[s + i]);
        }
        if (energy > bestEnergy) {
          bestEnergy = energy;
          bestStart = s;
        }
      }
    }

    const outLen = 256;
    const raw: number[] = [];
    let peak = 0.0001;
    for (let i = 0; i < outLen; i++) {
      const fIdx = bestStart + (i / outLen) * (winLen - 1);
      const i0 = Math.floor(fIdx);
      const i1 = Math.min(total - 1, i0 + 1);
      const frac = fIdx - i0;
      const v = ch[i0] * (1 - frac) + ch[i1] * frac;
      raw.push(v);
      const abs = Math.abs(v);
      if (abs > peak) peak = abs;
    }
    return raw.map((v) => Math.max(-1, Math.min(1, v / peak)));
  } finally {
    void ctx.close().catch(() => {});
  }
}

export const OscillatorCard: React.FC<OscillatorCardProps> = ({
  index,
  osc,
  mods,
  userWavetables,
  draggingModSource,
  onChange,
  onRemove,
  onOpenWaveEditor,
  onDropModSource,
  onRemoveMod,
}) => {
  const { theme } = useDompicWaveUi();
  const [isPitchModOver, setIsPitchModOver] = useState(false);
  const [isFileOver, setIsFileOver] = useState(false);
  const [loadingFile, setLoadingFile] = useState(false);
  const oscNum = index + 1;
  const prefix = `osc${oscNum}`;
  const waveBoxRef = useRef<HTMLDivElement>(null);
  const accent = theme.buttonAccent;

  const wtTargetId = `${prefix}.wtPos` as DompicModTargetId;
  const pitchTargetId = `${prefix}.pitchSemis` as DompicModTargetId;
  const pitchMods = mods.filter((m) => m.target === pitchTargetId);
  const hasPitchMod = pitchMods.length > 0;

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
    const opts: Array<{ id: string; name: string; samples?: number[] }> = BUILTIN_WAVETABLES.map((wt) => ({
      id: wt.id,
      name: wt.name,
    }));
    for (const wt of userWavetables) {
      opts.push({ id: wt.id, name: wt.name, samples: wt.samples });
    }
    return opts;
  }, [userWavetables]);

  const isAudioSample = osc.wavetableId === 'audioSample' && Boolean(osc.sampleAssetId);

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
      audioFileName: undefined,
      sampleAssetId: undefined,
      sampleName: undefined,
      samplePeaks: undefined,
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
    if (isAudioSample || (osc.customWave && osc.customWave.length > 0)) return;
    e.preventDefault();
    const startY = e.clientY;
    const startPos = osc.wtPos;
    const onMove = (ev: PointerEvent) => {
      const delta = (startY - ev.clientY) / 90;
      const keepId = BUILTIN_WAVETABLES.some((b) => b.id === osc.wavetableId)
        ? osc.wavetableId
        : 'basic';
      onChange({
        wavetableId: keepId,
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

  const handleFileDragOver = (e: React.DragEvent) => {
    if (e.dataTransfer.types.includes('text/dompic-mod')) return;
    if (e.dataTransfer.types.includes('Files')) {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
      if (!isFileOver) setIsFileOver(true);
    }
  };

  const handleFileDrop = async (e: React.DragEvent) => {
    if (e.dataTransfer.types.includes('text/dompic-mod')) return;
    const file = e.dataTransfer.files?.[0];
    if (!file) return;
    e.preventDefault();
    e.stopPropagation();
    setIsFileOver(false);
    setLoadingFile(true);
    try {
      const samples = await decodeDroppedAudioToWave(file);
      const baseName = file.name.replace(/\.[^.]+$/, '').slice(0, 26) || 'Audio Wave';
      onChange({
        enabled: true,
        wavetableId: 'custom',
        wavetableName: baseName,
        audioFileName: file.name,
        customWave: samples,
      });
    } catch {
      // Ignore unreadable non-audio files
    } finally {
      setLoadingFile(false);
    }
  };

  const destLabel = DEST_OPTIONS.find((d) => d.id === osc.destination)?.label ?? 'FILTER 1';
  const warpLabel = WARP_OPTIONS.find((w) => w.id === osc.warpMode)?.label ?? '---';
  const wtLabel = loadingFile ? 'Decoding...' : getOscWavetableLabel(osc);

  return (
    <div
      onDragOver={handleFileDragOver}
      onDragLeave={() => setIsFileOver(false)}
      onDrop={(e) => void handleFileDrop(e)}
      className={`h-[126px] shrink-0 rounded-md border flex items-stretch overflow-hidden transition-all ${
        osc.enabled ? 'opacity-100' : 'opacity-60'
      }`}
      style={{
        backgroundColor: theme.bgSurface,
        borderColor: isFileOver ? theme.modColor : theme.borderColor,
        boxShadow: isFileOver ? `0 0 0 2px ${theme.modColor}88` : undefined,
      }}
    >
      {/* Left Power + Vertical OSC Label Strip */}
      <div
        className="w-7 shrink-0 border-r flex flex-col items-center justify-between py-2 transition-colors"
        style={{ backgroundColor: theme.bgDeep, borderColor: theme.borderColor }}
      >
        <button
          type="button"
          onClick={() => onChange({ enabled: !osc.enabled })}
          title={`Toggle Oscillator ${oscNum}`}
        >
          <span
            className="block w-3 h-3 rounded-full border transition-colors"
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
        </button>
        <span
          onClick={() => onChange({ enabled: !osc.enabled })}
          className="text-[10px] font-bold tracking-widest text-[#94A3B8] [writing-mode:vertical-rl] rotate-180 select-none cursor-pointer"
        >
          OSC {oscNum}
        </span>
        {onRemove ? (
          <button
            type="button"
            onClick={onRemove}
            className="text-[#64748B] hover:text-[#FCA5A5] p-0.5 rounded"
            title={`Remove Oscillator ${oscNum}`}
            aria-label={`Remove Oscillator ${oscNum}`}
          >
            <X className="w-3 h-3" />
          </button>
        ) : (
          <span className="h-2" />
        )}
      </div>

      {/* Left Pitch / Level / Pan / Destination */}
      <div
        className="w-[118px] shrink-0 p-1.5 flex flex-col justify-between border-r"
        style={{ borderColor: theme.borderColor }}
      >
        <div
          className="border rounded px-1.5 py-0.5 flex items-center justify-between text-[11px] font-mono tabular-nums relative transition-shadow"
          style={{
            backgroundColor: theme.bgDeep,
            borderColor: isPitchModOver || hasPitchMod ? theme.modColor : theme.borderColor,
            boxShadow: isPitchModOver
              ? `0 0 0 2px ${theme.modColor}, 0 0 8px ${theme.modColor}`
              : draggingModSource
              ? `0 0 0 1px ${theme.modColor}`
              : undefined,
          }}
          data-mod-target={pitchTargetId}
          onDragOver={(e) => {
            if (!draggingModSource && !e.dataTransfer.types.includes('text/dompic-mod')) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = 'copy';
            setIsPitchModOver(true);
          }}
          onDragLeave={() => setIsPitchModOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setIsPitchModOver(false);
            const src = (e.dataTransfer.getData('text/dompic-mod') || draggingModSource) as
              | DompicModSourceId
              | '';
            if (src) onDropModSource(src, pitchTargetId);
          }}
          onContextMenu={(e) => {
            if (hasPitchMod) {
              e.preventDefault();
              onRemoveMod(pitchMods[pitchMods.length - 1].id);
            }
          }}
          title="Pitch semitones (-24..+24) · Drag LFO/ENV onto pitch for vibrato (Right-click to clear)"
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
            {isAudioSample && osc.samplePeaks && osc.samplePeaks.length > 0 ? (
              <svg viewBox="0 0 220 76" preserveAspectRatio="none" className="w-full h-full">
                <line x1={0} y1={38} x2={220} y2={38} stroke={theme.borderColor} strokeWidth={0.8} opacity={0.7} />
                {osc.samplePeaks.map((pk, pIdx) => {
                  const barW = 220 / osc.samplePeaks!.length;
                  const hVal = Math.max(2, pk * 56);
                  return (
                    <rect
                      key={pIdx}
                      x={pIdx * barW}
                      y={38 - hVal * 0.5}
                      width={Math.max(1, barW - 0.5)}
                      height={hVal}
                      rx={0.5}
                      fill={osc.enabled ? accent : '#475569'}
                      opacity={0.88}
                    />
                  );
                })}
              </svg>
            ) : (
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
            )}
            {isAudioSample ? (
              <div
                onPointerDown={(e) => e.stopPropagation()}
                className="absolute bottom-1 left-1 flex items-center gap-0.5 px-1 py-0.5 rounded border text-[9px] font-mono text-[#E2E8F0]"
                style={{ backgroundColor: `${theme.bgSurface}EB`, borderColor: theme.borderColor }}
                title="Detected root note of the sample (click arrows to adjust tuning reference)"
              >
                <button
                  type="button"
                  onClick={() =>
                    onChange({
                      sampleRootMidi: Math.max(12, (osc.sampleRootMidi ?? 60) - 1),
                      sampleRootCents: 0,
                    })
                  }
                  className="text-[#94A3B8] hover:text-white"
                  aria-label="Shift root note down"
                >
                  <ChevronLeft className="w-2.5 h-2.5" />
                </button>
                <span className="px-0.5 font-bold" style={{ color: theme.modColor }}>
                  ROOT {midiToNoteLabel(osc.sampleRootMidi ?? 60)}
                </span>
                <button
                  type="button"
                  onClick={() =>
                    onChange({
                      sampleRootMidi: Math.min(108, (osc.sampleRootMidi ?? 60) + 1),
                      sampleRootCents: 0,
                    })
                  }
                  className="text-[#94A3B8] hover:text-white"
                  aria-label="Shift root note up"
                >
                  <ChevronRight className="w-2.5 h-2.5" />
                </button>
              </div>
            ) : (
              <span className="absolute bottom-1 left-1.5 text-[9px] font-mono text-[#64748B]">
                {isFileOver ? 'DROP AUDIO' : '2D · DROP WAV'}
              </span>
            )}
            {isAudioSample ? (
              <button
                type="button"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  onChange({ sampleLoop: !osc.sampleLoop });
                }}
                className="absolute bottom-1 right-1 h-5 px-1.5 rounded border text-[9px] font-bold tracking-wider transition-colors"
                style={{
                  backgroundColor: osc.sampleLoop ? `${accent}30` : theme.bgSurface,
                  borderColor: osc.sampleLoop ? accent : theme.borderColor,
                  color: osc.sampleLoop ? '#FFFFFF' : '#94A3B8',
                }}
                title="Toggle sample loop while key is held"
              >
                LOOP
              </button>
            ) : (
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
            )}
          </div>
        </div>

        {/* Vertical Wavetable Frame Slider (Accepts Macro/LFO/ENV/Rand/Vel drops) */}
        <ModSlider
          orientation="vertical"
          label="WAVETABLE"
          value={osc.wtPos}
          min={0}
          max={1}
          defaultValue={0.5}
          accentColor={accent}
          className="w-3.5 rounded shrink-0"
          formatValue={(v) => `${Math.round(v * 100)}%`}
          onChange={(wtPos) => {
            const keepId = BUILTIN_WAVETABLES.some((b) => b.id === osc.wavetableId)
              ? osc.wavetableId
              : 'basic';
            onChange({
              wavetableId: keepId,
              wtPos,
            });
          }}
          modTargetId={wtTargetId}
          activeMods={mods}
          draggingModSource={draggingModSource}
          onDropModSource={onDropModSource}
          onRemoveMod={onRemoveMod}
        />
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
                handleDragInt(e, osc.unisonVoices, 1, 16, 10, (v) => onChange({ unisonVoices: v }))
              }
              onDoubleClick={() => onChange({ unisonVoices: 1 })}
              className="cursor-ns-resize text-[#F1F5F9]"
              title="Unison voices (1v..16v, drag up/down · Double-click to reset)"
            >
              {osc.unisonVoices}v
            </span>
            <span className="text-[#94A3B8]">{Math.round(osc.unisonDetune * 100)}%</span>
          </div>

          <div
            className="border rounded px-1.5 py-0.5 flex items-center justify-between text-[10px] font-mono tabular-nums"
            style={{ backgroundColor: theme.bgDeep, borderColor: theme.borderColor }}
          >
            <span
              onPointerDown={(e) =>
                handleDragInt(e, Math.round(osc.phaseRand * 100), 0, 100, 2, (v) =>
                  onChange({ phaseRand: Math.max(0, Math.min(1, v / 100)) })
                )
              }
              onDoubleClick={() => onChange({ phaseRand: 1 })}
              className="cursor-ns-resize text-[#F1F5F9]"
              title="Phase Randomization (0–100%, drag up/down · Double-click to reset)"
            >
              R{Math.round(osc.phaseRand * 100)}%
            </span>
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

        {/* Unison Blend (center vs sides balance) */}
        <div className="flex items-center gap-1.5">
          <span className="text-[7.5px] font-bold tracking-wider text-[#64748B] shrink-0 select-none">
            BLD
          </span>
          <ModSlider
            orientation="horizontal"
            label="UNISON BLEND"
            value={osc.unisonBlend ?? 0.75}
            min={0}
            max={1}
            defaultValue={0.75}
            disabled={osc.unisonVoices <= 1}
            accentColor={osc.unisonVoices > 1 ? accent : '#475569'}
            className="flex-1 h-2 rounded-full"
            formatValue={(v) => `${Math.round(v * 100)}%`}
            onChange={(v) => onChange({ unisonBlend: v })}
            modTargetId={`${prefix}.unisonBlend` as DompicModTargetId}
            activeMods={mods}
            draggingModSource={draggingModSource}
            onDropModSource={onDropModSource}
            onRemoveMod={onRemoveMod}
          />
          <span className="text-[8px] font-mono tabular-nums text-[#94A3B8] w-6 text-right shrink-0 select-none">
            {Math.round((osc.unisonBlend ?? 0.75) * 100)}%
          </span>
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
          {(() => {
            const curStack = UNISON_STACK_OPTIONS.find(
              (s) => s.id === (osc.unisonStack ?? 'normal')
            ) ?? UNISON_STACK_OPTIONS[0];
            const cycleStack = () => {
              const idx = UNISON_STACK_OPTIONS.findIndex((s) => s.id === curStack.id);
              const next = UNISON_STACK_OPTIONS[(idx + 1) % UNISON_STACK_OPTIONS.length];
              onChange({ unisonStack: next.id });
            };
            return (
              <button
                type="button"
                onClick={cycleStack}
                onDoubleClick={() => onChange({ unisonStack: 'normal' })}
                className="h-5 border rounded flex items-center justify-center text-[9px] font-mono font-bold tracking-wider select-none hover:brightness-125 transition-colors"
                style={{
                  backgroundColor:
                    curStack.id !== 'normal' ? `${accent}22` : theme.bgDeep,
                  borderColor: curStack.id !== 'normal' ? accent : theme.borderColor,
                  color: curStack.id !== 'normal' ? accent : '#94A3B8',
                }}
                title={`${curStack.title} · Click to cycle · Double-click for Normal`}
              >
                {curStack.label}
              </button>
            );
          })()}
        </div>
      </div>
    </div>
  );
};
