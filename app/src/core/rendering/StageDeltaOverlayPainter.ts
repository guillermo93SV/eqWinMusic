import type { RackAccent } from '../models/SignalRackModel';
import type { PlotCoordinateMapper, PlotViewport } from './PlotCoordinateMapper';

interface StagePalette {
  readonly fill: string;
  readonly ghostStroke: string;
  readonly pillBg: string;
  readonly pillBorder: string;
  readonly pillText: string;
}

const PALETTES: Record<RackAccent, StagePalette> = {
  steel: {
    fill: 'rgba(91, 155, 213, 0.14)',
    ghostStroke: 'rgba(156, 198, 235, 0.65)',
    pillBg: 'rgba(26, 39, 52, 0.90)',
    pillBorder: 'rgba(91, 155, 213, 0.72)',
    pillText: '#D7E8F7',
  },
  orange: {
    fill: 'rgba(232, 98, 44, 0.16)',
    ghostStroke: 'rgba(240, 154, 118, 0.68)',
    pillBg: 'rgba(54, 27, 18, 0.90)',
    pillBorder: 'rgba(232, 98, 44, 0.75)',
    pillText: '#F5CFC0',
  },
  brass: {
    fill: 'rgba(217, 164, 65, 0.15)',
    ghostStroke: 'rgba(232, 198, 129, 0.68)',
    pillBg: 'rgba(48, 39, 20, 0.90)',
    pillBorder: 'rgba(217, 164, 65, 0.75)',
    pillText: '#F4E4C1',
  },
  rose: {
    fill: 'rgba(201, 123, 132, 0.15)',
    ghostStroke: 'rgba(232, 173, 180, 0.68)',
    pillBg: 'rgba(50, 31, 34, 0.90)',
    pillBorder: 'rgba(201, 123, 132, 0.75)',
    pillText: '#F2D9DC',
  },
  sage: {
    fill: 'rgba(78, 168, 118, 0.15)',
    ghostStroke: 'rgba(137, 204, 166, 0.68)',
    pillBg: 'rgba(22, 43, 32, 0.90)',
    pillBorder: 'rgba(78, 168, 118, 0.72)',
    pillText: '#CEEBD9',
  },
  neutral: {
    fill: 'rgba(158, 155, 148, 0.10)',
    ghostStroke: 'rgba(158, 155, 148, 0.55)',
    pillBg: 'rgba(31, 31, 34, 0.90)',
    pillBorder: 'rgba(158, 155, 148, 0.45)',
    pillText: '#F1EFEA',
  },
};

/**
 * Single-responsibility Canvas 2D painter rendering the Pre-stage dashed comparison curve
 * and translucent stage delta ribbon when a rack node is hovered or selected.
 */
export class StageDeltaOverlayPainter {
  draw(
    ctx: CanvasRenderingContext2D,
    mapper: PlotCoordinateMapper,
    vp: PlotViewport,
    freqs: readonly number[],
    netCurve: readonly number[],
    preStageCurve: readonly number[] | null,
    deltaLabel: string | null,
    accent: RackAccent,
    showBadge = false,
  ): void {
    const palette = PALETTES[accent];

    if (preStageCurve && preStageCurve.length === freqs.length && freqs.length >= 2) {
      this.drawDeltaRibbon(ctx, mapper, freqs, netCurve, preStageCurve, palette);
      this.drawGhostCurve(ctx, mapper, freqs, preStageCurve, palette);
    }

    if (showBadge && deltaLabel) {
      this.drawDeltaPill(ctx, vp, deltaLabel, palette);
    }
  }

  private drawDeltaRibbon(
    ctx: CanvasRenderingContext2D,
    mapper: PlotCoordinateMapper,
    freqs: readonly number[],
    netCurve: readonly number[],
    preStageCurve: readonly number[],
    palette: StagePalette,
  ): void {
    ctx.save();
    ctx.beginPath();
    for (let i = 0; i < freqs.length; i++) {
      const x = mapper.freqToX(freqs[i]);
      const y = mapper.dbToY(netCurve[i]);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    for (let i = freqs.length - 1; i >= 0; i--) {
      const x = mapper.freqToX(freqs[i]);
      const y = mapper.dbToY(preStageCurve[i]);
      ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.fillStyle = palette.fill;
    ctx.fill();
    ctx.restore();
  }

  private drawGhostCurve(
    ctx: CanvasRenderingContext2D,
    mapper: PlotCoordinateMapper,
    freqs: readonly number[],
    preStageCurve: readonly number[],
    palette: StagePalette,
  ): void {
    ctx.save();
    ctx.beginPath();
    for (let i = 0; i < freqs.length; i++) {
      const x = mapper.freqToX(freqs[i]);
      const y = mapper.dbToY(preStageCurve[i]);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.strokeStyle = palette.ghostStroke;
    ctx.lineWidth = 1.25;
    ctx.setLineDash([4, 4]);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();
  }

  private drawDeltaPill(
    ctx: CanvasRenderingContext2D,
    vp: PlotViewport,
    label: string,
    palette: StagePalette,
  ): void {
    ctx.save();
    ctx.font = 'bold 8.5px "Cascadia Code", "JetBrains Mono", ui-monospace, monospace';
    const textW = ctx.measureText(label).width;
    const pillW = textW + 12;
    const pillH = 15;
    const pillX = vp.padding.left + 4;
    const pillY = vp.padding.top + 2;

    ctx.fillStyle = palette.pillBg;
    ctx.strokeStyle = palette.pillBorder;
    ctx.lineWidth = 1;
    ctx.fillRect(pillX, pillY, pillW, pillH);
    ctx.strokeRect(pillX, pillY, pillW, pillH);

    ctx.fillStyle = palette.pillText;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, pillX + pillW / 2, pillY + pillH / 2 + 0.5);
    ctx.restore();
  }
}
