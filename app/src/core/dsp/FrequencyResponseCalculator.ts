import type { EqBandDto, FilterType } from '../models/AudioTypes';

export interface BiquadCoefficients {
  readonly b0: number;
  readonly b1: number;
  readonly b2: number;
  readonly a0: number;
  readonly a1: number;
  readonly a2: number;
}

/**
 * Pure OOP RBJ Audio EQ Cookbook frequency response engine.
 * Computes exact digital biquad transfer function magnitude |H(e^{jw})| in dB
 * across logarithmic frequencies (20 Hz - 20 kHz) for individual bands and composite curves.
 */
export class FrequencyResponseCalculator {
  readonly sampleRate: number;

  constructor(sampleRate = 48000) {
    this.sampleRate = sampleRate > 0 ? sampleRate : 48000;
  }

  computeBiquadCoefficients(band: EqBandDto): BiquadCoefficients {
    const nyquist = this.sampleRate * 0.495;
    const freq = Math.min(Math.max(band.frequencyHz, 20), nyquist);
    const q = Math.max(band.qFactor, 0.1);
    const w0 = (2 * Math.PI * freq) / this.sampleRate;
    const cosW0 = Math.cos(w0);
    const sinW0 = Math.sin(w0);
    const alpha = sinW0 / (2 * q);
    const a = Math.pow(10, band.gainDb / 40);

    return this.buildCoefficientsForType(band.filterType, a, cosW0, alpha);
  }

  evaluateBandMagnitudeDb(band: EqBandDto, frequencyHz: number): number {
    if (!band.enabled) {
      return 0;
    }
    if (
      Math.abs(band.gainDb) < 1e-4 &&
      (band.filterType === 'peaking' ||
        band.filterType === 'lowShelf' ||
        band.filterType === 'highShelf')
    ) {
      return 0;
    }

    const coeffs = this.computeBiquadCoefficients(band);
    return this.evaluateCoefficientsDb(coeffs, frequencyHz);
  }

  evaluateCompositeMagnitudeDb(
    bands: readonly EqBandDto[],
    frequencyHz: number,
    channel?: 'left' | 'right',
  ): number {
    let totalDb = 0;
    for (const band of bands) {
      if (!band.enabled) {
        continue;
      }
      if (channel && band.channelMask !== 'both' && band.channelMask !== channel) {
        continue;
      }
      totalDb += this.evaluateBandMagnitudeDb(band, frequencyHz);
    }
    return totalDb;
  }

  generateLogFrequencies(points: number, minHz = 20, maxHz = 20000): number[] {
    const count = Math.max(2, Math.floor(points));
    const logMin = Math.log10(minHz);
    const logMax = Math.log10(maxHz);
    const step = (logMax - logMin) / (count - 1);
    const freqs: number[] = new Array(count);
    for (let i = 0; i < count; i++) {
      freqs[i] = Math.pow(10, logMin + step * i);
    }
    return freqs;
  }

  computeBandCurve(band: EqBandDto, frequencies: readonly number[]): number[] {
    if (!band.enabled) {
      return frequencies.map(() => 0);
    }
    const coeffs = this.computeBiquadCoefficients(band);
    return frequencies.map((freq) => this.evaluateCoefficientsDb(coeffs, freq));
  }

  computeCompositeCurve(
    bands: readonly EqBandDto[],
    frequencies: readonly number[],
    channel?: 'left' | 'right',
  ): number[] {
    const activeCoeffs = bands
      .filter((band) => {
        if (!band.enabled) return false;
        if (channel && band.channelMask !== 'both' && band.channelMask !== channel) {
          return false;
        }
        return true;
      })
      .map((band) => this.computeBiquadCoefficients(band));

    if (activeCoeffs.length === 0) {
      return frequencies.map(() => 0);
    }

    return frequencies.map((freq) => {
      let sumDb = 0;
      for (const coeffs of activeCoeffs) {
        sumDb += this.evaluateCoefficientsDb(coeffs, freq);
      }
      return sumDb;
    });
  }

  private evaluateCoefficientsDb(coeffs: BiquadCoefficients, frequencyHz: number): number {
    const w = (2 * Math.PI * frequencyHz) / this.sampleRate;
    const cosW = Math.cos(w);
    const sinW = Math.sin(w);
    const cos2W = Math.cos(2 * w);
    const sin2W = Math.sin(2 * w);

    const numRe = coeffs.b0 + coeffs.b1 * cosW + coeffs.b2 * cos2W;
    const numIm = -coeffs.b1 * sinW - coeffs.b2 * sin2W;
    const denRe = coeffs.a0 + coeffs.a1 * cosW + coeffs.a2 * cos2W;
    const denIm = -coeffs.a1 * sinW - coeffs.a2 * sin2W;

    const numMagSq = numRe * numRe + numIm * numIm;
    const denMagSq = denRe * denRe + denIm * denIm;

    if (denMagSq <= 1e-24) {
      return 0;
    }
    const magSq = Math.max(numMagSq / denMagSq, 1e-12);
    return 10 * Math.log10(magSq);
  }

  private buildCoefficientsForType(
    type: FilterType,
    a: number,
    cosW0: number,
    alpha: number,
  ): BiquadCoefficients {
    switch (type) {
      case 'peaking':
        return {
          b0: 1 + alpha * a,
          b1: -2 * cosW0,
          b2: 1 - alpha * a,
          a0: 1 + alpha / a,
          a1: -2 * cosW0,
          a2: 1 - alpha / a,
        };
      case 'lowShelf': {
        const twoSqrtAAlpha = 2 * Math.sqrt(a) * alpha;
        return {
          b0: a * (a + 1 - (a - 1) * cosW0 + twoSqrtAAlpha),
          b1: 2 * a * (a - 1 - (a + 1) * cosW0),
          b2: a * (a + 1 - (a - 1) * cosW0 - twoSqrtAAlpha),
          a0: a + 1 + (a - 1) * cosW0 + twoSqrtAAlpha,
          a1: -2 * (a - 1 + (a + 1) * cosW0),
          a2: a + 1 + (a - 1) * cosW0 - twoSqrtAAlpha,
        };
      }
      case 'highShelf': {
        const twoSqrtAAlpha = 2 * Math.sqrt(a) * alpha;
        return {
          b0: a * (a + 1 + (a - 1) * cosW0 + twoSqrtAAlpha),
          b1: -2 * a * (a - 1 + (a + 1) * cosW0),
          b2: a * (a + 1 + (a - 1) * cosW0 - twoSqrtAAlpha),
          a0: a + 1 - (a - 1) * cosW0 + twoSqrtAAlpha,
          a1: 2 * (a - 1 - (a + 1) * cosW0),
          a2: a + 1 - (a - 1) * cosW0 - twoSqrtAAlpha,
        };
      }
      case 'lowPass':
        return {
          b0: (1 - cosW0) / 2,
          b1: 1 - cosW0,
          b2: (1 - cosW0) / 2,
          a0: 1 + alpha,
          a1: -2 * cosW0,
          a2: 1 - alpha,
        };
      case 'highPass':
        return {
          b0: (1 + cosW0) / 2,
          b1: -(1 + cosW0),
          b2: (1 + cosW0) / 2,
          a0: 1 + alpha,
          a1: -2 * cosW0,
          a2: 1 - alpha,
        };
      case 'notch':
        return {
          b0: 1,
          b1: -2 * cosW0,
          b2: 1,
          a0: 1 + alpha,
          a1: -2 * cosW0,
          a2: 1 - alpha,
        };
      case 'bandPass':
        return {
          b0: alpha,
          b1: 0,
          b2: -alpha,
          a0: 1 + alpha,
          a1: -2 * cosW0,
          a2: 1 - alpha,
        };
      case 'allPass':
        return {
          b0: 1 - alpha,
          b1: -2 * cosW0,
          b2: 1 + alpha,
          a0: 1 + alpha,
          a1: -2 * cosW0,
          a2: 1 - alpha,
        };
    }
  }
}
