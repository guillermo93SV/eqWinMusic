/**
 * Shared pure audio mathematics and formatting utilities.
 * Eliminates duplicated conversions across DSP models, Canvas renderer, and UI.
 */
export class AudioMath {
  static readonly MIN_PREAMP_DB = -24;
  static readonly MAX_PREAMP_DB = 12;

  static clamp(value: number, min: number, max: number): number {
    if (!Number.isFinite(value)) {
      return min;
    }
    return Math.min(max, Math.max(min, value));
  }

  static round(value: number, decimals = 2): number {
    const factor = Math.pow(10, decimals);
    return Math.round(value * factor) / factor;
  }

  static dbToLinear(db: number): number {
    return Math.pow(10, db / 20);
  }

  static linearToDb(linear: number): number {
    if (linear <= 1e-6) {
      return -120;
    }
    return 20 * Math.log10(linear);
  }

  /**
   * Maps Volume Booster UI percentage (0%..200%) to preamp dB (-24 dB..+12 dB).
   * 100% maps cleanly to 0 dB unity gain; 200% maps to +12 dB boost.
   */
  static volumePercentToPreampDb(percent: number): number {
    const clamped = AudioMath.clamp(percent, 0, 200);
    if (clamped <= 100) {
      return AudioMath.round(((clamped - 100) / 100) * 24, 2);
    }
    return AudioMath.round(((clamped - 100) / 100) * 12, 2);
  }

  /**
   * Inverse mapping from preamp dB (-24 dB..+12 dB) to Volume Booster percentage (0%..200%).
   */
  static preampDbToVolumePercent(preampDb: number): number {
    const clamped = AudioMath.clamp(preampDb, AudioMath.MIN_PREAMP_DB, AudioMath.MAX_PREAMP_DB);
    if (clamped <= 0) {
      return Math.round(100 + (clamped / 24) * 100);
    }
    return Math.round(100 + (clamped / 12) * 100);
  }

  static formatFrequency(frequencyHz: number): string {
    if (frequencyHz >= 1000) {
      const khz = frequencyHz / 1000;
      return Number.isInteger(khz) || khz >= 10 ? `${khz.toFixed(0)} kHz` : `${khz.toFixed(1)} kHz`;
    }
    return `${Math.round(frequencyHz)} Hz`;
  }

  static formatFrequencyShort(frequencyHz: number): string {
    if (frequencyHz >= 1000) {
      const khz = frequencyHz / 1000;
      return Number.isInteger(khz) ? `${khz}k` : `${khz.toFixed(1)}k`;
    }
    return `${Math.round(frequencyHz)}`;
  }

  static formatDb(db: number, decimals = 1): string {
    const normalized = Math.abs(db) < 0.05 ? 0 : db;
    const sign = normalized > 0 ? '+' : '';
    return `${sign}${normalized.toFixed(decimals)} dB`;
  }

  static formatBalance(balance: number): string {
    const pct = Math.round(AudioMath.clamp(balance, -1, 1) * 100);
    if (Math.abs(pct) <= 1) {
      return 'Center';
    }
    return pct < 0 ? `L ${Math.abs(pct)}%` : `R ${pct}%`;
  }
}
