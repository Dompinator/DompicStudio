import React, { useEffect, useRef } from 'react';
import { AudioWaveform, Drum, LayoutGrid, Piano, Plug, Plus, Waves, X } from 'lucide-react';
import { VstPluginRef } from '../types/daw';
import { isDesktopApp } from '../audio/vstBridge';

interface AddTrackMenuProps {
  isOpen: boolean;
  onClose: () => void;
  vstLibrary: VstPluginRef[];
  onAddInstrument: () => void;
  onAddDompicWave: () => void;
  onAddDompicDrums: () => void;
  onAddSamplerTrack: () => void;
  onAddSoundTrack: () => void;
  onOpenAddVstModal: () => void;
  onAddExistingVst: (plugin: VstPluginRef) => void;
  onRemoveVst: (pluginId: string) => void;
}

export const AddTrackMenu: React.FC<AddTrackMenuProps> = ({
  isOpen,
  onClose,
  vstLibrary,
  onAddInstrument,
  onAddDompicWave,
  onAddDompicDrums,
  onAddSamplerTrack,
  onAddSoundTrack,
  onOpenAddVstModal,
  onAddExistingVst,
  onRemoveVst,
}) => {
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('mousedown', handleClickOutside);
    window.addEventListener('keydown', handleKey);
    return () => {
      window.removeEventListener('mousedown', handleClickOutside);
      window.removeEventListener('keydown', handleKey);
    };
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return (
    <div
      ref={menuRef}
      className="absolute left-2 top-11 z-40 w-64 rounded-lg bg-[#1E222A] border border-[#343A47] shadow-2xl py-1.5"
      role="menu"
      aria-label="Add track"
    >
      <button
        type="button"
        onClick={() => {
          onAddInstrument();
          onClose();
        }}
        className="w-full px-3 py-2.5 flex items-start gap-3 text-left hover:bg-[#282D38] transition-colors"
        role="menuitem"
      >
        <Piano className="w-4 h-4 text-[#E88D3F] mt-0.5 shrink-0" />
        <div className="min-w-0">
          <div className="text-sm font-medium text-[#ECEEF2]">Instrument</div>
          <div className="text-xs text-[#8E96A4]">Playable built-in Piano</div>
        </div>
      </button>

      <button
        type="button"
        onClick={() => {
          onAddDompicWave();
          onClose();
        }}
        className="w-full px-3 py-2.5 flex items-start gap-3 text-left hover:bg-[#282D38] transition-colors"
        role="menuitem"
      >
        <Waves className="w-4 h-4 text-[#EF4444] mt-0.5 shrink-0" />
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-2">
            <span className="text-sm font-medium text-[#ECEEF2]">DompicWAVE</span>
            <span className="text-[10px] font-medium text-[#F87171]">Plugin</span>
          </div>
          <div className="text-xs text-[#8E96A4]">Wavetable synth · 3 Osc, 2 Filters, FX</div>
        </div>
      </button>

      <button
        type="button"
        onClick={() => {
          onAddDompicDrums();
          onClose();
        }}
        className="w-full px-3 py-2.5 flex items-start gap-3 text-left hover:bg-[#282D38] transition-colors"
        role="menuitem"
      >
        <Drum className="w-4 h-4 text-[#F97316] mt-0.5 shrink-0" />
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-2">
            <span className="text-sm font-medium text-[#ECEEF2]">DompicDrums</span>
            <span className="text-[10px] font-medium text-[#F97316]">Plugin</span>
          </div>
          <div className="text-xs text-[#8E96A4]">Real 808, 909, Indie Rock, Dubstep kits</div>
        </div>
      </button>

      <button
        type="button"
        onClick={() => {
          onAddSamplerTrack();
          onClose();
        }}
        className="w-full px-3 py-2.5 flex items-start gap-3 text-left hover:bg-[#282D38] transition-colors"
        role="menuitem"
      >
        <LayoutGrid className="w-4 h-4 text-[#A76FF0] mt-0.5 shrink-0" />
        <div className="min-w-0">
          <div className="text-sm font-medium text-[#ECEEF2]">Sampler</div>
          <div className="text-xs text-[#8E96A4]">4×4 pad grid (A–P) for audio clips</div>
        </div>
      </button>

      <button
        type="button"
        onClick={() => {
          onAddSoundTrack();
          onClose();
        }}
        className="w-full px-3 py-2.5 flex items-start gap-3 text-left hover:bg-[#282D38] transition-colors"
        role="menuitem"
      >
        <AudioWaveform className="w-4 h-4 text-[#4FA686] mt-0.5 shrink-0" />
        <div className="min-w-0">
          <div className="text-sm font-medium text-[#ECEEF2]">Sound Track</div>
          <div className="text-xs text-[#8E96A4]">Record mic or drop .mp3, .wav, .ogg</div>
        </div>
      </button>

      <div className="my-1 border-t border-[#2B303A]" />

      <button
        type="button"
        onClick={() => {
          onOpenAddVstModal();
          onClose();
        }}
        className="w-full px-3 py-2.5 flex items-start gap-3 text-left hover:bg-[#282D38] transition-colors"
        role="menuitem"
      >
        <Plus className="w-4 h-4 text-[#4E8CC7] mt-0.5 shrink-0" />
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-2">
            <span className="text-sm font-medium text-[#ECEEF2]">Add VST</span>
            {!isDesktopApp() && (
              <span className="text-[10px] font-medium text-[#60A5FA]">Windows App</span>
            )}
          </div>
          <div className="text-xs text-[#8E96A4]">
            {isDesktopApp()
              ? 'Connect Vital or another .vst3'
              : 'Download Windows app for .vst3 plugins'}
          </div>
        </div>
      </button>

      {vstLibrary.length > 0 && (
        <>
          <div className="my-1 border-t border-[#2B303A]" />
          <div className="px-3 pt-1.5 pb-1 text-[11px] font-medium text-[#8E96A4]">
            Added VST Plugins
          </div>
          <div className="max-h-48 overflow-y-auto daw-scroll">
            {vstLibrary.map((plugin) => (
              <div
                key={plugin.id}
                className="group flex items-center gap-1 pr-1.5 hover:bg-[#282D38] transition-colors"
              >
                <button
                  type="button"
                  onClick={() => {
                    onAddExistingVst(plugin);
                    onClose();
                  }}
                  className="flex-1 min-w-0 px-3 py-2 flex items-center gap-2.5 text-left"
                  role="menuitem"
                >
                  <Plug className="w-3.5 h-3.5 text-[#4FA686] shrink-0" />
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-medium text-[#ECEEF2] truncate">{plugin.name}</div>
                    <div className="text-[11px] text-[#8E96A4] truncate">
                      {plugin.vendor} · {plugin.format}
                    </div>
                  </div>
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onRemoveVst(plugin.id);
                  }}
                  className="opacity-0 group-hover:opacity-100 focus:opacity-100 w-6 h-6 rounded flex items-center justify-center text-[#8E96A4] hover:text-[#FCA5A5] hover:bg-[#181B21] shrink-0 transition-all"
                  title={`Remove ${plugin.name} from saved VSTs`}
                  aria-label={`Remove ${plugin.name}`}
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
};
