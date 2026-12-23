import { Mp3Encoder } from '@breezystack/lamejs';
import { getDecodedAudioBuffer } from '../audio/audioStore';
import { OfflineRenderNoteEvent, vstBridge } from '../audio/vstBridge';
import {
  BEATS_PER_BAR,
  DawState,
  PianoParams,
  Track,
  VstPreviewParams,
  getClipTotalBeats,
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

function collectTrackOfflineEvents(track: Track): OfflineRenderNoteEvent[] {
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
        events.push({ beat: startBeat, channel: 1, pitch: note.pitch, velocity: vel, isNoteOn: true });
        events.push({ beat: startBeat + durBeats, channel: 1, pitch: note.pitch, velocity: 0, isNoteOn: false });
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
  const freq = midiToFrequency(pitch);
  const velNorm = Math.max(0.08, Math.min(1, velocity / 127));
  const amp = velNorm * trackVolume * 0.2;

  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  const isReese = params.preset === 'bass-reese';
  const isOrganBass = params.preset === 'bass-organ';
  const isSynth = params.preset.startsWith('synth-');

  if (isReese) {
    const reeseCutoff = 190 + params.brightness * 1400;
    filter.frequency.setValueAtTime(reeseCutoff + velNorm * 320, startTime);
    filter.frequency.exponentialRampToValueAtTime(
      Math.max(120, reeseCutoff * 0.72),
      startTime + 0.3
    );
    filter.Q.value = 1.6;
  } else if (isOrganBass) {
    const organCutoff = 900 + params.brightness * 2800;
    filter.frequency.setValueAtTime(Math.min(5500, organCutoff * 1.45), startTime);
    filter.frequency.exponentialRampToValueAtTime(
      Math.max(420, organCutoff * 0.55),
      startTime + 0.14
    );
    filter.Q.value = 1.1;
  } else if (isSynth) {
    const synthCutoff = 380 + params.brightness * 5600;
    filter.frequency.setValueAtTime(Math.min(9000, synthCutoff + velNorm * 900), startTime);
    filter.Q.value = 0.85;
  } else {
    const warmBase =
      params.preset === 'studio'
        ? 620 + params.brightness * 2600
        : params.preset === 'bright'
        ? 750 + params.brightness * 3200
        : 420 + params.brightness * 2200;
    const peakCutoff = Math.min(6200, warmBase + velNorm * 1100);
    filter.frequency.setValueAtTime(peakCutoff, startTime);
    filter.frequency.exponentialRampToValueAtTime(
      Math.max(280, warmBase * 0.65),
      startTime + 0.35
    );
    filter.Q.value = 0.6;
  }

  const env = ctx.createGain();
  const attack = Math.max(isOrganBass ? 0.003 : 0.006, Math.min(0.35, params.attack));
  const release = Math.max(0.05, Math.min(0.28, params.release));
  const peakTime = startTime + attack;
  env.gain.setValueAtTime(0.0001, startTime);
  env.gain.linearRampToValueAtTime(amp, peakTime);

  const oscs: OscillatorNode[] = [];
  const addOsc = (
    type: OscillatorType,
    ratio: number,
    gainAmt: number,
    decaySec?: number,
    detuneCents = 0
  ) => {
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq * ratio, startTime);
    if (detuneCents !== 0) osc.detune.setValueAtTime(detuneCents, startTime);
    g.gain.setValueAtTime(gainAmt, startTime);
    if (decaySec) g.gain.exponentialRampToValueAtTime(0.001, startTime + decaySec);
    osc.connect(g);
    g.connect(filter);
    osc.start(startTime);
    oscs.push(osc);
  };

  switch (params.preset) {
    case 'grand':
      addOsc('sine', 1, 0.72);
      addOsc('triangle', 1, 0.24);
      addOsc('sine', 2, 0.1, 0.22);
      break;
    case 'studio':
      addOsc('triangle', 1, 0.52);
      addOsc('sine', 1, 0.48);
      addOsc('triangle', 2, 0.18, 0.18);
      addOsc('sine', 3, 0.06, 0.09);
      break;
    case 'rhodes':
      addOsc('sine', 1, 0.82);
      addOsc('triangle', 1, 0.16);
      addOsc('sine', 2, 0.08, 0.24);
      break;
    case 'bright':
      addOsc('triangle', 1, 0.62);
      addOsc('sine', 2, 0.26, 0.3);
      addOsc('sine', 3, 0.08, 0.14);
      break;
    case 'synth-square':
      addOsc('square', 1, 0.42);
      break;
    case 'synth-sine':
      addOsc('sine', 1, 0.88);
      break;
    case 'synth-saw':
      addOsc('sawtooth', 1, 0.44);
      break;
    case 'synth-triangle':
      addOsc('triangle', 1, 0.82);
      break;
    case 'bass-reese':
      addOsc('sawtooth', 0.5, 0.36, undefined, -14);
      addOsc('sawtooth', 0.5, 0.36, undefined, 14);
      addOsc('sine', 0.5, 0.52);
      addOsc('triangle', 1, 0.14, undefined, 5);
      break;
    case 'bass-organ':
      addOsc('sine', 0.5, 0.58);
      addOsc('sine', 1, 0.54);
      addOsc('triangle', 2, 0.38, 0.18);
      addOsc('sine', 3, 0.28, 0.11);
      addOsc('sine', 4, 0.16, 0.055);
      break;
    default:
      addOsc('sine', 1, 0.72);
      addOsc('triangle', 1, 0.24);
      break;
  }

  filter.connect(env);
  env.connect(dest);

  const reverbScale = isReese ? 0.14 : isOrganBass ? 0.22 : 0.45;
  if (params.reverb > 0.02) {
    const send = ctx.createGain();
    send.gain.value = Math.min(0.4, params.reverb * reverbScale);
    env.connect(send);
    send.connect(reverbSendDest);
  }

  const noteOffTime = Math.max(peakTime + 0.01, startTime + durationSec);
  const decayTarget = isReese || isSynth ? amp * 0.85 : isOrganBass ? amp * 0.36 : amp * 0.48;
  if (noteOffTime > peakTime + 0.02) {
    env.gain.exponentialRampToValueAtTime(Math.max(0.0005, decayTarget), noteOffTime);
  } else {
    env.gain.setValueAtTime(amp, noteOffTime);
  }
  env.gain.exponentialRampToValueAtTime(0.0001, noteOffTime + release);
  const endTime = noteOffTime + release + 0.04;
  oscs.forEach((osc) => osc.stop(endTime));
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
  const bytesPerSample = 2;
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
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);

  const ch0 = buffer.getChannelData(0);
  const ch1 = numChannels > 1 ? buffer.getChannelData(1) : ch0;
  let offset = 44;
  for (let i = 0; i < length; i++) {
    const s0 = Math.max(-1, Math.min(1, ch0[i]));
    view.setInt16(offset, s0 < 0 ? s0 * 0x8000 : s0 * 0x7fff, true);
    offset += 2;
    if (numChannels > 1) {
      const s1 = Math.max(-1, Math.min(1, ch1[i]));
      view.setInt16(offset, s1 < 0 ? s1 * 0x8000 : s1 * 0x7fff, true);
      offset += 2;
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
  const encoder = new Mp3Encoder(numChannels, sampleRate, 192);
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
  format: AudioExportFormat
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

  const compressor = offline.createDynamicsCompressor();
  compressor.threshold.value = -14;
  compressor.knee.value = 16;
  compressor.ratio.value = 3;
  compressor.attack.value = 0.006;
  compressor.release.value = 0.12;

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

  for (const track of activeTracks) {
    if (track.kind === 'vst') {
      const events = collectTrackOfflineEvents(track);
      if (events.length === 0) continue;

      if (hostHealth.connected) {
        const renderRes = await vstBridge.renderTrackWav(track.id, state.bpm, durationSec, events);
        if (renderRes.ok) {
          try {
            const decoded = await offline.decodeAudioData(renderRes.wav);
            const src = offline.createBufferSource();
            src.buffer = decoded;
            const gain = offline.createGain();
            // Match live VST headroom (~0.72 after masterGain=0.85) without crushing Vital's dynamics
            gain.gain.value = Math.max(0, Math.min(1, track.volume)) * 0.85;
            src.connect(gain);
            gain.connect(masterGain);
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
        vstFallbackReason = 'VST3 host is not connected. Used preview sound for VST3 tracks.';
      }

      // Fallback to preview synth only when desktop VST3 host is unavailable or failed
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
              compressor,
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

    if (track.kind === 'instrument') {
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
            scheduleOfflinePianoNote(
              offline,
              compressor,
              reverbNode,
              track.pianoParams,
              note.pitch,
              note.velocity,
              track.volume,
              startTime,
              durSec
            );
          }
        }
      }
    }

    for (const aClip of track.audioClips ?? []) {
      const buffer = await getDecodedAudioBuffer(aClip.audioAssetId);
      if (!buffer) continue;
      const startTime = Math.max(0, aClip.startBeat * secPerBeat);
      const safeOffset = Math.max(0, Math.min(buffer.duration - 0.01, aClip.offsetSec));
      const remaining = Math.min(aClip.lengthBeats * secPerBeat, buffer.duration - safeOffset);
      if (remaining <= 0.01) continue;
      const src = offline.createBufferSource();
      src.buffer = buffer;
      const gain = offline.createGain();
      gain.gain.value = Math.max(0, Math.min(1, track.volume));
      src.connect(gain);
      gain.connect(compressor);
      src.start(startTime, safeOffset, remaining);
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
