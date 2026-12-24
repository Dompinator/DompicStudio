import { PianoParams } from '../types/daw';
import { midiToFrequency } from '../utils/music';

export interface InstrumentVoiceHandle {
  stop: (immediate?: boolean) => void;
  endTime: number;
  glideToPitch?: (targetPitch: number, slideStartTime: number, slideEndTime: number) => void;
}

const noiseBufferCache = new WeakMap<BaseAudioContext, AudioBuffer>();
const softClipCurveCache = new WeakMap<BaseAudioContext, Float32Array<ArrayBuffer>>();

function getWhiteNoiseBuffer(ctx: BaseAudioContext): AudioBuffer {
  const cached = noiseBufferCache.get(ctx);
  if (cached) return cached;
  const duration = 2;
  const length = Math.floor(ctx.sampleRate * duration);
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < length; i++) {
    data[i] = Math.random() * 2 - 1;
  }
  noiseBufferCache.set(ctx, buffer);
  return buffer;
}

function getSoftClipCurve(ctx: BaseAudioContext): Float32Array<ArrayBuffer> {
  const cached = softClipCurveCache.get(ctx);
  if (cached) return cached;
  const samples = 512;
  const backing = new ArrayBuffer(samples * Float32Array.BYTES_PER_ELEMENT);
  const curve = new Float32Array(backing);
  for (let i = 0; i < samples; i++) {
    const x = (i * 2) / (samples - 1) - 1;
    curve[i] = Math.tanh(x * 1.9);
  }
  softClipCurveCache.set(ctx, curve);
  return curve;
}

function safePan(ctx: BaseAudioContext, pan: number): AudioNode {
  if (typeof ctx.createStereoPanner === 'function') {
    const p = ctx.createStereoPanner();
    p.pan.value = Math.max(-1, Math.min(1, pan));
    return p;
  }
  const g = ctx.createGain();
  g.gain.value = 1;
  return g;
}

/**
 * Shared high-quality multi-layer instrument synthesizer used identically by both
 * live playback (AudioContext) and offline export (OfflineAudioContext).
 */
export function spawnInstrumentVoice(
  ctx: BaseAudioContext,
  dest: AudioNode,
  reverbDest: AudioNode | null,
  params: PianoParams,
  pitch: number,
  velocity: number,
  trackVolume: number,
  scheduledStart?: number,
  scheduledDuration?: number
): InstrumentVoiceHandle {
  const startTime = scheduledStart ?? ctx.currentTime;
  const freq = midiToFrequency(pitch);
  const velNorm = Math.max(0.08, Math.min(1, velocity / 127));
  const preset = params.preset;

  // Higher piano notes decay faster and pan subtly right; lower notes decay slower and pan left.
  const keyNorm = Math.max(0, Math.min(1, (pitch - 24) / 72));
  const keyPan = (keyNorm - 0.5) * 0.34;
  const pianoDecayScale = Math.pow(0.28, keyNorm); // ~1.0 at C1, ~0.28 at C7

  const isPiano =
    preset === 'grand' || preset === 'studio' || preset === 'bright';
  const isEPiano = preset === 'rhodes' || preset === 'electric';
  const isPad = preset.startsWith('pad-');
  const isWind = preset.startsWith('wind-');
  const isStrings = preset === 'str-ensemble';
  const isPluck = preset === 'str-pluck' || preset === 'str-harp' || preset === 'str-bell';
  const isSynth = preset.startsWith('synth-');
  const isBass = preset.startsWith('bass-');

  const isReese = preset === 'bass-reese';
  const isOrganBass = preset === 'bass-organ';
  const is808 = preset === 'bass-808';
  const isAcid = preset === 'bass-acid';

  // Per-family balanced headroom so every preset sits cleanly together in a mix
  const familyGain = isPad
    ? 0.16
    : isStrings
    ? 0.17
    : isWind
    ? 0.24
    : isBass
    ? 0.26
    : isPiano
    ? 0.3
    : isEPiano
    ? 0.24
    : isPluck
    ? 0.26
    : 0.2;
  const amp = velNorm * Math.max(0, Math.min(1, trackVolume)) * familyGain;

  const stoppableSources: AudioScheduledSourceNode[] = [];
  const allNodes: AudioNode[] = [];
  const glideEntries: Array<{ param: AudioParam; baseDetune: number }> = [];

  const trackNode = <T extends AudioNode>(node: T): T => {
    allNodes.push(node);
    return node;
  };

  // Master voice output chain
  const env = trackNode(ctx.createGain());
  const voiceFilter = trackNode(ctx.createBiquadFilter());
  voiceFilter.type = 'lowpass';
  voiceFilter.Q.value = 0.6;

  // Optional body resonance EQ for acoustic realism (piano soundboard, woodwind tube, strings)
  let bodyEq: BiquadFilterNode | null = null;
  const voiceSum = trackNode(ctx.createGain());
  voiceSum.gain.value = 1;

  // Base attack & release shaping tailored per instrument family
  const userAttack = Math.max(0.002, Math.min(0.8, params.attack));
  const userRelease = Math.max(0.04, Math.min(2.2, params.release));

  let attack = userAttack;
  let release = userRelease;
  if (isPiano) {
    attack = Math.max(0.002, Math.min(0.028, userAttack * 0.65));
    release = scheduledDuration !== undefined
      ? Math.max(0.08, Math.min(0.45, userRelease * 1.15))
      : Math.max(0.12, Math.min(0.9, userRelease * 1.4));
  } else if (isEPiano) {
    attack = Math.max(0.003, Math.min(0.03, userAttack));
    release = scheduledDuration !== undefined
      ? Math.max(0.08, Math.min(0.42, userRelease))
      : Math.max(0.12, Math.min(0.9, userRelease * 1.3));
  } else if (isPad) {
    attack = Math.max(0.18, Math.min(0.95, 0.24 + userAttack * 1.8));
    release = scheduledDuration !== undefined
      ? Math.max(0.28, Math.min(1.1, userRelease * 2.2))
      : Math.max(0.45, Math.min(1.8, userRelease * 2.4));
  } else if (isStrings) {
    attack = Math.max(0.09, Math.min(0.6, 0.14 + userAttack * 1.2));
    release = scheduledDuration !== undefined
      ? Math.max(0.18, Math.min(0.75, userRelease * 1.6))
      : Math.max(0.26, Math.min(1.2, userRelease * 1.8));
  } else if (isWind) {
    attack = Math.max(0.035, Math.min(0.26, 0.045 + userAttack * 0.6));
    release = scheduledDuration !== undefined
      ? Math.max(0.08, Math.min(0.32, userRelease))
      : Math.max(0.1, Math.min(0.55, userRelease));
  } else if (isPluck) {
    attack = 0.002;
    release = scheduledDuration !== undefined
      ? Math.max(0.1, Math.min(0.5, userRelease * 1.2))
      : Math.max(0.18, Math.min(1.1, userRelease * 1.6));
  } else if (is808 || isOrganBass) {
    attack = 0.003;
    release = scheduledDuration !== undefined
      ? Math.max(0.06, Math.min(0.28, userRelease))
      : Math.max(0.08, Math.min(0.45, userRelease));
  }

  const peakTime = startTime + attack;
  env.gain.setValueAtTime(0.0001, startTime);
  env.gain.linearRampToValueAtTime(Math.max(0.0002, amp), peakTime);

  const addOsc = (
    type: OscillatorType,
    hz: number,
    gainAmt: number,
    options?: {
      detune?: number;
      pan?: number;
      decaySec?: number;
      startOffset?: number;
      target?: AudioNode;
    }
  ): OscillatorNode => {
    const t0 = startTime + (options?.startOffset ?? 0);
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(Math.max(20, Math.min(18000, hz)), t0);
    const baseDetune = options?.detune ?? 0;
    if (options?.detune) {
      osc.detune.setValueAtTime(options.detune, t0);
    }
    glideEntries.push({ param: osc.detune, baseDetune });

    const g = trackNode(ctx.createGain());
    g.gain.setValueAtTime(Math.max(0.0001, gainAmt), t0);
    if (options?.decaySec) {
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + options.decaySec);
    }

    osc.connect(g);
    const destNode = options?.target ?? voiceSum;
    if (options?.pan && Math.abs(options.pan) > 0.01) {
      const p = trackNode(safePan(ctx, options.pan));
      g.connect(p);
      p.connect(destNode);
    } else {
      g.connect(destNode);
    }

    osc.start(t0);
    stoppableSources.push(osc);
    allNodes.push(osc);
    return osc;
  };

  const addNoiseBurst = (
    filterType: BiquadFilterType,
    centerHz: number,
    q: number,
    gainAmt: number,
    attackSec: number,
    decaySec: number,
    target?: AudioNode
  ) => {
    const noise = ctx.createBufferSource();
    noise.buffer = getWhiteNoiseBuffer(ctx);
    noise.loop = true;

    const nf = trackNode(ctx.createBiquadFilter());
    nf.type = filterType;
    nf.frequency.setValueAtTime(Math.max(120, Math.min(14000, centerHz)), startTime);
    nf.Q.value = q;

    const ng = trackNode(ctx.createGain());
    ng.gain.setValueAtTime(0.0001, startTime);
    ng.gain.linearRampToValueAtTime(Math.max(0.0002, gainAmt), startTime + Math.max(0.001, attackSec));
    ng.gain.exponentialRampToValueAtTime(0.0001, startTime + Math.max(0.004, attackSec + decaySec));

    noise.connect(nf);
    nf.connect(ng);
    ng.connect(target ?? voiceSum);

    // Randomize start offset so chords never phase-lock identical hammer clicks
    const offset = Math.random() * 1.4;
    noise.start(startTime, offset);
    stoppableSources.push(noise);
    allNodes.push(noise);
  };

  const addVibrato = (
    targets: OscillatorNode[],
    rateHz: number,
    depthCents: number,
    delaySec: number
  ) => {
    const lfo = ctx.createOscillator();
    lfo.type = 'sine';
    lfo.frequency.setValueAtTime(rateHz, startTime);

    const lfoGain = trackNode(ctx.createGain());
    lfoGain.gain.setValueAtTime(0.0001, startTime);
    lfoGain.gain.setValueAtTime(0.0001, startTime + delaySec);
    lfoGain.gain.linearRampToValueAtTime(depthCents, startTime + delaySec + 0.22);

    lfo.connect(lfoGain);
    for (const osc of targets) {
      lfoGain.connect(osc.detune);
    }
    lfo.start(startTime);
    stoppableSources.push(lfo);
    allNodes.push(lfo);
  };

  const addTremolo = (targetGain: GainNode, rateHz: number, depth: number) => {
    const lfo = ctx.createOscillator();
    lfo.type = 'sine';
    lfo.frequency.setValueAtTime(rateHz, startTime);
    const lfoGain = trackNode(ctx.createGain());
    lfoGain.gain.value = depth;
    lfo.connect(lfoGain);
    lfoGain.connect(targetGain.gain);
    lfo.start(startTime);
    stoppableSources.push(lfo);
    allNodes.push(lfo);
  };

  // Build synthesis graph per preset
  switch (preset) {
    case 'grand': {
      // Acoustic Concert Grand Piano:
      // 1. Inharmonic steel string partials with stereo unison detuned pairs
      // 2. Velocity-sensitive felt hammer noise transient
      // 3. Woody soundboard resonance bump around 230 Hz
      // 4. Key-scaled partial decay (bass rings warm & long, treble sparkles & tightens)
      const unisonSpread = 1.6 + velNorm * 0.9;
      const baseDecay = 2.6 * pianoDecayScale + 0.5;
      addOsc('triangle', freq, 0.34, { detune: -unisonSpread, pan: keyPan - 0.14, decaySec: baseDecay });
      addOsc('triangle', freq, 0.34, { detune: unisonSpread, pan: keyPan + 0.14, decaySec: baseDecay * 0.96 });
      addOsc('sine', freq * 1.0002, 0.28, { pan: keyPan, decaySec: baseDecay * 1.1 });
      // Slightly stretched inharmonic upper partials (real steel string stiffness!)
      addOsc('sawtooth', freq * 2.0012, 0.11 + velNorm * 0.08, {
        detune: -1.1,
        pan: keyPan - 0.08,
        decaySec: baseDecay * 0.52,
      });
      addOsc('sine', freq * 3.0045, 0.075 + velNorm * 0.06, {
        pan: keyPan + 0.06,
        decaySec: baseDecay * 0.34,
      });
      addOsc('sine', freq * 4.011, 0.045 + velNorm * 0.055, {
        pan: keyPan,
        decaySec: baseDecay * 0.22,
      });
      if (freq < 950) {
        addOsc('sine', freq * 5.022, 0.022 + velNorm * 0.03, {
          decaySec: baseDecay * 0.14,
        });
      }

      // Soft felt hammer thump + crisp wood knock
      addNoiseBurst('bandpass', 650 + keyNorm * 2600 + velNorm * 900, 1.4, 0.24 * velNorm, 0.0015, 0.028);
      addNoiseBurst('highpass', 1800 + keyNorm * 1400, 0.7, 0.085 * velNorm, 0.001, 0.015);

      bodyEq = trackNode(ctx.createBiquadFilter());
      bodyEq.type = 'peaking';
      bodyEq.frequency.value = 235;
      bodyEq.Q.value = 1.1;
      bodyEq.gain.value = 3.5;

      const peakCut = Math.min(9200, 950 + params.brightness * 4200 + velNorm * 3200 + keyNorm * 1200);
      const settleCut = Math.max(360, 420 + params.brightness * 1500 + keyNorm * 520);
      voiceFilter.frequency.setValueAtTime(peakCut, startTime);
      voiceFilter.frequency.exponentialRampToValueAtTime(settleCut, startTime + 0.28 + pianoDecayScale * 0.65);
      voiceFilter.Q.value = 0.55;
      break;
    }

    case 'studio': {
      // Studio Upright Piano: closer mic, tighter woody decay, punchy midrange
      const baseDecay = 1.9 * pianoDecayScale + 0.35;
      addOsc('triangle', freq, 0.38, { detune: -2.4, pan: keyPan - 0.1, decaySec: baseDecay });
      addOsc('sawtooth', freq * 1.0005, 0.14, { detune: 2.2, pan: keyPan + 0.1, decaySec: baseDecay * 0.72 });
      addOsc('sine', freq * 2.002, 0.13 + velNorm * 0.07, { decaySec: baseDecay * 0.45 });
      addOsc('sine', freq * 3.006, 0.08 + velNorm * 0.05, { decaySec: baseDecay * 0.26 });
      addOsc('sine', freq * 4.014, 0.04 + velNorm * 0.04, { decaySec: baseDecay * 0.16 });

      addNoiseBurst('bandpass', 920 + keyNorm * 2200, 1.8, 0.28 * velNorm, 0.001, 0.022);

      bodyEq = trackNode(ctx.createBiquadFilter());
      bodyEq.type = 'peaking';
      bodyEq.frequency.value = 390;
      bodyEq.Q.value = 1.4;
      bodyEq.gain.value = 4.0;

      const peakCut = Math.min(8800, 1200 + params.brightness * 3800 + velNorm * 2800);
      voiceFilter.frequency.setValueAtTime(peakCut, startTime);
      voiceFilter.frequency.exponentialRampToValueAtTime(Math.max(420, 560 + params.brightness * 1500), startTime + 0.22 + pianoDecayScale * 0.45);
      voiceFilter.Q.value = 0.7;
      break;
    }

    case 'bright': {
      // Concert Bright Piano: sharper hammer, lively stereo unison, extended high sparkle
      const baseDecay = 2.9 * pianoDecayScale + 0.45;
      addOsc('sawtooth', freq, 0.18, { detune: -3.0, pan: keyPan - 0.18, decaySec: baseDecay * 0.8 });
      addOsc('triangle', freq, 0.36, { detune: 2.6, pan: keyPan + 0.18, decaySec: baseDecay });
      addOsc('sine', freq * 2.0015, 0.18 + velNorm * 0.09, { pan: keyPan - 0.1, decaySec: baseDecay * 0.6 });
      addOsc('sine', freq * 3.005, 0.11 + velNorm * 0.07, { pan: keyPan + 0.1, decaySec: baseDecay * 0.38 });
      addOsc('sine', freq * 4.012, 0.07 + velNorm * 0.05, { decaySec: baseDecay * 0.26 });
      if (freq < 1100) {
        addOsc('sine', freq * 6.028, 0.032 + velNorm * 0.03, { decaySec: baseDecay * 0.16 });
      }

      addNoiseBurst('bandpass', 1800 + keyNorm * 2600, 1.3, 0.3 * velNorm, 0.001, 0.02);

      bodyEq = trackNode(ctx.createBiquadFilter());
      bodyEq.type = 'peaking';
      bodyEq.frequency.value = 2800;
      bodyEq.Q.value = 0.9;
      bodyEq.gain.value = 2.5;

      const peakCut = Math.min(12500, 1800 + params.brightness * 5500 + velNorm * 3500);
      voiceFilter.frequency.setValueAtTime(peakCut, startTime);
      voiceFilter.frequency.exponentialRampToValueAtTime(Math.max(600, 820 + params.brightness * 2200), startTime + 0.4 + pianoDecayScale * 0.6);
      voiceFilter.Q.value = 0.65;
      break;
    }

    case 'rhodes': {
      // Warm Fender Rhodes Electric Tine Piano: sine body + FM metallic bell bark + gentle tremolo
      const carrier = ctx.createOscillator();
      carrier.type = 'sine';
      carrier.frequency.setValueAtTime(freq, startTime);

      const mod = ctx.createOscillator();
      mod.type = 'sine';
      const tineRatio = freq > 1000 ? 3 : freq > 550 ? 7 : 14;
      mod.frequency.setValueAtTime(Math.min(ctx.sampleRate * 0.4, freq * tineRatio), startTime); // Classic bell tine ratio without Nyquist aliasing
      const modGain = trackNode(ctx.createGain());
      const tineAmt = freq * (0.45 + velNorm * 1.15);
      modGain.gain.setValueAtTime(tineAmt, startTime);
      modGain.gain.exponentialRampToValueAtTime(0.01, startTime + 0.18 + (1 - keyNorm) * 0.16);

      mod.connect(modGain);
      modGain.connect(carrier.frequency);

      const bodyGain = trackNode(ctx.createGain());
      bodyGain.gain.setValueAtTime(0.68, startTime);
      // Gentle classic tremolo
      const trem = trackNode(ctx.createGain());
      trem.gain.value = 0.88;
      carrier.connect(bodyGain);
      bodyGain.connect(trem);
      trem.connect(voiceSum);

      carrier.start(startTime);
      mod.start(startTime);
      glideEntries.push({ param: carrier.detune, baseDetune: 0 });
      glideEntries.push({ param: mod.detune, baseDetune: 0 });
      stoppableSources.push(carrier, mod);
      allNodes.push(carrier, mod);

      // Warm sub-tine harmonic
      addOsc('triangle', freq, 0.2, { detune: 1.5, decaySec: 2.2 });
      addOsc('sine', freq * 2, 0.14 * velNorm, { decaySec: 0.9 });

      addTremolo(trem, 4.4, 0.12);

      const cut = Math.min(7200, 900 + params.brightness * 3600 + velNorm * 1800);
      voiceFilter.frequency.setValueAtTime(cut, startTime);
      voiceFilter.frequency.exponentialRampToValueAtTime(Math.max(480, cut * 0.45), startTime + 0.65);
      voiceFilter.Q.value = 0.8;
      break;
    }

    case 'electric': {
      // Glassy 80s DX7 FM Electric Piano
      const carrier = ctx.createOscillator();
      carrier.type = 'sine';
      carrier.frequency.setValueAtTime(freq, startTime);

      const mod = ctx.createOscillator();
      mod.type = 'sine';
      mod.frequency.setValueAtTime(freq * 7, startTime);
      const modGain = trackNode(ctx.createGain());
      modGain.gain.setValueAtTime(freq * (1.2 + velNorm * 1.4), startTime);
      modGain.gain.exponentialRampToValueAtTime(freq * 0.08, startTime + 0.6);

      mod.connect(modGain);
      modGain.connect(carrier.frequency);

      const cg = trackNode(ctx.createGain());
      cg.gain.value = 0.56;
      carrier.connect(cg);
      cg.connect(voiceSum);

      carrier.start(startTime);
      mod.start(startTime);
      glideEntries.push({ param: carrier.detune, baseDetune: 0 });
      glideEntries.push({ param: mod.detune, baseDetune: 0 });
      stoppableSources.push(carrier, mod);
      allNodes.push(carrier, mod);

      // Stereo glassy chorus layer
      addOsc('sine', freq * 2, 0.16, { detune: -5, pan: -0.25, decaySec: 1.5 });
      addOsc('sine', freq * 3, 0.08, { detune: 5, pan: 0.25, decaySec: 0.7 });

      voiceFilter.frequency.setValueAtTime(Math.min(11000, 2200 + params.brightness * 6500), startTime);
      voiceFilter.Q.value = 0.6;
      break;
    }

    case 'pad-warm': {
      // Lush 4-voice stereo detuned analog pad
      addOsc('sawtooth', freq, 0.22, { detune: -11, pan: -0.65 });
      addOsc('sawtooth', freq, 0.22, { detune: 11, pan: 0.65 });
      addOsc('triangle', freq * 0.5, 0.34, { pan: 0 });
      addOsc('sawtooth', freq * 2, 0.1, { detune: -6, pan: 0.3 });

      const baseCut = 340 + params.brightness * 2200;
      voiceFilter.frequency.setValueAtTime(Math.max(180, baseCut * 0.65), startTime);
      voiceFilter.frequency.linearRampToValueAtTime(Math.min(6200, baseCut * 1.65), startTime + attack + 0.45);
      voiceFilter.Q.value = 1.1;
      break;
    }

    case 'pad-shimmer': {
      // Airy choir/vocal formant pad
      addOsc('sawtooth', freq, 0.2, { detune: -9, pan: -0.55 });
      addOsc('sawtooth', freq, 0.2, { detune: 9, pan: 0.55 });
      addOsc('sine', freq * 2, 0.18, { detune: -4, pan: -0.35 });
      addOsc('sine', freq * 2, 0.18, { detune: 4, pan: 0.35 });
      addNoiseBurst('bandpass', 2400, 2.2, 0.04, attack * 0.8, 1.4);

      bodyEq = trackNode(ctx.createBiquadFilter());
      bodyEq.type = 'peaking';
      bodyEq.frequency.value = 780; // Open "ah" vocal formant
      bodyEq.Q.value = 2.4;
      bodyEq.gain.value = 5.5;

      voiceFilter.frequency.setValueAtTime(520 + params.brightness * 2600, startTime);
      voiceFilter.frequency.linearRampToValueAtTime(Math.min(7200, 1200 + params.brightness * 4200), startTime + attack + 0.6);
      voiceFilter.Q.value = 1.2;
      break;
    }

    case 'pad-glass': {
      // Ethereal crystalline glass cloud
      const v1 = addOsc('triangle', freq, 0.32, { detune: -6, pan: -0.5 });
      const v2 = addOsc('triangle', freq, 0.32, { detune: 6, pan: 0.5 });
      addOsc('sine', freq * 2.002, 0.16, { detune: -8, pan: 0.4 });
      addOsc('sine', freq * 3.005, 0.09, { detune: 7, pan: -0.4 });
      addVibrato([v1, v2], 3.2, 5, 0.35);

      voiceFilter.frequency.setValueAtTime(1100 + params.brightness * 4800, startTime);
      voiceFilter.Q.value = 0.7;
      break;
    }

    case 'pad-dark': {
      // Deep moody midnight sub pad
      addOsc('sine', freq * 0.5, 0.48, { pan: 0 });
      addOsc('sawtooth', freq * 0.5, 0.18, { detune: -13, pan: -0.6 });
      addOsc('sawtooth', freq * 0.5, 0.18, { detune: 13, pan: 0.6 });
      addOsc('triangle', freq, 0.16, { detune: 5, pan: 0.2 });

      const cut = 200 + params.brightness * 1250;
      voiceFilter.frequency.setValueAtTime(Math.max(120, cut * 0.7), startTime);
      voiceFilter.frequency.linearRampToValueAtTime(Math.min(3400, cut * 1.45), startTime + attack + 0.5);
      voiceFilter.Q.value = 1.4;
      break;
    }

    case 'wind-flute': {
      // Concert Flute: airy breath chiff + pure hollow pipe + delayed vibrato
      const f1 = addOsc('sine', freq, 0.62);
      const f2 = addOsc('triangle', freq * 2, 0.12);
      addOsc('sine', freq * 3, 0.03);
      addNoiseBurst('bandpass', Math.min(6000, freq * 2.2 + 900), 2.8, 0.11 * velNorm, 0.025, 0.09);
      addNoiseBurst('highpass', 2400, 0.8, 0.028 * velNorm, 0.06, 0.85);
      addVibrato([f1, f2], 5.3, 10, 0.26);

      voiceFilter.frequency.setValueAtTime(Math.min(9000, 1400 + params.brightness * 4200 + velNorm * 1200), startTime);
      voiceFilter.Q.value = 0.6;
      break;
    }

    case 'wind-pan': {
      // Pan Flute: warmer bamboo breath puff + soft woody triangle body
      const p1 = addOsc('triangle', freq, 0.52);
      const p2 = addOsc('sine', freq, 0.3);
      addOsc('sine', freq * 3, 0.045, { decaySec: 0.18 });
      addNoiseBurst('bandpass', Math.min(5200, freq * 1.9 + 700), 2.0, 0.22 * velNorm, 0.015, 0.11);
      addNoiseBurst('bandpass', 1800, 1.5, 0.045 * velNorm, 0.05, 0.7);
      addVibrato([p1, p2], 4.8, 8, 0.3);

      voiceFilter.frequency.setValueAtTime(Math.min(7200, 1100 + params.brightness * 3600), startTime);
      voiceFilter.Q.value = 0.8;
      break;
    }

    case 'wind-clarinet': {
      // Clarinet: distinctive odd-harmonic hollow square/triangle blend + soft reed attack
      const c1 = addOsc('square', freq, 0.26);
      const c2 = addOsc('triangle', freq, 0.38);
      addOsc('sine', freq * 3, 0.12);
      addNoiseBurst('bandpass', Math.min(4800, freq * 1.6 + 600), 2.4, 0.08 * velNorm, 0.02, 0.06);
      addVibrato([c1, c2], 5.0, 7, 0.32);

      bodyEq = trackNode(ctx.createBiquadFilter());
      bodyEq.type = 'peaking';
      bodyEq.frequency.value = Math.min(2600, Math.max(400, freq * 3));
      bodyEq.Q.value = 1.6;
      bodyEq.gain.value = 3.5;

      voiceFilter.frequency.setValueAtTime(Math.min(6200, 950 + params.brightness * 3000 + velNorm * 900), startTime);
      voiceFilter.Q.value = 1.0;
      break;
    }

    case 'wind-sax': {
      // Warm Saxophone: expressive brassy saw reed + resonant filter swell + gentle vibrato
      const s1 = addOsc('sawtooth', freq, 0.36, { detune: -2 });
      const s2 = addOsc('triangle', freq, 0.3, { detune: 2 });
      addOsc('sine', freq * 0.5, 0.16);
      addNoiseBurst('bandpass', 1500, 1.8, 0.09 * velNorm, 0.015, 0.06);
      addVibrato([s1, s2], 5.4, 12, 0.28);

      const peakCut = Math.min(5800, 820 + params.brightness * 2600 + velNorm * 1400);
      voiceFilter.frequency.setValueAtTime(Math.max(320, peakCut * 0.5), startTime);
      voiceFilter.frequency.linearRampToValueAtTime(peakCut, startTime + attack + 0.08);
      voiceFilter.frequency.exponentialRampToValueAtTime(Math.max(360, peakCut * 0.7), startTime + 0.5);
      voiceFilter.Q.value = 1.65;
      break;
    }

    case 'str-ensemble': {
      // Bowed String Ensemble: 4-voice wide stereo saw/triangle + warm wood body + gentle vibrato
      const o1 = addOsc('sawtooth', freq, 0.2, { detune: -13, pan: -0.68 });
      const o2 = addOsc('sawtooth', freq, 0.2, { detune: -4, pan: -0.22 });
      const o3 = addOsc('sawtooth', freq, 0.2, { detune: 5, pan: 0.22 });
      const o4 = addOsc('sawtooth', freq, 0.2, { detune: 13, pan: 0.68 });
      addOsc('triangle', freq * 0.5, 0.18, { pan: 0 });
      addVibrato([o1, o2, o3, o4], 5.6, 8, 0.28);

      bodyEq = trackNode(ctx.createBiquadFilter());
      bodyEq.type = 'peaking';
      bodyEq.frequency.value = 520;
      bodyEq.Q.value = 0.9;
      bodyEq.gain.value = 3.0;

      const cut = Math.min(7200, 1200 + params.brightness * 3600);
      voiceFilter.frequency.setValueAtTime(Math.max(400, cut * 0.6), startTime);
      voiceFilter.frequency.linearRampToValueAtTime(cut, startTime + attack + 0.2);
      voiceFilter.Q.value = 0.65;
      break;
    }

    case 'str-pluck': {
      // Acoustic Guitar / Plucked String
      const decay = 1.05 * pianoDecayScale + 0.22;
      addOsc('sawtooth', freq, 0.34, { detune: -1.8, decaySec: decay * 0.85 });
      addOsc('triangle', freq, 0.42, { detune: 1.8, decaySec: decay });
      addOsc('sine', freq * 2.002, 0.14, { decaySec: decay * 0.4 });
      addNoiseBurst('bandpass', 1400 + keyNorm * 2200, 1.8, 0.22 * velNorm, 0.001, 0.018);

      bodyEq = trackNode(ctx.createBiquadFilter());
      bodyEq.type = 'peaking';
      bodyEq.frequency.value = 210;
      bodyEq.Q.value = 1.5;
      bodyEq.gain.value = 4.0;

      const peakCut = Math.min(8200, 1500 + params.brightness * 4200 + velNorm * 2000);
      voiceFilter.frequency.setValueAtTime(peakCut, startTime);
      voiceFilter.frequency.exponentialRampToValueAtTime(Math.max(320, 420 + params.brightness * 900), startTime + 0.22 + decay * 0.4);
      voiceFilter.Q.value = 0.85;
      break;
    }

    case 'str-harp': {
      // Concert Harp: delicate shimmering pluck with graceful decay
      const decay = 2.4 * pianoDecayScale + 0.45;
      addOsc('triangle', freq, 0.46, { pan: keyPan - 0.1, decaySec: decay });
      addOsc('sine', freq, 0.32, { pan: keyPan + 0.1, decaySec: decay * 1.15 });
      addOsc('sine', freq * 2.001, 0.22, { decaySec: decay * 0.65 });
      addOsc('sine', freq * 3.003, 0.1, { decaySec: decay * 0.4 });
      addNoiseBurst('highpass', 2200, 0.8, 0.09 * velNorm, 0.001, 0.014);

      voiceFilter.frequency.setValueAtTime(Math.min(10000, 2200 + params.brightness * 5000), startTime);
      voiceFilter.frequency.exponentialRampToValueAtTime(Math.max(600, 900 + params.brightness * 1800), startTime + 0.6);
      voiceFilter.Q.value = 0.55;
      break;
    }

    case 'str-bell': {
      // Celesta / Music Box metallic bell partials (inharmonic ratios 1, 2.756, 5.404)
      addOsc('sine', freq, 0.56, { pan: keyPan, decaySec: 2.1 });
      addOsc('sine', freq * 2.0, 0.22, { pan: keyPan - 0.15, decaySec: 1.4 });
      if (freq * 2.756 < ctx.sampleRate * 0.42) {
        addOsc('sine', freq * 2.756, 0.16, { pan: keyPan + 0.15, decaySec: 0.95 });
      }
      if (freq * 5.404 < ctx.sampleRate * 0.42) {
        addOsc('sine', freq * 5.404, 0.075, { decaySec: 0.42 });
      }
      addNoiseBurst('highpass', 3200, 1.0, 0.08 * velNorm, 0.001, 0.012);

      voiceFilter.frequency.setValueAtTime(Math.min(13000, 3400 + params.brightness * 6500), startTime);
      voiceFilter.Q.value = 0.5;
      break;
    }

    case 'synth-supersaw': {
      // Wide 5-voice stereo Supersaw lead/chord stack
      addOsc('sawtooth', freq, 0.22, { detune: -20, pan: -0.75 });
      addOsc('sawtooth', freq, 0.24, { detune: -9, pan: -0.35 });
      addOsc('sawtooth', freq, 0.28, { detune: 0, pan: 0 });
      addOsc('sawtooth', freq, 0.24, { detune: 9, pan: 0.35 });
      addOsc('sawtooth', freq, 0.22, { detune: 20, pan: 0.75 });

      const cut = 900 + params.brightness * 6800;
      voiceFilter.frequency.setValueAtTime(Math.min(12500, cut * 1.4 + velNorm * 1400), startTime);
      voiceFilter.frequency.exponentialRampToValueAtTime(Math.max(420, cut * 0.75), startTime + 0.28);
      voiceFilter.Q.value = 1.1;
      break;
    }

    case 'synth-square': {
      addOsc('square', freq, 0.26, { detune: -4, pan: -0.22 });
      addOsc('square', freq, 0.26, { detune: 4, pan: 0.22 });
      voiceFilter.frequency.setValueAtTime(Math.min(9500, 480 + params.brightness * 5800 + velNorm * 900), startTime);
      voiceFilter.Q.value = 0.9;
      break;
    }

    case 'synth-sine': {
      addOsc('sine', freq, 0.85);
      addOsc('triangle', freq, 0.09);
      voiceFilter.frequency.setValueAtTime(Math.min(10000, 800 + params.brightness * 6200), startTime);
      voiceFilter.Q.value = 0.5;
      break;
    }

    case 'synth-saw': {
      addOsc('sawtooth', freq, 0.28, { detune: -5, pan: -0.25 });
      addOsc('sawtooth', freq, 0.28, { detune: 5, pan: 0.25 });
      voiceFilter.frequency.setValueAtTime(Math.min(10500, 520 + params.brightness * 6400 + velNorm * 1000), startTime);
      voiceFilter.Q.value = 0.85;
      break;
    }

    case 'synth-triangle': {
      addOsc('triangle', freq, 0.65, { detune: -2, pan: -0.15 });
      addOsc('triangle', freq, 0.32, { detune: 2, pan: 0.15 });
      voiceFilter.frequency.setValueAtTime(Math.min(9000, 620 + params.brightness * 5200), startTime);
      voiceFilter.Q.value = 0.6;
      break;
    }

    case 'bass-reese': {
      addOsc('sawtooth', freq * 0.5, 0.36, { detune: -15, pan: -0.35 });
      addOsc('sawtooth', freq * 0.5, 0.36, { detune: 15, pan: 0.35 });
      addOsc('sine', freq * 0.5, 0.56, { pan: 0 });
      addOsc('triangle', freq, 0.16, { detune: 6 });

      const reeseCutoff = 190 + params.brightness * 1500;
      voiceFilter.frequency.setValueAtTime(reeseCutoff + velNorm * 380, startTime);
      voiceFilter.frequency.exponentialRampToValueAtTime(Math.max(120, reeseCutoff * 0.72), startTime + 0.3);
      voiceFilter.Q.value = 1.65;
      break;
    }

    case 'bass-organ': {
      // Classic 90s House Organ Bass (Korg M1 Organ 2 inspired percussive drawbars)
      addOsc('sine', freq * 0.5, 0.58);
      addOsc('sine', freq, 0.54);
      addOsc('triangle', freq * 2, 0.38, { decaySec: 0.18 });
      addOsc('sine', freq * 3, 0.28, { decaySec: 0.11 });
      addOsc('sine', freq * 4, 0.16, { decaySec: 0.055 });

      const organCutoff = 900 + params.brightness * 2800;
      voiceFilter.frequency.setValueAtTime(Math.min(5500, organCutoff * 1.45), startTime);
      voiceFilter.frequency.exponentialRampToValueAtTime(Math.max(420, organCutoff * 0.55), startTime + 0.14);
      voiceFilter.Q.value = 1.1;
      break;
    }

    case 'bass-808': {
      // Deep saturated 808 sub with snappy pitch-drop punch transient
      const subOsc = ctx.createOscillator();
      subOsc.type = 'sine';
      const baseHz = Math.max(28, freq * 0.5);
      subOsc.frequency.setValueAtTime(baseHz * 2.8, startTime);
      subOsc.frequency.exponentialRampToValueAtTime(baseHz, startTime + 0.048);

      const subGain = trackNode(ctx.createGain());
      subGain.gain.value = 0.88;
      subOsc.connect(subGain);
      subGain.connect(voiceSum);
      subOsc.start(startTime);
      glideEntries.push({ param: subOsc.detune, baseDetune: 0 });
      stoppableSources.push(subOsc);
      allNodes.push(subOsc);

      addOsc('triangle', baseHz, 0.24, { decaySec: 0.22 });

      const shaper = trackNode(ctx.createWaveShaper());
      shaper.curve = getSoftClipCurve(ctx);
      bodyEq = null;
      voiceSum.connect(shaper);
      shaper.connect(voiceFilter);

      voiceFilter.frequency.setValueAtTime(240 + params.brightness * 1200, startTime);
      voiceFilter.frequency.exponentialRampToValueAtTime(Math.max(120, 150 + params.brightness * 420), startTime + 0.24);
      voiceFilter.Q.value = 0.8;
      break;
    }

    case 'bass-acid': {
      // Resonant squelchy 303-style acid bass
      addOsc('sawtooth', freq * 0.5, 0.58);
      addOsc('square', freq * 0.5, 0.18, { detune: -3 });

      const shaper = trackNode(ctx.createWaveShaper());
      shaper.curve = getSoftClipCurve(ctx);
      voiceSum.connect(shaper);
      shaper.connect(voiceFilter);

      const acidBase = 160 + params.brightness * 680;
      const acidPeak = Math.min(6200, acidBase * (3.2 + velNorm * 2.6));
      voiceFilter.frequency.setValueAtTime(acidBase, startTime);
      voiceFilter.frequency.linearRampToValueAtTime(acidPeak, startTime + 0.01);
      voiceFilter.frequency.exponentialRampToValueAtTime(Math.max(130, acidBase), startTime + 0.22);
      voiceFilter.Q.value = 7.5;
      break;
    }

    default: {
      addOsc('triangle', freq, 0.55);
      addOsc('sine', freq * 2, 0.16, { decaySec: 0.5 });
      voiceFilter.frequency.setValueAtTime(1400 + params.brightness * 3600, startTime);
      voiceFilter.Q.value = 0.6;
      break;
    }
  }

  // Wire voiceSum -> (optional bodyEq) -> voiceFilter -> env -> dest
  // (808 & Acid already wired voiceSum -> WaveShaper -> voiceFilter)
  if (!is808 && !isAcid) {
    if (bodyEq) {
      voiceSum.connect(bodyEq);
      bodyEq.connect(voiceFilter);
    } else {
      voiceSum.connect(voiceFilter);
    }
  }

  voiceFilter.connect(env);
  env.connect(dest);

  // Subtle tuned reverb send per family
  const reverbScale = isReese || is808 || isAcid
    ? 0.08
    : isOrganBass
    ? 0.2
    : isPad || isStrings
    ? 0.68
    : isWind
    ? 0.54
    : preset === 'str-harp' || preset === 'str-bell'
    ? 0.62
    : 0.48;

  if (reverbDest && params.reverb > 0.02) {
    const reverbSend = trackNode(ctx.createGain());
    reverbSend.gain.value = Math.min(0.48, params.reverb * reverbScale);
    env.connect(reverbSend);
    reverbSend.connect(reverbDest);
  }

  const cleanupNodes = () => {
    for (const node of allNodes) {
      try {
        node.disconnect();
      } catch {
        // Already disconnected
      }
    }
  };
  const primaryOsc = stoppableSources[0];
  if (primaryOsc && typeof OfflineAudioContext !== 'undefined' && !(ctx instanceof OfflineAudioContext)) {
    primaryOsc.onended = cleanupNodes;
  }

  let endTime = startTime + 12;

  if (scheduledDuration !== undefined) {
    const noteOffTime = Math.max(peakTime + 0.01, startTime + scheduledDuration);
    const decayTarget = isPad || isStrings || isWind || isReese || isSynth
      ? amp * 0.88
      : isOrganBass
      ? amp * 0.36
      : is808
      ? amp * 0.62
      : isAcid
      ? amp * 0.55
      : isPiano
      ? amp * 0.34
      : amp * 0.46;

    if (noteOffTime > peakTime + 0.02) {
      env.gain.exponentialRampToValueAtTime(Math.max(0.0005, decayTarget), noteOffTime);
    } else {
      env.gain.setValueAtTime(Math.max(0.0005, amp), noteOffTime);
    }
    env.gain.exponentialRampToValueAtTime(0.0001, noteOffTime + release);
    endTime = noteOffTime + release + 0.05;
    for (const src of stoppableSources) {
      src.stop(endTime);
    }
  } else {
    const sustainTarget = isPad || isStrings || isWind || isReese || isSynth
      ? amp * 0.88
      : isOrganBass
      ? amp * 0.32
      : is808
      ? amp * 0.58
      : isPiano
      ? amp * 0.3
      : amp * 0.42;
    const decayTime = isOrganBass ? 0.26 : isPiano ? 0.45 + pianoDecayScale * 0.9 : 0.65;
    env.gain.exponentialRampToValueAtTime(Math.max(0.0005, sustainTarget), peakTime + decayTime);
  }

  let stopped = false;
  let currentGlideCents = 0;
  return {
    endTime,
    glideToPitch: (targetPitch: number, slideStartTime: number, slideEndTime: number) => {
      if (stopped) return;
      const targetCents = (targetPitch - pitch) * 100;
      const t0 = Math.max(startTime, slideStartTime);
      const t1 = Math.max(t0 + 0.005, slideEndTime);
      for (const entry of glideEntries) {
        try {
          entry.param.setValueAtTime(entry.baseDetune + currentGlideCents, t0);
          entry.param.linearRampToValueAtTime(entry.baseDetune + targetCents, t1);
        } catch {
          // Ignore AudioParam edge cases
        }
      }
      currentGlideCents = targetCents;
    },
    stop: (immediate = false) => {
      if (stopped) return;
      stopped = true;
      const now = ctx.currentTime;
      const rel = immediate ? 0.03 : release;
      try {
        env.gain.cancelScheduledValues(now);
        const safeVal = Math.max(0.0001, env.gain.value || amp * 0.25);
        env.gain.setValueAtTime(safeVal, now);
        env.gain.exponentialRampToValueAtTime(0.0001, now + rel);
      } catch {
        // Ignore AudioParam edge cases
      }
      const stopAt = now + rel + 0.03;
      for (const src of stoppableSources) {
        try {
          src.stop(stopAt);
        } catch {
          // Already stopped
        }
      }
    },
  };
}
