import { MiniPluginParams, normalizeMiniPluginParams } from '../types/miniPlugins';
import { midiToFrequency } from '../utils/music';
import { InstrumentVoiceHandle } from './instruments';

const noiseBufCache = new WeakMap<BaseAudioContext, AudioBuffer>();
const pulseWaveCache = new WeakMap<BaseAudioContext, Map<string, PeriodicWave>>();
const driveCurveCache = new Map<number, Float32Array<ArrayBuffer>>();

function getNoiseBuffer(ctx: BaseAudioContext): AudioBuffer {
  const cached = noiseBufCache.get(ctx);
  if (cached) return cached;
  const len = Math.floor(ctx.sampleRate * 3.0);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) {
    data[i] = Math.random() * 2 - 1;
  }
  noiseBufCache.set(ctx, buf);
  return buf;
}

function getDriveCurve(amount: number): Float32Array<ArrayBuffer> {
  const key = Math.round(amount * 50);
  const existing = driveCurveCache.get(key);
  if (existing) return existing;
  const samples = 1024;
  const buffer = new ArrayBuffer(samples * Float32Array.BYTES_PER_ELEMENT);
  const curve = new Float32Array(buffer);
  const k = 1 + amount * 22;
  for (let i = 0; i < samples; i++) {
    const x = (i * 2) / samples - 1;
    curve[i] = ((1 + k) * x) / (1 + k * Math.abs(x));
  }
  driveCurveCache.set(key, curve);
  return curve;
}

/**
 * Generates authentic console pulse waves (12.5%, 25%, 50%) and 4-bit stepped triangle
 * via Fourier coefficients on PeriodicWave for DompicRETRO.
 */
function getRetroPeriodicWave(ctx: BaseAudioContext, dutyOrMode: 'p50' | 'p25' | 'p125' | 'tri4'): PeriodicWave {
  let map = pulseWaveCache.get(ctx);
  if (!map) {
    map = new Map();
    pulseWaveCache.set(ctx, map);
  }
  const existing = map.get(dutyOrMode);
  if (existing) return existing;

  const harmonics = 32;
  const real = new Float32Array(harmonics);
  const imag = new Float32Array(harmonics);

  if (dutyOrMode === 'tri4') {
    for (let n = 1; n < harmonics; n += 2) {
      const sign = ((n - 1) / 2) % 2 === 0 ? 1 : -1;
      imag[n] = (sign * 8) / (Math.PI * Math.PI * n * n);
    }
    // Add subtle 4-bit stairstep upper odd harmonics
    for (let n = 15; n < harmonics; n += 2) {
      imag[n] += (n % 4 === 1 ? 0.015 : -0.015);
    }
  } else {
    const duty = dutyOrMode === 'p50' ? 0.5 : dutyOrMode === 'p25' ? 0.25 : 0.125;
    for (let n = 1; n < harmonics; n++) {
      imag[n] = (2 / (n * Math.PI)) * (1 - Math.cos(2 * Math.PI * n * duty));
      real[n] = (2 / (n * Math.PI)) * Math.sin(2 * Math.PI * n * duty);
    }
  }

  const wave = ctx.createPeriodicWave(real, imag, { disableNormalization: false });
  map.set(dutyOrMode, wave);
  return wave;
}

/**
 * Synthesizes a stereo Karplus-Strong physical waveguide plucked string AudioBuffer
 * for ClassiPluck. Completely physical delay-loop modeling with pick-position comb,
 * fractional-sample linear interpolation for true pitch, and mode-specific body excitation.
 */
function renderKarplusStrongBuffer(
  ctx: BaseAudioContext,
  freq: number,
  params: MiniPluginParams,
  durationSec: number
): AudioBuffer {
  const sr = ctx.sampleRate;
  const totalSamples = Math.max(Math.floor(sr * 0.2), Math.floor(sr * durationSec));
  const buf = ctx.createBuffer(2, totalSamples, sr);
  const chL = buf.getChannelData(0);
  const chR = buf.getChannelData(1);

  const safeFreq = Math.max(36, Math.min(sr * 0.35, freq));
  // Mode presets alter excitation & loop characteristics
  // 0: Acoustic Steel Pick, 1: Warm Nylon Finger, 2: Concert Harp, 3: Silk Koto Snap, 4: Muted Bass
  const mode = params.mode;
  const decayNorm = params.k1; // 0..1
  const pickPos = 0.06 + params.k2 * 0.44; // 0.06 (bridge twang) .. 0.5 (hollow middle)
  const damp = params.k3; // 0..1
  const bodyWidth = params.k4; // 0..1

  const periodFloat = sr / safeFreq;
  const N = Math.max(4, Math.floor(periodFloat));
  const frac = periodFloat - N;

  // Compute physical loop decay factor g so notes sustain musically across octaves
  const targetT60 =
    (mode === 4 ? 0.32 : mode === 3 ? 0.75 : mode === 2 ? 1.8 : 1.0) * (0.28 + decayNorm * 2.4);
  const cyclesPerSec = safeFreq;
  const g = Math.min(0.9985, Math.max(0.88, Math.pow(0.001, 1 / (cyclesPerSec * targetT60))));

  // Lowpass blend inside waveguide loop (0.5 = standard bright KS, lower = warm nylon/muted)
  const brightness =
    (mode === 1 ? 0.36 : mode === 4 ? 0.28 : mode === 3 ? 0.48 : 0.46) * (1 - damp * 0.62);

  // Excitation seed buffer
  const ring = new Float32Array(N + 2);
  let lpSeed = 0;
  const seedCutoff = mode === 1 ? 0.28 : mode === 4 ? 0.22 : mode === 2 ? 0.45 : 0.75;
  for (let i = 0; i < N; i++) {
    const rawNoise = Math.random() * 2 - 1;
    // Triangle pluck envelope bias + smoothed noise for real string displacement
    const tri = 1 - Math.abs((2 * i) / N - 1);
    lpSeed = lpSeed + seedCutoff * (rawNoise - lpSeed);
    ring[i] = lpSeed * 0.75 + (tri * 2 - 1) * (mode === 1 || mode === 2 ? 0.38 : 0.16);
  }

  // Pick-position comb filter on initial excitation (simulates plucking point on string)
  const pickDelay = Math.max(1, Math.min(N - 1, Math.round(N * pickPos)));
  const combed = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const delayed = i >= pickDelay ? ring[i - pickDelay] : ring[N + i - pickDelay];
    combed[i] = (ring[i] - delayed * 0.85) * 0.7;
  }
  for (let i = 0; i < N; i++) {
    ring[i] = combed[i];
  }

  // Gentle DC blocker + body resonator state
  let prevOut = 0;
  let prevIn = 0;
  let idx = 0;
  const bodyDelaySamples = Math.max(12, Math.floor(sr * (0.0022 + bodyWidth * 0.0038)));
  const bodyBuf = new Float32Array(bodyDelaySamples);
  let bodyIdx = 0;
  const rDelaySamples = Math.max(4, Math.floor(sr * (0.0004 + bodyWidth * 0.0014)));
  const rBuf = new Float32Array(rDelaySamples);
  let rIdx = 0;

  // Pitch-bend micro-transient for Silk Koto Snap (mode 3)
  let prevSample = ring[N - 1];
  for (let i = 0; i < totalSamples; i++) {
    const nextIdx = (idx + 1) % N;
    const cur = ring[idx];
    const nxt = ring[nextIdx];
    // Fractional delay interpolation for exact pitch accuracy
    const interp = cur * (1 - frac) + nxt * frac;

    // Two-point weighted KS loop filter
    const filtered = g * (interp * (1 - brightness) + prevSample * brightness);
    prevSample = interp;
    ring[idx] = filtered;
    idx = nextIdx;

    // Soft DC blocker
    const dcBlocked = filtered - prevIn + 0.995 * prevOut;
    prevIn = filtered;
    prevOut = dcBlocked;

    // Acoustic wooden body resonance feedback
    const bodyTap = bodyBuf[bodyIdx];
    const withBody = dcBlocked + bodyTap * (0.12 + bodyWidth * 0.24);
    bodyBuf[bodyIdx] = withBody * 0.45;
    bodyIdx = (bodyIdx + 1) % bodyDelaySamples;

    // Smooth fade-out on final 35ms so buffer never clicks
    let tailFade = 1;
    const remain = totalSamples - i;
    const fadeLen = Math.min(totalSamples, Math.floor(sr * 0.035));
    if (remain < fadeLen) {
      tailFade = remain / fadeLen;
    }

    const mono = Math.tanh(withBody * 1.35) * tailFade;
    chL[i] = mono;
    // Slight physical stereo body offset for right ear
    const rightDelayed = rBuf[rIdx];
    rBuf[rIdx] = mono;
    rIdx = (rIdx + 1) % rDelaySamples;
    chR[i] = mono * (1 - bodyWidth * 0.45) + rightDelayed * (bodyWidth * 0.45);
  }

  return buf;
}

export function spawnMiniPluginVoice(
  ctx: BaseAudioContext,
  destination: AudioNode,
  rawParams: MiniPluginParams | undefined,
  pitch: number,
  velocity: number,
  trackGainScale: number,
  startTime?: number,
  durationSec?: number,
  glideFromPitch?: number
): InstrumentVoiceHandle {
  const p = normalizeMiniPluginParams(rawParams);
  const now = ctx.currentTime;
  const t0 = startTime !== undefined ? Math.max(now, startTime) : now;
  const vel = Math.max(0.05, Math.min(1, velocity / 127));
  const targetFreq = midiToFrequency(pitch);
  const baseLevel = 0.28 * vel * Math.max(0.05, Math.min(1.5, trackGainScale));

  const outGain = ctx.createGain();
  outGain.connect(destination);

  const stoppers: Array<(stopAt: number) => void> = [];
  const pitchOscs: OscillatorNode[] = [];
  let releaseSec = 0.16;
  let scheduledEnd = t0 + (durationSec ?? 2.2) + releaseSec;

  const attachAutoRelease = (attack: number, sustainLevel: number, rel: number) => {
    releaseSec = Math.max(0.02, rel);
    const peak = baseLevel;
    const sus = peak * Math.max(0.001, sustainLevel);
    outGain.gain.setValueAtTime(0.0001, t0);
    outGain.gain.linearRampToValueAtTime(peak, t0 + Math.max(0.003, attack));
    outGain.gain.exponentialRampToValueAtTime(
      Math.max(0.0008, sus),
      t0 + Math.max(0.015, attack + 0.14)
    );

    if (durationSec !== undefined) {
      const noteOffAt = t0 + Math.max(0.04, durationSec);
      const endAt = noteOffAt + releaseSec;
      scheduledEnd = endAt + 0.04;
      outGain.gain.setValueAtTime(Math.max(0.0008, sus), noteOffAt);
      outGain.gain.exponentialRampToValueAtTime(0.0001, endAt);
      for (const s of stoppers) s(scheduledEnd);
    }
  };

  /* ------------------------------------------------------------------------ */
  /* 1. Dompic3xOsc                                                           */
  /* ------------------------------------------------------------------------ */
  if (p.pluginId === '3xosc') {
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(160 + p.k1 * p.k1 * 12500, t0);
    filter.Q.setValueAtTime(0.7 + p.k2 * 10, t0);
    filter.connect(outGain);

    const oscSpecs = [
      {
        wave: p.osc1Wave ?? 'sawtooth',
        semi: 0,
        detune: p.osc1Detune ?? -8,
        level: p.osc1Level ?? 0.85,
      },
      {
        wave: p.osc2Wave ?? 'square',
        semi: p.osc2Semi ?? 0,
        detune: p.osc2Detune ?? 8,
        level: p.osc2Level ?? 0.55,
      },
      {
        wave: p.osc3Wave ?? 'sine',
        semi: p.osc3Semi ?? -12,
        detune: p.osc3Detune ?? 0,
        level: p.osc3Level ?? 0.65,
      },
    ];

    const voiceExtras: number[] =
      p.mode === 1 ? [-12, 12] : p.mode === 2 ? [0, 12] : p.mode === 3 ? [0, 7] : [0];

    for (const spec of oscSpecs) {
      if (spec.level <= 0.01) continue;
      for (const extraSemi of voiceExtras) {
        const extraDetune = p.mode === 1 ? extraSemi : 0;
        const semiTotal = spec.semi + (p.mode === 1 ? 0 : extraSemi);
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = spec.wave;
        osc.frequency.setValueAtTime(midiToFrequency(pitch + semiTotal), t0);
        osc.detune.setValueAtTime(spec.detune + extraDetune, t0);
        g.gain.value = (spec.level * 0.42) / voiceExtras.length;
        osc.connect(g);
        g.connect(filter);
        osc.start(t0);
        pitchOscs.push(osc);
        stoppers.push((at) => {
          try {
            osc.stop(at);
          } catch {}
        });
      }
    }

    attachAutoRelease(0.005 + p.k3 * 0.45, 0.78, 0.05 + p.k4 * 1.1);
  } else if (p.pluginId === 'retro') {
    /* ---------------------------------------------------------------------- */
    /* 2. DompicRETRO (with Glide!)                                           */
    /* ---------------------------------------------------------------------- */
    const glideOn = Boolean(p.glideEnabled);
    const glideSec = Math.max(0.012, Math.min(0.35, (p.glideMs ?? 75) / 1000));
    const startFreq =
      glideOn && glideFromPitch !== undefined && glideFromPitch !== pitch
        ? midiToFrequency(glideFromPitch)
        : p.k3 > 0.08
        ? targetFreq * (1 + p.k3 * 0.25)
        : targetFreq;

    if (p.mode === 5) {
      // Retro Noise channel
      const nSrc = ctx.createBufferSource();
      nSrc.buffer = getNoiseBuffer(ctx);
      nSrc.loop = true;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(startFreq * 2, t0);
      if (glideOn && glideFromPitch !== undefined && glideFromPitch !== pitch) {
        bp.frequency.exponentialRampToValueAtTime(Math.max(40, targetFreq * 2), t0 + glideSec);
      }
      bp.Q.value = 3.5;
      nSrc.connect(bp);
      bp.connect(outGain);
      nSrc.start(t0);
      stoppers.push((at) => {
        try {
          nSrc.stop(at);
        } catch {}
      });
    } else {
      const osc = ctx.createOscillator();
      if (p.mode === 0) osc.setPeriodicWave(getRetroPeriodicWave(ctx, 'p50'));
      else if (p.mode === 1) osc.setPeriodicWave(getRetroPeriodicWave(ctx, 'p25'));
      else if (p.mode === 2) osc.setPeriodicWave(getRetroPeriodicWave(ctx, 'p125'));
      else if (p.mode === 3) osc.setPeriodicWave(getRetroPeriodicWave(ctx, 'tri4'));
      else osc.setPeriodicWave(getRetroPeriodicWave(ctx, 'p25')); // NES Chip Arp

      osc.frequency.setValueAtTime(startFreq, t0);
      if (glideOn && glideFromPitch !== undefined && glideFromPitch !== pitch) {
        osc.frequency.exponentialRampToValueAtTime(Math.max(20, targetFreq), t0 + glideSec);
      } else if (p.k3 > 0.08) {
        osc.frequency.exponentialRampToValueAtTime(Math.max(20, targetFreq), t0 + 0.028);
      }

      // Classic NES rapid 60Hz chord arpeggio on mode 4
      if (p.mode === 4) {
        const arpSteps = [0, 400, 700, 1200];
        const stepSec = 0.028;
        const maxSteps = Math.min(80, Math.ceil(((durationSec ?? 2.0) + 0.3) / stepSec));
        for (let s = 0; s < maxSteps; s++) {
          osc.detune.setValueAtTime(arpSteps[s % arpSteps.length], t0 + s * stepSec);
        }
      }

      // Chip vibrato
      if (p.k2 > 0.04) {
        const lfo = ctx.createOscillator();
        const lfoG = ctx.createGain();
        lfo.frequency.value = 6.2;
        lfoG.gain.value = p.k2 * 42;
        lfo.connect(lfoG);
        lfoG.connect(osc.detune);
        lfo.start(t0);
        stoppers.push((at) => {
          try {
            lfo.stop(at);
          } catch {}
        });
      }

      const shaper = ctx.createWaveShaper();
      shaper.curve = getDriveCurve(p.k1 * 0.85);
      osc.connect(shaper);
      shaper.connect(outGain);
      osc.start(t0);
      pitchOscs.push(osc);
      stoppers.push((at) => {
        try {
          osc.stop(at);
        } catch {}
      });
    }

    // Optional Retro Noise burst mixed in
    if (p.k4 > 0.04 && p.mode !== 5) {
      const nSrc = ctx.createBufferSource();
      nSrc.buffer = getNoiseBuffer(ctx);
      nSrc.loop = true;
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 2400;
      const ng = ctx.createGain();
      ng.gain.value = p.k4 * 0.32;
      nSrc.connect(hp);
      hp.connect(ng);
      ng.connect(outGain);
      nSrc.start(t0);
      stoppers.push((at) => {
        try {
          nSrc.stop(at);
        } catch {}
      });
    }

    attachAutoRelease(0.002, 0.86, 0.055);
  } else {
    /* ---------------------------------------------------------------------- */
    /* 3. ClassiPluck — Complete Physical Karplus-Strong String Waveguide     */
    /* ---------------------------------------------------------------------- */
    const maxBufferSec = Math.min(3.5, Math.max(0.5, (durationSec ?? 2.4) + 0.5 + p.k1 * 1.6));
    const buf = renderKarplusStrongBuffer(ctx, targetFreq, p, maxBufferSec);
    const src = ctx.createBufferSource();
    src.buffer = buf;

    outGain.gain.setValueAtTime(0.0001, t0);
    outGain.gain.linearRampToValueAtTime(baseLevel * 1.85, t0 + 0.002);

    if (durationSec !== undefined) {
      const noteOffAt = t0 + Math.max(0.05, durationSec);
      const pluckRel = 0.08 + p.k1 * 0.42;
      scheduledEnd = Math.min(t0 + maxBufferSec, noteOffAt + pluckRel) + 0.02;
      outGain.gain.setValueAtTime(baseLevel * 1.85, noteOffAt);
      outGain.gain.exponentialRampToValueAtTime(0.0001, scheduledEnd);
    } else {
      scheduledEnd = t0 + maxBufferSec;
    }

    src.connect(outGain);
    src.start(t0);
    src.stop(scheduledEnd);
    stoppers.push((at) => {
      try {
        src.stop(at);
      } catch {}
    });
    releaseSec = 0.14;
  }

  return {
    endTime: scheduledEnd,
    stop: (immediate = false) => {
      const stopNow = ctx.currentTime;
      const rel = immediate ? 0.025 : Math.max(0.03, releaseSec);
      try {
        outGain.gain.cancelScheduledValues(stopNow);
        outGain.gain.setValueAtTime(Math.max(0.0001, outGain.gain.value || baseLevel * 0.5), stopNow);
        outGain.gain.exponentialRampToValueAtTime(0.0001, stopNow + rel);
      } catch {}
      for (const s of stoppers) s(stopNow + rel + 0.02);
    },
    glideToPitch: (targetPitch: number, slideStartTime: number, slideEndTime: number) => {
      const slideFreq = midiToFrequency(targetPitch);
      for (const osc of pitchOscs) {
        try {
          osc.frequency.setValueAtTime(osc.frequency.value, Math.max(ctx.currentTime, slideStartTime));
          osc.frequency.exponentialRampToValueAtTime(
            Math.max(18, slideFreq),
            Math.max(ctx.currentTime + 0.01, slideEndTime)
          );
        } catch {}
      }
    },
  };
}
