pub mod apo_status;
pub mod capture_provider;
#[cfg(windows)]
pub mod com_guard;
pub mod device_provider;
pub mod device_watcher;
pub mod endpoint_volume;
pub mod fft_processor;
pub mod loopback_capturer;
pub mod passthrough_engine;
pub mod policy_config;
pub mod session_mixer;
pub mod spectrum_service;
pub mod volume_sync;

pub use apo_status::{ApoStatusInspector, WindowsApoStatusInspector, EQWIN_APO_CLSID};
pub use capture_provider::{
    is_virtual_cable_capture_name, is_virtual_cable_render_name, CaptureDeviceProvider,
    WasapiCaptureProvider,
};
pub use device_provider::{AudioDeviceProvider, WasapiDeviceProvider};
pub use device_watcher::{
    DeviceChangeListener, TauriDeviceChangeListener, WasapiDeviceWatcher, DEVICES_CHANGED_EVENT,
    DSP_STATE_CHANGED_EVENT,
};
pub use endpoint_volume::{EndpointVolumeController, WasapiEndpointVolume};
pub use fft_processor::{FftProcessor, FFT_SIZE, SPECTRUM_BANDS};
pub use loopback_capturer::WasapiLoopbackCapturer;
pub use passthrough_engine::{WasapiPassthroughEngine, ENGINE_STATUS_CHANGED_EVENT};
pub use policy_config::{DefaultEndpointPolicy, MockEndpointPolicy, WindowsPolicyConfig};
pub use session_mixer::{AppSessionMixer, WasapiSessionMixer};
pub use spectrum_service::{LiveSpectrumService, SPECTRUM_FRAME_EVENT};
pub use volume_sync::{RoutedEndpointVolume, VolumeSyncService, MASTER_VOLUME_CHANGED_EVENT};
