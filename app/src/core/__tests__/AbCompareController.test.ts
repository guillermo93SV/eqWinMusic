import { describe, expect, it } from 'vitest';
import { EqProfileModel } from '../models/EqProfileModel';
import { AbCompareController } from '../services/AbCompareController';

describe('AbCompareController', () => {
  it('tracks independent A and B slots, detects differences, and copies active to other', () => {
    const initial = EqProfileModel.createDefault('advanced');
    const controller = new AbCompareController(initial.toDto());

    expect(controller.getActiveSlot()).toBe('A');
    expect(controller.hasDifference()).toBe(false);

    // Edit slot A
    const editedA = initial.withPreampDb(-3.5).withStereoStage({ enabled: true, width: 1.2 });
    controller.updateActive(editedA.toDto());
    expect(controller.hasDifference()).toBe(true);

    // Switch to slot B -> restores original baseline
    const restoredB = controller.switchSlot('B');
    expect(controller.getActiveSlot()).toBe('B');
    expect(restoredB.preampDb).toBe(0);
    expect(restoredB.stereoStage?.enabled).toBe(false);

    // Switch back to A -> preserves slot A edits
    const restoredA = controller.switchSlot('A');
    expect(restoredA.preampDb).toBe(-3.5);
    expect(restoredA.stereoStage?.enabled).toBe(true);
    expect(restoredA.stereoStage?.width).toBe(1.2);

    // Copy A -> B eliminates difference
    controller.copyActiveToOther();
    expect(controller.hasDifference()).toBe(false);
    expect(controller.getSlotState('B').preampDb).toBe(-3.5);
  });
});
