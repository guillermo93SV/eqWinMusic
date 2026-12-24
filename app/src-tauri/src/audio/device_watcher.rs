use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::thread;

use tauri::{AppHandle, Emitter, Runtime};

use crate::audio::spectrum_service::LiveSpectrumService;
use crate::controller::EqController;

pub const DEVICES_CHANGED_EVENT: &str = "eqwin://devices-changed";
pub const DSP_STATE_CHANGED_EVENT: &str = "eqwin://dsp-state-changed";

/// Decoupled domain callback interface invoked when Windows audio endpoints change.
pub trait DeviceChangeListener: Send + Sync {
    fn on_devices_changed(&self);
    fn on_default_render_device_changed(&self, device_id: &str);
}

/// Tauri adapter connecting WASAPI endpoint notifications to `EqController` and frontend events.
pub struct TauriDeviceChangeListener<R: Runtime> {
    app_handle: AppHandle<R>,
    controller: Arc<EqController>,
    spectrum_service: Arc<LiveSpectrumService>,
}

impl<R: Runtime> TauriDeviceChangeListener<R> {
    pub fn new(
        app_handle: AppHandle<R>,
        controller: Arc<EqController>,
        spectrum_service: Arc<LiveSpectrumService>,
    ) -> Self {
        Self {
            app_handle,
            controller,
            spectrum_service,
        }
    }

    fn emit_device_list(&self) {
        if let Ok(devices) = self.controller.get_audio_devices() {
            let _ = self.app_handle.emit(DEVICES_CHANGED_EVENT, &devices);
        }
    }
}

impl<R: Runtime> DeviceChangeListener for TauriDeviceChangeListener<R> {
    fn on_devices_changed(&self) {
        self.emit_device_list();
    }

    fn on_default_render_device_changed(&self, device_id: &str) {
        self.spectrum_service.notify_default_device_changed();
        self.emit_device_list();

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
