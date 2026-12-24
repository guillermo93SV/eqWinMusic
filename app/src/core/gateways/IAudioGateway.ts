import type {
  AppSessionDto,
  AudioDeviceDto,
  DspStateDto,
  PresetDto,
} from '../models/AudioTypes';

/**
 * Dependency Inversion contract decoupling all UI & services
 * from Tauri IPC and Windows WASAPI / APO native backends.
 */
export interface IAudioGateway {
  getAudioDevices(): Promise<AudioDeviceDto[]>;
  getAppSessions(): Promise<AppSessionDto[]>;
  setAppVolume(sessionId: string, volume: number): Promise<void>;
  setAppMute(sessionId: string, muted: boolean): Promise<void>;
  getDspState(): Promise<DspStateDto>;
  applyDspState(state: DspStateDto): Promise<void>;
  listPresets(): Promise<PresetDto[]>;
  savePreset(preset: PresetDto): Promise<PresetDto>;
  deletePreset(presetId: string): Promise<void>;
}
