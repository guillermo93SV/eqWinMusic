import { FrequencyResponseCalculator } from '../dsp/FrequencyResponseCalculator';
import { AudioMath } from '../models/AudioMath';
import { EqProfileModel } from '../models/EqProfileModel';
import type {
  ApoStatusDto,
  AppSessionDto,
  AudioDeviceDto,
  CaptureDeviceDto,
  DspStateDto,
  EngineStatusDto,
  MasterVolumeDto,
  PresetDto,
  SpectrumFrameDto,
} from '../models/AudioTypes';
import { SpectrumSimulator } from '../rendering/SpectrumSimulator';
import { EngineRoutingHelper } from '../services/EngineRoutingHelper';
import type { IAudioGateway, UnsubscribeFn } from './IAudioGateway';

interface MockSessionSeed extends AppSessionDto {
  readonly baseActivity: number;
  readonly tempo: number;
}

/**
 * Realistic in-memory audio gateway for browser preview and unit testing.
 * Simulates Windows endpoints, VB-Cable pass-through routing, live limiter GR,
 * master volume, APO status, spectrum subscriptions, app sessions, and presets.
 */
export class MockAudioGateway implements IAudioGateway {
  private readonly devices: AudioDeviceDto[] = [
    {
      id: 'dev-vbcable-in',
      name: 'CABLE Input (VB-Audio Virtual Cable)',
      isDefault: false,
      deviceType: 'usb',
    },
    {
      id: 'dev-sony-hts40r',
      name: 'Speakers (HT-S40R)',
      isDefault: true,
      deviceType: 'speakers',
    },
    {
      id: 'dev-sony-xm5',
      name: 'Sony WH-1000XM5 Stereo',
      isDefault: false,
      deviceType: 'bluetooth',
    },
    {
      id: 'dev-hd600-dac',
      name: 'Sennheiser HD 600 (USB DAC)',
      isDefault: false,
      deviceType: 'headphones',
    },
    {
      id: 'dev-lg-hdmi',
      name: 'LG UltraGear HDMI Audio',
      isDefault: false,
      deviceType: 'hdmi',
    },
  ];

  private readonly captureDevices: CaptureDeviceDto[] = [
    {
      id: 'cap-vbcable-out',
      name: 'CABLE Output (VB-Audio Virtual Cable)',
      isVirtualCable: true,
    },
    {
      id: 'cap-usb-mic',
      name: 'Microphone (USB Studio Interface)',
      isVirtualCable: false,
    },
  ];

  private readonly sessions: MockSessionSeed[] = [
    {
      id: 'sess-spotify',
      pid: 14208,
      name: 'Spotify',
      volume: 0.88,
      muted: false,
      peakLevel: 0.62,
      baseActivity: 0.64,
      tempo: 2.3,
    },
    {
      id: 'sess-chrome',
      pid: 9844,
      name: 'Google Chrome',
      volume: 0.72,
      muted: false,
      peakLevel: 0.36,
      baseActivity: 0.34,
      tempo: 1.7,
    },
    {
      id: 'sess-discord',
      pid: 11290,
      name: 'Discord',
      volume: 0.95,
      muted: false,
      peakLevel: 0.41,
      baseActivity: 0.28,
      tempo: 3.1,
    },
    {
      id: 'sess-cyberpunk',
      pid: 22104,
      name: 'Cyberpunk 2077',
      volume: 0.65,
      muted: false,
      peakLevel: 0.54,
      baseActivity: 0.58,
      tempo: 2.8,
    },
    {
      id: 'sess-system',
      pid: 4,
      name: 'System Sounds',
      volume: 0.5,
      muted: true,
      peakLevel: 0,
      baseActivity: 0.08,
      tempo: 1.1,
    },
  ];

  private readonly calculator = new FrequencyResponseCalculator(48000);
  private readonly simulator = new SpectrumSimulator(64, this.calculator);
  private readonly deviceListeners = new Set<(devices: AudioDeviceDto[]) => void>();
  private readonly dspListeners = new Set<(state: DspStateDto) => void>();
  private readonly engineStatusListeners = new Set<(status: EngineStatusDto) => void>();

  private masterVolume: MasterVolumeDto = { level: 0.78, muted: false };
  private autostartEnabled = false;
  private dspState: DspStateDto;
  private userPresets: PresetDto[];
  private engineStatus: EngineStatusDto = {
    active: false,
    mode: 'standby',
    captureDeviceId: null,
    captureDeviceName: null,
    renderDeviceId: null,
    renderDeviceName: null,
    sampleRateHz: 48000,
    limiterGainReductionDb: 0,
    epicenterGrDb: 0,
    inputRmsDbfs: -60,
    inputLevelerGainDb: 0,
    lastError: null,
    idleStandby: false,
    lowLatencyMode: false,
    latencyMs: 20.0,
  };

  constructor(initialPresets: PresetDto[] = []) {
    this.dspState = EqProfileModel.createDefault('advanced').toDto();
    this.userPresets = initialPresets.map((p) => structuredClone(p));
  }

  async getAudioDevices(): Promise<AudioDeviceDto[]> {
    return this.devices.map((device) => ({ ...device }));
  }

  async getCaptureDevices(): Promise<CaptureDeviceDto[]> {
    return this.captureDevices.map((device) => ({ ...device }));
  }

  async getAppSessions(): Promise<AppSessionDto[]> {
    const t = Date.now() / 1000;
    return this.sessions.map((session, idx) => {
      const wave =
        0.5 +
        0.3 * Math.sin(t * session.tempo + idx * 1.4) +
        0.2 * Math.sin(t * session.tempo * 2.13 + idx);
      const animatedPeak =
        session.muted || this.masterVolume.muted
          ? 0
          : AudioMath.clamp(session.baseActivity * wave * session.volume * 1.18, 0.02, 0.98);
      return {
        id: session.id,
        pid: session.pid,
        name: session.name,
        volume: session.volume,
        muted: session.muted,
        peakLevel: AudioMath.round(animatedPeak, 3),
      };
    });
  }

  async setAppVolume(sessionId: string, volume: number): Promise<void> {
    const target = this.sessions.find((s) => s.id === sessionId);
    if (target) {
      target.volume = AudioMath.clamp(volume, 0, 1);
    }
  }

  async setAppMute(sessionId: string, muted: boolean): Promise<void> {
    const target = this.sessions.find((s) => s.id === sessionId);
    if (target) {
      target.muted = Boolean(muted);
    }
  }

  async getMasterVolume(): Promise<MasterVolumeDto> {
    return { ...this.masterVolume };
  }

  async setMasterVolume(level: number): Promise<void> {
    this.masterVolume = {
      ...this.masterVolume,
      level: AudioMath.round(AudioMath.clamp(level, 0, 1), 3),
    };
  }

  async setMasterMute(muted: boolean): Promise<void> {
    this.masterVolume = { ...this.masterVolume, muted: Boolean(muted) };
  }

  async getApoStatus(): Promise<ApoStatusDto> {
    const frame = this.buildMockSpectrumFrame(0.033);
    return {
      dllRegistered: false,
      activeOnDefaultDevice: false,
      sharedMemoryMode: 'memory',
      telemetryActive: true,
      sampleRateHz: 48000,
      peakLeft: frame.peakLeft,
      peakRight: frame.peakRight,
    };
  }

  async getEngineStatus(): Promise<EngineStatusDto> {
    const inputRmsDbfs = this.computeMockInputRmsDbfs();
    return {
      ...this.engineStatus,
      limiterGainReductionDb: this.computeMockLimiterGrDb(),
      epicenterGrDb: this.computeMockEpicenterGrDb(),
      inputRmsDbfs,
      inputLevelerGainDb: this.computeMockInputLevelerGainDb(inputRmsDbfs),
    };
  }

  async startPassthroughEngine(
    captureDeviceId: string | null,
    renderDeviceId: string | null,
  ): Promise<EngineStatusDto> {
    const capture =
      (captureDeviceId ? this.captureDevices.find((c) => c.id === captureDeviceId) : null) ??
      EngineRoutingHelper.pickDefaultCaptureDevice(this.captureDevices);
    const physicalOutputs = EngineRoutingHelper.filterPhysicalRenderDevices(this.devices);
    const render =
      (renderDeviceId ? this.devices.find((d) => d.id === renderDeviceId) : null) ??
      EngineRoutingHelper.pickDefaultPhysicalRenderDevice(physicalOutputs);

    if (!capture || !render) {
      this.engineStatus = {
        ...this.engineStatus,
        active: false,
        mode: 'standby',
        limiterGainReductionDb: 0,
        lastError: 'Unable to locate VB-Cable capture or physical output device.',
      };
      return this.getEngineStatus();
    }

    this.engineStatus = {
      ...this.engineStatus,
      active: true,
      mode: 'passthrough',
      captureDeviceId: capture.id,
      captureDeviceName: capture.name,
      renderDeviceId: render.id,
      renderDeviceName: render.name,
      sampleRateHz: 48000,
      limiterGainReductionDb: 0,
      lastError: null,
      idleStandby: false,
      latencyMs: this.engineStatus.lowLatencyMode ? 6.0 : 20.0,
    };
    const next = await this.getEngineStatus();
    this.emitEngineStatus(next);
    return next;
  }

  async stopPassthroughEngine(): Promise<EngineStatusDto> {
    this.engineStatus = {
      ...this.engineStatus,
      active: false,
      mode: 'standby',
      limiterGainReductionDb: 0,
      lastError: null,
      idleStandby: false,
    };
    const next = await this.getEngineStatus();
    this.emitEngineStatus(next);
    return next;
  }

  async selectOutputDevice(deviceId: string): Promise<EngineStatusDto> {
    const target = this.devices.find((d) => d.id === deviceId);
    if (!target) {
      this.engineStatus = {
        ...this.engineStatus,
        lastError: `Output device not found: ${deviceId}`,
      };
      const next = await this.getEngineStatus();
      this.emitEngineStatus(next);
      return next;
    }

    const capture =
      (this.engineStatus.captureDeviceId
        ? this.captureDevices.find((c) => c.id === this.engineStatus.captureDeviceId)
        : null) ?? EngineRoutingHelper.pickDefaultCaptureDevice(this.captureDevices);

    this.engineStatus = {
      ...this.engineStatus,
      captureDeviceId: this.engineStatus.active ? (capture?.id ?? null) : this.engineStatus.captureDeviceId,
      captureDeviceName: this.engineStatus.active
        ? (capture?.name ?? null)
        : this.engineStatus.captureDeviceName,
      renderDeviceId: target.id,
      renderDeviceName: target.name,
      lastError: null,
      idleStandby: false,
    };
    const next = await this.getEngineStatus();
    this.emitEngineStatus(next);
    return next;
  }

  async setLowLatencyMode(enabled: boolean): Promise<EngineStatusDto> {
    const lowLatency = Boolean(enabled);
    this.engineStatus = {
      ...this.engineStatus,
      lowLatencyMode: lowLatency,
      latencyMs: lowLatency ? 6.0 : 20.0,
    };
    const next = await this.getEngineStatus();
    this.emitEngineStatus(next);
    return next;
  }

  async getAutostartEnabled(): Promise<boolean> {
    return this.autostartEnabled;
  }

  async setAutostartEnabled(enabled: boolean): Promise<boolean> {
    this.autostartEnabled = Boolean(enabled);
    return this.autostartEnabled;
  }

  async getSpectrumFrame(): Promise<SpectrumFrameDto> {
    return this.buildMockSpectrumFrame(0.033);
  }

  async subscribeToSpectrum(callback: (frame: SpectrumFrameDto) => void): Promise<UnsubscribeFn> {
    const timer = setInterval(() => {
      callback(this.buildMockSpectrumFrame(0.033));
    }, 33);

    return () => {
      clearInterval(timer);
    };
  }

  async subscribeToDevicesChanged(
    callback: (devices: AudioDeviceDto[]) => void,
  ): Promise<UnsubscribeFn> {
    this.deviceListeners.add(callback);
    return () => {
      this.deviceListeners.delete(callback);
    };
  }

  async subscribeToDspStateChanged(
    callback: (state: DspStateDto) => void,
  ): Promise<UnsubscribeFn> {
    this.dspListeners.add(callback);
    return () => {
      this.dspListeners.delete(callback);
    };
  }

  async subscribeToEngineStatusChanged(
    callback: (status: EngineStatusDto) => void,
  ): Promise<UnsubscribeFn> {
    this.engineStatusListeners.add(callback);
    return () => {
      this.engineStatusListeners.delete(callback);
    };
  }

  private emitEngineStatus(status: EngineStatusDto): void {
    for (const listener of this.engineStatusListeners) {
      listener({ ...status });
    }
  }

  async subscribeToMasterVolumeChanged(
    _callback: (vol: MasterVolumeDto) => void,
  ): Promise<UnsubscribeFn> {
    return () => {};
  }

  async getDspState(): Promise<DspStateDto> {
    return structuredClone(this.dspState);
  }

  async applyDspState(state: DspStateDto): Promise<void> {
    this.dspState = structuredClone(state);
    for (const listener of this.dspListeners) {
      listener(structuredClone(this.dspState));
    }
  }

  async listPresets(): Promise<PresetDto[]> {
    return this.userPresets.map((preset) => structuredClone(preset));
  }

  async savePreset(preset: PresetDto): Promise<PresetDto> {
    const copy = structuredClone(preset);
    const existingIdx = this.userPresets.findIndex((p) => p.id === copy.id);
    if (existingIdx >= 0) {
      this.userPresets[existingIdx] = copy;
    } else {
      this.userPresets.push(copy);
    }
    return structuredClone(copy);
  }

  async deletePreset(presetId: string): Promise<void> {
    this.userPresets = this.userPresets.filter((p) => p.id !== presetId);
  }

  async hideToTray(): Promise<void> {
    // No-op outside native Tauri desktop runtime
  }

  async startWindowDrag(): Promise<void> {
    // No-op outside native Tauri desktop runtime
  }

  private computeMockLimiterGrDb(): number {
    if (
      !this.engineStatus.active ||
      this.dspState.bypass ||
      !this.dspState.limiterEnabled ||
      this.masterVolume.muted
    ) {
      return 0;
    }

    const maxBandBoost = this.dspState.bands.reduce(
      (max, band) => (band.enabled && band.gainDb > max ? band.gainDb : max),
      0,
    );
    const netHeadroomExceedDb = maxBandBoost + this.dspState.preampDb - 2.5;
    if (netHeadroomExceedDb <= 0) {
      return 0;
    }

    const pulse = 0.55 + 0.45 * Math.abs(Math.sin(Date.now() / 360));
    return AudioMath.round(-Math.min(12, netHeadroomExceedDb * 0.55 * pulse), 1);
  }

  private computeMockEpicenterGrDb(): number {
    const ep = this.dspState.epicenter;
    if (
      !this.engineStatus.active ||
      this.dspState.bypass ||
      this.masterVolume.muted ||
      !ep?.enabled ||
      ep.levelerEnabled === false
    ) {
      return 0;
    }

    const intensityFactor = AudioMath.clamp(ep.intensity / 50, 0.2, 2.0);
    const ceilingFactor = AudioMath.clamp(1 + Math.abs(ep.outputCeilingDb ?? -3.0) / 8, 1.0, 2.5);
    const pulse = 0.72 + 0.28 * Math.abs(Math.sin(Date.now() / 310));
    return AudioMath.round(Math.min(12, 1.45 * intensityFactor * ceilingFactor * pulse), 1);
  }

  private computeMockInputRmsDbfs(): number {
    if (!this.engineStatus.active || this.masterVolume.muted) {
      return -60;
    }
    const wave = Math.sin(Date.now() / 1200) * 1.6;
    return AudioMath.round(-18.5 + wave, 1);
  }

  private computeMockInputLevelerGainDb(inputRmsDbfs: number): number {
    const lvl = this.dspState.inputLeveler;
    if (!this.engineStatus.active || this.dspState.bypass || !lvl?.enabled || inputRmsDbfs <= -55) {
      return 0;
    }
    const rawDelta = lvl.targetDbfs - inputRmsDbfs;
    return AudioMath.round(AudioMath.clamp(rawDelta, -12, lvl.maxBoostDb), 1);
  }

  private buildMockSpectrumFrame(deltaSec: number): SpectrumFrameDto {
    const raw = this.simulator.sample(
      deltaSec,
      this.dspState.bands,
      this.dspState.bypass,
      this.calculator,
    );
    const scale = this.masterVolume.muted ? 0 : Math.max(0.15, this.masterVolume.level);
    const bins = Array.from(raw, (v) => AudioMath.round(AudioMath.clamp(v * scale, 0, 1), 3));
    const maxBin = bins.reduce((acc, v) => (v > acc ? v : acc), 0);
    const leftBias = this.dspState.balance > 0 ? 1 - this.dspState.balance * 0.65 : 1;
    const rightBias = this.dspState.balance < 0 ? 1 + this.dspState.balance * 0.65 : 1;

    return {
      bins,
      peakLeft: AudioMath.round(AudioMath.clamp(maxBin * leftBias, 0, 1), 3),
      peakRight: AudioMath.round(AudioMath.clamp(maxBin * rightBias, 0, 1), 3),
      source: 'idle',
      sampleRateHz: 48000,
    };
  }
}
