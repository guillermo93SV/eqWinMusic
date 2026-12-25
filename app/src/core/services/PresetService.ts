import type { IAudioGateway } from '../gateways/IAudioGateway';
import { EqProfileModel } from '../models/EqProfileModel';
import type { AutoEqProfileEntry, EqBandDto, PresetDto } from '../models/AudioTypes';
import { AutoEqCatalogService } from './AutoEqCatalogService';

function buildIsoPreset(
  id: string,
  name: string,
  preampDb: number,
  gains: readonly number[],
): PresetDto {
  const bands: EqBandDto[] = EqProfileModel.ADVANCED_ISO_SPECS.map((spec, idx) => ({
    id: `${id}-iso-${idx}`,
    filterType: spec.filterType,
    frequencyHz: spec.frequencyHz,
    gainDb: gains[idx] ?? 0,
    qFactor: spec.qFactor,
    channelMask: 'both',
    enabled: true,
  }));

  return {
    id,
    name,
    category: 'factory',
    mode: 'advanced',
    preampDb,
    bands,
    deviceId: null,
  };
}

const CLEAN_BASS_PUNCH_PRESET: PresetDto = {
  id: 'factory-clean-bass-punch',
  name: 'Clean Bass Punch',
  category: 'factory',
  mode: 'expert',
  preampDb: -2.0,
  deviceId: null,
  bands: [
    {
      id: 'cbp-hp-24',
      filterType: 'highPass',
      frequencyHz: 24,
      gainDb: 0,
      qFactor: 0.707,
      channelMask: 'both',
      enabled: true,
    },
    {
      id: 'cbp-ls-55',
      filterType: 'lowShelf',
      frequencyHz: 55,
      gainDb: 7.5,
      qFactor: 0.707,
      channelMask: 'both',
      enabled: true,
    },
    {
      id: 'cbp-pk-115',
      filterType: 'peaking',
      frequencyHz: 115,
      gainDb: 3.0,
      qFactor: 1.2,
      channelMask: 'both',
      enabled: true,
    },
    {
      id: 'cbp-pk-260',
      filterType: 'peaking',
      frequencyHz: 260,
      gainDb: -1.8,
      qFactor: 1.4,
      channelMask: 'both',
      enabled: true,
    },
    {
      id: 'cbp-pk-3500',
      filterType: 'peaking',
      frequencyHz: 3500,
      gainDb: 1.2,
      qFactor: 1.3,
      channelMask: 'both',
      enabled: true,
    },
  ],
};

const FACTORY_PRESETS: readonly PresetDto[] = [
  buildIsoPreset('factory-flat', 'Flat', 0, [0, 0, 0, 0, 0, 0, 0, 0, 0, 0]),
  CLEAN_BASS_PUNCH_PRESET,
  buildIsoPreset('factory-bass-boost', 'Bass Boost', -4.0, [5.5, 4.8, 3.2, 1.2, 0, 0, 0.5, 0.8, 0.5, 0]),
  buildIsoPreset('factory-warm-acoustic', 'Warm Acoustic', -2.0, [1.5, 2.2, 1.8, 0.6, -0.4, 0.4, 1.4, 1.8, 1.2, 0.8]),
  buildIsoPreset('factory-cinema-sub-bass', 'Cinema Sub-Bass', -4.5, [6.2, 5.0, 2.4, -0.6, -0.8, 0.8, 1.8, 1.6, 1.0, 0.5]),
  buildIsoPreset('factory-vocal-clarity', 'Vocal Clarity', -2.5, [-1.5, -1.0, -0.5, 0.5, 1.8, 3.0, 3.4, 2.2, 0.8, 0]),
  buildIsoPreset('factory-late-night', 'Late Night', -2.0, [-3.0, -1.8, 0.5, 1.5, 2.0, 2.2, 1.5, -0.5, -2.0, -3.0]),
  buildIsoPreset('factory-studio-reference', 'Studio Reference', -1.2, [0.8, 0.5, 0, -0.4, 0, 0.3, 0.6, 0.8, 0.5, 0.4]),
  buildIsoPreset('factory-electronic', 'Electronic', -4.2, [4.8, 4.2, 2.0, -0.8, -1.2, 0.5, 2.0, 3.2, 4.0, 3.5]),
];

/**
 * Coordinates factory presets, persisted user presets, AutoEQ profile conversion,
 * and Super Preset per-device auto-switching mappings.
 */
export class PresetService {
  private readonly gateway: IAudioGateway;
  private readonly autoEqCatalog: AutoEqCatalogService;
  private readonly devicePresetLinks = new Map<string, string>();

  constructor(
    gateway: IAudioGateway,
    autoEqCatalog = new AutoEqCatalogService(),
  ) {
    this.gateway = gateway;
    this.autoEqCatalog = autoEqCatalog;
  }

  getFactoryPresets(): PresetDto[] {
    return FACTORY_PRESETS.map((preset) => structuredClone(preset));
  }

  async listAllPresets(): Promise<PresetDto[]> {
    const persisted = await this.gateway.listPresets();
    const factoryIds = new Set(FACTORY_PRESETS.map((p) => p.id));

    // Hydrate Super Preset device links from persisted presets
    for (const preset of persisted) {
      if (preset.deviceId) {
        this.devicePresetLinks.set(preset.deviceId, preset.id);
      }
    }

    const factoryWithLinks = this.getFactoryPresets().map((preset) => {
      const linkedDevice = this.findLinkedDeviceForPreset(preset.id);
      return linkedDevice ? { ...preset, deviceId: linkedDevice } : preset;
    });

    const userAndAutoEq = persisted.filter((p) => !factoryIds.has(p.id));
    return [...factoryWithLinks, ...userAndAutoEq];
  }

  async saveUserPreset(
    name: string,
    profile: EqProfileModel,
    deviceId: string | null = null,
  ): Promise<PresetDto> {
    const cleanName = name.trim() || 'Untitled Preset';
    const slug = cleanName.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 32);
    const dto: PresetDto = {
      id: `user-${slug}-${Date.now().toString(36)}`,
      name: cleanName,
      category: 'user',
      mode: profile.mode,
      preampDb: profile.preampDb,
      bands: profile.bands.map((b) => b.toDto()),
      deviceId,
      epicenter: { ...profile.epicenter },
      inputLeveler: { ...profile.inputLeveler },
      autoLoudness: { ...profile.autoLoudness },
      stereoStage: { ...profile.stereoStage },
      limiterEnabled: profile.limiterEnabled,
      limiterCeilingDb: profile.limiterCeilingDb,
      balance: profile.balance,
    };

    if (deviceId) {
      this.devicePresetLinks.set(deviceId, dto.id);
    }

    return this.gateway.savePreset(dto);
  }

  /**
   * Overwrites an existing user preset in place, preserving its ID, name, and device link
   * while saving the complete studio rack state (EQ, shelves, Epicenter, Auto-Leveler, Limiter).
   */
  async updateUserPreset(
    existing: PresetDto,
    profile: EqProfileModel,
  ): Promise<PresetDto> {
    if (existing.category === 'factory') {
      return this.saveUserPreset(`${existing.name} (Custom)`, profile, null);
    }
    const updated: PresetDto = {
      ...structuredClone(existing),
      mode: profile.mode,
      preampDb: profile.preampDb,
      bands: profile.bands.map((b) => b.toDto()),
      epicenter: { ...profile.epicenter },
      inputLeveler: { ...profile.inputLeveler },
      autoLoudness: { ...profile.autoLoudness },
      stereoStage: { ...profile.stereoStage },
      limiterEnabled: profile.limiterEnabled,
      limiterCeilingDb: profile.limiterCeilingDb,
      balance: profile.balance,
    };
    return this.gateway.savePreset(updated);
  }

  /** Saves an externally imported preset (JSON or EqualizerAPO .txt) as a user preset. */
  async importUserPreset(imported: PresetDto): Promise<PresetDto> {
    const clean: PresetDto = {
      ...structuredClone(imported),
      category: 'user',
      deviceId: null,
    };
    return this.gateway.savePreset(clean);
  }

  /** Renames an existing user preset in place without altering its ID or DSP curve. */
  async renameUserPreset(existing: PresetDto, newName: string): Promise<PresetDto> {
    const cleanName = newName.trim();
    if (!cleanName || existing.category === 'factory') {
      return existing;
    }
    const renamed: PresetDto = {
      ...structuredClone(existing),
      name: cleanName,
    };
    return this.gateway.savePreset(renamed);
  }

  /** Returns true when the live DSP profile differs from the currently loaded preset snapshot. */
  static isProfileModified(profile: EqProfileModel, preset: PresetDto | null): boolean {
    if (!preset) return true;
    if (profile.mode !== preset.mode) return true;
    if (Math.abs(profile.preampDb - preset.preampDb) > 0.05) return true;

    const currentBands = profile.bands;
    if (currentBands.length !== preset.bands.length) return true;
    for (let i = 0; i < currentBands.length; i++) {
      const a = currentBands[i];
      const b = preset.bands[i];
      if (
        a.filterType !== b.filterType ||
        a.enabled !== b.enabled ||
        a.channelMask !== b.channelMask ||
        Math.abs(a.frequencyHz - b.frequencyHz) > 0.5 ||
        Math.abs(a.gainDb - b.gainDb) > 0.05 ||
        Math.abs(a.qFactor - b.qFactor) > 0.02
      ) {
        return true;
      }
    }

    if (preset.limiterEnabled !== undefined && profile.limiterEnabled !== preset.limiterEnabled) {
      return true;
    }
    if (
      preset.limiterCeilingDb !== undefined &&
      Math.abs(profile.limiterCeilingDb - preset.limiterCeilingDb) > 0.05
    ) {
      return true;
    }
    if (preset.balance !== undefined && Math.abs(profile.balance - preset.balance) > 0.01) {
      return true;
    }
    if (preset.epicenter) {
      const ep = profile.epicenter;
      const pe = preset.epicenter;
      if (
        ep.enabled !== pe.enabled ||
        Math.abs(ep.intensity - pe.intensity) > 0.5 ||
        Math.abs(ep.sweepHz - pe.sweepHz) > 0.5 ||
        Math.abs(ep.wide - pe.wide) > 0.02 ||
        Math.abs(ep.pfmSubsonicHz - pe.pfmSubsonicHz) > 0.5 ||
        (pe.levelerEnabled !== undefined && ep.levelerEnabled !== pe.levelerEnabled) ||
        (pe.outputCeilingDb !== undefined &&
          Math.abs((ep.outputCeilingDb ?? -3) - pe.outputCeilingDb) > 0.05)
      ) {
        return true;
      }
    }
    if (preset.inputLeveler) {
      const lv = profile.inputLeveler;
      const pl = preset.inputLeveler;
      if (
        lv.enabled !== pl.enabled ||
        lv.speed !== pl.speed ||
        Math.abs(lv.targetDbfs - pl.targetDbfs) > 0.1 ||
        Math.abs(lv.maxBoostDb - pl.maxBoostDb) > 0.1
      ) {
        return true;
      }
    }
    if (preset.autoLoudness) {
      const al = profile.autoLoudness;
      const pal = preset.autoLoudness;
      if (al.enabled !== pal.enabled || Math.abs(al.strength - pal.strength) > 0.02) {
        return true;
      }
    }
    if (preset.stereoStage) {
      const st = profile.stereoStage;
      const pst = preset.stereoStage;
      if (
        st.enabled !== pst.enabled ||
        Math.abs(st.width - pst.width) > 0.02 ||
        Math.abs(st.monoBassHz - pst.monoBassHz) > 0.5 ||
        Math.abs(st.crossfeed - pst.crossfeed) > 0.02
      ) {
        return true;
      }
    }

    return false;
  }

  async deleteUserPreset(presetId: string): Promise<void> {
    if (FACTORY_PRESETS.some((p) => p.id === presetId)) {
      return;
    }
    for (const [deviceId, linkedPresetId] of this.devicePresetLinks.entries()) {
      if (linkedPresetId === presetId) {
        this.devicePresetLinks.delete(deviceId);
      }
    }
    await this.gateway.deletePreset(presetId);
  }

  createAutoEqPreset(entry: AutoEqProfileEntry, deviceId: string | null = null): PresetDto {
    return this.autoEqCatalog.toPresetDto(entry, deviceId);
  }

  async linkPresetToDevice(preset: PresetDto, deviceId: string): Promise<PresetDto> {
    this.devicePresetLinks.set(deviceId, preset.id);
    const linked: PresetDto = { ...structuredClone(preset), deviceId };
    if (preset.category !== 'factory') {
      return this.gateway.savePreset(linked);
    }
    return linked;
  }

  unlinkDevice(deviceId: string): void {
    this.devicePresetLinks.delete(deviceId);
  }

  findSuperPresetIdForDevice(deviceId: string): string | null {
    return this.devicePresetLinks.get(deviceId) ?? null;
  }

  async resolveSuperPresetForDevice(deviceId: string): Promise<PresetDto | null> {
    const presetId = this.devicePresetLinks.get(deviceId);
    const allPresets = await this.listAllPresets();
    if (presetId) {
      return allPresets.find((p) => p.id === presetId) ?? null;
    }
    return allPresets.find((p) => p.deviceId === deviceId) ?? null;
  }

  private findLinkedDeviceForPreset(presetId: string): string | null {
    for (const [deviceId, linkedId] of this.devicePresetLinks.entries()) {
      if (linkedId === presetId) {
        return deviceId;
      }
    }
    return null;
  }
}
