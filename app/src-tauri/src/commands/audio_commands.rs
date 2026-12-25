use std::sync::Arc;

use tauri::{AppHandle, Emitter, State};

use crate::audio::{
    ApoStatusInspector, CaptureDeviceProvider, LiveSpectrumService, WasapiPassthroughEngine,
    DSP_STATE_CHANGED_EVENT, ENGINE_STATUS_CHANGED_EVENT,
};
use crate::controller::EqController;
use crate::domain::error::EqWinResult;
use crate::domain::models::{
    ApoStatusDto, AppSessionDto, AudioDeviceDto, CaptureDeviceDto, DspStateDto, EngineStatusDto,
    MasterVolumeDto, PresetDto, SpectrumFrameDto,
};
use crate::persistence::{AutoStartService, PersistedSession, SessionStore};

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
    passthrough: State<'_, Arc<WasapiPassthroughEngine>>,
    session_store: State<'_, Arc<dyn SessionStore>>,
) -> EqWinResult<()> {
    controller.apply_dsp_state(state)?;

    if let Ok(saved_state) = controller.get_dsp_state() {
        let preferred_render_device_id = passthrough
            .status()
            .render_device_id
            .or_else(|| {
                session_store
                    .load()
                    .ok()
                    .flatten()
                    .and_then(|s| s.preferred_render_device_id)
            });

        let _ = session_store.save(&PersistedSession {
            dsp_state: saved_state,
            preferred_render_device_id,
        });
    }

    Ok(())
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
    passthrough: State<'_, Arc<WasapiPassthroughEngine>>,
) -> EqWinResult<()> {
    passthrough.update_master_volume(level);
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

#[tauri::command]
pub fn set_low_latency_mode(
    enabled: bool,
    passthrough: State<'_, Arc<WasapiPassthroughEngine>>,
) -> Result<EngineStatusDto, String> {
    passthrough
        .set_low_latency_mode(enabled)
        .map_err(|err| err.to_string())
}

#[tauri::command]
pub fn select_output_device(
    device_id: String,
    app_handle: AppHandle,
    controller: State<'_, Arc<EqController>>,
    passthrough: State<'_, Arc<WasapiPassthroughEngine>>,
    session_store: State<'_, Arc<dyn SessionStore>>,
) -> EqWinResult<EngineStatusDto> {
    let status = passthrough.switch_render_device(&device_id)?;

    if let Ok(Some(new_state)) = controller.apply_super_preset_for_device(&device_id) {
        let _ = app_handle.emit(DSP_STATE_CHANGED_EVENT, &new_state);
    }

    if let Ok(dsp_state) = controller.get_dsp_state() {
        let _ = session_store.save(&PersistedSession {
            dsp_state,
            preferred_render_device_id: Some(device_id),
        });
    }

    let _ = app_handle.emit(ENGINE_STATUS_CHANGED_EVENT, &status);
    Ok(status)
}

#[tauri::command]
pub fn get_autostart_enabled(
    autostart: State<'_, Arc<dyn AutoStartService>>,
) -> EqWinResult<bool> {
    autostart.is_enabled()
}

#[tauri::command]
pub fn set_autostart_enabled(
    enabled: bool,
    autostart: State<'_, Arc<dyn AutoStartService>>,
) -> EqWinResult<bool> {
    autostart.set_enabled(enabled)
}
