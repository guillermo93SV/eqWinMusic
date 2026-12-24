use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use crate::audio::device_provider::AudioDeviceProvider;
use crate::domain::error::EqWinResult;
use crate::domain::models::ApoStatusDto;
use crate::ipc::DspBridge;

/// Official COM CLSID for `eqwin_apo.dll` (GFX Audio Processing Object).
pub const EQWIN_APO_CLSID: &str = "{7E3A4C91-5B2D-4F8E-9A14-3C8B2D6E1F05}";

const TELEMETRY_HEARTBEAT_TTL: Duration = Duration::from_secs(2);

/// Interface for inspecting native Windows GFX APO installation & live telemetry status.
pub trait ApoStatusInspector: Send + Sync {
    fn inspect_status(&self) -> EqWinResult<ApoStatusDto>;
}

struct TelemetryHeartbeat {
    last_write_index: u64,
    last_advance_at: Option<Instant>,
}

/// Inspects Windows Registry (COM CLSID & Endpoint `FxProperties`) and live IPC telemetry.
pub struct WindowsApoStatusInspector {
    device_provider: Arc<dyn AudioDeviceProvider>,
    dsp_bridge: Arc<dyn DspBridge>,
    heartbeat: Mutex<TelemetryHeartbeat>,
}

impl WindowsApoStatusInspector {
    pub fn new(
        device_provider: Arc<dyn AudioDeviceProvider>,
        dsp_bridge: Arc<dyn DspBridge>,
    ) -> Self {
        Self {
            device_provider,
            dsp_bridge,
            heartbeat: Mutex::new(TelemetryHeartbeat {
                last_write_index: 0,
                last_advance_at: None,
            }),
        }
    }

    fn evaluate_telemetry_active(&self, current_write_index: u64) -> bool {
        let Ok(mut state) = self.heartbeat.lock() else {
            return current_write_index > 0;
        };

        let now = Instant::now();
        if current_write_index > 0 && current_write_index != state.last_write_index {
            state.last_write_index = current_write_index;
            state.last_advance_at = Some(now);
            return true;
        }

        state
            .last_advance_at
            .map(|t| now.duration_since(t) <= TELEMETRY_HEARTBEAT_TTL)
            .unwrap_or(false)
    }
}

impl ApoStatusInspector for WindowsApoStatusInspector {
    fn inspect_status(&self) -> EqWinResult<ApoStatusDto> {
        let dll_registered = check_clsid_registered(EQWIN_APO_CLSID);
        let default_device_id = self
            .device_provider
            .get_default_device()
            .ok()
            .flatten()
            .map(|dev| dev.id);

        let active_on_default_device = default_device_id
            .as_deref()
            .and_then(extract_endpoint_guid)
            .map(|guid| check_fx_properties_contains_clsid(guid, EQWIN_APO_CLSID))
            .unwrap_or(false);

        let shared_memory_mode = self.dsp_bridge.shared_memory_mode().to_string();
        let meta = self.dsp_bridge.peek_telemetry_meta();

        let (telemetry_active, sample_rate_hz, peak_left, peak_right) = match meta {
            Some(snap) => (
                self.evaluate_telemetry_active(snap.write_index),
                snap.sample_rate_hz,
                snap.peak_left,
                snap.peak_right,
            ),
            None => (false, 48_000, 0.0, 0.0),
        };

        Ok(ApoStatusDto {
            dll_registered,
            active_on_default_device,
            shared_memory_mode,
            telemetry_active,
            sample_rate_hz,
            peak_left,
            peak_right,
        })
    }
}

/// Extracts the `{GUID}` suffix from a Windows MMDevice ID such as `{0.0.0.00000000}.{GUID}`.
pub fn extract_endpoint_guid(device_id: &str) -> Option<&str> {
    let start = device_id.rfind('{')?;
    let end = device_id.rfind('}')?;
    if end > start {
        Some(&device_id[start..=end])
    } else {
        None
    }
}

#[cfg(windows)]
fn check_clsid_registered(clsid: &str) -> bool {
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;

    use windows::core::PCWSTR;
    use windows::Win32::Foundation::ERROR_SUCCESS;
    use windows::Win32::System::Registry::{
        RegCloseKey, RegOpenKeyExW, HKEY, HKEY_CLASSES_ROOT, KEY_READ,
    };

    let subkey = format!("CLSID\\{clsid}");
    let wide: Vec<u16> = OsStr::new(&subkey)
        .encode_wide()
        .chain(std::iter::once(0))
        .collect();

    let mut handle = HKEY::default();
    let status = unsafe {
        RegOpenKeyExW(
            HKEY_CLASSES_ROOT,
            PCWSTR(wide.as_ptr()),
            0,
            KEY_READ,
            &mut handle,
        )
    };

    if status == ERROR_SUCCESS {
        let _ = unsafe { RegCloseKey(handle) };
        true
    } else {
        false
    }
}

#[cfg(windows)]
fn check_fx_properties_contains_clsid(endpoint_guid: &str, clsid: &str) -> bool {
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;

    use windows::core::{PCWSTR, PWSTR};
    use windows::Win32::Foundation::{ERROR_NO_MORE_ITEMS, ERROR_SUCCESS};
    use windows::Win32::System::Registry::{
        RegCloseKey, RegEnumValueW, RegOpenKeyExW, HKEY, HKEY_LOCAL_MACHINE, KEY_READ,
        REG_EXPAND_SZ, REG_MULTI_SZ, REG_SZ,
    };

    let subkey = format!(
        "SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\MMDevices\\Audio\\Render\\{endpoint_guid}\\FxProperties"
    );
    let wide: Vec<u16> = OsStr::new(&subkey)
        .encode_wide()
        .chain(std::iter::once(0))
        .collect();

    let mut handle = HKEY::default();
    let open_status = unsafe {
        RegOpenKeyExW(
            HKEY_LOCAL_MACHINE,
            PCWSTR(wide.as_ptr()),
            0,
            KEY_READ,
            &mut handle,
        )
    };
    if open_status != ERROR_SUCCESS {
        return false;
    }

    let needle = clsid.to_ascii_lowercase();
    let mut found = false;
    let mut index = 0u32;

    loop {
        let mut name_buf = [0u16; 256];
        let mut name_len = name_buf.len() as u32;
        let mut val_type = 0u32;
        let mut data_buf = [0u8; 2048];
        let mut data_len = data_buf.len() as u32;

        let status = unsafe {
            RegEnumValueW(
                handle,
                index,
                PWSTR(name_buf.as_mut_ptr()),
                &mut name_len,
                None,
                Some(&mut val_type),
                Some(data_buf.as_mut_ptr()),
                Some(&mut data_len),
            )
        };

        if status == ERROR_NO_MORE_ITEMS {
            break;
        }
        if status == ERROR_SUCCESS
            && (val_type == REG_SZ.0 || val_type == REG_EXPAND_SZ.0 || val_type == REG_MULTI_SZ.0)
        {
            let u16_count = (data_len as usize) / 2;
            let words: Vec<u16> = data_buf[..u16_count * 2]
                .chunks_exact(2)
                .map(|pair| u16::from_le_bytes([pair[0], pair[1]]))
                .collect();
            let decoded = String::from_utf16_lossy(&words).to_ascii_lowercase();
            if decoded.contains(&needle) {
                found = true;
                break;
            }
        }

        index += 1;
    }

    let _ = unsafe { RegCloseKey(handle) };
    found
}

#[cfg(not(windows))]
fn check_clsid_registered(_clsid: &str) -> bool {
    false
}

#[cfg(not(windows))]
fn check_fx_properties_contains_clsid(_endpoint_guid: &str, _clsid: &str) -> bool {
    false
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extracts_guid_from_mmdevice_endpoint_id() {
        assert_eq!(
            extract_endpoint_guid("{0.0.0.00000000}.{12345678-9abc-def0-1234-56789abcdef0}"),
            Some("{12345678-9abc-def0-1234-56789abcdef0}")
        );
        assert_eq!(extract_endpoint_guid("invalid-id"), None);
    }
}
