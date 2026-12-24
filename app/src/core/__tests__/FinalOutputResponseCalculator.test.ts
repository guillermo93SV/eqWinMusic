import { describe, expect, it, vi } from 'vitest';
import { FinalOutputResponseCalculator } from '../dsp/FinalOutputResponseCalculator';
import { EqProfileModel } from '../models/EqProfileModel';
import { FinalOutputPlotPainter } from '../rendering/FinalOutputPlotPainter';

function createMockCanvasContext() {
  const fillText = vi.fn();
  const ctx = {
    clearRect: vi.fn(),
    fillRect: vi.fn(),
    strokeRect: vi.fn(),
    beginPath: vi.fn(),
    closePath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    fill: vi.fn(),
    stroke: vi.fn(),
    save: vi.fn(),
    restore: vi.fn(),
    setLineDash: vi.fn(),
    measureText: vi.fn((text: string) => ({ width: text.length * 5.5 })),
    fillText,
    createLinearGradient: vi.fn(() => ({
      addColorStop: vi.fn(),
    })),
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

  return { ctx, fillText };
}

describe('FinalOutputResponseCalculator & FinalOutputPlotPainter', () => {
  const calculator = new FinalOutputResponseCalculator();

  it('combines preampDb, 10-band EQ, Low Shelf, Epicenter, and 24 dB/oct PFM roll-off accurately', () => {
    const profile = EqProfileModel.createDefault('advanced')
      .updateBand('iso-0-32', (b) => b.withGain(4))
      .setAuxPassFilter('low', { enabled: true, gainDb: 4, frequencyHz: 100, qFactor: 0.71 })
      .withPreampDb(-2.0)
      .withEpicenter({
        enabled: true,
        intensity: 60,
        sweepHz: 45,
        wide: 1.0,
        pfmSubsonicHz: 28,
        levelerEnabled: true,
        outputCeilingDb: -3.0,
      });

    const freqs = [15, 45, 1000, 10000];
    const curve = calculator.computeNetCurve(
      {
        bands: profile.bands.map((b) => b.toDto()),
        preampDb: profile.preampDb,
        epicenter: profile.epicenter,
        bypass: false,
      },
      freqs,
    );

    const [db15, db45, db1k, db10k] = curve;

    // 24 dB/oct PFM @ 28 Hz strongly rolls off 15 Hz subsonic energy even with stacked bass
    expect(db15).toBeLessThan(db45 - 10);
    // Stacked 32 Hz + Low Shelf + Epicenter @ 45 Hz produces clear additive bass peak above 0 dB
    expect(db45).toBeGreaterThan(6.5);
    // Mids/highs track the -2.0 dB Output Gain cleanly
    expect(db1k).toBeCloseTo(-2.0, 1);
    expect(db10k).toBeCloseTo(-2.0, 1);

    expect(calculator.computePeakOverdriveDb(curve)).toBeGreaterThan(6.5);
  });

  it('returns flat 0 dB curve when bypassed', () => {
    const profile = EqProfileModel.createDefault('basic')
      .updateBand('basic-bass', (b) => b.withGain(8))
      .withPreampDb(3)
      .withEpicenter({ enabled: true, intensity: 80 });

    const freqs = [20, 50, 1000, 10000];
    const curve = calculator.computeNetCurve(
      {
        bands: profile.bands.map((b) => b.toDto()),
        preampDb: profile.preampDb,
        epicenter: profile.epicenter,
        bypass: true,
      },
      freqs,
    );

    expect(curve).toEqual([0, 0, 0, 0]);
    expect(calculator.computePeakOverdriveDb(curve)).toBe(0);
  });

  it('renders Master Final Output plot cleanly onto Canvas 2D context', () => {
    const painter = new FinalOutputPlotPainter({ width: 460, height: 102 }, calculator);
    const { ctx, fillText } = createMockCanvasContext();

    const profile = EqProfileModel.createDefault('advanced')
      .updateBand('iso-0-32', (b) => b.withGain(6))
      .withEpicenter({ enabled: true, intensity: 50, sweepHz: 42, pfmSubsonicHz: 28 });

    painter.render(ctx, {
      bands: profile.bands.map((b) => b.toDto()),
      preampDb: 0,
      epicenter: profile.epicenter,
      bypass: false,
      spectrumBins: new Float32Array(64).fill(0.45),
    });

    const labels = fillText.mock.calls.map((c) => String(c[0]));
    expect(labels.some((l) => l.startsWith('NET PEAK +'))).toBe(true);

    // Bypass renders FLAT 0.0 dB badge cleanly
    fillText.mockClear();
    painter.render(ctx, {
      bands: profile.bands.map((b) => b.toDto()),
      preampDb: 0,
      epicenter: profile.epicenter,
      bypass: true,
    });
    expect(fillText.mock.calls.map((c) => String(c[0]))).toContain('FLAT 0.0 dB');
  });
});
