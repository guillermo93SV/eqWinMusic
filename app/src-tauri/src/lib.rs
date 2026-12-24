pub mod audio;
pub mod commands;
pub mod controller;
pub mod domain;
pub mod ipc;
pub mod presets;
pub mod tray;

use std::sync::Arc;

use tauri::Manager;

use crate::audio::{
    ApoStatusInspector, LiveSpectrumService, TauriDeviceChangeListener, WasapiDeviceProvider,
    WasapiDeviceWatcher, WasapiEndpointVolume, WasapiSessionMixer, WindowsApoStatusInspector,
};
use crate::commands::audio_commands;
use crate::controller::EqController;
use crate::ipc::{DspBridge, SharedMemoryDspBridge};
use crate::presets::JsonPresetRepository;
use crate::tray::TrayManager;

/// Composed production dependency graph wired at application startup.
pub struct ProductionServices {
    pub controller: Arc<EqController>,
    pub apo_inspector: Arc<dyn ApoStatusInspector>,
    pub spectrum_service: Arc<LiveSpectrumService>,
}

/// Composition root assembling production WASAPI, IPC, FFT, and JSON repository implementations.
pub fn build_production_services() -> ProductionServices {
    let device_provider = Arc::new(WasapiDeviceProvider::new());
    let session_mixer = Arc::new(WasapiSessionMixer::new());
    let endpoint_volume = Arc::new(WasapiEndpointVolume::new());
    let dsp_bridge: Arc<dyn DspBridge> = Arc::new(SharedMemoryDspBridge::new_default());
    let preset_repository = Arc::new(JsonPresetRepository::default_appdata());

    let controller = Arc::new(EqController::new(
        device_provider.clone(),
        session_mixer,
        endpoint_volume,
        dsp_bridge.clone(),
        preset_repository,
    ));

    let apo_inspector: Arc<dyn ApoStatusInspector> =
        Arc::new(WindowsApoStatusInspector::new(device_provider, dsp_bridge.clone()));

    let spectrum_service = Arc::new(LiveSpectrumService::new(dsp_bridge));

    ProductionServices {
        controller,
        apo_inspector,
        spectrum_service,
    }
}

/// Entry point invoked by `main.rs` to bootstrap the Tauri 2 desktop runtime.
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let services = build_production_services();
    let controller_for_setup = Arc::clone(&services.controller);
    let spectrum_for_setup = Arc::clone(&services.spectrum_service);

    tauri::Builder::default()
        .manage(services.controller)
        .manage(services.apo_inspector)
        .manage(services.spectrum_service)
        .setup(move |app| {
            let handle = app.handle();
            TrayManager::install(handle)?;

            if let Some(window) = handle.get_webview_window("main") {
                TrayManager::position_near_taskbar(&window);
            }

            spectrum_for_setup.start(handle.clone());

            let listener = Arc::new(TauriDeviceChangeListener::new(
                handle.clone(),
                controller_for_setup,
                spectrum_for_setup,
            ));
            let watcher = WasapiDeviceWatcher::start(listener);
            app.manage(watcher);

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
            audio_commands::get_master_volume,
            audio_commands::set_master_volume,
            audio_commands::set_master_mute,
            audio_commands::get_apo_status,
            audio_commands::get_spectrum_frame,
        ])
        .run(tauri::generate_context!())
        .expect("error while running eqWinMusic Tauri application");
}
