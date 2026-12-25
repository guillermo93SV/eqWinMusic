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
  it('builds the 4-stage DSP rack (IN -> Leveler -> Epicenter -> EQ -> Stereo Stage) cleanly', () => {
    const profile = EqProfileModel.createDefault('advanced')
      .withInputLeveler({ enabled: true, targetDbfs: -14, maxBoostDb: 9, speed: 'normal' })
      .withEpicenter({ enabled: true, intensity: 52, sweepHz: 56, pfmSubsonicHz: 26 })
      .updateBand('iso-0-32', (b) => b.withGain(6))
      .setAuxPassFilter('low', { enabled: true, gainDb: 3.0, frequencyHz: 100 })
      .withStereoStage({ enabled: true, width: 1.15, monoBassHz: 100, crossfeed: 0.25 });

    const snap = SignalRackModel.buildSnapshot({
      profile,
      engineStatus: createEngineStatus(),
      outputPeakDbfs: -8.2,
      eqPeakBoostDb: 8.0,
    });

    expect(snap.nodes.map((n) => n.id)).toEqual(['in', 'leveler', 'epicenter', 'eq', 'stereo']);
    expect(snap.modules.map((m) => m.id)).toEqual(['leveler', 'epicenter', 'eq', 'stereo']);
    expect(snap.cables).toHaveLength(4);
    expect(snap.cables.map((c) => c.id)).toEqual([
      'in->leveler',
      'leveler->epicenter',
      'epicenter->eq',
      'eq->stereo',
    ]);

    const [leveler, epicenter, eq, stereo] = snap.modules;
    expect(leveler.bypassed).toBe(false);
    expect(leveler.readout).toBe('+2.8 dB');

    expect(epicenter.bypassed).toBe(false);
    expect(epicenter.readout).toBe('56 Hz · 52%');
    expect(epicenter.secondaryReadout).toBe('PFM 26 Hz · GR -1.2');

    expect(eq.bypassed).toBe(false);
    expect(eq.subtitle).toBe('10-Band');
    expect(eq.readout).toBe('Peak +8.0 dB');
    expect(eq.secondaryReadout).toContain('LS +3.0');

    expect(stereo.bypassed).toBe(false);
    expect(stereo.accent).toBe('rose');
    expect(stereo.readout).toBe('115% · Mono <100 Hz');
    expect(stereo.secondaryReadout).toBe('Crossfeed 25%');
  });

  it('marks bypassed modules and bypass cables cleanly when individual stages are OFF', () => {
    const profile = EqProfileModel.createDefault('basic')
      .withInputLeveler({ enabled: false })
      .withEpicenter({ enabled: false })
      .withStereoStage({ enabled: false });

    const snap = SignalRackModel.buildSnapshot({
      profile,
      engineStatus: createEngineStatus({ inputRmsDbfs: -20 }),
      outputPeakDbfs: -18,
      eqPeakBoostDb: 0,
    });

    const [leveler, epicenter, eq, stereo] = snap.modules;
    expect(leveler.bypassed).toBe(true);
    expect(leveler.readout).toBe('Bypass');
    expect(epicenter.bypassed).toBe(true);
    expect(epicenter.readout).toBe('Bypass');
    expect(eq.bypassed).toBe(false);
    expect(eq.subtitle).toBe('Basic');
    expect(eq.readout).toBe('Flat 0.0 dB');
    expect(stereo.bypassed).toBe(true);
    expect(stereo.readout).toBe('Bypass');
    expect(stereo.secondaryReadout).toBe('Direct');

    expect(snap.cables[0].bypassed).toBe(true); // in -> leveler
    expect(snap.cables[1].bypassed).toBe(true); // leveler -> epicenter
    expect(snap.cables[2].bypassed).toBe(false); // epicenter -> eq
    expect(snap.cables[3].bypassed).toBe(true); // eq -> stereo
  });

  it('marks all modules and cables bypassed under master global bypass', () => {
    const profile = EqProfileModel.createDefault('expert')
      .withBypass(true)
      .withEpicenter({ enabled: true })
      .withInputLeveler({ enabled: true })
      .withStereoStage({ enabled: true });

    const snap = SignalRackModel.buildSnapshot({
      profile,
      engineStatus: createEngineStatus(),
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
