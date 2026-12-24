import { FrequencyResponseCalculator } from '../dsp/FrequencyResponseCalculator';
import { AudioMath } from './AudioMath';
import { EqBandModel } from './EqBandModel';
import {
  ADVANCED_ISO_FREQUENCIES,
  BASIC_BAND_SPECS,
  createDefaultBandsForMode,
} from './EqModeTemplates';
import type { DspStateDto, EqBandDto, EqMode, PresetDto } from './AudioTypes';

/**
 * Immutable aggregate root representing the full equalizer & master DSP profile.
 * Handles switching cleanly between Basic (3-band), Advanced (10-band ISO),
 * and Expert (parametric up to 32 bands), plus auto-preamp headroom calculation.
 */
export class EqProfileModel {
  static readonly MAX_EXPERT_BANDS = 32;
  static readonly BASIC_SPECS = BASIC_BAND_SPECS;
  static readonly ADVANCED_ISO_FREQUENCIES = ADVANCED_ISO_FREQUENCIES;

  readonly bypass: boolean;
  readonly preampDb: number;
  readonly balance: number;
  readonly limiterEnabled: boolean;
  readonly mode: EqMode;
  readonly activePresetId: string | null;
  readonly bands: readonly EqBandModel[];

  constructor(dto: DspStateDto) {
    this.bypass = Boolean(dto.bypass);
    this.preampDb = AudioMath.round(
      AudioMath.clamp(dto.preampDb, AudioMath.MIN_PREAMP_DB, AudioMath.MAX_PREAMP_DB),
      2,
    );
    this.balance = AudioMath.round(AudioMath.clamp(dto.balance, -1, 1), 3);
    this.limiterEnabled = Boolean(dto.limiterEnabled);
    this.mode = dto.mode;
    this.activePresetId = dto.activePresetId ?? null;
    this.bands = dto.bands
      .slice(0, EqProfileModel.MAX_EXPERT_BANDS)
      .map((band) => EqBandModel.fromDto(band));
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
    });
  }

  static fromDto(dto: DspStateDto): EqProfileModel {
    return new EqProfileModel(dto);
  }

  static createDefaultBandsForMode(mode: EqMode): EqBandModel[] {
    return createDefaultBandsForMode(mode);
  }

  switchMode(newMode: EqMode, calculator = new FrequencyResponseCalculator()): EqProfileModel {
    if (newMode === this.mode) {
      return this;
    }

    const currentDtos = this.bands.map((b) => b.toDto());

    if (newMode === 'expert') {
      const seededBands =
        this.bands.length > 0
          ? this.bands.map((b, idx) => b.clone(`exp-${idx + 1}`))
          : createDefaultBandsForMode('expert');
      return new EqProfileModel({
        ...this.toDto(),
        mode: 'expert',
        activePresetId: null,
        bands: seededBands.map((b) => b.toDto()),
      });
    }

    const templateBands = createDefaultBandsForMode(newMode).map((band) => {
      const sampledDb = calculator.evaluateCompositeMagnitudeDb(currentDtos, band.frequencyHz);
      return band.withGain(AudioMath.round(AudioMath.clamp(sampledDb, -18, 18), 1));
    });

    return new EqProfileModel({
      ...this.toDto(),
      mode: newMode,
      activePresetId: null,
      bands: templateBands.map((b) => b.toDto()),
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
      activePresetId: null,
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
      activePresetId: null,
      bands: nextBands.map((b) => b.toDto()),
    });
  }

  removeBand(bandId: string): EqProfileModel {
    if (this.bands.length <= 1) return this;
    const filtered = this.bands.filter((b) => b.id !== bandId);
    if (filtered.length === this.bands.length) return this;
    return new EqProfileModel({
      ...this.toDto(),
      activePresetId: null,
      bands: filtered.map((b) => b.toDto()),
    });
  }

  resetBands(): EqProfileModel {
    return new EqProfileModel({
      ...this.toDto(),
      activePresetId: 'factory-flat',
      bands: this.bands.map((band) => band.resetGain().toDto()),
    });
  }

  applyPreset(preset: PresetDto): EqProfileModel {
    return new EqProfileModel({
      ...this.toDto(),
      mode: preset.mode,
      preampDb: preset.preampDb,
      activePresetId: preset.id,
      bands: preset.bands.map((b) => EqBandModel.fromDto(b).toDto()),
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
      mode: this.mode,
      activePresetId: this.activePresetId,
      bands: this.bands.map((b) => b.toDto()),
    };
  }
}
