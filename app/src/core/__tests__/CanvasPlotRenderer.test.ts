import { describe, expect, it, vi } from 'vitest';
import type { EqBandDto } from '../models/AudioTypes';
import { CanvasPlotRenderer } from '../rendering/CanvasPlotRenderer';
import { EpicenterOverlayPainter } from '../rendering/EpicenterOverlayPainter';

function createMockCanvasContext() {
  const gradientStops: string[] = [];
  const createLinearGradient = vi.fn(() => ({
    addColorStop: vi.fn((_offset: number, color: string) => {
      gradientStops.push(color);
    }),
  }));

  const fillText = vi.fn();
  const ctx = {
    clearRect: vi.fn(),
    fillRect: vi.fn(),
    strokeRect: vi.fn(),
    beginPath: vi.fn(),
    closePath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    arc: vi.fn(),
    fill: vi.fn(),
    stroke: vi.fn(),
    save: vi.fn(),
    restore: vi.fn(),
    setLineDash: vi.fn(),
    measureText: vi.fn((text: string) => ({ width: text.length * 6 })),
    fillText,
    createLinearGradient,
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    lineJoin: 'round',
    font: '',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    shadowColor: '',
    shadowBlur: 0,
  } as unknown as CanvasRenderingContext2D;

  return { ctx, fillText, gradientStops };
}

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

  it('renders the warm orange Epicenter overlay shadow, sweep badge, and PFM cutoff cleanly', () => {
    const { ctx, fillText, gradientStops } = createMockCanvasContext();

    renderer.render(ctx, {
      bands: [],
      selectedBandId: null,
      hoveredBandId: null,
      bypass: false,
      interactiveNodes: false,
      spectrumBins: new Float32Array(64).fill(0.5),
      epicenter: {
        enabled: true,
        intensity: 50,
        sweepHz: 45,
        wide: 1.05,
        pfmSubsonicHz: 28,
        levelerEnabled: true,
        outputCeilingDb: -3.0,
      },
    });

    const renderedLabels = fillText.mock.calls.map((call) => call[0]);
    expect(renderedLabels).toContain('EPICENTER 45Hz');
    expect(renderedLabels).toContain('PFM 28Hz');
    expect(gradientStops.some((c) => c.includes('245, 158, 11'))).toBe(true);
  });

  it('scales the Epicenter visual bell height cleanly with outputCeilingDb', () => {
    const painter = new EpicenterOverlayPainter();
    const freqs = [45];

    const fullCeiling = painter.computeCurveDb(
      {
        enabled: true,
        intensity: 80,
        sweepHz: 45,
        wide: 1.0,
        pfmSubsonicHz: 20,
        levelerEnabled: true,
        outputCeilingDb: 0,
      },
      freqs,
    )[0];

    const loweredCeiling = painter.computeCurveDb(
      {
        enabled: true,
        intensity: 80,
        sweepHz: 45,
        wide: 1.0,
        pfmSubsonicHz: 20,
        levelerEnabled: true,
        outputCeilingDb: -12,
      },
      freqs,
    )[0];

    expect(fullCeiling).toBeGreaterThan(loweredCeiling + 3);
    expect(loweredCeiling).toBeGreaterThan(0);
  });

  it('renders translucent Low Shelf (sky-blue) and High Shelf (violet) curve shadows cleanly', () => {
    const { ctx, fillText, gradientStops } = createMockCanvasContext();

    renderer.render(ctx, {
      bands: [
        {
          id: 'aux-hpf',
          filterType: 'lowShelf',
          frequencyHz: 100,
          gainDb: 4.0,
          qFactor: 0.71,
          channelMask: 'both',
          enabled: true,
        },
        {
          id: 'aux-lpf',
          filterType: 'highShelf',
          frequencyHz: 8000,
          gainDb: 3.5,
          qFactor: 0.71,
          channelMask: 'both',
          enabled: true,
        },
      ],
      selectedBandId: null,
      hoveredBandId: null,
      bypass: false,
      interactiveNodes: false,
    });

    const renderedLabels = fillText.mock.calls.map((call) => call[0]);
    expect(renderedLabels).toContain('LOW +4.0dB');
    expect(renderedLabels).toContain('HIGH +3.5dB');
    expect(gradientStops.some((c) => c.includes('56, 189, 248'))).toBe(true);
    expect(gradientStops.some((c) => c.includes('167, 139, 250'))).toBe(true);
  });
});
