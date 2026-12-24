import { FrequencyResponseCalculator } from '../dsp/FrequencyResponseCalculator';
import type { IAudioGateway, UnsubscribeFn } from '../gateways/IAudioGateway';
import { AudioMath } from '../models/AudioMath';
import type { EqBandDto, SpectrumFrameDto, SpectrumSource } from '../models/AudioTypes';
import { SpectrumSimulator } from '../rendering/SpectrumSimulator';

export type SpectrumBadgeLabel = 'APO' | 'DSP' | 'WASAPI' | 'DEMO';

export interface SpectrumRenderSnapshot {
  readonly bins: Float32Array;
  readonly peakLeft: number;
  readonly peakRight: number;
  readonly peakHoldLeft: number;
  readonly peakHoldRight: number;
  readonly source: SpectrumSource;
  readonly badgeLabel: SpectrumBadgeLabel;
  readonly sampleRateHz: number;
}

export interface LiveSpectrumOptions {
  readonly binCount?: number;
  readonly allowDemoFallback?: boolean;
  readonly calculator?: FrequencyResponseCalculator;
  readonly simulator?: SpectrumSimulator;
}

/**
 * Manages live FFT spectrum subscriptions from IAudioGateway with smoothed
 * 64-bin interpolation, stereo peak-hold ballistics, and preview-only fallback
 * to SpectrumSimulator when source is 'idle'.
 */
export class LiveSpectrumController {
  private readonly gateway: IAudioGateway;
  private readonly binCount: number;
  private readonly allowDemoFallback: boolean;
  private readonly calculator: FrequencyResponseCalculator;
  private readonly simulator: SpectrumSimulator;

  private readonly targetBins: Float32Array;
  private readonly smoothedBins: Float32Array;

  private source: SpectrumSource = 'idle';
  private sampleRateHz = 48000;
  private targetPeakLeft = 0;
  private targetPeakRight = 0;
  private peakLeft = 0;
  private peakRight = 0;
  private peakHoldLeft = 0;
  private peakHoldRight = 0;
  private holdTimerLeft = 0;
  private holdTimerRight = 0;

  private unsubscribe: UnsubscribeFn | null = null;
  private started = false;
  private lastTickMs: number | null = null;
  private lastSnapshot: SpectrumRenderSnapshot | null = null;

  constructor(gateway: IAudioGateway, options: LiveSpectrumOptions = {}) {
    this.gateway = gateway;
    this.binCount = Math.max(16, options.binCount ?? 64);
    this.allowDemoFallback = options.allowDemoFallback ?? false;
    this.calculator = options.calculator ?? new FrequencyResponseCalculator(48000);
    this.simulator = options.simulator ?? new SpectrumSimulator(this.binCount, this.calculator);
    this.targetBins = new Float32Array(this.binCount);
    this.smoothedBins = new Float32Array(this.binCount);
  }

  async start(): Promise<void> {
    if (this.started) {
      return;
    }
    this.started = true;

    try {
      const initial = await this.gateway.getSpectrumFrame();
      this.ingestFrame(initial);
    } catch {
      // Initial poll is best-effort; live stream subscription handles updates
    }

    const unsub = await this.gateway.subscribeToSpectrum((frame) => {
      this.ingestFrame(frame);
    });

    if (!this.started) {
      unsub();
      return;
    }
    this.unsubscribe = unsub;
  }

  stop(): void {
    this.started = false;
    if (this.unsubscribe) {
      this.unsubscribe();
      this.unsubscribe = null;
    }
  }

  ingestFrame(frame: SpectrumFrameDto): void {
    this.source = frame.source;
    if (frame.sampleRateHz > 0) {
      this.sampleRateHz = frame.sampleRateHz;
    }
    this.targetPeakLeft = AudioMath.clamp(frame.peakLeft, 0, 1);
    this.targetPeakRight = AudioMath.clamp(frame.peakRight, 0, 1);
    this.resampleIntoTarget(frame.bins);
  }

  sampleForRender(
    deltaSec: number,
    bands: readonly EqBandDto[],
    bypass: boolean,
  ): SpectrumRenderSnapshot {
    const dt = AudioMath.clamp(deltaSec, 0.004, 0.1);

    if (this.source === 'idle' && this.allowDemoFallback) {
      const simBins = this.simulator.sample(dt, bands, bypass, this.calculator);
      let maxBin = 0;
      for (let i = 0; i < this.binCount; i++) {
        const val = simBins[i] ?? 0;
        this.smoothedBins[i] = val;
        if (val > maxBin) maxBin = val;
      }
      this.updatePeaks(dt, maxBin * 0.94, maxBin * 0.89);
      return this.buildSnapshot('DEMO');
    }

    // Live APO / WASAPI loopback (or silent idle in native Tauri runtime):
    // interpolate cleanly toward true backend bins with zero synthetic noise.
    const attack = Math.min(1, dt * 28);
    const release = Math.min(1, dt * 11);
    for (let i = 0; i < this.binCount; i++) {
      const target = this.source === 'idle' ? 0 : this.targetBins[i];
      const current = this.smoothedBins[i];
      const coeff = target > current ? attack : release;
      const next = current + (target - current) * coeff;
      this.smoothedBins[i] = next < 0.001 ? 0 : next;
    }

    const nextL = this.source === 'idle' ? 0 : this.targetPeakLeft;
    const nextR = this.source === 'idle' ? 0 : this.targetPeakRight;
    this.updatePeaks(dt, nextL, nextR);

    const badge: SpectrumBadgeLabel =
      this.source === 'apo'
        ? 'APO'
        : this.source === 'dsp'
          ? 'DSP'
          : this.source === 'loopback'
            ? 'WASAPI'
            : 'DEMO';
    return this.buildSnapshot(badge);
  }

  /**
   * Frame-deduplicated render tick so multiple 60 fps consumers (e.g. EQ Canvas
   * and OutputStagePanel dBFS meters) share one smooth physics step per frame.
   */
  tickAt(
    nowMs: number,
    bands: readonly EqBandDto[],
    bypass: boolean,
  ): SpectrumRenderSnapshot {
    if (this.lastTickMs !== null && this.lastSnapshot !== null && nowMs - this.lastTickMs < 8) {
      return this.lastSnapshot;
    }
    const deltaSec = this.lastTickMs === null ? 0.016 : (nowMs - this.lastTickMs) / 1000;
    this.lastTickMs = nowMs;
    this.lastSnapshot = this.sampleForRender(deltaSec, bands, bypass);
    return this.lastSnapshot;
  }

  getSnapshot(): SpectrumRenderSnapshot {
    const badge: SpectrumBadgeLabel =
      this.source === 'apo'
        ? 'APO'
        : this.source === 'dsp'
          ? 'DSP'
          : this.source === 'loopback'
            ? 'WASAPI'
            : 'DEMO';
    return this.buildSnapshot(badge);
  }

  private resampleIntoTarget(input: readonly number[]): void {
    if (!input || input.length === 0) {
      this.targetBins.fill(0);
      return;
    }
    if (input.length === this.binCount) {
      for (let i = 0; i < this.binCount; i++) {
        this.targetBins[i] = AudioMath.clamp(input[i], 0, 1);
      }
      return;
    }

    const lastIn = input.length - 1;
    for (let i = 0; i < this.binCount; i++) {
      const pos = (i / (this.binCount - 1)) * lastIn;
      const lo = Math.floor(pos);
      const hi = Math.min(lastIn, lo + 1);
      const frac = pos - lo;
      const value = input[lo] * (1 - frac) + input[hi] * frac;
      this.targetBins[i] = AudioMath.clamp(value, 0, 1);
    }
  }

  private updatePeaks(dt: number, targetLeft: number, targetRight: number): void {
    const attack = Math.min(1, dt * 32);
    const release = Math.min(1, dt * 8);

    this.peakLeft += (targetLeft - this.peakLeft) * (targetLeft > this.peakLeft ? attack : release);
    this.peakRight +=
      (targetRight - this.peakRight) * (targetRight > this.peakRight ? attack : release);

    if (this.peakLeft < 0.001) this.peakLeft = 0;
    if (this.peakRight < 0.001) this.peakRight = 0;

    if (this.peakLeft >= this.peakHoldLeft) {
      this.peakHoldLeft = this.peakLeft;
      this.holdTimerLeft = 0.75;
    } else if (this.holdTimerLeft > 0) {
      this.holdTimerLeft -= dt;
    } else {
      this.peakHoldLeft = Math.max(this.peakLeft, this.peakHoldLeft - dt * 0.65);
    }

    if (this.peakRight >= this.peakHoldRight) {
      this.peakHoldRight = this.peakRight;
      this.holdTimerRight = 0.75;
    } else if (this.holdTimerRight > 0) {
      this.holdTimerRight -= dt;
    } else {
      this.peakHoldRight = Math.max(this.peakRight, this.peakHoldRight - dt * 0.65);
    }
  }

  private buildSnapshot(badgeLabel: SpectrumBadgeLabel): SpectrumRenderSnapshot {
    return {
      bins: this.smoothedBins,
      peakLeft: this.peakLeft,
      peakRight: this.peakRight,
      peakHoldLeft: this.peakHoldLeft,
      peakHoldRight: this.peakHoldRight,
      source: this.source,
      badgeLabel,
      sampleRateHz: this.sampleRateHz,
    };
  }
}
