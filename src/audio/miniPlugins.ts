import {
  MiniPluginParams,
  autogunRng,
  describeAutogunSeed,
  normalizeMiniPluginParams,
} from '../types/miniPlugins';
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
  } else if (p.pluginId === 'autogun') {
    /* ---------------------------------------------------------------------- */
    /* 4. DompicAutogun — 4.29B Seeded Infinite Sound Generator               */
    /* ---------------------------------------------------------------------- */
    const meta = describeAutogunSeed(p.seed, p.mode);
    const r = autogunRng((p.seed ^ 0x9e3779b9) >>> 0);
    const eng = meta.engineIndex;

    const levelScale = Math.max(0.05, p.k1 * 1.32); // k1: Level (default 0.78 -> ~1.03)
    const bodyAmt = p.k2; // k2: Body / Soundgoodizer warmth & presence
    const spaceAmt = p.k3; // k3: Stereo micro-delay / shimmer space
    const toneNorm = p.k4; // k4: Brightness tilt (0 dark .. 0.5 neutral .. 1 bright)

    const coreBus = ctx.createGain();
    coreBus.gain.value = levelScale;

    // Master macro tone LP + Body presence/warmth shaper
    const bodyShaper = ctx.createWaveShaper();
    bodyShaper.curve = getDriveCurve(0.05 + bodyAmt * 0.42);
    const bodyEq = ctx.createBiquadFilter();
    bodyEq.type = 'peaking';
    bodyEq.frequency.value = 320 + bodyAmt * 1800;
    bodyEq.Q.value = 0.85;
    bodyEq.gain.value = bodyAmt * 3.8;

    const toneFilter = ctx.createBiquadFilter();
    toneFilter.type = 'lowpass';
    const baseToneHz = 650 + toneNorm * toneNorm * 14500;
    toneFilter.frequency.setValueAtTime(Math.max(240, Math.min(18000, baseToneHz)), t0);
    toneFilter.Q.value = 0.7 + r() * 1.4;

    coreBus.connect(bodyShaper);
    bodyShaper.connect(bodyEq);
    bodyEq.connect(toneFilter);
    toneFilter.connect(outGain);

    // Built-in stereo micro-delay shimmer controlled by Space (k3)
    if (spaceAmt > 0.04) {
      const dL = ctx.createDelay(0.6);
      const dR = ctx.createDelay(0.6);
      dL.delayTime.value = 0.032 + r() * 0.095;
      dR.delayTime.value = 0.048 + r() * 0.135;
      const fbL = ctx.createGain();
      const fbR = ctx.createGain();
      const fbVal = Math.min(0.55, 0.16 + spaceAmt * 0.36);
      fbL.gain.value = fbVal;
      fbR.gain.value = fbVal;
      const wetG = ctx.createGain();
      wetG.gain.value = spaceAmt * 0.38;
      const panL = typeof ctx.createStereoPanner === 'function' ? ctx.createStereoPanner() : null;
      const panR = typeof ctx.createStereoPanner === 'function' ? ctx.createStereoPanner() : null;
      if (panL) panL.pan.value = -0.82;
      if (panR) panR.pan.value = 0.82;
      const wetLp = ctx.createBiquadFilter();
      wetLp.type = 'lowpass';
      wetLp.frequency.value = 1800 + toneNorm * 4800;

      toneFilter.connect(wetLp);
      wetLp.connect(dL);
      wetLp.connect(dR);
      dL.connect(fbL);
      fbL.connect(dR);
      dR.connect(fbR);
      fbR.connect(dL);
      if (panL && panR) {
        dL.connect(panL);
        dR.connect(panR);
        panL.connect(wetG);
        panR.connect(wetG);
      } else {
        dL.connect(wetG);
        dR.connect(wetG);
      }
      wetG.connect(outGain);
    }

    const addAutoOsc = (
      type: OscillatorType | 'custom',
      hz: number,
      gainAmt: number,
      detune = 0,
      pan = 0,
      wave?: PeriodicWave,
      decaySec?: number
    ) => {
      const osc = ctx.createOscillator();
      if (wave) osc.setPeriodicWave(wave);
      else if (type !== 'custom') osc.type = type;
      osc.frequency.setValueAtTime(Math.max(24, Math.min(ctx.sampleRate * 0.42, hz)), t0);
      if (detune) osc.detune.setValueAtTime(detune, t0);
      const g = ctx.createGain();
      if (decaySec) {
        g.gain.setValueAtTime(Math.max(0.0001, gainAmt), t0);
        g.gain.exponentialRampToValueAtTime(0.0005, t0 + decaySec);
      } else {
        g.gain.value = gainAmt;
      }
      osc.connect(g);
      if (Math.abs(pan) > 0.01 && typeof ctx.createStereoPanner === 'function') {
        const pNode = ctx.createStereoPanner();
        pNode.pan.value = Math.max(-1, Math.min(1, pan));
        g.connect(pNode);
        pNode.connect(coreBus);
      } else {
        g.connect(coreBus);
      }
      osc.start(t0);
      pitchOscs.push(osc);
      stoppers.push((at) => {
        try {
          osc.stop(at);
        } catch {}
      });
      return osc;
    };

    const wavesPool: OscillatorType[] = ['sine', 'triangle', 'sawtooth', 'square'];
    let envAtk = 0.004;
    let envSus = 0.72;
    let envRel = 0.24;

    if (eng === 0) {
      // Harmonic Additive Organ / Glass Bank
      const numH = 16;
      const real = new Float32Array(numH);
      const imag = new Float32Array(numH);
      const oddBias = r() > 0.55;
      for (let h = 1; h < numH; h++) {
        if (oddBias && h % 2 === 0 && r() > 0.35) continue;
        imag[h] = (r() * 0.85 + 0.08) / Math.pow(h, 0.55 + r() * 0.9);
      }
      const pWave = ctx.createPeriodicWave(real, imag, { disableNormalization: false });
      const spread = 3 + r() * 14;
      addAutoOsc('custom', targetFreq, 0.44, -spread, -0.45, pWave);
      addAutoOsc('custom', targetFreq, 0.44, spread, 0.45, pWave);
      if (r() > 0.35) {
        const ratio = r() > 0.5 ? 2 : r() > 0.5 ? 0.5 : 1.5;
        addAutoOsc('sine', targetFreq * ratio, 0.2, (r() - 0.5) * 10, 0);
      }
      envAtk = 0.005 + r() * 0.14;
      envSus = 0.55 + r() * 0.35;
      envRel = 0.12 + r() * 0.65;
    } else if (eng === 1) {
      // Dual-Operator FM Bell / Metallic Crystal
      const ratioPool = [1, 1.5, 2, 2.5, 3, 3.5, 4, 5, 7];
      const fmRatio = ratioPool[Math.floor(r() * ratioPool.length)];
      const mod = ctx.createOscillator();
      mod.type = r() > 0.72 ? 'triangle' : 'sine';
      mod.frequency.setValueAtTime(Math.min(ctx.sampleRate * 0.4, targetFreq * fmRatio), t0);
      const modEnv = ctx.createGain();
      const fmIndex = 0.8 + r() * 4.2;
      const fmDecay = 0.14 + r() * 0.85;
      modEnv.gain.setValueAtTime(targetFreq * fmIndex, t0);
      modEnv.gain.exponentialRampToValueAtTime(Math.max(2, targetFreq * 0.04), t0 + fmDecay);

      const car = ctx.createOscillator();
      car.type = 'sine';
      car.frequency.setValueAtTime(targetFreq, t0);
      mod.connect(modEnv);
      modEnv.connect(car.frequency);

      const cg = ctx.createGain();
      cg.gain.value = 0.58;
      car.connect(cg);
      cg.connect(coreBus);
      car.start(t0);
      mod.start(t0);
      pitchOscs.push(car, mod);
      stoppers.push((at) => {
        try {
          car.stop(at);
          mod.stop(at);
        } catch {}
      });

      addAutoOsc(
        'triangle',
        targetFreq * (r() > 0.5 ? 1 : 2),
        0.2,
        (r() - 0.5) * 14,
        0.35,
        undefined,
        0.6 + r() * 0.9
      );
      envAtk = 0.002 + r() * 0.02;
      envSus = 0.22 + r() * 0.36;
      envRel = 0.28 + r() * 0.85;
    } else if (eng === 2) {
      // Wide Unison Supersaw / Pad Stack
      const wType = wavesPool[Math.floor(1 + r() * 3)]; // tri / saw / sqr
      const detuneMax = 10 + r() * 28;
      const voiceCnt = 4;
      for (let i = 0; i < voiceCnt; i++) {
        const pos = i / (voiceCnt - 1) - 0.5;
        addAutoOsc(wType, targetFreq, 0.26, pos * 2 * detuneMax, pos * 1.4);
      }
      if (r() > 0.3) {
        addAutoOsc('sine', targetFreq * 0.5, 0.24, 0, 0);
      }
      const startCut = 300 + r() * 2400;
      const endCut = Math.max(220, Math.min(16000, startCut * (0.4 + r() * 3.2)));
      toneFilter.frequency.setValueAtTime(startCut, t0);
      toneFilter.frequency.exponentialRampToValueAtTime(endCut, t0 + 0.16 + r() * 0.5);
      envAtk = 0.004 + r() * 0.32;
      envSus = 0.62 + r() * 0.3;
      envRel = 0.18 + r() * 0.85;
    } else if (eng === 3) {
      // Vocal Formant / Airy Choir
      const fBus = ctx.createGain();
      const src1 = ctx.createOscillator();
      const src2 = ctx.createOscillator();
      src1.type = 'sawtooth';
      src2.type = r() > 0.5 ? 'sawtooth' : 'square';
      src1.frequency.setValueAtTime(targetFreq, t0);
      src2.frequency.setValueAtTime(targetFreq, t0);
      const det = 4 + r() * 12;
      src1.detune.setValueAtTime(-det, t0);
      src2.detune.setValueAtTime(det, t0);
      const sg1 = ctx.createGain();
      const sg2 = ctx.createGain();
      sg1.gain.value = 0.42;
      sg2.gain.value = 0.42;
      src1.connect(sg1);
      src2.connect(sg2);
      sg1.connect(fBus);
      sg2.connect(fBus);
      src1.start(t0);
      src2.start(t0);
      pitchOscs.push(src1, src2);
      stoppers.push((at) => {
        try {
          src1.stop(at);
          src2.stop(at);
        } catch {}
      });

      const vowelStarts: Array<[number, number]> = [
        [320, 780],
        [520, 1180],
        [680, 1420],
        [440, 1950],
        [360, 2250],
      ];
      const [f1Hz, f2Hz] = vowelStarts[Math.floor(r() * vowelStarts.length)];
      [f1Hz, f2Hz].forEach((hz, idx) => {
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.setValueAtTime(hz, t0);
        bp.frequency.linearRampToValueAtTime(hz * (0.78 + r() * 0.52), t0 + 0.45);
        bp.Q.value = 3.2 + r() * 2.2;
        const g = ctx.createGain();
        g.gain.value = idx === 0 ? 1.15 : 0.85;
        fBus.connect(bp);
        bp.connect(g);
        g.connect(coreBus);
      });
      // Warm dry blend so every pitch stays consistent
      const dryLp = ctx.createBiquadFilter();
      dryLp.type = 'lowpass';
      dryLp.frequency.value = 880;
      const dryG = ctx.createGain();
      dryG.gain.value = 0.34;
      fBus.connect(dryLp);
      dryLp.connect(dryG);
      dryG.connect(coreBus);

      // Gentle breath air
      const nSrc = ctx.createBufferSource();
      nSrc.buffer = getNoiseBuffer(ctx);
      nSrc.loop = true;
      const nBp = ctx.createBiquadFilter();
      nBp.type = 'bandpass';
      nBp.frequency.value = 1800 + r() * 2200;
      nBp.Q.value = 1.6;
      const nG = ctx.createGain();
      nG.gain.value = 0.04 + r() * 0.06;
      nSrc.connect(nBp);
      nBp.connect(nG);
      nG.connect(coreBus);
      nSrc.start(t0);
      stoppers.push((at) => {
        try {
          nSrc.stop(at);
        } catch {}
      });

      envAtk = 0.03 + r() * 0.24;
      envSus = 0.72 + r() * 0.22;
      envRel = 0.22 + r() * 0.7;
    } else if (eng === 4) {
      // Snappy Woody / Metallic Pluck
      const wMain = r() > 0.5 ? 'triangle' : 'sawtooth';
      const decaySec = 0.24 + r() * 0.95;
      addAutoOsc(wMain, targetFreq, 0.56, -4, -0.25, undefined, decaySec);
      addAutoOsc('sine', targetFreq * (r() > 0.5 ? 2 : 3), 0.26, 5, 0.25, undefined, decaySec * 0.5);
      // Short attack transient click
      const nSrc = ctx.createBufferSource();
      nSrc.buffer = getNoiseBuffer(ctx);
      const nBp = ctx.createBiquadFilter();
      nBp.type = 'bandpass';
      nBp.frequency.value = 900 + r() * 3400;
      nBp.Q.value = 1.8;
      const nG = ctx.createGain();
      nG.gain.setValueAtTime(0.28, t0);
      nG.gain.exponentialRampToValueAtTime(0.0005, t0 + 0.025 + r() * 0.03);
      nSrc.connect(nBp);
      nBp.connect(nG);
      nG.connect(coreBus);
      nSrc.start(t0);
      stoppers.push((at) => {
        try {
          nSrc.stop(at);
        } catch {}
      });

      const peakCut = Math.min(16000, 2600 + r() * 8800);
      toneFilter.frequency.setValueAtTime(peakCut, t0);
      toneFilter.frequency.exponentialRampToValueAtTime(
        Math.max(280, 320 + toneNorm * 1800),
        t0 + 0.14 + r() * 0.22
      );
      envAtk = 0.002;
      envSus = 0.14 + r() * 0.24;
      envRel = 0.12 + r() * 0.36;
    } else {
      // Drive Bass / Heavy Sub-Lead
      const bassFreq = pitch >= 48 ? targetFreq * 0.5 : targetFreq;
      addAutoOsc('sine', bassFreq, 0.48, 0, 0);
      const gritW = r() > 0.5 ? 'sawtooth' : 'square';
      const semi2 = r() > 0.7 ? 7 : 0;
      addAutoOsc(gritW, bassFreq * Math.pow(2, semi2 / 12), 0.3, -9, -0.2);
      addAutoOsc(gritW, bassFreq, 0.3, 9, 0.2);

      const drvBase = 240 + toneNorm * 1800;
      toneFilter.frequency.setValueAtTime(Math.min(9500, drvBase * (2.2 + r() * 2.4)), t0);
      toneFilter.frequency.exponentialRampToValueAtTime(Math.max(180, drvBase), t0 + 0.16 + r() * 0.25);
      toneFilter.Q.value = 1.6 + r() * 4.5;
      envAtk = 0.003;
      envSus = 0.64 + r() * 0.28;
      envRel = 0.08 + r() * 0.24;
    }

    // Subtle seeded pitch vibrato on ~45% of non-pluck presets
    if (r() > 0.55 && pitchOscs.length > 0 && eng !== 4) {
      const lfo = ctx.createOscillator();
      const lfoG = ctx.createGain();
      lfo.frequency.value = 3.2 + r() * 3.8;
      lfoG.gain.value = 4 + r() * 14;
      lfo.connect(lfoG);
      for (const osc of pitchOscs) {
        lfoG.connect(osc.detune);
      }
      lfo.start(t0);
      stoppers.push((at) => {
        try {
          lfo.stop(at);
        } catch {}
      });
    }

    attachAutoRelease(envAtk, envSus, envRel);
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
