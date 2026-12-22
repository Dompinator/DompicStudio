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

export const vstBridge = {
  async checkHealth(): Promise<HostHealthStatus> {
    const data = await fetchJson<{ version: string; sampleRate: number; audioDevice: string; platform: string }>(
      '/api/health',
      { method: 'GET' },
      700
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
    const data = await fetchJson<{ plugins: ScannedVstPlugin[] }>('/api/plugins/scan', { method: 'POST' }, 15000);
    return data?.plugins ?? null;
  },

  async loadPlugin(trackId: string, path: string): Promise<boolean> {
    const res = await fetchJson<{ ok: boolean }>('/api/track/load-plugin', {
      method: 'POST',
      body: JSON.stringify({ trackId, path }),
    }, 8000);
    return Boolean(res?.ok);
  },

  async removePlugin(trackId: string): Promise<boolean> {
    const res = await fetchJson<{ ok: boolean }>('/api/track/remove-plugin', {
      method: 'POST',
      body: JSON.stringify({ trackId }),
    });
    return Boolean(res?.ok);
  },

  async openPluginEditor(trackId: string): Promise<boolean> {
    const res = await fetchJson<{ ok: boolean }>('/api/track/open-editor', {
      method: 'POST',
      body: JSON.stringify({ trackId }),
    });
    return Boolean(res?.ok);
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
