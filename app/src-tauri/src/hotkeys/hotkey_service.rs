use std::sync::Arc;

use tauri::{AppHandle, Emitter, Runtime};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};

use crate::audio::DSP_STATE_CHANGED_EVENT;
use crate::controller::EqController;
use crate::domain::error::EqWinResult;
use crate::domain::models::DspStateDto;
use crate::tray::TrayManager;

pub const SHORTCUT_TOGGLE_BYPASS: &str = "Ctrl+Alt+E";
pub const SHORTCUT_TOGGLE_EPICENTER: &str = "Ctrl+Alt+B";
pub const SHORTCUT_TOGGLE_WINDOW: &str = "Ctrl+Alt+W";
const SHORT_DSP_STATE_CHANGED_EVENT: &str = "dsp-state-changed";

/// Encapsulates registration and action dispatch for system-wide keyboard shortcuts.
pub struct GlobalHotkeyService;

impl GlobalHotkeyService {
    /// Registers default global hotkeys on the Tauri runtime.
    /// Registration errors are logged and ignored gracefully so startup never panics.
    pub fn register_defaults<R: Runtime>(app_handle: &AppHandle<R>, controller: Arc<EqController>) {
        let bypass_controller = Arc::clone(&controller);
        if let Err(err) =
            app_handle
                .global_shortcut()
                .on_shortcut(SHORTCUT_TOGGLE_BYPASS, move |app, _shortcut, event| {
                    if event.state() != ShortcutState::Pressed {
                        return;
                    }
                    if let Ok(updated) = Self::toggle_bypass(&bypass_controller) {
                        Self::emit_dsp_state(app, &updated);
                    }
                })
        {
            eprintln!(
                "[eqWinMusic] Could not register global hotkey '{SHORTCUT_TOGGLE_BYPASS}': {err}"
            );
        }

        let epicenter_controller = controller;
        if let Err(err) =
            app_handle
                .global_shortcut()
                .on_shortcut(SHORTCUT_TOGGLE_EPICENTER, move |app, _shortcut, event| {
                    if event.state() != ShortcutState::Pressed {
                        return;
                    }
                    if let Ok(updated) = Self::toggle_epicenter(&epicenter_controller) {
                        Self::emit_dsp_state(app, &updated);
                    }
                })
        {
            eprintln!(
                "[eqWinMusic] Could not register global hotkey '{SHORTCUT_TOGGLE_EPICENTER}': {err}"
            );
        }

        if let Err(err) =
            app_handle
                .global_shortcut()
                .on_shortcut(SHORTCUT_TOGGLE_WINDOW, move |app, _shortcut, event| {
                    if event.state() != ShortcutState::Pressed {
                        return;
                    }
                    TrayManager::toggle_popover(app);
                })
        {
            eprintln!(
                "[eqWinMusic] Could not register global hotkey '{SHORTCUT_TOGGLE_WINDOW}': {err}"
            );
        }
    }

    /// Pure testable action: toggles global DSP bypass on `EqController`.
    pub fn toggle_bypass(controller: &EqController) -> EqWinResult<DspStateDto> {
        let mut state = controller.get_dsp_state()?;
        state.bypass = !state.bypass;
        controller.apply_dsp_state(state)?;
        controller.get_dsp_state()
    }

    /// Pure testable action: toggles Purist Epicenter sub-harmonic bass synthesis on `EqController`.
    pub fn toggle_epicenter(controller: &EqController) -> EqWinResult<DspStateDto> {
        let mut state = controller.get_dsp_state()?;
        state.epicenter.enabled = !state.epicenter.enabled;
        controller.apply_dsp_state(state)?;
        controller.get_dsp_state()
    }

    fn emit_dsp_state<R: Runtime>(app: &AppHandle<R>, state: &DspStateDto) {
        let _ = app.emit(DSP_STATE_CHANGED_EVENT, state);
        let _ = app.emit(SHORT_DSP_STATE_CHANGED_EVENT, state);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::audio::{AppSessionMixer, AudioDeviceProvider, EndpointVolumeController};
    use crate::domain::models::{AppSessionDto, AudioDeviceDto, MasterVolumeDto};
    use crate::ipc::InMemoryDspBridge;
    use crate::presets::InMemoryPresetRepository;

    struct NoopDevices;
    impl AudioDeviceProvider for NoopDevices {
        fn list_output_devices(&self) -> EqWinResult<Vec<AudioDeviceDto>> {
            Ok(vec![])
        }
        fn get_default_device(&self) -> EqWinResult<Option<AudioDeviceDto>> {
            Ok(None)
        }
    }

    struct NoopMixer;
    impl AppSessionMixer for NoopMixer {
        fn list_sessions(&self) -> EqWinResult<Vec<AppSessionDto>> {
            Ok(vec![])
        }
        fn set_session_volume(&self, _: &str, _: f32) -> EqWinResult<()> {
            Ok(())
        }
        fn set_session_mute(&self, _: &str, _: bool) -> EqWinResult<()> {
            Ok(())
        }
    }

    struct NoopMasterVolume;
    impl EndpointVolumeController for NoopMasterVolume {
        fn get_master_volume(&self) -> EqWinResult<MasterVolumeDto> {
            Ok(MasterVolumeDto::default())
        }
        fn set_master_volume(&self, _: f32) -> EqWinResult<()> {
            Ok(())
        }
        fn set_master_mute(&self, _: bool) -> EqWinResult<()> {
            Ok(())
        }
    }

    fn test_controller() -> EqController {
        EqController::new(
            Arc::new(NoopDevices),
            Arc::new(NoopMixer),
            Arc::new(NoopMasterVolume),
            Arc::new(InMemoryDspBridge::new()),
            Arc::new(InMemoryPresetRepository::new()),
        )
    }

    #[test]
    fn toggle_bypass_and_epicenter_flip_controller_state_cleanly() {
        let controller = test_controller();
        assert!(!controller.get_dsp_state().unwrap().bypass);
        assert!(!controller.get_dsp_state().unwrap().epicenter.enabled);

        let after_bypass_on = GlobalHotkeyService::toggle_bypass(&controller).unwrap();
        assert!(after_bypass_on.bypass);

        let after_bypass_off = GlobalHotkeyService::toggle_bypass(&controller).unwrap();
        assert!(!after_bypass_off.bypass);

        let after_epi_on = GlobalHotkeyService::toggle_epicenter(&controller).unwrap();
        assert!(after_epi_on.epicenter.enabled);

        let after_epi_off = GlobalHotkeyService::toggle_epicenter(&controller).unwrap();
        assert!(!after_epi_off.epicenter.enabled);
    }
}
