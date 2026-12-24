import { describe, expect, it } from 'vitest';
import { OutputMeterMath } from '../dsp/OutputMeterMath';

describe('OutputMeterMath', () => {
  it('converts linear peak levels to clamped dBFS (-60 .. 0 dBFS)', () => {
    expect(OutputMeterMath.linearPeakToDbfs(1.0)).toBe(0);
    expect(OutputMeterMath.linearPeakToDbfs(1.5)).toBe(0);
    expect(OutputMeterMath.linearPeakToDbfs(0.5)).toBeCloseTo(-6.02, 1);
    expect(OutputMeterMath.linearPeakToDbfs(0.25)).toBeCloseTo(-12.04, 1);
    expect(OutputMeterMath.linearPeakToDbfs(0)).toBe(-60);
    expect(OutputMeterMath.linearPeakToDbfs(-0.5)).toBe(-60);
    expect(OutputMeterMath.linearPeakToDbfs(Number.NaN)).toBe(-60);
  });

  it('maps dBFS onto perceptual studio meter percentages (-48 .. 0 dBFS)', () => {
    expect(OutputMeterMath.dbfsToMeterPercent(-60)).toBe(0);
    expect(OutputMeterMath.dbfsToMeterPercent(-48)).toBe(0);
    expect(OutputMeterMath.dbfsToMeterPercent(-24)).toBe(50);
    expect(OutputMeterMath.dbfsToMeterPercent(-12)).toBe(75);
    expect(OutputMeterMath.dbfsToMeterPercent(-6)).toBe(87.5);
    expect(OutputMeterMath.dbfsToMeterPercent(-3)).toBe(93.75);
    expect(OutputMeterMath.dbfsToMeterPercent(0)).toBe(100);
    expect(OutputMeterMath.dbfsToMeterPercent(3)).toBe(100);
  });

  it('detects clipping at or above -0.4 dBFS', () => {
    expect(OutputMeterMath.isClippingDbfs(0)).toBe(true);
    expect(OutputMeterMath.isClippingDbfs(-0.4)).toBe(true);
    expect(OutputMeterMath.isClippingDbfs(-0.41)).toBe(false);
    expect(OutputMeterMath.isClippingDbfs(-6.0)).toBe(false);
    expect(OutputMeterMath.isClippingDbfs(Number.NaN)).toBe(false);
  });

  it('scales limiter gain reduction (0 .. 12 dB) into meter percent and formats dBFS', () => {
    expect(OutputMeterMath.gainReductionToPercent(0)).toBe(0);
    expect(OutputMeterMath.gainReductionToPercent(-3)).toBe(25);
    expect(OutputMeterMath.gainReductionToPercent(-6)).toBe(50);
    expect(OutputMeterMath.gainReductionToPercent(-12)).toBe(100);
    expect(OutputMeterMath.gainReductionToPercent(-18)).toBe(100);

    expect(OutputMeterMath.formatDbfs(-60)).toBe('-∞ dBFS');
    expect(OutputMeterMath.formatDbfs(-6.25)).toBe('-6.3 dBFS');
  });
});
