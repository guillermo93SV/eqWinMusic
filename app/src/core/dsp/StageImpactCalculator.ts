import { AudioMath } from '../models/AudioMath';
import type { RackAccent, SignalStageId } from '../models/SignalRackModel';
import {
  FinalOutputResponseCalculator,
  type FinalOutputCurveParams,
} from './FinalOutputResponseCalculator';
import { FrequencyResponseCalculator } from './FrequencyResponseCalculator';

export interface StageImpactParams extends FinalOutputCurveParams {
  readonly highlightedStage?: SignalStageId | null;
  readonly inputLevelerEnabled?: boolean;
  readonly inputLevelerGainDb?: number;
  readonly limiterEnabled?: boolean;
  readonly limiterGainReductionDb?: number;
}

export interface StageImpactResult {
  readonly netCurve: readonly number[];
  readonly preStageCurve: readonly number[] | null;
  readonly stageDeltaLabel: string | null;
  readonly stageAccent: RackAccent;
  readonly peakNetDb: number;
  readonly overdriveDb: number;
}

const STAGE_ACCENTS: Record<SignalStageId, RackAccent> = {
  leveler: 'steel',
  epicenter: 'orange',
  eq: 'brass',
  stereo: 'rose',
  output: 'sage',
};

/**
 * Pure calculator computing both the final net output response curve and
 * the Pre-stage ghost curve + delta badge for any hovered/selected rack stage.
 */
export class StageImpactCalculator {
  private readonly netCalculator: FinalOutputResponseCalculator;
  private readonly freqCalculator: FrequencyResponseCalculator;

  constructor(
    netCalculator = new FinalOutputResponseCalculator(),
    freqCalculator = new FrequencyResponseCalculator(48000),
  ) {
    this.netCalculator = netCalculator;
    this.freqCalculator = freqCalculator;
  }

  compute(params: StageImpactParams, frequencies: readonly number[]): StageImpactResult {
    const netCurve = this.netCalculator.computeNetCurve(params, frequencies);
    const peakNetDb = this.netCalculator.computePeakNetDb(netCurve);
    const overdriveDb = this.netCalculator.computePeakOverdriveDb(netCurve);

    const stage = params.highlightedStage ?? null;
    if (!stage || params.bypass || frequencies.length === 0) {
      return {
        netCurve,
        preStageCurve: null,
        stageDeltaLabel: null,
        stageAccent: stage ? STAGE_ACCENTS[stage] : 'neutral',
        peakNetDb,
        overdriveDb,
      };
    }

    switch (stage) {
      case 'leveler':
        return this.computeLevelerImpact(params, netCurve, peakNetDb, overdriveDb);
      case 'epicenter':
        return this.computeEpicenterImpact(params, frequencies, netCurve, peakNetDb, overdriveDb);
      case 'eq':
        return this.computeEqImpact(params, frequencies, netCurve, peakNetDb, overdriveDb);
      case 'stereo':
        return {
          netCurve,
          preStageCurve: null,
          stageDeltaLabel: 'STEREO STAGE',
          stageAccent: 'rose',
          peakNetDb,
          overdriveDb,
        };
      case 'output':
        return this.computeOutputImpact(params, frequencies, netCurve, peakNetDb, overdriveDb);
    }
  }

  private computeLevelerImpact(
    params: StageImpactParams,
    netCurve: readonly number[],
    peakNetDb: number,
    overdriveDb: number,
  ): StageImpactResult {
    if (!params.inputLevelerEnabled) {
      return {
        netCurve,
        preStageCurve: null,
        stageDeltaLabel: 'LEVELER BYPASS',
        stageAccent: 'steel',
        peakNetDb,
        overdriveDb,
      };
    }

    const gainDb = Number.isFinite(params.inputLevelerGainDb) ? params.inputLevelerGainDb! : 0;
    const preStageCurve = netCurve.map((db) => db - gainDb);
    return {
      netCurve,
      preStageCurve,
      stageDeltaLabel: `LEVELER ${AudioMath.formatDb(gainDb)}`,
      stageAccent: 'steel',
      peakNetDb,
      overdriveDb,
    };
  }

  private computeEpicenterImpact(
    params: StageImpactParams,
    frequencies: readonly number[],
    netCurve: readonly number[],
    peakNetDb: number,
    overdriveDb: number,
  ): StageImpactResult {
    const ep = params.epicenter;
    if (!ep?.enabled) {
      return {
        netCurve,
        preStageCurve: null,
        stageDeltaLabel: 'EPICENTER OFF',
        stageAccent: 'orange',
        peakNetDb,
        overdriveDb,
      };
    }

    const preStageCurve = this.netCalculator.computeNetCurve(
      { ...params, epicenter: { ...ep, enabled: false } },
      frequencies,
    );

    let maxBoost = 0;
    for (let i = 0; i < netCurve.length; i++) {
      const diff = netCurve[i] - preStageCurve[i];
      if (diff > maxBoost) maxBoost = diff;
    }

    return {
      netCurve,
      preStageCurve,
      stageDeltaLabel: `EPICENTER +${AudioMath.round(maxBoost, 1).toFixed(1)} dB @ ${Math.round(ep.sweepHz)} Hz`,
      stageAccent: 'orange',
      peakNetDb,
      overdriveDb,
    };
  }

  private computeEqImpact(
    params: StageImpactParams,
    frequencies: readonly number[],
    netCurve: readonly number[],
    peakNetDb: number,
    overdriveDb: number,
  ): StageImpactResult {
    const preStageCurve = this.netCalculator.computeNetCurve(
      { ...params, bands: [] },
      frequencies,
    );
    const eqOnlyCurve = this.freqCalculator.computeCompositeCurve(params.bands, frequencies);
    let maxAbs = 0;
    let signedPeak = 0;
    for (const db of eqOnlyCurve) {
      if (Math.abs(db) > maxAbs) {
        maxAbs = Math.abs(db);
        signedPeak = db;
      }
    }

    const label =
      maxAbs < 0.1
        ? 'EQ FLAT 0.0 dB'
        : `EQ PEAK ${AudioMath.formatDb(AudioMath.round(signedPeak, 1))}`;

    return {
      netCurve,
      preStageCurve,
      stageDeltaLabel: label,
      stageAccent: 'brass',
      peakNetDb,
      overdriveDb,
    };
  }

  private computeOutputImpact(
    params: StageImpactParams,
    frequencies: readonly number[],
    netCurve: readonly number[],
    peakNetDb: number,
    overdriveDb: number,
  ): StageImpactResult {
    // Pre-output curve: EQ + Epicenter sweep without Output Gain preamp offset or PFM subsonic cut
    const eqCurve = this.freqCalculator.computeCompositeCurve(params.bands, frequencies);
    let sweepCurve: number[] | null = null;
    if (params.epicenter?.enabled) {
      const ep = params.epicenter;
      const ceilingFactor = AudioMath.clamp(1 + (ep.outputCeilingDb ?? -3.0) / 16, 0.35, 1.0);
      sweepCurve = this.freqCalculator.computeBandCurve(
        {
          id: 'pre-output-ep-sweep',
          filterType: 'peaking',
          frequencyHz: ep.sweepHz,
          gainDb: (ep.intensity / 100) * 12 * ceilingFactor,
          qFactor: AudioMath.clamp(1.55 / Math.max(ep.wide, 0.25), 0.7, 2.8),
          channelMask: 'both',
          enabled: true,
        },
        frequencies,
      );
    }

    const preStageCurve = frequencies.map((_, idx) => eqCurve[idx] + (sweepCurve ? sweepCurve[idx] : 0));
    const grAbs = Math.abs(params.limiterGainReductionDb ?? 0);
    const pfmHz = Math.round(params.epicenter?.pfmSubsonicHz ?? 28);
    const label = params.limiterEnabled
      ? `PFM ${pfmHz} Hz · GR -${grAbs < 0.05 ? '0.0' : grAbs.toFixed(1)} dB`
      : `OUT ${AudioMath.formatDb(params.preampDb)} · LIMITER OFF`;

    return {
      netCurve,
      preStageCurve,
      stageDeltaLabel: label,
      stageAccent: 'sage',
      peakNetDb,
      overdriveDb,
    };
  }
}
