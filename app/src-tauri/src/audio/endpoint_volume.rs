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

    /// Reads master volume and mute for a specific Windows render endpoint ID.
    pub fn get_device_volume(&self, device_id: &str) -> EqWinResult<MasterVolumeDto> {
        imp::get_device_volume(device_id)
    }

    /// Sets scalar master volume `[0.0, 1.0]` for a specific Windows render endpoint ID.
    pub fn set_device_volume(&self, device_id: &str, level: f32) -> EqWinResult<()> {
        imp::set_device_volume(device_id, level)
    }

    /// Sets mute state for a specific Windows render endpoint ID.
    pub fn set_device_mute(&self, device_id: &str, muted: bool) -> EqWinResult<()> {
        imp::set_device_mute(device_id, muted)
    }
}

#[cfg(windows)]
mod imp {
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;

    use windows::core::PCWSTR;
    use windows::Win32::Foundation::BOOL;
    use windows::Win32::Media::Audio::Endpoints::IAudioEndpointVolume;
    use windows::Win32::Media::Audio::{
        eConsole, eRender, IMMDevice, IMMDeviceEnumerator, MMDeviceEnumerator,
    };
    use windows::Win32::System::Com::{CoCreateInstance, CLSCTX_ALL};

    use crate::audio::com_guard::ComApartmentGuard;
    use crate::audio::endpoint_volume::{EndpointVolumeController, WasapiEndpointVolume};
    use crate::domain::error::{EqWinError, EqWinResult};
    use crate::domain::models::MasterVolumeDto;

    impl EndpointVolumeController for WasapiEndpointVolume {
        fn get_master_volume(&self) -> EqWinResult<MasterVolumeDto> {
            let _com = ComApartmentGuard::enter()?;
            let endpoint_volume = open_default_endpoint_volume()?;
            read_endpoint_volume(&endpoint_volume)
        }

        fn set_master_volume(&self, level: f32) -> EqWinResult<()> {
            if !level.is_finite() {
                return Err(EqWinError::Validation(
                    "Master volume level must be a finite float".to_string(),
                ));
            }
            let _com = ComApartmentGuard::enter()?;
            let endpoint_volume = open_default_endpoint_volume()?;
            write_endpoint_volume(&endpoint_volume, level)
        }

        fn set_master_mute(&self, muted: bool) -> EqWinResult<()> {
            let _com = ComApartmentGuard::enter()?;
            let endpoint_volume = open_default_endpoint_volume()?;
            write_endpoint_mute(&endpoint_volume, muted)
        }
    }

    pub fn get_device_volume(device_id: &str) -> EqWinResult<MasterVolumeDto> {
        let _com = ComApartmentGuard::enter()?;
        let endpoint_volume = open_device_endpoint_volume(device_id)?;
        read_endpoint_volume(&endpoint_volume)
    }

    pub fn set_device_volume(device_id: &str, level: f32) -> EqWinResult<()> {
        if !level.is_finite() {
            return Err(EqWinError::Validation(
                "Master volume level must be a finite float".to_string(),
            ));
        }
        let _com = ComApartmentGuard::enter()?;
        let endpoint_volume = open_device_endpoint_volume(device_id)?;
        write_endpoint_volume(&endpoint_volume, level)
    }

    pub fn set_device_mute(device_id: &str, muted: bool) -> EqWinResult<()> {
        let _com = ComApartmentGuard::enter()?;
        let endpoint_volume = open_device_endpoint_volume(device_id)?;
        write_endpoint_mute(&endpoint_volume, muted)
    }

    fn read_endpoint_volume(endpoint_volume: &IAudioEndpointVolume) -> EqWinResult<MasterVolumeDto> {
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

    fn write_endpoint_volume(endpoint_volume: &IAudioEndpointVolume, level: f32) -> EqWinResult<()> {
        let clamped = level.clamp(0.0, 1.0);
        unsafe { endpoint_volume.SetMasterVolumeLevelScalar(clamped, std::ptr::null()) }.map_err(
            |err| EqWinError::AudioBackend(format!("SetMasterVolumeLevelScalar failed: {err}")),
        )
    }

    fn write_endpoint_mute(endpoint_volume: &IAudioEndpointVolume, muted: bool) -> EqWinResult<()> {
        unsafe { endpoint_volume.SetMute(BOOL::from(muted), std::ptr::null()) }
            .map_err(|err| EqWinError::AudioBackend(format!("SetMute failed: {err}")))
    }

    fn activate_volume(device: &IMMDevice) -> EqWinResult<IAudioEndpointVolume> {
        unsafe { device.Activate(CLSCTX_ALL, None) }.map_err(|err| {
            EqWinError::AudioBackend(format!("Failed to activate IAudioEndpointVolume: {err}"))
        })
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

        activate_volume(&device)
    }

    fn open_device_endpoint_volume(device_id: &str) -> EqWinResult<IAudioEndpointVolume> {
        let enumerator: IMMDeviceEnumerator =
            unsafe { CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL) }.map_err(|err| {
                EqWinError::AudioBackend(format!("Failed to create MMDeviceEnumerator: {err}"))
            })?;

        let wide_id: Vec<u16> = OsStr::new(device_id)
            .encode_wide()
            .chain(std::iter::once(0))
            .collect();

        let device = unsafe { enumerator.GetDevice(PCWSTR(wide_id.as_ptr())) }.map_err(|err| {
            EqWinError::DeviceNotFound(format!("Audio device '{device_id}' not found: {err}"))
        })?;

        activate_volume(&device)
    }
}

#[cfg(not(windows))]
mod imp {
    use crate::audio::endpoint_volume::{EndpointVolumeController, WasapiEndpointVolume};
    use crate::domain::error::EqWinResult;
    use crate::domain::models::MasterVolumeDto;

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

    pub fn get_device_volume(_device_id: &str) -> EqWinResult<MasterVolumeDto> {
        Ok(MasterVolumeDto::default())
    }

    pub fn set_device_volume(_device_id: &str, _level: f32) -> EqWinResult<()> {
        Ok(())
    }

    pub fn set_device_mute(_device_id: &str, _muted: bool) -> EqWinResult<()> {
        Ok(())
    }
}
