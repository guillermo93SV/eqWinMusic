import { describe, expect, it } from 'vitest';
import { PresetImportExportService } from '../services/PresetImportExportService';
import type { PresetDto } from '../models/AudioTypes';

describe('PresetImportExportService', () => {
  it('round-trips full eqWinMusic JSON presets including autoLoudness and stereoStage', () => {
    const original: PresetDto = {
      id: 'user-studio-mix',
      name: 'Studio Late Mix',
      category: 'user',
      mode: 'expert',
      preampDb: -2.5,
      limiterEnabled: true,
      balance: -0.1,
      deviceId: null,
      bands: [
        {
          id: 'b1',
          filterType: 'lowShelf',
          frequencyHz: 85,
          gainDb: 4.5,
          qFactor: 0.71,
          channelMask: 'both',
          enabled: true,
        },
        {
          id: 'b2',
          filterType: 'peaking',
          frequencyHz: 3200,
          gainDb: -1.5,
          qFactor: 1.4,
          channelMask: 'both',
          enabled: true,
        },
      ],
      autoLoudness: { enabled: true, strength: 0.65 },
      stereoStage: { enabled: true, width: 1.18, monoBassHz: 95, crossfeed: 0.25 },
    };

    const exported = PresetImportExportService.exportPresetToJson(original);
    const imported = PresetImportExportService.parseImportedText(exported, 'fallback.json');

    expect(imported.name).toBe('Studio Late Mix');
    expect(imported.mode).toBe('expert');
    expect(imported.preampDb).toBe(-2.5);
    expect(imported.bands).toHaveLength(2);
    expect(imported.autoLoudness).toEqual({ enabled: true, strength: 0.65 });
    expect(imported.stereoStage).toEqual({
      enabled: true,
      width: 1.18,
      monoBassHz: 95,
      crossfeed: 0.25,
    });
  });

  it('parses standard EqualizerAPO / Oratory1990 .txt profiles accurately', () => {
    const apoTxt = `
# Oratory1990 Harman Target Profile
Preamp: -4.2 dB
Filter 1: ON LSC Fc 105 Hz Gain 5.5 dB Q 0.71
Filter 2: ON PK Fc 240 Hz Gain -2.3 dB Q 1.40
Filter 3: OFF PK Fc 1200 Hz Gain 1.5 dB Q 2.0
Filter 4: ON HSC Fc 8500 Hz Gain 2.0 dB Q 0.71
Filter 5: ON HPQ Fc 26 Hz Q 0.71
Filter 6: ON LPQ Fc 18500 Hz Q 0.71
Filter 7: ON NO Fc 60 Hz Q 8.0
`;

    const imported = PresetImportExportService.parseImportedText(
      apoTxt,
      'Sennheiser_HD600_Harman.txt',
    );

    expect(imported.name).toBe('Sennheiser HD600 Harman');
    expect(imported.mode).toBe('expert');
    expect(imported.preampDb).toBe(-4.2);
    expect(imported.bands).toHaveLength(7);

    expect(imported.bands[0]).toMatchObject({
      filterType: 'lowShelf',
      frequencyHz: 105,
      gainDb: 5.5,
      qFactor: 0.71,
      enabled: true,
    });
    expect(imported.bands[1]).toMatchObject({
      filterType: 'peaking',
      frequencyHz: 240,
      gainDb: -2.3,
      qFactor: 1.4,
      enabled: true,
    });
    expect(imported.bands[2]).toMatchObject({
      filterType: 'peaking',
      frequencyHz: 1200,
      enabled: false,
    });
    expect(imported.bands[3]).toMatchObject({
      filterType: 'highShelf',
      frequencyHz: 8500,
      gainDb: 2.0,
    });
    expect(imported.bands[4]).toMatchObject({
      filterType: 'highPass',
      frequencyHz: 26,
    });
    expect(imported.bands[5]).toMatchObject({
      filterType: 'lowPass',
      frequencyHz: 18500,
    });
    expect(imported.bands[6]).toMatchObject({
      filterType: 'notch',
      frequencyHz: 60,
    });
  });

  it('rejects empty or invalid preset files with descriptive errors', () => {
    expect(() => PresetImportExportService.parseImportedText('', 'empty.txt')).toThrow(/empty/i);
    expect(() => PresetImportExportService.parseImportedText('{bad json', 'broken.json')).toThrow(
      /invalid json/i,
    );
    expect(() =>
      PresetImportExportService.parseImportedText('# Only comments here', 'none.txt'),
    ).toThrow(/no valid equalizerapo/i);
  });
});
