pub mod audio;
pub mod commands;
pub mod controller;
pub mod domain;
pub mod dsp;
pub mod hotkeys;
pub mod ipc;
pub mod persistence;
pub mod presets;
pub mod tray;

use std::sync::Arc;

use tauri::{Emitter, Manager};

use crate::audio::{
    ApoStatusInspector, AudioDeviceProvider, CaptureDeviceProvider, DefaultEndpointPolicy,
    EndpointVolumeController, LiveSpectrumService, RoutedEndpointVolume, TauriDeviceChangeListener,
    VolumeSyncService, WasapiCaptureProvider, WasapiDeviceProvider, WasapiDeviceWatcher,
    WasapiEndpointVolume, WasapiPassthroughEngine, WasapiSessionMixer, WindowsApoStatusInspector,
    WindowsPolicyConfig, ENGINE_STATUS_CHANGED_EVENT,
};
use crate::commands::audio_commands;
use crate::controller::EqController;
use crate::domain::models::DspStateDto;
use crate::hotkeys::GlobalHotkeyService;
use crate::ipc::{DspBridge, FanoutDspBridge, SharedMemoryDspBridge};
use crate::persistence::{
    AutoStartService, JsonSessionStore, SessionStore, WindowsAutoStartService,
};
use crate::presets::JsonPresetRepository;
use crate::tray::TrayManager;

/// Composed production dependency graph wired at application startup.
pub struct ProductionServices {
    pub controller: Arc<EqController>,
    pub device_provider: Arc<dyn AudioDeviceProvider>,
    pub capture_provider: Arc<dyn CaptureDeviceProvider>,
    pub apo_inspector: Arc<dyn ApoStatusInspector>,
    pub spectrum_service: Arc<LiveSpectrumService>,
    pub passthrough_engine: Arc<WasapiPassthroughEngine>,
    pub volume_sync: Arc<VolumeSyncService>,
    pub session_store: Arc<dyn SessionStore>,
    pub autostart_service: Arc<dyn AutoStartService>,
    pub preferred_render_device_id: Option<String>,
}

/// Composition root assembling production WASAPI, IPC, DSP, FFT, persistence, and policy services.
pub fn build_production_services() -> ProductionServices {
    let device_provider: Arc<dyn AudioDeviceProvider> = Arc::new(WasapiDeviceProvider::new());
    let capture_provider: Arc<dyn CaptureDeviceProvider> = Arc::new(WasapiCaptureProvider::new());
    let session_mixer = Arc::new(WasapiSessionMixer::new());
    let raw_endpoint_volume = Arc::new(WasapiEndpointVolume::new());
    let endpoint_policy: Arc<dyn DefaultEndpointPolicy> = Arc::new(WindowsPolicyConfig::new());
    let shm_bridge: Arc<dyn DspBridge> = Arc::new(SharedMemoryDspBridge::new_default());
    let preset_repository = Arc::new(JsonPresetRepository::default_appdata());
    let session_store: Arc<dyn SessionStore> = Arc::new(JsonSessionStore::default_appdata());
    let autostart_service: Arc<dyn AutoStartService> = Arc::new(WindowsAutoStartService::new());

    let restored_session = session_store.load().ok().flatten();
    let initial_dsp_state = restored_session
        .as_ref()
        .map(|s| s.dsp_state.clone())
        .unwrap_or_else(DspStateDto::default);
    let preferred_render_device_id = restored_session.and_then(|s| s.preferred_render_device_id);

    let spectrum_service = Arc::new(LiveSpectrumService::new(shm_bridge.clone()));
    let passthrough_engine = Arc::new(WasapiPassthroughEngine::new(
        device_provider.clone(),
        capture_provider.clone(),
        spectrum_service.clone(),
        endpoint_policy,
    ));

    let endpoint_volume: Arc<dyn EndpointVolumeController> = Arc::new(RoutedEndpointVolume::new(
        raw_endpoint_volume.clone(),
        passthrough_engine.clone(),
    ));
    let volume_sync = Arc::new(VolumeSyncService::new(
        raw_endpoint_volume,
        passthrough_engine.clone(),
    ));

    // Fan-out DSP state updates simultaneously to SharedMemoryDspBridge (APO) and WasapiPassthroughEngine
    let passthrough_sink = Arc::clone(&passthrough_engine);
    let dsp_bridge: Arc<dyn DspBridge> = Arc::new(FanoutDspBridge::new(
        shm_bridge.clone(),
        move |state| passthrough_sink.update_dsp_state(state),
    ));

    let controller = Arc::new(EqController::with_initial_state(
        device_provider.clone(),
        session_mixer,
        endpoint_volume,
        dsp_bridge,
        preset_repository,
        initial_dsp_state,
    ));

    let apo_inspector: Arc<dyn ApoStatusInspector> = Arc::new(WindowsApoStatusInspector::new(
        device_provider.clone(),
        shm_bridge,
    ));

    ProductionServices {
        controller,
        device_provider,
        capture_provider,
        apo_inspector,
        spectrum_service,
        passthrough_engine,
        volume_sync,
        session_store,
        autostart_service,
        preferred_render_device_id,
    }
}

/// Entry point invoked by `main.rs` to bootstrap the Tauri 2 desktop runtime.
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let services = build_production_services();
    let controller_for_setup = Arc::clone(&services.controller);
    let device_provider_for_setup = Arc::clone(&services.device_provider);
    let spectrum_for_setup = Arc::clone(&services.spectrum_service);
    let passthrough_for_setup = Arc::clone(&services.passthrough_engine);
    let volume_sync_for_setup = Arc::clone(&services.volume_sync);
    let session_store_for_setup = Arc::clone(&services.session_store);
    let preferred_render_for_setup = services.preferred_render_device_id.clone();

    let passthrough_for_panic = Arc::clone(&services.passthrough_engine);
    let default_panic_hook = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |panic_info| {
        // Guaranteed acoustic safety: restore physical speakers even on an unhandled process panic.
        passthrough_for_panic.restore_physical_speakers_emergency();
        default_panic_hook(panic_info);
    }));

    let app = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            // If the user launches eqWinMusic a second time (Start Menu, shortcut, installer),
            // never spawn duplicate audio engines — bring the running window to the front.
            TrayManager::show_and_focus(app);
        }))
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .manage(services.controller)
        .manage(services.capture_provider)
        .manage(services.apo_inspector)
        .manage(services.spectrum_service)
        .manage(services.passthrough_engine)
        .manage(services.volume_sync)
        .manage(services.session_store)
        .manage(services.autostart_service)
        .setup(move |app| {
            let handle = app.handle();
            TrayManager::install(handle)?;
            GlobalHotkeyService::register_defaults(handle, Arc::clone(&controller_for_setup));

            if let Some(window) = handle.get_webview_window("main") {
                if let Some(icon) = app.default_window_icon() {
                    let _ = window.set_icon(tauri::image::Image::new_owned(
                        icon.rgba().to_vec(),
                        icon.width(),
                        icon.height(),
                    ));
                }
                TrayManager::clamp_and_center(&window);
            }

            // Stream engine status updates (routing, idle standby, sleep/wake reconnect) to the UI.
            let status_handle = handle.clone();
            passthrough_for_setup.attach_status_emitter(move |status| {
                let _ = status_handle.emit(ENGINE_STATUS_CHANGED_EVENT, &status);
            });

            spectrum_for_setup.start(handle.clone());

            // Auto-start real-time WASAPI pass-through on the saved physical output if ready.
            passthrough_for_setup
                .try_autostart_with_preferred(preferred_render_for_setup.as_deref());

            // Mirror Windows keyboard/taskbar volume changes on CABLE Input <-> physical speakers.
            volume_sync_for_setup.start(handle.clone());

            let listener = Arc::new(TauriDeviceChangeListener::new(
                handle.clone(),
                controller_for_setup,
                spectrum_for_setup,
                passthrough_for_setup,
                session_store_for_setup,
                device_provider_for_setup,
            ));
            let watcher = WasapiDeviceWatcher::start(listener);
            app.manage(watcher);

            Ok(())
        })
        .on_window_event(|window, event| {
            // Clicking the native Windows close (X) button hides to System Tray so live audio never cuts out.
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                if window.label() == "main" {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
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
            audio_commands::set_low_latency_mode,
            audio_commands::select_output_device,
            audio_commands::get_autostart_enabled,
            audio_commands::set_autostart_enabled,
        ])
        .build(tauri::generate_context!())
        .expect("error while building eqWinMusic Tauri application");

    // Guaranteed graceful exit restoration: always stop pass-through and restore physical speakers.
    app.run(|app_handle, event| {
        if let tauri::RunEvent::Exit = event {
            if let Some(engine) = app_handle.try_state::<Arc<WasapiPassthroughEngine>>() {
                let _ = engine.stop();
            }
        }
    });
}

#[cfg(test)]
mod config_regression_tests {
    use serde_json::Value;

    #[test]
    fn custom_protocol_feature_is_enabled_by_default_for_standalone_builds() {
        assert!(
            cfg!(feature = "custom-protocol"),
            "custom-protocol feature must be enabled by default so standalone release builds embed app/dist"
        );

        let cargo_toml = include_str!("../Cargo.toml");
        assert!(
            cargo_toml.contains("default = [\"custom-protocol\"]"),
            "Cargo.toml must keep default = [\"custom-protocol\"]"
        );
        assert!(
            cargo_toml.contains("custom-protocol = [\"tauri/custom-protocol\"]"),
            "Cargo.toml must wire custom-protocol to tauri/custom-protocol"
        );
        assert!(
            cargo_toml.contains("tauri-plugin-single-instance"),
            "Cargo.toml must keep tauri-plugin-single-instance to prevent duplicate audio engines"
        );
        assert!(
            cargo_toml.contains("tauri-plugin-updater"),
            "Cargo.toml must keep tauri-plugin-updater for signed in-app updates"
        );
        assert!(
            cargo_toml.contains("tauri-plugin-global-shortcut"),
            "Cargo.toml must keep tauri-plugin-global-shortcut for system-wide hotkeys"
        );
    }

    #[test]
    fn tauri_window_config_uses_native_dark_decorations_and_studio_bounds() {
        let raw = include_str!("../tauri.conf.json");
        let json: Value = serde_json::from_str(raw).expect("valid tauri.conf.json");

        assert_eq!(json["build"]["frontendDist"].as_str(), Some("../dist"));

        let main_window = json["app"]["windows"]
            .as_array()
            .and_then(|arr| arr.iter().find(|w| w["label"].as_str() == Some("main")))
            .expect("main window config must exist");

        assert_eq!(main_window["resizable"].as_bool(), Some(true));
        assert_eq!(
            main_window["decorations"].as_bool(),
            Some(true),
            "Native Windows titlebar controls must stay enabled"
        );
        assert_eq!(
            main_window["theme"].as_str(),
            Some("Dark"),
            "Native Windows titlebar must use Dark theme"
        );
        assert!(main_window["width"].as_u64().unwrap_or(0) >= 1080);
        assert!(main_window["height"].as_u64().unwrap_or(0) >= 820);
        assert!(main_window["minWidth"].as_u64().unwrap_or(0) >= 460);
        assert!(main_window["minHeight"].as_u64().unwrap_or(0) >= 580);
    }

    #[test]
    fn capabilities_preserve_drag_resize_and_tray_permissions() {
        let raw = include_str!("../capabilities/default.json");
        let json: Value = serde_json::from_str(raw).expect("valid capabilities/default.json");
        let perms: Vec<&str> = json["permissions"]
            .as_array()
            .expect("permissions array")
            .iter()
            .filter_map(Value::as_str)
            .collect();

        for required in [
            "core:window:allow-start-dragging",
            "core:window:allow-set-size",
            "core:window:allow-hide",
            "updater:default",
            "process:default",
        ] {
            assert!(
                perms.contains(&required),
                "capabilities/default.json missing required permission: {required}"
            );
        }
    }

    #[test]
    fn windows_installer_bundle_config_and_icons_are_valid() {
        let raw = include_str!("../tauri.conf.json");
        let json: Value = serde_json::from_str(raw).expect("valid tauri.conf.json");

        let bundle = &json["bundle"];
        assert_eq!(
            bundle["active"].as_bool(),
            Some(true),
            "bundle.active must be true for Windows installers"
        );

        let targets: Vec<&str> = bundle["targets"]
            .as_array()
            .expect("bundle.targets must be an array")
            .iter()
            .filter_map(Value::as_str)
            .collect();
        assert!(
            targets.contains(&"msi"),
            "bundle.targets must include \"msi\" for VirusTotal-clean Windows Installer distribution"
        );

        let cargo_toml = include_str!("../Cargo.toml");
        assert!(
            !cargo_toml.contains("strip = true"),
            "Cargo.toml must not use strip = true (triggers Windows Defender Bearfoos.A!ml false positive)"
        );
        assert!(
            !cargo_toml.contains("opt-level = \"s\""),
            "Cargo.toml must not use opt-level = \"s\" (triggers Windows Defender ML heuristics)"
        );

        let icons = bundle["icon"]
            .as_array()
            .expect("bundle.icon must be a non-empty array");
        assert!(!icons.is_empty(), "bundle.icon must list app icons");

        let manifest_dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR"));
        for icon in icons {
            let rel_path = icon.as_str().expect("icon path must be a string");
            let full_path = manifest_dir.join(rel_path);
            assert!(
                full_path.is_file(),
                "Bundle icon missing on disk: {}",
                full_path.display()
            );
        }

        let nsis_hooks = include_str!("../nsis/hooks.nsh");
        assert!(
            nsis_hooks.contains("SetRegView 64"),
            "NSIS VB-Cable check must use 64-bit registry view"
        );
        assert!(
            nsis_hooks.contains("VBAudioVACMME"),
            "NSIS VB-Cable check must detect real VBAudioVACMME service"
        );
        assert!(
            nsis_hooks.contains("vbaudio_cable64_win7.sys"),
            "NSIS VB-Cable check must include direct driver file fallback"
        );

        assert_eq!(
            bundle["createUpdaterArtifacts"].as_bool(),
            Some(true),
            "bundle.createUpdaterArtifacts must be true for signed updater artifacts"
        );

        let updater = &json["plugins"]["updater"];
        let pubkey = updater["pubkey"]
            .as_str()
            .expect("plugins.updater.pubkey must be configured");
        assert!(
            !pubkey.trim().is_empty(),
            "plugins.updater.pubkey must not be empty"
        );
        let endpoints: Vec<&str> = updater["endpoints"]
            .as_array()
            .expect("plugins.updater.endpoints must be an array")
            .iter()
            .filter_map(Value::as_str)
            .collect();
        assert!(
            endpoints.contains(
                &"https://github.com/guillermo93SV/eqWinMusic/releases/latest/download/latest.json"
            ),
            "plugins.updater.endpoints must point to GitHub Releases latest.json"
        );
    }
}
