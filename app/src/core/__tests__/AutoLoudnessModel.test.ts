import { describe, expect, it } from 'vitest';
import { AutoLoudnessModel } from '../models/AutoLoudnessModel';

describe('AutoLoudnessModel', () => {
  it('normalizes defaults and clamps strength to 0..1', () => {
    expect(AutoLoudnessModel.normalize()).toEqual({ enabled: false, strength: 0.55 });
    expect(AutoLoudnessModel.normalize({ enabled: true, strength: 1.8 })).toEqual({
      enabled: true,
      strength: 1,
    });
    expect(AutoLoudnessModel.normalize({ enabled: true, strength: -0.5 })).toEqual({
      enabled: true,
      strength: 0,
    });
  });

  it('computes 0 dB boosts when disabled or at/above 65% master volume', () => {
    expect(AutoLoudnessModel.computeBoostsDb(false, 0.85, 0.15)).toEqual({
      bassDb: 0,
      trebleDb: 0,
    });
    expect(AutoLoudnessModel.computeBoostsDb(true, 1.0, 0.65)).toEqual({
      bassDb: 0,
      trebleDb: 0,
    });
    expect(AutoLoudnessModel.computeBoostsDb(true, 1.0, 0.9)).toEqual({
      bassDb: 0,
      trebleDb: 0,
    });
  });

  it('matches the Rust Fletcher-Munson power law below 65% volume', () => {
    // At vol = 0.05 (clamped floor), norm = 1.0 -> factor = 1.0 * strength
    const atFloor = AutoLoudnessModel.computeBoostsDb(true, 1.0, 0.02);
    expect(atFloor.bassDb).toBeCloseTo(8.5, 2);
    expect(atFloor.trebleDb).toBeCloseTo(3.5, 2);

    // At vol = 0.35, norm = 0.5, factor = 0.5^1.25 * 0.55
    const expectedFactor = Math.pow(0.5, 1.25) * 0.55;
    const atMidLow = AutoLoudnessModel.computeBoostsDb(true, 0.55, 0.35);
    expect(atMidLow.bassDb).toBeCloseTo(8.5 * expectedFactor, 1);
    expect(atMidLow.trebleDb).toBeCloseTo(3.5 * expectedFactor, 1);
  });

  it('cycles strength presets cleanly between Soft, Med, and Deep', () => {
    expect(AutoLoudnessModel.getStrengthPreset(0.35).label).toBe('Soft');
    expect(AutoLoudnessModel.getStrengthPreset(0.55).label).toBe('Med');
    expect(AutoLoudnessModel.getStrengthPreset(0.85).label).toBe('Deep');

    expect(AutoLoudnessModel.cycleStrength(0.35)).toBe(0.55);
    expect(AutoLoudnessModel.cycleStrength(0.55)).toBe(0.85);
    expect(AutoLoudnessModel.cycleStrength(0.85)).toBe(0.35);
  });
});
