import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Pencil, Save, Sparkles, Trash2, X } from 'lucide-react';
import {
  CustomWavetableDef,
  DompicOscParams,
  evaluateOscSample,
} from '../../types/dompicWave';

interface WavetableEditorModalProps {
  isOpen: boolean;
  oscIndex: 0 | 1 | 2;
  osc: DompicOscParams;
  userWavetables: CustomWavetableDef[];
  onClose: () => void;
  onApplySamples: (samples: number[], wavetableName: string) => void;
  onSaveWavetable: (name: string, samples: number[]) => Promise<void>;
  onDeleteWavetable: (name: string) => Promise<void>;
}

const SAMPLE_COUNT = 128;

function sampleOscToArray(osc: DompicOscParams): number[] {
  const arr: number[] = [];
  for (let i = 0; i < SAMPLE_COUNT; i++) {
    arr.push(evaluateOscSample(osc, i / SAMPLE_COUNT));
  }
  return arr;
}

export const WavetableEditorModal: React.FC<WavetableEditorModalProps> = ({
  isOpen,
  oscIndex,
  osc,
  userWavetables,
  onClose,
  onApplySamples,
  onSaveWavetable,
  onDeleteWavetable,
}) => {
  const [samples, setSamples] = useState<number[]>(() => sampleOscToArray(osc));
  const [waveName, setWaveName] = useState<string>(
    osc.customWave ? osc.wavetableName : `Custom Wave ${oscIndex + 1}`
  );
  const [saving, setSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const lastIdxRef = useRef<{ idx: number; val: number } | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setSamples(sampleOscToArray(osc));
    setWaveName(
      osc.customWave && osc.wavetableName ? osc.wavetableName : `Custom Wave ${oscIndex + 1}`
    );
    setSaveMessage(null);
  }, [isOpen, oscIndex]);

  const svgPath = useMemo(() => {
    const w = 640;
    const h = 220;
    const mid = h / 2;
    const amp = h * 0.44;
    const pts = samples.map((v, i) => {
      const x = (i / (samples.length - 1)) * w;
      const y = mid - v * amp;
      return `${i === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`;
    });
    const line = pts.join(' ');
    const fill = `${line} L ${w} ${mid} L 0 ${mid} Z`;
    return { w, h, mid, line, fill };
  }, [samples]);

  if (!isOpen) return null;

  const paintAt = (rect: DOMRect, clientX: number, clientY: number, isStart: boolean) => {
    const nx = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    const ny = Math.max(-1, Math.min(1, 1 - ((clientY - rect.top) / rect.height) * 2));
    const idx = Math.max(0, Math.min(SAMPLE_COUNT - 1, Math.round(nx * (SAMPLE_COUNT - 1))));

    setSamples((prev) => {
      const next = [...prev];
      const anchor = isStart ? { idx, val: ny } : lastIdxRef.current ?? { idx, val: ny };
      const lo = Math.min(anchor.idx, idx);
      const hi = Math.max(anchor.idx, idx);
      const span = Math.max(1, hi - lo);
      for (let i = lo; i <= hi; i++) {
        const t = lo === hi ? 1 : (i - lo) / span;
        const v = anchor.idx <= idx ? anchor.val + (ny - anchor.val) * t : ny + (anchor.val - ny) * t;
        next[i] = Math.max(-1, Math.min(1, v));
      }
      lastIdxRef.current = { idx, val: ny };
      onApplySamples(next, waveName.trim() || 'Custom Wave');
      return next;
    });
  };

  const handlePointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const svg = e.currentTarget;
    const rect = svg.getBoundingClientRect();
    paintAt(rect, e.clientX, e.clientY, true);

    const onMove = (ev: PointerEvent) => {
      paintAt(rect, ev.clientX, ev.clientY, false);
    };
    const onUp = () => {
      lastIdxRef.current = null;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const applyPresetShape = (kind: 'sine' | 'tri' | 'saw' | 'square' | 'clear') => {
    const next = Array.from({ length: SAMPLE_COUNT }, (_, i) => {
      const p = i / SAMPLE_COUNT;
      switch (kind) {
        case 'sine':
          return Math.sin(p * Math.PI * 2);
        case 'tri':
          return p < 0.25 ? p * 4 : p < 0.75 ? 2 - p * 4 : p * 4 - 4;
        case 'saw':
          return p < 0.5 ? p * 2 : p * 2 - 2;
        case 'square':
          return p < 0.5 ? 0.9 : -0.9;
        case 'clear':
          return 0;
      }
    });
    setSamples(next);
    onApplySamples(next, waveName.trim() || 'Custom Wave');
  };

  const smoothWave = () => {
    const next = samples.map((_, i) => {
      const prev = samples[(i - 1 + SAMPLE_COUNT) % SAMPLE_COUNT];
      const cur = samples[i];
      const nxt = samples[(i + 1) % SAMPLE_COUNT];
      return (prev + cur * 2 + nxt) * 0.25;
    });
    setSamples(next);
    onApplySamples(next, waveName.trim() || 'Custom Wave');
  };

  const normalizeWave = () => {
    const peak = samples.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
    if (peak < 0.01) return;
    const next = samples.map((v) => Math.max(-1, Math.min(1, v / peak)));
    setSamples(next);
    onApplySamples(next, waveName.trim() || 'Custom Wave');
  };

  const handleSave = async () => {
    const clean = waveName.trim() || `Custom Wave ${oscIndex + 1}`;
    setSaving(true);
    try {
      await onSaveWavetable(clean, samples);
      onApplySamples(samples, clean);
      setSaveMessage(`Saved "${clean}"`);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[60] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-[min(780px,95vw)] rounded-xl bg-[#0F172A] border border-[#243552] shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="h-11 px-4 bg-[#0B1220] border-b border-[#1E2D45] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Pencil className="w-4 h-4 text-[#EF4444]" />
            <span className="text-xs font-bold tracking-wider text-[#F1F5F9] uppercase">
              Wavetable Pen Editor · OSC {oscIndex + 1}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-7 h-7 rounded bg-[#152036] border border-[#243552] text-[#94A3B8] hover:text-white flex items-center justify-center"
            aria-label="Close wavetable editor"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 flex flex-col gap-3">
          {/* Quick Shape Seed & Transform Tools */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              {(['sine', 'tri', 'saw', 'square', 'clear'] as const).map((shape) => (
                <button
                  key={shape}
                  type="button"
                  onClick={() => applyPresetShape(shape)}
                  className="h-7 px-2.5 rounded bg-[#152036] border border-[#243552] text-[11px] font-semibold text-[#CBD5E1] hover:border-[#EF4444] hover:text-white capitalize transition-colors"
                >
                  {shape === 'tri' ? 'Triangle' : shape === 'clear' ? 'Zero' : shape}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={smoothWave}
                className="h-7 px-2.5 rounded bg-[#152036] border border-[#243552] text-[11px] font-semibold text-[#CBD5E1] hover:border-[#EF4444] hover:text-white flex items-center gap-1"
              >
                <Sparkles className="w-3 h-3 text-[#EF4444]" />
                <span>Smooth</span>
              </button>
              <button
                type="button"
                onClick={normalizeWave}
                className="h-7 px-2.5 rounded bg-[#152036] border border-[#243552] text-[11px] font-semibold text-[#CBD5E1] hover:border-[#EF4444] hover:text-white"
              >
                Normalize
              </button>
            </div>
          </div>

          {/* Drawing Canvas */}
          <div className="bg-[#090F1D] border border-[#243552] rounded-lg overflow-hidden">
            <svg
              viewBox={`0 0 ${svgPath.w} ${svgPath.h}`}
              onPointerDown={handlePointerDown}
              className="w-full h-[220px] cursor-crosshair touch-none"
            >
              {[0.25, 0.5, 0.75].map((f) => (
                <React.Fragment key={f}>
                  <line
                    x1={f * svgPath.w}
                    y1={0}
                    x2={f * svgPath.w}
                    y2={svgPath.h}
                    stroke="#17243B"
                    strokeWidth={1}
                  />
                  <line
                    x1={0}
                    y1={f * svgPath.h}
                    x2={svgPath.w}
                    y2={f * svgPath.h}
                    stroke={f === 0.5 ? '#263B5F' : '#17243B'}
                    strokeWidth={f === 0.5 ? 1.4 : 1}
                  />
                </React.Fragment>
              ))}
              <path d={svgPath.fill} fill="rgba(239, 68, 68, 0.25)" />
              <path d={svgPath.line} fill="none" stroke="#EF4444" strokeWidth={2.4} />
            </svg>
          </div>

          <p className="text-[11px] text-[#94A3B8]">
            Draw directly across the grid to sculpt your own wavetable cycle. Changes play live immediately.
          </p>

          {/* Save Wavetable Row + Saved Wavetables */}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-1 border-t border-[#1E2D45]">
            <div className="flex items-center gap-2 flex-1 min-w-[240px]">
              <input
                type="text"
                value={waveName}
                onChange={(e) => setWaveName(e.target.value)}
                placeholder="Wavetable name..."
                className="h-8 flex-1 bg-[#090F1D] border border-[#243552] rounded px-2.5 text-xs text-[#F1F5F9] focus:outline-none focus:border-[#EF4444]"
              />
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleSave()}
                className="h-8 px-3 rounded bg-[#EF4444] text-white text-xs font-bold hover:bg-[#DC2626] disabled:opacity-50 flex items-center gap-1.5"
              >
                <Save className="w-3.5 h-3.5" />
                <span>{saving ? 'Saving...' : 'Save Wavetable'}</span>
              </button>
              {saveMessage && (
                <span className="text-[11px] text-[#4ADE80] flex items-center gap-1">
                  <Check className="w-3.5 h-3.5" />
                  {saveMessage}
                </span>
              )}
            </div>

            <button
              type="button"
              onClick={onClose}
              className="h-8 px-4 rounded bg-[#152036] border border-[#243552] text-xs font-semibold text-[#E2E8F0] hover:bg-[#1E2D4A]"
            >
              Done
            </button>
          </div>

          {/* Saved Wavetables Quick Picker */}
          {userWavetables.length > 0 && (
            <div className="pt-2 border-t border-[#1E2D45]">
              <div className="text-[10px] font-bold uppercase tracking-wider text-[#94A3B8] mb-1.5">
                Saved Wavetables
              </div>
              <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto daw-scroll">
                {userWavetables.map((wt) => (
                  <div
                    key={wt.id}
                    className="flex items-center rounded bg-[#152036] border border-[#243552] overflow-hidden"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setSamples(wt.samples);
                        setWaveName(wt.name);
                        onApplySamples(wt.samples, wt.name);
                      }}
                      className="px-2.5 py-1 text-[11px] text-[#E2E8F0] hover:text-white hover:bg-[#1E2D4A]"
                    >
                      {wt.name}
                    </button>
                    <button
                      type="button"
                      onClick={() => void onDeleteWavetable(wt.name)}
                      className="px-1.5 py-1 text-[#64748B] hover:text-[#FCA5A5] border-l border-[#243552]"
                      title={`Delete ${wt.name}`}
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
