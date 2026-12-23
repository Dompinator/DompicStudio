import {
  CustomWavetableDef,
  DompicWaveParams,
  DompicWavePresetDef,
  normalizeDompicWaveParams,
} from '../types/dompicWave';

export interface DompicLibraryStatus {
  isDesktop: boolean;
  configured: boolean;
  rootPath: string | null;
  presetsDir: string | null;
  wavetablesDir: string | null;
  suggestedParentDir: string;
}

interface TauriInternals {
  invoke: (cmd: string, args?: Record<string, unknown>) => Promise<unknown>;
}

const LS_PRESETS_KEY = 'dompicwave_user_presets_v1';
const LS_WAVETABLES_KEY = 'dompicwave_user_wavetables_v1';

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
