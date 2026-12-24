import { FrequencyResponseCalculator } from '../dsp/FrequencyResponseCalculator';
import { AudioMath } from '../models/AudioMath';
import type { EpicenterDto, EqBandDto } from '../models/AudioTypes';
import type { PlotCoordinateMapper, PlotViewport } from './PlotCoordinateMapper';

/**
 * Dedicated Canvas 2D painter rendering the warm amber/orange Epicenter
 * sub-harmonic restoration bell, sweep frequency marker pill, and 24 dB/oct
 * PFM subsonic cutoff indicator onto the EQ frequency plot.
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
  ): void {
    if (!epicenter.enabled || freqs.length < 2) {
      return;
    }

    const curveDb = this.computeCurveDb(epicenter, freqs);
    const zeroY = mapper.dbToY(0);
    const plotBottom = vp.height - vp.padding.bottom;
    const plotRight = vp.width - vp.padding.right;

    ctx.save();

    // 1. Translucent warm amber/orange gradient shadow from 0 dB baseline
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
    if (bypass) {
      fillGrad.addColorStop(0, 'rgba(245, 158, 11, 0.14)');
      fillGrad.addColorStop(1, 'rgba(245, 158, 11, 0.01)');
    } else {
      fillGrad.addColorStop(0, 'rgba(245, 158, 11, 0.34)');
      fillGrad.addColorStop(1, 'rgba(245, 158, 11, 0.03)');
    }
    ctx.fillStyle = fillGrad;
    ctx.fill();
    ctx.restore();

    // 2. Crisp amber dashed & softly glowing contour stroke
    ctx.strokeStyle = bypass ? 'rgba(251, 191, 36, 0.35)' : 'rgba(251, 191, 36, 0.90)';
    ctx.lineWidth = 1.6;
    ctx.setLineDash([5, 3]);
    if (!bypass) {
      ctx.shadowColor = 'rgba(245, 158, 11, 0.55)';
      ctx.shadowBlur = 8;
    }
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.shadowBlur = 0;

    // 3. Vertical dashed orange Sweep marker line + EPICENTER XXHz badge
    const sweepX = Math.round(mapper.freqToX(epicenter.sweepHz)) + 0.5;
    ctx.beginPath();
    ctx.moveTo(sweepX, vp.padding.top + 14);
    ctx.lineTo(sweepX, plotBottom);
    ctx.strokeStyle = bypass ? 'rgba(245, 158, 11, 0.28)' : 'rgba(251, 146, 60, 0.72)';
    ctx.lineWidth = 1;
    ctx.setLineDash([3, 3]);
    ctx.stroke();
    ctx.setLineDash([]);

    const pillText = `EPICENTER ${Math.round(epicenter.sweepHz)}Hz`;
    ctx.font = 'bold 9px "Cascadia Code", "JetBrains Mono", ui-monospace, monospace';
    const textW = ctx.measureText(pillText).width;
    const pillW = textW + 10;
    const pillH = 14;
    const pillX = AudioMath.clamp(sweepX - pillW / 2, vp.padding.left + 2, plotRight - pillW - 2);
    const pillY = vp.padding.top + 1;

    ctx.fillStyle = bypass ? 'rgba(30, 35, 46, 0.85)' : 'rgba(120, 53, 15, 0.88)';
    ctx.strokeStyle = bypass ? 'rgba(251, 191, 36, 0.35)' : 'rgba(251, 191, 36, 0.85)';
    ctx.lineWidth = 1;
    ctx.fillRect(pillX, pillY, pillW, pillH);
    ctx.strokeRect(pillX, pillY, pillW, pillH);

    ctx.fillStyle = bypass ? 'rgba(253, 230, 138, 0.65)' : '#fef3c7';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(pillText, pillX + pillW / 2, pillY + pillH / 2 + 0.5);

    // 4. Subtle vertical PFM subsonic cutoff tick on left edge
    if (epicenter.pfmSubsonicHz >= vp.minFreqHz && epicenter.pfmSubsonicHz < epicenter.sweepHz) {
      const pfmX = Math.round(mapper.freqToX(epicenter.pfmSubsonicHz)) + 0.5;
      ctx.beginPath();
      ctx.moveTo(pfmX, zeroY - 6);
      ctx.lineTo(pfmX, plotBottom);
      ctx.strokeStyle = bypass ? 'rgba(251, 146, 60, 0.25)' : 'rgba(251, 146, 60, 0.65)';
      ctx.lineWidth = 1;
      ctx.setLineDash([2, 2]);
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.font = '8.5px "Cascadia Code", "JetBrains Mono", ui-monospace, monospace';
      ctx.fillStyle = bypass ? 'rgba(253, 186, 116, 0.45)' : 'rgba(253, 186, 116, 0.85)';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'bottom';
      ctx.fillText(`PFM ${Math.round(epicenter.pfmSubsonicHz)}Hz`, pfmX + 3, plotBottom - 3);
    }

    ctx.restore();
  }
}
