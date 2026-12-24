import { EqBandModel } from './EqBandModel';
import type { EqMode, FilterType } from './AudioTypes';

export interface BasicBandSpec {
  readonly id: string;
  readonly label: string;
  readonly frequencyHz: number;
  readonly filterType: FilterType;
  readonly qFactor: number;
}

export const BASIC_BAND_SPECS: readonly BasicBandSpec[] = [
  { id: 'basic-bass', label: 'Bass', frequencyHz: 100, filterType: 'lowShelf', qFactor: 0.707 },
  { id: 'basic-mids', label: 'Mids', frequencyHz: 1000, filterType: 'peaking', qFactor: 0.9 },
  { id: 'basic-treble', label: 'Treble', frequencyHz: 8000, filterType: 'highShelf', qFactor: 0.707 },
];

export const ADVANCED_ISO_FREQUENCIES: readonly number[] = [
  32, 64, 125, 250, 500, 1000, 2000, 4000, 8000, 16000,
];

const EXPERT_ANCHOR_SPECS: readonly { freq: number; type: FilterType; q: number }[] = [
  { freq: 80, type: 'lowShelf', q: 0.707 },
  { freq: 250, type: 'peaking', q: 1.2 },
  { freq: 1000, type: 'peaking', q: 1.2 },
  { freq: 4000, type: 'peaking', q: 1.4 },
  { freq: 10000, type: 'highShelf', q: 0.707 },
];

export function createDefaultBandsForMode(mode: EqMode): EqBandModel[] {
  if (mode === 'basic') {
    return BASIC_BAND_SPECS.map(
      (spec) =>
        new EqBandModel({
          id: spec.id,
          filterType: spec.filterType,
          frequencyHz: spec.frequencyHz,
          gainDb: 0,
          qFactor: spec.qFactor,
          channelMask: 'both',
          enabled: true,
        }),
    );
  }

  if (mode === 'advanced') {
    return ADVANCED_ISO_FREQUENCIES.map(
      (freq, idx) =>
        new EqBandModel({
          id: `iso-${idx}-${freq}`,
          filterType: 'peaking',
          frequencyHz: freq,
          gainDb: 0,
          qFactor: 1.414,
          channelMask: 'both',
          enabled: true,
        }),
    );
  }

  return EXPERT_ANCHOR_SPECS.map(
    (spec, idx) =>
      new EqBandModel({
        id: `exp-${idx + 1}`,
        filterType: spec.type,
        frequencyHz: spec.freq,
        gainDb: 0,
        qFactor: spec.q,
        channelMask: 'both',
        enabled: true,
      }),
  );
}
