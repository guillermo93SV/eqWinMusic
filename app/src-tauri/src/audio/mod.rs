pub mod apo_status;
#[cfg(windows)]
pub mod com_guard;
pub mod device_provider;
pub mod device_watcher;
pub mod endpoint_volume;
pub mod fft_processor;
pub mod loopback_capturer;
pub mod session_mixer;
pub mod spectrum_service;

pub use apo_status::{ApoStatusInspector, WindowsApoStatusInspector, EQWIN_APO_CLSID};
pub use device_provider::{AudioDeviceProvider, WasapiDeviceProvider};
pub use device_watcher::{
    DeviceChangeListener, TauriDeviceChangeListener, WasapiDeviceWatcher, DEVICES_CHANGED_EVENT,
    DSP_STATE_CHANGED_EVENT,
};
pub use endpoint_volume::{EndpointVolumeController, WasapiEndpointVolume};
pub use fft_processor::{FftProcessor, FFT_SIZE, SPECTRUM_BANDS};
pub use loopback_capturer::WasapiLoopbackCapturer;
pub use session_mixer::{AppSessionMixer, WasapiSessionMixer};
pub use spectrum_service::{LiveSpectrumService, SPECTRUM_FRAME_EVENT};
