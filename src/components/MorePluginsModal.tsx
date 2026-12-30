import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AudioWaveform,
  Dices,
  Drum,
  Gamepad2,
  Guitar,
  Layers,
  LayoutGrid,
  Piano,
  Plug,
  Plus,
  Search,
  Shuffle,
  Sparkles,
  Star,
  Waves,
  X,
} from 'lucide-react';
import { CatalogPluginItem, PluginCatalogCategory } from '../utils/pluginCatalog';
import { isDesktopApp } from '../audio/vstBridge';

type FilterTab = 'all' | 'starred' | PluginCatalogCategory;

interface MorePluginsModalProps {
  isOpen: boolean;
  onClose: () => void;
  catalog: CatalogPluginItem[];
  starredIds: string[];
  onToggleStar: (id: string) => void;
  onSelectPlugin: (item: CatalogPluginItem) => void;
  onOpenAddVstModal: () => void;
  onRemoveVst: (pluginId: string) => void;
}

export function renderCatalogPluginIcon(item: CatalogPluginItem, className = 'w-4 h-4 shrink-0') {
  if (item.kind === 'core') {
    switch (item.coreId) {
      case 'instrument':
        return <Piano className={className} style={{ color: item.accent }} />;
      case 'dompicwave':
        return <Waves className={className} style={{ color: item.accent }} />;
      case 'dompicdrums':
        return <Drum className={className} style={{ color: item.accent }} />;
      case 'sampler':
        return <LayoutGrid className={className} style={{ color: item.accent }} />;
      case 'soundtrack':
        return <AudioWaveform className={className} style={{ color: item.accent }} />;
    }
  }
  if (item.kind === 'plugin') {
    switch (item.pluginId) {
      case '3xosc':
        return <Layers className={className} style={{ color: item.accent }} />;
      case 'retro':
        return <Gamepad2 className={className} style={{ color: item.accent }} />;
      case 'pluck':
        return <Guitar className={className} style={{ color: item.accent }} />;
      case 'autogun':
        return <Dices className={className} style={{ color: item.accent }} />;
    }
  }
  return <Plug className={className} style={{ color: item.accent }} />;
}

export const MorePluginsModal: React.FC<MorePluginsModalProps> = ({
  isOpen,
  onClose,
  catalog,
  starredIds,
  onToggleStar,
  onSelectPlugin,
  onOpenAddVstModal,
  onRemoveVst,
}) => {
  const [search, setSearch] = useState('');
  const [tab, setTab] = useState<FilterTab>('all');
  const searchInputRef = useRef<HTMLInputElement>(null);

  const starredSet = useMemo(() => new Set(starredIds), [starredIds]);

  useEffect(() => {
    if (!isOpen) return;
    setSearch('');
    const focusId = window.setTimeout(() => searchInputRef.current?.focus(), 20);
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => {
      window.clearTimeout(focusId);
      window.removeEventListener('keydown', handleKey);
    };
  }, [isOpen, onClose]);

  const counts = useMemo(() => {
    let starred = 0;
    let core = 0;
    let plugins = 0;
    let vst = 0;
    for (const item of catalog) {
      if (starredSet.has(item.id)) starred++;
      if (item.category === 'core') core++;
      else if (item.category === 'plugins') plugins++;
      else if (item.category === 'vst') vst++;
    }
    return { all: catalog.length, starred, core, plugins, vst };
  }, [catalog, starredSet]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return catalog.filter((item) => {
      if (tab === 'starred' && !starredSet.has(item.id)) return false;
      if (tab !== 'all' && tab !== 'starred' && item.category !== tab) return false;
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        item.subcategory.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q) ||
        item.searchText.includes(q)
      );
    });
  }, [catalog, search, tab, starredSet]);

  const handleRandom = () => {
    const pool = filtered.length > 0 ? filtered : catalog;
    if (pool.length === 0) return;
    const pick = pool[Math.floor(Math.random() * pool.length)];
    onSelectPlugin(pick);
    onClose();
  };

  if (!isOpen) return null;

  const tabs: Array<{ id: FilterTab; label: string; count: number }> = [
    { id: 'all', label: 'All', count: counts.all },
    { id: 'starred', label: 'Starred', count: counts.starred },
    { id: 'core', label: 'Core Tracks', count: counts.core },
    { id: 'plugins', label: 'Built-in Plugins', count: counts.plugins },
    { id: 'vst', label: 'Custom VST3', count: counts.vst },
  ];

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="More plugins and tracks"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[920px] h-[82vh] rounded-xl bg-[#161A22] border border-[#323846] shadow-2xl flex flex-col overflow-hidden"
      >
        {/* Top Bar (matches Add Effect modal) */}
        <div className="shrink-0 px-3.5 py-2.5 bg-[#1B2029] border-b border-[#2B303A] flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-2 shrink-0">
            <Sparkles className="w-4 h-4 text-[#E88D3F]" />
            <span className="text-xs font-semibold text-[#ECEEF2]">
              More Plugins &amp; Tracks
            </span>
            <span className="text-[10px] font-mono tabular-nums text-[#8E96A4]">
              · {filtered.length} / {catalog.length}
            </span>
          </div>

          <div className="relative flex-1 min-w-[200px] max-w-sm">
            <Search className="w-3.5 h-3.5 text-[#8E96A4] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              ref={searchInputRef}
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search tracks, built-in plugins, custom VST3s..."
              className="w-full h-7 pl-8 pr-7 rounded bg-[#111317] border border-[#2B303A] focus:border-[#4E8CC7] text-[11px] text-[#ECEEF2] placeholder-[#64748B] focus:outline-none"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-[#8E96A4] hover:text-[#ECEEF2]"
                title="Clear search"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={handleRandom}
              className="h-7 px-2.5 rounded bg-[#111317] hover:bg-[#232834] border border-[#2B303A] hover:border-[#E86BB8]/60 text-[11px] font-medium text-[#ECEEF2] flex items-center gap-1.5 transition-colors"
              title="Pick a random plugin or track from the current list"
            >
              <Shuffle className="w-3 h-3 text-[#E86BB8]" />
              <span>Random</span>
            </button>

            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenAddVstModal();
              }}
              className="h-7 px-2.5 rounded bg-[#232834] hover:bg-[#2C3342] border border-[#353C4B] text-[11px] font-medium text-[#ECEEF2] flex items-center gap-1 transition-colors"
              title={
                isDesktopApp()
                  ? 'Add a .vst3 plugin from your PC'
                  : 'Download Windows app to load .vst3 plugins'
              }
            >
              <Plus className="w-3 h-3 text-[#4E8CC7]" />
              <span>Add VST</span>
            </button>

            <button
              type="button"
              onClick={onClose}
              className="w-7 h-7 rounded flex items-center justify-center text-[#8E96A4] hover:text-[#ECEEF2] hover:bg-[#232834] transition-colors"
              title="Close (Esc)"
              aria-label="Close"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Category Filter Tabs */}
        <div className="shrink-0 px-3.5 py-2 bg-[#141820] border-b border-[#252A34] flex items-center gap-1 overflow-x-auto daw-scroll">
          {tabs.map((t) => {
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`px-2.5 py-1 rounded text-[11px] font-medium whitespace-nowrap flex items-center gap-1.5 transition-colors border ${
                  active
                    ? 'bg-[#252B37] text-[#ECEEF2] border-[#3E4758]'
                    : 'bg-transparent text-[#8E96A4] border-transparent hover:text-[#ECEEF2] hover:bg-[#1E232D]'
                }`}
              >
                {t.id === 'starred' && (
                  <Star
                    className={`w-3 h-3 ${
                      active ? 'text-[#FBBF24] fill-[#FBBF24]' : 'text-[#FBBF24]/70'
                    }`}
                  />
                )}
                <span>{t.label}</span>
                <span className="text-[10px] font-mono tabular-nums text-[#64748B]">
                  {t.count}
                </span>
              </button>
            );
          })}
        </div>

        {/* Catalog Grid */}
        <div className="flex-1 min-h-0 overflow-y-auto daw-scroll p-3">
          {filtered.length === 0 ? (
            <div className="py-16 text-center space-y-3">
              <div className="text-xs text-[#8E96A4]">
                {tab === 'starred' && !search
                  ? 'No plugins are starred yet. Click the ★ icon on any card to show it in the + menu.'
                  : tab === 'vst' && counts.vst === 0
                    ? 'No custom VST3 plugins added yet.'
                    : `No matching plugins found for "${search}".`}
              </div>
              {tab === 'vst' && counts.vst === 0 && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenAddVstModal();
                  }}
                  className="h-7 px-3 rounded bg-[#232834] hover:bg-[#2C3342] border border-[#353C4B] text-[11px] font-medium text-[#ECEEF2] inline-flex items-center gap-1.5"
                >
                  <Plus className="w-3 h-3 text-[#4E8CC7]" />
                  <span>Add VST Plugin</span>
                </button>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
              {filtered.map((item) => {
                const isStarred = starredSet.has(item.id);
                return (
                  <div
                    key={item.id}
                    onClick={() => {
                      onSelectPlugin(item);
                      onClose();
                    }}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        onSelectPlugin(item);
                        onClose();
                      }
                    }}
                    className="group relative text-left p-2.5 rounded-lg bg-[#111317] hover:bg-[#1C212B] border border-[#262B36] hover:border-[#4E8CC7]/70 flex flex-col gap-1.5 cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#4E8CC7]"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0 flex items-center gap-2">
                        <div
                          className="w-7 h-7 rounded flex items-center justify-center shrink-0 border border-[#2A303C]"
                          style={{ backgroundColor: `${item.accent}18` }}
                        >
                          {renderCatalogPluginIcon(item, 'w-3.5 h-3.5 shrink-0')}
                        </div>
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-[#ECEEF2] truncate leading-tight">
                            {item.name}
                          </div>
                          <div className="flex items-center gap-1.5 mt-0.5">
                            <span
                              className="text-[9.5px] font-medium leading-none"
                              style={{ color: item.badgeColor || item.accent }}
                            >
                              {item.badge || item.subcategory}
                            </span>
                            {item.subcategory && item.badge && item.subcategory !== item.badge && (
                              <span className="text-[9.5px] text-[#64748B] truncate leading-none">
                                · {item.subcategory}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-0.5 shrink-0">
                        {item.kind === 'vst' && item.vst && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onRemoveVst(item.vst!.id);
                            }}
                            className="opacity-0 group-hover:opacity-100 focus:opacity-100 w-6 h-6 rounded flex items-center justify-center text-[#64748B] hover:text-[#FCA5A5] hover:bg-[#161A22] transition-all"
                            title={`Remove ${item.name} from saved VSTs`}
                            aria-label={`Remove ${item.name}`}
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onToggleStar(item.id);
                          }}
                          className={`w-6 h-6 rounded flex items-center justify-center transition-colors ${
                            isStarred
                              ? 'text-[#FBBF24] hover:bg-[#FBBF24]/15'
                              : 'text-[#565E6E] hover:text-[#FBBF24] hover:bg-[#232834]'
                          }`}
                          title={
                            isStarred
                              ? `Unstar "${item.name}" to hide it from the + menu`
                              : `Star "${item.name}" to show it in the + menu`
                          }
                          aria-label={isStarred ? `Unstar ${item.name}` : `Star ${item.name}`}
                        >
                          <Star className={`w-3.5 h-3.5 ${isStarred ? 'fill-[#FBBF24]' : ''}`} />
                        </button>
                      </div>
                    </div>

                    <div className="text-[10.5px] text-[#8E96A4] truncate pl-9">
                      {item.description}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Footer tip */}
        <div className="shrink-0 px-3.5 py-2 bg-[#141820] border-t border-[#252A34] flex items-center justify-between gap-2 text-[10.5px] text-[#6B7382]">
          <span>Click any track or plugin to add it · Click ★ to show or hide it in the + menu</span>
          <span className="font-mono text-[#8E96A4] shrink-0">
            {counts.starred} starred in +
          </span>
        </div>
      </div>
    </div>
  );
};
