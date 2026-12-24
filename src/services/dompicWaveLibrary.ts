import {
  CustomWavetableDef,
  DEFAULT_DOMPIC_THEME,
  DompicWaveParams,
  DompicWavePresetDef,
  DompicWaveTheme,
  normalizeDompicWaveParams,
} from '../types/dompicWave';
import {
  TrackFxParams,
  TrackFxPresetDef,
  normalizeTrackFxParams,
} from '../types/trackFx';
import { buildDompicWaveStandaloneHtml } from './dompicWaveStandaloneHtml';

export interface DompicLibraryStatus {
  isDesktop: boolean;
  configured: boolean;
  rootPath: string | null;
  presetsDir: string | null;
  wavetablesDir: string | null;
  standaloneDir: string | null;
  effectsDir: string | null;
  projectsDir?: string | null;
  suggestedParentDir: string;
}

interface TauriInternals {
  invoke: (cmd: string, args?: Record<string, unknown>) => Promise<unknown>;
}

const LS_PRESETS_KEY = 'dompicwave_user_presets_v1';
const LS_WAVETABLES_KEY = 'dompicwave_user_wavetables_v1';
const LS_TRACK_FX_KEY = 'dompicstudio_track_fx_presets_v1';

const LS_THEME_KEY = 'dompicwave_theme_v1';

function getTauriInvoke(): TauriInternals['invoke'] | null {
  const tauri = (window as unknown as { __TAURI_INTERNALS__?: TauriInternals })
    .__TAURI_INTERNALS__;
  return tauri?.invoke ?? null;
}

export function isTauriDesktopApp(): boolean {
  return getTauriInvoke() !== null;
}

export async function getDompicLibraryStatus(): Promise<DompicLibraryStatus> {
  const invoke = getTauriInvoke();
  if (!invoke) {
    return {
      isDesktop: false,
      configured: true,
      rootPath: null,
      presetsDir: null,
      wavetablesDir: null,
      standaloneDir: null,
      effectsDir: null,
      projectsDir: null,
      suggestedParentDir: '',
    };
  }
  return (await invoke('dompic_get_library_status')) as DompicLibraryStatus;
}

export async function pickDompicFolderOnPc(): Promise<string | null> {
  const invoke = getTauriInvoke();
  if (!invoke) return null;
  const res = (await invoke('dompic_pick_folder')) as string | null;
  return res || null;
}

export async function setDompicLibraryRoot(folderPath: string): Promise<DompicLibraryStatus> {
  const invoke = getTauriInvoke();
  if (!invoke) {
    return {
      isDesktop: false,
      configured: true,
      rootPath: null,
      presetsDir: null,
      wavetablesDir: null,
      standaloneDir: null,
      effectsDir: null,
      projectsDir: null,
      suggestedParentDir: '',
    };
  }
  return (await invoke('dompic_set_library_root', { folderPath })) as DompicLibraryStatus;
}

export async function listUserWavePresets(): Promise<DompicWavePresetDef[]> {
  const invoke = getTauriInvoke();
  if (invoke) {
    try {
      const rawList = (await invoke('dompic_list_wave_presets')) as string[];
      const parsed: DompicWavePresetDef[] = [];
      for (const raw of rawList) {
        try {
          const obj = JSON.parse(raw) as Partial<DompicWaveParams> & {
            name?: string;
            params?: Partial<DompicWaveParams>;
          };
          const paramsObj = obj.params ? normalizeDompicWaveParams(obj.params) : normalizeDompicWaveParams(obj);
          const name = (obj.name || paramsObj.presetName || 'Custom Preset').trim();
          paramsObj.presetName = name;
          parsed.push({ name, params: paramsObj, source: 'user' });
        } catch {
          // Ignore malformed preset json
        }
      }
      return parsed.sort((a, b) => a.name.localeCompare(b.name));
    } catch {
      return [];
    }
  }

  try {
    const raw = localStorage.getItem(LS_PRESETS_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw) as Array<{ name: string; params: Partial<DompicWaveParams> }>;
    return arr
      .map((item) => ({
        name: item.name,
        params: normalizeDompicWaveParams({ ...item.params, presetName: item.name }),
        source: 'user' as const,
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
  } catch {
    return [];
  }
}

export async function saveUserWavePreset(name: string, params: DompicWaveParams): Promise<void> {
  const cleanName = name.trim() || 'Custom Preset';
  const payload = normalizeDompicWaveParams({ ...params, presetName: cleanName });
  const invoke = getTauriInvoke();
  if (invoke) {
    await invoke('dompic_save_wave_preset', {
      name: cleanName,
      jsonContent: JSON.stringify(payload, null, 2),
    });
    return;
  }

  const existing = await listUserWavePresets();
  const filtered = existing.filter((p) => p.name.toLowerCase() !== cleanName.toLowerCase());
  filtered.push({ name: cleanName, params: payload, source: 'user' });
  localStorage.setItem(
    LS_PRESETS_KEY,
    JSON.stringify(filtered.map((p) => ({ name: p.name, params: p.params })))
  );
}

export async function deleteUserWavePreset(name: string): Promise<void> {
  const invoke = getTauriInvoke();
  if (invoke) {
    await invoke('dompic_delete_wave_preset', { name });
    return;
  }
  const existing = await listUserWavePresets();
  const filtered = existing.filter((p) => p.name.toLowerCase() !== name.trim().toLowerCase());
  localStorage.setItem(
    LS_PRESETS_KEY,
    JSON.stringify(filtered.map((p) => ({ name: p.name, params: p.params })))
  );
}

export async function listUserWavetables(): Promise<CustomWavetableDef[]> {
  const invoke = getTauriInvoke();
  if (invoke) {
    try {
      const rawList = (await invoke('dompic_list_wave_wavetables')) as string[];
      const parsed: CustomWavetableDef[] = [];
      for (const raw of rawList) {
        try {
          const obj = JSON.parse(raw) as Partial<CustomWavetableDef>;
          if (obj.name && Array.isArray(obj.samples) && obj.samples.length >= 16) {
            parsed.push({
              id: obj.id || `wt_${obj.name}`,
              name: obj.name,
              samples: obj.samples.map((s) => Math.max(-1, Math.min(1, Number(s) || 0))),
              createdAt: obj.createdAt,
            });
          }
        } catch {
          // Ignore malformed file
        }
      }
      return parsed.sort((a, b) => a.name.localeCompare(b.name));
    } catch {
      return [];
    }
  }

  try {
    const raw = localStorage.getItem(LS_WAVETABLES_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw) as CustomWavetableDef[];
    return Array.isArray(arr) ? arr.sort((a, b) => a.name.localeCompare(b.name)) : [];
  } catch {
    return [];
  }
}

export async function saveUserWavetable(def: CustomWavetableDef): Promise<void> {
  const cleanName = def.name.trim() || 'Custom Wave';
  const payload: CustomWavetableDef = {
    ...def,
    name: cleanName,
    id: `wt_${cleanName.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`,
    createdAt: def.createdAt ?? new Date().toISOString(),
  };

  const invoke = getTauriInvoke();
  if (invoke) {
    await invoke('dompic_save_wave_wavetable', {
      name: cleanName,
      jsonContent: JSON.stringify(payload, null, 2),
    });
    return;
  }

  const existing = await listUserWavetables();
  const filtered = existing.filter((w) => w.name.toLowerCase() !== cleanName.toLowerCase());
  filtered.push(payload);
  localStorage.setItem(LS_WAVETABLES_KEY, JSON.stringify(filtered));
}

export async function deleteUserWavetable(name: string): Promise<void> {
  const invoke = getTauriInvoke();
  if (invoke) {
    await invoke('dompic_delete_wave_wavetable', { name });
    return;
  }
  const existing = await listUserWavetables();
  const filtered = existing.filter((w) => w.name.toLowerCase() !== name.trim().toLowerCase());
  localStorage.setItem(LS_WAVETABLES_KEY, JSON.stringify(filtered));
}

export async function listUserTrackFxPresets(): Promise<TrackFxPresetDef[]> {
  const invoke = getTauriInvoke();
  if (invoke) {
    try {
      const rawList = (await invoke('dompic_list_track_fx_presets')) as string[];
      const parsed: TrackFxPresetDef[] = [];
      for (const raw of rawList) {
        try {
          const obj = JSON.parse(raw) as Partial<TrackFxParams> & {
            name?: string;
            fx?: Partial<TrackFxParams>;
          };
          const fxObj = obj.fx ? normalizeTrackFxParams(obj.fx) : normalizeTrackFxParams(obj);
          const name = (obj.name || 'Custom FX Chain').trim();
          parsed.push({ name, fx: fxObj, source: 'user' });
        } catch {
          // Ignore malformed preset file
        }
      }
      return parsed.sort((a, b) => a.name.localeCompare(b.name));
    } catch {
      return [];
    }
  }

  try {
    const raw = localStorage.getItem(LS_TRACK_FX_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw) as Array<{ name: string; fx: Partial<TrackFxParams> }>;
    return arr
      .map((item) => ({
        name: item.name,
        fx: normalizeTrackFxParams(item.fx),
        source: 'user' as const,
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
  } catch {
    return [];
  }
}

export async function saveUserTrackFxPreset(name: string, fx: TrackFxParams): Promise<void> {
  const cleanName = name.trim() || 'Custom FX Chain';
  const normalized = normalizeTrackFxParams(fx);
  const payload = { name: cleanName, fx: normalized };
  const invoke = getTauriInvoke();
  if (invoke) {
    await invoke('dompic_save_track_fx_preset', {
      name: cleanName,
      jsonContent: JSON.stringify(payload, null, 2),
    });
    return;
  }

  const existing = await listUserTrackFxPresets();
  const filtered = existing.filter((p) => p.name.toLowerCase() !== cleanName.toLowerCase());
  filtered.push({ name: cleanName, fx: normalized, source: 'user' });
  localStorage.setItem(
    LS_TRACK_FX_KEY,
    JSON.stringify(filtered.map((p) => ({ name: p.name, fx: p.fx })))
  );
}

export async function deleteUserTrackFxPreset(name: string): Promise<void> {
  const invoke = getTauriInvoke();
  if (invoke) {
    await invoke('dompic_delete_track_fx_preset', { name });
    return;
  }
  const existing = await listUserTrackFxPresets();
  const filtered = existing.filter((p) => p.name.toLowerCase() !== name.trim().toLowerCase());
  localStorage.setItem(
    LS_TRACK_FX_KEY,
    JSON.stringify(filtered.map((p) => ({ name: p.name, fx: p.fx })))
  );
}

export async function loadDompicWaveTheme(): Promise<DompicWaveTheme> {
  const invoke = getTauriInvoke();
  if (invoke) {
    try {
      const raw = (await invoke('dompic_load_wave_theme')) as string | null;
      if (raw) {
        return { ...DEFAULT_DOMPIC_THEME, ...(JSON.parse(raw) as Partial<DompicWaveTheme>) };
      }
    } catch {
      // Fallback below
    }
  }
  try {
    const raw = localStorage.getItem(LS_THEME_KEY);
    if (raw) {
      return { ...DEFAULT_DOMPIC_THEME, ...(JSON.parse(raw) as Partial<DompicWaveTheme>) };
    }
  } catch {
    // Ignore malformed local theme
  }
  return { ...DEFAULT_DOMPIC_THEME };
}

export async function saveDompicWaveTheme(theme: DompicWaveTheme): Promise<void> {
  const clean: DompicWaveTheme = { ...DEFAULT_DOMPIC_THEME, ...theme };
  localStorage.setItem(LS_THEME_KEY, JSON.stringify(clean));
  const invoke = getTauriInvoke();
  if (invoke) {
    try {
      await invoke('dompic_save_wave_theme', {
        jsonContent: JSON.stringify(clean, null, 2),
      });
    } catch {
      // Saved in localStorage already
    }
  }
}

export const DOMPICWAVE_VST3_DOWNLOAD_URL =
  'https://github.com/Dompinator/DompicStudio/releases/latest/download/DompicWAVE-VST3.zip';

export interface StandaloneExportResult {
  desktopSaved: boolean;
  standaloneDir?: string;
  htmlPath?: string;
  patchPath?: string;
  nativeCopied?: string[];
}

export async function exportDompicWaveStandalone(
  params: DompicWaveParams,
  theme: DompicWaveTheme
): Promise<StandaloneExportResult> {
  const cleanName = (params.presetName || 'DompicWAVE').trim() || 'DompicWAVE';
  const normalized = normalizeDompicWaveParams({ ...params, presetName: cleanName });
  const presetJson = JSON.stringify(normalized, null, 2);
  const standaloneHtml = buildDompicWaveStandaloneHtml(normalized, theme);

  const invoke = getTauriInvoke();
  if (invoke) {
    const res = (await invoke('dompic_export_standalone', {
      name: cleanName,
      presetJson,
      standaloneHtml,
    })) as {
      standaloneDir: string;
      htmlPath: string;
      patchPath: string;
      nativeCopied?: string[];
    };
    return {
      desktopSaved: true,
      standaloneDir: res.standaloneDir,
      htmlPath: res.htmlPath,
      patchPath: res.patchPath,
      nativeCopied: res.nativeCopied ?? [],
    };
  }

  // Web mode: trigger offline Standalone HTML app + .dompicwave patch downloads
  const safeSlug = cleanName.replace(/[\\/:*?"<>|]+/g, '_');
  const dlHtml = document.createElement('a');
  dlHtml.href = URL.createObjectURL(new Blob([standaloneHtml], { type: 'text/html' }));
  dlHtml.download = `${safeSlug} - DompicWAVE Standalone.html`;
  dlHtml.click();
  setTimeout(() => URL.revokeObjectURL(dlHtml.href), 5000);

  const dlPatch = document.createElement('a');
  dlPatch.href = URL.createObjectURL(new Blob([presetJson], { type: 'application/json' }));
  dlPatch.download = `${safeSlug}.dompicwave`;
  setTimeout(() => {
    dlPatch.click();
    setTimeout(() => URL.revokeObjectURL(dlPatch.href), 5000);
  }, 250);

  return { desktopSaved: false };
}
