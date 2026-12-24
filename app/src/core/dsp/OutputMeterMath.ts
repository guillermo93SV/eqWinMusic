import { AudioMath } from '../models/AudioMath';

/**
 * Pure studio output metering and headroom math utilities.
 * Converts linear peak amplitudes to dBFS, maps perceptual studio meter scales
 * (-48 dBFS .. 0 dBFS), detects clipping, and scales limiter gain reduction.
 */
export class OutputMeterMath {
  static readonly FLOOR_DBFS = -60;
  static readonly MIN_METER_DBFS = -48;
  static readonly MAX_METER_DBFS = 0;
  static readonly CLIP_THRESHOLD_DBFS = -0.4;
  static readonly MAX_GR_DB = 12;

  static readonly SCALE_TICKS_DB: readonly number[] = [-48, -24, -12, -6, -3, 0];

  static linearPeakToDbfs(peak: number): number {
    if (!Number.isFinite(peak) || peak <= 1e-6) {
      return OutputMeterMath.FLOOR_DBFS;
    }
    const db = 20 * Math.log10(peak);
    return AudioMath.round(
      AudioMath.clamp(db, OutputMeterMath.FLOOR_DBFS, OutputMeterMath.MAX_METER_DBFS),
      2,
    );
  }

  static dbfsToMeterPercent(dbfs: number): number {
    if (!Number.isFinite(dbfs) || dbfs <= OutputMeterMath.MIN_METER_DBFS) {
      return 0;
    }
    if (dbfs >= OutputMeterMath.MAX_METER_DBFS) {
      return 100;
    }
    const span = OutputMeterMath.MAX_METER_DBFS - OutputMeterMath.MIN_METER_DBFS;
    return AudioMath.round(((dbfs - OutputMeterMath.MIN_METER_DBFS) / span) * 100, 2);
  }

  static isClippingDbfs(dbfs: number): boolean {
    return Number.isFinite(dbfs) && dbfs >= OutputMeterMath.CLIP_THRESHOLD_DBFS;
  }

  static gainReductionToPercent(grDb: number): number {
    if (!Number.isFinite(grDb)) {
      return 0;
    }
    const magnitude = Math.abs(grDb);
    return AudioMath.round(
      AudioMath.clamp((magnitude / OutputMeterMath.MAX_GR_DB) * 100, 0, 100),
      2,
    );
  }

  static formatDbfs(dbfs: number): string {
    if (!Number.isFinite(dbfs) || dbfs <= OutputMeterMath.FLOOR_DBFS + 0.5) {
      return '-∞ dBFS';
    }
    return `${dbfs.toFixed(1)} dBFS`;
  }
}
