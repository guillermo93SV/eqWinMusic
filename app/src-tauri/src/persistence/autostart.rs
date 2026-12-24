use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};

use crate::domain::error::EqWinResult;

/// Windows per-user Run registry subkey (requires zero administrator privileges).
pub const WINDOWS_RUN_SUBKEY: &str = r"Software\Microsoft\Windows\CurrentVersion\Run";

/// Default registry value name registered by eqWinMusic under HKCU Run.
pub const DEFAULT_AUTOSTART_VALUE_NAME: &str = "eqWinMusic";

/// Service contract for querying and toggling launch-at-login behavior.
pub trait AutoStartService: Send + Sync {
    /// Returns `true` if eqWinMusic is configured to launch automatically at user logon.
    fn is_enabled(&self) -> EqWinResult<bool>;

    /// Enables or disables launch-at-login and returns the resulting active state.
    fn set_enabled(&self, enabled: bool) -> EqWinResult<bool>;
}

/// Formats an executable path as a safely quoted Windows `Run` command line.
pub fn format_autostart_command(exe_path: impl AsRef<Path>) -> String {
    let raw = exe_path.as_ref().to_string_lossy();
    let cleaned = raw.trim().replace('\0', "");
    if cleaned.len() >= 2 && cleaned.starts_with('"') && cleaned.ends_with('"') {
        cleaned
    } else {
        format!("\"{cleaned}\"")
    }
}

/// Windows Registry auto-start implementation managing `HKCU\...\Run\eqWinMusic`.
pub struct WindowsAutoStartService {
    value_name: String,
}

impl Default for WindowsAutoStartService {
    fn default() -> Self {
        Self::new()
    }
}

impl WindowsAutoStartService {
    /// Creates the default service targeting `HKCU\...\Run` value `"eqWinMusic"`.
    pub fn new() -> Self {
        Self {
            value_name: DEFAULT_AUTOSTART_VALUE_NAME.to_string(),
        }
    }

    /// Creates a service targeting a custom value name under `HKCU\...\Run`.
    pub fn with_value_name(value_name: impl Into<String>) -> Self {
        Self {
            value_name: value_name.into(),
        }
    }

    /// Returns the registry value name managed by this service.
    pub fn value_name(&self) -> &str {
        &self.value_name
    }
}

#[cfg(windows)]
mod win_registry {
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;

    use windows::core::PCWSTR;
    use windows::Win32::Foundation::{ERROR_FILE_NOT_FOUND, ERROR_MORE_DATA, ERROR_SUCCESS};
    use windows::Win32::System::Registry::{
        RegCloseKey, RegCreateKeyExW, RegDeleteValueW, RegOpenKeyExW, RegQueryValueExW,
        RegSetValueExW, HKEY, HKEY_CURRENT_USER, KEY_READ, KEY_SET_VALUE, REG_EXPAND_SZ,
        REG_OPTION_NON_VOLATILE, REG_SZ, REG_VALUE_TYPE,
    };

    use super::{format_autostart_command, AutoStartService, WindowsAutoStartService, WINDOWS_RUN_SUBKEY};
    use crate::domain::error::{EqWinError, EqWinResult};

    struct RegKeyGuard(HKEY);

    impl Drop for RegKeyGuard {
        fn drop(&mut self) {
            let _ = unsafe { RegCloseKey(self.0) };
        }
    }

    fn to_wide_nul(text: &str) -> Vec<u16> {
        OsStr::new(text)
            .encode_wide()
            .chain(std::iter::once(0))
            .collect()
    }

    impl AutoStartService for WindowsAutoStartService {
        fn is_enabled(&self) -> EqWinResult<bool> {
            let subkey_w = to_wide_nul(WINDOWS_RUN_SUBKEY);
            let value_w = to_wide_nul(&self.value_name);

            let mut handle = HKEY::default();
            let open_status = unsafe {
                RegOpenKeyExW(
                    HKEY_CURRENT_USER,
                    PCWSTR(subkey_w.as_ptr()),
                    0,
                    KEY_READ,
                    &mut handle,
                )
            };

            if open_status == ERROR_FILE_NOT_FOUND {
                return Ok(false);
            }
            if open_status != ERROR_SUCCESS {
                return Err(EqWinError::PresetStorage(format!(
                    "Failed to open HKCU Run key (win32 error {})",
                    open_status.0
                )));
            }
            let _guard = RegKeyGuard(handle);

            let mut value_type = REG_VALUE_TYPE(0);
            let mut data_buf = [0u8; 2048];
            let mut data_len = data_buf.len() as u32;

            let query_status = unsafe {
                RegQueryValueExW(
                    handle,
                    PCWSTR(value_w.as_ptr()),
                    None,
                    Some(&mut value_type),
                    Some(data_buf.as_mut_ptr()),
                    Some(&mut data_len),
                )
            };

            if query_status == ERROR_FILE_NOT_FOUND {
                return Ok(false);
            }
            if query_status == ERROR_MORE_DATA {
                return Ok(value_type == REG_SZ || value_type == REG_EXPAND_SZ);
            }
            if query_status != ERROR_SUCCESS {
                return Err(EqWinError::PresetStorage(format!(
                    "Failed to query HKCU Run value '{}' (win32 error {})",
                    self.value_name, query_status.0
                )));
            }

            if value_type != REG_SZ && value_type != REG_EXPAND_SZ {
                return Ok(false);
            }

            let byte_len = (data_len as usize).min(data_buf.len());
            let utf16_units: Vec<u16> = data_buf[..byte_len]
                .chunks_exact(2)
                .map(|pair| u16::from_le_bytes([pair[0], pair[1]]))
                .take_while(|&unit| unit != 0)
                .collect();

            let decoded = String::from_utf16_lossy(&utf16_units);
            Ok(!decoded.trim().is_empty())
        }

        fn set_enabled(&self, enabled: bool) -> EqWinResult<bool> {
            let subkey_w = to_wide_nul(WINDOWS_RUN_SUBKEY);
            let value_w = to_wide_nul(&self.value_name);

            if enabled {
                let exe_path = std::env::current_exe().map_err(|err| {
                    EqWinError::PresetStorage(format!(
                        "Failed to resolve current executable path for autostart: {err}"
                    ))
                })?;
                let command = format_autostart_command(&exe_path);
                let wide_cmd = to_wide_nul(&command);
                let byte_slice = unsafe {
                    std::slice::from_raw_parts(
                        wide_cmd.as_ptr() as *const u8,
                        wide_cmd.len() * std::mem::size_of::<u16>(),
                    )
                };

                let mut handle = HKEY::default();
                let create_status = unsafe {
                    RegCreateKeyExW(
                        HKEY_CURRENT_USER,
                        PCWSTR(subkey_w.as_ptr()),
                        0,
                        PCWSTR::null(),
                        REG_OPTION_NON_VOLATILE,
                        KEY_SET_VALUE,
                        None,
                        &mut handle,
                        None,
                    )
                };
                if create_status != ERROR_SUCCESS {
                    return Err(EqWinError::PresetStorage(format!(
                        "Failed to open/create HKCU Run key (win32 error {})",
                        create_status.0
                    )));
                }
                let _guard = RegKeyGuard(handle);

                let set_status = unsafe {
                    RegSetValueExW(
                        handle,
                        PCWSTR(value_w.as_ptr()),
                        0,
                        REG_SZ,
                        Some(byte_slice),
                    )
                };
                if set_status != ERROR_SUCCESS {
                    return Err(EqWinError::PresetStorage(format!(
                        "Failed to write HKCU Run value '{}' (win32 error {})",
                        self.value_name, set_status.0
                    )));
                }
                Ok(true)
            } else {
                let mut handle = HKEY::default();
                let open_status = unsafe {
                    RegOpenKeyExW(
                        HKEY_CURRENT_USER,
                        PCWSTR(subkey_w.as_ptr()),
                        0,
                        KEY_SET_VALUE,
                        &mut handle,
                    )
                };
                if open_status == ERROR_FILE_NOT_FOUND {
                    return Ok(false);
                }
                if open_status != ERROR_SUCCESS {
                    return Err(EqWinError::PresetStorage(format!(
                        "Failed to open HKCU Run key for delete (win32 error {})",
                        open_status.0
                    )));
                }
                let _guard = RegKeyGuard(handle);

                let del_status = unsafe { RegDeleteValueW(handle, PCWSTR(value_w.as_ptr())) };
                if del_status == ERROR_SUCCESS || del_status == ERROR_FILE_NOT_FOUND {
                    Ok(false)
                } else {
                    Err(EqWinError::PresetStorage(format!(
                        "Failed to delete HKCU Run value '{}' (win32 error {})",
                        self.value_name, del_status.0
                    )))
                }
            }
        }
    }
}

#[cfg(not(windows))]
impl AutoStartService for WindowsAutoStartService {
    fn is_enabled(&self) -> EqWinResult<bool> {
        Ok(false)
    }

    fn set_enabled(&self, _enabled: bool) -> EqWinResult<bool> {
        Ok(false)
    }
}

/// Lock-free in-memory auto-start service for deterministic unit tests.
pub struct InMemoryAutoStartService {
    enabled: AtomicBool,
}

impl Default for InMemoryAutoStartService {
    fn default() -> Self {
        Self::new(false)
    }
}

impl InMemoryAutoStartService {
    pub fn new(initial_enabled: bool) -> Self {
        Self {
            enabled: AtomicBool::new(initial_enabled),
        }
    }
}

impl AutoStartService for InMemoryAutoStartService {
    fn is_enabled(&self) -> EqWinResult<bool> {
        Ok(self.enabled.load(Ordering::Acquire))
    }

    fn set_enabled(&self, enabled: bool) -> EqWinResult<bool> {
        self.enabled.store(enabled, Ordering::Release);
        Ok(enabled)
    }
}

#[cfg(test)]
mod tests {
    use std::path::PathBuf;

    use super::*;

    #[test]
    fn in_memory_autostart_service_toggles_cleanly() {
        let svc = InMemoryAutoStartService::default();
        assert!(!svc.is_enabled().unwrap());

        assert!(svc.set_enabled(true).unwrap());
        assert!(svc.is_enabled().unwrap());

        assert!(!svc.set_enabled(false).unwrap());
        assert!(!svc.is_enabled().unwrap());
    }

    #[test]
    fn format_autostart_command_quotes_paths_with_spaces_idempotently() {
        let spaced = PathBuf::from(r"C:\Program Files\eqWinMusic\eqwinmusic.exe");
        assert_eq!(
            format_autostart_command(&spaced),
            r#""C:\Program Files\eqWinMusic\eqwinmusic.exe""#
        );

        let already_quoted = r#""C:\Program Files\eqWinMusic\eqwinmusic.exe""#;
        assert_eq!(format_autostart_command(already_quoted), already_quoted);
    }

    #[test]
    fn windows_autostart_service_uses_expected_default_value_name() {
        let svc = WindowsAutoStartService::default();
        assert_eq!(svc.value_name(), DEFAULT_AUTOSTART_VALUE_NAME);
    }
}
