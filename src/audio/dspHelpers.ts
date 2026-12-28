import { DompicDistortionMode } from '../types/dompicWave';

const distCurveCache = new Map<string, Float32Array<ArrayBuffer>>();
const upwardCurveCache = new Map<string, Float32Array<ArrayBuffer>>();
const glueCurveCache = new Map<number, Float32Array<ArrayBuffer>>();

/**
 * Evaluates a single normalized sample [-1..1] through the distortion mode + drive + bit-depth quantizer.
 * Used identically by both the Web Audio WaveShaperNode AND the visual distortion curve/scope.
 */
export function evaluateDistortionSample(
  x: number,
  mode: DompicDistortionMode,
  drive: number,
  bitCrush = 0
): number {
  const dNorm = Math.max(0, Math.min(1, drive));
  const bcNorm = Math.max(0, Math.min(1, bitCrush));

  let y: number;
  if (mode === 'hardClip') {
    const gain = 1 + dNorm * 22;
    y = Math.max(-0.92, Math.min(0.92, x * gain)) / 0.92;
  } else if (mode === 'tube') {
    // Asymmetric warm tube saturation (even + odd harmonics)
    const gain = 1 + dNorm * 14;
    const biased = x * gain + dNorm * 0.22;
    const shaped = Math.tanh(biased) - Math.tanh(dNorm * 0.22);
    const norm = Math.max(0.25, Math.tanh(gain) - Math.tanh(dNorm * 0.22));
    y = Math.max(-1, Math.min(1, shaped / norm));
  } else if (mode === 'fold') {
    const gain = 1 + dNorm * 7.5;
    y = Math.sin(x * gain * 1.45);
  } else if (mode === 'fuzz') {
    // Aggressive rectified-hybrid octave fuzz
    const gain = 1 + dNorm * 26;
    const driven = x * gain;
    const soft = Math.tanh(driven);
    const rect = Math.abs(Math.tanh(driven * 0.85)) * 0.55;
    y = Math.max(-1, Math.min(1, soft * (1 - dNorm * 0.32) + Math.sign(x) * rect * dNorm * 0.48));
  } else if (mode === 'bitcrush') {
    const levels = Math.max(2, Math.round(28 - dNorm * 24));
    const gain = 1 + dNorm * 4;
    const clamped = Math.max(-1, Math.min(1, x * gain));
    y = Math.round(clamped * levels) / levels;
  } else if (mode === 'downsample') {
    // Pure linear passthrough on the waveshaper — decimation happens cleanly in the Downsampler stage
    y = Math.max(-1, Math.min(1, x));
  } else {
    // softClip (smooth tape saturation)
    const gain = 1 + dNorm * 18;
    y = Math.tanh(x * gain) / Math.tanh(gain);
  }

  // Additional dedicated Bit Crush quantizer (independent of mode!)
  if (bcNorm > 0.01) {
    // 0 -> 16-bit (65536 steps), 1 -> 2-bit (3 steps)
    const bits = 16 - bcNorm * 14;
    const levels = Math.max(2, Math.round(Math.pow(2, bits - 1)));
    y = Math.round(Math.max(-1, Math.min(1, y)) * levels) / levels;
  }

  return Math.max(-1, Math.min(1, y));
}

export function getDistortionCurve(
  mode: DompicDistortionMode,
  drive: number,
  bitCrush = 0
): Float32Array<ArrayBuffer> {
  const dBucket = Math.round(Math.max(0, Math.min(1, drive)) * 40);
  const bBucket = Math.round(Math.max(0, Math.min(1, bitCrush)) * 40);
  const key = `${mode}:${dBucket}:${bBucket}`;
  const existing = distCurveCache.get(key);
  if (existing) return existing;

  const n = 1024;
  const curve = new Float32Array(new ArrayBuffer(n * 4));
  const dNorm = dBucket / 40;
  const bNorm = bBucket / 40;

  for (let i = 0; i < n; i++) {
    const x = (i * 2) / (n - 1) - 1;
    curve[i] = evaluateDistortionSample(x, mode, dNorm, bNorm);
  }

  if (distCurveCache.size > 96) {
    const first = distCurveCache.keys().next().value;
    if (first !== undefined) distCurveCache.delete(first);
  }
  distCurveCache.set(key, curve);
  return curve;
}

const ampCurveCache = new Map<string, Float32Array<ArrayBuffer>>();

export function getAmpDistortionCurve(
  character: 'clean' | 'tweed' | 'brit' | 'metal' | 'fuzz' | 'bass',
  gain01: number
): Float32Array<ArrayBuffer> {
  const gBucket = Math.round(Math.max(0, Math.min(1, gain01)) * 40);
  const key = `${character}:${gBucket}`;
  const existing = ampCurveCache.get(key);
  if (existing) return existing;

  const n = 1024;
  const curve = new Float32Array(new ArrayBuffer(n * 4));
  const gNorm = gBucket / 40;

  for (let i = 0; i < n; i++) {
    const x = (i * 2) / (n - 1) - 1;
    let y = x;
    if (character === 'clean') {
      const k = 1 + gNorm * 2.8;
      y = Math.tanh(x * k + gNorm * 0.08 * x * x) / Math.tanh(k);
    } else if (character === 'tweed') {
      // Asymmetrical 6V6 tube sag + sweet even harmonics
      const k = 1.6 + gNorm * 8.5;
      const bias = 0.14 * gNorm;
      const dc = Math.tanh(bias);
      y = (Math.tanh(x * k + bias) - dc) / Math.max(0.25, Math.tanh(k + bias) - dc);
    } else if (character === 'brit') {
      // Classic Plexi EL34 punchy bark
      const k = 2.2 + gNorm * 14.0;
      const asym = x >= 0 ? Math.tanh(x * k) : Math.tanh(x * k * 0.88);
      y = asym / Math.tanh(k);
    } else if (character === 'metal') {
      // Cascaded multi-stage modern high-gain rectifier clipping
      const k = 3.2 + gNorm * 26.0;
      const s1 = Math.tanh(x * k * 0.65);
      const s2 = Math.tanh(s1 * (2.1 + gNorm * 2.5));
      y = Math.max(-0.96, Math.min(0.96, s2 / Math.tanh(2.1 + gNorm * 2.5)));
    } else if (character === 'fuzz') {
      // Thick fuzz box with octave harmonic fold
      const k = 3.0 + gNorm * 28.0;
      const driven = x * k;
      const clipped = Math.tanh(driven);
      const octave = (driven * driven) / (1 + driven * driven) * (0.28 * gNorm);
      y = Math.max(-1, Math.min(1, clipped * 0.88 + Math.sign(x) * octave));
    } else {
      // Bass SVT warm grit with solid fundamental head
      const k = 1.5 + gNorm * 7.5;
      y = (Math.tanh(x * k) * 0.8 + x * 0.2) / (Math.tanh(k) * 0.8 + 0.2);
    }
    curve[i] = Math.max(-1, Math.min(1, y));
  }

  if (ampCurveCache.size > 80) {
    const first = ampCurveCache.keys().next().value;
    if (first !== undefined) ampCurveCache.delete(first);
  }
  ampCurveCache.set(key, curve);
  return curve;
}

export function getUpwardPushCurve(amount: number, lowerThreshDb = -36): Float32Array<ArrayBuffer> {
  const amtBucket = Math.round(Math.max(0, Math.min(1, amount)) * 25);
  const thrBucket = Math.round(Math.max(-72, Math.min(-12, lowerThreshDb)));
  const cacheKey = `${amtBucket}:${thrBucket}`;
  const existing = upwardCurveCache.get(cacheKey);
  if (existing) return existing;

  const n = 512;
  const curve = new Float32Array(new ArrayBuffer(n * 4));
  const amt = amtBucket / 25;
  const threshLin = Math.pow(10, thrBucket / 20);
  // Higher lowerThresholdDb (closer to -12 dB) expands/lifts quiet details much more aggressively
  const liftStrength = amt * (0.25 + Math.max(0, Math.min(1, (thrBucket + 72) / 60)) * 0.65);

  for (let i = 0; i < n; i++) {
    const x = (i * 2) / (n - 1) - 1;
    if (liftStrength <= 0.002) {
      curve[i] = x;
      continue;
    }
    const sign = x < 0 ? -1 : 1;
    const absX = Math.abs(x);
    if (absX < 1e-5) {
      curve[i] = 0;
      continue;
    }
    let lifted = absX;
    if (absX < threshLin) {
      // Upward compression curve below the lower threshold (smooth transition into threshLin)
      const rel = absX / Math.max(1e-4, threshLin);
      const exponent = 1 - Math.min(0.68, liftStrength * 0.62);
      lifted = Math.pow(rel, exponent) * threshLin;
    } else {
      // Subtle continuity boost that blends gently up to 1.0
      lifted = absX;
    }
    const norm = Math.tanh(1 + liftStrength * 0.3);
    curve[i] = (sign * Math.tanh(lifted * (1 + liftStrength * 0.3))) / norm;
  }

  if (upwardCurveCache.size > 96) {
    const first = upwardCurveCache.keys().next().value;
    if (first !== undefined) upwardCurveCache.delete(first);
  }
  upwardCurveCache.set(cacheKey, curve);
  return curve;
}

export function getGlueSaturationCurve(drive: number): Float32Array<ArrayBuffer> {
  const bucket = Math.round(Math.max(0, Math.min(1, drive)) * 25);
  const existing = glueCurveCache.get(bucket);
  if (existing) return existing;

  const n = 512;
  const curve = new Float32Array(new ArrayBuffer(n * 4));
  const amt = bucket / 25;
  const gain = 1 + amt * 5.2;
  const norm = Math.tanh(gain);
  for (let i = 0; i < n; i++) {
    const x = (i * 2) / (n - 1) - 1;
    curve[i] = amt <= 0.001 ? x : Math.tanh(x * gain) / norm;
  }

  glueCurveCache.set(bucket, curve);
  return curve;
}

/**
 * Downsampler factor: maps 0..1 logarithmically to 1x (clean) .. 32x sample-and-hold decimation.
 */
export function downsampleNormToFactor(norm: number): number {
  const n = Math.max(0, Math.min(1, norm));
  if (n <= 0.005) return 1;
  return 1 + Math.pow(n, 2.0) * 31;
}

export interface DownsamplerHandle {
  input: AudioNode;
  output: AudioNode;
  setAmount: (norm01: number) => void;
}

const DOWNSAMPLER_PROCESSOR_NAME = 'dompic-downsampler-v1';
const registeredWorkletContexts = new WeakSet<BaseAudioContext>();
const pendingWorkletContexts = new WeakMap<BaseAudioContext, Promise<boolean>>();

const DOWNSAMPLER_WORKLET_CODE = `
class DompicDownsamplerProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      {
        name: 'factor',
        defaultValue: 1,
        minValue: 1,
        maxValue: 40,
        automationRate: 'k-rate',
      },
    ];
  }
  constructor() {
    super();
    this.phase = 0;
    this.held = [];
  }
  process(inputs, outputs, parameters) {
    const input = inputs[0];
    const output = outputs[0];
    if (!output || output.length === 0) return true;
    if (!input || input.length === 0) {
      for (let ch = 0; ch < output.length; ch++) output[ch].fill(0);
      return true;
    }
    const factor = parameters.factor[0] || 1;
    if (factor <= 1.02) {
      for (let ch = 0; ch < output.length; ch++) {
        const src = input[ch] || input[0];
        if (src) output[ch].set(src);
      }
      return true;
    }
    const inv = 1 / factor;
    const len = output[0].length;
    for (let i = 0; i < len; i++) {
      this.phase += inv;
      const shouldSample = this.phase >= 1;
      if (shouldSample) {
        this.phase -= Math.floor(this.phase);
      }
      for (let ch = 0; ch < output.length; ch++) {
        const src = input[ch] || input[0];
        if (!src) continue;
        if (shouldSample || this.held[ch] === undefined) {
          this.held[ch] = src[i];
        }
        output[ch][i] = this.held[ch];
      }
    }
    return true;
  }
}
registerProcessor('${DOWNSAMPLER_PROCESSOR_NAME}', DompicDownsamplerProcessor);
`;

function ensureDownsamplerWorklet(ctx: BaseAudioContext): Promise<boolean> {
  if (registeredWorkletContexts.has(ctx)) {
    return Promise.resolve(true);
  }
  const existing = pendingWorkletContexts.get(ctx);
  if (existing) return existing;

  if (
    typeof AudioWorkletNode === 'undefined' ||
    !('audioWorklet' in ctx) ||
    !ctx.audioWorklet ||
    typeof ctx.audioWorklet.addModule !== 'function'
  ) {
    return Promise.resolve(false);
  }

  const p = (async () => {
    try {
      const blob = new Blob([DOWNSAMPLER_WORKLET_CODE], { type: 'application/javascript' });
      const url = URL.createObjectURL(blob);
      try {
        await ctx.audioWorklet.addModule(url);
      } finally {
        URL.revokeObjectURL(url);
      }
      registeredWorkletContexts.add(ctx);
      return true;
    } catch {
      return false;
    }
  })();

  pendingWorkletContexts.set(ctx, p);
  return p;
}

/**
 * Creates a real-time sample-and-hold Downsampler node.
 * Starts as a clean transparent passthrough and seamlessly upgrades to an AudioWorkletNode once loaded.
 * In OfflineAudioContext, uses a lightweight inline ScriptProcessor fallback only if needed.
 */
export function createDownsamplerStage(ctx: BaseAudioContext): DownsamplerHandle {
  const input = ctx.createGain();
  const output = ctx.createGain();
  input.connect(output);

  let currentFactor = 1;
  let workletNode: AudioWorkletNode | null = null;
  let workletParam: AudioParam | null = null;
  let fallbackNode: ScriptProcessorNode | null = null;
  let fallbackConnected = false;
  let canUseFallback = false;

  const isRealtime = typeof (ctx as AudioContext).destination !== 'undefined' && 'audioWorklet' in ctx;

  const syncFallbackRouting = () => {
    if (!canUseFallback) return;
    const shouldEnable = currentFactor > 1.02;
    if (shouldEnable && !fallbackConnected) {
      if (!fallbackNode && typeof ctx.createScriptProcessor === 'function') {
        try {
          const sp = ctx.createScriptProcessor(1024, 2, 2);
          let phase = 0;
          const held = [0, 0];
          sp.onaudioprocess = (ev) => {
            const outBuf = ev.outputBuffer;
            const inBuf = ev.inputBuffer;
            const factor = currentFactor;
            if (factor <= 1.02) {
              for (let ch = 0; ch < outBuf.numberOfChannels; ch++) {
                const s = inBuf.getChannelData(Math.min(ch, inBuf.numberOfChannels - 1));
                outBuf.getChannelData(ch).set(s);
              }
              return;
            }
            const inv = 1 / factor;
            const len = outBuf.length;
            for (let i = 0; i < len; i++) {
              phase += inv;
              const sampleNow = phase >= 1;
              if (sampleNow) phase -= Math.floor(phase);
              for (let ch = 0; ch < outBuf.numberOfChannels; ch++) {
                const s = inBuf.getChannelData(Math.min(ch, inBuf.numberOfChannels - 1));
                if (sampleNow) held[ch] = s[i];
                outBuf.getChannelData(ch)[i] = held[ch];
              }
            }
          };
          fallbackNode = sp;
        } catch {
          canUseFallback = false;
          return;
        }
      }
      if (fallbackNode) {
        try {
          input.disconnect(output);
          input.connect(fallbackNode);
          fallbackNode.connect(output);
          fallbackConnected = true;
        } catch {
          // Ignore routing errors
        }
      }
    } else if (!shouldEnable && fallbackConnected && fallbackNode) {
      try {
        input.disconnect(fallbackNode);
        fallbackNode.disconnect(output);
        input.connect(output);
        fallbackConnected = false;
      } catch {
        // Ignore routing errors
      }
    }
  };

  if (isRealtime) {
    void ensureDownsamplerWorklet(ctx).then((ok) => {
      if (!ok) {
        canUseFallback = typeof ctx.createScriptProcessor === 'function';
        syncFallbackRouting();
        return;
      }

      try {
        workletNode = new AudioWorkletNode(ctx, DOWNSAMPLER_PROCESSOR_NAME, {
          numberOfInputs: 1,
          numberOfOutputs: 1,
          outputChannelCount: [2],
        });
        const params = workletNode.parameters as Map<string, AudioParam>;
        workletParam = params.get('factor') ?? null;
        if (workletParam) {
          workletParam.setValueAtTime(currentFactor, ctx.currentTime);
        }
        input.disconnect(output);
        input.connect(workletNode);
        workletNode.connect(output);
      } catch {
        canUseFallback = typeof ctx.createScriptProcessor === 'function';
        syncFallbackRouting();
      }
    });
  }

  return {
    input,
    output,
    setAmount(norm01: number) {
      currentFactor = downsampleNormToFactor(norm01);
      if (workletParam) {
        try {
          workletParam.setValueAtTime(currentFactor, ctx.currentTime);
        } catch {
          // Ignore param scheduling error
        }
      } else {
        syncFallbackRouting();
      }
    },
  };
}

const tapeCurveCache = new Map<string, Float32Array<ArrayBuffer>>();
const exciterCurveCache = new Map<number, Float32Array<ArrayBuffer>>();

export function evaluateTapeSaturatorSample(x: number, drive: number, bias = 0.25): number {
  const d = Math.max(0, Math.min(1, drive));
  const b = Math.max(0, Math.min(1, bias));
  const gain = 1 + d * 6.5;
  const offset = b * 0.28 * (0.35 + d * 0.65);
  const dcComp = Math.tanh(offset);
  const norm = Math.max(0.25, Math.tanh(gain + offset) - dcComp);
  const shaped = (Math.tanh(x * gain + offset) - dcComp) / norm;
  return Math.max(-1, Math.min(1, shaped));
}

export function getTapeSaturationCurve(drive: number, bias: number): Float32Array<ArrayBuffer> {
  const dB = Math.round(Math.max(0, Math.min(1, drive)) * 30);
  const bB = Math.round(Math.max(0, Math.min(1, bias)) * 20);
  const key = `${dB}:${bB}`;
  const cached = tapeCurveCache.get(key);
  if (cached) return cached;

  const n = 1024;
  const curve = new Float32Array(new ArrayBuffer(n * 4));
  for (let i = 0; i < n; i++) {
    const x = (i * 2) / (n - 1) - 1;
    curve[i] = evaluateTapeSaturatorSample(x, dB / 30, bB / 20);
  }
  if (tapeCurveCache.size > 64) {
    const first = tapeCurveCache.keys().next().value;
    if (first !== undefined) tapeCurveCache.delete(first);
  }
  tapeCurveCache.set(key, curve);
  return curve;
}

export function evaluateExciterSample(x: number, drive: number): number {
  const d = Math.max(0, Math.min(1, drive));
  const g = 1 + d * 9;
  const even = (x * x * 0.45 * d);
  const odd = Math.tanh(x * g) * (0.65 + d * 0.55);
  return Math.max(-1, Math.min(1, (odd + even) * 0.72));
}

export function getExciterCurve(drive: number): Float32Array<ArrayBuffer> {
  const bucket = Math.round(Math.max(0, Math.min(1, drive)) * 30);
  const cached = exciterCurveCache.get(bucket);
  if (cached) return cached;

  const n = 512;
  const curve = new Float32Array(new ArrayBuffer(n * 4));
  const d = bucket / 30;
  for (let i = 0; i < n; i++) {
    const x = (i * 2) / (n - 1) - 1;
    curve[i] = evaluateExciterSample(x, d);
  }
  exciterCurveCache.set(bucket, curve);
  return curve;
}

export interface NoiseGateHandle {
  input: AudioNode;
  output: AudioNode;
  setParams: (opts: {
    enabled: boolean;
    thresholdDb: number;
    attackMs: number;
    holdMs: number;
    releaseMs: number;
    rangeDb: number;
  }) => void;
}

const GATE_PROCESSOR_NAME = 'dompic-noisegate-v1';
const registeredGateContexts = new WeakSet<BaseAudioContext>();
const pendingGateContexts = new WeakMap<BaseAudioContext, Promise<boolean>>();

const GATE_WORKLET_CODE = `
class DompicNoiseGateProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'enabled', defaultValue: 0, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
      { name: 'threshLin', defaultValue: 0.02, minValue: 0.0005, maxValue: 1, automationRate: 'k-rate' },
      { name: 'floorGain', defaultValue: 0.008, minValue: 0.0005, maxValue: 1, automationRate: 'k-rate' },
      { name: 'atkCoeff', defaultValue: 0.02, minValue: 0.0001, maxValue: 1, automationRate: 'k-rate' },
      { name: 'relCoeff', defaultValue: 0.002, minValue: 0.0001, maxValue: 1, automationRate: 'k-rate' },
      { name: 'holdSamples', defaultValue: 2600, minValue: 0, maxValue: 48000, automationRate: 'k-rate' },
    ];
  }
  constructor() {
    super();
    this.env = 0;
    this.gain = 1;
    this.holdCounter = 0;
  }
  process(inputs, outputs, parameters) {
    const input = inputs[0];
    const output = outputs[0];
    if (!output || output.length === 0) return true;
    if (!input || input.length === 0) {
      for (let ch = 0; ch < output.length; ch++) output[ch].fill(0);
      return true;
    }
    const enabled = parameters.enabled[0] > 0.5;
    if (!enabled) {
      for (let ch = 0; ch < output.length; ch++) {
        const src = input[ch] || input[0];
        if (src) output[ch].set(src);
      }
      return true;
    }
    const thresh = parameters.threshLin[0];
    const floorGain = parameters.floorGain[0];
    const atkCoeff = parameters.atkCoeff[0];
    const relCoeff = parameters.relCoeff[0];
    const holdMax = parameters.holdSamples[0];
    const len = output[0].length;
    const ch0 = input[0];
    const ch1 = input[1] || ch0;

    for (let i = 0; i < len; i++) {
      const peak = Math.max(Math.abs(ch0 ? ch0[i] : 0), Math.abs(ch1 ? ch1[i] : 0));
      if (peak > this.env) {
        this.env += (peak - this.env) * 0.12;
      } else {
        this.env += (peak - this.env) * 0.006;
      }

      if (this.env >= thresh) {
        this.holdCounter = holdMax;
        this.gain += (1 - this.gain) * atkCoeff;
      } else if (this.holdCounter > 0) {
        this.holdCounter -= 1;
        this.gain += (1 - this.gain) * atkCoeff;
      } else {
        this.gain += (floorGain - this.gain) * relCoeff;
      }

      for (let ch = 0; ch < output.length; ch++) {
        const src = input[ch] || input[0];
        if (src) output[ch][i] = src[i] * this.gain;
      }
    }
    return true;
  }
}
registerProcessor('${GATE_PROCESSOR_NAME}', DompicNoiseGateProcessor);
`;

function ensureGateWorklet(ctx: BaseAudioContext): Promise<boolean> {
  if (registeredGateContexts.has(ctx)) return Promise.resolve(true);
  const existing = pendingGateContexts.get(ctx);
  if (existing) return existing;
  if (
    typeof AudioWorkletNode === 'undefined' ||
    !('audioWorklet' in ctx) ||
    !ctx.audioWorklet ||
    typeof ctx.audioWorklet.addModule !== 'function'
  ) {
    return Promise.resolve(false);
  }
  const p = (async () => {
    try {
      const blob = new Blob([GATE_WORKLET_CODE], { type: 'application/javascript' });
      const url = URL.createObjectURL(blob);
      try {
        await ctx.audioWorklet.addModule(url);
      } finally {
        URL.revokeObjectURL(url);
      }
      registeredGateContexts.add(ctx);
      return true;
    } catch {
      return false;
    }
  })();
  pendingGateContexts.set(ctx, p);
  return p;
}

export function createNoiseGateStage(ctx: BaseAudioContext): NoiseGateHandle {
  const input = ctx.createGain();
  const output = ctx.createGain();
  input.connect(output);

  let workletNode: AudioWorkletNode | null = null;
  let paramsMap: Map<string, AudioParam> | null = null;
  let lastOpts = {
    enabled: false,
    thresholdDb: -34,
    attackMs: 4,
    holdMs: 60,
    releaseMs: 140,
    rangeDb: -42,
  };

  const applyParams = () => {
    if (!paramsMap) return;
    const sr = ctx.sampleRate || 48000;
    const now = ctx.currentTime;
    const threshLin = Math.pow(10, Math.max(-60, Math.min(0, lastOpts.thresholdDb)) / 20);
    const floorGain = Math.pow(10, Math.max(-60, Math.min(0, lastOpts.rangeDb)) / 20);
    const atkCoeff = 1 - Math.exp(-1 / Math.max(1, (lastOpts.attackMs / 1000) * sr));
    const relCoeff = 1 - Math.exp(-1 / Math.max(1, (lastOpts.releaseMs / 1000) * sr));
    const holdSamples = Math.round(Math.max(0, lastOpts.holdMs / 1000) * sr);
    try {
      paramsMap.get('enabled')?.setValueAtTime(lastOpts.enabled ? 1 : 0, now);
      paramsMap.get('threshLin')?.setValueAtTime(threshLin, now);
      paramsMap.get('floorGain')?.setValueAtTime(floorGain, now);
      paramsMap.get('atkCoeff')?.setValueAtTime(atkCoeff, now);
      paramsMap.get('relCoeff')?.setValueAtTime(relCoeff, now);
      paramsMap.get('holdSamples')?.setValueAtTime(holdSamples, now);
    } catch {
      // Ignore AudioParam edge errors
    }
  };

  const isRealtime = typeof (ctx as AudioContext).destination !== 'undefined' && 'audioWorklet' in ctx;
  if (isRealtime) {
    void ensureGateWorklet(ctx).then((ok) => {
      if (!ok) return;
      try {
        workletNode = new AudioWorkletNode(ctx, GATE_PROCESSOR_NAME, {
          numberOfInputs: 1,
          numberOfOutputs: 1,
          outputChannelCount: [2],
        });
        paramsMap = workletNode.parameters as Map<string, AudioParam>;
        input.disconnect(output);
        input.connect(workletNode);
        workletNode.connect(output);
        applyParams();
      } catch {
        // Fallback passthrough remains connected
      }
    });
  }

  return {
    input,
    output,
    setParams(opts) {
      lastOpts = opts;
      applyParams();
    },
  };
}
