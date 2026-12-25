import { FrequencyResponseCalculator } from '../dsp/FrequencyResponseCalculator';
import { AudioMath } from '../models/AudioMath';
import type { EqBandDto } from '../models/AudioTypes';
import { AUX_HIGH_BAND_ID, AUX_LOW_BAND_ID } from '../models/EqModeTemplates';
import type { PlotCoordinateMapper, PlotViewport } from './PlotCoordinateMapper';

export interface ShelfOverlayOptions {
  readonly opacityScale?: number;
  readonly showBadges?: boolean;
}

interface ShelfStyle {
  readonly rgb: string;
  readonly pillBg: string;
  readonly pillBorder: string;
  readonly pillText: string;
  readonly side: 'left' | 'right';
}

// Low Shelf: Precision Steel Blue (#5B9BD5)
const LOW_SHELF_STYLE: ShelfStyle = {
  rgb: '91, 155, 213',
  pillBg: 'rgba(26, 39, 52, 0.90)',
  pillBorder: 'rgba(91, 155, 213, 0.72)',
  pillText: '#D7E8F7',
  side: 'left',
};

// High Shelf: Warm Copper-Rose (#C97B84)
const HIGH_SHELF_STYLE: ShelfStyle = {
  rgb: '201, 123, 132',
  pillBg: 'rgba(50, 31, 34, 0.90)',
  pillBorder: 'rgba(201, 123, 132, 0.72)',
  pillText: '#F2D9DC',
  side: 'right',
};

/**
 * Single-responsibility Canvas 2D painter rendering translucent Steel-Blue (Low Shelf)
 * and Copper-Rose (High Shelf) calibrated curve shadows and crisp 1px top ridges.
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
    options: ShelfOverlayOptions = {},
  ): void {
    if (freqs.length < 2) {
      return;
    }

    const lowBand = bands.find((b) => b.id === AUX_LOW_BAND_ID && b.enabled);
    if (lowBand) {
      this.drawSingleContour(ctx, mapper, vp, freqs, lowBand, LOW_SHELF_STYLE, bypass, options);
    }

    const highBand = bands.find((b) => b.id === AUX_HIGH_BAND_ID && b.enabled);
    if (highBand) {
      this.drawSingleContour(ctx, mapper, vp, freqs, highBand, HIGH_SHELF_STYLE, bypass, options);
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
    options: ShelfOverlayOptions,
  ): void {
    const alphaScale = AudioMath.clamp(options.opacityScale ?? 1, 0.12, 1);
    const showBadges = options.showBadges ?? true;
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

    // Calibrated low-opacity shadow fill between contour and 0 dB baseline
    ctx.save();
    ctx.lineTo(mapper.freqToX(freqs[freqs.length - 1]), zeroY);
    ctx.lineTo(mapper.freqToX(freqs[0]), zeroY);
    ctx.closePath();

    const grad = ctx.createLinearGradient(0, vp.padding.top, 0, vp.height - vp.padding.bottom);
    const peakAlpha = (bypass ? 0.06 : 0.15) * alphaScale;
    const midAlpha = (bypass ? 0.015 : 0.02) * alphaScale;
    const rgb = bypass ? '158, 155, 148' : style.rgb;
    grad.addColorStop(0, `rgba(${rgb}, ${peakAlpha.toFixed(3)})`);
    grad.addColorStop(0.5, `rgba(${rgb}, ${midAlpha.toFixed(3)})`);
    grad.addColorStop(1, `rgba(${rgb}, ${peakAlpha.toFixed(3)})`);
    ctx.fillStyle = grad;
    ctx.fill();
    ctx.restore();

    // Crisp 1px colored ridge line
    const strokeAlpha = (bypass ? 0.28 : 0.78) * alphaScale;
    ctx.strokeStyle = `rgba(${rgb}, ${strokeAlpha.toFixed(3)})`;
    ctx.lineWidth = 1.05;
    ctx.stroke();

    if (showBadges) {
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

      ctx.fillStyle = bypass ? 'rgba(31, 31, 34, 0.85)' : style.pillBg;
      ctx.strokeStyle = bypass ? 'rgba(158, 155, 148, 0.35)' : style.pillBorder;
      ctx.lineWidth = 1;
      ctx.fillRect(pillX, pillY, pillW, pillH);
      ctx.strokeRect(pillX, pillY, pillW, pillH);

      ctx.fillStyle = bypass ? 'rgba(241, 239, 234, 0.6)' : style.pillText;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, pillX + pillW / 2, pillY + pillH / 2 + 0.5);
    }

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
