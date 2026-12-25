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
 * Reusable OOP Canvas 2D renderer ("Warm Studio Graphite & Brass") for interactive
 * Expert Parametric EQ editing with node hit-testing and stage overlays.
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
      this.epicenterPainter.draw(ctx, this.mapper, vp, freqs, params.epicenter, params.bypass);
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

  private drawBackground(ctx: CanvasRenderingContext2D, vp: PlotViewport): void {
    const grad = ctx.createLinearGradient(0, 0, 0, vp.height);
    grad.addColorStop(0, '#141416');
    grad.addColorStop(1, '#0F0F11');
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
      ctx.strokeStyle = db === 0 ? 'rgba(241, 239, 234, 0.18)' : 'rgba(241, 239, 234, 0.05)';
      ctx.lineWidth = db === 0 ? 1 : 0.75;
      ctx.stroke();

      if (db % 12 === 0 || db === 0) {
        ctx.fillStyle = db === 0 ? 'rgba(241, 239, 234, 0.65)' : 'rgba(158, 155, 148, 0.48)';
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
      ctx.strokeStyle = 'rgba(241, 239, 234, 0.045)';
      ctx.lineWidth = 0.75;
      ctx.stroke();

      if (freq !== 20 && freq !== 20000) {
        ctx.fillStyle = 'rgba(158, 155, 148, 0.52)';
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
    baseGrad.addColorStop(0, bypass ? 'rgba(158, 155, 148, 0.16)' : 'rgba(217, 164, 65, 0.24)');
    baseGrad.addColorStop(0.6, bypass ? 'rgba(158, 155, 148, 0.06)' : 'rgba(78, 168, 118, 0.12)');
    baseGrad.addColorStop(1, 'rgba(78, 168, 118, 0.02)');

    let orangeGrad: CanvasGradient | null = null;
    if (epicenter?.enabled && !bypass) {
      orangeGrad = ctx.createLinearGradient(0, vp.padding.top, 0, plotBottom);
      orangeGrad.addColorStop(0, 'rgba(232, 98, 44, 0.36)');
      orangeGrad.addColorStop(0.6, 'rgba(232, 98, 44, 0.16)');
      orangeGrad.addColorStop(1, 'rgba(232, 98, 44, 0.03)');
    }

    for (let i = 0; i < bins.length; i++) {
      const barH = AudioMath.clamp(bins[i], 0, 1) * plotH * 0.88;
      const x = vp.padding.left + (i / bins.length) * plotW;
      const centerFreq = this.xToFreq(x + barW * 0.5);
      const inEpicenterZone =
        orangeGrad !== null &&
        epicenter !== undefined &&
        this.epicenterPainter.isFrequencyInZone(centerFreq, epicenter);

      ctx.fillStyle = inEpicenterZone ? orangeGrad! : baseGrad;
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
    ctx.strokeStyle = bypass ? 'rgba(158, 155, 148, 0.3)' : 'rgba(91, 155, 213, 0.55)';
    ctx.lineWidth = 1.2;
    ctx.setLineDash([4, 3]);
    ctx.stroke();

    ctx.lineTo(this.freqToX(freqs[freqs.length - 1]), zeroY);
    ctx.lineTo(this.freqToX(freqs[0]), zeroY);
    ctx.closePath();
    ctx.fillStyle = bypass ? 'rgba(158, 155, 148, 0.04)' : 'rgba(91, 155, 213, 0.10)';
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
    fillGrad.addColorStop(0, bypass ? 'rgba(158, 155, 148, 0.10)' : 'rgba(217, 164, 65, 0.18)');
    fillGrad.addColorStop(0.5, bypass ? 'rgba(158, 155, 148, 0.03)' : 'rgba(217, 164, 65, 0.05)');
    fillGrad.addColorStop(1, bypass ? 'rgba(158, 155, 148, 0.02)' : 'rgba(91, 155, 213, 0.10)');
    ctx.fillStyle = fillGrad;
    ctx.fill();
    ctx.restore();

    ctx.strokeStyle = bypass ? '#6C6A64' : '#D9A441';
    ctx.lineWidth = 2.0;
    ctx.lineJoin = 'round';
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
        ctx.arc(x, y, radius + 4, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(217, 164, 65, 0.18)';
        ctx.fill();
      }

      ctx.beginPath();
      ctx.arc(x, y, radius, 0, Math.PI * 2);
      const [fill, stroke] = this.resolveNodeColors(band, isSelected, bypass);
      ctx.fillStyle = fill;
      ctx.strokeStyle = stroke;
      ctx.lineWidth = isSelected ? 2 : 1.4;
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = isSelected ? '#111112' : '#F1EFEA';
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
    if (!band.enabled || bypass) return ['#2E2E33', '#6C6A64'];
    if (band.channelMask === 'left') return [isSelected ? '#5B9BD5' : '#3A6B96', '#D7E8F7'];
    if (band.channelMask === 'right') return [isSelected ? '#E8622C' : '#9B421D', '#F5CFC0'];
    return [isSelected ? '#D9A441' : '#8A6724', isSelected ? '#F3EFE6' : '#E8C681'];
  }
}
