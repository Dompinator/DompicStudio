import React, { useEffect, useState } from 'react';
import { X, RefreshCw, Cpu, CheckCircle2, Download } from 'lucide-react';
import { HostHealthStatus, VST_HOST_URL, isDesktopApp } from '../audio/vstBridge';

const WINDOWS_INSTALLER_URL =
  'https://github.com/Dompinator/DompicStudio/releases/latest/download/DompicSTUDIO-Setup.exe';

interface VstHostModalProps {
  isOpen: boolean;
  onClose: () => void;
  hostStatus: HostHealthStatus;
  onRetryConnection: () => Promise<void>;
}

export const VstHostModal: React.FC<VstHostModalProps> = ({
  isOpen,
  onClose,
  hostStatus,
  onRetryConnection,
}) => {
  const [checking, setChecking] = useState(false);
  const desktop = isDesktopApp();

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const handleCheck = async () => {
    setChecking(true);
    await onRetryConnection();
    setChecking(false);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="w-full max-w-lg rounded-lg bg-[#181B21] border border-[#2B303A] shadow-2xl overflow-hidden"
        role="dialog"
        aria-modal="true"
        aria-labelledby="vst-host-title"
      >
        <div className="px-5 py-4 border-b border-[#2B303A] flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <Cpu className="w-4 h-4 text-[#E88D3F]" />
            <h2 id="vst-host-title" className="text-base font-semibold text-[#ECEEF2]">
              Windows VST3 Host
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 flex items-center justify-center rounded-md text-[#8E96A4] hover:text-[#ECEEF2] hover:bg-[#232832] transition-colors"
            aria-label="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 text-sm">
          {/* Current Status */}
          <div className="flex items-center justify-between gap-3 rounded-md bg-[#111317] border border-[#2B303A] px-3.5 py-3">
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-xs font-medium text-[#ECEEF2]">
                {hostStatus.connected ? (
                  <CheckCircle2 className="w-4 h-4 text-[#4FA686] shrink-0" />
                ) : (
                  <Cpu className="w-4 h-4 text-[#E88D3F] shrink-0" />
                )}
                <span>
                  {hostStatus.connected
                    ? 'Native VST3 Host Connected'
                    : desktop
                      ? 'VST3 Host Not Connected'
                      : 'Web Version — VST3 Requires Windows App'}
                </span>
              </div>
              <p className="text-[11px] font-mono text-[#8E96A4] mt-1 truncate">
                {hostStatus.connected
                  ? `${hostStatus.audioDevice || 'Windows Audio'} · ${hostStatus.sampleRate || 48000} Hz`
                  : desktop
                    ? VST_HOST_URL
                    : 'All built-in instruments, DompicWAVE & FX run in your browser'}
              </p>
            </div>
            {desktop ? (
              <button
                type="button"
                onClick={() => void handleCheck()}
                disabled={checking}
                className="h-8 px-3 rounded-md bg-[#232832] border border-[#343A47] text-xs font-medium text-[#ECEEF2] hover:bg-[#2C3240] disabled:opacity-50 flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${checking ? 'animate-spin' : ''}`} />
                <span>Retry</span>
              </button>
            ) : (
              <a
                href={WINDOWS_INSTALLER_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="h-8 px-3 rounded-md bg-[#E88D3F] text-[#111317] text-xs font-semibold hover:bg-[#F09B52] flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Download .exe</span>
              </a>
            )}
          </div>

          <div className="space-y-2 text-xs text-[#A7B0C0] leading-relaxed">
            <p className="font-medium text-[#ECEEF2]">Web vs. Windows Desktop App</p>
            <p>
              The web version includes every built-in instrument, <span className="text-[#ECEEF2]">DompicWAVE</span>, <span className="text-[#ECEEF2]">DompicDrums</span>, all audio effects, MIDI/audio editing, recording, and export. Projects save locally in your browser (IndexedDB), and you can export or import <span className="font-mono text-[#ECEEF2]">.dsp</span> files anytime.
            </p>
            <p>
              Download the Windows app to load external <span className="font-mono text-[#ECEEF2]">.vst3</span> plugins (like Vital), save projects straight to a PC folder, and manage local preset/wavetable folders.
            </p>
          </div>

          <p className="text-xs text-[#8E96A4] border-t border-[#2B303A] pt-3">
            Tip: You can also use <span className="text-[#ECEEF2]">Web MIDI Out</span> in Chrome/Edge with <span className="text-[#ECEEF2]">loopMIDI</span> to send notes to standalone synths, or click <span className="text-[#ECEEF2]">Export MIDI</span> to save a <span className="font-mono">.mid</span> file.
          </p>
        </div>

        <div className="px-5 py-3 border-t border-[#2B303A] flex items-center justify-end gap-2">
          {!desktop && (
            <a
              href={WINDOWS_INSTALLER_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="h-8 px-3.5 rounded-md bg-[#232832] border border-[#343A47] text-xs font-medium text-[#ECEEF2] hover:bg-[#2C3240] flex items-center gap-1.5 transition-colors"
            >
              <Download className="w-3.5 h-3.5 text-[#E88D3F]" />
              <span>Download Windows (.exe)</span>
            </a>
          )}
          <button
            type="button"
            onClick={onClose}
            className="h-8 px-4 rounded-md bg-[#E88D3F] text-[#111317] text-xs font-semibold hover:bg-[#F09B52] transition-colors"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
