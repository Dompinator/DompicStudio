import React, { useEffect, useRef } from 'react';
import { Piano, Plug, Plus } from 'lucide-react';
import { VstPluginRef } from '../types/daw';

interface AddTrackMenuProps {
  isOpen: boolean;
  onClose: () => void;
  vstLibrary: VstPluginRef[];
  onAddInstrument: () => void;
  onOpenAddVstModal: () => void;
  onAddExistingVst: (plugin: VstPluginRef) => void;
}

export const AddTrackMenu: React.FC<AddTrackMenuProps> = ({
  isOpen,
  onClose,
  vstLibrary,
  onAddInstrument,
  onOpenAddVstModal,
  onAddExistingVst,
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
        <div className="min-w-0">
          <div className="text-sm font-medium text-[#ECEEF2]">Add VST</div>
          <div className="text-xs text-[#8E96A4]">Connect Vital or another .vst3</div>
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
              <button
                key={plugin.id}
                type="button"
                onClick={() => {
                  onAddExistingVst(plugin);
                  onClose();
                }}
                className="w-full px-3 py-2 flex items-center gap-2.5 text-left hover:bg-[#282D38] transition-colors"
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
            ))}
          </div>
        </>
      )}
    </div>
  );
};
