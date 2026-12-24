import { describe, expect, it } from 'vitest';
import { MockAudioGateway } from '../gateways/MockAudioGateway';
import { EqProfileModel } from '../models/EqProfileModel';
import { AutoEqCatalogService } from '../services/AutoEqCatalogService';
import { PresetService } from '../services/PresetService';

describe('PresetService', () => {
  it('exposes all curated factory presets', () => {
    const service = new PresetService(new MockAudioGateway());
    const factoryNames = service.getFactoryPresets().map((p) => p.name);

    expect(factoryNames).toEqual([
      'Flat',
      'Bass Boost',
      'Vocal Clarity',
      'Late Night',
      'Studio Reference',
      'Electronic',
    ]);
  });

  it('saves, lists, and deletes user presets while protecting factory presets', async () => {
    const gateway = new MockAudioGateway();
    const service = new PresetService(gateway);

    const profile = EqProfileModel.createDefault('advanced').withPreampDb(-2.5);
    const saved = await service.saveUserPreset('My Warm Mix', profile);

    expect(saved.category).toBe('user');
    expect(saved.name).toBe('My Warm Mix');

    const all = await service.listAllPresets();
    expect(all.some((p) => p.id === saved.id)).toBe(true);

    // Deleting factory preset should be ignored
    await service.deleteUserPreset('factory-flat');
    const afterFactoryAttempt = await service.listAllPresets();
    expect(afterFactoryAttempt.some((p) => p.id === 'factory-flat')).toBe(true);

    // Deleting user preset succeeds
    await service.deleteUserPreset(saved.id);
    const afterUserDelete = await service.listAllPresets();
    expect(afterUserDelete.some((p) => p.id === saved.id)).toBe(false);
  });

  it('manages Super Preset per-device linking and resolution', async () => {
    const gateway = new MockAudioGateway();
    const autoEq = new AutoEqCatalogService();
    const service = new PresetService(gateway, autoEq);

    const bassBoost = service.getFactoryPresets().find((p) => p.id === 'factory-bass-boost')!;
    await service.linkPresetToDevice(bassBoost, 'dev-sony-xm5');

    expect(service.findSuperPresetIdForDevice('dev-sony-xm5')).toBe('factory-bass-boost');
    const resolved = await service.resolveSuperPresetForDevice('dev-sony-xm5');
    expect(resolved?.id).toBe('factory-bass-boost');

    service.unlinkDevice('dev-sony-xm5');
    expect(service.findSuperPresetIdForDevice('dev-sony-xm5')).toBeNull();
  });
});
