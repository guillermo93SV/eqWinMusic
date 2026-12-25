import { FinalOutputResponseCalculator } from '../dsp/FinalOutputResponseCalculator';
import { StageImpactCalculator } from '../dsp/StageImpactCalculator';
import { AudioMath } from '../models/AudioMath';
import type { EpicenterDto, EqBandDto } from '../models/AudioTypes';
import type { RackModuleId } from '../models/SignalRackModel';
import { EpicenterOverlayPainter } from './EpicenterOverlayPainter';
import { PlotCoordinateMapper, type PlotViewport } from './PlotCoordinateMapper';
import { ShelfOverlayPainter } from './ShelfOverlayPainter';
import { StageDeltaOverlayPainter } from './StageDeltaOverlayPainter';

export type MasterPlotViewMode = 'layers' | 'net';

export interface FinalOutputPlotParams {
  readonly bands: readonly EqBandDto[];
  readonly preampDb: number;
  readonly epicenter?: EpicenterDto;
  readonly bypass: boolean;
  readonly spectrumBins?: Float32Array | readonly number[];
  readonly viewMode?: MasterPlotViewMode;
  readonly highlightedStage?: RackModuleId | null;
  readonly inputLevelerEnabled?: boolean;
  readonly inputLevelerGainDb?: number;
  readonly limiterEnabled?: boolean;
  readonly limiterGainReductionDb?: number;
}

const MASTER_GRID_FREQS = [30, 60, 125, 250, 500, 1000, 4000, 16000];
const MASTER_GRID_DB = [-18, -12, 0, 12];
const OVERDRIVE_WARN_DB = 6;

/**
 * Dedicated Canvas 2D painter rendering the studio Master Final Output graph:
 * headroom danger zone (> +6 dB), post-DSP FFT spectrum with hot peak tips,
 * glowing gold/white net cascade transfer curve, and NET PEAK readout badge.
 */
export class FinalOutputPlotPainter {
  private readonly mapper: PlotCoordinateMapper;
  private readonly netCalculator: FinalOutputResponseCalculator;
  private readonly stageImpactCalculator: StageImpactCalculator;
  private readonly shelfPainter: ShelfOverlayPainter;
  private readonly epicenterPainter: EpicenterOverlayPainter;
  private readonly stageDeltaPainter: StageDeltaOverlayPainter;

  constructor(
    viewport?: Partial<PlotViewport>,
    netCalculator = new FinalOutputResponseCalculator(),
  ) {
    this.netCalculator = netCalculator;
    this.stageImpactCalculator = new StageImpactCalculator(netCalculator);
    this.shelfPainter = new ShelfOverlayPainter();
    this.epicenterPainter = new EpicenterOverlayPainter();
    this.stageDeltaPainter = new StageDeltaOverlayPainter();
    this.mapper = new PlotCoordinateMapper({
      width: viewport?.width ?? 480,
      height: viewport?.height ?? 164,
      padding: viewport?.padding ?? { top: 12, right: 12, bottom: 20, left: 32 },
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
    const viewMode = params.viewMode ?? 'net';

    if (viewMode === 'layers') {
      this.shelfPainter.draw(ctx, this.mapper, vp, freqs, params.bands, params.bypass);
      if (params.epicenter?.enabled) {
        this.epicenterPainter.draw(ctx, this.mapper, vp, freqs, params.epicenter, params.bypass);
      }
    }

    const impact = this.stageImpactCalculator.compute(
      {
        bands: params.bands,
        preampDb: params.preampDb,
        epicenter: params.epicenter,
        bypass: params.bypass,
        highlightedStage: params.highlightedStage ?? null,
        inputLevelerEnabled: params.inputLevelerEnabled,
        inputLevelerGainDb: params.inputLevelerGainDb,
        limiterEnabled: params.limiterEnabled,
        limiterGainReductionDb: params.limiterGainReductionDb,
      },
      freqs,
    );

    if (params.highlightedStage && !params.bypass) {
      this.stageDeltaPainter.draw(
        ctx,
        this.mapper,
        vp,
        freqs,
        impact.netCurve,
        impact.preStageCurve,
        impact.stageDeltaLabel,
        impact.stageAccent,
      );
    }

    this.drawNetCurve(ctx, vp, freqs, impact.netCurve, impact.overdriveDb, params.bypass);
    this.drawNetPeakBadge(ctx, vp, impact.peakNetDb, impact.overdriveDb, params.bypass);
  }

  private drawBackground(ctx: CanvasRenderingContext2D, vp: PlotViewport): void {
    const grad = ctx.createLinearGradient(0, 0, 0, vp.height);
    grad.addColorStop(0, '#10141c');
    grad.addColorStop(1, '#0b0e14');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, vp.width, vp.height);
  }

  private drawHeadroomDangerZone(ctx: CanvasRenderingContext2D, vp: PlotViewport): void {
    const plotRight = vp.width - vp.padding.right;
    const warnY = this.mapper.dbToY(OVERDRIVE_WARN_DB);
    const zoneH = Math.max(1, warnY - vp.padding.top);

    ctx.save();
    const grad = ctx.createLinearGradient(0, vp.padding.top, 0, warnY);
    grad.addColorStop(0, 'rgba(244, 63, 94, 0.16)');
    grad.addColorStop(1, 'rgba(245, 158, 11, 0.04)');
    ctx.fillStyle = grad;
    ctx.fillRect(vp.padding.left, vp.padding.top, plotRight - vp.padding.left, zoneH);

    const lineY = Math.round(warnY) + 0.5;
    ctx.beginPath();
    ctx.moveTo(vp.padding.left, lineY);
    ctx.lineTo(plotRight, lineY);
    ctx.strokeStyle = 'rgba(245, 158, 11, 0.28)';
    ctx.lineWidth = 0.8;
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
      ctx.strokeStyle = db === 0 ? 'rgba(255, 255, 255, 0.20)' : 'rgba(255, 255, 255, 0.05)';
      ctx.lineWidth = db === 0 ? 1 : 0.75;
      ctx.stroke();

      ctx.fillStyle = db === 0 ? 'rgba(226, 232, 240, 0.70)' : 'rgba(148, 163, 184, 0.48)';
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.fillText(db > 0 ? `+${db}` : `${db}`, vp.padding.left - 4, y);
    }

    for (const freq of MASTER_GRID_FREQS) {
      const x = Math.round(this.mapper.freqToX(freq)) + 0.5;
      ctx.beginPath();
      ctx.moveTo(x, vp.padding.top);
      ctx.lineTo(x, plotBottom);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.045)';
      ctx.lineWidth = 0.75;
      ctx.stroke();

      ctx.fillStyle = 'rgba(148, 163, 184, 0.52)';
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
      grad.addColorStop(0, 'rgba(148, 163, 184, 0.20)');
      grad.addColorStop(1, 'rgba(148, 163, 184, 0.02)');
    } else {
      grad.addColorStop(0, 'rgba(244, 63, 94, 0.45)');
      grad.addColorStop(0.16, 'rgba(245, 158, 11, 0.36)');
      grad.addColorStop(0.42, 'rgba(46, 230, 197, 0.28)');
      grad.addColorStop(1, 'rgba(16, 185, 129, 0.03)');
    }
    ctx.fillStyle = grad;

    for (let i = 0; i < bins.length; i++) {
      const mag = AudioMath.clamp(bins[i], 0, 1);
      const barH = mag * plotH * 0.92;
      ctx.fillRect(vp.padding.left + (i / bins.length) * plotW, plotBottom - barH, barW, barH);
    }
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
      fillGrad.addColorStop(0, 'rgba(148, 163, 184, 0.12)');
      fillGrad.addColorStop(1, 'rgba(148, 163, 184, 0.02)');
    } else if (isHot) {
      fillGrad.addColorStop(0, 'rgba(245, 158, 11, 0.28)');
      fillGrad.addColorStop(0.55, 'rgba(251, 191, 36, 0.09)');
      fillGrad.addColorStop(1, 'rgba(56, 189, 248, 0.06)');
    } else {
      fillGrad.addColorStop(0, 'rgba(248, 250, 252, 0.22)');
      fillGrad.addColorStop(0.55, 'rgba(56, 189, 248, 0.08)');
      fillGrad.addColorStop(1, 'rgba(56, 189, 248, 0.03)');
    }
    ctx.fillStyle = fillGrad;
    ctx.fill();
    ctx.restore();

    ctx.strokeStyle = bypass ? '#64748b' : isHot ? '#fde68a' : '#f8fafc';
    ctx.lineWidth = 2.1;
    ctx.lineJoin = 'round';
    if (!bypass) {
      ctx.shadowColor = isHot ? 'rgba(245, 158, 11, 0.72)' : 'rgba(56, 189, 248, 0.65)';
      ctx.shadowBlur = 9;
    }
    ctx.stroke();
    ctx.restore();
  }

  private drawNetPeakBadge(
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
    ctx.font = 'bold 8.5px "Cascadia Code", "JetBrains Mono", ui-monospace, monospace';
    const textW = ctx.measureText(text).width;
    const pillW = textW + 10;
    const pillH = 14;
    const pillX = vp.width - vp.padding.right - pillW - 3;
    const pillY = vp.padding.top + 2;

    ctx.fillStyle = isHot ? 'rgba(120, 53, 15, 0.90)' : 'rgba(15, 23, 42, 0.85)';
    ctx.strokeStyle = isHot ? 'rgba(245, 158, 11, 0.85)' : 'rgba(148, 163, 184, 0.35)';
    ctx.lineWidth = 1;
    ctx.fillRect(pillX, pillY, pillW, pillH);
    ctx.strokeRect(pillX, pillY, pillW, pillH);

    ctx.fillStyle = isHot ? '#fef3c7' : '#e2e8f0';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, pillX + pillW / 2, pillY + pillH / 2 + 0.5);
    ctx.restore();
  }
}
