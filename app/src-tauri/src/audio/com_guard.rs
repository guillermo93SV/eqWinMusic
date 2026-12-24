use std::ffi::c_void;

use windows::core::PWSTR;
use windows::Win32::Foundation::{CloseHandle, HANDLE, INVALID_HANDLE_VALUE, RPC_E_CHANGED_MODE};
use windows::Win32::System::Com::{
    CoInitializeEx, CoTaskMemFree, CoUninitialize, COINIT_MULTITHREADED,
};
use windows::Win32::System::Threading::{
    OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_FORMAT, PROCESS_QUERY_LIMITED_INFORMATION,
};

use crate::domain::error::{EqWinError, EqWinResult};

/// RAII guard ensuring COM is initialized on the current worker thread.
pub struct ComApartmentGuard {
    should_uninitialize: bool,
}

impl ComApartmentGuard {
    /// Initializes COM in multithreaded mode, tolerating threads already bound to STA.
    pub fn enter() -> EqWinResult<Self> {
        let hr = unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) };
        if hr.is_ok() {
            Ok(Self {
                should_uninitialize: true,
            })
        } else if hr == RPC_E_CHANGED_MODE {
            Ok(Self {
                should_uninitialize: false,
            })
        } else {
            Err(EqWinError::ComInit(format!(
                "CoInitializeEx failed with HRESULT 0x{:08X}",
                hr.0 as u32
            )))
        }
    }
}

impl Drop for ComApartmentGuard {
    fn drop(&mut self) {
        if self.should_uninitialize {
            unsafe {
                CoUninitialize();
            }
        }
    }
}

/// RAII wrapper around a COM-allocated `PWSTR` freed via `CoTaskMemFree`.
pub struct CoTaskMemString(PWSTR);

impl CoTaskMemString {
    pub fn from_raw(ptr: PWSTR) -> Self {
        Self(ptr)
    }

    pub fn to_string_lossy(&self) -> String {
        if self.0.is_null() {
            return String::new();
        }
        unsafe { self.0.to_string().unwrap_or_default() }
    }
}

impl Drop for CoTaskMemString {
    fn drop(&mut self) {
        if !self.0.is_null() {
            unsafe {
                CoTaskMemFree(Some(self.0 .0 as *const c_void));
            }
        }
    }
}

/// RAII wrapper around a Win32 kernel `HANDLE`.
pub struct OwnedHandle(HANDLE);

impl OwnedHandle {
    pub fn new(handle: HANDLE) -> Option<Self> {
        if handle.is_invalid() || handle == INVALID_HANDLE_VALUE {
            None
        } else {
            Some(Self(handle))
        }
    }

    pub fn raw(&self) -> HANDLE {
        self.0
    }
}

impl Drop for OwnedHandle {
    fn drop(&mut self) {
        if !self.0.is_invalid() && self.0 != INVALID_HANDLE_VALUE {
            let _ = unsafe { CloseHandle(self.0) };
        }
    }
}

/// Resolves the executable filename (e.g. `Spotify.exe`) for a given process ID.
pub fn lookup_process_name(pid: u32) -> Option<String> {
    if pid == 0 {
        return None;
    }

    let handle = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) }.ok()?;
    let owned = OwnedHandle::new(handle)?;

    let mut buffer = vec![0u16; 1024];
    let mut length = buffer.len() as u32;

    unsafe {
        QueryFullProcessImageNameW(
            owned.raw(),
            PROCESS_NAME_FORMAT(0),
            PWSTR(buffer.as_mut_ptr()),
            &mut length,
        )
    }
    .ok()?;

    let full_path = String::from_utf16_lossy(&buffer[..length as usize]);
    let file_name = full_path
        .rsplit(|ch| ch == '\\' || ch == '/')
        .next()
        .unwrap_or(&full_path)
        .trim();

    if file_name.is_empty() {
        None
    } else {
        Some(file_name.to_string())
    }
}
