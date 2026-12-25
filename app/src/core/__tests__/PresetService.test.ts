import { describe, expect, it } from 'vitest';
import { MockAudioGateway } from '../gateways/MockAudioGateway';
import { EqProfileModel } from '../models/EqProfileModel';
import { AutoEqCatalogService } from '../services/AutoEqCatalogService';
import { PresetService } from '../services/PresetService';

describe('PresetService', () => {
  it('exposes all curated factory presets including Clean Bass Punch', () => {
    const service = new PresetService(new MockAudioGateway());
    const factoryPresets = service.getFactoryPresets();
    const factoryNames = factoryPresets.map((p) => p.name);

    expect(factoryNames).toEqual([
      'Flat',
      'Clean Bass Punch',
      'Bass Boost',
      'Warm Acoustic',
      'Cinema Sub-Bass',
      'Vocal Clarity',
      'Late Night',
      'Studio Reference',
      'Electronic',
    ]);

    const cleanBass = factoryPresets.find((p) => p.id === 'factory-clean-bass-punch')!;
    expect(cleanBass.mode).toBe('expert');
    expect(cleanBass.preampDb).toBe(-2.0);
    expect(cleanBass.bands).toHaveLength(5);
    expect(cleanBass.bands[0]).toMatchObject({ filterType: 'highPass', frequencyHz: 24 });
    expect(cleanBass.bands[1]).toMatchObject({
      filterType: 'lowShelf',
      frequencyHz: 55,
      gainDb: 7.5,
    });
    expect(cleanBass.bands[2]).toMatchObject({
      filterType: 'peaking',
      frequencyHz: 115,
      gainDb: 3.0,
    });
    expect(cleanBass.bands[3]).toMatchObject({
      filterType: 'peaking',
      frequencyHz: 260,
      gainDb: -1.8,
    });
    expect(cleanBass.bands[4]).toMatchObject({
      filterType: 'peaking',
      frequencyHz: 3500,
      gainDb: 1.2,
    });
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

  it('supports 1-click user preset update, rename, full-rack state, and dirty detection', async () => {
    const gateway = new MockAudioGateway();
    const service = new PresetService(gateway);

    const initial = EqProfileModel.createDefault('advanced')
      .withPreampDb(-2.0)
      .withEpicenter({ enabled: true, intensity: 48, sweepHz: 52 })
      .withInputLeveler({ enabled: true, targetDbfs: -13, maxBoostDb: 8, speed: 'gentle' })
      .withLimiterEnabled(true);

    const saved = await service.saveUserPreset('Laptop Speakers', initial, 'dev-laptop');
    expect(saved.epicenter?.intensity).toBe(48);
    expect(saved.inputLeveler?.speed).toBe('gentle');

    // Applying saved preset leaves dirty = false
    const applied = EqProfileModel.createDefault('basic').applyPreset(saved);
    expect(applied.activePresetId).toBe(saved.id);
    expect(applied.epicenter.intensity).toBe(48);
    expect(applied.inputLeveler.speed).toBe('gentle');
    expect(PresetService.isProfileModified(applied, saved)).toBe(false);

    // Editing a band or leveler preserves activePresetId and flips dirty = true
    const edited = applied
      .updateBand(applied.bands[0].id, (b) => b.withGain(5.0))
      .withInputLeveler({ targetDbfs: -15 });
    expect(edited.activePresetId).toBe(saved.id);
    expect(PresetService.isProfileModified(edited, saved)).toBe(true);

    // 1-click update overwrites in place preserving ID, name, and device link
    const updated = await service.updateUserPreset(saved, edited);
    expect(updated.id).toBe(saved.id);
    expect(updated.name).toBe('Laptop Speakers');
    expect(updated.deviceId).toBe('dev-laptop');
    expect(updated.bands[0].gainDb).toBe(5.0);
    expect(updated.inputLeveler?.targetDbfs).toBe(-15);
    expect(PresetService.isProfileModified(edited, updated)).toBe(false);

    // Rename preserves ID and curve
    const renamed = await service.renameUserPreset(updated, 'Lenovo Laptop');
    expect(renamed.id).toBe(saved.id);
    expect(renamed.name).toBe('Lenovo Laptop');
  });
});
