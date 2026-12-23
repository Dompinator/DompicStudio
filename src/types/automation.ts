import { Track, TrackFxParams, getTrackFxParams } from './daw';

export interface AutomationPoint {
  id: string;
  beat: number; // 0..totalBeats
  value: number; // 0..1 normalized
  curve?: number; // -1..1 tension/curvature, 0 = linear
}

export interface AutomationTargetMeta {
  id: string; // e.g. 'volume', 'pan', 'fx.reverb.mix', 'fx.filter.cutoffHz'
  label: string; // e.g. 'Track Volume', 'Reverb Mix', 'Filter Cutoff'
  group: string; // e.g. 'Mixer', 'Reverb', 'Filter'
  min: number;
  max: number;
  unit: string;
  logarithmic?: boolean;
  accent: string;
  formatValue?: (normVal: number) => string;
}

export interface TrackAutomationState {
  isOpen: boolean;
  activeTargetId: string;
  lanes: Record<string, AutomationPoint[]>; // targetId -> AutomationPoint[]
}

export interface TrackSidechainConfig {
  sourceTrackId: string | null; // Track whose volume/audio ducks this track
  amount: number; // 0..1 (default 0.75, 75% ducking)
  releaseMs: number; // 20..800ms (default 180ms)
}

export const DEFAULT_AUTOMATION_TARGET_ID = 'volume';

export function getAvailableAutomationTargets(track: Track): AutomationTargetMeta[] {
  const list: AutomationTargetMeta[] = [
    {
      id: 'volume',
      label: 'Volume',
      group: 'Mixer',
      min: 0,
      max: 100,
      unit: '%',
      accent: '#E88D3F',
      formatValue: (norm) => `${Math.round(norm * 100)}%`,
    },
    {
      id: 'pan',
      label: 'Pan',
      group: 'Mixer',
      min: -100,
      max: 100,
      unit: '%',
      accent: '#4E8CC7',
      formatValue: (norm) => {
        const p = Math.round((norm - 0.5) * 200);
        return p === 0 ? 'Center' : p < 0 ? `L ${Math.abs(p)}%` : `R ${p}%`;
      },
    },
  ];

  if (track.kind === 'instrument') {
    list.push(
      {
        id: 'piano.brightness',
        label: 'Brightness',
        group: 'Instrument',
        min: 0,
        max: 100,
        unit: '%',
        accent: '#FBBF24',
        formatValue: (norm) => `${Math.round(norm * 100)}%`,
      },
      {
        id: 'piano.reverb',
        label: 'Reverb Send',
        group: 'Instrument',
        min: 0,
        max: 100,
        unit: '%',
        accent: '#A855F7',
        formatValue: (norm) => `${Math.round(norm * 100)}%`,
      }
    );
  }

  if (track.kind === 'dompicwave') {
    list.push(
      {
        id: 'dw.macro1',
        label: 'Macro 1',
        group: 'DompicWAVE',
        min: 0,
        max: 100,
        unit: '%',
        accent: '#EF4444',
        formatValue: (norm) => `${Math.round(norm * 100)}%`,
      },
      {
        id: 'dw.macro2',
        label: 'Macro 2',
        group: 'DompicWAVE',
        min: 0,
        max: 100,
        unit: '%',
        accent: '#EF4444',
        formatValue: (norm) => `${Math.round(norm * 100)}%`,
      },
      {
        id: 'dw.macro3',
        label: 'Macro 3',
        group: 'DompicWAVE',
        min: 0,
        max: 100,
        unit: '%',
        accent: '#EF4444',
        formatValue: (norm) => `${Math.round(norm * 100)}%`,
      },
      {
        id: 'dw.macro4',
        label: 'Macro 4',
        group: 'DompicWAVE',
        min: 0,
        max: 100,
        unit: '%',
        accent: '#EF4444',
        formatValue: (norm) => `${Math.round(norm * 100)}%`,
      }
    );
  }

  const fx: TrackFxParams = getTrackFxParams(track);
  for (const fxId of fx.chain) {
    switch (fxId) {
      case 'eq':
        list.push(
          {
            id: 'fx.eq.mix',
            label: 'EQ Mix',
            group: 'EQ',
            min: 0,
            max: 100,
            unit: '%',
            accent: '#4E8CC7',
            formatValue: (norm) => `${Math.round(norm * 100)}%`,
          },
          {
            id: 'fx.eq.band2.gain',
            label: 'EQ Low-Mid Gain',
            group: 'EQ',
            min: -18,
            max: 18,
            unit: 'dB',
            accent: '#4E8CC7',
            formatValue: (norm) => `${((norm - 0.5) * 36).toFixed(1)} dB`,
          },
          {
            id: 'fx.eq.band4.gain',
            label: 'EQ High-Mid Gain',
            group: 'EQ',
            min: -18,
            max: 18,
            unit: 'dB',
            accent: '#4E8CC7',
            formatValue: (norm) => `${((norm - 0.5) * 36).toFixed(1)} dB`,
          }
        );
        break;
      case 'filter':
        list.push(
          {
            id: 'fx.filter.cutoffHz',
            label: 'Filter Cutoff',
            group: 'Filter',
            min: 40,
            max: 18000,
            unit: 'Hz',
            logarithmic: true,
            accent: '#FBBF24',
            formatValue: (norm) => {
              const hz = Math.round(40 * Math.pow(18000 / 40, norm));
              return hz >= 1000 ? `${(hz / 1000).toFixed(1)} kHz` : `${hz} Hz`;
            },
          },
          {
            id: 'fx.filter.q',
            label: 'Filter Resonance',
            group: 'Filter',
            min: 0.4,
            max: 12,
            unit: 'Q',
            accent: '#FBBF24',
            formatValue: (norm) => (0.4 + norm * 11.6).toFixed(1),
          },
          {
            id: 'fx.filter.mix',
            label: 'Filter Mix',
            group: 'Filter',
            min: 0,
            max: 100,
            unit: '%',
            accent: '#FBBF24',
            formatValue: (norm) => `${Math.round(norm * 100)}%`,
          }
        );
        break;
      case 'distortion':
        list.push(
          {
            id: 'fx.distortion.drive',
            label: 'Distortion Drive',
            group: 'Distortion',
            min: 0,
            max: 100,
            unit: '%',
            accent: '#F97316',
            formatValue: (norm) => `${Math.round(norm * 100)}%`,
          },
          {
            id: 'fx.distortion.mix',
            label: 'Distortion Mix',
            group: 'Distortion',
            min: 0,
            max: 100,
            unit: '%',
            accent: '#F97316',
            formatValue: (norm) => `${Math.round(norm * 100)}%`,
          }
        );
        break;
      case 'reverb':
        list.push(
          {
            id: 'fx.reverb.mix',
            label: 'DOMPICReverb Mix',
            group: 'Reverb',
            min: 0,
            max: 100,
            unit: '%',
            accent: '#A855F7',
            formatValue: (norm) => `${Math.round(norm * 100)}%`,
          },
          {
            id: 'fx.reverb.decaySec',
            label: 'Reverb Decay',
            group: 'Reverb',
            min: 0.2,
            max: 6,
            unit: 's',
            accent: '#A855F7',
            formatValue: (norm) => `${(0.2 + norm * 5.8).toFixed(1)}s`,
          }
        );
        break;
      case 'delay':
        list.push(
          {
            id: 'fx.delay.mix',
            label: 'Delay Mix',
            group: 'Delay',
            min: 0,
            max: 100,
            unit: '%',
            accent: '#34D399',
            formatValue: (norm) => `${Math.round(norm * 100)}%`,
          },
          {
            id: 'fx.delay.feedback',
            label: 'Delay Feedback',
            group: 'Delay',
            min: 0,
            max: 88,
            unit: '%',
            accent: '#34D399',
            formatValue: (norm) => `${Math.round(norm * 88)}%`,
          }
        );
        break;
      case 'ott':
        list.push(
          {
            id: 'fx.ott.depth',
            label: 'OTT Depth',
            group: 'OTT',
            min: 0,
            max: 100,
            unit: '%',
            accent: '#E88D3F',
            formatValue: (norm) => `${Math.round(norm * 100)}%`,
          },
          {
            id: 'fx.ott.time',
            label: 'OTT Time',
            group: 'OTT',
            min: 0.15,
            max: 2.0,
            unit: 'x',
            accent: '#E88D3F',
            formatValue: (norm) => `${(0.15 + norm * 1.85).toFixed(2)}x`,
          }
        );
        break;
      case 'compressor':
        list.push(
          {
            id: 'fx.compressor.thresholdDb',
            label: 'Comp Threshold',
            group: 'Compressor',
            min: -48,
            max: 0,
            unit: 'dB',
            accent: '#4FA686',
            formatValue: (norm) => `${Math.round(-48 + norm * 48)} dB`,
          },
          {
            id: 'fx.compressor.mix',
            label: 'Comp Mix',
            group: 'Compressor',
            min: 0,
            max: 100,
            unit: '%',
            accent: '#4FA686',
            formatValue: (norm) => `${Math.round(norm * 100)}%`,
          }
        );
        break;
      case 'limiter':
        list.push(
          {
            id: 'fx.limiter.gainDb',
            label: 'Limiter Gain',
            group: 'Limiter',
            min: 0,
            max: 18,
            unit: 'dB',
            accent: '#EF4444',
            formatValue: (norm) => `+${(norm * 18).toFixed(1)} dB`,
          },
          {
            id: 'fx.limiter.ceilingDb',
            label: 'Limiter Ceiling',
            group: 'Limiter',
            min: -12,
            max: -0.1,
            unit: 'dB',
            accent: '#EF4444',
            formatValue: (norm) => `${(-12 + norm * 11.9).toFixed(1)} dB`,
          }
        );
        break;
      case 'deesser':
        list.push({
          id: 'fx.deesser.amount',
          label: 'De-Esser Amount',
          group: 'De-Esser',
          min: 0,
          max: 100,
          unit: '%',
          accent: '#E86BB8',
          formatValue: (norm) => `${Math.round(norm * 100)}%`,
        });
        break;
      case 'chorus':
        list.push({
          id: 'fx.chorus.mix',
          label: 'Chorus Mix',
          group: 'Chorus',
          min: 0,
          max: 100,
          unit: '%',
          accent: '#38BDF8',
          formatValue: (norm) => `${Math.round(norm * 100)}%`,
        });
        break;
      case 'phaser':
        list.push({
          id: 'fx.phaser.mix',
          label: 'Phaser Mix',
          group: 'Phaser',
          min: 0,
          max: 100,
          unit: '%',
          accent: '#A76FF0',
          formatValue: (norm) => `${Math.round(norm * 100)}%`,
        });
        break;
      case 'width':
        list.push({
          id: 'fx.width.widthPct',
          label: 'Stereo Width',
          group: 'Width',
          min: 0,
          max: 200,
          unit: '%',
          accent: '#60A5FA',
          formatValue: (norm) => `${Math.round(norm * 200)}%`,
        });
        break;
    }
  }

  return list;
}

export function evaluateAutomationCurve(
  points: AutomationPoint[] | undefined,
  beat: number,
  defaultValue = 1
): number {
  if (!points || points.length === 0) return defaultValue;
  if (points.length === 1) return points[0].value;

  const sorted = [...points].sort((a, b) => a.beat - b.beat);
  if (beat <= sorted[0].beat) return sorted[0].value;
  if (beat >= sorted[sorted.length - 1].beat) return sorted[sorted.length - 1].value;

  for (let i = 0; i < sorted.length - 1; i++) {
    const p0 = sorted[i];
    const p1 = sorted[i + 1];
    if (beat >= p0.beat && beat <= p1.beat) {
      const span = p1.beat - p0.beat;
      if (span <= 0.0001) return p0.value;
      const t = (beat - p0.beat) / span;

      const curve = p0.curve ?? 0;
      let curvedT = t;
      if (Math.abs(curve) > 0.01) {
        if (curve > 0) {
          curvedT = Math.pow(t, 1 + curve * 3);
        } else {
          curvedT = 1 - Math.pow(1 - t, 1 - curve * 3);
        }
      }
      return p0.value + curvedT * (p1.value - p0.value);
    }
  }

  return defaultValue;
}

export function applyAutomationValueToFxParams(
  baseFx: TrackFxParams,
  targetId: string,
  normVal: number
): TrackFxParams {
  const fx: TrackFxParams = {
    ...baseFx,
    eq: { ...baseFx.eq, bands: [...baseFx.eq.bands] },
    ott: { ...baseFx.ott },
    compressor: { ...baseFx.compressor },
    limiter: { ...baseFx.limiter },
    deesser: { ...baseFx.deesser },
    distortion: { ...baseFx.distortion },
    chorus: { ...baseFx.chorus },
    phaser: { ...baseFx.phaser },
    reverb: { ...baseFx.reverb },
    delay: { ...baseFx.delay },
    width: { ...baseFx.width },
    filter: { ...baseFx.filter },
  };

  const v = Math.max(0, Math.min(1, normVal));

  switch (targetId) {
    case 'fx.filter.cutoffHz':
      fx.filter.cutoffHz = Math.round(20 * Math.pow(1000, v));
      break;
    case 'fx.filter.resonance':
      fx.filter.q = 0.4 + v * 11.6;
      break;
    case 'fx.filter.mix':
      fx.filter.mix = v;
      break;
    case 'fx.reverb.mix':
      fx.reverb.mix = v;
      break;
    case 'fx.reverb.decaySec':
      fx.reverb.decaySec = 0.2 + v * 5.8;
      break;
    case 'fx.delay.mix':
      fx.delay.mix = v;
      break;
    case 'fx.delay.feedback':
      fx.delay.feedback = v * 0.88;
      break;
    case 'fx.distortion.drive':
      fx.distortion.drive = v;
      break;
    case 'fx.distortion.mix':
      fx.distortion.mix = v;
      break;
    case 'fx.ott.depth':
      fx.ott.depth = v;
      break;
    case 'fx.ott.time':
      fx.ott.time = 0.15 + v * 1.85;
      break;
    case 'fx.compressor.mix':
      fx.compressor.mix = v;
      break;
    case 'fx.compressor.thresholdDb':
      fx.compressor.thresholdDb = Math.round(-48 + v * 48);
      break;
    case 'fx.limiter.gainDb':
      fx.limiter.gainDb = v * 18;
      break;
    case 'fx.limiter.ceilingDb':
      fx.limiter.ceilingDb = -12 + v * 11.9;
      break;
    case 'fx.deesser.amount':
      fx.deesser.amount = v;
      break;
    case 'fx.chorus.mix':
      fx.chorus.mix = v;
      break;
    case 'fx.phaser.mix':
      fx.phaser.mix = v;
      break;
    case 'fx.eq.mix':
      fx.eq.mix = v;
      break;
    case 'fx.width.widthPct':
      fx.width.widthPct = Math.round(v * 200);
      break;
  }

  return fx;
}
