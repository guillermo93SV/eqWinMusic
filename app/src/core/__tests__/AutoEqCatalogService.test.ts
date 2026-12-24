import { describe, expect, it } from 'vitest';
import { AutoEqCatalogService } from '../services/AutoEqCatalogService';

describe('AutoEqCatalogService', () => {
  const catalog = new AutoEqCatalogService();

  it('includes popular curated headphone models', () => {
    const all = catalog.getAll();
    expect(all.length).toBeGreaterThanOrEqual(10);
    expect(catalog.getById('autoeq-sony-wh1000xm5')?.model).toBe('WH-1000XM5');
    expect(catalog.getById('autoeq-sennheiser-hd600')?.manufacturer).toBe('Sennheiser');
  });

  it('supports instant multi-token and fuzzy headphone search', () => {
    const sonyResults = catalog.search('sony xm5');
    expect(sonyResults.length).toBeGreaterThan(0);
    expect(sonyResults[0].id).toBe('autoeq-sony-wh1000xm5');

    const sennResults = catalog.search('hd 600');
    expect(sennResults[0].id).toBe('autoeq-sennheiser-hd600');

    const fuzzyResults = catalog.search('m50x');
    expect(fuzzyResults[0].id).toBe('autoeq-ath-m50x');
  });

  it('returns empty array when no profile matches and respects limit', () => {
    expect(catalog.search('nonexistent-headphone-xyz')).toEqual([]);
    expect(catalog.search('', 4)).toHaveLength(4);
  });

  it('converts AutoEQ entries into parametric PresetDto objects', () => {
    const hd600 = catalog.getById('autoeq-sennheiser-hd600')!;
    const preset = catalog.toPresetDto(hd600, 'dev-hd600-dac');

    expect(preset.category).toBe('autoeq');
    expect(preset.mode).toBe('expert');
    expect(preset.name).toBe('Sennheiser HD 600');
    expect(preset.preampDb).toBe(hd600.preampDb);
    expect(preset.deviceId).toBe('dev-hd600-dac');
    expect(preset.bands).toHaveLength(hd600.bands.length);
  });
});
