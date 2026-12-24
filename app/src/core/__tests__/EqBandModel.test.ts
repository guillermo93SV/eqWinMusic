import { describe, expect, it } from 'vitest';
import { EqBandModel } from '../models/EqBandModel';

describe('EqBandModel', () => {
  it('clamps frequency, gain, and Q factor within safe audio limits', () => {
    const band = new EqBandModel({
      id: 'b-clamp',
      filterType: 'peaking',
      frequencyHz: 50000,
      gainDb: 48,
      qFactor: 0.01,
      channelMask: 'both',
      enabled: true,
    });

    expect(band.frequencyHz).toBe(EqBandModel.MAX_FREQ_HZ);
    expect(band.gainDb).toBe(EqBandModel.MAX_GAIN_DB);
    expect(band.qFactor).toBe(EqBandModel.MIN_Q);

    const lowClamped = band.withFrequency(2).withGain(-99).withQ(100);
    expect(lowClamped.frequencyHz).toBe(EqBandModel.MIN_FREQ_HZ);
    expect(lowClamped.gainDb).toBe(EqBandModel.MIN_GAIN_DB);
    expect(lowClamped.qFactor).toBe(EqBandModel.MAX_Q);
  });

  it('guards against NaN and non-finite inputs', () => {
    const band = new EqBandModel({
      id: ' ',
      filterType: 'peaking',
      frequencyHz: Number.NaN,
      gainDb: Number.POSITIVE_INFINITY,
      qFactor: Number.NaN,
      channelMask: 'both',
      enabled: true,
    });

    expect(band.frequencyHz).toBe(EqBandModel.MIN_FREQ_HZ);
    expect(band.gainDb).toBe(EqBandModel.MIN_GAIN_DB);
    expect(band.qFactor).toBe(EqBandModel.MIN_Q);
    expect(band.id).toBeTruthy();
  });

  it('performs immutable updates, cloning, and DTO round-trip serialization', () => {
    const original = EqBandModel.createDefault('band-1', 1000, 'peaking');
    const modified = original
      .withGain(4.5)
      .withFrequency(2400)
      .withQ(2.2)
      .withFilterType('highShelf')
      .withChannelMask('left')
      .withEnabled(false);

    expect(original.gainDb).toBe(0);
    expect(original.frequencyHz).toBe(1000);
    expect(original.enabled).toBe(true);

    expect(modified.gainDb).toBe(4.5);
    expect(modified.frequencyHz).toBe(2400);
    expect(modified.qFactor).toBe(2.2);
    expect(modified.filterType).toBe('highShelf');
    expect(modified.channelMask).toBe('left');
    expect(modified.enabled).toBe(false);

    const cloned = modified.clone('band-2');
    expect(cloned.id).toBe('band-2');
    expect(cloned.toDto()).toEqual({
      id: 'band-2',
      filterType: 'highShelf',
      frequencyHz: 2400,
      gainDb: 4.5,
      qFactor: 2.2,
      channelMask: 'left',
      enabled: false,
    });
  });
});
