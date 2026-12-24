import { PianoPresetId } from '../types/daw';
import { midiToFrequency } from '../utils/music';

export type BodyIrKind =
  | 'piano-grand'
  | 'piano-upright'
  | 'guitar-wood'
  | 'violin-wood'
  | 'brass-hall';

export interface InstrumentWaveBank {
  bowedString: PeriodicWave;
  clarinetReed: PeriodicWave;
  saxReed: PeriodicWave;
  brassHorn: PeriodicWave;
  fluteJet: PeriodicWave;
  choirVocal: PeriodicWave;
}

const MAX_BUFFER_CACHE_ENTRIES = 96;

const pianoBufferCache = new WeakMap<BaseAudioContext, Map<string, AudioBuffer>>();
const pluckBufferCache = new WeakMap<BaseAudioContext, Map<string, AudioBuffer>>();
const bellBufferCache = new WeakMap<BaseAudioContext, Map<string, AudioBuffer>>();
const waveBankCache = new WeakMap<BaseAudioContext, InstrumentWaveBank>();
const bodyIrCache = new WeakMap<BaseAudioContext, Partial<Record<BodyIrKind, AudioBuffer>>>();
const sharedBodyConvolverCache = new WeakMap<AudioNode, Partial<Record<BodyIrKind, GainNode>>>();
const pickupBarkCache = new WeakMap<BaseAudioContext, Float32Array<ArrayBuffer>>();
const reedCurveCache = new WeakMap<BaseAudioContext, Float32Array<ArrayBuffer>>();

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function getOrCreateMap(
  wm: WeakMap<BaseAudioContext, Map<string, AudioBuffer>>,
  ctx: BaseAudioContext
): Map<string, AudioBuffer> {
  let map = wm.get(ctx);
  if (!map) {
    map = new Map();
    wm.set(ctx, map);
  }
  return map;
}

function setBoundedCache(map: Map<string, AudioBuffer>, key: string, buf: AudioBuffer): void {
  if (map.size >= MAX_BUFFER_CACHE_ENTRIES) {
    const oldestKey = map.keys().next().value;
    if (oldestKey !== undefined) {
      map.delete(oldestKey);
    }
  }
  map.set(key, buf);
}

/**
 * Exact phase delay (in samples) of 1-pole loop lowpass H(z) = (1 - a) / (1 - a * z^-1)
 * at angular frequency omega = 2 * pi * f / sr.
 */
function lowpassPhaseDelay(a: number, omega: number): number {
  if (a <= 1e-6 || omega <= 1e-7) return a / Math.max(1e-6, 1 - a);
  const re = 1 - a * Math.cos(omega);
  const im = a * Math.sin(omega);
  return Math.atan2(im, re) / omega;
}

/**
 * Exact phase delay (in samples) of 1st-order allpass H(z) = (c + z^-1) / (1 + c * z^-1)
 * at angular frequency omega. For negative c in (-0.5, 0), high partials see shorter delay ->
 * authentic stiff steel piano-wire inharmonic sharpness!
 */
function allpassPhaseDelay(c: number, omega: number): number {
  if (Math.abs(c) < 1e-6 || omega <= 1e-7) return (1 - c) / Math.max(1e-4, 1 + c);
  const cosW = Math.cos(omega);
  const sinW = Math.sin(omega);
  const numRe = c + cosW;
  const numIm = -sinW;
  const denRe = 1 + c * cosW;
  const denIm = -c * sinW;
  let phase = Math.atan2(numIm, numRe) - Math.atan2(denIm, denRe);
  if (phase > 0) phase -= Math.PI * 2;
  return -phase / omega;
}

/**
 * Precomputed custom PeriodicWaves modeling real acoustic harmonic profiles
 * (helmholtz bowed string, cylindrical clarinet reed, conical sax, brass bell flare, jet flute).
 */
export function getInstrumentPeriodicWaves(ctx: BaseAudioContext): InstrumentWaveBank {
  const cached = waveBankCache.get(ctx);
  if (cached) return cached;

  const makeWave = (partials: number, imagFn: (n: number) => number, realFn?: (n: number) => number): PeriodicWave => {
    const real = new Float32Array(partials + 1);
    const imag = new Float32Array(partials + 1);
    for (let n = 1; n <= partials; n++) {
      imag[n] = imagFn(n);
      real[n] = realFn ? realFn(n) : 0;
    }
    return ctx.createPeriodicWave(real, imag, { disableNormalization: false });
  };

  // Bowed Helmholtz motion: gentler high harmonic rolloff than digital sawtooth + rosin mode ripple
  const bowedString = makeWave(36, (n) => {
    const sign = n % 2 === 0 ? -1 : 1;
    const ripple = 1 + 0.14 * Math.sin(n * 0.72);
    return (sign * ripple) / Math.pow(n, 1.18);
  });

  // Clarinet cylindrical bore: odd harmonics dominate strongly, subtle even partials from asymmetry
  const clarinetReed = makeWave(28, (n) => {
    if (n % 2 === 1) {
      return 1 / Math.pow(n, 1.15);
    }
    return 0.14 / Math.pow(n, 1.45);
  });

  // Saxophone conical bore reed: full warm harmonic core with rich upper-mid reed partials
  const saxReed = makeWave(32, (n) => {
    const formantBoost = 1 + 0.35 * Math.exp(-Math.pow((n - 4) / 2.2, 2));
    return formantBoost / Math.pow(n, 1.08);
  });

  // Brass / Trumpet horn: strong 2nd-6th harmonics for brassy golden flare
  const brassHorn = makeWave(36, (n) => {
    const brassCore = n === 1 ? 0.88 : 1.15 * Math.exp(-Math.pow((n - 3.5) / 3.2, 2)) + 0.55;
    return brassCore / Math.pow(n, 1.05);
  });

  // Concert Flute edge-tone jet: silky fundamental + soft breath-driven 2nd & 3rd partials
  const fluteJet = makeWave(12, (n) => {
    if (n === 1) return 1.0;
    if (n === 2) return 0.34;
    if (n === 3) return 0.13;
    if (n === 4) return 0.045;
    return 0.02 / n;
  });

  // Vocal choir formant base
  const choirVocal = makeWave(28, (n) => {
    return 1 / Math.pow(n, 1.24);
  });

  const bank: InstrumentWaveBank = {
    bowedString,
    clarinetReed,
    saxReed,
    brassHorn,
    fluteJet,
    choirVocal,
  };
  waveBankCache.set(ctx, bank);
  return bank;
}

/**
 * Asymmetric magnetic pickup saturation curve for real Rhodes "bark".
 */
export function getPickupBarkCurve(ctx: BaseAudioContext): Float32Array<ArrayBuffer> {
  const cached = pickupBarkCache.get(ctx);
  if (cached) return cached;
  const n = 512;
  const backing = new ArrayBuffer(n * Float32Array.BYTES_PER_ELEMENT);
  const curve = new Float32Array(backing);
  for (let i = 0; i < n; i++) {
    const x = (i * 2) / (n - 1) - 1;
    // Slight asymmetry generates warm 2nd harmonic growl on harder velocity strikes
    curve[i] = Math.tanh((x + 0.22 * x * x - 0.06 * x * x * x) * 1.65) * 0.9;
  }
  pickupBarkCache.set(ctx, curve);
  return curve;
}

/**
 * Soft asymmetric reed/brass saturation curve.
 */
export function getReedCurve(ctx: BaseAudioContext): Float32Array<ArrayBuffer> {
  const cached = reedCurveCache.get(ctx);
  if (cached) return cached;
  const n = 512;
  const backing = new ArrayBuffer(n * Float32Array.BYTES_PER_ELEMENT);
  const curve = new Float32Array(backing);
  for (let i = 0; i < n; i++) {
    const x = (i * 2) / (n - 1) - 1;
    curve[i] = Math.tanh((x * 1.45 + 0.18 * x * x) * 1.25);
  }
  reedCurveCache.set(ctx, curve);
  return curve;
}

/**
 * Synthesizes causal stereo acoustic body Impulse Responses (soundboard, wooden guitar cavity,
 * violin wood chamber, brass concert wood) with zero direct-path latency.
 */
function getBodyIrBuffer(ctx: BaseAudioContext, kind: BodyIrKind): AudioBuffer {
  let ctxCache = bodyIrCache.get(ctx);
  if (!ctxCache) {
    ctxCache = {};
    bodyIrCache.set(ctx, ctxCache);
  }
  const existing = ctxCache[kind];
  if (existing) return existing;

  const sr = ctx.sampleRate;
  const durationSec =
    kind === 'piano-grand'
      ? 0.145
      : kind === 'guitar-wood'
      ? 0.11
      : kind === 'piano-upright'
      ? 0.105
      : 0.095;
  const length = Math.max(256, Math.floor(sr * durationSec));
  const buffer = ctx.createBuffer(2, length, sr);
  const left = buffer.getChannelData(0);
  const right = buffer.getChannelData(1);

  type ModeSpec = { hz: number; q: number; amp: number; pan: number };
  const modes: ModeSpec[] =
    kind === 'piano-grand'
      ? [
          { hz: 112, q: 10, amp: 0.28, pan: -0.1 },
          { hz: 178, q: 12, amp: 0.24, pan: 0.14 },
          { hz: 256, q: 14, amp: 0.22, pan: -0.18 },
          { hz: 385, q: 16, amp: 0.18, pan: 0.22 },
          { hz: 540, q: 18, amp: 0.14, pan: -0.16 },
          { hz: 820, q: 20, amp: 0.11, pan: 0.2 },
          { hz: 1280, q: 22, amp: 0.08, pan: -0.24 },
          { hz: 2150, q: 24, amp: 0.055, pan: 0.18 },
          { hz: 3300, q: 26, amp: 0.03, pan: -0.12 },
        ]
      : kind === 'piano-upright'
      ? [
          { hz: 155, q: 10, amp: 0.26, pan: -0.08 },
          { hz: 280, q: 12, amp: 0.24, pan: 0.12 },
          { hz: 425, q: 14, amp: 0.2, pan: -0.12 },
          { hz: 690, q: 16, amp: 0.13, pan: 0.16 },
          { hz: 1180, q: 18, amp: 0.08, pan: -0.1 },
          { hz: 2200, q: 20, amp: 0.04, pan: 0.08 },
        ]
      : kind === 'guitar-wood'
      ? [
          { hz: 102, q: 9, amp: 0.34, pan: -0.05 }, // Soundhole Helmholtz air mode
          { hz: 198, q: 12, amp: 0.32, pan: 0.08 }, // Main spruce top mode
          { hz: 285, q: 14, amp: 0.18, pan: -0.16 },
          { hz: 415, q: 16, amp: 0.16, pan: 0.15 }, // Cross-brace dipole
          { hz: 680, q: 18, amp: 0.1, pan: -0.12 },
          { hz: 1320, q: 20, amp: 0.06, pan: 0.12 },
          { hz: 2450, q: 22, amp: 0.035, pan: -0.1 },
        ]
      : kind === 'violin-wood'
      ? [
          { hz: 278, q: 11, amp: 0.3, pan: -0.14 }, // A0 f-hole air mode
          { hz: 468, q: 13, amp: 0.28, pan: 0.16 }, // B1- body mode
          { hz: 548, q: 14, amp: 0.25, pan: -0.18 }, // B1+ top wood mode
          { hz: 1140, q: 16, amp: 0.14, pan: 0.2 }, // Nasal chest clarity
          { hz: 2350, q: 18, amp: 0.12, pan: -0.15 }, // Violin bridge hill
          { hz: 3400, q: 20, amp: 0.04, pan: 0.12 },
        ]
      : [
          { hz: 320, q: 10, amp: 0.22, pan: -0.2 },
          { hz: 680, q: 12, amp: 0.18, pan: 0.24 },
          { hz: 1250, q: 14, amp: 0.14, pan: -0.22 },
          { hz: 2250, q: 16, amp: 0.09, pan: 0.2 },
        ];

  const rand = mulberry32(
    kind === 'piano-grand'
      ? 101
      : kind === 'piano-upright'
      ? 202
      : kind === 'guitar-wood'
      ? 303
      : kind === 'violin-wood'
      ? 404
      : 505
  );

  // Direct spike at t = 0 guarantees instant transient response
  left[0] = 0.56;
  right[0] = 0.56;

  // Dense early wooden diffusion bed starting after 0.4ms
  const diffuseTau = durationSec * 0.28;
  for (let i = Math.floor(sr * 0.0004); i < length; i++) {
    const t = i / sr;
    const env = Math.exp(-t / diffuseTau) * 0.095;
    left[i] += (rand() * 2 - 1) * env;
    right[i] += (rand() * 2 - 1) * env;
  }

  // Add damped acoustic body resonances
  for (const m of modes) {
    const w = 2 * Math.PI * m.hz;
    const tau = Math.max(0.008, m.q / (Math.PI * m.hz));
    const phase = rand() * Math.PI * 2;
    const gainL = m.amp * 0.055 * (1 - m.pan * 0.45);
    const gainR = m.amp * 0.055 * (1 + m.pan * 0.45);
    // Start body response smoothly after 0.2ms
    for (let i = 1; i < length; i++) {
      const t = i / sr;
      const decay = Math.exp(-t / tau);
      if (decay < 0.001) break;
      const v = Math.sin(w * t + phase) * decay;
      left[i] += v * gainL;
      right[i] += v * gainR;
    }
  }

  // Smooth tail fade out & normalize energy carefully so ConvolverNode output stays predictable
  const fadeSamples = Math.min(256, Math.floor(length * 0.12));
  let energySum = 0;
  for (let i = 0; i < length; i++) {
    if (i >= length - fadeSamples) {
      const f = (length - i) / fadeSamples;
      left[i] *= f;
      right[i] *= f;
    }
    energySum += left[i] * left[i] + right[i] * right[i];
  }
  const rmsScale = 0.88 / Math.max(0.4, Math.sqrt(energySum * 0.5));
  for (let i = 0; i < length; i++) {
    left[i] *= rmsScale;
    right[i] *= rmsScale;
  }

  ctxCache[kind] = buffer;
  return buffer;
}

/**
 * Returns a shared per-track acoustic body Convolver input GainNode connected to `dest`.
 * All notes on the same track share one ConvolverNode, matching real single-soundboard physics
 * and avoiding per-note FFT Convolver allocations.
 */
export function getSharedBodyConvolverInput(
  ctx: BaseAudioContext,
  dest: AudioNode,
  kind: BodyIrKind
): GainNode {
  let perDest = sharedBodyConvolverCache.get(dest);
  if (!perDest) {
    perDest = {};
    sharedBodyConvolverCache.set(dest, perDest);
  }
  const cached = perDest[kind];
  if (cached) return cached;

  const input = ctx.createGain();
  input.gain.value = 1;
  const convolver = ctx.createConvolver();
  convolver.normalize = false;
  convolver.buffer = getBodyIrBuffer(ctx, kind);

  input.connect(convolver);
  convolver.connect(dest);
  perDest[kind] = input;
  return input;
}

/**
 * Coupled 3-string Stiff Steel-Wire Piano Waveguide + Felt Hammer Contact Model.
 * Renders authentic piano physics:
 *  - Velocity-dependent wool-felt hammer contact duration & spectral strike comb (~1/7.2 string length)
 *  - 2 or 3 detuned coupled strings interacting at the bridge (natural bloom & two-stage decay)
 *  - Stiff-string allpass dispersion (sharp upper inharmonicity like real steel wire)
 *  - Pitch-accurate analytical phase-delay compensation + stereo width
 */
export function getPianoSampleBuffer(
  ctx: BaseAudioContext,
  preset: 'grand' | 'studio' | 'bright',
  pitch: number,
  velNorm: number
): AudioBuffer {
  const velBucket = velNorm < 0.42 ? 0 : velNorm < 0.76 ? 1 : 2;
  const clampedPitch = Math.max(24, Math.min(108, Math.round(pitch)));
  const cache = getOrCreateMap(pianoBufferCache, ctx);
  const key = `${preset}:${clampedPitch}:${velBucket}`;
  const existing = cache.get(key);
  if (existing) return existing;

  const sr = ctx.sampleRate;
  const freq = midiToFrequency(clampedPitch);
  const keyNorm = Math.max(0, Math.min(1, (clampedPitch - 24) / 72));
  const velLevel = velBucket === 0 ? 0.28 : velBucket === 1 ? 0.62 : 0.96;

  // Higher notes naturally ring shorter than bass wound strings
  const presetDurScale = preset === 'studio' ? 0.78 : preset === 'bright' ? 1.06 : 1.0;
  const totalSec = Math.max(1.85, Math.min(5.2, (4.8 * Math.pow(0.38, keyNorm) + 0.55) * presetDurScale));
  const totalSamples = Math.floor(sr * totalSec);

  const buffer = ctx.createBuffer(2, totalSamples, sr);
  const outL = buffer.getChannelData(0);
  const outR = buffer.getChannelData(1);

  // Number of coupled strings per key (1 wound string lowest bass, 2 tenor, 3 treble unison)
  const numStrings = clampedPitch < 38 ? 2 : 3;
  const detuneProfile =
    preset === 'studio'
      ? [1.0, 1.00072, 0.99922]
      : preset === 'bright'
      ? [1.0, 1.00044, 0.99954]
      : [1.0, 1.00054, 0.99944];

  // Loop lowpass damping: lower values = brighter steel, higher = warmer upright felt
  const baseDamp = preset === 'bright' ? 0.12 : preset === 'studio' ? 0.25 : 0.18;
  const damp = Math.max(0.06, Math.min(0.46, baseDamp + keyNorm * 0.12 - velLevel * 0.06));

  // Stiffness dispersion coefficient: negative c makes upper partials slightly sharper
  const dispC = -Math.max(0.015, Math.min(0.32, 0.035 + keyNorm * 0.19));

  // RT60 per period -> loop feedback multiplier
  const rt60Sec = (5.0 * Math.pow(0.34, keyNorm) + 0.65) * presetDurScale;

  // Build velocity-sensitive wool-felt hammer excitation pulse
  // Softer touch -> wider hammer contact time -> smoother rolloff of harsh harmonics
  const contactMs = (3.4 - velLevel * 1.95) * (1 - keyNorm * 0.55) * (preset === 'bright' ? 0.82 : 1.0);
  const contactSamples = Math.max(6, Math.min(260, Math.round((sr * contactMs) / 1000)));
  const periodSamples = sr / freq;
  const strikeLag = Math.max(2, Math.min(180, Math.round(periodSamples / 7.2)));

  // Excitation array (felt pulse passed through strike-position comb + soft wood knock)
  const excLen = contactSamples + strikeLag + 64;
  const exc = new Float32Array(excLen);
  const rand = mulberry32(clampedPitch * 97 + velBucket * 31 + (preset === 'bright' ? 7 : 3));

  const pulseShape = preset === 'bright' ? 1.15 : preset === 'studio' ? 1.65 : 1.45;
  const rawPulse = new Float32Array(excLen);
  for (let i = 0; i < contactSamples; i++) {
    const u = i / contactSamples;
    const bell = Math.pow(0.5 * (1 - Math.cos(2 * Math.PI * u)), pulseShape);
    // Subtle micro-felt fiber irregularity so attacks feel organic, never robotic
    const fiber = 1 + (rand() * 2 - 1) * (0.08 + velLevel * 0.14);
    rawPulse[i] = bell * fiber;
  }

  // Strike-point comb (suppresses ~7th harmonic just like real piano hammer strike @ 1/7 string)
  for (let i = 0; i < excLen; i++) {
    const delayed = i >= strikeLag ? rawPulse[i - strikeLag] : 0;
    exc[i] = rawPulse[i] - 0.82 * delayed;
  }

  // Felt hammer thud + wooden keybed transient (mixed softly at attack)
  const thumpHz = 160 + keyNorm * 420 + velLevel * 180;
  const thumpW = (2 * Math.PI * thumpHz) / sr;
  const thumpLen = Math.min(totalSamples, Math.floor(sr * 0.036));

  // Preallocate waveguide buffers for the coupled strings
  interface StringLine {
    buf: Float32Array;
    mask: number;
    writeIdx: number;
    intDelay: number;
    eta: number;
    apX1: number;
    apY1: number;
    dispX1: number;
    dispY1: number;
    lpPrev: number;
    gLoop: number;
    dcX1: number;
    dcY1: number;
    panL: number;
    panR: number;
  }

  const strings: StringLine[] = [];
  for (let s = 0; s < numStrings; s++) {
    const fStr = freq * detuneProfile[s];
    const omega = (2 * Math.PI * fStr) / sr;
    const dLp = lowpassPhaseDelay(damp, omega);
    const dAp = allpassPhaseDelay(dispC, omega);
    const rawDelay = Math.max(4.5, sr / fStr - dLp - dAp);

    let intDelay = Math.floor(rawDelay);
    let frac = rawDelay - intDelay;
    if (frac < 0.25 && intDelay > 2) {
      intDelay -= 1;
      frac += 1;
    }
    const eta = (1 - frac) / (1 + frac);

    let pow2 = 8;
    while (pow2 < intDelay + 8) pow2 <<= 1;

    // Slightly staggered per-string RT60 enriches natural bridge coupling beating
    const strRt = rt60Sec * (s === 0 ? 1.0 : s === 1 ? 0.96 : 1.04);
    const gLoop = Math.min(0.9992, Math.pow(0.001, 1 / Math.max(12, fStr * strRt)));

    const pan = numStrings === 2 ? (s === 0 ? -0.18 : 0.18) : s === 0 ? 0 : s === 1 ? -0.26 : 0.26;
    const panAngle = ((pan + 1) * 0.25) * Math.PI;

    strings.push({
      buf: new Float32Array(pow2),
      mask: pow2 - 1,
      writeIdx: 0,
      intDelay,
      eta,
      apX1: 0,
      apY1: 0,
      dispX1: 0,
      dispY1: 0,
      lpPrev: 0,
      gLoop,
      dcX1: 0,
      dcY1: 0,
      panL: Math.cos(panAngle),
      panR: Math.sin(panAngle),
    });
  }

  // Coupling factor at bridge: tiny exchange causes strings to go out of phase -> real piano bloom!
  const bridgeMix = 0.0028;
  const lastOut = new Float32Array(numStrings);

  // Recurrence bass body support for lower keys (gives C1-F3 huge acoustic weight)
  const bassWeight = clampedPitch < 58 ? Math.max(0, (58 - clampedPitch) / 34) : 0;
  const w1 = (2 * Math.PI * freq) / sr;
  const k1 = 2 * Math.cos(w1);
  let r1Prev = Math.sin(-w1);
  let r1Cur = 0;
  const bassDecayPerSample = Math.exp(-1 / Math.max(sr * 0.4, sr * rt60Sec * 0.72));
  let bassEnv = bassWeight * (0.22 + velLevel * 0.14);

  const keyPan = (keyNorm - 0.5) * 0.3;
  const masterGain = 0.42 / Math.sqrt(numStrings);
  const fadeOutSamples = Math.floor(sr * 0.14);

  for (let i = 0; i < totalSamples; i++) {
    const exSample = i < excLen ? exc[i] : 0;
    let bridgeSum = 0;
    for (let s = 0; s < numStrings; s++) {
      bridgeSum += lastOut[s];
    }
    bridgeSum *= bridgeMix;

    let frameL = 0;
    let frameR = 0;

    for (let s = 0; s < numStrings; s++) {
      const st = strings[s];
      const readIdx = (st.writeIdx - st.intDelay) & st.mask;
      const xDel = st.buf[readIdx];

      // 1. Thiran fractional delay allpass
      const fracOut = st.eta * xDel + st.apX1 - st.eta * st.apY1;
      st.apX1 = xDel;
      st.apY1 = fracOut;

      // 2. Stiff wire dispersion allpass
      const dispOut = dispC * fracOut + st.dispX1 - dispC * st.dispY1;
      st.dispX1 = fracOut;
      st.dispY1 = dispOut;

      // 3. String damping lowpass
      const lpOut = (1 - damp) * dispOut + damp * st.lpPrev;
      st.lpPrev = lpOut;

      // 4. DC blocker inside loop prevents slow offset drift
      const dcOut = lpOut - st.dcX1 + 0.996 * st.dcY1;
      st.dcX1 = lpOut;
      st.dcY1 = dcOut;

      // Coupled input + hammer excitation (subtle random micro-offset per string avoids phase-lock)
      const strExc = s === 0 ? exSample : s === 1 ? exSample * 0.97 : exSample * 1.02;
      const nextIn = dcOut * st.gLoop + bridgeSum * 0.35 + strExc;
      st.buf[st.writeIdx] = nextIn;
      st.writeIdx = (st.writeIdx + 1) & st.mask;

      lastOut[s] = dcOut;
      frameL += dcOut * st.panL;
      frameR += dcOut * st.panR;
    }

    // Add felt hammer thump & bass wound body bloom
    let thump = 0;
    if (i < thumpLen) {
      const tEnv = Math.exp(-i / (sr * 0.009)) * (0.16 + velLevel * 0.24);
      thump = Math.sin(thumpW * i) * tEnv + (rand() * 2 - 1) * tEnv * 0.22;
    }

    let bassFund = 0;
    if (bassWeight > 0) {
      const rNext = k1 * r1Cur - r1Prev;
      r1Prev = r1Cur;
      r1Cur = rNext;
      // Fast gentle onset over first 2ms so no click
      const onset = i < 96 ? i / 96 : 1;
      bassFund = rNext * bassEnv * onset;
      bassEnv *= bassDecayPerSample;
    }

    let sL = frameL * masterGain + thump + bassFund * (1 - keyPan * 0.35);
    let sR = frameR * masterGain + thump + bassFund * (1 + keyPan * 0.35);

    // Subtle global keybed panorama
    sL *= 1 - keyPan * 0.25;
    sR *= 1 + keyPan * 0.25;

    if (i >= totalSamples - fadeOutSamples) {
      const tail = (totalSamples - i) / fadeOutSamples;
      sL *= tail;
      sR *= tail;
    }

    // Soft safety limiter prevents overshoots on intense fortissimo bass strikes
    outL[i] = Math.tanh(sL * 0.92);
    outR[i] = Math.tanh(sR * 0.92);
  }

  setBoundedCache(cache, key, buffer);
  return buffer;
}

/**
 * True Karplus-Strong Digital Waveguide Plucked String synthesizer for:
 *  - 'str-pluck' (Acoustic Guitar: steel/nylon pick comb + body knock)
 *  - 'str-harp'  (Concert Harp: soft warm center-string fingertip pluck + long tail)
 *  - 'bass-upright' (Acoustic Finger Bass: deep warm wound string + soft fleshy thumb attack)
 */
export function getPluckSampleBuffer(
  ctx: BaseAudioContext,
  preset: 'str-pluck' | 'str-harp' | 'bass-upright',
  pitch: number,
  velNorm: number
): AudioBuffer {
  const velBucket = velNorm < 0.45 ? 0 : velNorm < 0.78 ? 1 : 2;
  const clampedPitch = Math.max(24, Math.min(104, Math.round(pitch)));
  const cache = getOrCreateMap(pluckBufferCache, ctx);
  const key = `${preset}:${clampedPitch}:${velBucket}`;
  const existing = cache.get(key);
  if (existing) return existing;

  const sr = ctx.sampleRate;
  const freq = midiToFrequency(clampedPitch);
  const keyNorm = Math.max(0, Math.min(1, (clampedPitch - 24) / 72));
  const velLevel = velBucket === 0 ? 0.35 : velBucket === 1 ? 0.68 : 0.98;

  const totalSec =
    preset === 'str-harp'
      ? Math.max(2.2, 4.2 * Math.pow(0.42, keyNorm))
      : preset === 'bass-upright'
      ? Math.max(1.6, 3.0 * Math.pow(0.55, keyNorm))
      : Math.max(1.7, 3.2 * Math.pow(0.42, keyNorm));
  const totalSamples = Math.floor(sr * totalSec);

  const buffer = ctx.createBuffer(2, totalSamples, sr);
  const outL = buffer.getChannelData(0);
  const outR = buffer.getChannelData(1);

  const damp =
    preset === 'bass-upright'
      ? Math.min(0.68, 0.42 + (1 - velLevel) * 0.18)
      : preset === 'str-harp'
      ? Math.min(0.52, 0.24 + (1 - velLevel) * 0.16)
      : Math.min(0.46, 0.14 + (1 - velLevel) * 0.18 + keyNorm * 0.08);

  const omega = (2 * Math.PI * freq) / sr;
  const dLp = lowpassPhaseDelay(damp, omega);
  const rawDelay = Math.max(4, sr / freq - dLp);

  let intDelay = Math.floor(rawDelay);
  let frac = rawDelay - intDelay;
  if (frac < 0.25 && intDelay > 2) {
    intDelay -= 1;
    frac += 1;
  }
  const eta = (1 - frac) / (1 + frac);

  let pow2 = 8;
  while (pow2 < intDelay + 8) pow2 <<= 1;
  const mask = pow2 - 1;
  const delayBuf = new Float32Array(pow2);

  // Fill initial delay line with pick-position-combed & finger-warmed excitation noise
  const rand = mulberry32(clampedPitch * 131 + velBucket * 53 + preset.length * 17);
  const rawNoise = new Float32Array(intDelay + 4);
  const pickPos = preset === 'str-harp' ? 0.36 : preset === 'bass-upright' ? 0.27 : 0.17;
  const pickLag = Math.max(1, Math.min(intDelay - 1, Math.round(intDelay * pickPos)));

  // Smooth the noise burst before entering the loop (models pick/finger contact width)
  const lpAlpha =
    preset === 'bass-upright'
      ? 0.78 - velLevel * 0.22
      : preset === 'str-harp'
      ? 0.66 - velLevel * 0.2
      : 0.44 - velLevel * 0.22;

  let smooth = 0;
  for (let i = 0; i < rawNoise.length; i++) {
    const w = rand() * 2 - 1;
    smooth = (1 - lpAlpha) * w + lpAlpha * smooth;
    rawNoise[i] = smooth;
  }

  // Apply pick-position comb & remove DC
  let mean = 0;
  const exc = new Float32Array(intDelay + 4);
  for (let i = 0; i < intDelay + 4; i++) {
    const delayed = i >= pickLag ? rawNoise[i - pickLag] : rawNoise[i + intDelay - pickLag];
    exc[i] = rawNoise[i] - 0.88 * delayed;
    mean += exc[i];
  }
  mean /= Math.max(1, exc.length);

  // Normalize excitation RMS so every pitch has consistent output volume
  let rmsSum = 0;
  for (let i = 0; i < intDelay; i++) {
    const v = exc[i] - mean;
    delayBuf[i] = v;
    rmsSum += v * v;
  }
  const excGain = 0.68 / Math.max(0.08, Math.sqrt(rmsSum / Math.max(1, intDelay)));
  for (let i = 0; i < intDelay; i++) {
    delayBuf[i] *= excGain;
  }

  const rt60 =
    preset === 'str-harp'
      ? 3.8 * Math.pow(0.42, keyNorm) + 0.6
      : preset === 'bass-upright'
      ? 2.2 * Math.pow(0.58, keyNorm) + 0.5
      : 2.6 * Math.pow(0.44, keyNorm) + 0.4;
  const gLoop = Math.min(0.999, Math.pow(0.001, 1 / Math.max(10, freq * rt60)));

  let writeIdx = intDelay;
  let apX1 = 0;
  let apY1 = 0;
  let lpPrev = 0;
  let dcX1 = 0;
  let dcY1 = 0;

  // Short micro-allpass stereo decorrelation delay for natural acoustic ear spread
  const stereoDelaySamples = Math.max(4, Math.min(28, Math.round(sr * 0.00038)));
  const rightHist = new Float32Array(stereoDelaySamples);
  let rHistIdx = 0;

  // Body thud impulse at attack (wood finger/plectrum tap)
  const tapHz = preset === 'bass-upright' ? 95 : preset === 'str-harp' ? 185 : 155;
  const tapW = (2 * Math.PI * tapHz) / sr;
  const tapLen = Math.min(totalSamples, Math.floor(sr * 0.025));

  const fadeOutSamples = Math.floor(sr * 0.12);
  const keyPan = (keyNorm - 0.5) * (preset === 'str-harp' ? 0.36 : 0.18);

  for (let i = 0; i < totalSamples; i++) {
    const readIdx = (writeIdx - intDelay) & mask;
    const xDel = delayBuf[readIdx];

    const fracOut = eta * xDel + apX1 - eta * apY1;
    apX1 = xDel;
    apY1 = fracOut;

    const lpOut = (1 - damp) * fracOut + damp * lpPrev;
    lpPrev = lpOut;

    const dcOut = lpOut - dcX1 + 0.996 * dcY1;
    dcX1 = lpOut;
    dcY1 = dcOut;

    delayBuf[writeIdx & mask] = dcOut * gLoop;
    writeIdx++;

    let tap = 0;
    if (i < tapLen) {
      tap = Math.sin(tapW * i) * Math.exp(-i / (sr * 0.005)) * (0.08 + velLevel * 0.14);
    }

    const drySample = dcOut + tap;
    const rDelayed = rightHist[rHistIdx];
    rightHist[rHistIdx] = drySample;
    rHistIdx = (rHistIdx + 1) % stereoDelaySamples;

    let sL = drySample * (1 - keyPan * 0.25);
    let sR = (drySample * 0.72 + rDelayed * 0.28) * (1 + keyPan * 0.25);

    if (i >= totalSamples - fadeOutSamples) {
      const tail = (totalSamples - i) / fadeOutSamples;
      sL *= tail;
      sR *= tail;
    }

    outL[i] = Math.tanh(sL * 0.95);
    outR[i] = Math.tanh(sR * 0.95);
  }

  setBoundedCache(cache, key, buffer);
  return buffer;
}

/**
 * Modal Celesta / Glockenspiel Steel-Bar Resonator with felt mallet impact & wood box modes.
 */
export function getBellSampleBuffer(
  ctx: BaseAudioContext,
  pitch: number,
  velNorm: number
): AudioBuffer {
  const velBucket = velNorm < 0.45 ? 0 : velNorm < 0.78 ? 1 : 2;
  const clampedPitch = Math.max(36, Math.min(108, Math.round(pitch)));
  const cache = getOrCreateMap(bellBufferCache, ctx);
  const key = `bell:${clampedPitch}:${velBucket}`;
  const existing = cache.get(key);
  if (existing) return existing;

  const sr = ctx.sampleRate;
  const freq = midiToFrequency(clampedPitch);
  const velLevel = velBucket === 0 ? 0.4 : velBucket === 1 ? 0.72 : 0.98;
  const totalSec = 2.4;
  const totalSamples = Math.floor(sr * totalSec);
  const buffer = ctx.createBuffer(2, totalSamples, sr);
  const outL = buffer.getChannelData(0);
  const outR = buffer.getChannelData(1);

  const modes = [
    { ratio: 1.0, amp: 0.62, tau: 1.15, pan: 0.0 },
    { ratio: 2.0, amp: 0.22, tau: 0.72, pan: -0.18 },
    { ratio: 2.756, amp: 0.16 + velLevel * 0.08, tau: 0.42, pan: 0.2 },
    { ratio: 4.02, amp: 0.09 + velLevel * 0.07, tau: 0.22, pan: -0.15 },
    { ratio: 5.404, amp: 0.05 + velLevel * 0.06, tau: 0.11, pan: 0.15 },
  ].filter((m) => freq * m.ratio < sr * 0.43);

  const states = modes.map((m) => {
    const w = (2 * Math.PI * freq * m.ratio) / sr;
    return {
      k: 2 * Math.cos(w),
      prev: Math.sin(-w),
      cur: 0,
      decay: Math.exp(-1 / (sr * m.tau)),
      envL: m.amp * (1 - m.pan * 0.35),
      envR: m.amp * (1 + m.pan * 0.35),
    };
  });

  const rand = mulberry32(clampedPitch * 59 + velBucket * 19);
  const malletLen = Math.floor(sr * 0.012);
  const fadeOutSamples = Math.floor(sr * 0.1);

  for (let i = 0; i < totalSamples; i++) {
    let sL = 0;
    let sR = 0;
    const onset = i < 48 ? i / 48 : 1;

    for (let m = 0; m < states.length; m++) {
      const st = states[m];
      const next = st.k * st.cur - st.prev;
      st.prev = st.cur;
      st.cur = next;
      sL += next * st.envL * onset;
      sR += next * st.envR * onset;
      st.envL *= st.decay;
      st.envR *= st.decay;
    }

    if (i < malletLen) {
      const mEnv = Math.exp(-i / (sr * 0.003)) * (0.12 + velLevel * 0.18);
      const tap = (rand() * 2 - 1) * mEnv * 0.4 + Math.sin((2 * Math.PI * 1650 * i) / sr) * mEnv;
      sL += tap;
      sR += tap;
    }

    if (i >= totalSamples - fadeOutSamples) {
      const f = (totalSamples - i) / fadeOutSamples;
      sL *= f;
      sR *= f;
    }

    outL[i] = Math.tanh(sL * 0.9);
    outR[i] = Math.tanh(sR * 0.9);
  }

  setBoundedCache(cache, key, buffer);
  return buffer;
}
