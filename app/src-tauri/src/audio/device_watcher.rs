use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::thread;

use tauri::{AppHandle, Emitter, Runtime};

use crate::audio::capture_provider::is_virtual_cable_render_name;
use crate::audio::device_provider::AudioDeviceProvider;
use crate::audio::passthrough_engine::{WasapiPassthroughEngine, ENGINE_STATUS_CHANGED_EVENT};
use crate::audio::spectrum_service::LiveSpectrumService;
use crate::controller::EqController;
use crate::persistence::{PersistedSession, SessionStore};

pub const DEVICES_CHANGED_EVENT: &str = "eqwin://devices-changed";
pub const DSP_STATE_CHANGED_EVENT: &str = "eqwin://dsp-state-changed";

/// Decoupled domain callback interface invoked when Windows audio endpoints change.
pub trait DeviceChangeListener: Send + Sync {
    fn on_devices_changed(&self);
    fn on_default_render_device_changed(&self, device_id: &str);
}

/// Tauri adapter connecting WASAPI endpoint notifications to `EqController`, `WasapiPassthroughEngine`,
/// `SessionStore`, and frontend events (including eqMac-style automatic headphone switching).
pub struct TauriDeviceChangeListener<R: Runtime> {
    app_handle: AppHandle<R>,
    controller: Arc<EqController>,
    spectrum_service: Arc<LiveSpectrumService>,
    passthrough_engine: Arc<WasapiPassthroughEngine>,
    session_store: Arc<dyn SessionStore>,
    device_provider: Arc<dyn AudioDeviceProvider>,
}

impl<R: Runtime> TauriDeviceChangeListener<R> {
    pub fn new(
        app_handle: AppHandle<R>,
        controller: Arc<EqController>,
        spectrum_service: Arc<LiveSpectrumService>,
        passthrough_engine: Arc<WasapiPassthroughEngine>,
        session_store: Arc<dyn SessionStore>,
        device_provider: Arc<dyn AudioDeviceProvider>,
    ) -> Self {
        Self {
            app_handle,
            controller,
            spectrum_service,
            passthrough_engine,
            session_store,
            device_provider,
        }
    }

    fn emit_device_list(&self) {
        if let Ok(devices) = self.device_provider.list_output_devices() {
            let _ = self.app_handle.emit(DEVICES_CHANGED_EVENT, &devices);
        }
    }

    fn persist_preferred_device_and_state(&self, device_id: &str) {
        if let Ok(dsp_state) = self.controller.get_dsp_state() {
            let _ = self.session_store.save(&PersistedSession {
                dsp_state,
                preferred_render_device_id: Some(device_id.to_string()),
            });
        }
    }
}

impl<R: Runtime> DeviceChangeListener for TauriDeviceChangeListener<R> {
    fn on_devices_changed(&self) {
        self.emit_device_list();
    }

    fn on_default_render_device_changed(&self, device_id: &str) {
        // Ignore notifications triggered by eqWinMusic's own IPolicyConfig default-device switches.
        if self.passthrough_engine.is_policy_switch_suppressed() {
            return;
        }

        self.spectrum_service.notify_default_device_changed();

        let devices = self
            .device_provider
            .list_output_devices()
            .unwrap_or_default();
        let matched_device = devices.iter().find(|d| d.id == device_id);
        let is_physical = matched_device
            .map(|d| !is_virtual_cable_render_name(&d.name))
            .unwrap_or(false);

        // eqMac-style auto-switch: when user plugs/connects AirPods or headphones while pass-through
        // is active, seamlessly re-route live DSP onto the newly connected physical endpoint!
        if self.passthrough_engine.status().active && is_physical {
            if let Ok(new_status) = self.passthrough_engine.switch_render_device(device_id) {
                let _ = self
                    .app_handle
                    .emit(ENGINE_STATUS_CHANGED_EVENT, &new_status);
            }

            if let Ok(Some(new_state)) = self.controller.apply_super_preset_for_device(device_id) {
                let _ = self.app_handle.emit(DSP_STATE_CHANGED_EVENT, &new_state);
            }

            self.persist_preferred_device_and_state(device_id);
            self.emit_device_list();
            return;
        }

        let _ = self.app_handle.emit(DEVICES_CHANGED_EVENT, &devices);

        if let Ok(Some(new_state)) = self.controller.apply_super_preset_for_device(device_id) {
            let _ = self.app_handle.emit(DSP_STATE_CHANGED_EVENT, &new_state);
        }
    }
}

/// Manages a background `IMMNotificationClient` subscription for audio device hot-plug events.
pub struct WasapiDeviceWatcher {
    running: Arc<AtomicBool>,
}

impl WasapiDeviceWatcher {
    /// Starts watching Windows Core Audio endpoint changes in a dedicated background thread.
    pub fn start(listener: Arc<dyn DeviceChangeListener>) -> Self {
        let running = Arc::new(AtomicBool::new(true));
        let run_flag = Arc::clone(&running);

        let _ = thread::Builder::new()
            .name("eqwin-device-watcher".to_string())
            .spawn(move || {
                #[cfg(windows)]
                win_watcher::run_watcher_loop(listener, run_flag);

                #[cfg(not(windows))]
                {
                    let _ = listener;
                    while run_flag.load(Ordering::Acquire) {
                        thread::sleep(std::time::Duration::from_millis(250));
                    }
                }
            });

        Self { running }
    }

    pub fn stop(&self) {
        self.running.store(false, Ordering::Release);
    }
}

impl Drop for WasapiDeviceWatcher {
    fn drop(&mut self) {
        self.stop();
    }
}

#[cfg(windows)]
mod win_watcher {
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::Arc;
    use std::thread;
    use std::time::Duration;

    use windows::core::{implement, PCWSTR};
    use windows::Win32::Media::Audio::{
        eConsole, eRender, EDataFlow, ERole, IMMDeviceEnumerator, IMMNotificationClient,
        IMMNotificationClient_Impl, MMDeviceEnumerator, DEVICE_STATE,
    };
    use windows::Win32::System::Com::{CoCreateInstance, CLSCTX_ALL};
    use windows::Win32::UI::Shell::PropertiesSystem::PROPERTYKEY;

    use crate::audio::com_guard::ComApartmentGuard;
    use crate::audio::device_watcher::DeviceChangeListener;

    #[implement(IMMNotificationClient)]
    struct ComNotificationClient {
        listener: Arc<dyn DeviceChangeListener>,
    }

    impl IMMNotificationClient_Impl for ComNotificationClient_Impl {
        fn OnDeviceStateChanged(
            &self,
            _pwstrdeviceid: &PCWSTR,
            _dwnewstate: DEVICE_STATE,
        ) -> windows::core::Result<()> {
            let listener = Arc::clone(&self.listener);
            thread::spawn(move || listener.on_devices_changed());
            Ok(())
        }

        fn OnDeviceAdded(&self, _pwstrdeviceid: &PCWSTR) -> windows::core::Result<()> {
            let listener = Arc::clone(&self.listener);
            thread::spawn(move || listener.on_devices_changed());
            Ok(())
        }

        fn OnDeviceRemoved(&self, _pwstrdeviceid: &PCWSTR) -> windows::core::Result<()> {
            let listener = Arc::clone(&self.listener);
            thread::spawn(move || listener.on_devices_changed());
            Ok(())
        }

        fn OnDefaultDeviceChanged(
            &self,
            flow: EDataFlow,
            role: ERole,
            pwstrdefaultdeviceid: &PCWSTR,
        ) -> windows::core::Result<()> {
            if flow == eRender && role == eConsole {
                let device_id = unsafe { pwstrdefaultdeviceid.to_string().unwrap_or_default() };
                let listener = Arc::clone(&self.listener);
                thread::spawn(move || listener.on_default_render_device_changed(&device_id));
            }
            Ok(())
        }

        fn OnPropertyValueChanged(
            &self,
            _pwstrdeviceid: &PCWSTR,
            _key: &PROPERTYKEY,
        ) -> windows::core::Result<()> {
            Ok(())
        }
    }

    pub fn run_watcher_loop(listener: Arc<dyn DeviceChangeListener>, running: Arc<AtomicBool>) {
        let Ok(_com) = ComApartmentGuard::enter() else {
            return;
        };

        let enumerator: IMMDeviceEnumerator =
            match unsafe { CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL) } {
                Ok(enumerator) => enumerator,
                Err(_) => return,
            };

        let client: IMMNotificationClient = ComNotificationClient { listener }.into();
        if unsafe { enumerator.RegisterEndpointNotificationCallback(&client) }.is_err() {
            return;
        }

        while running.load(Ordering::Acquire) {
            thread::sleep(Duration::from_millis(250));
        }

        let _ = unsafe { enumerator.UnregisterEndpointNotificationCallback(&client) };
    }
}
