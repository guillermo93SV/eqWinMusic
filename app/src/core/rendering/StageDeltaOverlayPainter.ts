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
  sky: {
    fill: 'rgba(56, 189, 248, 0.16)',
    ghostStroke: 'rgba(125, 211, 252, 0.62)',
    pillBg: 'rgba(12, 74, 110, 0.90)',
    pillBorder: 'rgba(56, 189, 248, 0.85)',
    pillText: '#e0f2fe',
  },
  orange: {
    fill: 'rgba(249, 115, 22, 0.20)',
    ghostStroke: 'rgba(253, 186, 116, 0.66)',
    pillBg: 'rgba(124, 45, 18, 0.90)',
    pillBorder: 'rgba(249, 115, 22, 0.85)',
    pillText: '#ffedd5',
  },
  teal: {
    fill: 'rgba(45, 212, 191, 0.17)',
    ghostStroke: 'rgba(94, 234, 212, 0.64)',
    pillBg: 'rgba(17, 94, 89, 0.90)',
    pillBorder: 'rgba(45, 212, 191, 0.85)',
    pillText: '#ccfbf1',
  },
  violet: {
    fill: 'rgba(167, 139, 250, 0.18)',
    ghostStroke: 'rgba(196, 181, 253, 0.64)',
    pillBg: 'rgba(76, 29, 149, 0.90)',
    pillBorder: 'rgba(167, 139, 250, 0.85)',
    pillText: '#ede9fe',
  },
  neutral: {
    fill: 'rgba(148, 163, 184, 0.12)',
    ghostStroke: 'rgba(148, 163, 184, 0.55)',
    pillBg: 'rgba(15, 23, 42, 0.88)',
    pillBorder: 'rgba(148, 163, 184, 0.45)',
    pillText: '#e2e8f0',
  },
};

/**
 * Single-responsibility Canvas 2D painter rendering the Pre-stage dashed ghost curve,
 * translucent stage delta ribbon, and stage delta badge pill when a rack node is inspected.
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
  ): void {
    const palette = PALETTES[accent];

    if (preStageCurve && preStageCurve.length === freqs.length && freqs.length >= 2) {
      this.drawDeltaRibbon(ctx, mapper, freqs, netCurve, preStageCurve, palette);
      this.drawGhostCurve(ctx, mapper, freqs, preStageCurve, palette);
    }

    if (deltaLabel) {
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
    ctx.lineWidth = 1.4;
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
