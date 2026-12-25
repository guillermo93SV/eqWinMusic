import { describe, expect, it } from 'vitest';
import { FrequencyResponseCalculator } from '../dsp/FrequencyResponseCalculator';
import { EqProfileModel } from '../models/EqProfileModel';
import { InputLevelerModel } from '../models/InputLevelerModel';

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

  it('clamps balance, preamp, and master limiter ceiling values cleanly', () => {
    const profile = EqProfileModel.createDefault('basic')
      .withBalance(5)
      .withPreampDb(50)
      .withLimiterCeilingDb(-30);

    expect(profile.balance).toBe(1);
    expect(profile.preampDb).toBe(12);
    expect(profile.limiterCeilingDb).toBe(-12);

    const raised = profile.withLimiterCeilingDb(5);
    expect(raised.limiterCeilingDb).toBe(-0.2);
    expect(raised.toDto().limiterCeilingDb).toBe(-0.2);
  });

  it('combines High-Pass and Low-Pass aux filters with 10-Band EQ and resets cleanly', () => {
    const calculator = new FrequencyResponseCalculator(48000);
    const base = EqProfileModel.createDefault('advanced');

    // Broad Shelf defaults when not yet added
    expect(base.getAuxPassFilter('low')).toMatchObject({
      id: EqProfileModel.AUX_LOW_BAND_ID,
      filterType: 'lowShelf',
      frequencyHz: 100,
      gainDb: 0,
      qFactor: 0.71,
      enabled: false,
    });
    expect(base.getAuxPassFilter('high')).toMatchObject({
      id: EqProfileModel.AUX_HIGH_BAND_ID,
      filterType: 'highShelf',
      frequencyHz: 8000,
      gainDb: 0,
      qFactor: 0.71,
      enabled: false,
    });

    // Cut mode: combine 10-band 1 kHz +6 dB boost with 80 Hz HPF and 2 kHz LPF
    const combined = base
      .updateBand(base.bands[5].id, (b) => b.withGain(6))
      .setAuxPassFilter('highPass', { enabled: true, frequencyHz: 80, qFactor: 0.707 })
      .setAuxPassFilter('lowPass', { enabled: true, frequencyHz: 2000, qFactor: 0.707 });

    const graphicBands = combined.bands.filter((b) => !b.id.startsWith('aux-'));
    expect(graphicBands).toHaveLength(10);
    expect(combined.bands).toHaveLength(12);

    const dtos = combined.bands.map((b) => b.toDto());
    // Subsonic roll-off well below 80 Hz HPF
    expect(calculator.evaluateCompositeMagnitudeDb(dtos, 20)).toBeLessThan(-18);
    // 1 kHz peaking boost preserved in passband
    expect(calculator.evaluateCompositeMagnitudeDb(dtos, 1000)).toBeGreaterThan(4);
    // Strong treble roll-off well above 2 kHz LPF
    expect(calculator.evaluateCompositeMagnitudeDb(dtos, 10000)).toBeLessThan(-24);

    // Flatten resets gains AND removes/disables aux pass filters
    const reset = combined.resetBands();
    expect(reset.bands).toHaveLength(10);
    expect(reset.getAuxPassFilter('low').enabled).toBe(false);
    expect(reset.getAuxPassFilter('high').enabled).toBe(false);
    expect(
      calculator.evaluateCompositeMagnitudeDb(
        reset.bands.map((b) => b.toDto()),
        10000,
      ),
    ).toBeCloseTo(0, 3);
  });

  it('lifts all bass uniformly with Low Shelf and all treble uniformly with High Shelf', () => {
    const calculator = new FrequencyResponseCalculator(48000);
    const base = EqProfileModel.createDefault('advanced');

    const lowShelfProfile = base.setAuxPassFilter('low', {
      enabled: true,
      gainDb: 6,
      frequencyHz: 100,
      qFactor: 0.71,
    });
    const lowDtos = lowShelfProfile.bands.map((b) => b.toDto());
    expect(calculator.evaluateCompositeMagnitudeDb(lowDtos, 20)).toBeGreaterThan(5.5);
    expect(calculator.evaluateCompositeMagnitudeDb(lowDtos, 60)).toBeGreaterThan(4.8);
    expect(Math.abs(calculator.evaluateCompositeMagnitudeDb(lowDtos, 2000))).toBeLessThan(0.15);
    expect(Math.abs(calculator.evaluateCompositeMagnitudeDb(lowDtos, 10000))).toBeLessThan(0.1);

    const highShelfProfile = base.setAuxPassFilter('high', {
      enabled: true,
      gainDb: 5,
      frequencyHz: 8000,
      qFactor: 0.71,
    });
    const highDtos = highShelfProfile.bands.map((b) => b.toDto());
    expect(calculator.evaluateCompositeMagnitudeDb(highDtos, 12000)).toBeGreaterThan(3.4);
    expect(calculator.evaluateCompositeMagnitudeDb(highDtos, 18000)).toBeGreaterThan(4.2);
    expect(Math.abs(calculator.evaluateCompositeMagnitudeDb(highDtos, 100))).toBeLessThan(0.1);

    const flattened = lowShelfProfile.resetBands();
    expect(flattened.getAuxPassFilter('low').gainDb).toBe(0);
    expect(flattened.getAuxPassFilter('low').enabled).toBe(false);
  });

  it('produces a smooth ripple-free 10-Band ISO curve and upgrades legacy Q=1.41 profiles', () => {
    const calculator = new FrequencyResponseCalculator(48000);
    let profile = EqProfileModel.createDefault('advanced');

    // Verify smooth Butterworth shelf + octave peaking template
    expect(profile.bands[0]).toMatchObject({ frequencyHz: 32, filterType: 'lowShelf', qFactor: 0.71 });
    expect(profile.bands[1]).toMatchObject({ frequencyHz: 64, filterType: 'peaking', qFactor: 0.92 });
    expect(profile.bands[9]).toMatchObject({
      frequencyHz: 16000,
      filterType: 'highShelf',
      qFactor: 0.71,
    });

    // Boost 32, 64, and 125 Hz all to +9 dB
    profile = profile
      .updateBand(profile.bands[0].id, (b) => b.withGain(9))
      .updateBand(profile.bands[1].id, (b) => b.withGain(9))
      .updateBand(profile.bands[2].id, (b) => b.withGain(9));

    const dtos = profile.bands.map((b) => b.toDto());
    const db22 = calculator.evaluateCompositeMagnitudeDb(dtos, 22);
    const db32 = calculator.evaluateCompositeMagnitudeDb(dtos, 32);
    const db45 = calculator.evaluateCompositeMagnitudeDb(dtos, 45);
    const db64 = calculator.evaluateCompositeMagnitudeDb(dtos, 64);
    const db90 = calculator.evaluateCompositeMagnitudeDb(dtos, 90);
    const db125 = calculator.evaluateCompositeMagnitudeDb(dtos, 125);

    // Rich sub-bass extension down to 22 Hz (no drop-off from narrow peaking at 32 Hz)
    expect(db22).toBeGreaterThan(8.0);
    // Minimal ripple/dip between adjacent boosted bands (< 1.8 dB)
    expect(Math.min(db32, db64) - db45).toBeLessThan(1.8);
    expect(Math.min(db64, db125) - db90).toBeLessThan(1.8);

    // Legacy Q=1.414 all-peaking 10-band DTO upgrades smoothly on fromDto()
    const legacyDto = {
      ...profile.toDto(),
      bands: EqProfileModel.ADVANCED_ISO_FREQUENCIES.map((freq, idx) => ({
        id: `legacy-${idx}`,
        filterType: 'peaking' as const,
        frequencyHz: freq,
        gainDb: idx === 0 ? 6 : 0,
        qFactor: 1.414,
        channelMask: 'both' as const,
        enabled: true,
      })),
    };
    const upgraded = EqProfileModel.fromDto(legacyDto);
    expect(upgraded.bands[0]).toMatchObject({ filterType: 'lowShelf', qFactor: 0.71, gainDb: 6 });
    expect(upgraded.bands[5]).toMatchObject({ filterType: 'peaking', qFactor: 0.92, gainDb: 0 });
    expect(upgraded.bands[9]).toMatchObject({ filterType: 'highShelf', qFactor: 0.71, gainDb: 0 });
  });

  it('encapsulates Epicenter clamping, serialization, mode preservation, and hydration defaults', () => {
    const base = EqProfileModel.createDefault('advanced');
    expect(base.epicenter).toEqual({
      enabled: false,
      intensity: 38,
      sweepHz: 42,
      wide: 1.0,
      pfmSubsonicHz: 28,
      levelerEnabled: true,
      outputCeilingDb: -3.0,
    });

    const clampedHigh = base.withEpicenter({
      enabled: true,
      intensity: 150,
      sweepHz: 120,
      wide: 5.0,
      pfmSubsonicHz: 80,
      levelerEnabled: false,
      outputCeilingDb: 8.0,
    });
    expect(clampedHigh.epicenter).toEqual({
      enabled: true,
      intensity: 100,
      sweepHz: 63,
      wide: 2.0,
      pfmSubsonicHz: 40,
      levelerEnabled: false,
      outputCeilingDb: 0,
    });

    const clampedLow = clampedHigh.withEpicenter({
      intensity: -20,
      sweepHz: 10,
      wide: 0.1,
      pfmSubsonicHz: 5,
      levelerEnabled: true,
      outputCeilingDb: -24,
    });
    expect(clampedLow.epicenter).toEqual({
      enabled: true,
      intensity: 0,
      sweepHz: 27,
      wide: 0.5,
      pfmSubsonicHz: 20,
      levelerEnabled: true,
      outputCeilingDb: -12,
    });

    // Preserved in toDto() and across mode switches
    const switched = clampedHigh.switchMode('basic');
    expect(switched.toDto().epicenter).toEqual(clampedHigh.epicenter);

    // Hydrating a legacy DTO without epicenter falls back safely to defaults
    const dtoWithoutEpicenter = base.toDto();
    delete dtoWithoutEpicenter.epicenter;
    const hydrated = EqProfileModel.fromDto(dtoWithoutEpicenter);
    expect(hydrated.epicenter).toEqual({
      enabled: false,
      intensity: 38,
      sweepHz: 42,
      wide: 1.0,
      pfmSubsonicHz: 28,
      levelerEnabled: true,
      outputCeilingDb: -3.0,
    });
  });

  it('normalizes InputLeveler settings, guards NaN/bounds, preserves across modes, and computes bidirectional meter geometry', () => {
    const base = EqProfileModel.createDefault('advanced');
    expect(base.inputLeveler).toEqual({
      enabled: false,
      targetDbfs: -14,
      maxBoostDb: 9,
      speed: 'normal',
    });

    const clampedHigh = base.withInputLeveler({
      enabled: true,
      targetDbfs: -2,
      maxBoostDb: 30,
      speed: 'fast',
    });
    expect(clampedHigh.inputLeveler).toEqual({
      enabled: true,
      targetDbfs: -10,
      maxBoostDb: 14,
      speed: 'fast',
    });

    const clampedLow = clampedHigh.withInputLeveler({
      targetDbfs: -40,
      maxBoostDb: -5,
      speed: 'gentle',
    });
    expect(clampedLow.inputLeveler).toEqual({
      enabled: true,
      targetDbfs: -20,
      maxBoostDb: 0,
      speed: 'gentle',
    });

    const nanSafe = InputLevelerModel.normalize({
      enabled: true,
      targetDbfs: Number.NaN,
      maxBoostDb: Number.POSITIVE_INFINITY,
      speed: 'invalid' as unknown as 'normal',
    });
    expect(nanSafe).toEqual({
      enabled: true,
      targetDbfs: -14,
      maxBoostDb: 9,
      speed: 'normal',
    });

    // Preserved across mode switch and DTO roundtrip
    const switched = clampedHigh.switchMode('basic');
    expect(switched.toDto().inputLeveler).toEqual(clampedHigh.inputLeveler);

    // Fallback when legacy DTO omits inputLeveler
    const legacyDto = base.toDto();
    delete legacyDto.inputLeveler;
    expect(EqProfileModel.fromDto(legacyDto).inputLeveler).toEqual(InputLevelerModel.DEFAULTS);

    // Bidirectional gain bar geometry
    const boostBar = InputLevelerModel.computeGainBarGeometry(6.5);
    expect(boostBar.direction).toBe('boost');
    expect(boostBar.leftPercent).toBe(boostBar.zeroPercent);
    expect(boostBar.widthPercent).toBeGreaterThan(20);

    const duckBar = InputLevelerModel.computeGainBarGeometry(-6);
    expect(duckBar.direction).toBe('duck');
    expect(duckBar.leftPercent).toBeLessThan(duckBar.zeroPercent);
    expect(duckBar.widthPercent).toBeGreaterThan(20);
  });
});
