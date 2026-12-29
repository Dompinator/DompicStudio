import React, { useEffect, useMemo, useRef } from 'react';
import { ChevronRight, Plus, Star, X } from 'lucide-react';
import { CatalogPluginItem, getStarredCatalogItems } from '../utils/pluginCatalog';
import { isDesktopApp } from '../audio/vstBridge';
import { renderCatalogPluginIcon } from './MorePluginsModal';

interface AddTrackMenuProps {
  isOpen: boolean;
  onClose: () => void;
  catalog: CatalogPluginItem[];
  starredIds: string[];
  onToggleStar: (id: string) => void;
  onSelectCatalogItem: (item: CatalogPluginItem) => void;
  onOpenMorePlugins: () => void;
  onOpenAddVstModal: () => void;
  onRemoveVst: (pluginId: string) => void;
}

function renderItemIcon(item: CatalogPluginItem) {
  return renderCatalogPluginIcon(item, 'w-4 h-4 mt-0.5 shrink-0');
}

export const AddTrackMenu: React.FC<AddTrackMenuProps> = ({
  isOpen,
  onClose,
  catalog,
  starredIds,
  onToggleStar,
  onSelectCatalogItem,
  onOpenMorePlugins,
  onOpenAddVstModal,
  onRemoveVst,
}) => {
  const menuRef = useRef<HTMLDivElement>(null);

  const starredItems = useMemo(
    () => getStarredCatalogItems(catalog, starredIds),
    [catalog, starredIds]
  );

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
      className="absolute left-2 top-11 z-40 w-72 rounded-lg bg-[#1E222A] border border-[#343A47] shadow-2xl py-1.5"
      role="menu"
      aria-label="Add track"
    >
      {/* Starred / pinned tracks, plugins, and VSTs */}
      {starredItems.length === 0 ? (
        <div className="px-3 py-4 text-center space-y-1">
          <div className="text-xs font-medium text-[#C5CBD6]">No favorites pinned</div>
          <div className="text-[11px] text-[#8E96A4]">
            Open <span className="text-[#ECEEF2] font-medium">More&gt;</span> and press ★ to add items here.
          </div>
        </div>
      ) : (
        <div className="max-h-[360px] overflow-y-auto daw-scroll">
          {starredItems.map((item) => (
            <div
              key={item.id}
              className="group flex items-center gap-0.5 pr-1.5 hover:bg-[#282D38] transition-colors"
            >
              <button
                type="button"
                onClick={() => {
                  onSelectCatalogItem(item);
                  onClose();
                }}
                className="flex-1 min-w-0 px-3 py-2 flex items-start gap-2.5 text-left"
                role="menuitem"
              >
                {renderItemIcon(item)}
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-medium text-[#ECEEF2] truncate">
                      {item.name}
                    </span>
                    {item.badge && item.kind !== 'core' && (
                      <span
                        className="text-[10px] font-medium shrink-0"
                        style={{ color: item.badgeColor || item.accent }}
                      >
                        {item.badge}
                      </span>
                    )}
                    {item.kind === 'core' &&
                      (item.coreId === 'dompicwave' || item.coreId === 'dompicdrums') && (
                        <span
                          className="text-[10px] font-medium shrink-0"
                          style={{ color: item.badgeColor || item.accent }}
                        >
                          Plugin
                        </span>
                      )}
                  </div>
                  <div className="text-[11px] text-[#8E96A4] truncate">
                    {item.description}
                  </div>
                </div>
              </button>

              <div className="flex items-center gap-0.5 shrink-0">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onToggleStar(item.id);
                  }}
                  className="opacity-0 group-hover:opacity-100 focus:opacity-100 w-6 h-6 rounded flex items-center justify-center text-[#FBBF24] hover:bg-[#181B21] transition-all"
                  title={`Unstar ${item.name} to remove from + menu`}
                  aria-label={`Unstar ${item.name}`}
                >
                  <Star className="w-3 h-3 fill-[#FBBF24]" />
                </button>
                {item.kind === 'vst' && item.vst && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onRemoveVst(item.vst!.id);
                    }}
                    className="opacity-0 group-hover:opacity-100 focus:opacity-100 w-6 h-6 rounded flex items-center justify-center text-[#8E96A4] hover:text-[#FCA5A5] hover:bg-[#181B21] transition-all"
                    title={`Remove ${item.name} from saved VSTs`}
                    aria-label={`Remove ${item.name}`}
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="my-1 border-t border-[#2B303A]" />

      {/* Bottom row: Add VST + smaller More> button */}
      <div className="px-2 py-1 flex items-center gap-1.5">
        <button
          type="button"
          onClick={() => {
            onOpenAddVstModal();
            onClose();
          }}
          className="flex-1 min-w-0 px-2 py-1.5 rounded-md flex items-center gap-2 text-left hover:bg-[#282D38] transition-colors"
          role="menuitem"
          title={
            isDesktopApp()
              ? 'Connect Vital or another .vst3'
              : 'Download Windows app for .vst3 plugins'
          }
        >
          <Plus className="w-3.5 h-3.5 text-[#4E8CC7] shrink-0" />
          <div className="min-w-0 flex-1 flex items-center justify-between gap-1.5">
            <span className="text-xs font-medium text-[#ECEEF2] truncate">Add VST</span>
            {!isDesktopApp() && (
              <span className="text-[9.5px] font-medium text-[#60A5FA] shrink-0">Win</span>
            )}
          </div>
        </button>

        <button
          type="button"
          onClick={() => {
            onClose();
            onOpenMorePlugins();
          }}
          className="shrink-0 h-7 px-2.5 rounded-md bg-[#262C38] hover:bg-[#31394A] border border-[#3B4457] hover:border-[#E88D3F]/70 text-[11px] font-semibold text-[#ECEEF2] flex items-center gap-0.5 transition-colors"
          role="menuitem"
          title="Browse all built-in plugins, synths, drum kits, instruments, and VSTs"
        >
          <span>More</span>
          <ChevronRight className="w-3 h-3 text-[#E88D3F]" />
        </button>
      </div>
    </div>
  );
};
