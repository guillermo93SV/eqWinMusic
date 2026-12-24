pub mod audio;
pub mod commands;
pub mod controller;
pub mod domain;
pub mod dsp;
pub mod ipc;
pub mod presets;
pub mod tray;

use std::sync::Arc;

use tauri::Manager;

use crate::audio::{
    ApoStatusInspector, CaptureDeviceProvider, LiveSpectrumService, TauriDeviceChangeListener,
    WasapiCaptureProvider, WasapiDeviceProvider, WasapiDeviceWatcher, WasapiEndpointVolume,
    WasapiPassthroughEngine, WasapiSessionMixer, WindowsApoStatusInspector,
};
use crate::commands::audio_commands;
use crate::controller::EqController;
use crate::ipc::{DspBridge, FanoutDspBridge, SharedMemoryDspBridge};
use crate::presets::JsonPresetRepository;
use crate::tray::TrayManager;

/// Composed production dependency graph wired at application startup.
pub struct ProductionServices {
    pub controller: Arc<EqController>,
    pub capture_provider: Arc<dyn CaptureDeviceProvider>,
    pub apo_inspector: Arc<dyn ApoStatusInspector>,
    pub spectrum_service: Arc<LiveSpectrumService>,
    pub passthrough_engine: Arc<WasapiPassthroughEngine>,
}

/// Composition root assembling production WASAPI, IPC, DSP, FFT, and JSON repository implementations.
pub fn build_production_services() -> ProductionServices {
    let device_provider = Arc::new(WasapiDeviceProvider::new());
    let capture_provider: Arc<dyn CaptureDeviceProvider> = Arc::new(WasapiCaptureProvider::new());
    let session_mixer = Arc::new(WasapiSessionMixer::new());
    let endpoint_volume = Arc::new(WasapiEndpointVolume::new());
    let shm_bridge: Arc<dyn DspBridge> = Arc::new(SharedMemoryDspBridge::new_default());
    let preset_repository = Arc::new(JsonPresetRepository::default_appdata());

    let spectrum_service = Arc::new(LiveSpectrumService::new(shm_bridge.clone()));
    let passthrough_engine = Arc::new(WasapiPassthroughEngine::new(
        device_provider.clone(),
        capture_provider.clone(),
        spectrum_service.clone(),
    ));

    // Fan-out DSP state updates simultaneously to SharedMemoryDspBridge (APO) and WasapiPassthroughEngine
    let passthrough_sink = Arc::clone(&passthrough_engine);
    let dsp_bridge: Arc<dyn DspBridge> = Arc::new(FanoutDspBridge::new(
        shm_bridge.clone(),
        move |state| passthrough_sink.update_dsp_state(state),
    ));

    let controller = Arc::new(EqController::new(
        device_provider.clone(),
        session_mixer,
        endpoint_volume,
        dsp_bridge,
        preset_repository,
    ));

    let apo_inspector: Arc<dyn ApoStatusInspector> =
        Arc::new(WindowsApoStatusInspector::new(device_provider, shm_bridge));

    ProductionServices {
        controller,
        capture_provider,
        apo_inspector,
        spectrum_service,
        passthrough_engine,
    }
}

/// Entry point invoked by `main.rs` to bootstrap the Tauri 2 desktop runtime.
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let services = build_production_services();
    let controller_for_setup = Arc::clone(&services.controller);
    let spectrum_for_setup = Arc::clone(&services.spectrum_service);
    let passthrough_for_setup = Arc::clone(&services.passthrough_engine);

    tauri::Builder::default()
        .manage(services.controller)
        .manage(services.capture_provider)
        .manage(services.apo_inspector)
        .manage(services.spectrum_service)
        .manage(services.passthrough_engine)
        .setup(move |app| {
            let handle = app.handle();
            TrayManager::install(handle)?;

            if let Some(window) = handle.get_webview_window("main") {
                TrayManager::position_near_taskbar(&window);
            }

            spectrum_for_setup.start(handle.clone());

            // Auto-start real-time WASAPI pass-through if VB-Cable + physical speakers are ready
            passthrough_for_setup.try_autostart();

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
            audio_commands::get_capture_devices,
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
            audio_commands::get_engine_status,
            audio_commands::start_passthrough_engine,
            audio_commands::stop_passthrough_engine,
        ])
        .run(tauri::generate_context!())
        .expect("error while running eqWinMusic Tauri application");
}
