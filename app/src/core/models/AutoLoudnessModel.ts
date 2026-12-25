import { AudioMath } from './AudioMath';
import type { AutoLoudnessDto } from './AudioTypes';

export interface LoudnessBoostsDb {
  readonly bassDb: number;
  readonly trebleDb: number;
}

export type LoudnessStrengthPreset = 'soft' | 'med' | 'deep';

/**
 * Pure domain model for Fletcher-Munson Equal-Loudness Compensation.
 * Mirrors the exact Rust DSP loudness law so UI readouts match audible boosts 1:1.
 */
export class AutoLoudnessModel {
  static readonly MIN_STRENGTH = 0;
  static readonly MAX_STRENGTH = 1;
  static readonly REFERENCE_VOLUME = 0.65;
  static readonly MIN_VOLUME_CLAMP = 0.05;
  static readonly MAX_BASS_DB = 8.5;
  static readonly MAX_TREBLE_DB = 3.5;

  static readonly DEFAULTS: AutoLoudnessDto = {
    enabled: false,
    strength: 0.55,
  };

  static readonly STRENGTH_PRESETS: readonly {
    readonly id: LoudnessStrengthPreset;
    readonly label: string;
    readonly value: number;
  }[] = [
    { id: 'soft', label: 'Soft', value: 0.35 },
    { id: 'med', label: 'Med', value: 0.55 },
    { id: 'deep', label: 'Deep', value: 0.85 },
  ];

  static normalize(dto?: Partial<AutoLoudnessDto> | null): AutoLoudnessDto {
    const rawStrength = Number.isFinite(dto?.strength)
      ? (dto!.strength as number)
      : AutoLoudnessModel.DEFAULTS.strength;
    return {
      enabled: Boolean(dto?.enabled ?? AutoLoudnessModel.DEFAULTS.enabled),
      strength: AudioMath.round(
        AudioMath.clamp(rawStrength, AutoLoudnessModel.MIN_STRENGTH, AutoLoudnessModel.MAX_STRENGTH),
        2,
      ),
    };
  }

  static patch(current: AutoLoudnessDto, partial: Partial<AutoLoudnessDto>): AutoLoudnessDto {
    return AutoLoudnessModel.normalize({ ...current, ...partial });
  }

  static computeBoostsDb(
    enabled: boolean,
    strength: number,
    masterVolume: number,
  ): LoudnessBoostsDb {
    if (!enabled || !Number.isFinite(masterVolume) || masterVolume >= AutoLoudnessModel.REFERENCE_VOLUME) {
      return { bassDb: 0, trebleDb: 0 };
    }

    const clampedStrength = AudioMath.clamp(
      Number.isFinite(strength) ? strength : AutoLoudnessModel.DEFAULTS.strength,
      AutoLoudnessModel.MIN_STRENGTH,
      AutoLoudnessModel.MAX_STRENGTH,
    );
    const clampedVol = AudioMath.clamp(
      masterVolume,
      AutoLoudnessModel.MIN_VOLUME_CLAMP,
      AutoLoudnessModel.REFERENCE_VOLUME,
    );
    const norm = (AutoLoudnessModel.REFERENCE_VOLUME - clampedVol) / 0.6;
    const factor = Math.pow(norm, 1.25) * clampedStrength;

    return {
      bassDb: AudioMath.round(AutoLoudnessModel.MAX_BASS_DB * factor, 2),
      trebleDb: AudioMath.round(AutoLoudnessModel.MAX_TREBLE_DB * factor, 2),
    };
  }

  static getStrengthPreset(strength: number): { id: LoudnessStrengthPreset; label: string } {
    if (strength <= 0.44) return { id: 'soft', label: 'Soft' };
    if (strength <= 0.72) return { id: 'med', label: 'Med' };
    return { id: 'deep', label: 'Deep' };
  }

  static cycleStrength(strength: number): number {
    const current = AutoLoudnessModel.getStrengthPreset(strength).id;
    if (current === 'soft') return 0.55;
    if (current === 'med') return 0.85;
    return 0.35;
  }
}
