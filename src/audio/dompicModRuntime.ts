import {
  DompicEnvelopeParams,
  DompicModSourceId,
  DompicModTargetId,
  DompicRandParams,
  DompicRandStyle,
  DompicWaveParams,
  evaluateLfoCurve,
  tempoToSeconds,
} from '../types/dompicWave';

interface TrackedVoice {
  pitch: number;
  velocityNorm: number;
  startPerfMs: number;
  releasePerfMs: number | null;
}

function hashStep(seed: number, step: number): number {
  const x = Math.sin((step + 1) * 12.9898 + seed * 78.233) * 43758.5453;
  return x - Math.floor(x);
}

/**
 * Deterministic random modulator curve in [0..1] for Perlin-like smooth noise or Sample & Hold.
 */
export function evaluateRandAtPhase(
  seed: number,
  style: DompicRandStyle,
  stepFloat: number
): number {
  const step0 = Math.floor(stepFloat);
  const frac = stepFloat - step0;
  const v0 = hashStep(seed, step0);
  if (style === 'sampleHold') {
    return v0;
  }
  const v1 = hashStep(seed, step0 + 1);
  // Smoothstep cosine / quintic interpolation for silky Perlin feel
  const t = frac * frac * (3 - 2 * frac);
  return v0 * (1 - t) + v1 * t;
}

/**
 * Evaluates ADSR + Delay + Hold envelope curve [0..1] for UI animation & tracking.
 */
export function evaluateEnvelopeLevel(
  env: DompicEnvelopeParams,
  elapsedSec: number,
  releasedSec: number | null
): number {
  if (elapsedSec < 0) return 0;

  let activeLevel = 0;
  const delay = Math.max(0, env.delay);
  const attack = Math.max(0.003, env.attack);
  const hold = Math.max(0, env.hold);
  const decay = Math.max(0.01, env.decay);
  const sustain = Math.max(0, Math.min(1, env.sustain));

  if (elapsedSec < delay) {
    activeLevel = 0;
  } else if (elapsedSec < delay + attack) {
    activeLevel = (elapsedSec - delay) / attack;
  } else if (elapsedSec < delay + attack + hold) {
    activeLevel = 1;
  } else if (elapsedSec < delay + attack + hold + decay) {
    const t = (elapsedSec - delay - attack - hold) / decay;
    activeLevel = 1 - (1 - sustain) * (1 - Math.exp(-3.5 * t)) / (1 - Math.exp(-3.5));
  } else {
    activeLevel = sustain;
  }

  if (releasedSec === null || releasedSec < 0) {
    return Math.max(0, Math.min(1, activeLevel));
  }

  const release = Math.max(0.012, env.release);
  if (releasedSec >= release) return 0;
  const relDecay = Math.exp((-4.5 * releasedSec) / release);
  return Math.max(0, Math.min(1, activeLevel * relDecay));
}

class DompicModRuntime {
  private voicesByTrack = new Map<string, TrackedVoice[]>();
  private lastVelocityByTrack = new Map<string, { val: number; atMs: number }>();

  recordNoteOn(
    trackId: string,
    pitch: number,
    velocity: number,
    delayMs = 0,
    durationMs?: number
  ): void {
    const now = performance.now();
    const startPerfMs = now + Math.max(0, delayMs);
    const velNorm = Math.max(0.05, Math.min(1, velocity / 127));
    this.lastVelocityByTrack.set(trackId, { val: velNorm, atMs: startPerfMs });

    const list = this.voicesByTrack.get(trackId) ?? [];
    // Prune stale finished voices (>10s after release)
    const pruned = list.filter(
      (v) => v.releasePerfMs === null || now - v.releasePerfMs < 6000
    );
    pruned.push({
      pitch,
      velocityNorm: velNorm,
      startPerfMs,
      releasePerfMs: durationMs !== undefined ? startPerfMs + Math.max(30, durationMs) : null,
    });
    if (pruned.length > 24) pruned.splice(0, pruned.length - 24);
    this.voicesByTrack.set(trackId, pruned);
  }

  recordNoteOff(trackId: string, pitch: number): void {
    const now = performance.now();
    const list = this.voicesByTrack.get(trackId);
    if (!list) return;
    for (let i = list.length - 1; i >= 0; i--) {
      if (list[i].pitch === pitch && list[i].releasePerfMs === null) {
        list[i].releasePerfMs = now;
        break;
      }
    }
  }

  clearTrack(trackId: string): void {
    this.voicesByTrack.delete(trackId);
  }

  clearAll(): void {
    this.voicesByTrack.clear();
  }

  getActiveVoice(
    trackId: string,
    params: DompicWaveParams | null | undefined,
    nowPerfMs: number
  ): TrackedVoice | null {
    const list = this.voicesByTrack.get(trackId);
    if (!list || list.length === 0) return null;
    const ampRelease = Math.max(0.05, params?.envelopes?.[0]?.release ?? params?.env1?.release ?? 0.25);
    const maxTailMs = (ampRelease + 0.08) * 1000;

    for (let i = list.length - 1; i >= 0; i--) {
      const v = list[i];
      if (v.startPerfMs > nowPerfMs + 5) continue;
      if (v.releasePerfMs === null || nowPerfMs < v.releasePerfMs + maxTailMs) {
        return v;
      }
    }
    return null;
  }

  getLatestVoice(trackId: string, nowPerfMs: number): TrackedVoice | null {
    const list = this.voicesByTrack.get(trackId);
    if (!list || list.length === 0) return null;
    for (let i = list.length - 1; i >= 0; i--) {
      const v = list[i];
      if (v.startPerfMs <= nowPerfMs + 5) {
        return v;
      }
    }
    return null;
  }

  evaluateSource(
    source: DompicModSourceId,
    params: DompicWaveParams,
    trackId: string,
    bpm: number,
    nowPerfMs = performance.now()
  ): number {
    if (source.startsWith('macro')) {
      const idx = Number(source.replace('macro', '')) - 1;
      return params.macros[idx]?.value ?? 0;
    }

    const activeVoice = this.getActiveVoice(trackId, params, nowPerfMs);
    if (!activeVoice) {
      return 0;
    }

    if (source === 'velocity') {
      return activeVoice.velocityNorm;
    }

    if (source === 'env1' || source === 'env2' || source === 'env3') {
      const idx = source === 'env1' ? 0 : source === 'env2' ? 1 : 2;
      const env = params.envelopes?.[idx] ?? params.env1;
      const elapsedSec = (nowPerfMs - activeVoice.startPerfMs) / 1000;
      const releasedSec =
        activeVoice.releasePerfMs !== null && nowPerfMs >= activeVoice.releasePerfMs
          ? (nowPerfMs - activeVoice.releasePerfMs) / 1000
          : null;
      return evaluateEnvelopeLevel(env, elapsedSec, releasedSec);
    }

    if (source.startsWith('lfo')) {
      const idx = Number(source.replace('lfo', '')) - 1;
      const lfo = params.lfos[idx];
      if (!lfo) return 0;
      const periodSec = Math.max(0.04, tempoToSeconds(lfo.tempo, bpm));
      let timeSec = Math.max(0, (nowPerfMs - activeVoice.startPerfMs) / 1000 - lfo.delay);
      if (lfo.mode === 'sync') {
        timeSec = Math.max(0, nowPerfMs / 1000 - lfo.delay);
      }
      let phase = (timeSec / periodSec) % 1;
      if (lfo.mode === 'env' && timeSec >= periodSec) {
        phase = 1;
      }
      return evaluateLfoCurve(lfo.points, phase);
    }

    if (source === 'rand1' || source === 'rand2') {
      const idx = source === 'rand1' ? 0 : 1;
      const rand: DompicRandParams | undefined = params.rands?.[idx];
      const tempo = rand?.tempo ?? '1/4';
      const style = rand?.style ?? 'perlin';
      const periodSec = Math.max(0.05, tempoToSeconds(tempo, bpm));
      const elapsedSec = Math.max(0, (nowPerfMs - activeVoice.startPerfMs) / 1000);
      const stepFloat = elapsedSec / periodSec;
      return evaluateRandAtPhase(idx === 0 ? 17.3 : 53.7, style, stepFloat);
    }

    return 0;
  }

  /**
   * Returns total normalized modulation offset [-1..+1] currently acting on a target.
   */
  computeTargetModDelta(
    target: DompicModTargetId,
    params: DompicWaveParams,
    trackId: string,
    bpm: number,
    nowPerfMs = performance.now()
  ): number {
    let delta = 0;
    for (const mod of params.mods) {
      if (mod.target !== target) continue;
      const srcVal = this.evaluateSource(mod.source, params, trackId, bpm, nowPerfMs);
      delta += srcVal * mod.amount;
    }
    return Math.max(-1, Math.min(1, delta));
  }
}

export const dompicModRuntime = new DompicModRuntime();
