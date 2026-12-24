import { AudioMath } from '../models/AudioMath';
import type { EqBandDto } from '../models/AudioTypes';

export interface PlotPadding {
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly left: number;
}

export interface PlotViewport {
  readonly width: number;
  readonly height: number;
  readonly padding: PlotPadding;
  readonly minFreqHz: number;
  readonly maxFreqHz: number;
  readonly minDb: number;
  readonly maxDb: number;
}

/**
 * Pure coordinate-space mapper converting between audio units (log Hz, linear dB)
 * and Canvas 2D pixel coordinates, including parametric node hit-testing.
 */
export class PlotCoordinateMapper {
  private viewport: PlotViewport;

  constructor(viewport?: Partial<PlotViewport>) {
    this.viewport = {
      width: viewport?.width ?? 480,
      height: viewport?.height ?? 210,
      padding: viewport?.padding ?? { top: 16, right: 16, bottom: 24, left: 34 },
      minFreqHz: viewport?.minFreqHz ?? 20,
      maxFreqHz: viewport?.maxFreqHz ?? 20000,
      minDb: viewport?.minDb ?? -24,
      maxDb: viewport?.maxDb ?? 24,
    };
  }

  setSize(width: number, height: number): void {
    this.viewport = { ...this.viewport, width, height };
  }

  getViewport(): PlotViewport {
    return this.viewport;
  }

  freqToX(frequencyHz: number): number {
    const { padding, width, minFreqHz, maxFreqHz } = this.viewport;
    const plotW = Math.max(1, width - padding.left - padding.right);
    const clamped = AudioMath.clamp(frequencyHz, minFreqHz, maxFreqHz);
    const ratio =
      (Math.log10(clamped) - Math.log10(minFreqHz)) /
      (Math.log10(maxFreqHz) - Math.log10(minFreqHz));
    return padding.left + ratio * plotW;
  }

  xToFreq(x: number): number {
    const { padding, width, minFreqHz, maxFreqHz } = this.viewport;
    const plotW = Math.max(1, width - padding.left - padding.right);
    const ratio = AudioMath.clamp((x - padding.left) / plotW, 0, 1);
    const logMin = Math.log10(minFreqHz);
    const logMax = Math.log10(maxFreqHz);
    return Math.pow(10, logMin + ratio * (logMax - logMin));
  }

  dbToY(db: number): number {
    const { padding, height, minDb, maxDb } = this.viewport;
    const plotH = Math.max(1, height - padding.top - padding.bottom);
    const clamped = AudioMath.clamp(db, minDb, maxDb);
    const ratio = (maxDb - clamped) / (maxDb - minDb);
    return padding.top + ratio * plotH;
  }

  yToDb(y: number): number {
    const { padding, height, minDb, maxDb } = this.viewport;
    const plotH = Math.max(1, height - padding.top - padding.bottom);
    const ratio = AudioMath.clamp((y - padding.top) / plotH, 0, 1);
    return maxDb - ratio * (maxDb - minDb);
  }

  hitTestNode(
    x: number,
    y: number,
    bands: readonly EqBandDto[],
    hitRadius = 14,
  ): EqBandDto | null {
    let closest: EqBandDto | null = null;
    let bestDistSq = hitRadius * hitRadius;

    for (const band of bands) {
      const dx = x - this.freqToX(band.frequencyHz);
      const dy = y - this.dbToY(band.gainDb);
      const distSq = dx * dx + dy * dy;
      if (distSq <= bestDistSq) {
        bestDistSq = distSq;
        closest = band;
      }
    }
    return closest;
  }
}
