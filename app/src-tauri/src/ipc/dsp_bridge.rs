use std::sync::Mutex;

use crate::domain::error::EqWinResult;
use crate::domain::models::DspStateDto;
use crate::ipc::layout::{DspParametersSnapshot, SeqlockBlock, EQWIN_SHM_NAME};

/// Interface for publishing real-time DSP snapshots to the native APO engine.
pub trait DspBridge: Send + Sync {
    /// Translates and publishes the current DSP state via lock-free IPC.
    fn publish_state(&self, state: &DspStateDto) -> EqWinResult<()>;

    /// Reports whether the underlying shared memory channel is currently mapped.
    fn is_connected(&self) -> bool;
}

/// Safe in-memory seqlock implementation used in unit tests and headless runs.
pub struct InMemoryDspBridge {
    inner: Mutex<InMemoryInner>,
}

struct InMemoryInner {
    block: Box<SeqlockBlock>,
    publish_count: usize,
}

impl Default for InMemoryDspBridge {
    fn default() -> Self {
        Self::new()
    }
}

impl InMemoryDspBridge {
    pub fn new() -> Self {
        Self {
            inner: Mutex::new(InMemoryInner {
                block: Box::new(SeqlockBlock::default()),
                publish_count: 0,
            }),
        }
    }

    /// Reads the latest snapshot back through the seqlock protocol.
    pub fn latest_snapshot(&self) -> Option<DspParametersSnapshot> {
        let guard = self.inner.lock().ok()?;
        let ptr: *const SeqlockBlock = guard.block.as_ref();
        unsafe { SeqlockBlock::try_read_snapshot(ptr, 4) }.map(|(snapshot, _)| snapshot)
    }

    /// Returns how many times `publish_state` has been invoked.
    pub fn publish_count(&self) -> usize {
        self.inner.lock().map(|g| g.publish_count).unwrap_or(0)
    }
}

impl DspBridge for InMemoryDspBridge {
    fn publish_state(&self, state: &DspStateDto) -> EqWinResult<()> {
        let snapshot = DspParametersSnapshot::from(state);
        let mut guard = self.inner.lock().map_err(|_| {
            crate::domain::error::EqWinError::IpcError("InMemoryDspBridge lock poisoned".into())
        })?;
        let ptr: *mut SeqlockBlock = guard.block.as_mut();
        unsafe { SeqlockBlock::write_snapshot(ptr, &snapshot) };
        guard.publish_count += 1;
        Ok(())
    }

    fn is_connected(&self) -> bool {
        true
    }
}

/// Production Windows shared memory bridge targeting `Local\eqWinMusic_Params_v1`.
pub struct SharedMemoryDspBridge {
    mapping_name: String,
    #[cfg(windows)]
    mapping: Mutex<Option<win_shm::SharedMemoryMapping>>,
    #[cfg(not(windows))]
    fallback: InMemoryDspBridge,
}

impl SharedMemoryDspBridge {
    /// Creates a bridge targeting the default `Local\eqWinMusic_Params_v1` mapping.
    pub fn new_default() -> Self {
        Self::with_name(EQWIN_SHM_NAME)
    }

    /// Creates a bridge for a specific shared memory object name and attempts initial mapping.
    pub fn with_name(mapping_name: impl Into<String>) -> Self {
        let name = mapping_name.into();
        #[cfg(windows)]
        {
            let initial = win_shm::SharedMemoryMapping::open_or_create(&name).ok();
            Self {
                mapping_name: name,
                mapping: Mutex::new(initial),
            }
        }
        #[cfg(not(windows))]
        {
            Self {
                mapping_name: name,
                fallback: InMemoryDspBridge::new(),
            }
        }
    }

    pub fn mapping_name(&self) -> &str {
        &self.mapping_name
    }
}

#[cfg(windows)]
impl DspBridge for SharedMemoryDspBridge {
    fn publish_state(&self, state: &DspStateDto) -> EqWinResult<()> {
        let snapshot = DspParametersSnapshot::from(state);
        let mut guard = self.mapping.lock().map_err(|_| {
            crate::domain::error::EqWinError::IpcError("Shared memory lock poisoned".to_string())
        })?;

        if guard.is_none() {
            let opened = win_shm::SharedMemoryMapping::open_or_create(&self.mapping_name)?;
            *guard = Some(opened);
        }

        if let Some(mapping) = guard.as_mut() {
            mapping.write_snapshot(&snapshot);
        }

        Ok(())
    }

    fn is_connected(&self) -> bool {
        self.mapping
            .lock()
            .map(|guard| guard.is_some())
            .unwrap_or(false)
    }
}

#[cfg(not(windows))]
impl DspBridge for SharedMemoryDspBridge {
    fn publish_state(&self, state: &DspStateDto) -> EqWinResult<()> {
        self.fallback.publish_state(state)
    }

    fn is_connected(&self) -> bool {
        self.fallback.is_connected()
    }
}

#[cfg(windows)]
mod win_shm {
    use std::ffi::OsStr;
    use std::mem::size_of;
    use std::os::windows::ffi::OsStrExt;

    use windows::core::PCWSTR;
    use windows::Win32::Foundation::{CloseHandle, HANDLE, INVALID_HANDLE_VALUE};
    use windows::Win32::System::Memory::{
        CreateFileMappingW, MapViewOfFile, UnmapViewOfFile, FILE_MAP_ALL_ACCESS,
        MEMORY_MAPPED_VIEW_ADDRESS, PAGE_READWRITE,
    };

    use crate::domain::error::{EqWinError, EqWinResult};
    use crate::ipc::layout::{DspParametersSnapshot, SeqlockBlock};

    /// RAII wrapper around a Windows file mapping and mapped `SeqlockBlock` view.
    pub struct SharedMemoryMapping {
        handle: HANDLE,
        view: MEMORY_MAPPED_VIEW_ADDRESS,
    }

    // SAFETY: Access to the mapped view is serialized by the outer Mutex in SharedMemoryDspBridge,
    // and cross-process synchronization with audiodg.exe uses atomic seqlock fences.
    unsafe impl Send for SharedMemoryMapping {}

    impl SharedMemoryMapping {
        pub fn open_or_create(name: &str) -> EqWinResult<Self> {
            let wide_name: Vec<u16> = OsStr::new(name)
                .encode_wide()
                .chain(std::iter::once(0))
                .collect();

            let total_bytes = size_of::<SeqlockBlock>();
            let high_size = ((total_bytes as u64) >> 32) as u32;
            let low_size = (total_bytes as u64 & 0xFFFF_FFFF) as u32;

            let handle = unsafe {
                CreateFileMappingW(
                    INVALID_HANDLE_VALUE,
                    None,
                    PAGE_READWRITE,
                    high_size,
                    low_size,
                    PCWSTR(wide_name.as_ptr()),
                )
            }
            .map_err(|err| {
                EqWinError::IpcError(format!("CreateFileMappingW('{name}') failed: {err}"))
            })?;

            let view = unsafe { MapViewOfFile(handle, FILE_MAP_ALL_ACCESS, 0, 0, total_bytes) };
            if view.Value.is_null() {
                let _ = unsafe { CloseHandle(handle) };
                return Err(EqWinError::IpcError(format!(
                    "MapViewOfFile('{name}') returned null view"
                )));
            }

            Ok(Self { handle, view })
        }

        pub fn write_snapshot(&mut self, snapshot: &DspParametersSnapshot) {
            let block_ptr = self.view.Value as *mut SeqlockBlock;
            unsafe {
                SeqlockBlock::write_snapshot(block_ptr, snapshot);
            }
        }
    }

    impl Drop for SharedMemoryMapping {
        fn drop(&mut self) {
            if !self.view.Value.is_null() {
                let _ = unsafe { UnmapViewOfFile(self.view) };
            }
            if !self.handle.is_invalid() && self.handle != INVALID_HANDLE_VALUE {
                let _ = unsafe { CloseHandle(self.handle) };
            }
        }
    }
}
