import { OutputMeterMath } from '../dsp/OutputMeterMath';
import { AudioMath } from './AudioMath';
import type { EngineStatusDto, EqMode, MasterVolumeDto } from './AudioTypes';
import { isAuxPassFilterBand } from './EqModeTemplates';
import type { EqProfileModel } from './EqProfileModel';

export type RackModuleId = 'leveler' | 'epicenter' | 'eq' | 'output';
export type RackTerminalId = 'in' | 'out';
export type RackNodeId = RackTerminalId | RackModuleId;
export type RackAccent = 'neutral' | 'steel' | 'orange' | 'brass' | 'sage';

export interface RackNodeState {
  readonly id: RackNodeId;
  readonly label: string;
  readonly subtitle: string;
  readonly accent: RackAccent;
  readonly enabled: boolean;
  readonly bypassed: boolean;
  readonly toggleable: boolean;
  readonly readout: string;
  readonly secondaryReadout?: string;
  readonly alertBadge?: string;
  readonly hasActivity: boolean;
}

export interface RackCableState {
  readonly id: string;
  readonly fromId: RackNodeId;
  readonly toId: RackNodeId;
  readonly accent: RackAccent;
  readonly active: boolean;
  readonly bypassed: boolean;
  readonly energy: number;
  readonly flowDurationSec: number;
}

export interface SignalRackSnapshotInput {
  readonly profile: EqProfileModel;
  readonly engineStatus: EngineStatusDto | null;
  readonly masterVolume: MasterVolumeDto;
  readonly outputDeviceName: string;
  readonly outputPeakDbfs: number;
  readonly eqPeakBoostDb: number;
  readonly clipLatched?: boolean;
}

export interface SignalRackSnapshot {
  readonly inputTerminal: RackNodeState;
  readonly modules: readonly RackNodeState[];
  readonly outputTerminal: RackNodeState;
  readonly nodes: readonly RackNodeState[];
  readonly cables: readonly RackCableState[];
  readonly globalBypass: boolean;
}

/**
 * Pure immutable model describing the ordered vertical DSP signal rack:
 * IN -> Auto-Leveler -> Epicenter Bass -> EQ + Shelves -> PFM + Limiter -> OUT.
 * Computes active/bypassed states, normalized cable energy (0..1), and concise readouts.
 */
export class SignalRackModel {
  static readonly MODULE_ORDER: readonly RackModuleId[] = [
    'leveler',
    'epicenter',
    'eq',
    'output',
  ];

  static normalizeDbfsToEnergy(dbfs: number): number {
    if (!Number.isFinite(dbfs) || dbfs <= -56) return 0;
    return AudioMath.round(AudioMath.clamp((dbfs + 56) / 50, 0, 1), 3);
  }

  static computeFlowDurationSec(energy: number): number {
    const clamped = AudioMath.clamp(energy, 0, 1);
    return AudioMath.round(2.6 - clamped * 1.95, 2);
  }

  static formatModeShort(mode: EqMode): string {
    if (mode === 'basic') return 'Basic';
    if (mode === 'expert') return 'Expert';
    return '10-Band';
  }

  static buildSnapshot(input: SignalRackSnapshotInput): SignalRackSnapshot {
    const {
      profile,
      engineStatus,
      masterVolume,
      outputDeviceName,
      outputPeakDbfs,
      eqPeakBoostDb,
      clipLatched = false,
    } = input;

    const globalBypass = profile.bypass;
    const rawInRms = engineStatus?.inputRmsDbfs ?? -60;
    const effectiveInRms = rawInRms > -59.5 ? rawInRms : outputPeakDbfs > -55 ? outputPeakDbfs - 4 : -60;
    const inEnergy = SignalRackModel.normalizeDbfsToEnergy(effectiveInRms);
    const outEnergy = SignalRackModel.normalizeDbfsToEnergy(outputPeakDbfs);
    const hasSignal = inEnergy > 0.04 || outEnergy > 0.04;

    const inputTerminal = SignalRackModel.buildInputTerminal(
      engineStatus,
      effectiveInRms,
      hasSignal,
    );
    const levelerNode = SignalRackModel.buildLevelerNode(profile, engineStatus, globalBypass, hasSignal);
    const epicenterNode = SignalRackModel.buildEpicenterNode(profile, engineStatus, globalBypass, hasSignal);
    const eqNode = SignalRackModel.buildEqNode(profile, eqPeakBoostDb, globalBypass, hasSignal);
    const outputNode = SignalRackModel.buildOutputNode(
      profile,
      engineStatus,
      globalBypass,
      clipLatched,
      hasSignal,
    );
    const outputTerminal = SignalRackModel.buildOutputTerminal(
      outputDeviceName,
      outputPeakDbfs,
      masterVolume,
      outEnergy > 0.04,
    );

    const modules: readonly RackNodeState[] = [levelerNode, epicenterNode, eqNode, outputNode];
    const nodes: readonly RackNodeState[] = [inputTerminal, ...modules, outputTerminal];

    const stageEnergies: readonly number[] = [
      inEnergy,
      levelerNode.bypassed
        ? inEnergy * 0.45
        : AudioMath.clamp(inEnergy + Math.max(0, (engineStatus?.inputLevelerGainDb ?? 0) / 24), 0, 1),
      epicenterNode.bypassed
        ? inEnergy * 0.45
        : AudioMath.clamp(inEnergy + (profile.epicenter.intensity / 100) * 0.25, 0, 1),
      eqNode.bypassed
        ? inEnergy * 0.45
        : AudioMath.clamp(Math.max(inEnergy, outEnergy) + Math.min(0.2, eqPeakBoostDb / 36), 0, 1),
      outputNode.bypassed ? outEnergy * 0.45 : outEnergy,
      outEnergy,
    ];

    const cables: RackCableState[] = [];
    for (let i = 0; i < nodes.length - 1; i++) {
      const from = nodes[i];
      const to = nodes[i + 1];
      const cableBypassed = globalBypass || (to.toggleable && to.bypassed);
      const energy = cableBypassed
        ? AudioMath.round(Math.min(0.25, stageEnergies[i] * 0.35), 3)
        : AudioMath.round(Math.max(stageEnergies[i], stageEnergies[i + 1] * 0.85), 3);
      const accent: RackAccent =
        to.id === 'out'
          ? from.bypassed
            ? 'neutral'
            : from.accent
          : to.bypassed
            ? 'neutral'
            : to.accent;

      cables.push({
        id: `${from.id}->${to.id}`,
        fromId: from.id,
        toId: to.id,
        accent,
        active: !cableBypassed && hasSignal,
        bypassed: cableBypassed,
        energy,
        flowDurationSec: SignalRackModel.computeFlowDurationSec(energy),
      });
    }

    return {
      inputTerminal,
      modules,
      outputTerminal,
      nodes,
      cables,
      globalBypass,
    };
  }

  private static buildInputTerminal(
    engineStatus: EngineStatusDto | null,
    rmsDbfs: number,
    hasSignal: boolean,
  ): RackNodeState {
    const captureName = engineStatus?.captureDeviceName ?? 'CABLE Input';
    const readout = rmsDbfs <= -59.5 ? 'IDLE' : `${rmsDbfs.toFixed(1)} dBFS`;
    return {
      id: 'in',
      label: 'IN',
      subtitle: `${captureName} · Live Audio`,
      accent: 'neutral',
      enabled: true,
      bypassed: false,
      toggleable: false,
      readout,
      hasActivity: hasSignal,
    };
  }

  private static buildLevelerNode(
    profile: EqProfileModel,
    engineStatus: EngineStatusDto | null,
    globalBypass: boolean,
    hasSignal: boolean,
  ): RackNodeState {
    const enabled = profile.inputLeveler.enabled;
    const bypassed = globalBypass || !enabled;
    const gainDb = engineStatus?.inputLevelerGainDb ?? 0;
    const speedLabel =
      profile.inputLeveler.speed.charAt(0).toUpperCase() + profile.inputLeveler.speed.slice(1);

    return {
      id: 'leveler',
      label: 'Auto-Leveler',
      subtitle: `Target ${profile.inputLeveler.targetDbfs.toFixed(0)} dBFS`,
      accent: 'steel',
      enabled,
      bypassed,
      toggleable: true,
      readout: bypassed ? 'Bypass' : AudioMath.formatDb(gainDb),
      secondaryReadout: bypassed ? speedLabel : `${speedLabel} · Max +${profile.inputLeveler.maxBoostDb.toFixed(0)} dB`,
      hasActivity: !bypassed && hasSignal,
    };
  }

  private static buildEpicenterNode(
    profile: EqProfileModel,
    engineStatus: EngineStatusDto | null,
    globalBypass: boolean,
    hasSignal: boolean,
  ): RackNodeState {
    const ep = profile.epicenter;
    const bypassed = globalBypass || !ep.enabled;
    const grAbs = Math.abs(engineStatus?.epicenterGrDb ?? 0);
    const grStr = `Sub GR -${grAbs < 0.05 ? '0.0' : grAbs.toFixed(1)} dB`;

    return {
      id: 'epicenter',
      label: 'Epicenter Bass',
      subtitle: 'Sub-Harmonic Restorer',
      accent: 'orange',
      enabled: ep.enabled,
      bypassed,
      toggleable: true,
      readout: bypassed ? 'Bypass' : `${Math.round(ep.sweepHz)} Hz · ${Math.round(ep.intensity)}%`,
      secondaryReadout: bypassed ? `PFM ${Math.round(ep.pfmSubsonicHz)} Hz` : grStr,
      hasActivity: !bypassed && hasSignal,
    };
  }

  private static buildEqNode(
    profile: EqProfileModel,
    eqPeakBoostDb: number,
    globalBypass: boolean,
    hasSignal: boolean,
  ): RackNodeState {
    const primaryBands = profile.bands.filter((b) => !isAuxPassFilterBand(b.toDto()));
    const anyPrimaryEnabled = primaryBands.some((b) => b.enabled);
    const lowShelf = profile.getAuxPassFilter('low');
    const highShelf = profile.getAuxPassFilter('high');
    const anyBandEnabled = anyPrimaryEnabled || lowShelf.enabled || highShelf.enabled;
    const bypassed = globalBypass || !anyBandEnabled;

    const modeStr = SignalRackModel.formatModeShort(profile.mode);
    const peakStr = eqPeakBoostDb >= 0.15 ? `Peak +${eqPeakBoostDb.toFixed(1)} dB` : 'Flat 0.0 dB';

    const shelfParts: string[] = [];
    if (lowShelf.enabled) {
      shelfParts.push(
        lowShelf.filterType === 'highPass'
          ? `LC ${Math.round(lowShelf.frequencyHz)}Hz`
          : `LS ${lowShelf.gainDb >= 0 ? '+' : ''}${lowShelf.gainDb.toFixed(1)}`,
      );
    }
    if (highShelf.enabled) {
      shelfParts.push(
        highShelf.filterType === 'lowPass'
          ? `HC ${AudioMath.formatFrequencyShort(highShelf.frequencyHz)}`
          : `HS ${highShelf.gainDb >= 0 ? '+' : ''}${highShelf.gainDb.toFixed(1)}`,
      );
    }

    return {
      id: 'eq',
      label: 'EQ + Shelves',
      subtitle: modeStr,
      accent: 'brass',
      enabled: anyBandEnabled,
      bypassed,
      toggleable: true,
      readout: bypassed ? 'Bypass' : peakStr,
      secondaryReadout: shelfParts.length > 0 ? shelfParts.join(' · ') : `${primaryBands.length} bands`,
      hasActivity: !bypassed && hasSignal,
    };
  }

  private static buildOutputNode(
    profile: EqProfileModel,
    engineStatus: EngineStatusDto | null,
    globalBypass: boolean,
    clipLatched: boolean,
    hasSignal: boolean,
  ): RackNodeState {
    const limiterOn = profile.limiterEnabled;
    const bypassed = globalBypass || !limiterOn;
    const grAbs = Math.abs(engineStatus?.limiterGainReductionDb ?? 0);
    const pfmHz = Math.round(profile.epicenter.pfmSubsonicHz);
    const grText = `GR -${grAbs < 0.05 ? '0.0' : grAbs.toFixed(1)} dB`;

    return {
      id: 'output',
      label: 'PFM + Limiter',
      subtitle: `Out ${AudioMath.formatDb(profile.preampDb)}`,
      accent: 'sage',
      enabled: limiterOn,
      bypassed,
      toggleable: true,
      readout: bypassed ? 'Limiter OFF' : `PFM ${pfmHz} Hz · ${grText}`,
      secondaryReadout: clipLatched ? 'CLIP Guard Tripped' : limiterOn ? 'Clip Guard Safe' : 'Unprotected',
      alertBadge: clipLatched ? 'CLIP' : undefined,
      hasActivity: !bypassed && hasSignal,
    };
  }

  private static buildOutputTerminal(
    outputDeviceName: string,
    outputPeakDbfs: number,
    masterVolume: MasterVolumeDto,
    hasActivity: boolean,
  ): RackNodeState {
    const volPct = Math.round(AudioMath.clamp(masterVolume.level, 0, 1) * 100);
    const peakText = OutputMeterMath.formatDbfs(outputPeakDbfs);
    return {
      id: 'out',
      label: 'OUT',
      subtitle: outputDeviceName || 'System Output',
      accent: 'neutral',
      enabled: !masterVolume.muted,
      bypassed: masterVolume.muted,
      toggleable: false,
      readout: peakText,
      secondaryReadout: masterVolume.muted ? 'MUTED' : `Vol ${volPct}%`,
      hasActivity: hasActivity && !masterVolume.muted,
    };
  }
}
