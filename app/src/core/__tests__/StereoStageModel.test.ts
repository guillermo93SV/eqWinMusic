import { describe, expect, it } from 'vitest';
import { StereoStageModel } from '../models/StereoStageModel';

describe('StereoStageModel', () => {
  it('normalizes defaults and clamps width, monoBassHz, and crossfeed accurately', () => {
    expect(StereoStageModel.normalize()).toEqual({
      enabled: false,
      width: 1.0,
      monoBassHz: 100,
      crossfeed: 0.0,
    });

    expect(
      StereoStageModel.normalize({
        enabled: true,
        width: 2.2,
        monoBassHz: 260,
        crossfeed: 1.5,
      }),
    ).toEqual({
      enabled: true,
      width: 1.5,
      monoBassHz: 200,
      crossfeed: 1.0,
    });

    // monoBassHz <= 0 represents Off; positive values below 40 clamp to 40 Hz
    expect(StereoStageModel.normalize({ monoBassHz: 0 }).monoBassHz).toBe(0);
    expect(StereoStageModel.normalize({ monoBassHz: -10 }).monoBassHz).toBe(0);
    expect(StereoStageModel.normalize({ monoBassHz: 22 }).monoBassHz).toBe(40);
  });

  it('patches fields immutably and formats width labels cleanly', () => {
    const base = StereoStageModel.normalize();
    const patched = StereoStageModel.patch(base, { enabled: true, width: 1.25, crossfeed: 0.3 });

    expect(base.enabled).toBe(false);
    expect(patched).toEqual({
      enabled: true,
      width: 1.25,
      monoBassHz: 100,
      crossfeed: 0.3,
    });

    expect(StereoStageModel.formatWidthPercent(1.25)).toBe('125%');
    expect(StereoStageModel.getWidthLabel(0)).toBe('Mono');
    expect(StereoStageModel.getWidthLabel(0.7)).toBe('Narrow');
    expect(StereoStageModel.getWidthLabel(1.0)).toBe('Natural');
    expect(StereoStageModel.getWidthLabel(1.3)).toBe('Wide');
  });
});
