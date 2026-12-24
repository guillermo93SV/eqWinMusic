import { FrequencyResponseCalculator } from '../dsp/FrequencyResponseCalculator';
import { AudioMath } from '../models/AudioMath';
import type { EqBandDto } from '../models/AudioTypes';
import { AUX_HIGH_BAND_ID, AUX_LOW_BAND_ID } from '../models/EqModeTemplates';
import type { PlotCoordinateMapper, PlotViewport } from './PlotCoordinateMapper';

interface ShelfStyle {
  readonly fillTop: string;
  readonly fillBottom: string;
  readonly stroke: string;
  readonly pillBg: string;
  readonly pillBorder: string;
  readonly pillText: string;
  readonly side: 'left' | 'right';
}

const LOW_SHELF_STYLE: ShelfStyle = {
  fillTop: 'rgba(56, 189, 248, 0.24)',
  fillBottom: 'rgba(56, 189, 248, 0.02)',
  stroke: 'rgba(56, 189, 248, 0.85)',
  pillBg: 'rgba(12, 74, 110, 0.88)',
  pillBorder: 'rgba(56, 189, 248, 0.82)',
  pillText: '#e0f2fe',
  side: 'left',
};

const HIGH_SHELF_STYLE: ShelfStyle = {
  fillTop: 'rgba(167, 139, 250, 0.24)',
  fillBottom: 'rgba(167, 139, 250, 0.02)',
  stroke: 'rgba(167, 139, 250, 0.85)',
  pillBg: 'rgba(76, 29, 149, 0.88)',
  pillBorder: 'rgba(167, 139, 250, 0.82)',
  pillText: '#ede9fe',
  side: 'right',
};

/**
 * Single-responsibility Canvas 2D painter rendering translucent sky-blue (Low Shelf / Cut)
 * and violet (High Shelf / Cut) curve shadows and pill labels beneath the composite EQ curve.
 */
export class ShelfOverlayPainter {
  private readonly calculator: FrequencyResponseCalculator;

  constructor(calculator = new FrequencyResponseCalculator()) {
    this.calculator = calculator;
  }

  draw(
    ctx: CanvasRenderingContext2D,
    mapper: PlotCoordinateMapper,
    vp: PlotViewport,
    freqs: readonly number[],
    bands: readonly EqBandDto[],
    bypass: boolean,
  ): void {
    if (freqs.length < 2) {
      return;
    }

    const lowBand = bands.find((b) => b.id === AUX_LOW_BAND_ID && b.enabled);
    if (lowBand) {
      this.drawSingleContour(ctx, mapper, vp, freqs, lowBand, LOW_SHELF_STYLE, bypass);
    }

    const highBand = bands.find((b) => b.id === AUX_HIGH_BAND_ID && b.enabled);
    if (highBand) {
      this.drawSingleContour(ctx, mapper, vp, freqs, highBand, HIGH_SHELF_STYLE, bypass);
    }
  }

  private drawSingleContour(
    ctx: CanvasRenderingContext2D,
    mapper: PlotCoordinateMapper,
    vp: PlotViewport,
    freqs: readonly number[],
    band: EqBandDto,
    style: ShelfStyle,
    bypass: boolean,
  ): void {
    const curveDb = this.calculator.computeBandCurve(band, freqs);
    const zeroY = mapper.dbToY(0);
    const plotRight = vp.width - vp.padding.right;

    ctx.save();

    ctx.beginPath();
    freqs.forEach((freq, idx) => {
      const x = mapper.freqToX(freq);
      const y = mapper.dbToY(curveDb[idx]);
      if (idx === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });

    // Translucent shadow fill between contour and 0 dB line
    ctx.save();
    ctx.lineTo(mapper.freqToX(freqs[freqs.length - 1]), zeroY);
    ctx.lineTo(mapper.freqToX(freqs[0]), zeroY);
    ctx.closePath();

    const grad = ctx.createLinearGradient(0, vp.padding.top, 0, vp.height - vp.padding.bottom);
    grad.addColorStop(0, bypass ? 'rgba(148, 163, 184, 0.10)' : style.fillTop);
    grad.addColorStop(0.5, bypass ? 'rgba(148, 163, 184, 0.03)' : style.fillBottom);
    grad.addColorStop(1, bypass ? 'rgba(148, 163, 184, 0.10)' : style.fillTop);
    ctx.fillStyle = grad;
    ctx.fill();
    ctx.restore();

    // Dashed contour stroke
    ctx.strokeStyle = bypass ? 'rgba(148, 163, 184, 0.35)' : style.stroke;
    ctx.lineWidth = 1.5;
    ctx.setLineDash([4, 3]);
    ctx.stroke();
    ctx.setLineDash([]);

    // Compact corner pill badge
    const label = this.formatBadgeLabel(band, style.side);
    ctx.font = 'bold 8.5px "Cascadia Code", "JetBrains Mono", ui-monospace, monospace';
    const textW = ctx.measureText(label).width;
    const pillW = textW + 10;
    const pillH = 14;
    const pillY = vp.padding.top + 2;
    const pillX =
      style.side === 'left'
        ? vp.padding.left + 4
        : Math.max(vp.padding.left + 4, plotRight - pillW - 4);

    ctx.fillStyle = bypass ? 'rgba(30, 35, 46, 0.85)' : style.pillBg;
    ctx.strokeStyle = bypass ? 'rgba(148, 163, 184, 0.35)' : style.pillBorder;
    ctx.lineWidth = 1;
    ctx.fillRect(pillX, pillY, pillW, pillH);
    ctx.strokeRect(pillX, pillY, pillW, pillH);

    ctx.fillStyle = bypass ? 'rgba(203, 213, 225, 0.65)' : style.pillText;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, pillX + pillW / 2, pillY + pillH / 2 + 0.5);

    ctx.restore();
  }

  private formatBadgeLabel(band: EqBandDto, side: 'left' | 'right'): string {
    const prefix = side === 'left' ? 'LOW' : 'HIGH';
    if (band.filterType === 'highPass' || band.filterType === 'lowPass') {
      const freqStr = AudioMath.formatFrequency(band.frequencyHz).replace(/\s+/g, '');
      return `${prefix} CUT ${freqStr}`;
    }
    const normalized = Math.abs(band.gainDb) < 0.05 ? 0 : band.gainDb;
    const sign = normalized > 0 ? '+' : '';
    return `${prefix} ${sign}${normalized.toFixed(1)}dB`;
  }
}
