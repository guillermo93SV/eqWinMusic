import { AudioMath } from '../models/AudioMath';
import type { EqBandDto, EqMode, FilterType, PresetDto } from '../models/AudioTypes';
import { AutoLoudnessModel } from '../models/AutoLoudnessModel';
import { EpicenterModel } from '../models/EpicenterModel';
import { EqBandModel } from '../models/EqBandModel';
import { EqProfileModel } from '../models/EqProfileModel';
import { InputLevelerModel } from '../models/InputLevelerModel';
import { StereoStageModel } from '../models/StereoStageModel';

const VALID_MODES: readonly EqMode[] = ['basic', 'advanced', 'expert'];

const APO_TYPE_MAP: Record<string, FilterType> = {
  PK: 'peaking',
  PEQ: 'peaking',
  LSC: 'lowShelf',
  LS: 'lowShelf',
  LSQ: 'lowShelf',
  HSC: 'highShelf',
  HS: 'highShelf',
  HSQ: 'highShelf',
  HP: 'highPass',
  HPQ: 'highPass',
  LP: 'lowPass',
  LPQ: 'lowPass',
  NO: 'notch',
  BP: 'bandPass',
  AP: 'allPass',
};

/**
 * Pure OOP service for exporting eqWinMusic presets to JSON and importing
 * either eqWinMusic `.json` presets or EqualizerAPO / AutoEq / Oratory1990 `.txt` files.
 */
export class PresetImportExportService {
  static exportPresetToJson(preset: PresetDto): string {
    return JSON.stringify(
      {
        format: 'eqwinmusic-preset',
        version: '0.2.0',
        ...preset,
      },
      null,
      2,
    );
  }

  static downloadPresetAsJson(preset: PresetDto): void {
    if (typeof document === 'undefined' || typeof URL === 'undefined') return;
    const json = PresetImportExportService.exportPresetToJson(preset);
    const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const slug = preset.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'eqwinmusic-preset';

    const link = document.createElement('a');
    link.href = url;
    link.download = `${slug}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }

  static parseImportedText(content: string, fallbackName: string): PresetDto {
    const trimmed = content.trim();
    if (!trimmed) {
      throw new Error('Imported preset file is empty.');
    }

    const cleanName = PresetImportExportService.sanitizeName(fallbackName);

    if (trimmed.startsWith('{')) {
      return PresetImportExportService.parseJsonPreset(trimmed, cleanName);
    }

    return PresetImportExportService.parseEqualizerApoTxt(trimmed, cleanName);
  }

  private static parseJsonPreset(rawJson: string, fallbackName: string): PresetDto {
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(rawJson) as Record<string, unknown>;
    } catch {
      throw new Error('Invalid JSON preset file.');
    }

    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.bands)) {
      throw new Error('JSON preset is missing a valid bands array.');
    }

    const rawBands = parsed.bands as Partial<EqBandDto>[];
    if (rawBands.length === 0) {
      throw new Error('JSON preset contains no EQ bands.');
    }

    const name =
      typeof parsed.name === 'string' && parsed.name.trim()
        ? parsed.name.trim().slice(0, 64)
        : fallbackName;

    const mode: EqMode =
      typeof parsed.mode === 'string' && VALID_MODES.includes(parsed.mode as EqMode)
        ? (parsed.mode as EqMode)
        : 'expert';

    const preampDb = Number.isFinite(parsed.preampDb)
      ? AudioMath.round(
          AudioMath.clamp(Number(parsed.preampDb), AudioMath.MIN_PREAMP_DB, AudioMath.MAX_PREAMP_DB),
          2,
        )
      : 0;

    const bands = rawBands.slice(0, EqProfileModel.MAX_EXPERT_BANDS).map((band, idx) =>
      EqBandModel.fromDto({
        id: typeof band.id === 'string' && band.id ? band.id : `imp-${idx + 1}`,
        filterType: (band.filterType as FilterType) ?? 'peaking',
        frequencyHz: Number.isFinite(band.frequencyHz) ? Number(band.frequencyHz) : 1000,
        gainDb: Number.isFinite(band.gainDb) ? Number(band.gainDb) : 0,
        qFactor: Number.isFinite(band.qFactor) ? Number(band.qFactor) : 1.41,
        channelMask: band.channelMask === 'left' || band.channelMask === 'right' ? band.channelMask : 'both',
        enabled: band.enabled !== false,
      }).toDto(),
    );

    const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 32) || 'imported';
    return {
      id: `user-${slug}-${Date.now().toString(36)}`,
      name,
      category: 'user',
      mode,
      preampDb,
      bands,
      deviceId: null,
      epicenter: parsed.epicenter
        ? EpicenterModel.normalize(parsed.epicenter as Record<string, unknown>)
        : undefined,
      inputLeveler: parsed.inputLeveler
        ? InputLevelerModel.normalize(parsed.inputLeveler as Record<string, unknown>)
        : undefined,
      autoLoudness: parsed.autoLoudness
        ? AutoLoudnessModel.normalize(parsed.autoLoudness as Record<string, unknown>)
        : undefined,
      stereoStage: parsed.stereoStage
        ? StereoStageModel.normalize(parsed.stereoStage as Record<string, unknown>)
        : undefined,
      limiterEnabled:
        typeof parsed.limiterEnabled === 'boolean' ? parsed.limiterEnabled : undefined,
      balance: Number.isFinite(parsed.balance)
        ? AudioMath.round(AudioMath.clamp(Number(parsed.balance), -1, 1), 3)
        : undefined,
    };
  }

  private static parseEqualizerApoTxt(content: string, fallbackName: string): PresetDto {
    const lines = content.split(/\r?\n/);
    let preampDb = 0;
    const bands: EqBandDto[] = [];

    for (const rawLine of lines) {
      const line = rawLine.replace(/#.*$/, '').trim();
      if (!line) continue;

      const preampMatch = /^Preamp\s*:\s*([+-]?\d+(?:\.\d+)?)\s*dB/i.exec(line);
      if (preampMatch) {
        preampDb = AudioMath.round(
          AudioMath.clamp(Number(preampMatch[1]), AudioMath.MIN_PREAMP_DB, AudioMath.MAX_PREAMP_DB),
          2,
        );
        continue;
      }

      // Standard EqualizerAPO / AutoEq / Oratory1990 filter line:
      // Filter 1: ON PK Fc 105 Hz Gain 3.5 dB Q 1.20
      // Filter 2: OFF LSC Fc 85 Hz Gain 4.0 dB Q 0.71
      // Filter 3: ON HPQ Fc 28 Hz Q 0.71
      const filterMatch =
        /^Filter\s+\d+\s*:\s*(ON|OFF)\s+([A-Z]+)\s+Fc\s+(\d+(?:\.\d+)?)\s*Hz(?:\s+Gain\s+([+-]?\d+(?:\.\d+)?)\s*dB)?(?:\s+Q\s+(\d+(?:\.\d+)?))?/i.exec(
          line,
        );
      if (!filterMatch) continue;

      const enabled = filterMatch[1].toUpperCase() === 'ON';
      const apoType = filterMatch[2].toUpperCase();
      const filterType = APO_TYPE_MAP[apoType];
      if (!filterType) continue;

      const frequencyHz = Number(filterMatch[3]);
      const gainDb = filterMatch[4] !== undefined ? Number(filterMatch[4]) : 0;
      const qFactor = filterMatch[5] !== undefined ? Number(filterMatch[5]) : 0.71;

      if (bands.length < EqProfileModel.MAX_EXPERT_BANDS) {
        bands.push(
          EqBandModel.fromDto({
            id: `apo-${bands.length + 1}`,
            filterType,
            frequencyHz,
            gainDb,
            qFactor,
            channelMask: 'both',
            enabled,
          }).toDto(),
        );
      }
    }

    if (bands.length === 0) {
      throw new Error('No valid EqualizerAPO filters found in file.');
    }

    const slug = fallbackName.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 32) || 'imported';
    return {
      id: `user-${slug}-${Date.now().toString(36)}`,
      name: fallbackName,
      category: 'user',
      mode: 'expert',
      preampDb,
      bands,
      deviceId: null,
    };
  }

  private static sanitizeName(raw: string): string {
    const stripped = raw
      .replace(/\.(json|txt)$/i, '')
      .replace(/[_-]+/g, ' ')
      .trim();
    return (stripped || 'Imported Preset').slice(0, 64);
  }
}
