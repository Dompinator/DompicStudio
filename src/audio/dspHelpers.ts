import { DompicDistortionMode } from '../types/dompicWave';

const distCurveCache = new Map<string, Float32Array<ArrayBuffer>>();
const upwardCurveCache = new Map<number, Float32Array<ArrayBuffer>>();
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

export function getUpwardPushCurve(amount: number): Float32Array<ArrayBuffer> {
  const bucket = Math.round(Math.max(0, Math.min(1, amount)) * 25);
  const existing = upwardCurveCache.get(bucket);
  if (existing) return existing;

  const n = 512;
  const curve = new Float32Array(new ArrayBuffer(n * 4));
  const amt = bucket / 25;
  for (let i = 0; i < n; i++) {
    const x = (i * 2) / (n - 1) - 1;
    if (amt <= 0.001) {
      curve[i] = x;
      continue;
    }
    const sign = x < 0 ? -1 : 1;
    const absX = Math.abs(x);
    const lifted = absX < 0.0001 ? 0 : Math.pow(absX, 1 - amt * 0.36);
    const norm = Math.tanh(1 + amt * 0.55);
    curve[i] = (sign * Math.tanh(lifted * (1 + amt * 0.55))) / norm;
  }

  upwardCurveCache.set(bucket, curve);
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
