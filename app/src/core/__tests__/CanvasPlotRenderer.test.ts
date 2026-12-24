import { describe, expect, it } from 'vitest';
import type { EqBandDto } from '../models/AudioTypes';
import { CanvasPlotRenderer } from '../rendering/CanvasPlotRenderer';

describe('CanvasPlotRenderer', () => {
  const renderer = new CanvasPlotRenderer({
    width: 500,
    height: 220,
    padding: { top: 20, right: 20, bottom: 20, left: 40 },
    minFreqHz: 20,
    maxFreqHz: 20000,
    minDb: -24,
    maxDb: 24,
  });

  it('round-trips logarithmic frequency and linear dB coordinates accurately', () => {
    for (const freq of [20, 100, 1000, 6324, 20000]) {
      const x = renderer.freqToX(freq);
      expect(renderer.xToFreq(x)).toBeCloseTo(freq, 1);
    }

    for (const db of [-24, -12, 0, 6.5, 24]) {
      const y = renderer.dbToY(db);
      expect(renderer.yToDb(y)).toBeCloseTo(db, 3);
    }
  });

  it('hit-tests the closest interactive band node within radius', () => {
    const bands: EqBandDto[] = [
      {
        id: 'b1',
        filterType: 'peaking',
        frequencyHz: 100,
        gainDb: 6,
        qFactor: 1.4,
        channelMask: 'both',
        enabled: true,
      },
      {
        id: 'b2',
        filterType: 'peaking',
        frequencyHz: 4000,
        gainDb: -4,
        qFactor: 1.4,
        channelMask: 'both',
        enabled: true,
      },
    ];

    const bx = renderer.freqToX(4000);
    const by = renderer.dbToY(-4);
    expect(renderer.hitTestNode(bx + 3, by - 2, bands, 12)?.id).toBe('b2');
    expect(renderer.hitTestNode(0, 0, bands, 10)).toBeNull();
  });
});
