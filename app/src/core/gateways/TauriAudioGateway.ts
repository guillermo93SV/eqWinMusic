import { invoke } from '@tauri-apps/api/core';
import type {
  AppSessionDto,
  AudioDeviceDto,
  DspStateDto,
  PresetDto,
} from '../models/AudioTypes';
import type { IAudioGateway } from './IAudioGateway';

/**
 * Production Tauri 2 IPC gateway invoking Rust backend commands directly.
 */
export class TauriAudioGateway implements IAudioGateway {
  async getAudioDevices(): Promise<AudioDeviceDto[]> {
    return invoke<AudioDeviceDto[]>('get_audio_devices');
  }

  async getAppSessions(): Promise<AppSessionDto[]> {
    return invoke<AppSessionDto[]>('get_app_sessions');
  }

  async setAppVolume(sessionId: string, volume: number): Promise<void> {
    await invoke<void>('set_app_volume', { sessionId, volume });
  }

  async setAppMute(sessionId: string, muted: boolean): Promise<void> {
    await invoke<void>('set_app_mute', { sessionId, muted });
  }

  async getDspState(): Promise<DspStateDto> {
    return invoke<DspStateDto>('get_dsp_state');
  }

  async applyDspState(state: DspStateDto): Promise<void> {
    await invoke<void>('apply_dsp_state', { state });
  }

  async listPresets(): Promise<PresetDto[]> {
    return invoke<PresetDto[]>('list_presets');
  }

  async savePreset(preset: PresetDto): Promise<PresetDto> {
    return invoke<PresetDto>('save_preset', { preset });
  }

  async deletePreset(presetId: string): Promise<void> {
    await invoke<void>('delete_preset', { presetId });
  }
}
