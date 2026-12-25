import { FrequencyResponseCalculator } from '../dsp/FrequencyResponseCalculator';
import { AudioMath } from '../models/AudioMath';
import type { EpicenterDto, EqBandDto } from '../models/AudioTypes';
import type { PlotCoordinateMapper, PlotViewport } from './PlotCoordinateMapper';

export interface EpicenterOverlayOptions {
  readonly opacityScale?: number;
  readonly showBadges?: boolean;
}

/**
 * Dedicated Canvas 2D painter rendering the Dieter Rams / AudioControl burnt-orange
 * (#E8622C) Epicenter sub-harmonic restoration bell, sweep line, and 24 dB/oct PFM cutoff.
 */
export class EpicenterOverlayPainter {
  private readonly calculator: FrequencyResponseCalculator;

  constructor(calculator = new FrequencyResponseCalculator()) {
    this.calculator = calculator;
  }

  isFrequencyInZone(frequencyHz: number, epicenter: EpicenterDto): boolean {
    return (
      epicenter.enabled &&
      frequencyHz >= epicenter.pfmSubsonicHz &&
      frequencyHz <= epicenter.sweepHz * 1.45
    );
  }

  computeCurveDb(epicenter: EpicenterDto, frequencies: readonly number[]): number[] {
    const ceilingFactor = AudioMath.clamp(
      1 + (epicenter.outputCeilingDb ?? -3.0) / 16,
      0.35,
      1.0,
    );
    const sweepBand: EqBandDto = {
      id: 'epicenter-visual-sweep',
      filterType: 'peaking',
      frequencyHz: epicenter.sweepHz,
      gainDb: (epicenter.intensity / 100) * 12 * ceilingFactor,
      qFactor: AudioMath.clamp(1.55 / Math.max(epicenter.wide, 0.25), 0.7, 2.8),
      channelMask: 'both',
      enabled: true,
    };

    const pfmStage: EqBandDto = {
      id: 'epicenter-visual-pfm',
      filterType: 'highPass',
      frequencyHz: epicenter.pfmSubsonicHz,
      gainDb: 0,
      qFactor: 0.707,
      channelMask: 'both',
      enabled: true,
    };

    const sweepCurve = this.calculator.computeBandCurve(sweepBand, frequencies);
    // 24 dB/oct = two cascaded 2nd-order Butterworth high-pass stages
    const pfmSingleCurve = this.calculator.computeBandCurve(pfmStage, frequencies);

    return frequencies.map((_, idx) => sweepCurve[idx] + pfmSingleCurve[idx] * 2);
  }

  draw(
    ctx: CanvasRenderingContext2D,
    mapper: PlotCoordinateMapper,
    vp: PlotViewport,
    freqs: readonly number[],
    epicenter: EpicenterDto,
    bypass: boolean,
    options: EpicenterOverlayOptions = {},
  ): void {
    if (!epicenter.enabled || freqs.length < 2) {
      return;
    }

    const alphaScale = AudioMath.clamp(options.opacityScale ?? 1, 0.12, 1);
    const showBadges = options.showBadges ?? true;
    const curveDb = this.computeCurveDb(epicenter, freqs);
    const zeroY = mapper.dbToY(0);
    const plotBottom = vp.height - vp.padding.bottom;
    const plotRight = vp.width - vp.padding.right;

    ctx.save();

    // 1. Calibrated low-opacity Burnt Orange (#E8622C) translucent fill from 0 dB baseline
    ctx.beginPath();
    freqs.forEach((freq, idx) => {
      const x = mapper.freqToX(freq);
      const y = mapper.dbToY(curveDb[idx]);
      if (idx === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });

    ctx.save();
    ctx.lineTo(mapper.freqToX(freqs[freqs.length - 1]), zeroY);
    ctx.lineTo(mapper.freqToX(freqs[0]), zeroY);
    ctx.closePath();

    const fillGrad = ctx.createLinearGradient(0, vp.padding.top, 0, zeroY);
    const topAlpha = (bypass ? 0.08 : 0.17) * alphaScale;
    const bottomAlpha = (bypass ? 0.01 : 0.02) * alphaScale;
    fillGrad.addColorStop(0, `rgba(232, 98, 44, ${topAlpha.toFixed(3)})`);
    fillGrad.addColorStop(1, `rgba(232, 98, 44, ${bottomAlpha.toFixed(3)})`);
    ctx.fillStyle = fillGrad;
    ctx.fill();
    ctx.restore();

    // 2. Crisp 1.1px burnt-orange top ridge stroke (zero neon blur)
    const strokeAlpha = (bypass ? 0.28 : 0.85) * alphaScale;
    ctx.strokeStyle = `rgba(232, 98, 44, ${strokeAlpha.toFixed(3)})`;
    ctx.lineWidth = 1.15;
    ctx.stroke();

    // 3. Subtle vertical sweep guide tick
    const sweepX = Math.round(mapper.freqToX(epicenter.sweepHz)) + 0.5;
    ctx.beginPath();
    ctx.moveTo(sweepX, vp.padding.top + (showBadges ? 16 : 4));
    ctx.lineTo(sweepX, plotBottom);
    ctx.strokeStyle = `rgba(232, 98, 44, ${((bypass ? 0.18 : 0.42) * alphaScale).toFixed(3)})`;
    ctx.lineWidth = 0.9;
    ctx.setLineDash([2, 3]);
    ctx.stroke();
    ctx.setLineDash([]);

    if (showBadges) {
      const pillText = `EPICENTER ${Math.round(epicenter.sweepHz)}Hz`;
      ctx.font = 'bold 9px "Cascadia Code", "JetBrains Mono", ui-monospace, monospace';
      const textW = ctx.measureText(pillText).width;
      const pillW = textW + 10;
      const pillH = 14;
      const pillX = AudioMath.clamp(sweepX - pillW / 2, vp.padding.left + 2, plotRight - pillW - 2);
      const pillY = vp.padding.top + 1;

      ctx.fillStyle = bypass ? 'rgba(31, 31, 34, 0.88)' : 'rgba(54, 27, 18, 0.90)';
      ctx.strokeStyle = bypass ? 'rgba(158, 155, 148, 0.3)' : 'rgba(232, 98, 44, 0.72)';
      ctx.lineWidth = 1;
      ctx.fillRect(pillX, pillY, pillW, pillH);
      ctx.strokeRect(pillX, pillY, pillW, pillH);

      ctx.fillStyle = bypass ? 'rgba(241, 239, 234, 0.6)' : '#F5CFC0';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(pillText, pillX + pillW / 2, pillY + pillH / 2 + 0.5);
    }

    // 4. Subtle vertical PFM subsonic cutoff marker on left edge
    if (epicenter.pfmSubsonicHz >= vp.minFreqHz && epicenter.pfmSubsonicHz < epicenter.sweepHz) {
      const pfmX = Math.round(mapper.freqToX(epicenter.pfmSubsonicHz)) + 0.5;
      ctx.beginPath();
      ctx.moveTo(pfmX, zeroY - 6);
      ctx.lineTo(pfmX, plotBottom);
      ctx.strokeStyle = `rgba(78, 168, 118, ${((bypass ? 0.2 : 0.52) * alphaScale).toFixed(3)})`;
      ctx.lineWidth = 1;
      ctx.setLineDash([2, 2]);
      ctx.stroke();
      ctx.setLineDash([]);

      if (showBadges) {
        ctx.font = '8.5px "Cascadia Code", "JetBrains Mono", ui-monospace, monospace';
        ctx.fillStyle = bypass ? 'rgba(158, 155, 148, 0.48)' : 'rgba(154, 212, 179, 0.85)';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'bottom';
        ctx.fillText(`PFM ${Math.round(epicenter.pfmSubsonicHz)}Hz`, pfmX + 3, plotBottom - 3);
      }
    }

    ctx.restore();
  }
}
