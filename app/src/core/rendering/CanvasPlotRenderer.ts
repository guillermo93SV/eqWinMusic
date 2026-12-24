import { FrequencyResponseCalculator } from '../dsp/FrequencyResponseCalculator';
import { AudioMath } from '../models/AudioMath';
import type { EpicenterDto, EqBandDto } from '../models/AudioTypes';
import { EpicenterOverlayPainter } from './EpicenterOverlayPainter';
import {
  PlotCoordinateMapper,
  type PlotPadding,
  type PlotViewport,
} from './PlotCoordinateMapper';
import { ShelfOverlayPainter } from './ShelfOverlayPainter';

export type { PlotPadding, PlotViewport };

export interface PlotRenderParams {
  readonly bands: readonly EqBandDto[];
  readonly selectedBandId: string | null;
  readonly hoveredBandId: string | null;
  readonly bypass: boolean;
  readonly interactiveNodes: boolean;
  readonly spectrumBins?: Float32Array | readonly number[];
  readonly epicenter?: EpicenterDto;
}

const GRID_FREQUENCIES = [20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000];
const GRID_DB_MARKS = [-18, -12, -6, 0, 6, 12, 18];

/**
 * Reusable OOP Canvas 2D renderer composing PlotCoordinateMapper,
 * FrequencyResponseCalculator, and EpicenterOverlayPainter to draw grid,
 * live spectrum, warm Epicenter overlay, curves, and interactive nodes.
 */
export class CanvasPlotRenderer {
  private readonly mapper: PlotCoordinateMapper;
  private readonly calculator: FrequencyResponseCalculator;
  private readonly epicenterPainter: EpicenterOverlayPainter;
  private readonly shelfPainter: ShelfOverlayPainter;

  constructor(
    viewport?: Partial<PlotViewport>,
    calculator = new FrequencyResponseCalculator(),
  ) {
    this.mapper = new PlotCoordinateMapper(viewport);
    this.calculator = calculator;
    this.epicenterPainter = new EpicenterOverlayPainter(calculator);
    this.shelfPainter = new ShelfOverlayPainter(calculator);
  }

  setSize(width: number, height: number): void {
    this.mapper.setSize(width, height);
  }

  getViewport(): PlotViewport {
    return this.mapper.getViewport();
  }

  freqToX(frequencyHz: number): number {
    return this.mapper.freqToX(frequencyHz);
  }

  xToFreq(x: number): number {
    return this.mapper.xToFreq(x);
  }

  dbToY(db: number): number {
    return this.mapper.dbToY(db);
  }

  yToDb(y: number): number {
    return this.mapper.yToDb(y);
  }

  hitTestNode(x: number, y: number, bands: readonly EqBandDto[], hitRadius = 14): EqBandDto | null {
    return this.mapper.hitTestNode(x, y, bands, hitRadius);
  }

  render(ctx: CanvasRenderingContext2D, params: PlotRenderParams): void {
    const vp = this.mapper.getViewport();
    ctx.clearRect(0, 0, vp.width, vp.height);

    this.drawBackground(ctx, vp);
    this.drawGrid(ctx, vp);

    if (params.spectrumBins && params.spectrumBins.length > 0) {
      this.drawSpectrum(ctx, vp, params.spectrumBins, params.bypass, params.epicenter);
    }

    const points = Math.min(240, Math.max(96, Math.floor(vp.width * 0.65)));
    const freqs = this.calculator.generateLogFrequencies(points, vp.minFreqHz, vp.maxFreqHz);

    this.shelfPainter.draw(ctx, this.mapper, vp, freqs, params.bands, params.bypass);

    if (params.epicenter?.enabled) {
      this.drawEpicenterOverlay(ctx, vp, freqs, params.epicenter, params.bypass);
    }

    if (params.selectedBandId) {
      const selected = params.bands.find((b) => b.id === params.selectedBandId);
      if (selected?.enabled) {
        this.drawBandCurve(ctx, selected, freqs, params.bypass);
      }
    }

    this.drawCompositeCurve(ctx, vp, params.bands, freqs, params.bypass);

    if (params.interactiveNodes) {
      this.drawNodes(ctx, params.bands, params.selectedBandId, params.hoveredBandId, params.bypass);
    }
  }

  private drawEpicenterOverlay(
    ctx: CanvasRenderingContext2D,
    vp: PlotViewport,
    freqs: readonly number[],
    epicenter: EpicenterDto,
    bypass: boolean,
  ): void {
    this.epicenterPainter.draw(ctx, this.mapper, vp, freqs, epicenter, bypass);
  }

  private drawBackground(ctx: CanvasRenderingContext2D, vp: PlotViewport): void {
    const grad = ctx.createLinearGradient(0, 0, 0, vp.height);
    grad.addColorStop(0, '#12161d');
    grad.addColorStop(1, '#0d1016');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, vp.width, vp.height);
  }

  private drawGrid(ctx: CanvasRenderingContext2D, vp: PlotViewport): void {
    const plotBottom = vp.height - vp.padding.bottom;
    const plotRight = vp.width - vp.padding.right;

    ctx.save();
    ctx.font = '10px "Cascadia Code", "JetBrains Mono", ui-monospace, monospace';

    for (const db of GRID_DB_MARKS) {
      const y = Math.round(this.dbToY(db)) + 0.5;
      ctx.beginPath();
      ctx.moveTo(vp.padding.left, y);
      ctx.lineTo(plotRight, y);
      ctx.strokeStyle = db === 0 ? 'rgba(255, 255, 255, 0.18)' : 'rgba(255, 255, 255, 0.05)';
      ctx.lineWidth = db === 0 ? 1 : 0.75;
      ctx.stroke();

      if (db % 12 === 0 || db === 0) {
        ctx.fillStyle = db === 0 ? 'rgba(226, 232, 240, 0.68)' : 'rgba(148, 163, 184, 0.5)';
        ctx.textAlign = 'right';
        ctx.textBaseline = 'middle';
        ctx.fillText(db > 0 ? `+${db}` : `${db}`, vp.padding.left - 6, y);
      }
    }

    for (const freq of GRID_FREQUENCIES) {
      const x = Math.round(this.freqToX(freq)) + 0.5;
      ctx.beginPath();
      ctx.moveTo(x, vp.padding.top);
      ctx.lineTo(x, plotBottom);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.05)';
      ctx.lineWidth = 0.75;
      ctx.stroke();

      if (freq !== 20 && freq !== 20000) {
        ctx.fillStyle = 'rgba(148, 163, 184, 0.55)';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        ctx.fillText(AudioMath.formatFrequencyShort(freq), x, plotBottom + 6);
      }
    }
    ctx.restore();
  }

  private drawSpectrum(
    ctx: CanvasRenderingContext2D,
    vp: PlotViewport,
    bins: Float32Array | readonly number[],
    bypass: boolean,
    epicenter?: EpicenterDto,
  ): void {
    const plotW = vp.width - vp.padding.left - vp.padding.right;
    const plotBottom = vp.height - vp.padding.bottom;
    const plotH = plotBottom - vp.padding.top;
    const barW = Math.max(1.5, plotW / bins.length - 1.5);

    ctx.save();
    const baseGrad = ctx.createLinearGradient(0, vp.padding.top, 0, plotBottom);
    baseGrad.addColorStop(0, bypass ? 'rgba(148, 163, 184, 0.18)' : 'rgba(46, 230, 197, 0.30)');
    baseGrad.addColorStop(0.55, bypass ? 'rgba(148, 163, 184, 0.08)' : 'rgba(20, 184, 166, 0.14)');
    baseGrad.addColorStop(1, 'rgba(20, 184, 166, 0.02)');

    let amberGrad: CanvasGradient | null = null;
    if (epicenter?.enabled && !bypass) {
      amberGrad = ctx.createLinearGradient(0, vp.padding.top, 0, plotBottom);
      amberGrad.addColorStop(0, 'rgba(245, 158, 11, 0.48)');
      amberGrad.addColorStop(0.6, 'rgba(245, 158, 11, 0.22)');
      amberGrad.addColorStop(1, 'rgba(245, 158, 11, 0.04)');
    }

    for (let i = 0; i < bins.length; i++) {
      const barH = AudioMath.clamp(bins[i], 0, 1) * plotH * 0.9;
      const x = vp.padding.left + (i / bins.length) * plotW;
      const centerFreq = this.xToFreq(x + barW * 0.5);
      const inEpicenterZone =
        amberGrad !== null &&
        epicenter !== undefined &&
        this.epicenterPainter.isFrequencyInZone(centerFreq, epicenter);

      ctx.fillStyle = inEpicenterZone ? amberGrad! : baseGrad;
      ctx.fillRect(x, plotBottom - barH, barW, barH);
    }
    ctx.restore();
  }

  private drawBandCurve(
    ctx: CanvasRenderingContext2D,
    band: EqBandDto,
    freqs: readonly number[],
    bypass: boolean,
  ): void {
    const mags = this.calculator.computeBandCurve(band, freqs);
    const zeroY = this.dbToY(0);

    ctx.save();
    this.traceCurvePath(ctx, freqs, mags);
    ctx.strokeStyle = bypass ? 'rgba(148, 163, 184, 0.3)' : 'rgba(56, 189, 248, 0.45)';
    ctx.lineWidth = 1.25;
    ctx.setLineDash([4, 3]);
    ctx.stroke();

    ctx.lineTo(this.freqToX(freqs[freqs.length - 1]), zeroY);
    ctx.lineTo(this.freqToX(freqs[0]), zeroY);
    ctx.closePath();
    ctx.fillStyle = bypass ? 'rgba(148, 163, 184, 0.04)' : 'rgba(56, 189, 248, 0.09)';
    ctx.fill();
    ctx.restore();
  }

  private drawCompositeCurve(
    ctx: CanvasRenderingContext2D,
    vp: PlotViewport,
    bands: readonly EqBandDto[],
    freqs: readonly number[],
    bypass: boolean,
  ): void {
    const curve = this.calculator.computeCompositeCurve(bands, freqs);
    const zeroY = this.dbToY(0);

    ctx.save();
    this.traceCurvePath(ctx, freqs, curve);

    ctx.save();
    ctx.lineTo(this.freqToX(freqs[freqs.length - 1]), zeroY);
    ctx.lineTo(this.freqToX(freqs[0]), zeroY);
    ctx.closePath();
    const fillGrad = ctx.createLinearGradient(0, vp.padding.top, 0, vp.height);
    fillGrad.addColorStop(0, bypass ? 'rgba(148, 163, 184, 0.14)' : 'rgba(46, 230, 197, 0.24)');
    fillGrad.addColorStop(0.5, bypass ? 'rgba(148, 163, 184, 0.04)' : 'rgba(46, 230, 197, 0.07)');
    fillGrad.addColorStop(1, bypass ? 'rgba(148, 163, 184, 0.02)' : 'rgba(56, 189, 248, 0.14)');
    ctx.fillStyle = fillGrad;
    ctx.fill();
    ctx.restore();

    ctx.strokeStyle = bypass ? '#64748b' : '#2ee6c5';
    ctx.lineWidth = 2.2;
    ctx.lineJoin = 'round';
    if (!bypass) {
      ctx.shadowColor = 'rgba(46, 230, 197, 0.55)';
      ctx.shadowBlur = 10;
    }
    ctx.stroke();
    ctx.restore();
  }

  private drawNodes(
    ctx: CanvasRenderingContext2D,
    bands: readonly EqBandDto[],
    selectedId: string | null,
    hoveredId: string | null,
    bypass: boolean,
  ): void {
    ctx.save();
    bands.forEach((band, idx) => {
      const x = this.freqToX(band.frequencyHz);
      const y = this.dbToY(band.gainDb);
      const isSelected = band.id === selectedId;
      const radius = isSelected ? 8.5 : band.id === hoveredId ? 7.5 : 6;

      if (isSelected && !bypass) {
        ctx.beginPath();
        ctx.arc(x, y, radius + 5, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(46, 230, 197, 0.18)';
        ctx.fill();
      }

      ctx.beginPath();
      ctx.arc(x, y, radius, 0, Math.PI * 2);
      const [fill, stroke] = this.resolveNodeColors(band, isSelected, bypass);
      ctx.fillStyle = fill;
      ctx.strokeStyle = stroke;
      ctx.lineWidth = isSelected ? 2 : 1.5;
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = isSelected ? '#091116' : '#e2e8f0';
      ctx.font = 'bold 8.5px "Segoe UI", system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(idx + 1), x, y + 0.5);
    });
    ctx.restore();
  }

  private traceCurvePath(
    ctx: CanvasRenderingContext2D,
    freqs: readonly number[],
    mags: readonly number[],
  ): void {
    ctx.beginPath();
    freqs.forEach((freq, idx) => {
      const x = this.freqToX(freq);
      const y = this.dbToY(mags[idx]);
      if (idx === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
  }

  private resolveNodeColors(
    band: EqBandDto,
    isSelected: boolean,
    bypass: boolean,
  ): [string, string] {
    if (!band.enabled || bypass) return ['#334155', '#64748b'];
    if (band.channelMask === 'left') return [isSelected ? '#38bdf8' : '#0284c7', '#e0f2fe'];
    if (band.channelMask === 'right') return [isSelected ? '#fbbf24' : '#d97706', '#fef3c7'];
    return [isSelected ? '#2ee6c5' : '#0f766e', isSelected ? '#ffffff' : '#99f6e4'];
  }
}
