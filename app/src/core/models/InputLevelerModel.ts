import { AudioMath } from './AudioMath';
import type { InputLevelerDto, LevelerSpeed } from './AudioTypes';

const VALID_SPEEDS: ReadonlySet<LevelerSpeed> = new Set(['gentle', 'normal', 'fast']);

export interface GainBarGeometry {
  readonly zeroPercent: number;
  readonly leftPercent: number;
  readonly widthPercent: number;
  readonly direction: 'boost' | 'duck' | 'neutral';
}

/**
 * Pure value-object helper encapsulating Input Auto-Leveler defaults,
 * strict parameter clamping, NaN guards, and bidirectional gain-bar geometry.
 */
export class InputLevelerModel {
  static readonly MIN_TARGET_DBFS = -20;
  static readonly MAX_TARGET_DBFS = -10;
  static readonly MIN_MAX_BOOST_DB = 0;
  static readonly MAX_MAX_BOOST_DB = 14;
  static readonly METER_MIN_GAIN_DB = -12;
  static readonly METER_MAX_GAIN_DB = 14;

  static readonly DEFAULTS: Readonly<InputLevelerDto> = {
    enabled: false,
    targetDbfs: -14,
    maxBoostDb: 9,
    speed: 'normal',
  };

  static normalize(dto?: Partial<InputLevelerDto> | null): InputLevelerDto {
    const src = dto ?? {};
    const rawTarget =
      typeof src.targetDbfs === 'number' && Number.isFinite(src.targetDbfs)
        ? src.targetDbfs
        : InputLevelerModel.DEFAULTS.targetDbfs;
    const rawBoost =
      typeof src.maxBoostDb === 'number' && Number.isFinite(src.maxBoostDb)
        ? src.maxBoostDb
        : InputLevelerModel.DEFAULTS.maxBoostDb;
    const speed: LevelerSpeed =
      src.speed && VALID_SPEEDS.has(src.speed) ? src.speed : InputLevelerModel.DEFAULTS.speed;

    return {
      enabled: Boolean(src.enabled ?? InputLevelerModel.DEFAULTS.enabled),
      targetDbfs: AudioMath.round(
        AudioMath.clamp(
          rawTarget,
          InputLevelerModel.MIN_TARGET_DBFS,
          InputLevelerModel.MAX_TARGET_DBFS,
        ),
        1,
      ),
      maxBoostDb: AudioMath.round(
        AudioMath.clamp(
          rawBoost,
          InputLevelerModel.MIN_MAX_BOOST_DB,
          InputLevelerModel.MAX_MAX_BOOST_DB,
        ),
        1,
      ),
      speed,
    };
  }

  static patch(current: InputLevelerDto, patch: Partial<InputLevelerDto>): InputLevelerDto {
    return InputLevelerModel.normalize({ ...current, ...patch });
  }

  /**
   * Computes center-zero bar geometry on the [-12 dB .. 0 dB .. +14 dB] scale.
   */
  static computeGainBarGeometry(gainDb: number): GainBarGeometry {
    const minDb = InputLevelerModel.METER_MIN_GAIN_DB;
    const maxDb = InputLevelerModel.METER_MAX_GAIN_DB;
    const span = maxDb - minDb;
    const zeroPercent = ((0 - minDb) / span) * 100;

    if (!Number.isFinite(gainDb) || Math.abs(gainDb) < 0.05) {
      return {
        zeroPercent: AudioMath.round(zeroPercent, 2),
        leftPercent: AudioMath.round(zeroPercent, 2),
        widthPercent: 0,
        direction: 'neutral',
      };
    }

    const clamped = AudioMath.clamp(gainDb, minDb, maxDb);
    const valPercent = ((clamped - minDb) / span) * 100;

    if (clamped > 0) {
      return {
        zeroPercent: AudioMath.round(zeroPercent, 2),
        leftPercent: AudioMath.round(zeroPercent, 2),
        widthPercent: AudioMath.round(valPercent - zeroPercent, 2),
        direction: 'boost',
      };
    }

    return {
      zeroPercent: AudioMath.round(zeroPercent, 2),
      leftPercent: AudioMath.round(valPercent, 2),
      widthPercent: AudioMath.round(zeroPercent - valPercent, 2),
      direction: 'duck',
    };
  }
}
