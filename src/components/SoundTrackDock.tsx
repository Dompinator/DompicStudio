import React, { useEffect, useRef, useState } from 'react';
import {
  Mic,
  Square,
  Upload,
  Play,
  Trash2,
  AudioWaveform,
  RefreshCw,
  Wand2,
} from 'lucide-react';
import { AudioClip, Track, TrackAutoTuneConfig } from '../types/daw';
import {
  ExplorerAudioItem,
  formatAudioDuration,
  isSupportedAudioFile,
  registerAudioBlob,
} from '../audio/audioStore';
import { audioEngine } from '../audio/audioEngine';
import { isDesktopApp } from '../audio/vstBridge';
import { NOTE_NAMES, POPULAR_SCALES, ScaleId } from '../utils/music';

interface SoundTrackDockProps {
  track: Track;
  bpm: number;
  playheadBeat: number;
  onAddRecordedClip: (trackId: string, item: ExplorerAudioItem, startBeat: number) => void;
  onDeleteAudioClip: (trackId: string, clipId: string) => void;
  onUpdateAutoTune?: (trackId: string, patch: Partial<TrackAutoTuneConfig>) => void;
}

export const SoundTrackDock: React.FC<SoundTrackDockProps> = ({
  track,
  playheadBeat,
  onAddRecordedClip,
  onDeleteAudioClip,
  onUpdateAutoTune,
}) => {
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>('');
  const [isRecording, setIsRecording] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [level, setLevel] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [previewingClipId, setPreviewingClipId] = useState<string | null>(null);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const startBeatRef = useRef<number>(0);
  const timerRef = useRef<number | null>(null);
  const rafRef = useRef<number | null>(null);
  const analyserCtxRef = useRef<AudioContext | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const loadDevices = async () => {
    try {
      if (!navigator.mediaDevices?.enumerateDevices) return;
      const list = await navigator.mediaDevices.enumerateDevices();
      const inputs = list.filter((d) => d.kind === 'audioinput');
      setDevices(inputs);
      if (!selectedDeviceId && inputs[0]?.deviceId) {
        setSelectedDeviceId(inputs[0].deviceId);
      }
    } catch {
      // Ignore permission errors before first capture
    }
  };

  useEffect(() => {
    void loadDevices();
    return () => {
      cleanupRecording();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const cleanupRecording = () => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (analyserCtxRef.current) {
      void analyserCtxRef.current.close().catch(() => {});
      analyserCtxRef.current = null;
    }
    setLevel(0);
  };

  const handleStartRecording = async () => {
    setError(null);
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setError('Microphone recording is not supported in this environment.');
      return;
    }

    try {
      const constraints: MediaStreamConstraints = {
        audio: selectedDeviceId ? { deviceId: { exact: selectedDeviceId } } : true,
      };
      const stream = await navigator.mediaDevices.getUserMedia(constraints);
      streamRef.current = stream;
      void loadDevices();

      // Live input level meter
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const meterCtx = new AudioCtx();
      analyserCtxRef.current = meterCtx;
      const source = meterCtx.createMediaStreamSource(stream);
      const analyser = meterCtx.createAnalyser();
      analyser.fftSize = 256;
      source.connect(analyser);
      const data = new Uint8Array(analyser.frequencyBinCount);

      const tickMeter = () => {
        analyser.getByteTimeDomainData(data);
        let sum = 0;
        for (let i = 0; i < data.length; i++) {
          const v = (data[i] - 128) / 128;
          sum += v * v;
        }
        const rms = Math.sqrt(sum / data.length);
        setLevel(Math.min(1, rms * 3.8));
        rafRef.current = window.requestAnimationFrame(tickMeter);
      };
      rafRef.current = window.requestAnimationFrame(tickMeter);

      const preferredTypes = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/webm'];
      const mimeType = preferredTypes.find((t) => MediaRecorder.isTypeSupported(t));
      const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);

      chunksRef.current = [];
      startBeatRef.current = Math.max(0, Math.round(playheadBeat));
      const startedAt = Date.now();
      setElapsedSec(0);

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          chunksRef.current.push(ev.data);
        }
      };

      recorder.onstop = () => {
        const blob = new Blob(chunksRef.current, { type: recorder.mimeType || 'audio/webm' });
        const recordedAtBeat = startBeatRef.current;
        const clipName = `Mic Recording ${new Date().toLocaleTimeString([], {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
        })}`;
        cleanupRecording();
        setIsRecording(false);
        setElapsedSec(0);

        if (blob.size > 0) {
          void registerAudioBlob(blob, clipName, 'Recordings')
            .then((item) => {
              onAddRecordedClip(track.id, item, recordedAtBeat);
            })
            .catch(() => {
              setError('Could not decode recorded microphone audio.');
            });
        }
      };

      mediaRecorderRef.current = recorder;
      recorder.start(120);
      setIsRecording(true);
      timerRef.current = window.setInterval(() => {
        setElapsedSec((Date.now() - startedAt) / 1000);
      }, 100);
    } catch (err) {
      cleanupRecording();
      setIsRecording(false);
      setError(
        err instanceof Error
          ? err.message
          : 'Microphone access denied. Please allow microphone permission.'
      );
    }
  };

  const handleStopRecording = () => {
    const rec = mediaRecorderRef.current;
    if (rec && rec.state !== 'inactive') {
      rec.stop();
    } else {
      cleanupRecording();
      setIsRecording(false);
    }
  };

  const handleImportFile = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setError(null);
    const file = fileList[0];
    if (!isSupportedAudioFile(file)) {
      setError('Supported formats: .mp3, .wav, and .ogg');
      return;
    }
    try {
      const item = await registerAudioBlob(file, file.name, '');
      onAddRecordedClip(track.id, item, Math.max(0, Math.round(playheadBeat)));
    } catch {
      setError(`Could not decode "${file.name}".`);
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handlePreviewClip = async (clip: AudioClip) => {
    if (previewingClipId === clip.id) {
      audioEngine.stopPreview();
      setPreviewingClipId(null);
      return;
    }
    setPreviewingClipId(clip.id);
    const ok = await audioEngine.previewAudioAsset(clip.audioAssetId, () => {
      setPreviewingClipId((cur) => (cur === clip.id ? null : cur));
    });
    if (!ok) {
      setPreviewingClipId(null);
      setError(`Audio file for "${clip.name}" is missing from local storage.`);
    }
  };

  const audioClips = track.audioClips ?? [];

  return (
    <div className="h-full flex flex-col gap-3 px-4 py-3 overflow-y-auto daw-scroll">
      <input
        ref={fileInputRef}
        type="file"
        accept=".mp3,.wav,.ogg,audio/mpeg,audio/wav,audio/ogg"
        className="hidden"
        onChange={(e) => void handleImportFile(e.target.files)}
      />

      {/* Header & Recorder Controls */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#2B303A] pb-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-9 h-9 rounded-md bg-[#232832] border border-[#343A47] flex items-center justify-center shrink-0">
            <AudioWaveform className="w-4.5 h-4.5 text-[#4FA686]" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="text-sm font-semibold text-[#ECEEF2] truncate">{track.name}</span>
              <span className="text-xs text-[#8E96A4]">Sound Track</span>
            </div>
            <p className="text-[11px] text-[#8E96A4] mt-0.5">
              Record from your mic or drop <span className="text-[#C5CBD6]">.mp3</span>,{' '}
              <span className="text-[#C5CBD6]">.wav</span>, or <span className="text-[#C5CBD6]">.ogg</span> clips onto this track.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {/* Mic input picker */}
          <div className="flex items-center gap-1">
            <select
              value={selectedDeviceId}
              onChange={(e) => setSelectedDeviceId(e.target.value)}
              disabled={isRecording}
              className="h-8 bg-[#111317] border border-[#2B303A] rounded-md px-2 text-xs text-[#ECEEF2] max-w-[180px] focus:outline-none focus:border-[#E86BB8] disabled:opacity-50"
              aria-label="Microphone input"
            >
              {devices.length === 0 ? (
                <option value="">Default Microphone</option>
              ) : (
                devices.map((d, idx) => (
                  <option key={d.deviceId || idx} value={d.deviceId}>
                    {d.label || `Microphone ${idx + 1}`}
                  </option>
                ))
              )}
            </select>
            <button
              type="button"
              onClick={() => void loadDevices()}
              className="w-8 h-8 rounded-md bg-[#111317] border border-[#2B303A] text-[#8E96A4] hover:text-[#ECEEF2] flex items-center justify-center"
              title="Refresh microphones"
            >
              <RefreshCw className="w-3.5 h-3.5" />
            </button>
          </div>

          <button
            type="button"
            onClick={() => (isRecording ? handleStopRecording() : void handleStartRecording())}
            className={`h-8 px-3.5 rounded-md text-xs font-semibold flex items-center gap-1.5 transition-all whitespace-nowrap ${
              isRecording
                ? 'bg-[#DC2626] text-white hover:bg-[#EF4444]'
                : 'bg-gradient-to-r from-[#E86BB8] to-[#A76FF0] text-white hover:brightness-110'
            }`}
          >
            {isRecording ? (
              <>
                <Square className="w-3 h-3 fill-current" />
                <span className="font-mono tabular-nums">Stop {elapsedSec.toFixed(1)}s</span>
              </>
            ) : (
              <>
                <Mic className="w-3.5 h-3.5" />
                <span>Record Mic</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={isRecording}
            className="h-8 px-3 rounded-md bg-[#232832] border border-[#343A47] text-xs font-medium text-[#ECEEF2] hover:bg-[#2E3543] disabled:opacity-50 flex items-center gap-1.5 whitespace-nowrap"
          >
            <Upload className="w-3.5 h-3.5 text-[#4FA686]" />
            <span>Import Audio</span>
          </button>
        </div>
      </div>

      {/* Live Mic Input Level Meter */}
      <div className="flex items-center gap-3">
        <span className="text-[11px] font-medium text-[#8E96A4] w-16 shrink-0">
          {isRecording ? (
            <span className="text-[#FCA5A5] flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-[#EF4444] animate-pulse" />
              Live
            </span>
          ) : (
            'Input'
          )}
        </span>
        <div className="flex-1 h-2.5 rounded-full bg-[#111317] border border-[#2B303A] overflow-hidden">
          <div
            className="h-full transition-[width] duration-75 rounded-full"
            style={{
              width: `${Math.round(level * 100)}%`,
              background:
                level > 0.85
                  ? '#EF4444'
                  : 'linear-gradient(90deg, #4FA686 0%, #E88D3F 72%, #E86BB8 100%)',
            }}
          />
        </div>
      </div>

      {error && (
        <div className="text-xs text-[#FCA5A5] bg-[#DC2626]/15 border border-[#EF4444]/40 rounded-md px-3 py-2">
          {error}
        </div>
      )}

      {/* AutoTune (Key-Quantized Pitch Correction) */}
      {(() => {
        const at: TrackAutoTuneConfig = track.autoTune ?? {
          enabled: false,
          root: null,
          scaleId: null,
          retuneSpeed: 0.75,
        };
        const hasKey = at.root !== null && at.scaleId !== null;
        return (
          <div className="px-3.5 py-2.5 rounded-md bg-[#13161C] border border-[#2B303A] flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <button
                type="button"
                onClick={() => {
                  if (!onUpdateAutoTune) return;
                  if (!at.enabled && !hasKey) {
                    onUpdateAutoTune(track.id, { enabled: true, root: 0, scaleId: 'major' });
                    return;
                  }
                  onUpdateAutoTune(track.id, { enabled: !at.enabled });
                }}
                className={`h-7 px-2.5 rounded-md text-[11px] font-semibold border flex items-center gap-1.5 transition-colors shrink-0 ${
                  at.enabled
                    ? 'bg-gradient-to-r from-[#E86BB8] to-[#A76FF0] border-[#D88CE8] text-white shadow-[0_0_10px_rgba(167,111,240,0.35)]'
                    : 'bg-[#1D2129] border-[#2E3440] text-[#C5CBD6] hover:text-[#ECEEF2]'
                }`}
                aria-pressed={at.enabled}
                title="Toggle AutoTune pitch correction for this Sound Track"
              >
                <Wand2 className="w-3.5 h-3.5" />
                <span>AutoTune {at.enabled ? 'ON' : 'OFF'}</span>
              </button>
              <span className="text-[11px] text-[#8E96A4] hidden sm:inline">
                Key-locked pitch correction
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <select
                value={at.root === null ? '' : String(at.root)}
                onChange={(e) => {
                  if (!onUpdateAutoTune) return;
                  const val = e.target.value;
                  if (val === '') {
                    onUpdateAutoTune(track.id, { root: null, enabled: false });
                  } else {
                    onUpdateAutoTune(track.id, {
                      root: Number(val),
                      scaleId: at.scaleId ?? 'major',
                      enabled: true,
                    });
                  }
                }}
                className="h-7 bg-[#111317] border border-[#2B303A] rounded px-2 text-[11px] text-[#ECEEF2] font-mono focus:outline-none focus:border-[#A76FF0]"
                aria-label="AutoTune root key"
              >
                <option value="">Key…</option>
                {NOTE_NAMES.map((name, idx) => (
                  <option key={name} value={idx}>
                    {name}
                  </option>
                ))}
              </select>

              <select
                value={at.scaleId ?? ''}
                onChange={(e) => {
                  if (!onUpdateAutoTune) return;
                  const val = e.target.value as ScaleId | '';
                  if (val === '') {
                    onUpdateAutoTune(track.id, { scaleId: null, enabled: false });
                  } else {
                    onUpdateAutoTune(track.id, {
                      scaleId: val,
                      root: at.root ?? 0,
                      enabled: true,
                    });
                  }
                }}
                className="h-7 bg-[#111317] border border-[#2B303A] rounded px-2 text-[11px] text-[#ECEEF2] focus:outline-none focus:border-[#A76FF0] max-w-[160px]"
                aria-label="AutoTune scale"
              >
                <option value="">Scale…</option>
                {POPULAR_SCALES.map((scale) => (
                  <option key={scale.id} value={scale.id}>
                    {scale.name}
                  </option>
                ))}
              </select>

              <div
                className="flex items-center gap-1.5 pl-1"
                onDoubleClick={() => onUpdateAutoTune?.(track.id, { retuneSpeed: 0.5 })}
              >
                <span className="text-[10.5px] text-[#8E96A4] whitespace-nowrap">Retune</span>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={at.retuneSpeed}
                  onChange={(e) =>
                    onUpdateAutoTune?.(track.id, { retuneSpeed: Number(e.target.value) })
                  }
                  onDoubleClick={(e) => {
                    e.stopPropagation();
                    onUpdateAutoTune?.(track.id, { retuneSpeed: 0.5 });
                  }}
                  className="studio-slider w-20"
                  aria-label="AutoTune retune speed"
                  title={`Retune Speed: ${Math.round(at.retuneSpeed * 100)}% (Double-click to reset)`}
                />
                <span className="text-[10.5px] font-mono text-[#C5CBD6] tabular-nums w-8 text-right">
                  {Math.round(at.retuneSpeed * 100)}%
                </span>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Clips on this Sound Track */}
      <div className="space-y-1.5">
        <div className="text-[11px] font-medium text-[#8E96A4]">
          Audio Clips on Track ({audioClips.length})
        </div>
        {audioClips.length === 0 ? (
          <div className="px-4 py-6 rounded-md border border-dashed border-[#2B303A] bg-[#14171D] text-center text-xs text-[#6B7382]">
            No audio clips yet. Hit <span className="text-[#ECEEF2] font-medium">Record Mic</span> or click{' '}
            <span className="text-[#ECEEF2] font-medium">Import Audio</span>
            {isDesktopApp() ? ', or drag a sound from the left File Explorer.' : '.'}
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
            {audioClips.map((clip) => {
              const isPreviewing = previewingClipId === clip.id;
              return (
                <div
                  key={clip.id}
                  className="px-3 py-2 rounded-md bg-[#111317] border border-[#2B303A] flex items-center gap-2.5"
                >
                  <button
                    type="button"
                    onClick={() => void handlePreviewClip(clip)}
                    className={`w-6 h-6 rounded flex items-center justify-center shrink-0 transition-colors ${
                      isPreviewing
                        ? 'bg-[#E86BB8] text-[#111317]'
                        : 'bg-[#1E222A] text-[#C5CBD6] hover:text-white'
                    }`}
                    aria-label={isPreviewing ? `Stop ${clip.name}` : `Play ${clip.name}`}
                  >
                    {isPreviewing ? (
                      <Square className="w-2.5 h-2.5 fill-current" />
                    ) : (
                      <Play className="w-2.5 h-2.5 fill-current ml-0.5" />
                    )}
                  </button>
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-medium text-[#ECEEF2] truncate">{clip.name}</div>
                    <div className="text-[10.5px] font-mono text-[#6B7382] tabular-nums">
                      Bar {(clip.startBeat / 4 + 1).toFixed(1)} · {formatAudioDuration(clip.durationSec)}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onDeleteAudioClip(track.id, clip.id)}
                    className="w-6 h-6 rounded flex items-center justify-center text-[#8E96A4] hover:text-[#FCA5A5] hover:bg-[#1E222A] shrink-0"
                    title="Delete audio clip"
                    aria-label={`Delete ${clip.name}`}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
