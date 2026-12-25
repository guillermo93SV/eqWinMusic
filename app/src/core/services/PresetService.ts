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
    };

    if (deviceId) {
      this.devicePresetLinks.set(deviceId, dto.id);
    }

    return this.gateway.savePreset(dto);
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
