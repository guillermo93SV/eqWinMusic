use crate::domain::error::EqWinResult;
use crate::domain::models::AudioDeviceDto;

/// Interface for querying Windows audio playback endpoints.
pub trait AudioDeviceProvider: Send + Sync {
    /// Lists all active audio render (output) endpoints.
    fn list_output_devices(&self) -> EqWinResult<Vec<AudioDeviceDto>>;

    /// Returns the current default console playback device, if any.
    fn get_default_device(&self) -> EqWinResult<Option<AudioDeviceDto>>;
}

/// Native Windows Core Audio (WASAPI) implementation using `IMMDeviceEnumerator`.
#[derive(Debug, Default)]
pub struct WasapiDeviceProvider;

impl WasapiDeviceProvider {
    pub fn new() -> Self {
        Self
    }
}

#[cfg(windows)]
mod imp {
    use windows::Win32::Devices::FunctionDiscovery::PKEY_Device_FriendlyName;
    use windows::Win32::Media::Audio::{
        eConsole, eRender, IMMDevice, IMMDeviceCollection, IMMDeviceEnumerator, MMDeviceEnumerator,
        DEVICE_STATE_ACTIVE,
    };
    use windows::Win32::System::Com::{CoCreateInstance, CLSCTX_ALL, STGM_READ};
    use windows::Win32::UI::Shell::PropertiesSystem::IPropertyStore;

    use crate::audio::com_guard::{CoTaskMemString, ComApartmentGuard};
    use crate::audio::device_provider::{AudioDeviceProvider, WasapiDeviceProvider};
    use crate::domain::error::{EqWinError, EqWinResult};
    use crate::domain::models::{AudioDeviceDto, DeviceType};

    impl AudioDeviceProvider for WasapiDeviceProvider {
        fn list_output_devices(&self) -> EqWinResult<Vec<AudioDeviceDto>> {
            let _com = ComApartmentGuard::enter()?;
            let enumerator = create_enumerator()?;
            let default_id = read_default_device_id(&enumerator);

            let collection: IMMDeviceCollection =
                unsafe { enumerator.EnumAudioEndpoints(eRender, DEVICE_STATE_ACTIVE) }.map_err(
                    |err| {
                        EqWinError::AudioBackend(format!(
                            "Failed to enumerate audio output endpoints: {err}"
                        ))
                    },
                )?;

            let count = unsafe { collection.GetCount() }.map_err(|err| {
                EqWinError::AudioBackend(format!("Failed to read endpoint count: {err}"))
            })?;

            let mut devices = Vec::with_capacity(count as usize);
            for index in 0..count {
                if let Ok(device) = unsafe { collection.Item(index) } {
                    if let Ok(dto) = build_device_dto(&device, default_id.as_deref()) {
                        devices.push(dto);
                    }
                }
            }

            devices.sort_by(|a, b| {
                b.is_default
                    .cmp(&a.is_default)
                    .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
            });

            Ok(devices)
        }

        fn get_default_device(&self) -> EqWinResult<Option<AudioDeviceDto>> {
            let _com = ComApartmentGuard::enter()?;
            let enumerator = create_enumerator()?;

            let device = match unsafe { enumerator.GetDefaultAudioEndpoint(eRender, eConsole) } {
                Ok(dev) => dev,
                Err(_) => return Ok(None),
            };

            let id = read_device_id(&device)?;
            let dto = build_device_dto(&device, Some(id.as_str()))?;
            Ok(Some(dto))
        }
    }

    fn create_enumerator() -> EqWinResult<IMMDeviceEnumerator> {
        unsafe { CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL) }.map_err(|err| {
            EqWinError::AudioBackend(format!("Failed to create MMDeviceEnumerator: {err}"))
        })
    }

    fn read_default_device_id(enumerator: &IMMDeviceEnumerator) -> Option<String> {
        let device = unsafe { enumerator.GetDefaultAudioEndpoint(eRender, eConsole) }.ok()?;
        read_device_id(&device).ok()
    }

    fn read_device_id(device: &IMMDevice) -> EqWinResult<String> {
        let raw_id = unsafe { device.GetId() }.map_err(|err| {
            EqWinError::AudioBackend(format!("Failed to read audio device ID: {err}"))
        })?;
        Ok(CoTaskMemString::from_raw(raw_id).to_string_lossy())
    }

    fn read_device_friendly_name(device: &IMMDevice) -> String {
        let store: IPropertyStore = match unsafe { device.OpenPropertyStore(STGM_READ) } {
            Ok(store) => store,
            Err(_) => return "Unknown Audio Device".to_string(),
        };

        let prop = match unsafe { store.GetValue(&PKEY_Device_FriendlyName) } {
            Ok(val) => val,
            Err(_) => return "Unknown Audio Device".to_string(),
        };

        let name = prop.to_string();
        if name.trim().is_empty() {
            "Unknown Audio Device".to_string()
        } else {
            name
        }
    }

    fn build_device_dto(
        device: &IMMDevice,
        default_id: Option<&str>,
    ) -> EqWinResult<AudioDeviceDto> {
        let id = read_device_id(device)?;
        let name = read_device_friendly_name(device);
        let is_default = default_id.map_or(false, |def| def == id);
        let device_type = DeviceType::classify_from_name(&name);

        Ok(AudioDeviceDto {
            id,
            name,
            is_default,
            device_type,
        })
    }
}

#[cfg(not(windows))]
impl AudioDeviceProvider for WasapiDeviceProvider {
    fn list_output_devices(&self) -> EqWinResult<Vec<AudioDeviceDto>> {
        Ok(Vec::new())
    }

    fn get_default_device(&self) -> EqWinResult<Option<AudioDeviceDto>> {
        Ok(None)
    }
}
