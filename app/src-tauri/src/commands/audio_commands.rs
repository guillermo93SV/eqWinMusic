use std::sync::Arc;

use tauri::State;

use crate::audio::{
    ApoStatusInspector, CaptureDeviceProvider, LiveSpectrumService, WasapiPassthroughEngine,
};
use crate::controller::EqController;
use crate::domain::error::EqWinResult;
use crate::domain::models::{
    ApoStatusDto, AppSessionDto, AudioDeviceDto, CaptureDeviceDto, DspStateDto, EngineStatusDto,
    MasterVolumeDto, PresetDto, SpectrumFrameDto,
};

#[tauri::command]
pub fn get_audio_devices(
    controller: State<'_, Arc<EqController>>,
) -> EqWinResult<Vec<AudioDeviceDto>> {
    controller.get_audio_devices()
}

#[tauri::command]
pub fn get_capture_devices(
    capture_provider: State<'_, Arc<dyn CaptureDeviceProvider>>,
) -> EqWinResult<Vec<CaptureDeviceDto>> {
    capture_provider.list_capture_devices()
}

#[tauri::command]
pub fn get_app_sessions(
    controller: State<'_, Arc<EqController>>,
) -> EqWinResult<Vec<AppSessionDto>> {
    controller.get_app_sessions()
}

#[tauri::command]
pub fn set_app_volume(
    session_id: String,
    volume: f32,
    controller: State<'_, Arc<EqController>>,
) -> EqWinResult<()> {
    controller.set_app_volume(&session_id, volume)
}

#[tauri::command]
pub fn set_app_mute(
    session_id: String,
    muted: bool,
    controller: State<'_, Arc<EqController>>,
) -> EqWinResult<()> {
    controller.set_app_mute(&session_id, muted)
}

#[tauri::command]
pub fn get_dsp_state(controller: State<'_, Arc<EqController>>) -> EqWinResult<DspStateDto> {
    controller.get_dsp_state()
}

#[tauri::command]
pub fn apply_dsp_state(
    state: DspStateDto,
    controller: State<'_, Arc<EqController>>,
) -> EqWinResult<()> {
    controller.apply_dsp_state(state)
}

#[tauri::command]
pub fn list_presets(controller: State<'_, Arc<EqController>>) -> EqWinResult<Vec<PresetDto>> {
    controller.list_presets()
}

#[tauri::command]
pub fn save_preset(
    preset: PresetDto,
    controller: State<'_, Arc<EqController>>,
) -> EqWinResult<PresetDto> {
    controller.save_preset(preset)
}

#[tauri::command]
pub fn delete_preset(
    preset_id: String,
    controller: State<'_, Arc<EqController>>,
) -> EqWinResult<()> {
    controller.delete_preset(&preset_id)
}

#[tauri::command]
pub fn get_master_volume(
    controller: State<'_, Arc<EqController>>,
) -> EqWinResult<MasterVolumeDto> {
    controller.get_master_volume()
}

#[tauri::command]
pub fn set_master_volume(
    level: f32,
    controller: State<'_, Arc<EqController>>,
) -> EqWinResult<()> {
    controller.set_master_volume(level)
}

#[tauri::command]
pub fn set_master_mute(
    muted: bool,
    controller: State<'_, Arc<EqController>>,
) -> EqWinResult<()> {
    controller.set_master_mute(muted)
}

#[tauri::command]
pub fn get_apo_status(
    inspector: State<'_, Arc<dyn ApoStatusInspector>>,
) -> EqWinResult<ApoStatusDto> {
    inspector.inspect_status()
}

#[tauri::command]
pub fn get_spectrum_frame(spectrum: State<'_, Arc<LiveSpectrumService>>) -> SpectrumFrameDto {
    spectrum.latest_frame()
}

#[tauri::command]
pub fn get_engine_status(
    passthrough: State<'_, Arc<WasapiPassthroughEngine>>,
    inspector: State<'_, Arc<dyn ApoStatusInspector>>,
) -> EqWinResult<EngineStatusDto> {
    let mut status = passthrough.status();
    if !status.active {
        if let Ok(apo) = inspector.inspect_status() {
            if apo.telemetry_active {
                status.active = true;
                status.mode = "apo".to_string();
                status.sample_rate_hz = apo.sample_rate_hz;
            }
        }
    }
    Ok(status)
}

#[tauri::command]
pub fn start_passthrough_engine(
    capture_device_id: Option<String>,
    render_device_id: Option<String>,
    passthrough: State<'_, Arc<WasapiPassthroughEngine>>,
) -> EqWinResult<EngineStatusDto> {
    passthrough.start(capture_device_id, render_device_id)
}

#[tauri::command]
pub fn stop_passthrough_engine(
    passthrough: State<'_, Arc<WasapiPassthroughEngine>>,
) -> EqWinResult<EngineStatusDto> {
    Ok(passthrough.stop())
}
