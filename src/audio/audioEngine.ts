import {
  AudioClip,
  PianoParams,
  SAMPLER_BASE_PITCH,
  SamplerPad,
  Track,
  VstPreviewParams,
  getTrackDompicWaveParams,
  getTrackFxParams,
  applyPianoShapeToDompicWaveParams,
  clampTrackVolume,
  evaluateAudioFadeGain,
} from '../types/daw';
import {
  applyAutomationValueToFxParams,
  evaluateAutomationCurve,
} from '../types/automation';
import { midiToFrequency } from '../utils/music';
import { getDecodedAudioBuffer, preloadAudioAssetForContext } from './audioStore';
import { getAutoTunedBuffer } from './autoTune';
import { getTimeStretchedBuffer } from './timeStretch';
import { dompicModRuntime } from './dompicModRuntime';
import { DompicWaveFxBus, spawnDompicWaveVoice } from './dompicWaveEngine';
import { spawnInstrumentVoice } from './instruments';
import { spawnMiniPluginVoice } from './miniPlugins';
import { preloadInstrumentSamples } from './realSamples';
import {
  findLoadedDrumSample,
  getDompicDrumKit,
  preloadDrumKitSamples,
  triggerSynthesizedDrumFallback,
} from './drumKits';
import { getTrackDompicDrumsParams, normalizeMiniPluginParams } from '../types/daw';
import { TrackFxBus } from './trackFxEngine';
import { vstBridge, webMidiManager } from './vstBridge';

interface ActiveVoice {
  stop: (immediate?: boolean) => void;
  endTime: number;
  glideToPitch?: (targetPitch: number, slideStartTime: number, slideEndTime: number) => void;
}

interface ScheduledVoiceMeta {
  trackId: string;
  startTime: number;
  endTime: number;
  voice: ActiveVoice;
}

class StudioAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private reverbNode: ConvolverNode | null = null;
  private reverbFilter: BiquadFilterNode | null = null;
  private reverbMasterGain: GainNode | null = null;
  private activeVoices = new Map<string, ActiveVoice>();
  private pluginLastPitch = new Map<string, number>();
  private instrumentLastPitch = new Map<string, number>();
  private dompicLastPitch = new Map<string, number>();
  private dompicHeldNotes = new Map<
    string,
    { voiceKey: string; pitches: number[]; glideSec: number }
  >();
  private arpLiveStates = new Map<
    string,
    { notes: Set<number>; voice: ActiveVoice | null; velocity: number; fxInput: AudioNode; params: PianoParams }
  >();
  private scheduledVoices = new Set<ActiveVoice>();
  private scheduledVoiceMeta: ScheduledVoiceMeta[] = [];
  private scheduledTimers = new Set<number>();
  private activeAudioSources = new Set<AudioBufferSourceNode>();
  private previewSource: AudioBufferSourceNode | null = null;
  private desktopHostConnected = false;
  private nativeSequencerSupported = false;
  private playbackGeneration = 0;
  private currentBpm = 120;
  private dompicBuses = new Map<string, DompicWaveFxBus>();
  private trackFxBuses = new Map<string, TrackFxBus>();
  private tracksById = new Map<string, Track>();
  private mergedChildPreNodes = new Map<string, { gain: GainNode; panner: StereoPannerNode; parentId: string }>();
  private trackOutputGains = new Map<string, GainNode>();
  private trackOutputPanners = new Map<string, StereoPannerNode>();
  private sidechainSmoothGain = new Map<string, number>();
  private trackModVolume = new Map<string, number>();
  private trackDuckFactor = new Map<string, number>();
  private trackSourceLevel = new Map<string, number>();
  private levelScratch = new Uint8Array(64);
  private lastResumeAttemptMs = 0;
  private lastFxAutoUpdateMs = 0;
  private lastVoicePruneMs = 0;
  private activeDrumHatChokes = new Map<string, Array<{ gain: GainNode; src?: AudioBufferSourceNode }>>();
  private drumPunchCurve: Float32Array<ArrayBuffer> | null = null;
  private lastDrumPunch = -1;
  private lastTrackGainTarget = new Map<string, number>();
  private lastTrackPanTarget = new Map<string, number>();

  setDesktopHostConnected(connected: boolean, apiLevel = 1): void {
    this.desktopHostConnected = connected;
    this.nativeSequencerSupported = connected && apiLevel >= 2;
  }

  setBpm(bpm: number): void {
    this.currentBpm = Math.max(40, Math.min(240, bpm || 120));
  }

  getBpm(): number {
    return this.currentBpm;
  }

  private getOrCreateTrackOutputGain(trackId: string, initialVolume = 1, initialPan = 0): GainNode {
    const ctx = this.ensureContext();
    let gain = this.trackOutputGains.get(trackId);
    let panner = this.trackOutputPanners.get(trackId);
    if (!gain) {
      gain = ctx.createGain();
      gain.gain.value = clampTrackVolume(initialVolume);
      const target = this.compressor ?? ctx.destination;
      if (typeof ctx.createStereoPanner === 'function') {
        panner = ctx.createStereoPanner();
        panner.pan.value = Math.max(-1, Math.min(1, initialPan));
        gain.connect(panner);
        panner.connect(target);
        this.trackOutputPanners.set(trackId, panner);
      } else {
        gain.connect(target);
      }
      this.trackOutputGains.set(trackId, gain);
    }
    return gain;
  }

  syncProjectTracks(tracks: Track[]): void {
    const nextMap = new Map<string, Track>();
    for (const t of tracks) {
      nextMap.set(t.id, t);
    }
    this.tracksById = nextMap;
    // Clean up stale child pre-nodes whose parent unmerged, changed, or was deleted
    for (const [childId, entry] of this.mergedChildPreNodes.entries()) {
      const child = nextMap.get(childId);
      const parent = child?.groupParentId ? nextMap.get(child.groupParentId) : undefined;
      if (!child || !parent || !parent.mergeGroupEffects || parent.id !== entry.parentId) {
        try {
          entry.gain.disconnect();
          entry.panner.disconnect();
        } catch {
          // Already disconnected
        }
        this.mergedChildPreNodes.delete(childId);
      }
    }
  }

  private getEffectiveFxTarget(track: Track): Track {
    if (track.groupParentId && track.groupParentId !== track.id) {
      const parent = this.tracksById.get(track.groupParentId);
      if (parent && parent.mergeGroupEffects) {
        return parent;
      }
    }
    return track;
  }

  private ensureRawTrackFxBus(track: Track): TrackFxBus {
    const ctx = this.ensureContext();
    const trackOut = this.getOrCreateTrackOutputGain(track.id, track.muted ? 0 : track.volume, track.pan ?? 0);
    const panner = this.trackOutputPanners.get(track.id);
    const hasPanAuto = (track.automation?.lanes?.['pan']?.length ?? 0) > 0;
    if (panner && !hasPanAuto) {
      panner.pan.setTargetAtTime(Math.max(-1, Math.min(1, track.pan ?? 0)), ctx.currentTime, 0.012);
    }
    const hasVolAuto = (track.automation?.lanes?.['volume']?.length ?? 0) > 0;
    const hasSidechain = Boolean(track.sidechain?.sourceTrackId);
    if (!hasVolAuto && !hasSidechain) {
      trackOut.gain.setTargetAtTime(track.muted ? 0 : clampTrackVolume(track.volume), ctx.currentTime, 0.015);
    }
    const fxParams = getTrackFxParams(track);
    let bus = this.trackFxBuses.get(track.id);
    if (!bus) {
      bus = new TrackFxBus(ctx, trackOut, fxParams, this.currentBpm);
      this.trackFxBuses.set(track.id, bus);
    } else {
      bus.update(fxParams, this.currentBpm, false);
    }
    return bus;
  }

  private getOrUpdateTrackFxBus(track: Track): TrackFxBus {
    const ctx = this.ensureContext();
    const target = this.getEffectiveFxTarget(track);
    const targetBus = this.ensureRawTrackFxBus(target);

    if (target.id !== track.id) {
      // Child feeds its own volume/pan/mute straight into Parent's shared group TrackFxBus!
      let entry = this.mergedChildPreNodes.get(track.id);
      if (!entry || entry.parentId !== target.id) {
        if (entry) {
          try {
            entry.gain.disconnect();
            entry.panner.disconnect();
          } catch {
            // Already disconnected
          }
        }
        const gain = ctx.createGain();
        const panner = ctx.createStereoPanner();
        gain.connect(panner);
        panner.connect(targetBus.input);
        entry = { gain, panner, parentId: target.id };
        this.mergedChildPreNodes.set(track.id, entry);
      }
      entry.gain.gain.setTargetAtTime(track.muted ? 0 : clampTrackVolume(track.volume), ctx.currentTime, 0.012);
      entry.panner.pan.setTargetAtTime(Math.max(-1, Math.min(1, track.pan ?? 0)), ctx.currentTime, 0.012);
      return {
        input: entry.gain,
        analyser: targetBus.analyser,
        update: (...args: Parameters<TrackFxBus['update']>) => targetBus.update(...args),
        disconnect: () => {},
      } as unknown as TrackFxBus;
    }

    return targetBus;
  }

  syncTrackFx(track: Track, bpm: number): void {
    this.currentBpm = Math.max(40, Math.min(240, bpm || 120));
    if (!this.ctx) return;
    const bus = this.trackFxBuses.get(track.id);
    if (bus) {
      bus.update(getTrackFxParams(track), this.currentBpm, false);
    }
  }

  disposeTrackFx(trackId: string): void {
    const childEntry = this.mergedChildPreNodes.get(trackId);
    if (childEntry) {
      try {
        childEntry.gain.disconnect();
        childEntry.panner.disconnect();
      } catch {
        // Ignore
      }
      this.mergedChildPreNodes.delete(trackId);
    }
    const bus = this.trackFxBuses.get(trackId);
    if (bus) {
      bus.disconnect();
      this.trackFxBuses.delete(trackId);
    }
    const gain = this.trackOutputGains.get(trackId);
    if (gain) {
      try {
        gain.disconnect();
      } catch {
        // Ignore
      }
      this.trackOutputGains.delete(trackId);
    }
    const panner = this.trackOutputPanners.get(trackId);
    if (panner) {
      try {
        panner.disconnect();
      } catch {
        // Ignore
      }
      this.trackOutputPanners.delete(trackId);
    }
    this.sidechainSmoothGain.delete(trackId);
    this.trackModVolume.delete(trackId);
    this.trackDuckFactor.delete(trackId);
    this.trackSourceLevel.delete(trackId);
  }

  getTrackFxAnalyser(trackId: string): AnalyserNode | null {
    return this.trackFxBuses.get(trackId)?.analyser ?? null;
  }

  ensureTrackFxAnalyser(track: Track): AnalyserNode | null {
    return this.getOrUpdateTrackFxBus(track).analyser;
  }

  getTrackCompressorTelemetry(trackId: string) {
    return this.trackFxBuses.get(trackId)?.getCompressorTelemetry() ?? null;
  }

  /**
   * Computes an RMS volume level (0..1) of a track in real-time from its analyser.
   */
  getTrackLiveLevel(trackId: string): number {
    const analyser = this.getTrackFxAnalyser(trackId) ?? this.getDompicWaveAnalyser(trackId);
    if (!analyser) return 0;
    analyser.getByteTimeDomainData(this.levelScratch);
    let sumSquares = 0;
    for (let i = 0; i < this.levelScratch.length; i++) {
      const norm = (this.levelScratch[i] - 128) / 128;
      sumSquares += norm * norm;
    }
    const rms = Math.sqrt(sumSquares / this.levelScratch.length);
    return Math.min(1, rms * 2.8);
  }

  getTrackModulatedVolume(trackId: string): number | null {
    return this.trackModVolume.get(trackId) ?? null;
  }

  getTrackDuckFactor(trackId: string): number {
    return this.trackDuckFactor.get(trackId) ?? 1;
  }

  getTrackCachedSourceLevel(trackId: string): number {
    return this.trackSourceLevel.get(trackId) ?? this.getTrackLiveLevel(trackId);
  }

  /**
   * Evaluates automation curves for all tracks at currentBeat, applies sidechain ducking,
   * and adjusts track output gains and FX parameters in real time.
   */
  updateLiveAutomationAndSidechain(
    tracks: Track[],
    currentBeat: number,
    options?: { evaluateFx?: boolean; ensureContext?: boolean }
  ): void {
    if (!this.ctx) {
      if (options?.ensureContext) {
        // Don't force-create AudioContext during idle mount before user gesture
        return;
      }
      return;
    }
    const evaluateFx = options?.evaluateFx ?? true;
    const now = this.ctx.currentTime;
    const hasSolo = tracks.some((t) => t.solo);

    for (const track of tracks) {
      const outputGain = this.getOrCreateTrackOutputGain(track.id, track.muted ? 0 : track.volume, track.pan ?? 0);
      const panner = this.trackOutputPanners.get(track.id);
      const panCurve = track.automation?.lanes?.['pan'];
      const hasPanAuto = Boolean(panCurve && panCurve.length > 0);
      if (panner) {
        const effPan = Math.max(
          -1,
          Math.min(
            1,
            hasPanAuto
              ? evaluateAutomationCurve(panCurve!, currentBeat, ((track.pan ?? 0) + 1) * 0.5) * 2 - 1
              : track.pan ?? 0
          )
        );
        const prevPan = this.lastTrackPanTarget.get(track.id);
        if (hasPanAuto || prevPan === undefined || Math.abs(prevPan - effPan) > 0.001) {
          panner.pan.setTargetAtTime(effPan, now, 0.012);
          this.lastTrackPanTarget.set(track.id, effPan);
        }
      }

      // 1. Calculate effective volume (from static slider or volume automation curve)
      let modVolume = track.volume;
      const volCurve = track.automation?.lanes?.['volume'];
      const hasVolAuto = Boolean(volCurve && volCurve.length > 0);
      if (hasVolAuto) {
        modVolume = evaluateAutomationCurve(volCurve!, currentBeat, track.volume);
      }

      // 2. Calculate Sidechain ducking
      // The connected source track ducks THIS track's volume when the source plays
      let duck = 1;
      const hasSidechain = Boolean(track.sidechain?.sourceTrackId);
      if (hasSidechain && track.sidechain?.sourceTrackId) {
        const srcLevel = this.getTrackLiveLevel(track.sidechain.sourceTrackId);
        this.trackSourceLevel.set(track.sidechain.sourceTrackId, srcLevel);
        const amount = Math.max(0, Math.min(1, track.sidechain.amount ?? 0.75));
        const releaseMs = Math.max(20, Math.min(800, track.sidechain.releaseMs ?? 180));
        const targetDuck = Math.max(0.01, 1 - Math.min(1, srcLevel * 1.7) * amount);
        const prevDuck = this.sidechainSmoothGain.get(track.id) ?? 1;
        // Fast attack when ducking, release speed scaled directly by releaseMs
        const attackAlpha = 0.55;
        const relAlpha = Math.max(0.015, Math.min(0.35, 16 / releaseMs));
        duck = targetDuck < prevDuck
          ? prevDuck + (targetDuck - prevDuck) * attackAlpha
          : prevDuck + (targetDuck - prevDuck) * relAlpha;
        this.sidechainSmoothGain.set(track.id, duck);
        modVolume *= duck;
      } else if (this.sidechainSmoothGain.has(track.id)) {
        this.sidechainSmoothGain.delete(track.id);
      }

      const clampedMod = clampTrackVolume(modVolume);
      this.trackDuckFactor.set(track.id, duck);
      this.trackModVolume.set(track.id, clampedMod);

      const isSilenced = track.muted || (hasSolo && !track.solo);
      const targetGain = isSilenced ? 0 : clampedMod;
      const prevGain = this.lastTrackGainTarget.get(track.id);
      if (hasVolAuto || hasSidechain || prevGain === undefined || Math.abs(prevGain - targetGain) > 0.001) {
        outputGain.gain.setTargetAtTime(targetGain, now, 0.015);
        this.lastTrackGainTarget.set(track.id, targetGain);
      }
    }

    // 3. Automated FX parameters (filter cutoff, reverb mix, delay feedback, etc.)
    // Throttled to ~25Hz so Web Audio never builds up thousands of automation events per second.
    if (evaluateFx) {
      const perfNow = performance.now();
      if (perfNow - this.lastFxAutoUpdateMs >= 40) {
        this.lastFxAutoUpdateMs = perfNow;
        for (const track of tracks) {
          if (!track.automation?.lanes) continue;
          const bus = this.trackFxBuses.get(track.id);
          if (!bus) continue;
          let updatedFx = getTrackFxParams(track);
          let fxChanged = false;
          for (const [targetId, points] of Object.entries(track.automation.lanes)) {
            if (targetId === 'volume' || !points || points.length === 0) continue;
            if (targetId.startsWith('fx.')) {
              const val = evaluateAutomationCurve(points, currentBeat, 0.5);
              updatedFx = applyAutomationValueToFxParams(updatedFx, targetId, val);
              fxChanged = true;
            }
          }
          if (fxChanged) {
            bus.update(updatedFx, this.currentBpm, false);
          }
        }
      }
    }
  }

  private getOrUpdateDompicBus(track: Track): DompicWaveFxBus {
    const ctx = this.ensureContext();
    const trackFxBus = this.getOrUpdateTrackFxBus(track);
    const params =
      track.kind === 'instrument' && track.pianoParams.dompicWaveParams
        ? applyPianoShapeToDompicWaveParams(track.pianoParams.dompicWaveParams, track.pianoParams)
        : getTrackDompicWaveParams(track);
    for (const osc of params.oscillators) {
      if (osc.sampleAssetId) {
        void preloadAudioAssetForContext(osc.sampleAssetId, ctx);
      }
    }
    let bus = this.dompicBuses.get(track.id);
    if (!bus) {
      bus = new DompicWaveFxBus(ctx, trackFxBus.input, params.fx, this.currentBpm, params.masterGain, params, track.id);
      this.dompicBuses.set(track.id, bus);
    } else {
      bus.update(params.fx, this.currentBpm, params.masterGain, false, params, track.id);
    }
    return bus;
  }

  prepareInstrumentTrack(preset: PianoParams['preset']): void {
    const ctx = this.ctx;
    void preloadInstrumentSamples(preset, ctx ?? undefined);
  }

  syncInstrumentTrack(track: Track, bpm: number): void {
    this.currentBpm = Math.max(40, Math.min(240, bpm || 120));
    if (!this.ctx || track.kind !== 'instrument') return;
    if (track.pianoParams.dompicWaveParams) {
      const bus = this.dompicBuses.get(track.id);
      if (bus) {
        const shaped = applyPianoShapeToDompicWaveParams(track.pianoParams.dompicWaveParams, track.pianoParams);
        bus.update(shaped.fx, this.currentBpm, shaped.masterGain, false, shaped, track.id);
      }
    } else {
      const staleBus = this.dompicBuses.get(track.id);
      if (staleBus) {
        staleBus.disconnect();
        this.dompicBuses.delete(track.id);
      }
    }
  }

  syncDompicWaveTrack(track: Track, bpm: number): void {
    this.currentBpm = Math.max(40, Math.min(240, bpm || 120));
    if (!this.ctx) return;
    this.syncTrackFx(track, this.currentBpm);
    if (track.kind !== 'dompicwave') return;
    const bus = this.dompicBuses.get(track.id);
    if (bus) {
      const params = getTrackDompicWaveParams(track);
      bus.update(params.fx, this.currentBpm, params.masterGain, false, params);
    }
  }

  disposeDompicWaveTrack(trackId: string): void {
    const bus = this.dompicBuses.get(trackId);
    if (bus) {
      bus.disconnect();
      this.dompicBuses.delete(trackId);
    }
    this.disposeTrackFx(trackId);
    this.lastTrackGainTarget.delete(trackId);
    this.lastTrackPanTarget.delete(trackId);
  }

  getDompicWaveAnalyser(trackId: string): AnalyserNode | null {
    return this.dompicBuses.get(trackId)?.analyser ?? null;
  }

  ensureDompicWaveAnalyser(track: Track): AnalyserNode | null {
    if (track.kind !== 'dompicwave') return null;
    return this.getOrUpdateDompicBus(track).analyser;
  }

  getDompicWaveCompressorTelemetry(trackId: string) {
    return this.dompicBuses.get(trackId)?.getCompressorTelemetry() ?? null;
  }

  private ensureContext(): AudioContext {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AudioCtx({ latencyHint: 'playback' });

      this.compressor = this.ctx.createDynamicsCompressor();
      this.compressor.threshold.value = -8;
      this.compressor.knee.value = 18;
      this.compressor.ratio.value = 2.2;
      this.compressor.attack.value = 0.014;
      this.compressor.release.value = 0.18;

      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = 0.8;

      this.compressor.connect(this.masterGain);
      this.masterGain.connect(this.ctx.destination);

      // Warm, damped studio room reverb (low-passed so it never sounds metallic/clangy)
      this.reverbNode = this.ctx.createConvolver();
      this.reverbNode.buffer = this.createImpulseResponse(this.ctx, 1.15, 3.4);

      this.reverbFilter = this.ctx.createBiquadFilter();
      this.reverbFilter.type = 'lowpass';
      this.reverbFilter.frequency.value = 1900;
      this.reverbFilter.Q.value = 0.5;

      this.reverbMasterGain = this.ctx.createGain();
      this.reverbMasterGain.gain.value = 0.2;

      this.reverbNode.connect(this.reverbFilter);
      this.reverbFilter.connect(this.reverbMasterGain);
      this.reverbMasterGain.connect(this.compressor);
    }
    const state = this.ctx.state as string;
    if (state === 'suspended' || state === 'interrupted') {
      const nowMs = performance.now();
      if (nowMs - this.lastResumeAttemptMs > 500) {
        this.lastResumeAttemptMs = nowMs;
        void this.ctx.resume().catch(() => {
          // Ignore resume errors before user gesture
        });
      }
    }
    return this.ctx;
  }

  getExistingContext(): AudioContext | null {
    return this.ctx;
  }

  async resumeContext(): Promise<void> {
    const ctx = this.ensureContext();
    const state = ctx.state as string;
    if (state === 'suspended' || state === 'interrupted') {
      try {
        await ctx.resume();
      } catch {
        // Ignore resume errors (e.g., before user gesture)
      }
    }
  }

  getCurrentTime(): number {
    return this.ctx ? this.ctx.currentTime : 0;
  }

  getContextState(): string {
    return this.ctx?.state ?? 'uninitialized';
  }

  private createImpulseResponse(ctx: AudioContext, duration: number, decay: number): AudioBuffer {
    const length = Math.floor(ctx.sampleRate * duration);
    const impulse = ctx.createBuffer(2, length, ctx.sampleRate);
    // One-pole low-pass inside impulse generation so high-frequency harshness is removed upfront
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

  private trackScheduledVoice(voice: ActiveVoice, trackId?: string, startTime?: number): void {
    const now = this.ctx?.currentTime ?? 0;
    const nowMs = performance.now();
    // Lazily prune expired voices instead of creating one setTimeout per note
    if (nowMs - this.lastVoicePruneMs > 250 || this.scheduledVoices.size > 40) {
      this.lastVoicePruneMs = nowMs;
      for (const v of this.scheduledVoices) {
        if (v.endTime < now - 0.1) {
          this.scheduledVoices.delete(v);
        }
      }
      this.scheduledVoiceMeta = this.scheduledVoiceMeta.filter((m) => m.endTime >= now - 0.1);
    }
    // Hard safety cap so tab wake-up or dense chords can never freeze the audio thread
    const MAX_SCHEDULED_VOICES = 48;
    if (this.scheduledVoices.size >= MAX_SCHEDULED_VOICES) {
      const oldest = this.scheduledVoices.values().next().value;
      if (oldest) {
        oldest.stop(true);
        this.scheduledVoices.delete(oldest);
      }
    }
    this.scheduledVoices.add(voice);
    if (trackId && startTime !== undefined && voice.glideToPitch) {
      this.scheduledVoiceMeta.push({ trackId, startTime, endTime: voice.endTime, voice });
    }
  }

  /**
   * FL Studio-style Slide Note: glides pitch of all overlapping voices on the same track.
   */
  scheduleSlideNote(track: Track, targetPitch: number, startTime: number, durationSec: number): void {
    const ctx = this.ensureContext();
    if (startTime < ctx.currentTime - 0.25) return;
    const safeStart = Math.max(ctx.currentTime + 0.002, startTime);
    const safeDur = Math.max(0.01, durationSec);
    const slideEnd = safeStart + safeDur;
    for (const meta of this.scheduledVoiceMeta) {
      if (meta.trackId !== track.id) continue;
      if (meta.startTime <= safeStart + 0.02 && meta.endTime > safeStart) {
        meta.voice.glideToPitch?.(targetPitch, safeStart, slideEnd);
      }
    }
  }

  /**
   * Triggers a live note (from playable piano, piano roll click, or computer keyboard).
   */
  noteOn(track: Track, pitch: number, velocity = 100): void {
    const voiceKey = `${track.id}:${pitch}`;
    const prev = this.activeVoices.get(voiceKey);
    if (prev) {
      prev.stop(true);
      this.activeVoices.delete(voiceKey);
    }

    if (track.kind === 'vst') {
      if (this.desktopHostConnected) {
        void vstBridge.sendMidiNote(track.id, pitch, velocity, true, track.vstParams.midiChannel);
      }
      if (track.vstParams.midiOutputId) {
        webMidiManager.sendNoteOn(track.vstParams.midiOutputId, pitch, velocity, track.vstParams.midiChannel);
      }
      if (!this.desktopHostConnected && track.vstParams.previewEnabled && !track.muted) {
        const fxBus = this.getOrUpdateTrackFxBus(track);
        const voice = this.spawnVstPreviewVoice(track.vstParams, pitch, velocity, 1, fxBus.input);
        this.activeVoices.set(voiceKey, voice);
      }
      return;
    }

    if (track.kind === 'sampler') {
      if (track.muted) return;
      const padIdx = pitch - SAMPLER_BASE_PITCH;
      const pad = track.samplerPads?.[padIdx];
      if (!pad?.audioAssetId) return;
      const fxBus = this.getOrUpdateTrackFxBus(track);
      this.triggerSamplerPad(pad, velocity, 1, fxBus.input);
      return;
    }

    if (track.kind === 'dompicdrums') {
      if (track.muted) return;
      const padIdx = pitch - SAMPLER_BASE_PITCH;
      if (padIdx < 0 || padIdx >= 16) return;
      const fxBus = this.getOrUpdateTrackFxBus(track);
      this.triggerDompicDrumHit(track, padIdx, velocity, fxBus.input);
      return;
    }

    if (track.kind === 'dompicwave') {
      if (track.muted) return;
      const ctx = this.ensureContext();
      const bus = this.getOrUpdateDompicBus(track);
      const dwParams = getTrackDompicWaveParams(track);
      const glideSec = dwParams.glide > 0.005 ? 0.008 + Math.pow(dwParams.glide, 1.4) * 0.55 : 0;
      const prevPitch = this.dompicLastPitch.get(track.id);
      this.dompicLastPitch.set(track.id, pitch);

      const held = this.dompicHeldNotes.get(track.id);
      if (dwParams.legato && held && held.pitches.length > 0) {
        const existingVoice = this.activeVoices.get(held.voiceKey);
        if (existingVoice?.glideToPitch) {
          const now = ctx.currentTime;
          existingVoice.glideToPitch(pitch, now, now + Math.max(0.008, glideSec));
          if (!held.pitches.includes(pitch)) held.pitches.push(pitch);
          held.glideSec = glideSec;
          return;
        }
      }

      if (dwParams.voices === 1 && held) {
        const prevVoice = this.activeVoices.get(held.voiceKey);
        if (prevVoice) {
          prevVoice.stop(true);
          this.activeVoices.delete(held.voiceKey);
        }
        this.dompicHeldNotes.delete(track.id);
      }

      dompicModRuntime.recordNoteOn(track.id, pitch, velocity);
      const voice = spawnDompicWaveVoice(
        ctx,
        bus.input,
        dwParams,
        this.currentBpm,
        pitch,
        velocity,
        1,
        undefined,
        undefined,
        glideSec > 0 ? prevPitch : undefined
      );
      this.activeVoices.set(voiceKey, voice);
      if (dwParams.legato || dwParams.voices === 1) {
        this.dompicHeldNotes.set(track.id, { voiceKey, pitches: [pitch], glideSec });
      }
      return;
    }

    if (track.kind === 'plugin') {
      if (track.muted) return;
      const ctx = this.ensureContext();
      const fxBus = this.getOrUpdateTrackFxBus(track);
      const pluginParams = normalizeMiniPluginParams(track.pluginParams, track.pluginId);
      const prevPitch = this.pluginLastPitch.get(track.id);
      this.pluginLastPitch.set(track.id, pitch);
      const voice = spawnMiniPluginVoice(
        ctx,
        fxBus.input,
        pluginParams,
        pitch,
        velocity,
        1,
        undefined,
        undefined,
        prevPitch
      );
      this.activeVoices.set(voiceKey, voice);
      return;
    }

    if (track.muted) return;
    if (track.pianoParams.dompicWaveParams) {
      const ctx = this.ensureContext();
      const bus = this.getOrUpdateDompicBus(track);
      const shaped = applyPianoShapeToDompicWaveParams(track.pianoParams.dompicWaveParams, track.pianoParams);
      const voice = spawnDompicWaveVoice(ctx, bus.input, shaped, this.currentBpm, pitch, velocity, 1.05);
      this.activeVoices.set(voiceKey, voice);
      return;
    }
    const ctx = this.ensureContext();
    void preloadInstrumentSamples(track.pianoParams.preset, ctx);
    const fxBus = this.getOrUpdateTrackFxBus(track);

    // Arps play on ONE unified layer: single held note keeps built-in solo pattern; 2+ held notes arpeggiate the chord!
    if (track.pianoParams.preset.startsWith('arp-')) {
      let arpState = this.arpLiveStates.get(track.id);
      if (!arpState) {
        arpState = {
          notes: new Set<number>(),
          voice: null,
          velocity,
          fxInput: fxBus.input,
          params: track.pianoParams,
        };
        this.arpLiveStates.set(track.id, arpState);
      }
      arpState.notes.add(pitch);
      arpState.velocity = velocity;
      arpState.fxInput = fxBus.input;
      arpState.params = track.pianoParams;

      if (arpState.voice) {
        arpState.voice.stop(true);
        arpState.voice = null;
      }
      const sorted = Array.from(arpState.notes).sort((a, b) => a - b);
      const chordPitches = sorted.length >= 2 ? sorted : undefined;
      arpState.voice = this.spawnPianoVoice(
        track.pianoParams,
        sorted[0],
        arpState.velocity,
        1,
        fxBus.input,
        undefined,
        undefined,
        chordPitches
      );
      return;
    }

    const prevInstPitch = this.instrumentLastPitch.get(track.id);
    this.instrumentLastPitch.set(track.id, pitch);
    const voice = this.spawnPianoVoice(
      track.pianoParams,
      pitch,
      velocity,
      1,
      fxBus.input,
      undefined,
      undefined,
      undefined,
      prevInstPitch
    );
    this.activeVoices.set(voiceKey, voice);
  }

  noteOff(track: Track, pitch: number): void {
    if (
      track.kind === 'instrument' &&
      !track.pianoParams.dompicWaveParams &&
      track.pianoParams.preset.startsWith('arp-')
    ) {
      const arpState = this.arpLiveStates.get(track.id);
      if (arpState) {
        arpState.notes.delete(pitch);
        if (arpState.voice) {
          arpState.voice.stop(arpState.notes.size > 0);
          arpState.voice = null;
        }
        if (arpState.notes.size === 0) {
          this.arpLiveStates.delete(track.id);
        } else {
          const sorted = Array.from(arpState.notes).sort((a, b) => a - b);
          const chordPitches = sorted.length >= 2 ? sorted : undefined;
          arpState.voice = this.spawnPianoVoice(
            arpState.params,
            sorted[0],
            arpState.velocity,
            1,
            arpState.fxInput,
            undefined,
            undefined,
            chordPitches
          );
        }
      }
      return;
    }

    if (track.kind === 'dompicwave') {
      const held = this.dompicHeldNotes.get(track.id);
      if (held) {
        const idx = held.pitches.lastIndexOf(pitch);
        if (idx !== -1) held.pitches.splice(idx, 1);
        if (held.pitches.length > 0 && this.ctx) {
          const existingVoice = this.activeVoices.get(held.voiceKey);
          if (existingVoice?.glideToPitch) {
            const backPitch = held.pitches[held.pitches.length - 1];
            const now = this.ctx.currentTime;
            existingVoice.glideToPitch(backPitch, now, now + Math.max(0.008, held.glideSec));
            return;
          }
        }
        const heldVoice = this.activeVoices.get(held.voiceKey);
        if (heldVoice) {
          heldVoice.stop(false);
          this.activeVoices.delete(held.voiceKey);
        }
        this.dompicHeldNotes.delete(track.id);
        dompicModRuntime.recordNoteOff(track.id, pitch);
        return;
      }
    }

    const voiceKey = `${track.id}:${pitch}`;
    const voice = this.activeVoices.get(voiceKey);
    if (voice) {
      voice.stop(false);
      this.activeVoices.delete(voiceKey);
    }
    if (track.kind === 'dompicwave') {
      dompicModRuntime.recordNoteOff(track.id, pitch);
    }
    if (track.kind === 'vst') {
      if (this.desktopHostConnected) {
        void vstBridge.sendMidiNote(track.id, pitch, 0, false, track.vstParams.midiChannel);
      }
      if (track.vstParams.midiOutputId) {
        webMidiManager.sendNoteOff(track.vstParams.midiOutputId, pitch, track.vstParams.midiChannel);
      }
    }
  }

  /**
   * Schedules a note at an exact Web Audio timestamp for tight, clean playback timing.
   */
  scheduleNote(
    track: Track,
    pitch: number,
    velocity: number,
    startTime: number,
    durationSec: number,
    chordPitches?: number[]
  ): void {
    const ctx = this.ensureContext();
    // Never burst-schedule notes that are already well in the past (e.g. after returning from a backgrounded tab)
    if (startTime < ctx.currentTime - 0.25) return;
    const safeStart = Math.max(ctx.currentTime + 0.002, startTime);
    const safeDur = Math.max(0.05, durationSec);

    if (track.kind === 'vst') {
      const gen = this.playbackGeneration;
      if (this.desktopHostConnected && !this.nativeSequencerSupported) {
        const onDelay = Math.max(0, (safeStart - ctx.currentTime) * 1000);
        const offDelay = Math.max(onDelay + 20, onDelay + safeDur * 1000);
        // Legacy sidecar fallback when apiLevel < 2
        void vstBridge.sendMidiNote(track.id, pitch, velocity, true, track.vstParams.midiChannel, onDelay);
        void vstBridge.sendMidiNote(track.id, pitch, 0, false, track.vstParams.midiChannel, offDelay);
      }
      if (track.vstParams.midiOutputId) {
        const onDelay = Math.max(0, (safeStart - ctx.currentTime) * 1000);
        const offDelay = Math.max(onDelay + 25, onDelay + safeDur * 1000);
        const t1 = window.setTimeout(() => {
          this.scheduledTimers.delete(t1);
          if (gen !== this.playbackGeneration) return;
          webMidiManager.sendNoteOn(track.vstParams.midiOutputId, pitch, velocity, track.vstParams.midiChannel);
        }, onDelay);
        const t2 = window.setTimeout(() => {
          this.scheduledTimers.delete(t2);
          if (gen !== this.playbackGeneration) return;
          webMidiManager.sendNoteOff(track.vstParams.midiOutputId, pitch, track.vstParams.midiChannel);
        }, offDelay);
        this.scheduledTimers.add(t1);
        this.scheduledTimers.add(t2);
      }
      if (!this.desktopHostConnected && track.vstParams.previewEnabled) {
        const fxBus = this.getOrUpdateTrackFxBus(track);
        const voice = this.spawnVstPreviewVoice(
          track.vstParams,
          pitch,
          velocity,
          1,
          fxBus.input,
          safeStart,
          safeDur
        );
        this.trackScheduledVoice(voice, track.id, safeStart);
      }
      return;
    }

    if (track.kind === 'sampler') {
      const padIdx = pitch - SAMPLER_BASE_PITCH;
      const pad = track.samplerPads?.[padIdx];
      if (!pad?.audioAssetId) return;
      const fxBus = this.getOrUpdateTrackFxBus(track);
      this.triggerSamplerPad(pad, velocity, 1, fxBus.input, safeStart, this.playbackGeneration);
      return;
    }

    if (track.kind === 'dompicdrums') {
      const padIdx = pitch - SAMPLER_BASE_PITCH;
      if (padIdx < 0 || padIdx >= 16) return;
      const fxBus = this.getOrUpdateTrackFxBus(track);
      this.triggerDompicDrumHit(track, padIdx, velocity, fxBus.input, safeStart);
      return;
    }

    if (track.kind === 'dompicwave') {
      const bus = this.getOrUpdateDompicBus(track);
      const dwParams = getTrackDompicWaveParams(track);
      const delayMs = Math.max(0, (safeStart - ctx.currentTime) * 1000);
      const prevPitch = this.dompicLastPitch.get(track.id);
      this.dompicLastPitch.set(track.id, pitch);
      dompicModRuntime.recordNoteOn(track.id, pitch, velocity, delayMs, safeDur * 1000);
      const voice = spawnDompicWaveVoice(
        ctx,
        bus.input,
        dwParams,
        this.currentBpm,
        pitch,
        velocity,
        1,
        safeStart,
        safeDur,
        dwParams.glide > 0.005 ? prevPitch : undefined
      );
      this.trackScheduledVoice(voice, track.id, safeStart);
      return;
    }

    if (track.kind === 'plugin') {
      const fxBus = this.getOrUpdateTrackFxBus(track);
      const pluginParams = normalizeMiniPluginParams(track.pluginParams, track.pluginId);
      const prevPitch = this.pluginLastPitch.get(track.id);
      this.pluginLastPitch.set(track.id, pitch);
      const voice = spawnMiniPluginVoice(
        ctx,
        fxBus.input,
        pluginParams,
        pitch,
        velocity,
        1,
        safeStart,
        safeDur,
        prevPitch
      );
      this.trackScheduledVoice(voice, track.id, safeStart);
      return;
    }

    if (track.pianoParams.dompicWaveParams) {
      const bus = this.getOrUpdateDompicBus(track);
      const shaped = applyPianoShapeToDompicWaveParams(track.pianoParams.dompicWaveParams, track.pianoParams);
      const voice = spawnDompicWaveVoice(
        ctx,
        bus.input,
        shaped,
        this.currentBpm,
        pitch,
        velocity,
        1.05,
        safeStart,
        safeDur
      );
      this.trackScheduledVoice(voice, track.id, safeStart);
      return;
    }

    void preloadInstrumentSamples(track.pianoParams.preset, ctx);
    const fxBus = this.getOrUpdateTrackFxBus(track);
    const prevInstPitch = this.instrumentLastPitch.get(track.id);
    this.instrumentLastPitch.set(track.id, pitch);
    const voice = this.spawnPianoVoice(
      track.pianoParams,
      pitch,
      velocity,
      1,
      fxBus.input,
      safeStart,
      safeDur,
      chordPitches,
      prevInstPitch
    );
    this.trackScheduledVoice(voice, track.id, safeStart);
  }

  private triggerSamplerPad(
    pad: SamplerPad,
    velocity: number,
    trackVolume: number,
    destNode: AudioNode,
    scheduledStart?: number,
    expectedGen?: number
  ): void {
    if (!pad.audioAssetId) return;
    const ctx = this.ensureContext();
    const targetNode = destNode;
    const velNorm = Math.max(0.08, Math.min(1, velocity / 127));
    const gainLevel = Math.max(0, Math.min(1.5, pad.gain ?? 1)) * Math.max(0, Math.min(1, trackVolume)) * velNorm;

    void getDecodedAudioBuffer(pad.audioAssetId).then((buffer) => {
      if (!buffer) return;
      if (expectedGen !== undefined && expectedGen !== this.playbackGeneration) return;
      const now = ctx.currentTime;
      const safeStart = scheduledStart !== undefined ? Math.max(now + 0.002, scheduledStart) : now;
      const lateSec = scheduledStart !== undefined ? Math.max(0, now - scheduledStart) : 0;
      if (lateSec >= buffer.duration - 0.01) return;

      const src = ctx.createBufferSource();
      src.buffer = buffer;

      const gain = ctx.createGain();
      gain.gain.value = gainLevel;

      src.connect(gain);
      gain.connect(targetNode);

      this.activeAudioSources.add(src);
      src.onended = () => {
        this.activeAudioSources.delete(src);
        try {
          src.disconnect();
          gain.disconnect();
        } catch {
          // Ignore disconnect errors
        }
      };

      src.start(safeStart, lateSec);
    });
  }

  private getDrumPunchCurve(punch: number): Float32Array<ArrayBuffer> {
    const quantized = Math.round(punch * 20) / 20;
    if (this.drumPunchCurve && this.lastDrumPunch === quantized) {
      return this.drumPunchCurve;
    }
    const samples = 1024;
    const curve = new Float32Array(new ArrayBuffer(samples * 4));
    const drive = 1 + quantized * 3.8;
    for (let i = 0; i < samples; i++) {
      const x = (i * 2) / samples - 1;
      curve[i] = Math.tanh(x * drive) / Math.tanh(drive);
    }
    this.drumPunchCurve = curve;
    this.lastDrumPunch = quantized;
    return curve;
  }

  private triggerDompicDrumHit(
    track: Track,
    padIdx: number,
    velocity: number,
    destNode: AudioNode,
    scheduledStart?: number
  ): void {
    const ctx = this.ensureContext();
    const drumsParams = getTrackDompicDrumsParams(track);
    const kit = getDompicDrumKit(drumsParams.kitId);
    const padDef = kit.pads[padIdx];
    if (!padDef) return;

    const padSetting = drumsParams.padSettings?.[padIdx];
    if (padSetting?.muted) return;

    const now = ctx.currentTime;
    const safeStart = scheduledStart !== undefined ? Math.max(now + 0.002, scheduledStart) : now;

    // Choke ringing open hi-hats when closed/pedal hat fires on the same track
    if (padDef.chokeTargets) {
      const prevOpen = this.activeDrumHatChokes.get(track.id);
      if (prevOpen && prevOpen.length > 0) {
        prevOpen.forEach(({ gain: g, src }) => {
          try {
            g.gain.cancelScheduledValues(safeStart);
            g.gain.setValueAtTime(Math.max(0.0001, g.gain.value), safeStart);
            g.gain.exponentialRampToValueAtTime(0.0001, safeStart + 0.02);
            if (src) src.stop(safeStart + 0.025);
          } catch {
            // Ignore already-ended voice
          }
        });
        this.activeDrumHatChokes.delete(track.id);
      }
    }

    const velNorm = Math.max(0.08, Math.min(1, velocity / 127));
    const padGain = Math.max(0, Math.min(1.5, padSetting?.gain ?? 1));
    const tuneSemis = Math.max(-12, Math.min(12, padSetting?.tuneSemis ?? 0));
    const pan = Math.max(-1, Math.min(1, padSetting?.pan ?? 0));
    const decay = Math.max(0.15, Math.min(1.5, padSetting?.decay ?? 1));
    const baseGain = padDef.baseGain ?? 1;

    // Tone lowpass + Optional Pan + Reverb send
    let hitDest: AudioNode = destNode;
    let panNode: StereoPannerNode | null = null;
    if (Math.abs(pan) > 0.02 && typeof ctx.createStereoPanner === 'function') {
      panNode = ctx.createStereoPanner();
      panNode.pan.value = pan;
      panNode.connect(destNode);
      hitDest = panNode;
    }

    let filterNode: BiquadFilterNode | null = null;
    if (drumsParams.tone < 0.96) {
      filterNode = ctx.createBiquadFilter();
      filterNode.type = 'lowpass';
      filterNode.frequency.value = 1800 + Math.pow(drumsParams.tone, 1.8) * 18200;
      filterNode.Q.value = 0.65;
      filterNode.connect(hitDest);
      hitDest = filterNode;
    }

    let shaperNode: WaveShaperNode | null = null;
    if (drumsParams.punch > 0.05) {
      shaperNode = ctx.createWaveShaper();
      shaperNode.curve = this.getDrumPunchCurve(drumsParams.punch);
      shaperNode.oversample = '2x';
      shaperNode.connect(hitDest);
      hitDest = shaperNode;
    }

    const loaded = findLoadedDrumSample(ctx, kit.id, padIdx);
    if (!loaded) {
      void preloadDrumKitSamples(kit.id, ctx);
      triggerSynthesizedDrumFallback(
        ctx,
        hitDest,
        padDef.role,
        safeStart,
        padGain * baseGain * velNorm * 0.92,
        tuneSemis,
        decay
      );
      return;
    }

    const rate = Math.pow(2, tuneSemis / 12);
    const src = ctx.createBufferSource();
    src.buffer = loaded.buffer;
    src.playbackRate.value = rate;

    const amp = ctx.createGain();
    const totalLevel = loaded.autoNormGain * baseGain * padGain * velNorm * 0.88;
    amp.gain.setValueAtTime(totalLevel, safeStart);

    const naturalDur = loaded.buffer.duration / rate;
    if (decay < 0.98 && totalLevel > 0.0006) {
      const targetDur = Math.max(0.05, Math.min(naturalDur, naturalDur * decay));
      amp.gain.setValueAtTime(totalLevel, safeStart + targetDur * 0.25);
      amp.gain.exponentialRampToValueAtTime(0.0005, safeStart + targetDur);
    }

    src.connect(amp);
    amp.connect(hitDest);

    // Track Reverb Send on drum hit
    let reverbSendGain: GainNode | null = null;
    if (drumsParams.reverb > 0.02 && this.reverbNode) {
      reverbSendGain = ctx.createGain();
      const isSnareOrClap = padDef.role === 'snare' || padDef.role === 'clap' || padDef.role === 'crash' || padDef.role === 'ohh';
      reverbSendGain.gain.value = drumsParams.reverb * (isSnareOrClap ? 0.55 : 0.25);
      amp.connect(reverbSendGain);
      reverbSendGain.connect(this.reverbNode);
    }

    if (padDef.chokeGroup === 'hat' && !padDef.chokeTargets) {
      const arr = this.activeDrumHatChokes.get(track.id) ?? [];
      arr.push({ gain: amp, src });
      this.activeDrumHatChokes.set(track.id, arr);
    }

    this.activeAudioSources.add(src);
    src.onended = () => {
      this.activeAudioSources.delete(src);
      if (padDef.chokeGroup === 'hat' && !padDef.chokeTargets) {
        const arr = this.activeDrumHatChokes.get(track.id);
        if (arr) {
          const next = arr.filter((entry) => entry.src !== src);
          if (next.length > 0) this.activeDrumHatChokes.set(track.id, next);
          else this.activeDrumHatChokes.delete(track.id);
        }
      }
      try {
        src.disconnect();
        amp.disconnect();
        reverbSendGain?.disconnect();
        shaperNode?.disconnect();
        filterNode?.disconnect();
        panNode?.disconnect();
      } catch {
        // Ignore cleanup errors
      }
    };

    src.start(safeStart);
    if (decay < 0.98) {
      const targetDur = Math.max(0.06, naturalDur * decay);
      src.stop(safeStart + targetDur + 0.02);
    }
  }

  scheduleMetronomeClick(time: number, accent: boolean): void {
    const ctx = this.ensureContext();
    if (!this.compressor) return;
    const safeTime = Math.max(ctx.currentTime + 0.002, time);
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(accent ? 1050 : 740, safeTime);
    gain.gain.setValueAtTime(0.0001, safeTime);
    gain.gain.linearRampToValueAtTime(accent ? 0.14 : 0.08, safeTime + 0.002);
    gain.gain.exponentialRampToValueAtTime(0.0001, safeTime + 0.032);
    osc.connect(gain);
    gain.connect(this.compressor);
    osc.onended = () => {
      try {
        osc.disconnect();
        gain.disconnect();
      } catch {
        // Ignore disconnect errors
      }
    };
    osc.start(safeTime);
    osc.stop(safeTime + 0.045);
  }

  stopAllVoices(includeNativeVst = true): void {
    this.playbackGeneration += 1;
    dompicModRuntime.clearAll();
    this.scheduledTimers.forEach((id) => window.clearTimeout(id));
    this.scheduledTimers.clear();

    this.activeVoices.forEach((voice) => voice.stop(true));
    this.activeVoices.clear();

    this.arpLiveStates.forEach((st) => st.voice?.stop(true));
    this.arpLiveStates.clear();

    this.scheduledVoices.forEach((voice) => voice.stop(true));
    this.scheduledVoices.clear();
    this.scheduledVoiceMeta = [];

    this.activeAudioSources.forEach((src) => {
      try {
        src.stop();
        src.disconnect();
      } catch {
        // Already stopped
      }
    });
    this.activeAudioSources.clear();
    this.activeDrumHatChokes.clear();
    this.pluginLastPitch.clear();
    this.instrumentLastPitch.clear();

    if (includeNativeVst && this.desktopHostConnected) {
      void vstBridge.panicAll();
    }
  }

  /**
   * Schedules a Sound Track audio clip (.mp3, .wav, .ogg, or mic recording) synced to transport,
   * applying clip Gain (dB), Transpose (semitones), Speed (playbackRate), and curved Fade In/Out.
   */
  scheduleAudioClip(
    track: Track,
    clip: AudioClip,
    startTime: number,
    offsetSec: number,
    playDurationSec: number
  ): void {
    if (track.muted || playDurationSec <= 0.01) return;
    const ctx = this.ensureContext();
    const expectedGen = this.playbackGeneration;
    const targetNode = this.getOrUpdateTrackFxBus(track).input;
    const speed =
      clip.bpmSync && clip.sourceBpm
        ? Math.max(0.25, Math.min(4, this.currentBpm / clip.sourceBpm))
        : Math.max(0.25, Math.min(4, clip.playbackRate ?? 1));
    const preservePitch = Boolean(clip.preservePitch ?? clip.bpmSync) && Math.abs(speed - 1) >= 0.005;
    const transposeSemis = Math.max(-24, Math.min(24, clip.transposeSemis ?? 0));
    const clipGainLin = Math.pow(10, Math.max(-24, Math.min(12, clip.gainDb ?? 0)) / 20);
    const secPerBeat = 60 / Math.max(40, this.currentBpm);
    const totalClipDurSec = Math.max(0.05, clip.lengthBeats * secPerBeat);
    const fadeInSec = Math.max(0, Math.min(totalClipDurSec, (clip.fadeInBeats ?? 0) * secPerBeat));
    const fadeOutSec = Math.max(0, Math.min(totalClipDurSec - fadeInSec, (clip.fadeOutBeats ?? 0) * secPerBeat));
    const fadeInCurve = clip.fadeInCurve ?? 0;
    const fadeOutCurve = clip.fadeOutCurve ?? 0;

    void getDecodedAudioBuffer(clip.audioAssetId).then((buffer) => {
      if (!buffer || expectedGen !== this.playbackGeneration) return;
      const now = ctx.currentTime;
      const safeStart = Math.max(now + 0.002, startTime);
      const lateSec = Math.max(0, now - startTime);
      if (lateSec >= playDurationSec - 0.02) return;
      // Offset into clip timeline (seconds) from clip start
      const seekIntoClipTimelineSec = Math.max(0, offsetSec - clip.offsetSec) / speed + lateSec;
      const safeOffset = Math.max(0, Math.min(buffer.duration - 0.01, offsetSec + lateSec * speed));
      const maxSourceRemaining = Math.max(0, buffer.duration - safeOffset);
      const maxPlayDurSec = Math.min(playDurationSec - lateSec, maxSourceRemaining / speed);
      if (maxPlayDurSec <= 0.01) return;

      const autoTuneActive = Boolean(
        track.autoTune?.enabled && track.autoTune.root !== null && track.autoTune.scaleId !== null
      );
      const autoTunedBuffer = autoTuneActive
        ? getAutoTunedBuffer(buffer, clip.audioAssetId, track.autoTune!, ctx)
        : buffer;
      const autoTuneSig = autoTuneActive
        ? `at:${track.autoTune!.root}:${track.autoTune!.scaleId}:${Math.round(track.autoTune!.retuneSpeed * 100)}`
        : 'raw';
      const processedBuffer = preservePitch
        ? getTimeStretchedBuffer(autoTunedBuffer, clip.audioAssetId, speed, ctx, autoTuneSig)
        : autoTunedBuffer;

      let mappedOffset = safeOffset;
      let stretchedPlayDur = maxPlayDurSec * speed;
      let effectiveFadeDurSec = maxPlayDurSec;
      if (preservePitch) {
        mappedOffset = Math.max(0, Math.min(processedBuffer.duration - 0.01, safeOffset / speed));
        stretchedPlayDur = Math.min(maxPlayDurSec, Math.max(0, processedBuffer.duration - mappedOffset));
        if (stretchedPlayDur <= 0.01) return;
        effectiveFadeDurSec = stretchedPlayDur;
      }

      const src = ctx.createBufferSource();
      src.buffer = processedBuffer;
      src.playbackRate.value = preservePitch ? 1 : speed;
      if (transposeSemis !== 0) {
        src.detune.value = transposeSemis * 100;
      }

      const gain = ctx.createGain();
      if (fadeInSec > 0.005 || fadeOutSec > 0.005) {
        const steps = 64;
        const curve = new Float32Array(steps);
        for (let i = 0; i < steps; i++) {
          const t = seekIntoClipTimelineSec + (i / (steps - 1)) * effectiveFadeDurSec;
          let f = 1;
          if (fadeInSec > 0.005 && t < fadeInSec) {
            f *= evaluateAudioFadeGain(t / fadeInSec, fadeInCurve);
          }
          if (fadeOutSec > 0.005 && t > totalClipDurSec - fadeOutSec) {
            f *= evaluateAudioFadeGain((totalClipDurSec - t) / fadeOutSec, fadeOutCurve);
          }
          curve[i] = clipGainLin * Math.max(0, Math.min(1, f));
        }
        try {
          gain.gain.setValueCurveAtTime(curve, safeStart, effectiveFadeDurSec);
        } catch {
          gain.gain.setValueAtTime(clipGainLin, safeStart);
        }
      } else {
        gain.gain.setValueAtTime(clipGainLin, safeStart);
      }

      src.connect(gain);
      gain.connect(targetNode);

      this.activeAudioSources.add(src);
      src.onended = () => {
        this.activeAudioSources.delete(src);
        try {
          src.disconnect();
          gain.disconnect();
        } catch {
          // Ignore disconnect errors
        }
      };

      src.start(safeStart, mappedOffset, stretchedPlayDur);
    });
  }

  stopPreview(): void {
    if (this.previewSource) {
      try {
        this.previewSource.stop();
        this.previewSource.disconnect();
      } catch {
        // Already stopped
      }
      this.previewSource = null;
    }
  }

  async previewAudioAsset(assetId: string, onEnded?: () => void): Promise<boolean> {
    this.stopPreview();
    const ctx = this.ensureContext();
    if (!this.compressor) return false;
    const buffer = await getDecodedAudioBuffer(assetId);
    if (!buffer) return false;

    const src = ctx.createBufferSource();
    src.buffer = buffer;
    const gain = ctx.createGain();
    gain.gain.value = 0.85;
    src.connect(gain);
    gain.connect(this.compressor);
    this.previewSource = src;
    src.onended = () => {
      if (this.previewSource === src) {
        this.previewSource = null;
      }
      try {
        src.disconnect();
        gain.disconnect();
      } catch {
        // Ignore
      }
      onEnded?.();
    };
    src.start();
    return true;
  }

  private spawnPianoVoice(
    params: PianoParams,
    pitch: number,
    velocity: number,
    trackVolume: number,
    destNode?: AudioNode,
    scheduledStart?: number,
    scheduledDuration?: number,
    chordPitches?: number[],
    glideFromPitch?: number
  ): ActiveVoice {
    const ctx = this.ensureContext();
    const target = destNode ?? this.compressor ?? ctx.destination;
    return spawnInstrumentVoice(
      ctx,
      target,
      this.reverbNode,
      params,
      pitch,
      velocity,
      trackVolume,
      scheduledStart,
      scheduledDuration,
      this.currentBpm,
      chordPitches,
      glideFromPitch
    );
  }

  private spawnVstPreviewVoice(
    params: VstPreviewParams,
    pitch: number,
    velocity: number,
    trackVolume: number,
    destNode?: AudioNode,
    scheduledStart?: number,
    scheduledDuration?: number
  ): ActiveVoice {
    const ctx = this.ensureContext();
    const startTime = scheduledStart ?? ctx.currentTime;
    const freq = midiToFrequency(pitch);
    const velNorm = Math.max(0.08, Math.min(1, velocity / 127));
    const amp = velNorm * trackVolume * 0.2;

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(Math.max(160, Math.min(8000, params.cutoff * (0.7 + velNorm * 0.4))), startTime);
    filter.Q.setValueAtTime(Math.max(0.4, Math.min(6, params.resonance)), startTime);

    const env = ctx.createGain();
    const attack = Math.max(0.006, Math.min(0.3, params.attack));
    const release = scheduledDuration !== undefined
      ? Math.max(0.05, Math.min(0.24, params.release))
      : Math.max(0.06, Math.min(0.65, params.release));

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
    const dest = destNode ?? this.compressor;
    if (dest) {
      env.connect(dest);
    }

    oscA.onended = () => {
      try {
        oscA.disconnect();
        oscB.disconnect();
        gA.disconnect();
        gB.disconnect();
        filter.disconnect();
        env.disconnect();
      } catch {
        // Ignore already-disconnected nodes
      }
    };

    oscA.start(startTime);
    oscB.start(startTime);

    let endTime = startTime + 12;
    if (scheduledDuration !== undefined) {
      const noteOffTime = Math.max(peakTime + 0.01, startTime + scheduledDuration);
      if (noteOffTime > peakTime + 0.02) {
        env.gain.exponentialRampToValueAtTime(Math.max(0.0005, amp * 0.68), noteOffTime);
      } else {
        env.gain.setValueAtTime(amp, noteOffTime);
      }
      env.gain.exponentialRampToValueAtTime(0.0001, noteOffTime + release);
      endTime = noteOffTime + release + 0.04;
      oscA.stop(endTime);
      oscB.stop(endTime);
    } else {
      env.gain.exponentialRampToValueAtTime(Math.max(0.0005, amp * 0.68), peakTime + 0.25);
    }

    let stopped = false;
    return {
      endTime,
      stop: (immediate = false) => {
        if (stopped) return;
        stopped = true;
        const now = ctx.currentTime;
        const rel = immediate ? 0.03 : release;
        try {
          env.gain.cancelScheduledValues(now);
          env.gain.setValueAtTime(Math.max(0.0001, env.gain.value || amp * 0.3), now);
          env.gain.exponentialRampToValueAtTime(0.0001, now + rel);
        } catch {
          // Ignore
        }
        const stopAt = now + rel + 0.03;
        try {
          oscA.stop(stopAt);
          oscB.stop(stopAt);
        } catch {
          // Already stopped
        }
      },
    };
  }
}

export const audioEngine = new StudioAudioEngine();
