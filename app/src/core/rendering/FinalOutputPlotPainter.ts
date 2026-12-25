import { FinalOutputResponseCalculator } from '../dsp/FinalOutputResponseCalculator';
import { FrequencyResponseCalculator } from '../dsp/FrequencyResponseCalculator';
import { StageImpactCalculator } from '../dsp/StageImpactCalculator';
import { AudioMath } from '../models/AudioMath';
import type { EpicenterDto, EqBandDto } from '../models/AudioTypes';
import { isAuxPassFilterBand } from '../models/EqModeTemplates';
import type { SignalStageId } from '../models/SignalRackModel';
import { EpicenterOverlayPainter } from './EpicenterOverlayPainter';
import { PlotCoordinateMapper, type PlotViewport } from './PlotCoordinateMapper';
import { ShelfOverlayPainter } from './ShelfOverlayPainter';
import { StageDeltaOverlayPainter } from './StageDeltaOverlayPainter';

export interface FinalOutputPlotParams {
  readonly bands: readonly EqBandDto[];
  readonly preampDb: number;
  readonly epicenter?: EpicenterDto;
  readonly bypass: boolean;
  readonly spectrumBins?: Float32Array | readonly number[];
  readonly highlightedStage?: SignalStageId | null;
  readonly inputLevelerEnabled?: boolean;
  readonly inputLevelerGainDb?: number;
  readonly limiterEnabled?: boolean;
  readonly limiterGainReductionDb?: number;
  readonly showStagePillOnCanvas?: boolean;
}

const MASTER_GRID_FREQS = [30, 60, 125, 250, 500, 1000, 4000, 16000];
const MASTER_GRID_DB = [-18, -12, 0, 12];
const OVERDRIVE_WARN_DB = 6;
const DIMMED_STAGE_ALPHA = 0.3;

/**
 * Studio Master Final Output Canvas 2D painter ("Warm Studio Graphite & Brass"):
 * Always-on calibrated low-opacity per-effect shadows with focus-dimming,
 * crisp 1px colored ridge lines, dashed Pre-stage comparison curve, warm ivory
 * net output curve, and clean silk-screen grid & NET PEAK readout.
 */
export class FinalOutputPlotPainter {
  private readonly mapper: PlotCoordinateMapper;
  private readonly netCalculator: FinalOutputResponseCalculator;
  private readonly freqCalculator: FrequencyResponseCalculator;
  private readonly stageImpactCalculator: StageImpactCalculator;
  private readonly shelfPainter: ShelfOverlayPainter;
  private readonly epicenterPainter: EpicenterOverlayPainter;
  private readonly stageDeltaPainter: StageDeltaOverlayPainter;

  constructor(
    viewport?: Partial<PlotViewport>,
    netCalculator = new FinalOutputResponseCalculator(),
  ) {
    this.netCalculator = netCalculator;
    this.freqCalculator = new FrequencyResponseCalculator(48000);
    this.stageImpactCalculator = new StageImpactCalculator(netCalculator, this.freqCalculator);
    this.shelfPainter = new ShelfOverlayPainter(this.freqCalculator);
    this.epicenterPainter = new EpicenterOverlayPainter(this.freqCalculator);
    this.stageDeltaPainter = new StageDeltaOverlayPainter();
    this.mapper = new PlotCoordinateMapper({
      width: viewport?.width ?? 520,
      height: viewport?.height ?? 154,
      padding: viewport?.padding ?? { top: 10, right: 12, bottom: 18, left: 30 },
      minFreqHz: viewport?.minFreqHz ?? 20,
      maxFreqHz: viewport?.maxFreqHz ?? 20000,
      minDb: viewport?.minDb ?? -24,
      maxDb: viewport?.maxDb ?? 24,
    });
  }

  setSize(width: number, height: number): void {
    this.mapper.setSize(width, height);
  }

  render(ctx: CanvasRenderingContext2D, params: FinalOutputPlotParams): void {
    const vp = this.mapper.getViewport();
    ctx.clearRect(0, 0, vp.width, vp.height);

    this.drawBackground(ctx, vp);
    this.drawHeadroomDangerZone(ctx, vp);
    this.drawGrid(ctx, vp);

    if (params.spectrumBins && params.spectrumBins.length > 0) {
      this.drawPostDspSpectrum(ctx, vp, params.spectrumBins, params.bypass);
    }

    const sampleCount = Math.min(220, Math.max(96, Math.floor(vp.width * 0.55)));
    const freqs = this.netCalculator.generateFrequencies(sampleCount, vp.minFreqHz, vp.maxFreqHz);
    const focused = params.highlightedStage ?? null;

    // Always-on per-effect shadows with focus-dimming to eliminate visual mud
    if (!params.bypass) {
      const levelerAlpha = focused && focused !== 'leveler' ? DIMMED_STAGE_ALPHA : 1.0;
      const eqAlpha = focused && focused !== 'eq' ? DIMMED_STAGE_ALPHA : 1.0;
      const epicenterAlpha =
        focused && focused !== 'epicenter' && focused !== 'output' ? DIMMED_STAGE_ALPHA : 1.0;

      if (params.inputLevelerEnabled && Math.abs(params.inputLevelerGainDb ?? 0) >= 0.1) {
        this.drawLevelerShadow(ctx, vp, params.inputLevelerGainDb ?? 0, levelerAlpha);
      }

      this.drawPrimaryEqShadow(ctx, vp, freqs, params.bands, eqAlpha);
      this.shelfPainter.draw(ctx, this.mapper, vp, freqs, params.bands, false, {
        opacityScale: eqAlpha,
        showBadges: false,
      });

      if (params.epicenter?.enabled) {
        this.epicenterPainter.draw(ctx, this.mapper, vp, freqs, params.epicenter, false, {
          opacityScale: epicenterAlpha,
          showBadges: false,
        });
      }
    }

    const impact = this.stageImpactCalculator.compute(
      {
        bands: params.bands,
        preampDb: params.preampDb,
        epicenter: params.epicenter,
        bypass: params.bypass,
        highlightedStage: focused,
        inputLevelerEnabled: params.inputLevelerEnabled,
        inputLevelerGainDb: params.inputLevelerGainDb,
        limiterEnabled: params.limiterEnabled,
        limiterGainReductionDb: params.limiterGainReductionDb,
      },
      freqs,
    );

    if (focused && !params.bypass) {
      this.stageDeltaPainter.draw(
        ctx,
        this.mapper,
        vp,
        freqs,
        impact.netCurve,
        impact.preStageCurve,
        impact.stageDeltaLabel,
        impact.stageAccent,
        Boolean(params.showStagePillOnCanvas),
      );
    }

    this.drawNetCurve(ctx, vp, freqs, impact.netCurve, impact.overdriveDb, params.bypass);
    this.drawNetPeakReadout(ctx, vp, impact.peakNetDb, impact.overdriveDb, params.bypass);
  }

  private drawBackground(ctx: CanvasRenderingContext2D, vp: PlotViewport): void {
    const grad = ctx.createLinearGradient(0, 0, 0, vp.height);
    grad.addColorStop(0, '#141416');
    grad.addColorStop(1, '#0F0F11');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, vp.width, vp.height);
  }

  private drawHeadroomDangerZone(ctx: CanvasRenderingContext2D, vp: PlotViewport): void {
    const plotRight = vp.width - vp.padding.right;
    const warnY = this.mapper.dbToY(OVERDRIVE_WARN_DB);
    const zoneH = Math.max(1, warnY - vp.padding.top);

    ctx.save();
    const grad = ctx.createLinearGradient(0, vp.padding.top, 0, warnY);
    grad.addColorStop(0, 'rgba(217, 65, 65, 0.13)');
    grad.addColorStop(1, 'rgba(217, 164, 65, 0.02)');
    ctx.fillStyle = grad;
    ctx.fillRect(vp.padding.left, vp.padding.top, plotRight - vp.padding.left, zoneH);

    const lineY = Math.round(warnY) + 0.5;
    ctx.beginPath();
    ctx.moveTo(vp.padding.left, lineY);
    ctx.lineTo(plotRight, lineY);
    ctx.strokeStyle = 'rgba(217, 164, 65, 0.24)';
    ctx.lineWidth = 0.75;
    ctx.setLineDash([3, 3]);
    ctx.stroke();
    ctx.restore();
  }

  private drawGrid(ctx: CanvasRenderingContext2D, vp: PlotViewport): void {
    const plotBottom = vp.height - vp.padding.bottom;
    const plotRight = vp.width - vp.padding.right;

    ctx.save();
    ctx.font = '8.5px "Cascadia Code", "JetBrains Mono", ui-monospace, monospace';

    for (const db of MASTER_GRID_DB) {
      const y = Math.round(this.mapper.dbToY(db)) + 0.5;
      ctx.beginPath();
      ctx.moveTo(vp.padding.left, y);
      ctx.lineTo(plotRight, y);
      ctx.strokeStyle = db === 0 ? 'rgba(241, 239, 234, 0.18)' : 'rgba(241, 239, 234, 0.05)';
      ctx.lineWidth = db === 0 ? 1 : 0.75;
      ctx.stroke();

      ctx.fillStyle = db === 0 ? 'rgba(241, 239, 234, 0.65)' : 'rgba(158, 155, 148, 0.48)';
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.fillText(db > 0 ? `+${db}` : `${db}`, vp.padding.left - 5, y);
    }

    for (const freq of MASTER_GRID_FREQS) {
      const x = Math.round(this.mapper.freqToX(freq)) + 0.5;
      ctx.beginPath();
      ctx.moveTo(x, vp.padding.top);
      ctx.lineTo(x, plotBottom);
      ctx.strokeStyle = 'rgba(241, 239, 234, 0.045)';
      ctx.lineWidth = 0.75;
      ctx.stroke();

      ctx.fillStyle = 'rgba(158, 155, 148, 0.52)';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.fillText(AudioMath.formatFrequencyShort(freq), x, plotBottom + 4);
    }
    ctx.restore();
  }

  private drawPostDspSpectrum(
    ctx: CanvasRenderingContext2D,
    vp: PlotViewport,
    bins: Float32Array | readonly number[],
    bypass: boolean,
  ): void {
    const plotW = vp.width - vp.padding.left - vp.padding.right;
    const plotBottom = vp.height - vp.padding.bottom;
    const plotH = plotBottom - vp.padding.top;
    const barW = Math.max(1.5, plotW / bins.length - 1.5);

    ctx.save();
    const grad = ctx.createLinearGradient(0, vp.padding.top, 0, plotBottom);
    if (bypass) {
      grad.addColorStop(0, 'rgba(158, 155, 148, 0.16)');
      grad.addColorStop(1, 'rgba(158, 155, 148, 0.02)');
    } else {
      grad.addColorStop(0, 'rgba(217, 65, 65, 0.38)');
      grad.addColorStop(0.18, 'rgba(232, 98, 44, 0.28)');
      grad.addColorStop(0.45, 'rgba(217, 164, 65, 0.22)');
      grad.addColorStop(0.75, 'rgba(78, 168, 118, 0.14)');
      grad.addColorStop(1, 'rgba(78, 168, 118, 0.02)');
    }
    ctx.fillStyle = grad;

    for (let i = 0; i < bins.length; i++) {
      const mag = AudioMath.clamp(bins[i], 0, 1);
      const barH = mag * plotH * 0.9;
      ctx.fillRect(vp.padding.left + (i / bins.length) * plotW, plotBottom - barH, barW, barH);
    }
    ctx.restore();
  }

  private drawLevelerShadow(
    ctx: CanvasRenderingContext2D,
    vp: PlotViewport,
    gainDb: number,
    alphaScale: number,
  ): void {
    const zeroY = this.mapper.dbToY(0);
    const gainY = this.mapper.dbToY(AudioMath.clamp(gainDb, -18, 18));
    const plotLeft = vp.padding.left;
    const plotW = vp.width - vp.padding.left - vp.padding.right;

    ctx.save();
    ctx.fillStyle = `rgba(91, 155, 213, ${(0.1 * alphaScale).toFixed(3)})`;
    ctx.fillRect(plotLeft, Math.min(zeroY, gainY), plotW, Math.abs(gainY - zeroY));

    const lineY = Math.round(gainY) + 0.5;
    ctx.beginPath();
    ctx.moveTo(plotLeft, lineY);
    ctx.lineTo(plotLeft + plotW, lineY);
    ctx.strokeStyle = `rgba(91, 155, 213, ${(0.65 * alphaScale).toFixed(3)})`;
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.restore();
  }

  private drawPrimaryEqShadow(
    ctx: CanvasRenderingContext2D,
    vp: PlotViewport,
    freqs: readonly number[],
    bands: readonly EqBandDto[],
    alphaScale: number,
  ): void {
    const primaryBands = bands.filter((b) => !isAuxPassFilterBand(b) && b.enabled);
    const hasShaping = primaryBands.some(
      (b) => Math.abs(b.gainDb) >= 0.1 || b.filterType === 'highPass' || b.filterType === 'lowPass',
    );
    if (!hasShaping || freqs.length < 2) return;

    const curve = this.freqCalculator.computeCompositeCurve(primaryBands, freqs);
    const zeroY = this.mapper.dbToY(0);

    ctx.save();
    ctx.beginPath();
    freqs.forEach((freq, idx) => {
      const x = this.mapper.freqToX(freq);
      const y = this.mapper.dbToY(curve[idx]);
      if (idx === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });

    ctx.save();
    ctx.lineTo(this.mapper.freqToX(freqs[freqs.length - 1]), zeroY);
    ctx.lineTo(this.mapper.freqToX(freqs[0]), zeroY);
    ctx.closePath();

    const grad = ctx.createLinearGradient(0, vp.padding.top, 0, vp.height - vp.padding.bottom);
    grad.addColorStop(0, `rgba(217, 164, 65, ${(0.16 * alphaScale).toFixed(3)})`);
    grad.addColorStop(0.5, `rgba(217, 164, 65, ${(0.02 * alphaScale).toFixed(3)})`);
    grad.addColorStop(1, `rgba(217, 164, 65, ${(0.14 * alphaScale).toFixed(3)})`);
    ctx.fillStyle = grad;
    ctx.fill();
    ctx.restore();

    // Crisp 1px Studio Brass top ridge line
    ctx.strokeStyle = `rgba(217, 164, 65, ${(0.76 * alphaScale).toFixed(3)})`;
    ctx.lineWidth = 1.05;
    ctx.stroke();
    ctx.restore();
  }

  private drawNetCurve(
    ctx: CanvasRenderingContext2D,
    vp: PlotViewport,
    freqs: readonly number[],
    curve: readonly number[],
    overdriveDb: number,
    bypass: boolean,
  ): void {
    const zeroY = this.mapper.dbToY(0);
    const isHot = !bypass && overdriveDb > OVERDRIVE_WARN_DB;

    ctx.save();
    ctx.beginPath();
    freqs.forEach((freq, idx) => {
      const x = this.mapper.freqToX(freq);
      const y = this.mapper.dbToY(curve[idx]);
      if (idx === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });

    ctx.save();
    ctx.lineTo(this.mapper.freqToX(freqs[freqs.length - 1]), zeroY);
    ctx.lineTo(this.mapper.freqToX(freqs[0]), zeroY);
    ctx.closePath();

    const fillGrad = ctx.createLinearGradient(0, vp.padding.top, 0, vp.height);
    if (bypass) {
      fillGrad.addColorStop(0, 'rgba(158, 155, 148, 0.08)');
      fillGrad.addColorStop(1, 'rgba(158, 155, 148, 0.01)');
    } else if (isHot) {
      fillGrad.addColorStop(0, 'rgba(232, 98, 44, 0.14)');
      fillGrad.addColorStop(0.6, 'rgba(243, 239, 230, 0.04)');
      fillGrad.addColorStop(1, 'rgba(243, 239, 230, 0.01)');
    } else {
      fillGrad.addColorStop(0, 'rgba(243, 239, 230, 0.11)');
      fillGrad.addColorStop(0.6, 'rgba(243, 239, 230, 0.03)');
      fillGrad.addColorStop(1, 'rgba(243, 239, 230, 0.01)');
    }
    ctx.fillStyle = fillGrad;
    ctx.fill();
    ctx.restore();

    // Warm Signal Ivory (#F3EFE6) crisp net output trace (zero neon bloom)
    ctx.strokeStyle = bypass ? '#6C6A64' : isHot ? '#F2B880' : '#F3EFE6';
    ctx.lineWidth = 2.0;
    ctx.lineJoin = 'round';
    ctx.stroke();
    ctx.restore();
  }

  private drawNetPeakReadout(
    ctx: CanvasRenderingContext2D,
    vp: PlotViewport,
    peakNetDb: number,
    overdriveDb: number,
    bypass: boolean,
  ): void {
    const isFlat = bypass || Math.abs(peakNetDb) < 0.1;
    const isHot = !bypass && overdriveDb > OVERDRIVE_WARN_DB;
    const sign = peakNetDb > 0 ? '+' : '';
    const text = isFlat ? 'FLAT 0.0 dB' : `NET PEAK ${sign}${peakNetDb.toFixed(1)} dB`;

    ctx.save();
    ctx.font = '600 8.5px "Cascadia Code", "JetBrains Mono", ui-monospace, monospace';
    ctx.fillStyle = isHot ? '#E8622C' : 'rgba(241, 239, 234, 0.62)';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'top';
    ctx.fillText(text, vp.width - vp.padding.right - 2, vp.padding.top + 1);
    ctx.restore();
  }
}
