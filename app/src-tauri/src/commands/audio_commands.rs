use tauri::State;

use crate::controller::EqController;
use crate::domain::error::EqWinResult;
use crate::domain::models::{AppSessionDto, AudioDeviceDto, DspStateDto, PresetDto};

#[tauri::command]
pub fn get_audio_devices(controller: State<'_, EqController>) -> EqWinResult<Vec<AudioDeviceDto>> {
    controller.get_audio_devices()
}

#[tauri::command]
pub fn get_app_sessions(controller: State<'_, EqController>) -> EqWinResult<Vec<AppSessionDto>> {
    controller.get_app_sessions()
}

#[tauri::command]
pub fn set_app_volume(
    session_id: String,
    volume: f32,
    controller: State<'_, EqController>,
) -> EqWinResult<()> {
    controller.set_app_volume(&session_id, volume)
}

#[tauri::command]
pub fn set_app_mute(
    session_id: String,
    muted: bool,
    controller: State<'_, EqController>,
) -> EqWinResult<()> {
    controller.set_app_mute(&session_id, muted)
}

#[tauri::command]
pub fn get_dsp_state(controller: State<'_, EqController>) -> EqWinResult<DspStateDto> {
    controller.get_dsp_state()
}

#[tauri::command]
pub fn apply_dsp_state(
    state: DspStateDto,
    controller: State<'_, EqController>,
) -> EqWinResult<()> {
    controller.apply_dsp_state(state)
}

#[tauri::command]
pub fn list_presets(controller: State<'_, EqController>) -> EqWinResult<Vec<PresetDto>> {
    controller.list_presets()
}

#[tauri::command]
pub fn save_preset(
    preset: PresetDto,
    controller: State<'_, EqController>,
) -> EqWinResult<PresetDto> {
    controller.save_preset(preset)
}

#[tauri::command]
pub fn delete_preset(
    preset_id: String,
    controller: State<'_, EqController>,
) -> EqWinResult<()> {
    controller.delete_preset(&preset_id)
}
