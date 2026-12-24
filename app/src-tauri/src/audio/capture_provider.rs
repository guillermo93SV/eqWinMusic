use crate::domain::error::EqWinResult;
use crate::domain::models::CaptureDeviceDto;

/// Interface for enumerating active Windows audio capture (input) endpoints.
pub trait CaptureDeviceProvider: Send + Sync {
    /// Lists all active capture endpoints, flagging VB-Audio / virtual cables.
    fn list_capture_devices(&self) -> EqWinResult<Vec<CaptureDeviceDto>>;
}

/// Returns `true` if a capture endpoint name belongs to a virtual audio cable (e.g., VB-Cable).
pub fn is_virtual_cable_capture_name(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    lower.contains("cable output")
        || lower.contains("vb-audio")
        || lower.contains("virtual")
}

/// Returns `true` if a render endpoint name is a virtual audio cable input that would cause feedback.
pub fn is_virtual_cable_render_name(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    lower.contains("cable input")
        || lower.contains("vb-audio")
        || lower.contains("virtual audio cable")
}

/// Native Windows Core Audio (WASAPI) capture endpoint enumerator.
#[derive(Debug, Default)]
pub struct WasapiCaptureProvider;

impl WasapiCaptureProvider {
    pub fn new() -> Self {
        Self
    }
}

#[cfg(windows)]
mod imp {
    use windows::Win32::Devices::FunctionDiscovery::PKEY_Device_FriendlyName;
    use windows::Win32::Media::Audio::{
        eCapture, IMMDevice, IMMDeviceCollection, IMMDeviceEnumerator, MMDeviceEnumerator,
        DEVICE_STATE_ACTIVE,
    };
    use windows::Win32::System::Com::{CoCreateInstance, CLSCTX_ALL, STGM_READ};
    use windows::Win32::UI::Shell::PropertiesSystem::IPropertyStore;

    use crate::audio::capture_provider::{
        is_virtual_cable_capture_name, CaptureDeviceProvider, WasapiCaptureProvider,
    };
    use crate::audio::com_guard::{CoTaskMemString, ComApartmentGuard};
    use crate::domain::error::{EqWinError, EqWinResult};
    use crate::domain::models::CaptureDeviceDto;

    impl CaptureDeviceProvider for WasapiCaptureProvider {
        fn list_capture_devices(&self) -> EqWinResult<Vec<CaptureDeviceDto>> {
            let _com = ComApartmentGuard::enter()?;
            let enumerator: IMMDeviceEnumerator =
                unsafe { CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL) }.map_err(
                    |err| {
                        EqWinError::AudioBackend(format!(
                            "Failed to create MMDeviceEnumerator for capture: {err}"
                        ))
                    },
                )?;

            let collection: IMMDeviceCollection =
                unsafe { enumerator.EnumAudioEndpoints(eCapture, DEVICE_STATE_ACTIVE) }.map_err(
                    |err| {
                        EqWinError::AudioBackend(format!(
                            "Failed to enumerate audio capture endpoints: {err}"
                        ))
                    },
                )?;

            let count = unsafe { collection.GetCount() }.map_err(|err| {
                EqWinError::AudioBackend(format!("Failed to count capture endpoints: {err}"))
            })?;

            let mut devices = Vec::with_capacity(count as usize);
            for idx in 0..count {
                if let Ok(device) = unsafe { collection.Item(idx) } {
                    if let Ok(dto) = build_capture_dto(&device) {
                        devices.push(dto);
                    }
                }
            }

            devices.sort_by(|a, b| {
                b.is_virtual_cable
                    .cmp(&a.is_virtual_cable)
                    .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
            });

            Ok(devices)
        }
    }

    fn build_capture_dto(device: &IMMDevice) -> EqWinResult<CaptureDeviceDto> {
        let raw_id = unsafe { device.GetId() }.map_err(|err| {
            EqWinError::AudioBackend(format!("Failed to read capture device ID: {err}"))
        })?;
        let id = CoTaskMemString::from_raw(raw_id).to_string_lossy();

        let name = read_friendly_name(device);
        let is_virtual_cable = is_virtual_cable_capture_name(&name);

        Ok(CaptureDeviceDto {
            id,
            name,
            is_virtual_cable,
        })
    }

    fn read_friendly_name(device: &IMMDevice) -> String {
        let store: IPropertyStore = match unsafe { device.OpenPropertyStore(STGM_READ) } {
            Ok(store) => store,
            Err(_) => return "Unknown Capture Device".to_string(),
        };
        let prop = match unsafe { store.GetValue(&PKEY_Device_FriendlyName) } {
            Ok(val) => val,
            Err(_) => return "Unknown Capture Device".to_string(),
        };
        let name = prop.to_string();
        if name.trim().is_empty() {
            "Unknown Capture Device".to_string()
        } else {
            name
        }
    }
}

#[cfg(not(windows))]
impl CaptureDeviceProvider for WasapiCaptureProvider {
    fn list_capture_devices(&self) -> EqWinResult<Vec<CaptureDeviceDto>> {
        Ok(Vec::new())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn detects_virtual_cable_capture_and_render_endpoints() {
        assert!(is_virtual_cable_capture_name("CABLE Output (VB-Audio Virtual Cable)"));
        assert!(is_virtual_cable_capture_name("Virtual Audio Line 1"));
        assert!(!is_virtual_cable_capture_name("Microphone (Blue Yeti)"));

        assert!(is_virtual_cable_render_name("CABLE Input (VB-Audio Virtual Cable)"));
        assert!(is_virtual_cable_render_name("VB-Audio VoiceMeeter Input"));
        assert!(!is_virtual_cable_render_name("Speakers (HT-S40R)"));
    }
}
