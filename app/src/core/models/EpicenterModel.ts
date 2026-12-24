import { AudioMath } from './AudioMath';
import type { EpicenterDto } from './AudioTypes';

/**
 * Pure value-object helper encapsulating Purist Epicenter Sub-Harmonic Bass
 * defaults, output leveler ceiling bounds, clamping, and immutable patching.
 */
export class EpicenterModel {
  static readonly MIN_INTENSITY = 0;
  static readonly MAX_INTENSITY = 100;
  static readonly MIN_SWEEP_HZ = 27;
  static readonly MAX_SWEEP_HZ = 63;
  static readonly MIN_WIDE = 0.5;
  static readonly MAX_WIDE = 2.0;
  static readonly MIN_PFM_HZ = 20;
  static readonly MAX_PFM_HZ = 40;
  static readonly MIN_CEILING_DB = -12;
  static readonly MAX_CEILING_DB = 0;

  static readonly DEFAULTS: Readonly<Required<EpicenterDto>> = {
    enabled: false,
    intensity: 38,
    sweepHz: 42,
    wide: 1.0,
    pfmSubsonicHz: 28,
    levelerEnabled: true,
    outputCeilingDb: -3.0,
  };

  static normalize(dto?: Partial<EpicenterDto> | null): Required<EpicenterDto> {
    const src = dto ?? {};
    return {
      enabled: Boolean(src.enabled ?? EpicenterModel.DEFAULTS.enabled),
      intensity: Math.round(
        AudioMath.clamp(
          src.intensity ?? EpicenterModel.DEFAULTS.intensity,
          EpicenterModel.MIN_INTENSITY,
          EpicenterModel.MAX_INTENSITY,
        ),
      ),
      sweepHz: AudioMath.round(
        AudioMath.clamp(
          src.sweepHz ?? EpicenterModel.DEFAULTS.sweepHz,
          EpicenterModel.MIN_SWEEP_HZ,
          EpicenterModel.MAX_SWEEP_HZ,
        ),
        1,
      ),
      wide: AudioMath.round(
        AudioMath.clamp(
          src.wide ?? EpicenterModel.DEFAULTS.wide,
          EpicenterModel.MIN_WIDE,
          EpicenterModel.MAX_WIDE,
        ),
        2,
      ),
      pfmSubsonicHz: AudioMath.round(
        AudioMath.clamp(
          src.pfmSubsonicHz ?? EpicenterModel.DEFAULTS.pfmSubsonicHz,
          EpicenterModel.MIN_PFM_HZ,
          EpicenterModel.MAX_PFM_HZ,
        ),
        1,
      ),
      levelerEnabled: Boolean(src.levelerEnabled ?? EpicenterModel.DEFAULTS.levelerEnabled),
      outputCeilingDb: AudioMath.round(
        AudioMath.clamp(
          src.outputCeilingDb ?? EpicenterModel.DEFAULTS.outputCeilingDb,
          EpicenterModel.MIN_CEILING_DB,
          EpicenterModel.MAX_CEILING_DB,
        ),
        1,
      ),
    };
  }

  static patch(current: EpicenterDto, patch: Partial<EpicenterDto>): Required<EpicenterDto> {
    return EpicenterModel.normalize({ ...current, ...patch });
  }
}
