import { describe, expect, it } from 'vitest';
import { FrequencyResponseCalculator } from '../dsp/FrequencyResponseCalculator';
import { EqProfileModel } from '../models/EqProfileModel';

describe('EqProfileModel', () => {
  it('initializes Basic, Advanced (10-band ISO), and Expert default modes correctly', () => {
    const basic = EqProfileModel.createDefault('basic');
    expect(basic.bands).toHaveLength(3);
    expect(basic.bands.map((b) => b.frequencyHz)).toEqual([100, 1000, 8000]);
    expect(basic.bands.map((b) => b.filterType)).toEqual(['lowShelf', 'peaking', 'highShelf']);

    const advanced = EqProfileModel.createDefault('advanced');
    expect(advanced.bands).toHaveLength(10);
    expect(advanced.bands.map((b) => b.frequencyHz)).toEqual([
      32, 64, 125, 250, 500, 1000, 2000, 4000, 8000, 16000,
    ]);

    const expert = EqProfileModel.createDefault('expert');
    expect(expert.bands.length).toBeGreaterThanOrEqual(3);
  });

  it('preserves tonal response when switching between modes', () => {
    const calculator = new FrequencyResponseCalculator();
    let basic = EqProfileModel.createDefault('basic');
    basic = basic.updateBand('basic-bass', (b) => b.withGain(6));

    const advanced = basic.switchMode('advanced', calculator);
    expect(advanced.mode).toBe('advanced');
    expect(advanced.bands).toHaveLength(10);
    // Low frequencies should inherit noticeable positive boost from 100 Hz LowShelf
    expect(advanced.bands[0].gainDb).toBeGreaterThan(3);
    expect(advanced.bands[1].gainDb).toBeGreaterThan(3);
    // High frequencies should remain near flat
    expect(Math.abs(advanced.bands[9].gainDb)).toBeLessThan(0.5);

    const expert = advanced.switchMode('expert', calculator);
    expect(expert.mode).toBe('expert');
    expect(expert.bands).toHaveLength(10);
  });

  it('enforces max 32 bands and minimum 1 band in Expert mode', () => {
    let profile = EqProfileModel.createDefault('expert');
    for (let i = 0; i < 40; i++) {
      profile = profile.addBand({ id: `extra-${i}`, frequencyHz: 100 + i * 200 });
    }
    expect(profile.bands).toHaveLength(EqProfileModel.MAX_EXPERT_BANDS);

    while (profile.bands.length > 1) {
      profile = profile.removeBand(profile.bands[0].id);
    }
    expect(profile.bands).toHaveLength(1);

    // Attempting to remove the last band is a safe no-op
    const afterLastRemove = profile.removeBand(profile.bands[0].id);
    expect(afterLastRemove.bands).toHaveLength(1);
  });

  it('computes accurate negative auto-preamp headroom for boosted curves', () => {
    const calculator = new FrequencyResponseCalculator();
    const flat = EqProfileModel.createDefault('advanced');
    expect(flat.calculateAutoPreampDb(calculator)).toBe(0);

    const boosted = flat.updateBand(flat.bands[5].id, (b) => b.withGain(6));
    const suggested = boosted.calculateAutoPreampDb(calculator);
    expect(suggested).toBeLessThanOrEqual(-5.8);
    expect(suggested).toBeGreaterThanOrEqual(-6.2);
  });

  it('clamps balance and preamp values cleanly', () => {
    const profile = EqProfileModel.createDefault('basic')
      .withBalance(5)
      .withPreampDb(50);

    expect(profile.balance).toBe(1);
    expect(profile.preampDb).toBe(12);
  });
});
