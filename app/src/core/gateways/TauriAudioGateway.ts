import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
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
import type { IAudioGateway, UnsubscribeFn } from './IAudioGateway';

/**
 * Production Tauri 2 IPC gateway invoking Rust backend commands
 * and subscribing to real-time Windows WASAPI / Pass-Through / APO events.
 */
export class TauriAudioGateway implements IAudioGateway {
  async getAudioDevices(): Promise<AudioDeviceDto[]> {
    return invoke<AudioDeviceDto[]>('get_audio_devices');
  }

  async getCaptureDevices(): Promise<CaptureDeviceDto[]> {
    return invoke<CaptureDeviceDto[]>('get_capture_devices');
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

  async getMasterVolume(): Promise<MasterVolumeDto> {
    return invoke<MasterVolumeDto>('get_master_volume');
  }

  async setMasterVolume(level: number): Promise<void> {
    await invoke<void>('set_master_volume', { level });
  }

  async setMasterMute(muted: boolean): Promise<void> {
    await invoke<void>('set_master_mute', { muted });
  }

  async getApoStatus(): Promise<ApoStatusDto> {
    return invoke<ApoStatusDto>('get_apo_status');
  }

  async getEngineStatus(): Promise<EngineStatusDto> {
    return invoke<EngineStatusDto>('get_engine_status');
  }

  async startPassthroughEngine(
    captureDeviceId: string | null,
    renderDeviceId: string | null,
  ): Promise<EngineStatusDto> {
    return invoke<EngineStatusDto>('start_passthrough_engine', {
      captureDeviceId,
      renderDeviceId,
    });
  }

  async stopPassthroughEngine(): Promise<EngineStatusDto> {
    return invoke<EngineStatusDto>('stop_passthrough_engine');
  }

  async selectOutputDevice(deviceId: string): Promise<EngineStatusDto> {
    return invoke<EngineStatusDto>('select_output_device', { deviceId });
  }

  async setLowLatencyMode(enabled: boolean): Promise<EngineStatusDto> {
    return invoke<EngineStatusDto>('set_low_latency_mode', { enabled });
  }

  async getAutostartEnabled(): Promise<boolean> {
    return invoke<boolean>('get_autostart_enabled');
  }

  async setAutostartEnabled(enabled: boolean): Promise<boolean> {
    return invoke<boolean>('set_autostart_enabled', { enabled });
  }

  async getSpectrumFrame(): Promise<SpectrumFrameDto> {
    return invoke<SpectrumFrameDto>('get_spectrum_frame');
  }

  async subscribeToSpectrum(callback: (frame: SpectrumFrameDto) => void): Promise<UnsubscribeFn> {
    return listen<SpectrumFrameDto>('eqwin://spectrum-frame', (event) => {
      callback(event.payload);
    });
  }

  async subscribeToDevicesChanged(
    callback: (devices: AudioDeviceDto[]) => void,
  ): Promise<UnsubscribeFn> {
    return listen<AudioDeviceDto[]>('eqwin://devices-changed', (event) => {
      callback(event.payload);
    });
  }

  async subscribeToDspStateChanged(
    callback: (state: DspStateDto) => void,
  ): Promise<UnsubscribeFn> {
    return listen<DspStateDto>('eqwin://dsp-state-changed', (event) => {
      callback(event.payload);
    });
  }

  async subscribeToEngineStatusChanged(
    callback: (status: EngineStatusDto) => void,
  ): Promise<UnsubscribeFn> {
    return listen<EngineStatusDto>('eqwin://engine-status-changed', (event) => {
      callback(event.payload);
    });
  }

  async subscribeToMasterVolumeChanged(
    callback: (vol: MasterVolumeDto) => void,
  ): Promise<UnsubscribeFn> {
    return listen<MasterVolumeDto>('eqwin://master-volume-changed', (event) => {
      callback(event.payload);
    });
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

  async hideToTray(): Promise<void> {
    await getCurrentWindow().hide();
  }

  async startWindowDrag(): Promise<void> {
    await getCurrentWindow().startDragging();
  }
}
