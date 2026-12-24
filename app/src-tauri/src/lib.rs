pub mod audio;
pub mod commands;
pub mod controller;
pub mod domain;
pub mod ipc;
pub mod presets;
pub mod tray;

use std::sync::Arc;

use crate::audio::{WasapiDeviceProvider, WasapiSessionMixer};
use crate::commands::audio_commands;
use crate::controller::EqController;
use crate::ipc::SharedMemoryDspBridge;
use crate::presets::JsonPresetRepository;
use crate::tray::TrayManager;

/// Composition root assembling production WASAPI, IPC, and JSON repository implementations.
pub fn build_production_controller() -> EqController {
    let device_provider = Arc::new(WasapiDeviceProvider::new());
    let session_mixer = Arc::new(WasapiSessionMixer::new());
    let dsp_bridge = Arc::new(SharedMemoryDspBridge::new_default());
    let preset_repository = Arc::new(JsonPresetRepository::default_appdata());

    EqController::new(
        device_provider,
        session_mixer,
        dsp_bridge,
        preset_repository,
    )
}

/// Entry point invoked by `main.rs` to bootstrap the Tauri 2 desktop runtime.
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let controller = build_production_controller();

    tauri::Builder::default()
        .manage(controller)
        .setup(|app| {
            TrayManager::install(app.handle())?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            audio_commands::get_audio_devices,
            audio_commands::get_app_sessions,
            audio_commands::set_app_volume,
            audio_commands::set_app_mute,
            audio_commands::get_dsp_state,
            audio_commands::apply_dsp_state,
            audio_commands::list_presets,
            audio_commands::save_preset,
            audio_commands::delete_preset,
        ])
        .run(tauri::generate_context!())
        .expect("error while running eqWinMusic Tauri application");
}
