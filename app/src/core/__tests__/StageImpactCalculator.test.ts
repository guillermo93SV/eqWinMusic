import { describe, expect, it, vi } from 'vitest';
import { FinalOutputResponseCalculator } from '../dsp/FinalOutputResponseCalculator';
import { StageImpactCalculator } from '../dsp/StageImpactCalculator';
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

describe('StageImpactCalculator & Master Visualizer Pre/Post Overlay', () => {
  const netCalc = new FinalOutputResponseCalculator();
  const impactCalc = new StageImpactCalculator(netCalc);
  const freqs = [20, 45, 100, 1000, 10000];

  it('computes accurate Pre-stage ghost curve and delta label for Epicenter stage', () => {
    const profile = EqProfileModel.createDefault('advanced')
      .updateBand('iso-0-32', (b) => b.withGain(3))
      .withEpicenter({ enabled: true, intensity: 55, sweepHz: 45, wide: 1.0, pfmSubsonicHz: 26 });

    const res = impactCalc.compute(
      {
        bands: profile.bands.map((b) => b.toDto()),
        preampDb: 0,
        epicenter: profile.epicenter,
        bypass: false,
        highlightedStage: 'epicenter',
      },
      freqs,
    );

    expect(res.preStageCurve).not.toBeNull();
    // At 45 Hz (index 1), net curve includes Epicenter boost above pre-stage curve
    expect(res.netCurve[1]).toBeGreaterThan(res.preStageCurve![1] + 2);
    // At 1 kHz (index 3), Epicenter impact is ~0 dB
    expect(res.netCurve[3]).toBeCloseTo(res.preStageCurve![3], 1);
    expect(res.stageAccent).toBe('orange');
    expect(res.stageDeltaLabel).toMatch(/^EPICENTER \+\d+\.\d dB @ 45 Hz$/);
  });

  it('computes Pre-stage ghost curve for EQ, Auto-Leveler, and Output stages', () => {
    const profile = EqProfileModel.createDefault('advanced')
      .updateBand('iso-5-1000', (b) => b.withGain(6))
      .withPreampDb(-2.5)
      .withLimiterEnabled(true)
      .withEpicenter({ enabled: true, intensity: 40, sweepHz: 42, pfmSubsonicHz: 28 });
    const bandDtos = profile.bands.map((b) => b.toDto());

    const eqImpact = impactCalc.compute(
      {
        bands: bandDtos,
        preampDb: profile.preampDb,
        epicenter: profile.epicenter,
        bypass: false,
        highlightedStage: 'eq',
      },
      freqs,
    );
    expect(eqImpact.preStageCurve).not.toBeNull();
    expect(eqImpact.netCurve[3] - eqImpact.preStageCurve![3]).toBeCloseTo(6, 0.5);
    expect(eqImpact.stageDeltaLabel).toContain('EQ PEAK +');

    const lvlImpact = impactCalc.compute(
      {
        bands: bandDtos,
        preampDb: profile.preampDb,
        epicenter: profile.epicenter,
        bypass: false,
        highlightedStage: 'leveler',
        inputLevelerEnabled: true,
        inputLevelerGainDb: 3.2,
      },
      freqs,
    );
    expect(lvlImpact.preStageCurve).not.toBeNull();
    expect(lvlImpact.netCurve[3] - lvlImpact.preStageCurve![3]).toBeCloseTo(3.2, 2);
    expect(lvlImpact.stageDeltaLabel).toBe('LEVELER +3.2 dB');

    const outImpact = impactCalc.compute(
      {
        bands: bandDtos,
        preampDb: profile.preampDb,
        epicenter: profile.epicenter,
        bypass: false,
        highlightedStage: 'output',
        limiterEnabled: true,
        limiterGainReductionDb: -1.3,
      },
      freqs,
    );
    expect(outImpact.preStageCurve).not.toBeNull();
    expect(outImpact.netCurve[3] - outImpact.preStageCurve![3]).toBeCloseTo(-2.5, 1);
    expect(outImpact.stageDeltaLabel).toBe('PFM 28 Hz · GR -1.3 dB');
  });

  it('renders always-on stage shadows with focus-dimming and clean NET PEAK readout', () => {
    const painter = new FinalOutputPlotPainter({ width: 580, height: 148 }, netCalc);
    const { ctx, fillText } = createMockCanvasContext();

    const profile = EqProfileModel.createDefault('advanced')
      .updateBand('iso-0-32', (b) => b.withGain(4))
      .setAuxPassFilter('low', { enabled: true, gainDb: 3.5, frequencyHz: 100 })
      .withEpicenter({ enabled: true, intensity: 50, sweepHz: 52, pfmSubsonicHz: 26 });

    painter.render(ctx, {
      bands: profile.bands.map((b) => b.toDto()),
      preampDb: 0,
      epicenter: profile.epicenter,
      bypass: false,
      spectrumBins: new Float32Array(64).fill(0.4),
      highlightedStage: 'epicenter',
      showStagePillOnCanvas: false,
    });

    const labels = fillText.mock.calls.map((c) => String(c[0]));
    // Clean graph without floating stage pill box when showStagePillOnCanvas is false
    expect(labels.some((l) => l.startsWith('EPICENTER +'))).toBe(false);
    expect(labels.some((l) => l.startsWith('NET PEAK +'))).toBe(true);
  });
});
