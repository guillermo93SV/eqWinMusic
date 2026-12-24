import { AudioMath } from './AudioMath';
import type { ChannelMask, EqBandDto, FilterType } from './AudioTypes';

const VALID_FILTER_TYPES: ReadonlySet<FilterType> = new Set([
  'peaking',
  'lowShelf',
  'highShelf',
  'lowPass',
  'highPass',
  'notch',
  'bandPass',
  'allPass',
]);

const VALID_CHANNEL_MASKS: ReadonlySet<ChannelMask> = new Set(['both', 'left', 'right']);

/**
 * Immutable domain model encapsulating a single equalizer filter band
 * with strict parameter clamping, cloning, and DTO serialization.
 */
export class EqBandModel {
  static readonly MIN_FREQ_HZ = 20;
  static readonly MAX_FREQ_HZ = 20000;
  static readonly MIN_GAIN_DB = -24;
  static readonly MAX_GAIN_DB = 24;
  static readonly MIN_Q = 0.1;
  static readonly MAX_Q = 18;

  readonly id: string;
  readonly filterType: FilterType;
  readonly frequencyHz: number;
  readonly gainDb: number;
  readonly qFactor: number;
  readonly channelMask: ChannelMask;
  readonly enabled: boolean;

  constructor(dto: EqBandDto) {
    this.id = dto.id.trim() || `band-${Math.round(dto.frequencyHz)}`;
    this.filterType = VALID_FILTER_TYPES.has(dto.filterType) ? dto.filterType : 'peaking';
    this.frequencyHz = AudioMath.round(
      AudioMath.clamp(dto.frequencyHz, EqBandModel.MIN_FREQ_HZ, EqBandModel.MAX_FREQ_HZ),
      1,
    );
    this.gainDb = AudioMath.round(
      AudioMath.clamp(dto.gainDb, EqBandModel.MIN_GAIN_DB, EqBandModel.MAX_GAIN_DB),
      2,
    );
    this.qFactor = AudioMath.round(
      AudioMath.clamp(dto.qFactor, EqBandModel.MIN_Q, EqBandModel.MAX_Q),
      3,
    );
    this.channelMask = VALID_CHANNEL_MASKS.has(dto.channelMask) ? dto.channelMask : 'both';
    this.enabled = Boolean(dto.enabled);
  }

  static fromDto(dto: EqBandDto): EqBandModel {
    return new EqBandModel(dto);
  }

  static createDefault(id: string, frequencyHz: number, filterType: FilterType = 'peaking'): EqBandModel {
    return new EqBandModel({
      id,
      filterType,
      frequencyHz,
      gainDb: 0,
      qFactor: filterType === 'lowShelf' || filterType === 'highShelf' ? 0.707 : 1.414,
      channelMask: 'both',
      enabled: true,
    });
  }

  withFrequency(frequencyHz: number): EqBandModel {
    return new EqBandModel({ ...this.toDto(), frequencyHz });
  }

  withGain(gainDb: number): EqBandModel {
    return new EqBandModel({ ...this.toDto(), gainDb });
  }

  withQ(qFactor: number): EqBandModel {
    return new EqBandModel({ ...this.toDto(), qFactor });
  }

  withFilterType(filterType: FilterType): EqBandModel {
    return new EqBandModel({ ...this.toDto(), filterType });
  }

  withChannelMask(channelMask: ChannelMask): EqBandModel {
    return new EqBandModel({ ...this.toDto(), channelMask });
  }

  withEnabled(enabled: boolean): EqBandModel {
    return new EqBandModel({ ...this.toDto(), enabled });
  }

  resetGain(): EqBandModel {
    return this.withGain(0);
  }

  clone(newId?: string): EqBandModel {
    return new EqBandModel({
      ...this.toDto(),
      id: newId ?? this.id,
    });
  }

  toDto(): EqBandDto {
    return {
      id: this.id,
      filterType: this.filterType,
      frequencyHz: this.frequencyHz,
      gainDb: this.gainDb,
      qFactor: this.qFactor,
      channelMask: this.channelMask,
      enabled: this.enabled,
    };
  }
}
