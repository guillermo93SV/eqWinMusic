import { describe, expect, it } from 'vitest';
import type { EngineStatusDto } from '../models/AudioTypes';
import { EqProfileModel } from '../models/EqProfileModel';
import { SignalRackModel } from '../models/SignalRackModel';

function createEngineStatus(patch?: Partial<EngineStatusDto>): EngineStatusDto {
  return {
    active: true,
    mode: 'passthrough',
    captureDeviceId: 'cap-1',
    captureDeviceName: 'CABLE Output',
    renderDeviceId: 'out-1',
    renderDeviceName: 'Speakers (HT-S40R)',
    sampleRateHz: 48000,
    limiterGainReductionDb: -0.4,
    epicenterGrDb: -1.2,
    inputRmsDbfs: -16.5,
    inputLevelerGainDb: 2.8,
    lastError: null,
    idleStandby: false,
    ...patch,
  };
}

describe('SignalRackModel', () => {
  it('builds nodes and cables in exact DSP cascade order with live readouts', () => {
    const profile = EqProfileModel.createDefault('advanced')
      .withInputLeveler({ enabled: true, targetDbfs: -14, maxBoostDb: 9, speed: 'normal' })
      .withEpicenter({ enabled: true, intensity: 52, sweepHz: 56, pfmSubsonicHz: 26 })
      .updateBand('iso-0-32', (b) => b.withGain(6))
      .setAuxPassFilter('low', { enabled: true, gainDb: 3.0, frequencyHz: 100 })
      .withLimiterEnabled(true);

    const snap = SignalRackModel.buildSnapshot({
      profile,
      engineStatus: createEngineStatus(),
      masterVolume: { level: 0.78, muted: false },
      outputDeviceName: 'Speakers (HT-S40R)',
      outputPeakDbfs: -8.2,
      eqPeakBoostDb: 8.0,
      clipLatched: false,
    });

    expect(snap.nodes.map((n) => n.id)).toEqual([
      'in',
      'leveler',
      'epicenter',
      'eq',
      'output',
      'out',
    ]);
    expect(snap.cables).toHaveLength(5);
    expect(snap.cables.map((c) => c.id)).toEqual([
      'in->leveler',
      'leveler->epicenter',
      'epicenter->eq',
      'eq->output',
      'output->out',
    ]);

    const [leveler, epicenter, eq, output] = snap.modules;
    expect(leveler.bypassed).toBe(false);
    expect(leveler.readout).toBe('+2.8 dB');

    expect(epicenter.bypassed).toBe(false);
    expect(epicenter.readout).toBe('56 Hz · 52%');
    expect(epicenter.secondaryReadout).toBe('Sub GR -1.2 dB');

    expect(eq.bypassed).toBe(false);
    expect(eq.subtitle).toBe('10-Band');
    expect(eq.readout).toBe('Peak +8.0 dB');
    expect(eq.secondaryReadout).toContain('LS +3.0');

    expect(output.bypassed).toBe(false);
    expect(output.readout).toBe('PFM 26 Hz · GR -0.4 dB');
    expect(output.alertBadge).toBeUndefined();

    expect(snap.outputTerminal.readout).toBe('-8.2 dBFS');
    expect(snap.outputTerminal.secondaryReadout).toBe('Vol 78%');
  });

  it('marks bypassed modules and bypass cables cleanly when individual stages are OFF', () => {
    const profile = EqProfileModel.createDefault('basic')
      .withInputLeveler({ enabled: false })
      .withEpicenter({ enabled: false })
      .withLimiterEnabled(false);

    const snap = SignalRackModel.buildSnapshot({
      profile,
      engineStatus: createEngineStatus({ inputRmsDbfs: -20 }),
      masterVolume: { level: 0.5, muted: true },
      outputDeviceName: 'Headphones',
      outputPeakDbfs: -18,
      eqPeakBoostDb: 0,
      clipLatched: true,
    });

    const [leveler, epicenter, eq, output] = snap.modules;
    expect(leveler.bypassed).toBe(true);
    expect(leveler.readout).toBe('Bypass');
    expect(epicenter.bypassed).toBe(true);
    expect(epicenter.readout).toBe('Bypass');
    expect(eq.bypassed).toBe(false);
    expect(eq.subtitle).toBe('Basic');
    expect(eq.readout).toBe('Flat 0.0 dB');
    expect(output.bypassed).toBe(true);
    expect(output.alertBadge).toBe('CLIP');
    expect(snap.outputTerminal.secondaryReadout).toBe('MUTED');

    // Cable targeting a bypassed node is marked bypassed and neutral
    expect(snap.cables[0].bypassed).toBe(true); // in -> leveler
    expect(snap.cables[1].bypassed).toBe(true); // leveler -> epicenter
    expect(snap.cables[2].bypassed).toBe(false); // epicenter -> eq
    expect(snap.cables[3].bypassed).toBe(true); // eq -> output
  });

  it('marks all modules and cables bypassed under master global bypass', () => {
    const profile = EqProfileModel.createDefault('expert')
      .withBypass(true)
      .withEpicenter({ enabled: true })
      .withInputLeveler({ enabled: true });

    const snap = SignalRackModel.buildSnapshot({
      profile,
      engineStatus: createEngineStatus(),
      masterVolume: { level: 1.0, muted: false },
      outputDeviceName: 'Studio Monitors',
      outputPeakDbfs: -10,
      eqPeakBoostDb: 4,
    });

    expect(snap.globalBypass).toBe(true);
    expect(snap.modules.every((m) => m.bypassed)).toBe(true);
    expect(snap.cables.every((c) => c.bypassed && !c.active)).toBe(true);
  });

  it('scales cable energy (0..1) and flow duration inversely with audio loudness', () => {
    expect(SignalRackModel.normalizeDbfsToEnergy(-60)).toBe(0);
    expect(SignalRackModel.normalizeDbfsToEnergy(-31)).toBeCloseTo(0.5, 2);
    expect(SignalRackModel.normalizeDbfsToEnergy(-4)).toBe(1);

    const idleDur = SignalRackModel.computeFlowDurationSec(0);
    const hotDur = SignalRackModel.computeFlowDurationSec(1);
    expect(idleDur).toBeGreaterThan(hotDur);
    expect(hotDur).toBeGreaterThanOrEqual(0.5);
  });
});
