import React, { useRef, useState } from 'react';
import { Upload, Volume2, X, LayoutGrid, Play } from 'lucide-react';
import {
  SAMPLER_BASE_PITCH,
  SAMPLER_PAD_LABELS,
  SamplerPad,
  Track,
  createDefaultSamplerPads,
} from '../types/daw';
import {
  ExplorerAudioItem,
  formatAudioDuration,
  isSupportedAudioFile,
  registerAudioBlob,
} from '../audio/audioStore';

interface SamplerDockProps {
  track: Track;
  externalPadHover?: { trackId: string; padIndex: number } | null;
  onAssignPad: (trackId: string, padIndex: number, item: ExplorerAudioItem) => void;
  onUpdatePad: (trackId: string, padIndex: number, patch: Partial<SamplerPad>) => void;
  onClearPad: (trackId: string, padIndex: number) => void;
  onTriggerPad: (track: Track, pitch: number, velocity: number) => void;
}

function stripAudioExt(name: string): string {
  return name.replace(/\.(mp3|wav|ogg|webm|flac|m4a)$/i, '');
}

const MiniPadWaveform: React.FC<{ peaks: number[]; color: string }> = ({ peaks, color }) => {
  const safePeaks = peaks.length > 0 ? peaks : [0.25, 0.7, 0.45, 0.9, 0.55, 0.3, 0.15];
  const barW = 100 / safePeaks.length;
  return (
    <svg
      viewBox="0 0 100 24"
      preserveAspectRatio="none"
      className="w-full h-5 pointer-events-none opacity-85"
      aria-hidden="true"
    >
      {safePeaks.map((peak, i) => {
        const h = Math.max(2, peak * 20);
        const y = 12 - h / 2;
        return (
          <rect
            key={i}
            x={i * barW + barW * 0.12}
            y={y}
            width={Math.max(0.4, barW * 0.72)}
            height={h}
            rx={0.25}
            fill={color}
          />
        );
      })}
    </svg>
  );
};

export const SamplerDock: React.FC<SamplerDockProps> = ({
  track,
  externalPadHover = null,
  onAssignPad,
  onUpdatePad,
  onClearPad,
  onTriggerPad,
}) => {
  const pads =
    track.samplerPads && track.samplerPads.length === 16
      ? track.samplerPads
      : createDefaultSamplerPads();

  const [selectedPadIndex, setSelectedPadIndex] = useState(0);
  const [nativeHoverIndex, setNativeHoverIndex] = useState<number | null>(null);
  const [flashingPadIndex, setFlashingPadIndex] = useState<number | null>(null);
  const [browseTargetIndex, setBrowseTargetIndex] = useState<number>(0);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const flashTimerRef = useRef<number | null>(null);

  const selectedPad = pads[selectedPadIndex] ?? pads[0];
  const loadedCount = pads.filter((p) => Boolean(p.audioAssetId)).length;

  const flashPad = (padIndex: number) => {
    setFlashingPadIndex(padIndex);
    if (flashTimerRef.current !== null) {
      window.clearTimeout(flashTimerRef.current);
    }
    flashTimerRef.current = window.setTimeout(() => {
      setFlashingPadIndex((cur) => (cur === padIndex ? null : cur));
    }, 150);
  };

  const handlePadHit = (padIndex: number) => {
    setSelectedPadIndex(padIndex);
    const pad = pads[padIndex];
    if (!pad?.audioAssetId) return;
    flashPad(padIndex);
    onTriggerPad(track, SAMPLER_BASE_PITCH + padIndex, 115);
  };

  const handleAssignFile = async (padIndex: number, file: File) => {
    setErrorMsg(null);
    if (!isSupportedAudioFile(file)) {
      setErrorMsg('Use .mp3, .wav, or .ogg audio files for sampler pads.');
      return;
    }
    try {
      const item = await registerAudioBlob(file, file.name, '');
      onAssignPad(track.id, padIndex, item);
      setSelectedPadIndex(padIndex);
      flashPad(padIndex);
    } catch {
      setErrorMsg(`Could not decode "${file.name}".`);
    }
  };

  const openFilePickerForPad = (padIndex: number) => {
    setBrowseTargetIndex(padIndex);
    setSelectedPadIndex(padIndex);
    fileInputRef.current?.click();
  };

  return (
    <div className="h-full flex gap-4 px-4 py-3 overflow-hidden select-none">
      <input
        ref={fileInputRef}
        type="file"
        accept=".mp3,.wav,.ogg,audio/mpeg,audio/wav,audio/ogg"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) {
            void handleAssignFile(browseTargetIndex, file);
          }
          e.currentTarget.value = '';
        }}
      />

      {/* 4x4 Pad Grid (A..P) */}
      <div className="flex-1 min-w-0 h-full grid grid-cols-4 grid-rows-4 gap-2 max-w-[780px]">
        {SAMPLER_PAD_LABELS.map((label, idx) => {
          const pad = pads[idx];
          const hasSound = Boolean(pad?.audioAssetId);
          const isSelected = selectedPadIndex === idx;
          const isExternalHovered =
            externalPadHover?.trackId === track.id && externalPadHover.padIndex === idx;
          const isHovered = isExternalHovered || nativeHoverIndex === idx;
          const isFlashing = flashingPadIndex === idx;

          return (
            <div
              key={label}
              data-sampler-pad-track-id={track.id}
              data-sampler-pad-index={idx}
              data-sampler-pad-label={label}
              onPointerDown={(e) => {
                if (e.button !== 0) return;
                if ((e.target as HTMLElement).closest('button')) return;
                handlePadHit(idx);
              }}
              onDragOver={(e) => {
                if (e.dataTransfer.types.includes('Files')) {
                  e.preventDefault();
                  e.stopPropagation();
                  e.dataTransfer.dropEffect = 'copy';
                  setNativeHoverIndex(idx);
                }
              }}
              onDragLeave={() => {
                if (nativeHoverIndex === idx) setNativeHoverIndex(null);
              }}
              onDrop={(e) => {
                if (!e.dataTransfer.types.includes('Files')) return;
                e.preventDefault();
                e.stopPropagation();
                setNativeHoverIndex(null);
                const file = Array.from(e.dataTransfer.files ?? []).find((f) => isSupportedAudioFile(f));
                if (file) {
                  void handleAssignFile(idx, file);
                } else {
                  setErrorMsg('Drop a supported audio file (.mp3, .wav, .ogg).');
                }
              }}
              className={`group relative rounded-md border px-2 py-1.5 flex flex-col justify-between overflow-hidden transition-all cursor-pointer ${
                isHovered
                  ? 'bg-[#28332F] border-[#4FA686] ring-2 ring-[#4FA686]/55'
                  : isFlashing
                  ? 'border-[#ECEEF2] ring-2 ring-[#ECEEF2]/80 scale-[0.985]'
                  : hasSound
                  ? isSelected
                    ? 'bg-[#232734] border-[#A76FF0]/90'
                    : 'bg-[#1D212B] border-[#343B4B] hover:border-[#4B556B]'
                  : isSelected
                  ? 'bg-[#171A21] border-[#41495A] border-dashed'
                  : 'bg-[#13161C] border-[#262B36] border-dashed hover:border-[#3E4554] hover:bg-[#181C24]'
              }`}
              style={
                isFlashing
                  ? { backgroundColor: `${track.color}44` }
                  : hasSound && isSelected
                  ? { borderColor: track.color }
                  : undefined
              }
              title={
                hasSound
                  ? `Pad ${label}: ${pad.name} — Click to play · Drop another audio file to replace`
                  : `Pad ${label} (empty) — Drag audio file from Explorer or PC`
              }
            >
              {/* Top Row: Pad letter + actions */}
              <div className="flex items-center justify-between gap-1 min-w-0 z-10">
                <span
                  className={`inline-flex items-center justify-center w-5 h-4 rounded-[3px] text-[10px] font-bold font-mono shrink-0 ${
                    hasSound ? 'text-[#111317]' : 'bg-[#222731] text-[#8E96A4]'
                  }`}
                  style={hasSound ? { backgroundColor: track.color } : undefined}
                >
                  {label}
                </span>

                {hasSound ? (
                  <div className="flex items-center gap-0.5">
                    <span className="text-[9.5px] font-mono text-[#7F8899] group-hover:hidden tabular-nums">
                      {formatAudioDuration(pad.durationSec)}
                    </span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onClearPad(track.id, idx);
                      }}
                      className="hidden group-hover:flex w-4 h-4 rounded items-center justify-center text-[#8E96A4] hover:text-[#FCA5A5] hover:bg-[#111317]"
                      title={`Clear Pad ${label}`}
                      aria-label={`Clear Pad ${label}`}
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      openFilePickerForPad(idx);
                    }}
                    className="opacity-0 group-hover:opacity-100 focus:opacity-100 w-4 h-4 rounded flex items-center justify-center text-[#8E96A4] hover:text-[#ECEEF2] hover:bg-[#222731] transition-opacity"
                    title={`Load audio file onto Pad ${label}`}
                    aria-label={`Load audio onto Pad ${label}`}
                  >
                    <Upload className="w-2.5 h-2.5" />
                  </button>
                )}
              </div>

              {/* Center / Bottom: Waveform & sample name or Drop hint */}
              {hasSound ? (
                <div className="min-w-0 flex flex-col gap-0.5 mt-auto">
                  <MiniPadWaveform peaks={pad.peaks} color={track.color} />
                  <span className="text-[10.5px] font-medium text-[#E3E7EE] truncate leading-none">
                    {stripAudioExt(pad.name)}
                  </span>
                </div>
              ) : (
                <div className="text-[10px] text-[#5B6373] truncate text-center my-auto">
                  {isHovered ? `Drop on ${label}` : 'Drop audio'}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Right Inspector Column for Selected Pad */}
      <div className="w-56 shrink-0 bg-[#14171D] border border-[#2B303A] rounded-md p-3 flex flex-col justify-between gap-3 overflow-y-auto daw-scroll">
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <LayoutGrid className="w-4 h-4 shrink-0" style={{ color: track.color }} />
              <span className="text-xs font-semibold text-[#ECEEF2] truncate">
                Pad {selectedPad.id}
              </span>
            </div>
            <span className="text-[10px] font-mono text-[#6B7382] shrink-0">
              {loadedCount}/16 loaded
            </span>
          </div>

          {selectedPad.audioAssetId ? (
            <div className="space-y-2.5">
              <div className="px-2.5 py-2 rounded bg-[#1B1F27] border border-[#2B303A]">
                <p className="text-[11.5px] font-medium text-[#ECEEF2] truncate" title={selectedPad.name}>
                  {selectedPad.name}
                </p>
                <p className="text-[10px] font-mono text-[#8E96A4] mt-0.5">
                  {formatAudioDuration(selectedPad.durationSec)}
                </p>
              </div>

              <label
                className="flex items-center justify-between gap-2 text-[11px] text-[#8E96A4]"
                onDoubleClick={() => onUpdatePad(track.id, selectedPadIndex, { gain: 1 })}
                title="Pad Level (Double-click to reset to 100%)"
              >
                <span className="flex items-center gap-1 shrink-0">
                  <Volume2 className="w-3 h-3" />
                  <span>Level</span>
                </span>
                <input
                  type="range"
                  min={0}
                  max={1.5}
                  step={0.01}
                  value={selectedPad.gain ?? 1}
                  onChange={(e) =>
                    onUpdatePad(track.id, selectedPadIndex, { gain: Number(e.target.value) })
                  }
                  onDoubleClick={(e) => {
                    e.stopPropagation();
                    onUpdatePad(track.id, selectedPadIndex, { gain: 1 });
                  }}
                  className="studio-slider w-24"
                />
                <span className="font-mono text-[10px] text-[#C5CBD6] w-8 text-right tabular-nums">
                  {Math.round((selectedPad.gain ?? 1) * 100)}%
                </span>
              </label>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => handlePadHit(selectedPadIndex)}
                  className="flex-1 h-7 px-2 rounded bg-[#232832] border border-[#343A47] text-[11px] font-medium text-[#ECEEF2] hover:bg-[#2E3543] flex items-center justify-center gap-1 transition-colors"
                >
                  <Play className="w-2.5 h-2.5 fill-current" />
                  <span>Play</span>
                </button>
                <button
                  type="button"
                  onClick={() => openFilePickerForPad(selectedPadIndex)}
                  className="h-7 px-2 rounded bg-[#232832] border border-[#343A47] text-[11px] text-[#C5CBD6] hover:text-white hover:bg-[#2E3543] transition-colors"
                  title="Replace sample file"
                >
                  Replace
                </button>
                <button
                  type="button"
                  onClick={() => onClearPad(track.id, selectedPadIndex)}
                  className="h-7 px-2 rounded bg-[#1B1F27] border border-[#2B303A] text-[11px] text-[#8E96A4] hover:text-[#FCA5A5] hover:border-[#EF4444]/40 transition-colors"
                  title={`Clear Pad ${selectedPad.id}`}
                >
                  Clear
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-2.5">
              <p className="text-[11px] text-[#8E96A4] leading-relaxed">
                Drag an audio file from the left <span className="text-[#C5CBD6]">Files</span> drawer or your PC onto any square <span className="text-[#C5CBD6] font-mono">A–P</span>.
              </p>
              <button
                type="button"
                onClick={() => openFilePickerForPad(selectedPadIndex)}
                className="w-full h-7 px-3 rounded bg-[#232832] border border-[#343A47] text-[11px] font-medium text-[#ECEEF2] hover:bg-[#2E3543] flex items-center justify-center gap-1.5 transition-colors"
              >
                <Upload className="w-3 h-3" />
                <span>Load File on Pad {selectedPad.id}</span>
              </button>
            </div>
          )}

          {errorMsg && (
            <div className="px-2 py-1.5 rounded bg-[#E88D3F]/10 border border-[#E88D3F]/30 text-[10.5px] text-[#F5C58A] flex items-start justify-between gap-1.5">
              <span>{errorMsg}</span>
              <button
                type="button"
                onClick={() => setErrorMsg(null)}
                className="text-[#8E96A4] hover:text-white shrink-0"
              >
                ×
              </button>
            </div>
          )}
        </div>

        <p className="text-[10.5px] text-[#6B7382] leading-snug border-t border-[#222731] pt-2">
          Open the <span className="text-[#C5CBD6] font-medium">MIDI</span> tab to sequence pads <span className="font-mono text-[#C5CBD6]">A–P</span> on the grid.
        </p>
      </div>
    </div>
  );
};
