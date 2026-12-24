const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const;

export interface DetectedPitchResult {
  rootMidi: number; // Nearest integer MIDI note (e.g., 60 = C4)
  exactMidi: number; // Fractional MIDI note
  centsOffset: number; // -50..+50 cents relative to rootMidi
  frequencyHz: number;
  noteName: string; // e.g., 'C4', 'F#2'
  confidence: number; // 0..1 (1 = crisp pure pitch, <0.35 = unpitched/percussive)
}

export function midiToNoteLabel(midi: number): string {
  const clamped = Math.max(0, Math.min(127, Math.round(midi)));
  const pc = ((clamped % 12) + 12) % 12;
  const oct = Math.floor(clamped / 12) - 1;
  return `${NOTE_NAMES[pc]}${oct}`;
}

interface SliceEstimate {
  tau: number;
  cmndfMin: number;
  rms: number;
}

/**
 * Runs YIN pitch detection (Cumulative Mean Normalized Difference Function + parabolic interpolation)
 * on a slice of mono audio samples.
 */
function detectSliceYin(
  mono: Float32Array,
  startIdx: number,
  windowSize: number,
  sampleRate: number,
  minFreqHz = 30,
  maxFreqHz = 1800
): SliceEstimate | null {
  const half = Math.floor(windowSize / 2);
  if (startIdx + windowSize > mono.length || half < 64) return null;

  let energy = 0;
  for (let i = 0; i < windowSize; i++) {
    const s = mono[startIdx + i];
    energy += s * s;
  }
  const rms = Math.sqrt(energy / windowSize);
  if (rms < 0.008) return null;

  const minTau = Math.max(8, Math.floor(sampleRate / maxFreqHz));
  const maxTau = Math.min(half - 2, Math.floor(sampleRate / minFreqHz));
  if (maxTau <= minTau + 4) return null;

  const diff = new Float32Array(maxTau + 1);
  for (let tau = 1; tau <= maxTau; tau++) {
    let sum = 0;
    for (let j = 0; j < half; j++) {
      const d = mono[startIdx + j] - mono[startIdx + j + tau];
      sum += d * d;
    }
    diff[tau] = sum;
  }

  const cmndf = new Float32Array(maxTau + 1);
  cmndf[0] = 1;
  let runningSum = 0;
  for (let tau = 1; tau <= maxTau; tau++) {
    runningSum += diff[tau];
    cmndf[tau] = runningSum > 1e-12 ? (diff[tau] * tau) / runningSum : 1;
  }

  // First dip below YIN threshold (avoids octave-down errors while capturing fundamental)
  const threshold = 0.14;
  let bestTau = -1;
  let globalMinTau = minTau;
  let globalMinVal = cmndf[minTau];

  for (let tau = minTau; tau <= maxTau; tau++) {
    const v = cmndf[tau];
    if (v < globalMinVal) {
      globalMinVal = v;
      globalMinTau = tau;
    }
    if (v < threshold) {
      while (tau + 1 <= maxTau && cmndf[tau + 1] < cmndf[tau]) {
        tau += 1;
      }
      bestTau = tau;
      break;
    }
  }

  if (bestTau === -1) {
    bestTau = globalMinTau;
  }

  const cmndfMin = cmndf[bestTau];

  // Parabolic interpolation around bestTau for sub-sample frequency precision
  let refinedTau = bestTau;
  if (bestTau > minTau && bestTau < maxTau) {
    const s0 = cmndf[bestTau - 1];
    const s1 = cmndf[bestTau];
    const s2 = cmndf[bestTau + 1];
    const denom = 2 * s1 - s2 - s0;
    if (Math.abs(denom) > 1e-9) {
      const shift = (s0 - s2) / (2 * denom);
      if (Math.abs(shift) < 1) {
        refinedTau = bestTau + shift;
      }
    }
  }

  return { tau: refinedTau, cmndfMin, rms };
}

/**
 * Automatically detects the musical root note of a decoded audio buffer
 * so one-shots, 808s, basses, instruments, and vocal chops play in-tune across the keyboard.
 */
export function detectAudioRootPitch(buffer: AudioBuffer): DetectedPitchResult {
  const numCh = buffer.numberOfChannels;
  const total = buffer.length;
  const sr = buffer.sampleRate;

  if (numCh === 0 || total < 256) {
    return {
      rootMidi: 60,
      exactMidi: 60,
      centsOffset: 0,
      frequencyHz: 261.63,
      noteName: 'C4',
      confidence: 0,
    };
  }

  // Mix down to mono
  const mono = new Float32Array(total);
  for (let c = 0; c < numCh; c++) {
    const chData = buffer.getChannelData(c);
    for (let i = 0; i < total; i++) {
      mono[i] += chData[i] / numCh;
    }
  }

  let absPeak = 0;
  let peakIdx = 0;
  for (let i = 0; i < total; i++) {
    const a = Math.abs(mono[i]);
    if (a > absPeak) {
      absPeak = a;
      peakIdx = i;
    }
  }

  if (absPeak < 0.002) {
    return {
      rootMidi: 60,
      exactMidi: 60,
      centsOffset: 0,
      frequencyHz: 261.63,
      noteName: 'C4',
      confidence: 0,
    };
  }

  // Window ~85ms (enough cycles down to 32Hz C1)
  const windowSize = Math.min(total, Math.max(1024, Math.min(4096, Math.floor(sr * 0.085))));
  const maxStart = Math.max(0, total - windowSize);

  // Sample several candidate windows starting slightly after peak transient to avoid click distortion
  const skipTransient = Math.min(maxStart, peakIdx + Math.floor(sr * 0.025));
  const candidateStarts = Array.from(
    new Set([
      skipTransient,
      Math.min(maxStart, peakIdx + Math.floor(sr * 0.06)),
      Math.min(maxStart, Math.floor(total * 0.18)),
      Math.min(maxStart, Math.floor(total * 0.34)),
      Math.min(maxStart, peakIdx),
    ])
  );

  let best: SliceEstimate | null = null;
  let bestScore = -1;

  for (const st of candidateStarts) {
    const est = detectSliceYin(mono, st, windowSize, sr);
    if (!est) continue;
    const clarity = Math.max(0, 1 - est.cmndfMin);
    const loudness = Math.min(1, est.rms / Math.max(0.05, absPeak * 0.65));
    const score = clarity * 0.78 + loudness * 0.22;
    if (score > bestScore) {
      bestScore = score;
      best = est;
    }
  }

  if (!best || best.tau <= 0) {
    return {
      rootMidi: 60,
      exactMidi: 60,
      centsOffset: 0,
      frequencyHz: 261.63,
      noteName: 'C4',
      confidence: 0,
    };
  }

  const freqHz = sr / best.tau;
  const confidence = Math.max(0, Math.min(1, 1 - best.cmndfMin * 1.4));

  // If unpitched/noise-like (e.g. hi-hat or snare), snap neatly to C4 so it still triggers predictably
  if (confidence < 0.28 || !Number.isFinite(freqHz) || freqHz < 25 || freqHz > 2400) {
    return {
      rootMidi: 60,
      exactMidi: 60,
      centsOffset: 0,
      frequencyHz: 261.63,
      noteName: 'C4',
      confidence,
    };
  }

  const exactMidi = Math.max(12, Math.min(108, 69 + 12 * Math.log2(freqHz / 440)));
  const rootMidi = Math.round(exactMidi);
  const centsOffset = Math.round((exactMidi - rootMidi) * 100);

  return {
    rootMidi,
    exactMidi,
    centsOffset,
    frequencyHz: freqHz,
    noteName: midiToNoteLabel(rootMidi),
    confidence,
  };
}
