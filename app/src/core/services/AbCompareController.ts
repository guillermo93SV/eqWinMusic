import type { DspStateDto } from '../models/AudioTypes';

export type CompareSlot = 'A' | 'B';

/**
 * Pure OOP controller managing instant A/B DSP state comparison without
 * losing unsaved edits in either slot.
 */
export class AbCompareController {
  private slotA: DspStateDto;
  private slotB: DspStateDto;
  private activeSlot: CompareSlot = 'A';

  constructor(initialState: DspStateDto) {
    this.slotA = structuredClone(initialState);
    this.slotB = structuredClone(initialState);
  }

  getActiveSlot(): CompareSlot {
    return this.activeSlot;
  }

  getActiveState(): DspStateDto {
    return structuredClone(this.activeSlot === 'A' ? this.slotA : this.slotB);
  }

  getSlotState(slot: CompareSlot): DspStateDto {
    return structuredClone(slot === 'A' ? this.slotA : this.slotB);
  }

  /** Syncs live edits into the active compare slot. */
  updateActive(dto: DspStateDto): void {
    const copy = structuredClone(dto);
    if (this.activeSlot === 'A') {
      this.slotA = copy;
    } else {
      this.slotB = copy;
    }
  }

  /** Resets both A and B slots to the same baseline (e.g. on initial bootstrap). */
  resetBoth(dto: DspStateDto): void {
    this.slotA = structuredClone(dto);
    this.slotB = structuredClone(dto);
    this.activeSlot = 'A';
  }

  /** Switches active slot and returns the newly active DspStateDto snapshot. */
  switchSlot(target?: CompareSlot): DspStateDto {
    const nextSlot: CompareSlot = target ?? (this.activeSlot === 'A' ? 'B' : 'A');
    this.activeSlot = nextSlot;
    return this.getActiveState();
  }

  /** Copies the active slot's full DSP state into the inactive slot. */
  copyActiveToOther(): void {
    if (this.activeSlot === 'A') {
      this.slotB = structuredClone(this.slotA);
    } else {
      this.slotA = structuredClone(this.slotB);
    }
  }

  /** Returns true when slot A and slot B differ in DSP sound settings. */
  hasDifference(): boolean {
    return AbCompareController.serializeComparable(this.slotA) !==
      AbCompareController.serializeComparable(this.slotB);
  }

  private static serializeComparable(dto: DspStateDto): string {
    return JSON.stringify({
      bypass: dto.bypass,
      preampDb: dto.preampDb,
      balance: dto.balance,
      limiterEnabled: dto.limiterEnabled,
      mode: dto.mode,
      bands: dto.bands,
      epicenter: dto.epicenter,
      inputLeveler: dto.inputLeveler,
      autoLoudness: dto.autoLoudness,
      stereoStage: dto.stereoStage,
    });
  }
}
