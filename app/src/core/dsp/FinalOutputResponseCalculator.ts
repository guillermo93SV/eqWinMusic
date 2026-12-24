import { AudioMath } from '../models/AudioMath';
import type { EpicenterDto, EqBandDto } from '../models/AudioTypes';
import { FrequencyResponseCalculator } from './FrequencyResponseCalculator';

export interface FinalOutputCurveParams {
  readonly bands: readonly EqBandDto[];
  readonly preampDb: number;
  readonly epicenter?: EpicenterDto;
  readonly bypass: boolean;
}

/**
 * Pure single-responsibility calculator computing the net combined frequency response
 * of the entire active DSP cascade: Output Gain + EQ/Shelves + Epicenter + 24 dB/oct PFM.
 */
export class FinalOutputResponseCalculator {
  private readonly calculator: FrequencyResponseCalculator;

  constructor(calculator = new FrequencyResponseCalculator(48000)) {
    this.calculator = calculator;
  }

  generateFrequencies(points = 180, minHz = 20, maxHz = 20000): number[] {
    return this.calculator.generateLogFrequencies(points, minHz, maxHz);
  }

  computeNetCurve(params: FinalOutputCurveParams, frequencies: readonly number[]): number[] {
    if (params.bypass || frequencies.length === 0) {
      return frequencies.map(() => 0);
    }

    const eqCurve = this.calculator.computeCompositeCurve(params.bands, frequencies);
    let epicenterCurve: number[] | null = null;
    let pfmCurve: number[] | null = null;

    if (params.epicenter?.enabled) {
      const ep = params.epicenter;
      const ceilingFactor = AudioMath.clamp(1 + (ep.outputCeilingDb ?? -3.0) / 16, 0.35, 1.0);
      const sweepBand: EqBandDto = {
        id: 'net-epicenter-sweep',
        filterType: 'peaking',
        frequencyHz: ep.sweepHz,
        gainDb: (ep.intensity / 100) * 12 * ceilingFactor,
        qFactor: AudioMath.clamp(1.55 / Math.max(ep.wide, 0.25), 0.7, 2.8),
        channelMask: 'both',
        enabled: true,
      };
      const pfmStage: EqBandDto = {
        id: 'net-epicenter-pfm',
        filterType: 'highPass',
        frequencyHz: ep.pfmSubsonicHz,
        gainDb: 0,
        qFactor: 0.707,
        channelMask: 'both',
        enabled: true,
      };

      epicenterCurve = this.calculator.computeBandCurve(sweepBand, frequencies);
      pfmCurve = this.calculator.computeBandCurve(pfmStage, frequencies);
    }

    const preamp = Number.isFinite(params.preampDb) ? params.preampDb : 0;

    return frequencies.map((_, idx) => {
      let totalDb = preamp + eqCurve[idx];
      if (epicenterCurve && pfmCurve) {
        // 24 dB/oct PFM = two cascaded 2nd-order Butterworth high-pass filters
        totalDb += epicenterCurve[idx] + pfmCurve[idx] * 2;
      }
      return totalDb;
    });
  }

  computePeakOverdriveDb(curve: readonly number[]): number {
    let maxDb = 0;
    for (const db of curve) {
      if (Number.isFinite(db) && db > maxDb) {
        maxDb = db;
      }
    }
    return AudioMath.round(maxDb, 1);
  }

  computePeakNetDb(curve: readonly number[]): number {
    if (curve.length === 0) return 0;
    let maxDb = Number.NEGATIVE_INFINITY;
    for (const db of curve) {
      if (Number.isFinite(db) && db > maxDb) {
        maxDb = db;
      }
    }
    return Number.isFinite(maxDb) ? AudioMath.round(maxDb, 1) : 0;
  }
}
