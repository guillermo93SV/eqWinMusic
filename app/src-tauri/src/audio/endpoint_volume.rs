use crate::domain::error::EqWinResult;
use crate::domain::models::MasterVolumeDto;

/// Interface for reading and adjusting the system default playback endpoint master volume.
pub trait EndpointVolumeController: Send + Sync {
    /// Reads the scalar master volume `[0.0, 1.0]` and mute state of the default output endpoint.
    fn get_master_volume(&self) -> EqWinResult<MasterVolumeDto>;

    /// Sets the scalar master volume `[0.0, 1.0]` on the default output endpoint.
    fn set_master_volume(&self, level: f32) -> EqWinResult<()>;

    /// Sets the master mute state on the default output endpoint.
    fn set_master_mute(&self, muted: bool) -> EqWinResult<()>;
}

/// Native Windows Core Audio master volume controller built on `IAudioEndpointVolume`.
#[derive(Debug, Default)]
pub struct WasapiEndpointVolume;

impl WasapiEndpointVolume {
    pub fn new() -> Self {
        Self
    }
}

#[cfg(windows)]
mod imp {
    use windows::Win32::Foundation::BOOL;
    use windows::Win32::Media::Audio::Endpoints::IAudioEndpointVolume;
    use windows::Win32::Media::Audio::{eConsole, eRender, IMMDeviceEnumerator, MMDeviceEnumerator};
    use windows::Win32::System::Com::{CoCreateInstance, CLSCTX_ALL};

    use crate::audio::com_guard::ComApartmentGuard;
    use crate::audio::endpoint_volume::{EndpointVolumeController, WasapiEndpointVolume};
    use crate::domain::error::{EqWinError, EqWinResult};
    use crate::domain::models::MasterVolumeDto;

    impl EndpointVolumeController for WasapiEndpointVolume {
        fn get_master_volume(&self) -> EqWinResult<MasterVolumeDto> {
            let _com = ComApartmentGuard::enter()?;
            let endpoint_volume = open_default_endpoint_volume()?;

            let level = unsafe { endpoint_volume.GetMasterVolumeLevelScalar() }
                .map_err(|err| {
                    EqWinError::AudioBackend(format!("GetMasterVolumeLevelScalar failed: {err}"))
                })?
                .clamp(0.0, 1.0);

            let muted = unsafe { endpoint_volume.GetMute() }
                .map_err(|err| EqWinError::AudioBackend(format!("GetMute failed: {err}")))?
                .as_bool();

            Ok(MasterVolumeDto { level, muted })
        }

        fn set_master_volume(&self, level: f32) -> EqWinResult<()> {
            if !level.is_finite() {
                return Err(EqWinError::Validation(
                    "Master volume level must be a finite float".to_string(),
                ));
            }
            let _com = ComApartmentGuard::enter()?;
            let endpoint_volume = open_default_endpoint_volume()?;
            let clamped = level.clamp(0.0, 1.0);

            unsafe { endpoint_volume.SetMasterVolumeLevelScalar(clamped, std::ptr::null()) }
                .map_err(|err| {
                    EqWinError::AudioBackend(format!("SetMasterVolumeLevelScalar failed: {err}"))
                })
        }

        fn set_master_mute(&self, muted: bool) -> EqWinResult<()> {
            let _com = ComApartmentGuard::enter()?;
            let endpoint_volume = open_default_endpoint_volume()?;

            unsafe { endpoint_volume.SetMute(BOOL::from(muted), std::ptr::null()) }.map_err(|err| {
                EqWinError::AudioBackend(format!("SetMute failed: {err}"))
            })
        }
    }

    fn open_default_endpoint_volume() -> EqWinResult<IAudioEndpointVolume> {
        let enumerator: IMMDeviceEnumerator =
            unsafe { CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL) }.map_err(|err| {
                EqWinError::AudioBackend(format!("Failed to create MMDeviceEnumerator: {err}"))
            })?;

        let device = unsafe { enumerator.GetDefaultAudioEndpoint(eRender, eConsole) }.map_err(
            |err| {
                EqWinError::DeviceNotFound(format!("No default playback device available: {err}"))
            },
        )?;

        unsafe { device.Activate(CLSCTX_ALL, None) }.map_err(|err| {
            EqWinError::AudioBackend(format!("Failed to activate IAudioEndpointVolume: {err}"))
        })
    }
}

#[cfg(not(windows))]
impl EndpointVolumeController for WasapiEndpointVolume {
    fn get_master_volume(&self) -> EqWinResult<MasterVolumeDto> {
        Ok(MasterVolumeDto::default())
    }

    fn set_master_volume(&self, _level: f32) -> EqWinResult<()> {
        Ok(())
    }

    fn set_master_mute(&self, _muted: bool) -> EqWinResult<()> {
        Ok(())
    }
}
