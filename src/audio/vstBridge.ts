export const VST_HOST_URL = 'http://127.0.0.1:47321';

export interface HostHealthStatus {
  connected: boolean;
  hostVersion?: string;
  sampleRate?: number;
  audioDevice?: string;
  platform?: string;
}

export interface ScannedVstPlugin {
  name: string;
  vendor: string;
  path: string;
  category: string;
}

async function fetchJson<T>(endpoint: string, options?: RequestInit, timeoutMs = 1500): Promise<T | null> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${VST_HOST_URL}${endpoint}`, {
      ...options,
      headers: {
        'Content-Type': 'application/json',
        ...(options?.headers ?? {}),
      },
      signal: controller.signal,
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  } finally {
    window.clearTimeout(timer);
  }
}

export interface LoadedVstTrack {
  trackId: string;
  name: string;
  path: string;
  editorOpen: boolean;
}

export interface LoadPluginResult {
  ok: boolean;
  pluginName?: string;
  error?: string;
}

export const vstBridge = {
  async checkHealth(): Promise<HostHealthStatus> {
    const data = await fetchJson<{ version: string; sampleRate: number; audioDevice: string; platform: string }>(
      '/api/health',
      { method: 'GET' },
      1500
    );
    if (!data) return { connected: false };
    return {
      connected: true,
      hostVersion: data.version,
      sampleRate: data.sampleRate,
      audioDevice: data.audioDevice,
      platform: data.platform,
    };
  },

  async scanPlugins(): Promise<ScannedVstPlugin[] | null> {
    const data = await fetchJson<{ plugins: ScannedVstPlugin[] }>('/api/plugins/scan', { method: 'POST' }, 45000);
    return data?.plugins ?? null;
  },

  async getLoadedTracks(): Promise<LoadedVstTrack[]> {
    const data = await fetchJson<{ tracks: LoadedVstTrack[] }>('/api/tracks', { method: 'GET' }, 1500);
    return data?.tracks ?? [];
  },

  async loadPlugin(trackId: string, path: string): Promise<LoadPluginResult> {
    const res = await fetchJson<{ ok: boolean; pluginName?: string; error?: string }>(
      '/api/track/load-plugin',
      {
        method: 'POST',
        body: JSON.stringify({ trackId, path }),
      },
      22000
    );
    if (!res) {
      return { ok: false, error: 'Could not reach VST3 host or load timed out.' };
    }
    return {
      ok: Boolean(res.ok),
      pluginName: res.pluginName,
      error: res.error,
    };
  },

  async removePlugin(trackId: string): Promise<boolean> {
    const res = await fetchJson<{ ok: boolean }>('/api/track/remove-plugin', {
      method: 'POST',
      body: JSON.stringify({ trackId }),
    });
    return Boolean(res?.ok);
  },

  async clearAllPlugins(): Promise<boolean> {
    const res = await fetchJson<{ ok: boolean }>('/api/tracks/clear', { method: 'POST' }, 4000);
    return Boolean(res?.ok);
  },

  async openPluginEditor(trackId: string): Promise<boolean> {
    const res = await fetchJson<{ ok: boolean }>(
      '/api/track/open-editor',
      {
        method: 'POST',
        body: JSON.stringify({ trackId }),
      },
      6000
    );
    return Boolean(res?.ok);
  },

  async closePluginEditor(trackId: string): Promise<boolean> {
    const res = await fetchJson<{ ok: boolean }>(
      '/api/track/close-editor',
      {
        method: 'POST',
        body: JSON.stringify({ trackId }),
      },
      4000
    );
    return Boolean(res?.ok);
  },

  async syncEmbeddedEditor(
    trackId: string,
    x: number,
    y: number,
    width: number,
    height: number,
    visible: boolean
  ): Promise<boolean> {
    const res = await fetchJson<{ ok: boolean }>(
      '/api/track/embed-editor',
      {
        method: 'POST',
        body: JSON.stringify({
          trackId,
          x: Math.round(x),
          y: Math.round(y),
          width: Math.round(width),
          height: Math.round(height),
          visible,
        }),
      },
      5000
    );
    return Boolean(res?.ok);
  },

  async hideAllEditors(): Promise<void> {
    await fetchJson('/api/track/hide-editors', { method: 'POST' }, 600);
  },

  async panicTrack(trackId: string): Promise<void> {
    await fetchJson(
      '/api/track/panic',
      {
        method: 'POST',
        body: JSON.stringify({ trackId }),
      },
      500
    );
  },

  async panicAll(): Promise<void> {
    await fetchJson('/api/track/panic', { method: 'POST', body: JSON.stringify({}) }, 500);
  },

  async setTrackVolume(trackId: string, volume: number, muted: boolean): Promise<void> {
    await fetchJson('/api/track/volume', {
      method: 'POST',
      body: JSON.stringify({ trackId, volume, muted }),
    }, 400);
  },

  async sendMidiNote(trackId: string, note: number, velocity: number, isNoteOn: boolean, channel = 1): Promise<void> {
    await fetchJson('/api/track/midi', {
      method: 'POST',
      body: JSON.stringify({ trackId, note, velocity, isNoteOn, channel }),
    }, 250);
  },

  async setTransport(playing: boolean, bpm: number, positionBeats: number): Promise<void> {
    await fetchJson('/api/transport', {
      method: 'POST',
      body: JSON.stringify({ playing, bpm, positionBeats }),
    }, 400);
  },
};

export interface MidiOutputInfo {
  id: string;
  name: string;
}

class WebMidiManager {
  private access: MIDIAccess | null = null;

  async init(): Promise<MidiOutputInfo[]> {
    if (typeof navigator === 'undefined' || !('requestMIDIAccess' in navigator)) {
      return [];
    }
    try {
      this.access = await navigator.requestMIDIAccess({ sysex: false });
      return this.listOutputs();
    } catch {
      return [];
    }
  }

  listOutputs(): MidiOutputInfo[] {
    if (!this.access) return [];
    const outputs: MidiOutputInfo[] = [];
    this.access.outputs.forEach((output) => {
      outputs.push({ id: output.id, name: output.name || 'MIDI Output' });
    });
    return outputs;
  }

  sendNoteOn(outputId: string | null, pitch: number, velocity: number, channel = 1): void {
    if (!this.access || !outputId) return;
    const output = this.access.outputs.get(outputId);
    if (!output) return;
    const status = 0x90 | ((Math.max(1, Math.min(16, channel)) - 1) & 0x0f);
    output.send([status, pitch & 0x7f, Math.max(1, Math.min(127, Math.round(velocity)))]);
  }

  sendNoteOff(outputId: string | null, pitch: number, channel = 1): void {
    if (!this.access || !outputId) return;
    const output = this.access.outputs.get(outputId);
    if (!output) return;
    const status = 0x80 | ((Math.max(1, Math.min(16, channel)) - 1) & 0x0f);
    output.send([status, pitch & 0x7f, 0]);
  }

  sendAllNotesOff(outputId: string | null, channel = 1): void {
    if (!this.access || !outputId) return;
    const output = this.access.outputs.get(outputId);
    if (!output) return;
    const status = 0xb0 | ((Math.max(1, Math.min(16, channel)) - 1) & 0x0f);
    output.send([status, 123, 0]);
  }
}

export const webMidiManager = new WebMidiManager();

export interface DesktopUpdateInfo {
  available: boolean;
  buildId: number;
  version: string;
  commit?: string;
  url: string;
}

interface TauriInternals {
  invoke: (cmd: string, args?: Record<string, unknown>) => Promise<unknown>;
}

const UPDATE_MANIFEST_URL =
  'https://github.com/Dompinator/DompicStudio/releases/latest/download/version.json';

export function isDesktopApp(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

export function getCurrentBuildId(): number {
  const raw = import.meta.env.VITE_BUILD_ID as string | undefined;
  const parsed = raw ? parseInt(raw, 10) : 0;
  return Number.isFinite(parsed) ? parsed : 0;
}

export async function checkForDesktopUpdate(): Promise<DesktopUpdateInfo | null> {
  if (!isDesktopApp()) return null;
  const currentBuild = getCurrentBuildId();
  if (currentBuild <= 0) return null;

  try {
    const tauri = (window as unknown as { __TAURI_INTERNALS__?: TauriInternals }).__TAURI_INTERNALS__;
    let rawJson = '';

    if (tauri?.invoke) {
      const res = await tauri.invoke('check_for_update');
      if (typeof res !== 'string') return null;
      rawJson = res;
    } else {
      const controller = new AbortController();
      const timer = window.setTimeout(() => controller.abort(), 5000);
      try {
        const res = await fetch(`${UPDATE_MANIFEST_URL}?t=${Date.now()}`, {
          cache: 'no-store',
          signal: controller.signal,
        });
        if (!res.ok) return null;
        rawJson = await res.text();
      } finally {
        window.clearTimeout(timer);
      }
    }

    // PowerShell UTF8 Set-Content may include a leading BOM
    const cleanJson = rawJson.replace(/^\uFEFF/, '').trim();
    const data = JSON.parse(cleanJson) as {
      version?: string;
      buildId?: number | string;
      commit?: string;
      url?: string;
    };
    const remoteBuild =
      typeof data.buildId === 'number'
        ? data.buildId
        : parseInt(String(data.buildId ?? '0'), 10);
    if (!Number.isFinite(remoteBuild) || remoteBuild <= currentBuild) return null;
    const url =
      data.url && data.url.startsWith('https://github.com/Dompinator/DompicStudio/')
        ? data.url
        : 'https://github.com/Dompinator/DompicStudio/releases/latest/download/DompicSTUDIO-Setup.exe';
    return {
      available: true,
      buildId: remoteBuild,
      version: data.version || '0.1.0',
      commit: data.commit,
      url,
    };
  } catch {
    return null;
  }
}

export async function triggerDesktopUpdate(url: string): Promise<void> {
  const tauri = (window as unknown as { __TAURI_INTERNALS__?: TauriInternals }).__TAURI_INTERNALS__;
  if (!tauri?.invoke) {
    throw new Error('Desktop updater is only available inside the installed Windows app.');
  }
  await tauri.invoke('install_latest_update', { url });
}

export async function triggerDesktopUninstall(): Promise<void> {
  const tauri = (window as unknown as { __TAURI_INTERNALS__?: TauriInternals }).__TAURI_INTERNALS__;
  if (!tauri?.invoke) {
    throw new Error('Uninstall is only available inside the installed Windows desktop app.');
  }
  await tauri.invoke('uninstall_app');
}

export interface WindowClientOrigin {
  x: number;
  y: number;
  scale: number;
  focused: boolean;
  minimized: boolean;
}

export async function getWindowClientOrigin(): Promise<WindowClientOrigin | null> {
  const tauri = (window as unknown as { __TAURI_INTERNALS__?: TauriInternals }).__TAURI_INTERNALS__;
  if (!tauri?.invoke) return null;
  try {
    const res = await tauri.invoke('get_client_origin');
    return (res as WindowClientOrigin) ?? null;
  } catch {
    return null;
  }
}
