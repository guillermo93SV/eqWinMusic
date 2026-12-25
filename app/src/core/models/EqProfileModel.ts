import { FrequencyResponseCalculator } from '../dsp/FrequencyResponseCalculator';
import { AudioMath } from './AudioMath';
import { AutoLoudnessModel } from './AutoLoudnessModel';
import { EpicenterModel } from './EpicenterModel';
import { EqBandModel } from './EqBandModel';
import { InputLevelerModel } from './InputLevelerModel';
import { StereoStageModel } from './StereoStageModel';
import {
  ADVANCED_ISO_FREQUENCIES,
  ADVANCED_ISO_SPECS,
  AUX_HIGH_BAND_ID,
  AUX_HPF_BAND_ID,
  AUX_LOW_BAND_ID,
  AUX_LPF_BAND_ID,
  BASIC_BAND_SPECS,
  createDefaultAuxPassFilter,
  createDefaultBandsForMode,
  getAuxPassFilterId,
  isAuxPassFilterBand,
  upgradeLegacyAdvancedBands,
  type AuxPassFilterKind,
} from './EqModeTemplates';
import type {
  AutoLoudnessDto,
  DspStateDto,
  EpicenterDto,
  EqBandDto,
  EqMode,
  FilterType,
  InputLevelerDto,
  PresetDto,
  StereoStageDto,
} from './AudioTypes';

export interface AuxPassFilterPatch {
  readonly enabled?: boolean;
  readonly frequencyHz?: number;
  readonly gainDb?: number;
  readonly qFactor?: number;
  readonly filterType?: FilterType;
}

/**
 * Immutable aggregate root representing the full equalizer & master DSP profile.
 * Handles switching cleanly between Basic (3-band), smooth Advanced (10-band ISO),
 * and Expert (parametric up to 32 bands), combined HPF/LPF pass filters,
 * Purist Epicenter sub-harmonic bass settings, and auto-preamp calculation.
 */
export class EqProfileModel {
  static readonly MAX_EXPERT_BANDS = 32;
  static readonly MIN_LIMITER_CEILING_DB = -12.0;
  static readonly MAX_LIMITER_CEILING_DB = -0.2;
  static readonly DEFAULT_LIMITER_CEILING_DB = -0.2;
  static readonly AUX_LOW_BAND_ID = AUX_LOW_BAND_ID;
  static readonly AUX_HIGH_BAND_ID = AUX_HIGH_BAND_ID;
  static readonly AUX_HPF_BAND_ID = AUX_HPF_BAND_ID;
  static readonly AUX_LPF_BAND_ID = AUX_LPF_BAND_ID;
  static readonly BASIC_SPECS = BASIC_BAND_SPECS;
  static readonly ADVANCED_ISO_FREQUENCIES = ADVANCED_ISO_FREQUENCIES;
  static readonly ADVANCED_ISO_SPECS = ADVANCED_ISO_SPECS;

  readonly bypass: boolean;
  readonly preampDb: number;
  readonly balance: number;
  readonly limiterEnabled: boolean;
  readonly limiterCeilingDb: number;
  readonly mode: EqMode;
  readonly activePresetId: string | null;
  readonly bands: readonly EqBandModel[];
  readonly epicenter: EpicenterDto;
  readonly inputLeveler: InputLevelerDto;
  readonly autoLoudness: AutoLoudnessDto;
  readonly stereoStage: StereoStageDto;

  constructor(dto: DspStateDto) {
    this.bypass = Boolean(dto.bypass);
    this.preampDb = AudioMath.round(
      AudioMath.clamp(dto.preampDb, AudioMath.MIN_PREAMP_DB, AudioMath.MAX_PREAMP_DB),
      2,
    );
    this.balance = AudioMath.round(AudioMath.clamp(dto.balance, -1, 1), 3);
    this.limiterEnabled = Boolean(dto.limiterEnabled);
    const rawCeiling = dto.limiterCeilingDb;
    this.limiterCeilingDb = AudioMath.round(
      AudioMath.clamp(
        typeof rawCeiling === 'number' && Number.isFinite(rawCeiling)
          ? rawCeiling
          : EqProfileModel.DEFAULT_LIMITER_CEILING_DB,
        EqProfileModel.MIN_LIMITER_CEILING_DB,
        EqProfileModel.MAX_LIMITER_CEILING_DB,
      ),
      1,
    );
    this.mode = dto.mode;
    this.activePresetId = dto.activePresetId ?? null;
    const rawBands = dto.mode === 'advanced' ? upgradeLegacyAdvancedBands(dto.bands) : dto.bands;
    this.bands = rawBands
      .slice(0, EqProfileModel.MAX_EXPERT_BANDS)
      .map((band) => EqBandModel.fromDto(band));
    this.epicenter = EpicenterModel.normalize(dto.epicenter);
    this.inputLeveler = InputLevelerModel.normalize(dto.inputLeveler);
    this.autoLoudness = AutoLoudnessModel.normalize(dto.autoLoudness);
    this.stereoStage = StereoStageModel.normalize(dto.stereoStage);
  }

  static createDefault(mode: EqMode = 'advanced'): EqProfileModel {
    return new EqProfileModel({
      bypass: false,
      preampDb: 0,
      balance: 0,
      limiterEnabled: true,
      mode,
      activePresetId: 'factory-flat',
      bands: createDefaultBandsForMode(mode).map((b) => b.toDto()),
      epicenter: EpicenterModel.normalize(),
      inputLeveler: InputLevelerModel.normalize(),
      autoLoudness: AutoLoudnessModel.normalize(),
      stereoStage: StereoStageModel.normalize(),
    });
  }

  static fromDto(dto: DspStateDto): EqProfileModel {
    return new EqProfileModel(dto);
  }

  static createDefaultBandsForMode(mode: EqMode): EqBandModel[] {
    return createDefaultBandsForMode(mode);
  }

  getAuxPassFilter(kind: AuxPassFilterKind): EqBandModel {
    const id = getAuxPassFilterId(kind);
    return this.bands.find((band) => band.id === id) ?? createDefaultAuxPassFilter(kind);
  }

  setAuxPassFilter(kind: AuxPassFilterKind, patch: AuxPassFilterPatch): EqProfileModel {
    const id = getAuxPassFilterId(kind);
    let updated = this.getAuxPassFilter(kind);

    if (patch.filterType !== undefined) {
      updated = updated.withFilterType(patch.filterType);
    } else if (kind === 'highPass' || kind === 'lowPass') {
      updated = updated.withFilterType(kind);
    }

    if (patch.enabled !== undefined) updated = updated.withEnabled(patch.enabled);
    if (patch.frequencyHz !== undefined) updated = updated.withFrequency(patch.frequencyHz);
    if (patch.gainDb !== undefined) updated = updated.withGain(patch.gainDb);
    if (patch.qFactor !== undefined) updated = updated.withQ(patch.qFactor);

    const existingIdx = this.bands.findIndex((band) => band.id === id);
    let nextBands: EqBandModel[];
    if (existingIdx >= 0) {
      nextBands = this.bands.map((band, idx) => (idx === existingIdx ? updated : band));
    } else if (this.bands.length < EqProfileModel.MAX_EXPERT_BANDS) {
      nextBands = [...this.bands, updated];
    } else {
      return this;
    }

    return new EqProfileModel({
      ...this.toDto(),
      bands: nextBands.map((b) => b.toDto()),
    });
  }

  withEpicenter(patch: Partial<EpicenterDto>): EqProfileModel {
    return new EqProfileModel({
      ...this.toDto(),
      epicenter: EpicenterModel.patch(this.epicenter, patch),
    });
  }

  withInputLeveler(patch: Partial<InputLevelerDto>): EqProfileModel {
    return new EqProfileModel({
      ...this.toDto(),
      inputLeveler: InputLevelerModel.patch(this.inputLeveler, patch),
    });
  }

  withAutoLoudness(patch: Partial<AutoLoudnessDto>): EqProfileModel {
    return new EqProfileModel({
      ...this.toDto(),
      autoLoudness: AutoLoudnessModel.patch(this.autoLoudness, patch),
    });
  }

  withStereoStage(patch: Partial<StereoStageDto>): EqProfileModel {
    return new EqProfileModel({
      ...this.toDto(),
      stereoStage: StereoStageModel.patch(this.stereoStage, patch),
    });
  }

  switchMode(newMode: EqMode, calculator = new FrequencyResponseCalculator()): EqProfileModel {
    if (newMode === this.mode) {
      return this;
    }

    const activeAuxBands = this.bands.filter((b) => isAuxPassFilterBand(b) && b.enabled);

    if (newMode === 'expert') {
      const carryOver = this.bands.filter((b) => !isAuxPassFilterBand(b) || b.enabled);
      const seededBands =
        carryOver.length > 0
          ? carryOver.map((b, idx) => b.clone(`exp-${idx + 1}`))
          : createDefaultBandsForMode('expert');
      return new EqProfileModel({
        ...this.toDto(),
        mode: 'expert',
        bands: seededBands.map((b) => b.toDto()),
      });
    }

    const primaryDtos = this.bands.filter((b) => !isAuxPassFilterBand(b)).map((b) => b.toDto());
    const templateBands = createDefaultBandsForMode(newMode).map((band) => {
      const sampledDb = calculator.evaluateCompositeMagnitudeDb(primaryDtos, band.frequencyHz);
      return band.withGain(AudioMath.round(AudioMath.clamp(sampledDb, -18, 18), 1));
    });

    return new EqProfileModel({
      ...this.toDto(),
      mode: newMode,
      bands: [...templateBands, ...activeAuxBands].map((b) => b.toDto()),
    });
  }

  withBypass(bypass: boolean): EqProfileModel {
    return new EqProfileModel({ ...this.toDto(), bypass });
  }

  withPreampDb(preampDb: number): EqProfileModel {
    return new EqProfileModel({ ...this.toDto(), preampDb });
  }

  withBalance(balance: number): EqProfileModel {
    return new EqProfileModel({ ...this.toDto(), balance });
  }

  withLimiterEnabled(limiterEnabled: boolean): EqProfileModel {
    return new EqProfileModel({ ...this.toDto(), limiterEnabled });
  }

  withLimiterCeilingDb(limiterCeilingDb: number): EqProfileModel {
    return new EqProfileModel({ ...this.toDto(), limiterCeilingDb });
  }

  updateBand(bandId: string, updater: (band: EqBandModel) => EqBandModel): EqProfileModel {
    let changed = false;
    const updated = this.bands.map((band) => {
      if (band.id !== bandId) return band;
      changed = true;
      return updater(band);
    });
    if (!changed) return this;

    return new EqProfileModel({
      ...this.toDto(),
      bands: updated.map((b) => b.toDto()),
    });
  }

  addBand(partial?: Partial<EqBandDto>): EqProfileModel {
    if (this.bands.length >= EqProfileModel.MAX_EXPERT_BANDS) {
      return this;
    }
    const newBand = new EqBandModel({
      id: partial?.id ?? `exp-${Date.now().toString(36)}-${this.bands.length + 1}`,
      filterType: partial?.filterType ?? 'peaking',
      frequencyHz: partial?.frequencyHz ?? 1000,
      gainDb: partial?.gainDb ?? 0,
      qFactor: partial?.qFactor ?? 1.414,
      channelMask: partial?.channelMask ?? 'both',
      enabled: partial?.enabled ?? true,
    });
    const nextBands = [...this.bands, newBand].sort((a, b) => a.frequencyHz - b.frequencyHz);
    return new EqProfileModel({
      ...this.toDto(),
      mode: 'expert',
      bands: nextBands.map((b) => b.toDto()),
    });
  }

  removeBand(bandId: string): EqProfileModel {
    if (this.bands.length <= 1) return this;
    const filtered = this.bands.filter((b) => b.id !== bandId);
    if (filtered.length === this.bands.length) return this;
    return new EqProfileModel({
      ...this.toDto(),
      bands: filtered.map((b) => b.toDto()),
    });
  }

  resetBands(): EqProfileModel {
    const resetList = this.bands
      .filter((band) => !isAuxPassFilterBand(band))
      .map((band) => band.resetGain().toDto());
    return new EqProfileModel({
      ...this.toDto(),
      bands: resetList,
    });
  }

  applyPreset(preset: PresetDto): EqProfileModel {
    return new EqProfileModel({
      ...this.toDto(),
      mode: preset.mode,
      preampDb: preset.preampDb,
      activePresetId: preset.id,
      bands: preset.bands.map((b) => EqBandModel.fromDto(b).toDto()),
      epicenter: preset.epicenter ? EpicenterModel.normalize(preset.epicenter) : this.epicenter,
      inputLeveler: preset.inputLeveler
        ? InputLevelerModel.normalize(preset.inputLeveler)
        : this.inputLeveler,
      autoLoudness: preset.autoLoudness
        ? AutoLoudnessModel.normalize(preset.autoLoudness)
        : this.autoLoudness,
      stereoStage: preset.stereoStage
        ? StereoStageModel.normalize(preset.stereoStage)
        : this.stereoStage,
      limiterEnabled: preset.limiterEnabled ?? this.limiterEnabled,
      limiterCeilingDb: preset.limiterCeilingDb ?? this.limiterCeilingDb,
      balance: preset.balance ?? this.balance,
    });
  }

  calculateAutoPreampDb(calculator = new FrequencyResponseCalculator()): number {
    const dtos = this.bands.map((b) => b.toDto());
    const freqs = calculator.generateLogFrequencies(128, 20, 20000);
    const curve = calculator.computeCompositeCurve(dtos, freqs);
    const maxPeakDb = curve.reduce((peak, db) => (db > peak ? db : peak), 0);
    if (maxPeakDb <= 0.1) return 0;
    return AudioMath.round(AudioMath.clamp(-maxPeakDb, AudioMath.MIN_PREAMP_DB, 0), 1);
  }

  toDto(): DspStateDto {
    return {
      bypass: this.bypass,
      preampDb: this.preampDb,
      balance: this.balance,
      limiterEnabled: this.limiterEnabled,
      limiterCeilingDb: this.limiterCeilingDb,
      mode: this.mode,
      activePresetId: this.activePresetId,
      bands: this.bands.map((b) => b.toDto()),
      epicenter: { ...this.epicenter },
      inputLeveler: { ...this.inputLeveler },
      autoLoudness: { ...this.autoLoudness },
      stereoStage: { ...this.stereoStage },
    };
  }
}
