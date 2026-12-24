use std::sync::Mutex;

use crate::domain::error::{EqWinError, EqWinResult};

/// Interface for switching the Windows default playback audio endpoint (`eConsole` + `eMultimedia`).
///
/// Intentionally leaves `eCommunications` untouched so Bluetooth HFP hands-free calls
/// (Teams / Discord / Zoom) operate directly without virtual-cable echo or latency.
pub trait DefaultEndpointPolicy: Send + Sync {
    /// Sets `device_id` as the Windows default render device for console and multimedia roles.
    fn set_default_playback_device(&self, device_id: &str) -> EqWinResult<()>;
}

/// Native Windows implementation backed by the undocumented `IPolicyConfig` COM interface.
#[derive(Debug, Default)]
pub struct WindowsPolicyConfig;

impl WindowsPolicyConfig {
    pub fn new() -> Self {
        Self
    }
}

#[cfg(windows)]
mod win_policy {
    use std::ffi::{c_void, OsStr};
    use std::os::windows::ffi::OsStrExt;

    use windows::core::{GUID, HRESULT, IUnknown, Interface, PCWSTR};
    use windows::Win32::Media::Audio::{eConsole, eMultimedia, ERole};
    use windows::Win32::System::Com::{CoCreateInstance, CLSCTX_ALL};

    use crate::audio::com_guard::ComApartmentGuard;
    use crate::audio::policy_config::{DefaultEndpointPolicy, WindowsPolicyConfig};
    use crate::domain::error::{EqWinError, EqWinResult};

    // CLSID_PolicyConfigClient: {870af99c-171d-4f9e-af0d-e63df40c2bc9}
    const CLSID_POLICY_CONFIG_CLIENT: GUID =
        GUID::from_u128(0x870af99c_171d_4f9e_af0d_e63df40c2bc9);

    // IID_IPolicyConfig: {f8679f50-850a-41cf-9c72-430f290290c8}
    const IID_POLICY_CONFIG: GUID = GUID::from_u128(0xf8679f50_850a_41cf_9c72_430f290290c8);

    /// Manual COM vtable layout matching Windows `IPolicyConfig` (slot 13 = `SetDefaultEndpoint`).
    #[repr(C)]
    struct IPolicyConfigVtbl {
        // IUnknown (slots 0..2)
        query_interface:
            unsafe extern "system" fn(*mut c_void, *const GUID, *mut *mut c_void) -> HRESULT,
        add_ref: unsafe extern "system" fn(*mut c_void) -> u32,
        release: unsafe extern "system" fn(*mut c_void) -> u32,
        // IPolicyConfig (slots 3..12)
        get_mix_format: *const c_void,
        get_device_format: *const c_void,
        reset_device_format: *const c_void,
        set_device_format: *const c_void,
        get_processing_period: *const c_void,
        set_processing_period: *const c_void,
        get_share_mode: *const c_void,
        set_share_mode: *const c_void,
        get_property_value: *const c_void,
        set_property_value: *const c_void,
        // Slot 13: SetDefaultEndpoint(PCWSTR wszDeviceId, ERole role) -> HRESULT
        set_default_endpoint:
            unsafe extern "system" fn(this: *mut c_void, device_id: PCWSTR, role: ERole) -> HRESULT,
        // Slot 14: SetEndpointVisibility
        set_endpoint_visibility: *const c_void,
    }

    struct RawPolicyConfig(*mut c_void);

    impl RawPolicyConfig {
        fn create() -> EqWinResult<Self> {
            let unknown: IUnknown =
                unsafe { CoCreateInstance(&CLSID_POLICY_CONFIG_CLIENT, None, CLSCTX_ALL) }
                    .map_err(|err| {
                        EqWinError::AudioBackend(format!(
                            "CoCreateInstance(PolicyConfigClient) failed: {err}"
                        ))
                    })?;

            let mut raw_ptr: *mut c_void = std::ptr::null_mut();
            let hr = unsafe { unknown.query(&IID_POLICY_CONFIG, &mut raw_ptr) };
            if hr.is_err() || raw_ptr.is_null() {
                return Err(EqWinError::AudioBackend(format!(
                    "QueryInterface(IPolicyConfig) failed: HRESULT 0x{:08X}",
                    hr.0 as u32
                )));
            }

            Ok(Self(raw_ptr))
        }

        fn set_default_endpoint(&self, wide_device_id: &[u16], role: ERole) -> EqWinResult<()> {
            let vtbl_ptr = unsafe { *(self.0 as *const *const IPolicyConfigVtbl) };
            let hr = unsafe {
                ((*vtbl_ptr).set_default_endpoint)(self.0, PCWSTR(wide_device_id.as_ptr()), role)
            };
            if hr.is_err() {
                return Err(EqWinError::AudioBackend(format!(
                    "IPolicyConfig::SetDefaultEndpoint(role={}) failed: HRESULT 0x{:08X}",
                    role.0, hr.0 as u32
                )));
            }
            Ok(())
        }
    }

    impl Drop for RawPolicyConfig {
        fn drop(&mut self) {
            if !self.0.is_null() {
                unsafe {
                    let vtbl_ptr = *(self.0 as *const *const IPolicyConfigVtbl);
                    ((*vtbl_ptr).release)(self.0);
                }
            }
        }
    }

    impl DefaultEndpointPolicy for WindowsPolicyConfig {
        fn set_default_playback_device(&self, device_id: &str) -> EqWinResult<()> {
            if device_id.trim().is_empty() {
                return Err(EqWinError::Validation(
                    "Default playback device ID must not be empty".to_string(),
                ));
            }

            let _com = ComApartmentGuard::enter()?;
            let policy = RawPolicyConfig::create()?;
            let wide_id: Vec<u16> = OsStr::new(device_id)
                .encode_wide()
                .chain(std::iter::once(0))
                .collect();

            // Set ONLY eConsole (0) and eMultimedia (1); intentionally preserve eCommunications (2).
            policy.set_default_endpoint(&wide_id, eConsole)?;
            policy.set_default_endpoint(&wide_id, eMultimedia)?;
            Ok(())
        }
    }
}

#[cfg(not(windows))]
impl DefaultEndpointPolicy for WindowsPolicyConfig {
    fn set_default_playback_device(&self, device_id: &str) -> EqWinResult<()> {
        if device_id.trim().is_empty() {
            return Err(EqWinError::Validation(
                "Default playback device ID must not be empty".to_string(),
            ));
        }
        Ok(())
    }
}

/// Deterministic mock `DefaultEndpointPolicy` recording all default-device switch calls.
#[derive(Debug, Default)]
pub struct MockEndpointPolicy {
    switched_ids: Mutex<Vec<String>>,
    fail_with: Mutex<Option<String>>,
}

impl MockEndpointPolicy {
    pub fn new() -> Self {
        Self::default()
    }

    /// Configures subsequent calls to fail with `message` (for error-path tests).
    pub fn set_failure(&self, message: Option<String>) {
        if let Ok(mut guard) = self.fail_with.lock() {
            *guard = message;
        }
    }

    /// Returns a snapshot of every `device_id` passed to `set_default_playback_device`.
    pub fn recorded_switches(&self) -> Vec<String> {
        self.switched_ids
            .lock()
            .map(|guard| guard.clone())
            .unwrap_or_default()
    }

    /// Returns the most recently switched `device_id`, if any.
    pub fn last_switched(&self) -> Option<String> {
        self.switched_ids
            .lock()
            .ok()
            .and_then(|guard| guard.last().cloned())
    }
}

impl DefaultEndpointPolicy for MockEndpointPolicy {
    fn set_default_playback_device(&self, device_id: &str) -> EqWinResult<()> {
        if let Ok(guard) = self.fail_with.lock() {
            if let Some(msg) = guard.as_ref() {
                return Err(EqWinError::AudioBackend(msg.clone()));
            }
        }
        if device_id.trim().is_empty() {
            return Err(EqWinError::Validation(
                "Default playback device ID must not be empty".to_string(),
            ));
        }
        if let Ok(mut guard) = self.switched_ids.lock() {
            guard.push(device_id.to_string());
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mock_policy_records_switches_and_rejects_empty_ids() {
        let policy = MockEndpointPolicy::new();
        assert!(policy.recorded_switches().is_empty());

        policy.set_default_playback_device("cable-input").unwrap();
        policy.set_default_playback_device("speakers-hts40r").unwrap();

        assert_eq!(
            policy.recorded_switches(),
            vec!["cable-input".to_string(), "speakers-hts40r".to_string()]
        );
        assert_eq!(policy.last_switched().as_deref(), Some("speakers-hts40r"));

        assert!(matches!(
            policy.set_default_playback_device("   "),
            Err(EqWinError::Validation(_))
        ));
    }

    #[test]
    fn mock_policy_propagates_configured_errors() {
        let policy = MockEndpointPolicy::new();
        policy.set_failure(Some("COM denied".to_string()));
        assert!(matches!(
            policy.set_default_playback_device("dev-1"),
            Err(EqWinError::AudioBackend(_))
        ));
    }
}
