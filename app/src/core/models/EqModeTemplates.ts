import { EqBandModel } from './EqBandModel';
import type { EqBandDto, EqMode, FilterType } from './AudioTypes';

export interface BasicBandSpec {
  readonly id: string;
  readonly label: string;
  readonly frequencyHz: number;
  readonly filterType: FilterType;
  readonly qFactor: number;
}

export interface IsoBandSpec {
  readonly frequencyHz: number;
  readonly filterType: FilterType;
  readonly qFactor: number;
}

export type AuxPassFilterKind = 'low' | 'high' | 'highPass' | 'lowPass';

export const AUX_LOW_BAND_ID = 'aux-hpf';
export const AUX_HIGH_BAND_ID = 'aux-lpf';
export const AUX_HPF_BAND_ID = AUX_LOW_BAND_ID;
export const AUX_LPF_BAND_ID = AUX_HIGH_BAND_ID;

export const BASIC_BAND_SPECS: readonly BasicBandSpec[] = [
  { id: 'basic-bass', label: 'Bass', frequencyHz: 100, filterType: 'lowShelf', qFactor: 0.707 },
  { id: 'basic-mids', label: 'Mids', frequencyHz: 1000, filterType: 'peaking', qFactor: 0.9 },
  { id: 'basic-treble', label: 'Treble', frequencyHz: 8000, filterType: 'highShelf', qFactor: 0.707 },
];

export const ADVANCED_ISO_FREQUENCIES: readonly number[] = [
  32, 64, 125, 250, 500, 1000, 2000, 4000, 8000, 16000,
];

/**
 * Maximally-flat Butterworth octave-summing 10-Band ISO template:
 * - 32 Hz LowShelf (Q 0.71) preserves 20-50 Hz sub-bass extension smoothly
 * - 64 Hz - 8 kHz Peaking (Q 0.92) eliminates sawtooth valleys between adjacent bands
 * - 16 kHz HighShelf (Q 0.71) keeps top-end air silky without Nyquist cramping
 */
export const ADVANCED_ISO_SPECS: readonly IsoBandSpec[] = [
  { frequencyHz: 32, filterType: 'lowShelf', qFactor: 0.71 },
  { frequencyHz: 64, filterType: 'peaking', qFactor: 0.92 },
  { frequencyHz: 125, filterType: 'peaking', qFactor: 0.92 },
  { frequencyHz: 250, filterType: 'peaking', qFactor: 0.92 },
  { frequencyHz: 500, filterType: 'peaking', qFactor: 0.92 },
  { frequencyHz: 1000, filterType: 'peaking', qFactor: 0.92 },
  { frequencyHz: 2000, filterType: 'peaking', qFactor: 0.92 },
  { frequencyHz: 4000, filterType: 'peaking', qFactor: 0.92 },
  { frequencyHz: 8000, filterType: 'peaking', qFactor: 0.92 },
  { frequencyHz: 16000, filterType: 'highShelf', qFactor: 0.71 },
];

const EXPERT_ANCHOR_SPECS: readonly { freq: number; type: FilterType; q: number }[] = [
  { freq: 80, type: 'lowShelf', q: 0.707 },
  { freq: 250, type: 'peaking', q: 1.2 },
  { freq: 1000, type: 'peaking', q: 1.2 },
  { freq: 4000, type: 'peaking', q: 1.4 },
  { freq: 10000, type: 'highShelf', q: 0.707 },
];

export function normalizeAuxKind(kind: AuxPassFilterKind): 'low' | 'high' {
  return kind === 'low' || kind === 'highPass' ? 'low' : 'high';
}

export function getAuxPassFilterId(kind: AuxPassFilterKind): string {
  return normalizeAuxKind(kind) === 'low' ? AUX_LOW_BAND_ID : AUX_HIGH_BAND_ID;
}

export function isAuxPassFilterBand(band: { readonly id: string }): boolean {
  return band.id.startsWith('aux-');
}

export function createDefaultAuxPassFilter(kind: AuxPassFilterKind): EqBandModel {
  if (normalizeAuxKind(kind) === 'low') {
    return new EqBandModel({
      id: AUX_LOW_BAND_ID,
      filterType: 'lowShelf',
      frequencyHz: 100,
      gainDb: 0,
      qFactor: 0.71,
      channelMask: 'both',
      enabled: false,
    });
  }

  return new EqBandModel({
    id: AUX_HIGH_BAND_ID,
    filterType: 'highShelf',
    frequencyHz: 8000,
    gainDb: 0,
    qFactor: 0.71,
    channelMask: 'both',
    enabled: false,
  });
}

/**
 * Upgrades legacy 10-band ISO profiles (all peaking with narrow Q ~ 1.41)
 * onto the smooth Butterworth template while preserving exact gains and IDs.
 */
export function upgradeLegacyAdvancedBands(bands: readonly EqBandDto[]): EqBandDto[] {
  const primary = bands.filter((b) => !isAuxPassFilterBand(b));
  if (primary.length !== ADVANCED_ISO_SPECS.length) {
    return [...bands];
  }

  const matchesIsoFreqs = primary.every(
    (b, i) => Math.abs(b.frequencyHz - ADVANCED_ISO_SPECS[i].frequencyHz) < 1,
  );
  const looksLegacyNarrow =
    matchesIsoFreqs &&
    primary.every((b) => b.filterType === 'peaking' && b.qFactor >= 1.35 && b.qFactor <= 1.45);

  if (!looksLegacyNarrow) {
    return [...bands];
  }

  let isoIndex = 0;
  return bands.map((band) => {
    if (isAuxPassFilterBand(band)) {
      return band;
    }
    const spec = ADVANCED_ISO_SPECS[isoIndex++];
    return {
      ...band,
      filterType: spec.filterType,
      qFactor: spec.qFactor,
    };
  });
}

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
    return ADVANCED_ISO_SPECS.map(
      (spec, idx) =>
        new EqBandModel({
          id: `iso-${idx}-${spec.frequencyHz}`,
          filterType: spec.filterType,
          frequencyHz: spec.frequencyHz,
          gainDb: 0,
          qFactor: spec.qFactor,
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
