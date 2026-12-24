import type { FrequencyResponseCalculator } from '../dsp/FrequencyResponseCalculator';
import type { EqBandDto } from '../models/AudioTypes';

/**
 * Generates smooth, musically-weighted 64-bin real-time spectrum levels
 * shaped by the active EQ curve so the visualizer stays organic and responsive
 * when previewing outside Tauri or awaiting live telemetry frames.
 */
export class SpectrumSimulator {
  private readonly bins: Float32Array;
  private readonly frequencies: number[];
  private phase = 0;

  constructor(binCount = 64, calculator?: FrequencyResponseCalculator) {
    this.bins = new Float32Array(binCount);
    this.frequencies = calculator
      ? calculator.generateLogFrequencies(binCount, 24, 19000)
      : this.buildLogBins(binCount);
  }

  sample(
    deltaSec: number,
    bands: readonly EqBandDto[],
    bypass: boolean,
    calculator: FrequencyResponseCalculator,
  ): Float32Array {
    this.phase += Math.min(Math.max(deltaSec, 0.008), 0.05) * 3.1;

    const count = this.bins.length;
    for (let i = 0; i < count; i++) {
      const norm = i / (count - 1);
      // Pink-noise-like musical tilt: fuller bass/mids, natural air roll-off
      const baseContour = 0.42 * Math.exp(-Math.pow((norm - 0.24) / 0.34, 2)) + 0.14 * (1 - norm);
      const waveA = Math.sin(this.phase * 1.4 + i * 0.33) * 0.11;
      const waveB = Math.sin(this.phase * 2.7 - i * 0.61) * 0.07;
      const pulse = Math.max(0, Math.sin(this.phase * 0.85)) * 0.12 * Math.exp(-norm * 3.5);

      let target = Math.max(0.03, baseContour + waveA + waveB + pulse);

      if (!bypass) {
        const gainDb = calculator.evaluateCompositeMagnitudeDb(bands, this.frequencies[i]);
        const eqScale = Math.pow(10, Math.max(-18, Math.min(18, gainDb)) / 36);
        target = Math.min(0.96, target * eqScale);
      } else {
        target *= 0.45;
      }

      // Smooth attack/release ballistics
      const smoothing = target > this.bins[i] ? 0.32 : 0.14;
      this.bins[i] += (target - this.bins[i]) * smoothing;
    }

    return this.bins;
  }

  private buildLogBins(count: number): number[] {
    const minLog = Math.log10(24);
    const maxLog = Math.log10(19000);
    const step = (maxLog - minLog) / (count - 1);
    return Array.from({ length: count }, (_, i) => Math.pow(10, minLog + i * step));
  }
}
