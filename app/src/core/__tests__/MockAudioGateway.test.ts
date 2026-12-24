import { describe, expect, it, vi } from 'vitest';
import { MockAudioGateway } from '../gateways/MockAudioGateway';
import { EqProfileModel } from '../models/EqProfileModel';

describe('MockAudioGateway (Sprint 2 Extensions)', () => {
  it('manages Windows master volume clamping and mute state', async () => {
    const gateway = new MockAudioGateway();

    const initial = await gateway.getMasterVolume();
    expect(initial.level).toBeGreaterThan(0);
    expect(initial.muted).toBe(false);

    await gateway.setMasterVolume(1.5);
    expect((await gateway.getMasterVolume()).level).toBe(1);

    await gateway.setMasterVolume(-0.4);
    expect((await gateway.getMasterVolume()).level).toBe(0);

    await gateway.setMasterMute(true);
    expect((await gateway.getMasterVolume()).muted).toBe(true);

    // Muted master should silence spectrum peaks
    const frame = await gateway.getSpectrumFrame();
    expect(frame.bins).toHaveLength(64);
    expect(frame.peakLeft).toBe(0);
    expect(frame.peakRight).toBe(0);
  });

  it('returns valid APO status and handles hideToTray safely', async () => {
    const gateway = new MockAudioGateway();
    const status = await gateway.getApoStatus();

    expect(status.sharedMemoryMode).toBe('memory');
    expect(status.sampleRateHz).toBe(48000);
    expect(typeof status.dllRegistered).toBe('boolean');
    expect(typeof status.activeOnDefaultDevice).toBe('boolean');

    await expect(gateway.hideToTray()).resolves.toBeUndefined();
  });

  it('manages WASAPI Pass-Through engine lifecycle and live limiter gain reduction', async () => {
    const gateway = new MockAudioGateway();

    const captures = await gateway.getCaptureDevices();
    expect(captures.some((c) => c.isVirtualCable)).toBe(true);

    const standby = await gateway.getEngineStatus();
    expect(standby.active).toBe(false);
    expect(standby.mode).toBe('standby');
    expect(standby.limiterGainReductionDb).toBe(0);

    const running = await gateway.startPassthroughEngine(null, null);
    expect(running.active).toBe(true);
    expect(running.mode).toBe('passthrough');
    expect(running.captureDeviceName).toContain('CABLE Output');
    expect(running.renderDeviceName).toContain('HT-S40R');
    expect(running.lastError).toBeNull();

    // Heavy bass boost + active Epicenter + Input Leveler triggers live telemetry
    const boosted = EqProfileModel.createDefault('basic')
      .updateBand('basic-bass', (b) => b.withGain(9))
      .withLimiterEnabled(true)
      .withEpicenter({ enabled: true, intensity: 60, levelerEnabled: true, outputCeilingDb: -3.0 })
      .withInputLeveler({ enabled: true, targetDbfs: -14, maxBoostDb: 9, speed: 'normal' })
      .toDto();
    await gateway.applyDspState(boosted);

    const activeStatus = await gateway.getEngineStatus();
    expect(activeStatus.limiterGainReductionDb).toBeLessThan(0);
    expect(activeStatus.epicenterGrDb).toBeGreaterThan(0);
    expect(activeStatus.inputRmsDbfs).toBeGreaterThan(-30);
    expect(activeStatus.inputRmsDbfs).toBeLessThan(-10);
    expect(activeStatus.inputLevelerGainDb).toBeGreaterThan(0);

    const stopped = await gateway.stopPassthroughEngine();
    expect(stopped.active).toBe(false);
    expect(stopped.mode).toBe('standby');
    expect(stopped.limiterGainReductionDb).toBe(0);
    expect(stopped.epicenterGrDb).toBe(0);
    expect(stopped.inputLevelerGainDb).toBe(0);
  });

  it('hot-switches physical output via selectOutputDevice and notifies engine status subscribers', async () => {
    const gateway = new MockAudioGateway();
    const statusCb = vi.fn();
    const unsub = await gateway.subscribeToEngineStatusChanged(statusCb);

    await gateway.startPassthroughEngine(null, 'dev-sony-hts40r');
    const switched = await gateway.selectOutputDevice('dev-hd600-dac');

    expect(switched.active).toBe(true);
    expect(switched.renderDeviceId).toBe('dev-hd600-dac');
    expect(switched.renderDeviceName).toContain('HD 600');
    expect(switched.idleStandby).toBe(false);
    expect(statusCb).toHaveBeenLastCalledWith(expect.objectContaining({ renderDeviceId: 'dev-hd600-dac' }));

    unsub();
  });

  it('toggles Windows autostart preference cleanly', async () => {
    const gateway = new MockAudioGateway();
    expect(await gateway.getAutostartEnabled()).toBe(false);

    expect(await gateway.setAutostartEnabled(true)).toBe(true);
    expect(await gateway.getAutostartEnabled()).toBe(true);

    expect(await gateway.setAutostartEnabled(false)).toBe(false);
    expect(await gateway.getAutostartEnabled()).toBe(false);
  });

  it('supports reactive subscriptions for spectrum, DSP state, and devices', async () => {
    vi.useFakeTimers();
    try {
      const gateway = new MockAudioGateway();

      const spectrumCb = vi.fn();
      const unsubSpectrum = await gateway.subscribeToSpectrum(spectrumCb);
      vi.advanceTimersByTime(100);
      expect(spectrumCb).toHaveBeenCalled();
      const callsBeforeStop = spectrumCb.mock.calls.length;
      unsubSpectrum();
      vi.advanceTimersByTime(100);
      expect(spectrumCb.mock.calls.length).toBe(callsBeforeStop);

      const dspCb = vi.fn();
      const unsubDsp = await gateway.subscribeToDspStateChanged(dspCb);
      const nextDsp = EqProfileModel.createDefault('basic').withBypass(true).toDto();
      await gateway.applyDspState(nextDsp);
      expect(dspCb).toHaveBeenCalledWith(nextDsp);
      unsubDsp();

      const devCb = vi.fn();
      const unsubDev = await gateway.subscribeToDevicesChanged(devCb);
      unsubDev();
    } finally {
      vi.useRealTimers();
    }
  });
});
