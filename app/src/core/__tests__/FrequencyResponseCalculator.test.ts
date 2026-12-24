import { describe, expect, it } from 'vitest';
import { FrequencyResponseCalculator } from '../dsp/FrequencyResponseCalculator';
import type { EqBandDto } from '../models/AudioTypes';

describe('FrequencyResponseCalculator', () => {
  const calc = new FrequencyResponseCalculator(48000);

  it('computes exact peaking boost/cut at center frequency and near 0 dB far away', () => {
    const peakBoost: EqBandDto = {
      id: 'pk-1k',
      filterType: 'peaking',
      frequencyHz: 1000,
      gainDb: 6,
      qFactor: 1.414,
      channelMask: 'both',
      enabled: true,
    };

    expect(calc.evaluateBandMagnitudeDb(peakBoost, 1000)).toBeCloseTo(6.0, 2);
    expect(calc.evaluateBandMagnitudeDb(peakBoost, 40)).toBeCloseTo(0, 1);
    expect(calc.evaluateBandMagnitudeDb(peakBoost, 16000)).toBeCloseTo(0, 1);

    const peakCut: EqBandDto = { ...peakBoost, gainDb: -9 };
    expect(calc.evaluateBandMagnitudeDb(peakCut, 1000)).toBeCloseTo(-9.0, 2);
  });

  it('computes lowShelf and highShelf asymmetric responses accurately', () => {
    const lowShelf: EqBandDto = {
      id: 'ls-100',
      filterType: 'lowShelf',
      frequencyHz: 100,
      gainDb: 6,
      qFactor: 0.707,
      channelMask: 'both',
      enabled: true,
    };
    expect(calc.evaluateBandMagnitudeDb(lowShelf, 20)).toBeGreaterThan(5.5);
    expect(calc.evaluateBandMagnitudeDb(lowShelf, 100)).toBeCloseTo(3.0, 1);
    expect(Math.abs(calc.evaluateBandMagnitudeDb(lowShelf, 10000))).toBeLessThan(0.1);

    const highShelf: EqBandDto = {
      id: 'hs-8k',
      filterType: 'highShelf',
      frequencyHz: 8000,
      gainDb: 6,
      qFactor: 0.707,
      channelMask: 'both',
      enabled: true,
    };
    expect(Math.abs(calc.evaluateBandMagnitudeDb(highShelf, 100))).toBeLessThan(0.1);
    expect(calc.evaluateBandMagnitudeDb(highShelf, 18000)).toBeGreaterThan(4.5);
  });

  it('computes lowPass, highPass, notch, and allPass transfer functions properly', () => {
    const lp: EqBandDto = {
      id: 'lp-1k',
      filterType: 'lowPass',
      frequencyHz: 1000,
      gainDb: 0,
      qFactor: 0.707,
      channelMask: 'both',
      enabled: true,
    };
    expect(calc.evaluateBandMagnitudeDb(lp, 100)).toBeCloseTo(0, 1);
    expect(calc.evaluateBandMagnitudeDb(lp, 1000)).toBeCloseTo(-3.01, 1);
    expect(calc.evaluateBandMagnitudeDb(lp, 4000)).toBeLessThan(-20);

    const hp: EqBandDto = { ...lp, id: 'hp-1k', filterType: 'highPass' };
    expect(calc.evaluateBandMagnitudeDb(hp, 1000)).toBeCloseTo(-3.01, 1);
    expect(calc.evaluateBandMagnitudeDb(hp, 100)).toBeLessThan(-30);

    const notch: EqBandDto = { ...lp, id: 'notch-1k', filterType: 'notch', qFactor: 4 };
    expect(calc.evaluateBandMagnitudeDb(notch, 1000)).toBeLessThan(-40);
    expect(calc.evaluateBandMagnitudeDb(notch, 100)).toBeCloseTo(0, 1);

    const allPass: EqBandDto = { ...lp, id: 'ap-1k', filterType: 'allPass', qFactor: 1.0 };
    expect(calc.evaluateBandMagnitudeDb(allPass, 100)).toBeCloseTo(0, 3);
    expect(calc.evaluateBandMagnitudeDb(allPass, 1000)).toBeCloseTo(0, 3);
    expect(calc.evaluateBandMagnitudeDb(allPass, 10000)).toBeCloseTo(0, 3);
  });

  it('respects disabled bands and channel masks in composite curve calculation', () => {
    const bands: EqBandDto[] = [
      {
        id: 'left-only',
        filterType: 'peaking',
        frequencyHz: 1000,
        gainDb: 6,
        qFactor: 1.4,
        channelMask: 'left',
        enabled: true,
      },
      {
        id: 'disabled-band',
        filterType: 'peaking',
        frequencyHz: 1000,
        gainDb: 12,
        qFactor: 1.4,
        channelMask: 'both',
        enabled: false,
      },
    ];

    expect(calc.evaluateCompositeMagnitudeDb(bands, 1000, 'left')).toBeCloseTo(6, 2);
    expect(calc.evaluateCompositeMagnitudeDb(bands, 1000, 'right')).toBeCloseTo(0, 2);
  });

  it('generates logarithmically spaced frequencies between 20 Hz and 20 kHz', () => {
    const freqs = calc.generateLogFrequencies(5, 20, 20000);
    expect(freqs).toHaveLength(5);
    expect(freqs[0]).toBeCloseTo(20, 4);
    expect(freqs[freqs.length - 1]).toBeCloseTo(20000, 2);
    // Geometric ratio between adjacent points should be constant
    const ratio0 = freqs[1] / freqs[0];
    const ratio1 = freqs[2] / freqs[1];
    expect(ratio0).toBeCloseTo(ratio1, 4);
  });
});
