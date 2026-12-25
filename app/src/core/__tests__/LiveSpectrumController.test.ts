import { describe, expect, it, vi } from 'vitest';
import { MockAudioGateway } from '../gateways/MockAudioGateway';
import type { IAudioGateway } from '../gateways/IAudioGateway';
import type { SpectrumFrameDto } from '../models/AudioTypes';
import { LiveSpectrumController } from '../services/LiveSpectrumController';

function createControlledGateway() {
  const base = new MockAudioGateway();
  let emitFrame: ((frame: SpectrumFrameDto) => void) | null = null;
  const unsubSpy = vi.fn();

  const gateway: IAudioGateway = {
    getAudioDevices: () => base.getAudioDevices(),
    getCaptureDevices: () => base.getCaptureDevices(),
    getAppSessions: () => base.getAppSessions(),
    setAppVolume: (id, vol) => base.setAppVolume(id, vol),
    setAppMute: (id, muted) => base.setAppMute(id, muted),
    getMasterVolume: () => base.getMasterVolume(),
    setMasterVolume: (level) => base.setMasterVolume(level),
    setMasterMute: (muted) => base.setMasterMute(muted),
    getApoStatus: () => base.getApoStatus(),
    getEngineStatus: () => base.getEngineStatus(),
    startPassthroughEngine: (cap, ren) => base.startPassthroughEngine(cap, ren),
    stopPassthroughEngine: () => base.stopPassthroughEngine(),
    selectOutputDevice: (deviceId) => base.selectOutputDevice(deviceId),
    setLowLatencyMode: (enabled) => base.setLowLatencyMode(enabled),
    getAutostartEnabled: () => base.getAutostartEnabled(),
    setAutostartEnabled: (enabled) => base.setAutostartEnabled(enabled),
    getSpectrumFrame: async () => ({
      bins: new Array(64).fill(0),
      peakLeft: 0,
      peakRight: 0,
      source: 'idle',
      sampleRateHz: 48000,
    }),
    subscribeToSpectrum: async (cb) => {
      emitFrame = cb;
      return unsubSpy;
    },
    subscribeToDevicesChanged: (cb) => base.subscribeToDevicesChanged(cb),
    subscribeToDspStateChanged: (cb) => base.subscribeToDspStateChanged(cb),
    subscribeToEngineStatusChanged: (cb) => base.subscribeToEngineStatusChanged(cb),
    subscribeToMasterVolumeChanged: (cb) => base.subscribeToMasterVolumeChanged(cb),
    getDspState: () => base.getDspState(),
    applyDspState: (state) => base.applyDspState(state),
    listPresets: () => base.listPresets(),
    savePreset: (p) => base.savePreset(p),
    deletePreset: (id) => base.deletePreset(id),
    hideToTray: () => base.hideToTray(),
    startWindowDrag: () => base.startWindowDrag(),
  };

  return {
    gateway,
    emit: (frame: SpectrumFrameDto) => emitFrame?.(frame),
    unsubSpy,
  };
}

describe('LiveSpectrumController', () => {
  it('subscribes on start, interpolates live APO frames, and unsubscribes on stop', async () => {
    const { gateway, emit, unsubSpy } = createControlledGateway();
    const controller = new LiveSpectrumController(gateway, {
      binCount: 64,
      allowDemoFallback: false,
    });

    await controller.start();

    emit({
      bins: new Array(32).fill(0.8),
      peakLeft: 0.9,
      peakRight: 0.75,
      source: 'apo',
      sampleRateHz: 96000,
    });

    const snapshot = controller.sampleForRender(0.05, [], false);
    expect(snapshot.source).toBe('apo');
    expect(snapshot.badgeLabel).toBe('APO');
    expect(snapshot.sampleRateHz).toBe(96000);
    expect(snapshot.bins).toHaveLength(64);
    expect(snapshot.bins[0]).toBeGreaterThan(0.5);
    expect(snapshot.peakLeft).toBeGreaterThan(0.5);
    expect(snapshot.peakHoldLeft).toBeCloseTo(snapshot.peakLeft, 3);

    controller.stop();
    expect(unsubSpy).toHaveBeenCalledTimes(1);
  });

  it('maintains a true silent floor when connected to live WASAPI loopback with no audio', async () => {
    const { gateway, emit } = createControlledGateway();
    const controller = new LiveSpectrumController(gateway, {
      binCount: 64,
      allowDemoFallback: true,
    });

    await controller.start();

    emit({
      bins: new Array(64).fill(0),
      peakLeft: 0,
      peakRight: 0,
      source: 'loopback',
      sampleRateHz: 48000,
    });

    const snapshot = controller.sampleForRender(0.05, [], false);
    expect(snapshot.badgeLabel).toBe('WASAPI');
    expect(snapshot.bins.every((b) => b === 0)).toBe(true);
    expect(snapshot.peakLeft).toBe(0);
    expect(snapshot.peakRight).toBe(0);

    controller.stop();
  });

  it('falls back to SpectrumSimulator only when source is idle and allowDemoFallback is true', () => {
    const { gateway } = createControlledGateway();

    const previewCtrl = new LiveSpectrumController(gateway, {
      binCount: 64,
      allowDemoFallback: true,
    });
    const demoSnap = previewCtrl.sampleForRender(0.033, [], false);
    expect(demoSnap.badgeLabel).toBe('DEMO');
    expect(demoSnap.bins.some((v) => v > 0.01)).toBe(true);

    const nativeCtrl = new LiveSpectrumController(gateway, {
      binCount: 64,
      allowDemoFallback: false,
    });
    const silentSnap = nativeCtrl.sampleForRender(0.033, [], false);
    expect(silentSnap.bins.every((v) => v === 0)).toBe(true);
  });

  it('holds stereo peaks briefly and decays smoothly afterward', () => {
    const { gateway } = createControlledGateway();
    const controller = new LiveSpectrumController(gateway, {
      binCount: 64,
      allowDemoFallback: false,
    });

    controller.ingestFrame({
      bins: new Array(64).fill(0.9),
      peakLeft: 0.92,
      peakRight: 0.84,
      source: 'apo',
      sampleRateHz: 48000,
    });
    const high = controller.sampleForRender(0.05, [], false);
    const heldPeak = high.peakHoldLeft;
    expect(heldPeak).toBeGreaterThan(0.7);

    // Silence arrives: peak-hold should remain elevated during hold window, then decay
    controller.ingestFrame({
      bins: new Array(64).fill(0),
      peakLeft: 0,
      peakRight: 0,
      source: 'apo',
      sampleRateHz: 48000,
    });
    const duringHold = controller.sampleForRender(0.1, [], false);
    expect(duringHold.peakHoldLeft).toBeCloseTo(heldPeak, 2);

    let afterDecay = duringHold;
    for (let i = 0; i < 20; i++) {
      afterDecay = controller.sampleForRender(0.1, [], false);
    }
    expect(afterDecay.peakHoldLeft).toBeLessThan(heldPeak);
  });
});
