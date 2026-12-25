import { AudioMath } from './AudioMath';
import type { StereoStageDto } from './AudioTypes';

/**
 * Pure domain model for the Stereo Stage DSP module:
 * Mid/Side Stereo Width (0..1.5), Mono Bass Crossover (Off or 40..200 Hz),
 * and gentle Headphone Crossfeed (0..1).
 */
export class StereoStageModel {
  static readonly MIN_WIDTH = 0;
  static readonly MAX_WIDTH = 1.5;
  static readonly MIN_MONO_BASS_HZ = 40;
  static readonly MAX_MONO_BASS_HZ = 200;
  static readonly DEFAULT_MONO_BASS_HZ = 100;
  static readonly MIN_CROSSFEED = 0;
  static readonly MAX_CROSSFEED = 1.0;

  static readonly DEFAULTS: StereoStageDto = {
    enabled: false,
    width: 1.0,
    monoBassHz: 100,
    crossfeed: 0.0,
  };

  static normalize(dto?: Partial<StereoStageDto> | null): StereoStageDto {
    const rawWidth = Number.isFinite(dto?.width)
      ? (dto!.width as number)
      : StereoStageModel.DEFAULTS.width;
    const rawMonoHz = Number.isFinite(dto?.monoBassHz)
      ? (dto!.monoBassHz as number)
      : StereoStageModel.DEFAULTS.monoBassHz;
    const rawCrossfeed = Number.isFinite(dto?.crossfeed)
      ? (dto!.crossfeed as number)
      : StereoStageModel.DEFAULTS.crossfeed;

    const monoBassHz =
      rawMonoHz <= 0
        ? 0
        : Math.round(
            AudioMath.clamp(
              rawMonoHz,
              StereoStageModel.MIN_MONO_BASS_HZ,
              StereoStageModel.MAX_MONO_BASS_HZ,
            ),
          );

    return {
      enabled: Boolean(dto?.enabled ?? StereoStageModel.DEFAULTS.enabled),
      width: AudioMath.round(
        AudioMath.clamp(rawWidth, StereoStageModel.MIN_WIDTH, StereoStageModel.MAX_WIDTH),
        2,
      ),
      monoBassHz,
      crossfeed: AudioMath.round(
        AudioMath.clamp(rawCrossfeed, StereoStageModel.MIN_CROSSFEED, StereoStageModel.MAX_CROSSFEED),
        2,
      ),
    };
  }

  static patch(current: StereoStageDto, partial: Partial<StereoStageDto>): StereoStageDto {
    return StereoStageModel.normalize({ ...current, ...partial });
  }

  static formatWidthPercent(width: number): string {
    return `${Math.round(AudioMath.clamp(width, StereoStageModel.MIN_WIDTH, StereoStageModel.MAX_WIDTH) * 100)}%`;
  }

  static getWidthLabel(width: number): string {
    if (width <= 0.05) return 'Mono';
    if (width < 0.92) return 'Narrow';
    if (width <= 1.08) return 'Natural';
    return 'Wide';
  }

  static formatCrossfeedPercent(crossfeed: number): string {
    return `${Math.round(AudioMath.clamp(crossfeed, 0, 1) * 100)}%`;
  }
}
