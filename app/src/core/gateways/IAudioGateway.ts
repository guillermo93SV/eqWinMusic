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

export type UnsubscribeFn = () => void;

/**
 * Dependency Inversion contract decoupling all UI & services
 * from Tauri IPC and Windows WASAPI / APO native backends.
 */
export interface IAudioGateway {
  getAudioDevices(): Promise<AudioDeviceDto[]>;
  getCaptureDevices(): Promise<CaptureDeviceDto[]>;
  getAppSessions(): Promise<AppSessionDto[]>;
  setAppVolume(sessionId: string, volume: number): Promise<void>;
  setAppMute(sessionId: string, muted: boolean): Promise<void>;
  getMasterVolume(): Promise<MasterVolumeDto>;
  setMasterVolume(level: number): Promise<void>;
  setMasterMute(muted: boolean): Promise<void>;
  getApoStatus(): Promise<ApoStatusDto>;
  getEngineStatus(): Promise<EngineStatusDto>;
  startPassthroughEngine(
    captureDeviceId: string | null,
    renderDeviceId: string | null,
  ): Promise<EngineStatusDto>;
  stopPassthroughEngine(): Promise<EngineStatusDto>;
  selectOutputDevice(deviceId: string): Promise<EngineStatusDto>;
  setLowLatencyMode(enabled: boolean): Promise<EngineStatusDto>;
  getAutostartEnabled(): Promise<boolean>;
  setAutostartEnabled(enabled: boolean): Promise<boolean>;
  getSpectrumFrame(): Promise<SpectrumFrameDto>;
  subscribeToSpectrum(callback: (frame: SpectrumFrameDto) => void): Promise<UnsubscribeFn>;
  subscribeToDevicesChanged(callback: (devices: AudioDeviceDto[]) => void): Promise<UnsubscribeFn>;
  subscribeToDspStateChanged(callback: (state: DspStateDto) => void): Promise<UnsubscribeFn>;
  subscribeToEngineStatusChanged(
    callback: (status: EngineStatusDto) => void,
  ): Promise<UnsubscribeFn>;
  subscribeToMasterVolumeChanged(callback: (vol: MasterVolumeDto) => void): Promise<UnsubscribeFn>;
  getDspState(): Promise<DspStateDto>;
  applyDspState(state: DspStateDto): Promise<void>;
  listPresets(): Promise<PresetDto[]>;
  savePreset(preset: PresetDto): Promise<PresetDto>;
  deletePreset(presetId: string): Promise<void>;
  hideToTray(): Promise<void>;
  startWindowDrag(): Promise<void>;
}
