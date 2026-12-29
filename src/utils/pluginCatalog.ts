import { VstPluginRef } from '../types/daw';
import { MINI_PLUGIN_DEFS, MiniPluginDef, MiniPluginId } from '../types/miniPlugins';

export type PluginCatalogCategory = 'core' | 'plugins' | 'vst';

export type CoreTrackPluginId =
  | 'instrument'
  | 'dompicwave'
  | 'dompicdrums'
  | 'sampler'
  | 'soundtrack';

export interface CatalogPluginItem {
  id: string;
  kind: 'core' | 'plugin' | 'vst';
  category: PluginCatalogCategory;
  name: string;
  badge?: string;
  badgeColor?: string;
  subcategory: string;
  description: string;
  accent: string;
  searchText: string;
  coreId?: CoreTrackPluginId;
  pluginId?: MiniPluginId;
  pluginDef?: MiniPluginDef;
  vst?: VstPluginRef;
}

export const STARRED_PLUGINS_STORAGE_KEY = 'dompicstudio_starred_plugins_v1';

export const DEFAULT_STARRED_PLUGIN_IDS: string[] = [
  'core:instrument',
  'core:dompicwave',
  'core:dompicdrums',
  'core:sampler',
  'core:soundtrack',
];

export function loadStarredPluginIds(): string[] {
  try {
    const raw = window.localStorage.getItem(STARRED_PLUGINS_STORAGE_KEY);
    if (raw === null) return [...DEFAULT_STARRED_PLUGIN_IDS];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [...DEFAULT_STARRED_PLUGIN_IDS];
    return Array.from(new Set(parsed.filter((v): v is string => typeof v === 'string' && v.length > 0)));
  } catch {
    return [...DEFAULT_STARRED_PLUGIN_IDS];
  }
}

export function saveStarredPluginIds(ids: string[]): void {
  try {
    window.localStorage.setItem(STARRED_PLUGINS_STORAGE_KEY, JSON.stringify(ids));
  } catch {
    // Ignore storage quota errors
  }
}

export function buildPluginCatalog(vstLibrary: VstPluginRef[]): CatalogPluginItem[] {
  const coreItems: CatalogPluginItem[] = [
    {
      id: 'core:instrument',
      kind: 'core',
      category: 'core',
      name: 'Instrument',
      badge: 'Track',
      badgeColor: '#E88D3F',
      subcategory: 'Core Track',
      description: 'Playable built-in Piano & multi-instrument rack',
      accent: '#E88D3F',
      searchText: 'instrument piano keys melody core track',
      coreId: 'instrument',
    },
    {
      id: 'core:dompicwave',
      kind: 'core',
      category: 'core',
      name: 'DompicWAVE',
      badge: 'Plugin',
      badgeColor: '#F87171',
      subcategory: 'Flagship Synth',
      description: 'Wavetable synth · 3 Osc, 2 Filters, LFOs & FX',
      accent: '#EF4444',
      searchText: 'dompicwave wave wavetable synth plugin osc filter fx',
      coreId: 'dompicwave',
    },
    {
      id: 'core:dompicdrums',
      kind: 'core',
      category: 'core',
      name: 'DompicDrums',
      badge: 'Plugin',
      badgeColor: '#F97316',
      subcategory: 'Drum Machine',
      description: 'Real 808, 909, Indie Rock, Dubstep drum kits',
      accent: '#F97316',
      searchText: 'dompicdrums drums kit 808 909 indie rock dubstep plugin',
      coreId: 'dompicdrums',
    },
    {
      id: 'core:sampler',
      kind: 'core',
      category: 'core',
      name: 'Sampler',
      badge: 'Track',
      badgeColor: '#A76FF0',
      subcategory: 'Core Track',
      description: '4×4 pad grid (A–P) for audio clips & one-shots',
      accent: '#A76FF0',
      searchText: 'sampler pad grid audio clips chops one shot core',
      coreId: 'sampler',
    },
    {
      id: 'core:soundtrack',
      kind: 'core',
      category: 'core',
      name: 'Sound Track',
      badge: 'Track',
      badgeColor: '#4FA686',
      subcategory: 'Core Track',
      description: 'Record mic or drop .mp3, .wav, .ogg audio files',
      accent: '#4FA686',
      searchText: 'sound track audio mic record vocal wav mp3 ogg core',
      coreId: 'soundtrack',
    },
  ];

  const standalonePluginItems: CatalogPluginItem[] = MINI_PLUGIN_DEFS.map((def) => ({
    id: `plugin:${def.id}`,
    kind: 'plugin',
    category: 'plugins',
    name: def.name,
    badge: def.badge,
    badgeColor: def.accent,
    subcategory: `${def.category} Plugin`,
    description: def.tagline,
    accent: def.accent,
    searchText: `${def.name} ${def.category} ${def.badge} ${def.tagline} plugin synth`.toLowerCase(),
    pluginId: def.id,
    pluginDef: def,
  }));

  const vstItems: CatalogPluginItem[] = vstLibrary.map((plugin) => ({
    id: `vst:${plugin.id}`,
    kind: 'vst',
    category: 'vst',
    name: plugin.name,
    badge: plugin.format,
    badgeColor: '#60A5FA',
    subcategory: plugin.vendor || 'Custom VST',
    description: `${plugin.vendor || 'Custom'} · ${plugin.format} plugin`,
    accent: '#4E8CC7',
    searchText: `${plugin.name} ${plugin.vendor} ${plugin.format} vst vst3 custom plugin`.toLowerCase(),
    vst: plugin,
  }));

  return [...coreItems, ...standalonePluginItems, ...vstItems];
}

export function getStarredCatalogItems(
  catalog: CatalogPluginItem[],
  starredIds: string[]
): CatalogPluginItem[] {
  const byId = new Map(catalog.map((item) => [item.id, item]));
  const result: CatalogPluginItem[] = [];
  for (const id of starredIds) {
    const found = byId.get(id);
    if (found) result.push(found);
  }
  return result;
}
