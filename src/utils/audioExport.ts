import { Mp3Encoder } from '@breezystack/lamejs';
import { getDecodedAudioBuffer, preloadAudioAssetForContext } from '../audio/audioStore';
import { getAutoTunedBuffer } from '../audio/autoTune';
import { getTimeStretchedBuffer } from '../audio/timeStretch';
import { DompicWaveFxBus, spawnDompicWaveVoice } from '../audio/dompicWaveEngine';
import { groupSimultaneousArpNotes, spawnInstrumentVoice } from '../audio/instruments';
import { spawnMiniPluginVoice } from '../audio/miniPlugins';
import { preloadProjectInstrumentSamples } from '../audio/realSamples';
import {
  findLoadedDrumSample,
  getDompicDrumKit,
  preloadProjectDrumSamples,
  triggerSynthesizedDrumFallback,
} from '../audio/drumKits';
import { TrackFxBus } from '../audio/trackFxEngine';
import { OfflineRenderNoteEvent, vstBridge } from '../audio/vstBridge';
import {
  BEATS_PER_BAR,
  DawState,
  PianoParams,
  SAMPLER_BASE_PITCH,
  Track,
  VstPreviewParams,
  getClipTotalBeats,
  getTrackDompicDrumsParams,
  getTrackDompicWaveParams,
  getTrackFxParams,
  applyPianoShapeToDompicWaveParams,
  clampTrackVolume,
  evaluateAudioFadeGain,
  normalizeMiniPluginParams,
} from '../types/daw';
import { midiToFrequency } from './music';

export type AudioExportFormat = 'wav' | 'mp3';

export interface AudioExportResult {
  ok: boolean;
  reason?: string;
  hasVstWarning?: boolean;
  vstRenderedCount?: number;
  vstFallbackReason?: string;
}

export function collectTrackOfflineEvents(track: Track): OfflineRenderNoteEvent[] {
  const channel = Math.max(1, Math.min(16, track.vstParams?.midiChannel ?? 1));
  const events: OfflineRenderNoteEvent[] = [];
  for (const clip of track.clips) {
    const totalClipBeats = getClipTotalBeats(clip);
    const patternLen = Math.max(0.25, clip.lengthBeats);
    for (let repOffset = 0; repOffset < totalClipBeats - 0.001; repOffset += patternLen) {
      for (const note of clip.notes) {
        if (note.startBeat >= patternLen - 0.001) continue;
        const relStart = repOffset + note.startBeat;
        if (relStart >= totalClipBeats - 0.001) continue;
        const startBeat = Math.max(0, clip.startBeat + relStart);
        const maxDurBeats = Math.min(patternLen - note.startBeat, totalClipBeats - relStart);
        const durBeats = Math.max(0.02, Math.min(note.durationBeats, maxDurBeats));
        const vel = Math.max(1, Math.min(127, Math.round(note.velocity)));
        events.push({ beat: startBeat, channel, pitch: note.pitch, velocity: vel, isNoteOn: true });
        events.push({ beat: startBeat + durBeats, channel, pitch: note.pitch, velocity: 0, isNoteOn: false });
      }
    }
  }
  return events;
}

function createImpulseResponse(
  ctx: BaseAudioContext,
  duration: number,
  decay: number
): AudioBuffer {
  const length = Math.floor(ctx.sampleRate * duration);
  const impulse = ctx.createBuffer(2, length, ctx.sampleRate);
  const smooth = 0.18;
  for (let ch = 0; ch < 2; ch++) {
    const data = impulse.getChannelData(ch);
    let prev = 0;
    for (let i = 0; i < length; i++) {
      const env = Math.pow(1 - i / length, decay);
      const white = Math.random() * 2 - 1;
      prev = prev + smooth * (white - prev);
      data[i] = prev * env * 0.4;
    }
  }
  return impulse;
}

function scheduleOfflinePianoNote(
  ctx: OfflineAudioContext,
  dest: AudioNode,
  reverbSendDest: AudioNode,
  params: PianoParams,
  pitch: number,
  velocity: number,
  trackVolume: number,
  startTime: number,
  durationSec: number
): void {
  spawnInstrumentVoice(
    ctx,
    dest,
    reverbSendDest,
    params,
    pitch,
    velocity,
    trackVolume,
    startTime,
    durationSec
  );
}

function scheduleOfflineVstPreviewNote(
  ctx: OfflineAudioContext,
  dest: AudioNode,
  params: VstPreviewParams,
  pitch: number,
  velocity: number,
  trackVolume: number,
  startTime: number,
  durationSec: number
): void {
  const freq = midiToFrequency(pitch);
  const velNorm = Math.max(0.08, Math.min(1, velocity / 127));
  const amp = velNorm * trackVolume * 0.2;

  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.setValueAtTime(
    Math.max(160, Math.min(8000, params.cutoff * (0.7 + velNorm * 0.4))),
    startTime
  );
  filter.Q.setValueAtTime(Math.max(0.4, Math.min(6, params.resonance)), startTime);

  const env = ctx.createGain();
  const attack = Math.max(0.006, Math.min(0.3, params.attack));
  const release = Math.max(0.05, Math.min(0.24, params.release));
  const peakTime = startTime + attack;
  env.gain.setValueAtTime(0.0001, startTime);
  env.gain.linearRampToValueAtTime(amp, peakTime);

  const oscA = ctx.createOscillator();
  oscA.type = params.waveformA;
  oscA.frequency.setValueAtTime(freq, startTime);
  oscA.detune.setValueAtTime(-params.detune * 0.35, startTime);

  const oscB = ctx.createOscillator();
  oscB.type = params.waveformB;
  oscB.frequency.setValueAtTime(freq, startTime);
  oscB.detune.setValueAtTime(params.detune * 0.35, startTime);

  const gA = ctx.createGain();
  gA.gain.value = 0.6;
  const gB = ctx.createGain();
  gB.gain.value = 0.28;

  oscA.connect(gA);
  oscB.connect(gB);
  gA.connect(filter);
  gB.connect(filter);
  filter.connect(env);
  env.connect(dest);

  oscA.start(startTime);
  oscB.start(startTime);

  const noteOffTime = Math.max(peakTime + 0.01, startTime + durationSec);
  if (noteOffTime > peakTime + 0.02) {
    env.gain.exponentialRampToValueAtTime(Math.max(0.0005, amp * 0.68), noteOffTime);
  } else {
    env.gain.setValueAtTime(amp, noteOffTime);
  }
  env.gain.exponentialRampToValueAtTime(0.0001, noteOffTime + release);
  const endTime = noteOffTime + release + 0.04;
  oscA.stop(endTime);
  oscB.stop(endTime);
}

function encodeWav(buffer: AudioBuffer): Blob {
  const numChannels = Math.min(2, buffer.numberOfChannels);
  const sampleRate = buffer.sampleRate;
  const length = buffer.length;
  const bytesPerSample = 3; // Studio 24-bit PCM
  const blockAlign = numChannels * bytesPerSample;
  const dataSize = length * blockAlign;
  const out = new ArrayBuffer(44 + dataSize);
  const view = new DataView(out);

  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) {
      view.setUint8(offset + i, s.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 24, true);
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);

  const ch0 = buffer.getChannelData(0);
  const ch1 = numChannels > 1 ? buffer.getChannelData(1) : ch0;
  let offset = 44;
  for (let i = 0; i < length; i++) {
    const s0 = Math.max(-1, Math.min(1, ch0[i]));
    const v0 = Math.max(-0x800000, Math.min(0x7fffff, Math.round(s0 * 0x7fffff)));
    view.setUint8(offset, v0 & 0xff);
    view.setUint8(offset + 1, (v0 >> 8) & 0xff);
    view.setUint8(offset + 2, (v0 >> 16) & 0xff);
    offset += 3;
    if (numChannels > 1) {
      const s1 = Math.max(-1, Math.min(1, ch1[i]));
      const v1 = Math.max(-0x800000, Math.min(0x7fffff, Math.round(s1 * 0x7fffff)));
      view.setUint8(offset, v1 & 0xff);
      view.setUint8(offset + 1, (v1 >> 8) & 0xff);
      view.setUint8(offset + 2, (v1 >> 16) & 0xff);
      offset += 3;
    }
  }

  return new Blob([out], { type: 'audio/wav' });
}

function floatToInt16(input: Float32Array): Int16Array {
  const out = new Int16Array(input.length);
  for (let i = 0; i < input.length; i++) {
    const s = Math.max(-1, Math.min(1, input[i]));
    out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  return out;
}

function encodeMp3(buffer: AudioBuffer): Blob {
  const sampleRate = buffer.sampleRate;
  const numChannels = Math.min(2, buffer.numberOfChannels);
  const encoder = new Mp3Encoder(numChannels, sampleRate, 320);
  const left = floatToInt16(buffer.getChannelData(0));
  const right = numChannels > 1 ? floatToInt16(buffer.getChannelData(1)) : left;

  const mp3Chunks: BlobPart[] = [];
  const blockSize = 1152;
  for (let i = 0; i < left.length; i += blockSize) {
    const leftChunk = left.subarray(i, i + blockSize);
    const encoded =
      numChannels > 1
        ? encoder.encodeBuffer(leftChunk, right.subarray(i, i + blockSize))
        : encoder.encodeBuffer(leftChunk);
    if (encoded.length > 0) {
      mp3Chunks.push(new Uint8Array(encoded));
    }
  }

  const tail = encoder.flush();
  if (tail.length > 0) {
    mp3Chunks.push(new Uint8Array(tail));
  }

  return new Blob(mp3Chunks, { type: 'audio/mpeg' });
}

function computeProjectBeats(tracks: Track[]): number {
  let maxEnd = 0;
  for (const track of tracks) {
    for (const clip of track.clips) {
      maxEnd = Math.max(maxEnd, clip.startBeat + getClipTotalBeats(clip));
    }
    for (const clip of track.audioClips ?? []) {
      maxEnd = Math.max(maxEnd, clip.startBeat + clip.lengthBeats);
    }
  }
  if (maxEnd <= 0) return 0;
  return Math.ceil(maxEnd / BEATS_PER_BAR) * BEATS_PER_BAR;
}

export async function exportProjectToAudioFile(
  state: DawState,
  format: AudioExportFormat,
  projectId = ''
): Promise<AudioExportResult> {
  const anySolo = state.tracks.some((t) => t.solo);
  const activeTracks = state.tracks.filter((t) => !t.muted && (!anySolo || t.solo));
  const totalBeats = computeProjectBeats(activeTracks);

  if (totalBeats <= 0) {
    return { ok: false, reason: 'Add at least one MIDI or audio clip before exporting.' };
  }

  const secPerBeat = 60 / Math.max(40, state.bpm);
  const tailSec = 1.5;
  const durationSec = Math.min(300, totalBeats * secPerBeat + tailSec);

  const hasVstTracks = activeTracks.some((t) => t.kind === 'vst');
  const hostHealth = hasVstTracks ? await vstBridge.checkHealth() : { connected: false };
  const sampleRate = hostHealth.connected && hostHealth.sampleRate && hostHealth.sampleRate >= 22050
    ? Math.round(hostHealth.sampleRate)
    : 44100;
  const totalFrames = Math.ceil(durationSec * sampleRate);

  const offline = new OfflineAudioContext(2, totalFrames, sampleRate);

  await Promise.all([
    preloadProjectInstrumentSamples(activeTracks, offline),
    preloadProjectDrumSamples(activeTracks, offline),
  ]);
  for (const t of activeTracks) {
    if (t.kind === 'dompicwave') {
      const dw = getTrackDompicWaveParams(t);
      for (const osc of dw.oscillators) {
        if (osc.sampleAssetId) {
          await preloadAudioAssetForContext(osc.sampleAssetId, offline);
        }
      }
    }
  }

  const compressor = offline.createDynamicsCompressor();
  compressor.threshold.value = -8;
  compressor.knee.value = 18;
  compressor.ratio.value = 2.2;
  compressor.attack.value = 0.014;
  compressor.release.value = 0.18;

  const masterGain = offline.createGain();
  masterGain.gain.value = 0.85;
  compressor.connect(masterGain);
  masterGain.connect(offline.destination);

  const reverbNode = offline.createConvolver();
  reverbNode.buffer = createImpulseResponse(offline, 1.15, 3.4);
  const reverbFilter = offline.createBiquadFilter();
  reverbFilter.type = 'lowpass';
  reverbFilter.frequency.value = 1900;
  reverbFilter.Q.value = 0.5;
  const reverbMasterGain = offline.createGain();
  reverbMasterGain.gain.value = 0.2;
  reverbNode.connect(reverbFilter);
  reverbFilter.connect(reverbMasterGain);
  reverbMasterGain.connect(compressor);

  let hasVstWarning = false;
  let vstRenderedCount = 0;
  let vstFallbackReason: string | undefined;

  const trackById = new Map(state.tracks.map((t) => [t.id, t]));
  const childCountByParent = new Map<string, number>();
  for (const t of state.tracks) {
    if (t.groupParentId && t.groupParentId !== t.id) {
      childCountByParent.set(t.groupParentId, (childCountByParent.get(t.groupParentId) ?? 0) + 1);
    }
  }
  const sharedFxBuses = new Map<string, TrackFxBus>();
  const ensureSharedGroupFxBus = (parent: Track): TrackFxBus => {
    const existing = sharedFxBuses.get(parent.id);
    if (existing) return existing;
    const busOut = offline.createGain();
    busOut.gain.setValueAtTime(1, 0);
    busOut.connect(compressor);
    const bus = new TrackFxBus(offline, busOut, getTrackFxParams(parent), state.bpm);
    sharedFxBuses.set(parent.id, bus);
    return bus;
  };

  for (const track of activeTracks) {
    const trackFxParams = getTrackFxParams(track);
    const parentTrack =
      track.groupParentId && track.groupParentId !== track.id
        ? trackById.get(track.groupParentId) ?? null
        : null;
    const isMergedChild = Boolean(parentTrack?.mergeGroupEffects);
    const isMergedParent = Boolean(
      track.mergeGroupEffects && (childCountByParent.get(track.id) ?? 0) > 0
    );
    const sharedGroupBus = isMergedChild
      ? ensureSharedGroupFxBus(parentTrack!)
      : isMergedParent
      ? ensureSharedGroupFxBus(track)
      : null;

    // Track output gain + stereo panner for volume/pan automation and sidechain ducking
    const trackOutputGain = offline.createGain();
    trackOutputGain.gain.setValueAtTime(clampTrackVolume(track.volume), 0);
    const trackPanner = offline.createStereoPanner();
    trackPanner.pan.setValueAtTime(Math.max(-1, Math.min(1, track.pan ?? 0)), 0);
    trackOutputGain.connect(trackPanner);
    trackPanner.connect(sharedGroupBus ? sharedGroupBus.input : compressor);

    const panPoints = track.automation?.lanes?.['pan'];
    if (panPoints && panPoints.length > 0) {
      const sortedPan = [...panPoints].sort((a, b) => a.beat - b.beat);
      trackPanner.pan.setValueAtTime(Math.max(-1, Math.min(1, sortedPan[0].value * 2 - 1)), 0);
      for (const pt of sortedPan) {
        const ptTime = Math.max(0, Math.min(durationSec, pt.beat * secPerBeat));
        trackPanner.pan.linearRampToValueAtTime(Math.max(-1, Math.min(1, pt.value * 2 - 1)), ptTime);
      }
    }

    // 1. Schedule Volume Automation
    const volPoints = track.automation?.lanes?.['volume'];
    if (volPoints && volPoints.length > 0) {
      const sorted = [...volPoints].sort((a, b) => a.beat - b.beat);
      trackOutputGain.gain.cancelScheduledValues(0);
      trackOutputGain.gain.setValueAtTime(sorted[0].value, 0);
      for (const pt of sorted) {
        const ptTime = Math.max(0, Math.min(durationSec, pt.beat * secPerBeat));
        trackOutputGain.gain.linearRampToValueAtTime(Math.max(0, Math.min(1, pt.value)), ptTime);
      }
    }

    // 2. Schedule Sidechain Ducking
    if (track.sidechain?.sourceTrackId) {
      const srcTrack = state.tracks.find((t) => t.id === track.sidechain?.sourceTrackId);
      if (srcTrack) {
        const duckAmount = Math.max(0, Math.min(1, track.sidechain.amount ?? 0.75));
        const releaseSec = Math.max(0.04, Math.min(0.8, (track.sidechain.releaseMs ?? 180) / 1000));
        const attackSec = 0.01;

        for (const clip of srcTrack.clips) {
          const totalClipBeats = getClipTotalBeats(clip);
          const patternLen = Math.max(0.25, clip.lengthBeats);
          for (let repOffset = 0; repOffset < totalClipBeats - 0.001; repOffset += patternLen) {
            for (const note of clip.notes) {
              if (note.startBeat >= patternLen - 0.001) continue;
              const hitTime = (clip.startBeat + repOffset + note.startBeat) * secPerBeat;
              if (hitTime >= durationSec) continue;
              const baseGain = track.volume;
              const duckedGain = baseGain * Math.max(0.05, 1 - duckAmount);
              try {
                trackOutputGain.gain.setValueAtTime(baseGain, Math.max(0, hitTime));
                trackOutputGain.gain.linearRampToValueAtTime(duckedGain, hitTime + attackSec);
                trackOutputGain.gain.linearRampToValueAtTime(baseGain, hitTime + attackSec + releaseSec);
              } catch {
                // Ignore schedule overlap
              }
            }
          }
        }
      }
    }

    if (track.kind === 'vst') {
      const events = collectTrackOfflineEvents(track);
      if (events.length === 0) continue;

      if (hostHealth.connected) {
        let renderRes = await vstBridge.renderTrackWav(track.id, state.bpm, durationSec, events);
        if (
          !renderRes.ok &&
          track.vstPluginPath &&
          renderRes.error.toLowerCase().includes('no vst3 plugin is loaded')
        ) {
          const loaded = await vstBridge.loadPlugin(track.id, track.vstPluginPath, projectId);
          if (loaded.ok) {
            await vstBridge.setTrackVolume(track.id, track.volume, track.muted);
            renderRes = await vstBridge.renderTrackWav(track.id, state.bpm, durationSec, events);
          }
        }
        if (renderRes.ok) {
          try {
            const decoded = await offline.decodeAudioData(renderRes.wav);
            const src = offline.createBufferSource();
            src.buffer = decoded;
            const gain = offline.createGain();
            gain.gain.value = clampTrackVolume(track.volume);
            const vstFxInput: AudioNode = sharedGroupBus
              ? trackOutputGain
              : new TrackFxBus(offline, trackOutputGain, trackFxParams, state.bpm).input;
            src.connect(gain);
            gain.connect(vstFxInput);
            src.start(0);
            vstRenderedCount += 1;
            continue;
          } catch {
            hasVstWarning = true;
            vstFallbackReason = `Could not decode rendered VST3 audio for "${track.name}". Used preview sound instead.`;
          }
        } else {
          hasVstWarning = true;
          vstFallbackReason = renderRes.error.includes('Unknown route')
            ? 'Update DompicSTUDIO desktop app to enable real VST3 export. Used preview sound for now.'
            : `Could not render "${track.name}" from VST3 host (${renderRes.error}). Used preview sound instead.`;
        }
      } else {
        hasVstWarning = true;
        vstFallbackReason = 'VST3 host is not connected (open the Windows desktop app to export real VST3 audio).';
      }

      const trackFxBus = sharedGroupBus
        ? { input: trackOutputGain }
        : new TrackFxBus(offline, trackOutputGain, trackFxParams, state.bpm);
      for (const clip of track.clips) {
        const totalClipBeats = getClipTotalBeats(clip);
        const patternLen = Math.max(0.25, clip.lengthBeats);
        for (let repOffset = 0; repOffset < totalClipBeats - 0.001; repOffset += patternLen) {
          for (const note of clip.notes) {
            if (note.startBeat >= patternLen - 0.001) continue;
            const relStart = repOffset + note.startBeat;
            if (relStart >= totalClipBeats - 0.001) continue;
            const startTime = Math.max(0, (clip.startBeat + relStart) * secPerBeat);
            const maxDurBeats = Math.min(patternLen - note.startBeat, totalClipBeats - relStart);
            const durSec = Math.max(0.05, Math.min(note.durationBeats, maxDurBeats) * secPerBeat);
            scheduleOfflineVstPreviewNote(
              offline,
              trackFxBus.input,
              track.vstParams,
              note.pitch,
              note.velocity,
              track.volume,
              startTime,
              durSec
            );
          }
        }
      }
      continue;
    }

    const trackFxBus = sharedGroupBus
      ? { input: trackOutputGain }
      : new TrackFxBus(offline, trackOutputGain, trackFxParams, state.bpm);

    if (track.kind === 'sampler') {
      const bufferCache = new Map<string, AudioBuffer | null>();
      for (const clip of track.clips) {
        const totalClipBeats = getClipTotalBeats(clip);
        const patternLen = Math.max(0.25, clip.lengthBeats);
        for (let repOffset = 0; repOffset < totalClipBeats - 0.001; repOffset += patternLen) {
          for (const note of clip.notes) {
            const noteEnd = note.startBeat + note.durationBeats;
            if (noteEnd <= 0.001 || note.startBeat >= patternLen - 0.001) continue;
            const clippedStart = Math.max(0, note.startBeat);
            const relStart = repOffset + clippedStart;
            if (relStart >= totalClipBeats - 0.001) continue;
            const padIdx = note.pitch - SAMPLER_BASE_PITCH;
            const pad = track.samplerPads?.[padIdx];
            if (!pad?.audioAssetId) continue;

            let buffer = bufferCache.get(pad.audioAssetId);
            if (buffer === undefined) {
              buffer = await getDecodedAudioBuffer(pad.audioAssetId);
              bufferCache.set(pad.audioAssetId, buffer);
            }
            if (!buffer) continue;

            const startTime = Math.max(0, (clip.startBeat + relStart) * secPerBeat);
            const velNorm = Math.max(0.08, Math.min(1, note.velocity / 127));
            const src = offline.createBufferSource();
            src.buffer = buffer;
            const gain = offline.createGain();
            gain.gain.value =
              Math.max(0, Math.min(1.5, pad.gain ?? 1)) *
              clampTrackVolume(track.volume) *
              velNorm;
            src.connect(gain);
            gain.connect(trackFxBus.input);
            src.start(startTime);
          }
        }
      }
      continue;
    }

    if (track.kind === 'dompicdrums') {
      const drumsParams = getTrackDompicDrumsParams(track);
      const kit = getDompicDrumKit(drumsParams.kitId);

      // Shared punch waveshaper curve if needed
      let punchCurve: Float32Array<ArrayBuffer> | null = null;
      if (drumsParams.punch > 0.05) {
        const samples = 1024;
        punchCurve = new Float32Array(new ArrayBuffer(samples * 4));
        const drive = 1 + drumsParams.punch * 3.8;
        for (let i = 0; i < samples; i++) {
          const x = (i * 2) / samples - 1;
          punchCurve[i] = Math.tanh(x * drive) / Math.tanh(drive);
        }
      }

      // Collect and sort hits chronologically so Open Hat choking applies deterministically offline
      const events: Array<{
        startTime: number;
        padIdx: number;
        velocity: number;
      }> = [];
      for (const clip of track.clips) {
        const totalClipBeats = getClipTotalBeats(clip);
        const patternLen = Math.max(0.25, clip.lengthBeats);
        for (let repOffset = 0; repOffset < totalClipBeats - 0.001; repOffset += patternLen) {
          for (const note of clip.notes) {
            const noteEnd = note.startBeat + note.durationBeats;
            if (noteEnd <= 0.001 || note.startBeat >= patternLen - 0.001) continue;
            const clippedStart = Math.max(0, note.startBeat);
            const relStart = repOffset + clippedStart;
            if (relStart >= totalClipBeats - 0.001) continue;
            const padIdx = note.pitch - SAMPLER_BASE_PITCH;
            if (padIdx < 0 || padIdx >= 16) continue;
            events.push({
              startTime: Math.max(0, (clip.startBeat + relStart) * secPerBeat),
              padIdx,
              velocity: note.velocity,
            });
          }
        }
      }
      events.sort((a, b) => a.startTime - b.startTime);

      const activeHats: Array<{ gain: GainNode; src: AudioBufferSourceNode }> = [];
      for (const ev of events) {
        const padDef = kit.pads[ev.padIdx];
        if (!padDef) continue;
        const padSetting = drumsParams.padSettings?.[ev.padIdx];
        if (padSetting?.muted) continue;

        if (padDef.chokeTargets && activeHats.length > 0) {
          for (const h of activeHats) {
            try {
              h.gain.gain.setValueAtTime(Math.max(0.0001, h.gain.gain.value), ev.startTime);
              h.gain.gain.exponentialRampToValueAtTime(0.0001, ev.startTime + 0.02);
              h.src.stop(ev.startTime + 0.025);
            } catch {
              // Ignore
            }
          }
          activeHats.length = 0;
        }

        const velNorm = Math.max(0.08, Math.min(1, ev.velocity / 127));
        const padGain = Math.max(0, Math.min(1.5, padSetting?.gain ?? 1));
        const tuneSemis = Math.max(-12, Math.min(12, padSetting?.tuneSemis ?? 0));
        const pan = Math.max(-1, Math.min(1, padSetting?.pan ?? 0));
        const decay = Math.max(0.15, Math.min(1.5, padSetting?.decay ?? 1));
        const baseGain = padDef.baseGain ?? 1;

        let hitDest: AudioNode = trackFxBus.input;
        if (Math.abs(pan) > 0.02) {
          const pNode = offline.createStereoPanner();
          pNode.pan.value = pan;
          pNode.connect(hitDest);
          hitDest = pNode;
        }
        if (drumsParams.tone < 0.96) {
          const lp = offline.createBiquadFilter();
          lp.type = 'lowpass';
          lp.frequency.value = 1800 + Math.pow(drumsParams.tone, 1.8) * 18200;
          lp.Q.value = 0.65;
          lp.connect(hitDest);
          hitDest = lp;
        }
        if (punchCurve) {
          const shaper = offline.createWaveShaper();
          shaper.curve = punchCurve;
          shaper.oversample = '2x';
          shaper.connect(hitDest);
          hitDest = shaper;
        }

        const loaded = findLoadedDrumSample(offline, kit.id, ev.padIdx);
        if (!loaded) {
          triggerSynthesizedDrumFallback(
            offline,
            hitDest,
            padDef.role,
            ev.startTime,
            padGain * baseGain * velNorm * 0.92,
            tuneSemis,
            decay
          );
          continue;
        }

        const rate = Math.pow(2, tuneSemis / 12);
        const src = offline.createBufferSource();
        src.buffer = loaded.buffer;
        src.playbackRate.value = rate;

        const amp = offline.createGain();
        const totalLevel = loaded.autoNormGain * baseGain * padGain * velNorm * 0.88;
        amp.gain.setValueAtTime(totalLevel, ev.startTime);

        const naturalDur = loaded.buffer.duration / rate;
        if (decay < 0.98) {
          const targetDur = Math.max(0.05, Math.min(naturalDur, naturalDur * decay));
          amp.gain.setValueAtTime(totalLevel, ev.startTime + targetDur * 0.25);
          amp.gain.exponentialRampToValueAtTime(0.0005, ev.startTime + targetDur);
          src.stop(ev.startTime + targetDur + 0.02);
        }

        src.connect(amp);
        amp.connect(hitDest);

        if (drumsParams.reverb > 0.02) {
          const revSend = offline.createGain();
          const isSnareOrClap = padDef.role === 'snare' || padDef.role === 'clap' || padDef.role === 'crash' || padDef.role === 'ohh';
          revSend.gain.value = drumsParams.reverb * (isSnareOrClap ? 0.55 : 0.25);
          amp.connect(revSend);
          revSend.connect(reverbNode);
        }

        if (padDef.chokeGroup === 'hat' && !padDef.chokeTargets) {
          activeHats.push({ gain: amp, src });
        }

        src.start(ev.startTime);
      }
      continue;
    }

    if (track.kind === 'dompicwave') {
      const dwParams = getTrackDompicWaveParams(track);
      const fxBus = new DompicWaveFxBus(offline, trackFxBus.input, dwParams.fx, state.bpm, dwParams.masterGain, dwParams);
      const spawnedVoices: Array<{
        startTime: number;
        endTime: number;
        voice: ReturnType<typeof spawnDompicWaveVoice>;
      }> = [];
      const pendingSlides: Array<{ pitch: number; startTime: number; durSec: number }> = [];
      const pendingNotes: Array<{ pitch: number; velocity: number; startTime: number; durSec: number }> = [];
      for (const clip of track.clips) {
        const totalClipBeats = getClipTotalBeats(clip);
        const patternLen = Math.max(0.25, clip.lengthBeats);
        for (let repOffset = 0; repOffset < totalClipBeats - 0.001; repOffset += patternLen) {
          for (const note of clip.notes) {
            const noteEnd = note.startBeat + note.durationBeats;
            if (noteEnd <= 0.001 || note.startBeat >= patternLen - 0.001) continue;
            const clippedStart = Math.max(0, note.startBeat);
            const clippedEnd = Math.min(patternLen, noteEnd);
            const relStart = repOffset + clippedStart;
            if (relStart >= totalClipBeats - 0.001) continue;
            const startTime = Math.max(0, (clip.startBeat + relStart) * secPerBeat);
            const maxDurBeats = Math.min(clippedEnd - clippedStart, totalClipBeats - relStart);
            if (maxDurBeats <= 0.005) continue;
            const durSec = Math.max(0.05, maxDurBeats * secPerBeat);
            if (note.slide) {
              pendingSlides.push({ pitch: note.pitch, startTime, durSec });
              continue;
            }
            pendingNotes.push({ pitch: note.pitch, velocity: note.velocity, startTime, durSec });
          }
        }
      }
      pendingNotes.sort((a, b) => a.startTime - b.startTime);
      let lastDwPitch: number | undefined;
      for (const n of pendingNotes) {
        const voice = spawnDompicWaveVoice(
          offline,
          fxBus.input,
          dwParams,
          state.bpm,
          n.pitch,
          n.velocity,
          track.volume,
          n.startTime,
          n.durSec,
          dwParams.glide > 0.005 ? lastDwPitch : undefined
        );
        lastDwPitch = n.pitch;
        spawnedVoices.push({ startTime: n.startTime, endTime: voice.endTime, voice });
      }
      for (const slide of pendingSlides.sort((a, b) => a.startTime - b.startTime)) {
        for (const v of spawnedVoices) {
          if (v.startTime <= slide.startTime + 0.02 && v.endTime > slide.startTime) {
            v.voice.glideToPitch?.(slide.pitch, slide.startTime, slide.startTime + slide.durSec);
          }
        }
      }
      continue;
    }

    if (track.kind === 'plugin') {
      const pluginParams = normalizeMiniPluginParams(track.pluginParams, track.pluginId);
      const spawnedVoices: Array<{
        startTime: number;
        endTime: number;
        voice: ReturnType<typeof spawnMiniPluginVoice>;
      }> = [];
      const pendingSlides: Array<{ pitch: number; startTime: number; durSec: number }> = [];
      const pendingNotes: Array<{ pitch: number; velocity: number; startTime: number; durSec: number }> = [];
      for (const clip of track.clips) {
        const totalClipBeats = getClipTotalBeats(clip);
        const patternLen = Math.max(0.25, clip.lengthBeats);
        for (let repOffset = 0; repOffset < totalClipBeats - 0.001; repOffset += patternLen) {
          for (const note of clip.notes) {
            const noteEnd = note.startBeat + note.durationBeats;
            if (noteEnd <= 0.001 || note.startBeat >= patternLen - 0.001) continue;
            const clippedStart = Math.max(0, note.startBeat);
            const clippedEnd = Math.min(patternLen, noteEnd);
            const relStart = repOffset + clippedStart;
            if (relStart >= totalClipBeats - 0.001) continue;
            const startTime = Math.max(0, (clip.startBeat + relStart) * secPerBeat);
            const maxDurBeats = Math.min(clippedEnd - clippedStart, totalClipBeats - relStart);
            if (maxDurBeats <= 0.005) continue;
            const durSec = Math.max(0.05, maxDurBeats * secPerBeat);
            if (note.slide) {
              pendingSlides.push({ pitch: note.pitch, startTime, durSec });
            } else {
              pendingNotes.push({ pitch: note.pitch, velocity: note.velocity, startTime, durSec });
            }
          }
        }
      }
      pendingNotes.sort((a, b) => a.startTime - b.startTime);
      let prevPitch: number | undefined;
      for (const n of pendingNotes) {
        const voice = spawnMiniPluginVoice(
          offline,
          trackFxBus.input,
          pluginParams,
          n.pitch,
          n.velocity,
          track.volume,
          n.startTime,
          n.durSec,
          prevPitch
        );
        prevPitch = n.pitch;
        spawnedVoices.push({ startTime: n.startTime, endTime: voice.endTime, voice });
      }
      for (const slide of pendingSlides.sort((a, b) => a.startTime - b.startTime)) {
        for (const v of spawnedVoices) {
          if (v.startTime <= slide.startTime + 0.02 && v.endTime > slide.startTime) {
            v.voice.glideToPitch?.(slide.pitch, slide.startTime, slide.startTime + slide.durSec);
          }
        }
      }
      continue;
    }

    if (track.kind === 'instrument') {
      const shapedDw = track.pianoParams.dompicWaveParams
        ? applyPianoShapeToDompicWaveParams(track.pianoParams.dompicWaveParams, track.pianoParams)
        : null;
      const dwBus = shapedDw
        ? new DompicWaveFxBus(offline, trackFxBus.input, shapedDw.fx, state.bpm, shapedDw.masterGain, shapedDw)
        : null;

      const spawnedVoices: Array<{
        startTime: number;
        endTime: number;
        voice: ReturnType<typeof spawnInstrumentVoice>;
      }> = [];
      const pendingSlides: Array<{ pitch: number; startTime: number; durSec: number }> = [];
      const isArpTrack =
        !shapedDw &&
        typeof track.pianoParams.preset === 'string' &&
        track.pianoParams.preset.startsWith('arp-');
      const arpPendingNotes: Array<{ pitch: number; velocity: number; startTime: number; durationSec: number }> = [];
      let prevInstPitch: number | undefined;
      for (const clip of track.clips) {
        const totalClipBeats = getClipTotalBeats(clip);
        const patternLen = Math.max(0.25, clip.lengthBeats);
        const sortedNotes = [...clip.notes].sort((a, b) => a.startBeat - b.startBeat || a.pitch - b.pitch);
        for (let repOffset = 0; repOffset < totalClipBeats - 0.001; repOffset += patternLen) {
          for (const note of sortedNotes) {
            const noteEnd = note.startBeat + note.durationBeats;
            if (noteEnd <= 0.001 || note.startBeat >= patternLen - 0.001) continue;
            const clippedStart = Math.max(0, note.startBeat);
            const clippedEnd = Math.min(patternLen, noteEnd);
            const relStart = repOffset + clippedStart;
            if (relStart >= totalClipBeats - 0.001) continue;
            const startTime = Math.max(0, (clip.startBeat + relStart) * secPerBeat);
            const maxDurBeats = Math.min(clippedEnd - clippedStart, totalClipBeats - relStart);
            if (maxDurBeats <= 0.005) continue;
            const durSec = Math.max(0.05, maxDurBeats * secPerBeat);
            if (note.slide) {
              pendingSlides.push({ pitch: note.pitch, startTime, durSec });
              continue;
            }
            if (isArpTrack) {
              arpPendingNotes.push({ pitch: note.pitch, velocity: note.velocity, startTime, durationSec: durSec });
              continue;
            }
            const glideFrom = prevInstPitch;
            prevInstPitch = note.pitch;
            const voice =
              shapedDw && dwBus
                ? spawnDompicWaveVoice(
                    offline,
                    dwBus.input,
                    shapedDw,
                    state.bpm,
                    note.pitch,
                    note.velocity,
                    track.volume * 1.05,
                    startTime,
                    durSec
                  )
                : spawnInstrumentVoice(
                    offline,
                    trackFxBus.input,
                    reverbNode,
                    track.pianoParams,
                    note.pitch,
                    note.velocity,
                    track.volume,
                    startTime,
                    durSec,
                    state.bpm,
                    undefined,
                    glideFrom
                  );
            spawnedVoices.push({ startTime, endTime: voice.endTime, voice });
          }
        }
      }
      if (isArpTrack && arpPendingNotes.length > 0) {
        const groupedArps = groupSimultaneousArpNotes(arpPendingNotes);
        for (const g of groupedArps) {
          const voice = spawnInstrumentVoice(
            offline,
            trackFxBus.input,
            reverbNode,
            track.pianoParams,
            g.pitch,
            g.velocity,
            track.volume,
            g.startTime,
            g.durationSec,
            state.bpm,
            g.chordPitches
          );
          spawnedVoices.push({ startTime: g.startTime, endTime: voice.endTime, voice });
        }
      }
      for (const slide of pendingSlides.sort((a, b) => a.startTime - b.startTime)) {
        for (const v of spawnedVoices) {
          if (v.startTime <= slide.startTime + 0.02 && v.endTime > slide.startTime) {
            v.voice.glideToPitch?.(slide.pitch, slide.startTime, slide.startTime + slide.durSec);
          }
        }
      }
    }

    for (const aClip of track.audioClips ?? []) {
      const buffer = await getDecodedAudioBuffer(aClip.audioAssetId);
      if (!buffer) continue;
      const speed =
        aClip.bpmSync && aClip.sourceBpm
          ? Math.max(0.25, Math.min(4, state.bpm / aClip.sourceBpm))
          : Math.max(0.25, Math.min(4, aClip.playbackRate ?? 1));
      const preservePitch = Boolean(aClip.preservePitch ?? aClip.bpmSync) && Math.abs(speed - 1) >= 0.005;
      const transposeSemis = Math.max(-24, Math.min(24, aClip.transposeSemis ?? 0));
      const clipGainLin = Math.pow(10, Math.max(-24, Math.min(12, aClip.gainDb ?? 0)) / 20);
      const startTime = Math.max(0, aClip.startBeat * secPerBeat);
      const safeOffset = Math.max(0, Math.min(buffer.duration - 0.01, aClip.offsetSec));
      const totalClipDurSec = Math.max(0.05, aClip.lengthBeats * secPerBeat);
      const playDurSec = Math.min(totalClipDurSec, (buffer.duration - safeOffset) / speed);
      if (playDurSec <= 0.01) continue;

      const autoTuneActive = Boolean(
        track.autoTune?.enabled && track.autoTune.root !== null && track.autoTune.scaleId !== null
      );
      const autoTunedBuffer = autoTuneActive
        ? getAutoTunedBuffer(buffer, aClip.audioAssetId, track.autoTune!, offline)
        : buffer;
      const autoTuneSig = autoTuneActive
        ? `at:${track.autoTune!.root}:${track.autoTune!.scaleId}:${Math.round(track.autoTune!.retuneSpeed * 100)}`
        : 'raw';
      const processedBuffer = preservePitch
        ? getTimeStretchedBuffer(autoTunedBuffer, aClip.audioAssetId, speed, offline, autoTuneSig)
        : autoTunedBuffer;

      let mappedOffset = safeOffset;
      let stretchedPlayDur = playDurSec * speed;
      let effectiveFadeDurSec = playDurSec;
      if (preservePitch) {
        mappedOffset = Math.max(0, Math.min(processedBuffer.duration - 0.01, safeOffset / speed));
        stretchedPlayDur = Math.min(playDurSec, Math.max(0, processedBuffer.duration - mappedOffset));
        if (stretchedPlayDur <= 0.01) continue;
        effectiveFadeDurSec = stretchedPlayDur;
      }

      const src = offline.createBufferSource();
      src.buffer = processedBuffer;
      src.playbackRate.value = preservePitch ? 1 : speed;
      if (transposeSemis !== 0) {
        src.detune.value = transposeSemis * 100;
      }
      const gain = offline.createGain();
      const fadeInSec = Math.max(0, Math.min(totalClipDurSec, (aClip.fadeInBeats ?? 0) * secPerBeat));
      const fadeOutSec = Math.max(0, Math.min(totalClipDurSec - fadeInSec, (aClip.fadeOutBeats ?? 0) * secPerBeat));
      const baseGain = clampTrackVolume(track.volume) * clipGainLin;
      if (fadeInSec > 0.005 || fadeOutSec > 0.005) {
        const steps = 64;
        const curve = new Float32Array(steps);
        for (let i = 0; i < steps; i++) {
          const t = (i / (steps - 1)) * effectiveFadeDurSec;
          let f = 1;
          if (fadeInSec > 0.005 && t < fadeInSec) {
            f *= evaluateAudioFadeGain(t / fadeInSec, aClip.fadeInCurve ?? 0);
          }
          if (fadeOutSec > 0.005 && t > totalClipDurSec - fadeOutSec) {
            f *= evaluateAudioFadeGain((totalClipDurSec - t) / fadeOutSec, aClip.fadeOutCurve ?? 0);
          }
          curve[i] = baseGain * Math.max(0, Math.min(1, f));
        }
        try {
          gain.gain.setValueCurveAtTime(curve, startTime, effectiveFadeDurSec);
        } catch {
          gain.gain.setValueAtTime(baseGain, startTime);
        }
      } else {
        gain.gain.setValueAtTime(baseGain, startTime);
      }
      src.connect(gain);
      gain.connect(trackFxBus.input);
      src.start(startTime, mappedOffset, stretchedPlayDur);
    }
  }

  const rendered = await offline.startRendering();
  const blob = format === 'mp3' ? encodeMp3(rendered) : encodeWav(rendered);
  const safeName =
    state.projectName
      .trim()
      .replace(/[^a-z0-9-_]+/gi, '_')
      .replace(/^_+|_+$/g, '') || 'dompic_studio_mix';

  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${safeName}.${format}`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);

  return { ok: true, hasVstWarning, vstRenderedCount, vstFallbackReason };
}
