use std::ptr::addr_of_mut;
use std::sync::{Arc, Mutex};

use crate::domain::error::EqWinResult;
use crate::domain::models::DspStateDto;
use crate::ipc::layout::{
    DspParametersSnapshot, SeqlockBlock, SharedMemoryLayout, TelemetryRingLayout,
    TelemetrySnapshot, EQWIN_GLOBAL_SHM_NAME, EQWIN_LOCAL_SHM_NAME,
};

/// Decorator implementing `DspBridge` that forwards every state update to an additional
/// real-time listener (such as `WasapiPassthroughEngine`) alongside the primary IPC bridge.
pub struct FanoutDspBridge {
    primary: Arc<dyn DspBridge>,
    on_publish: Arc<dyn Fn(&DspStateDto) + Send + Sync>,
}

impl FanoutDspBridge {
    pub fn new<F>(primary: Arc<dyn DspBridge>, on_publish: F) -> Self
    where
        F: Fn(&DspStateDto) + Send + Sync + 'static,
    {
        Self {
            primary,
            on_publish: Arc::new(on_publish),
        }
    }
}

impl DspBridge for FanoutDspBridge {
    fn publish_state(&self, state: &DspStateDto) -> EqWinResult<()> {
        (self.on_publish)(state);
        self.primary.publish_state(state)
    }

    fn is_connected(&self) -> bool {
        self.primary.is_connected()
    }

    fn shared_memory_mode(&self) -> &'static str {
        self.primary.shared_memory_mode()
    }

    fn read_telemetry_samples(&self, out: &mut [f32]) -> Option<TelemetrySnapshot> {
        self.primary.read_telemetry_samples(out)
    }

    fn peek_telemetry_meta(&self) -> Option<TelemetrySnapshot> {
        self.primary.peek_telemetry_meta()
    }
}

/// Active transport backing the shared memory IPC bridge.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SharedMemoryMode {
    Global,
    Local,
    Memory,
}

impl SharedMemoryMode {
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Global => "global",
            Self::Local => "local",
            Self::Memory => "memory",
        }
    }
}

/// Interface for publishing real-time DSP snapshots and reading APO telemetry.
pub trait DspBridge: Send + Sync {
    /// Translates and publishes the current DSP state via lock-free IPC.
    fn publish_state(&self, state: &DspStateDto) -> EqWinResult<()>;

    /// Reports whether the underlying shared memory channel is mapped.
    fn is_connected(&self) -> bool;

    /// Returns the active shared memory mode (`"global"`, `"local"`, or `"memory"`).
    fn shared_memory_mode(&self) -> &'static str;

    /// Lock-free pop of mono audio telemetry samples written by `audiodg.exe`.
    fn read_telemetry_samples(&self, out: &mut [f32]) -> Option<TelemetrySnapshot>;

    /// Non-destructive peek at telemetry ring metadata (heartbeat, sample rate, peaks).
    fn peek_telemetry_meta(&self) -> Option<TelemetrySnapshot>;
}

/// Safe in-memory unified layout implementation used in unit tests and fallback mode.
pub struct InMemoryDspBridge {
    inner: Mutex<InMemoryInner>,
}

struct InMemoryInner {
    layout: Box<SharedMemoryLayout>,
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
                layout: Box::new(SharedMemoryLayout::default()),
                publish_count: 0,
            }),
        }
    }

    /// Reads the latest parameter snapshot back through the seqlock protocol.
    pub fn latest_snapshot(&self) -> Option<DspParametersSnapshot> {
        let guard = self.inner.lock().ok()?;
        let ptr: *const SeqlockBlock = &guard.layout.parameters;
        unsafe { SeqlockBlock::try_read_snapshot(ptr, 4) }.map(|(snapshot, _)| snapshot)
    }

    /// Injects synthetic telemetry samples into the SPSC ring buffer (for unit tests).
    pub fn push_test_telemetry(
        &self,
        samples: &[f32],
        sample_rate_hz: u32,
        peak_left: f32,
        peak_right: f32,
    ) -> usize {
        let Ok(mut guard) = self.inner.lock() else {
            return 0;
        };
        let ptr: *mut TelemetryRingLayout = &mut guard.layout.telemetry;
        unsafe {
            TelemetryRingLayout::push_samples(ptr, samples, sample_rate_hz, peak_left, peak_right)
        }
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
        let ptr: *mut SeqlockBlock = &mut guard.layout.parameters;
        unsafe { SeqlockBlock::write_snapshot(ptr, &snapshot) };
        guard.publish_count += 1;
        Ok(())
    }

    fn is_connected(&self) -> bool {
        true
    }

    fn shared_memory_mode(&self) -> &'static str {
        SharedMemoryMode::Memory.as_str()
    }

    fn read_telemetry_samples(&self, out: &mut [f32]) -> Option<TelemetrySnapshot> {
        let mut guard = self.inner.lock().ok()?;
        let ptr: *mut TelemetryRingLayout = &mut guard.layout.telemetry;
        let snap = unsafe { TelemetryRingLayout::pop_samples(ptr, out) };
        Some(snap)
    }

    fn peek_telemetry_meta(&self) -> Option<TelemetrySnapshot> {
        let guard = self.inner.lock().ok()?;
        let ptr: *const TelemetryRingLayout = &guard.layout.telemetry;
        Some(unsafe { TelemetryRingLayout::peek_meta(ptr) })
    }
}

/// Production Windows shared memory bridge mapping `SharedMemoryLayout` (9536 bytes).
/// Prefers `Global\eqWinMusic_Shared_v1` (created by `audiodg.exe`), falling back to
/// `Local\eqWinMusic_Shared_v1`, and finally safe in-memory mode.
pub struct SharedMemoryDspBridge {
    global_name: String,
    local_name: String,
    #[cfg(windows)]
    state: Mutex<WinBridgeState>,
    #[cfg(not(windows))]
    fallback: InMemoryDspBridge,
}

#[cfg(windows)]
struct WinBridgeState {
    mapping: Option<win_shm::SharedMemoryMapping>,
    mode: SharedMemoryMode,
    fallback: Box<SharedMemoryLayout>,
}

impl SharedMemoryDspBridge {
    /// Creates a bridge using the standard `Global\eqWinMusic_Shared_v1` / `Local\eqWinMusic_Shared_v1` names.
    pub fn new_default() -> Self {
        Self::with_names(EQWIN_GLOBAL_SHM_NAME, EQWIN_LOCAL_SHM_NAME)
    }

    /// Creates a bridge with explicit global and local Windows mapping object names.
    pub fn with_names(global_name: impl Into<String>, local_name: impl Into<String>) -> Self {
        let global_name = global_name.into();
        let local_name = local_name.into();

        #[cfg(windows)]
        {
            let (mapping, mode) = connect_best_mapping(&global_name, &local_name);
            Self {
                global_name,
                local_name,
                state: Mutex::new(WinBridgeState {
                    mapping,
                    mode,
                    fallback: Box::new(SharedMemoryLayout::default()),
                }),
            }
        }

        #[cfg(not(windows))]
        {
            Self {
                global_name,
                local_name,
                fallback: InMemoryDspBridge::new(),
            }
        }
    }

    pub fn global_name(&self) -> &str {
        &self.global_name
    }

    pub fn local_name(&self) -> &str {
        &self.local_name
    }
}

#[cfg(windows)]
fn connect_best_mapping(
    global_name: &str,
    local_name: &str,
) -> (Option<win_shm::SharedMemoryMapping>, SharedMemoryMode) {
    if let Ok(global_map) = win_shm::SharedMemoryMapping::open_existing(global_name) {
        return (Some(global_map), SharedMemoryMode::Global);
    }
    if let Ok(local_map) = win_shm::SharedMemoryMapping::create_or_open(local_name) {
        return (Some(local_map), SharedMemoryMode::Local);
    }
    (None, SharedMemoryMode::Memory)
}

#[cfg(windows)]
impl DspBridge for SharedMemoryDspBridge {
    fn publish_state(&self, state: &DspStateDto) -> EqWinResult<()> {
        let snapshot = DspParametersSnapshot::from(state);
        let mut guard = self.state.lock().map_err(|_| {
            crate::domain::error::EqWinError::IpcError("Shared memory lock poisoned".to_string())
        })?;

        // Opportunistically promote to Global mapping once audiodg.exe creates it.
        if guard.mode != SharedMemoryMode::Global {
            if let Ok(global_map) = win_shm::SharedMemoryMapping::open_existing(&self.global_name) {
                guard.mapping = Some(global_map);
                guard.mode = SharedMemoryMode::Global;
            }
        }

        if let Some(mapping) = guard.mapping.as_mut() {
            mapping.write_snapshot(&snapshot);
        } else {
            let ptr: *mut SeqlockBlock = addr_of_mut!(guard.fallback.parameters);
            unsafe { SeqlockBlock::write_snapshot(ptr, &snapshot) };
        }

        Ok(())
    }

    fn is_connected(&self) -> bool {
        self.state
            .lock()
            .map(|guard| guard.mapping.is_some())
            .unwrap_or(false)
    }

    fn shared_memory_mode(&self) -> &'static str {
        self.state
            .lock()
            .map(|guard| guard.mode.as_str())
            .unwrap_or(SharedMemoryMode::Memory.as_str())
    }

    fn read_telemetry_samples(&self, out: &mut [f32]) -> Option<TelemetrySnapshot> {
        let mut guard = self.state.lock().ok()?;

        if guard.mode != SharedMemoryMode::Global {
            if let Ok(global_map) = win_shm::SharedMemoryMapping::open_existing(&self.global_name) {
                guard.mapping = Some(global_map);
                guard.mode = SharedMemoryMode::Global;
            }
        }

        if let Some(mapping) = guard.mapping.as_mut() {
            Some(mapping.pop_telemetry(out))
        } else {
            let ptr: *mut TelemetryRingLayout = addr_of_mut!(guard.fallback.telemetry);
            Some(unsafe { TelemetryRingLayout::pop_samples(ptr, out) })
        }
    }

    fn peek_telemetry_meta(&self) -> Option<TelemetrySnapshot> {
        let guard = self.state.lock().ok()?;
        if let Some(mapping) = guard.mapping.as_ref() {
            Some(mapping.peek_telemetry_meta())
        } else {
            let ptr: *const TelemetryRingLayout = &guard.fallback.telemetry;
            Some(unsafe { TelemetryRingLayout::peek_meta(ptr) })
        }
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

    fn shared_memory_mode(&self) -> &'static str {
        self.fallback.shared_memory_mode()
    }

    fn read_telemetry_samples(&self, out: &mut [f32]) -> Option<TelemetrySnapshot> {
        self.fallback.read_telemetry_samples(out)
    }

    fn peek_telemetry_meta(&self) -> Option<TelemetrySnapshot> {
        self.fallback.peek_telemetry_meta()
    }
}

#[cfg(windows)]
mod win_shm {
    use std::ffi::OsStr;
    use std::mem::size_of;
    use std::os::windows::ffi::OsStrExt;
    use std::ptr::{addr_of, addr_of_mut};

    use windows::core::PCWSTR;
    use windows::Win32::Foundation::{CloseHandle, HANDLE, INVALID_HANDLE_VALUE};
    use windows::Win32::System::Memory::{
        CreateFileMappingW, MapViewOfFile, OpenFileMappingW, UnmapViewOfFile, FILE_MAP_ALL_ACCESS,
        MEMORY_MAPPED_VIEW_ADDRESS, PAGE_READWRITE,
    };

    use crate::domain::error::{EqWinError, EqWinResult};
    use crate::ipc::layout::{
        DspParametersSnapshot, SeqlockBlock, SharedMemoryLayout, TelemetryRingLayout,
        TelemetrySnapshot,
    };

    /// RAII wrapper around a Windows file mapping and mapped `SharedMemoryLayout` view.
    pub struct SharedMemoryMapping {
        handle: HANDLE,
        view: MEMORY_MAPPED_VIEW_ADDRESS,
    }

    // SAFETY: Access to the mapped view is serialized by the outer Mutex in SharedMemoryDspBridge,
    // and cross-process synchronization with audiodg.exe uses atomic seqlock and SPSC fences.
    unsafe impl Send for SharedMemoryMapping {}

    impl SharedMemoryMapping {
        pub fn open_existing(name: &str) -> EqWinResult<Self> {
            let wide_name = to_wide_null(name);
            let handle =
                unsafe { OpenFileMappingW(FILE_MAP_ALL_ACCESS.0, false, PCWSTR(wide_name.as_ptr())) }
                    .map_err(|err| {
                        EqWinError::IpcError(format!("OpenFileMappingW('{name}') failed: {err}"))
                    })?;

            Self::map_handle(name, handle)
        }

        pub fn create_or_open(name: &str) -> EqWinResult<Self> {
            let wide_name = to_wide_null(name);
            let total_bytes = size_of::<SharedMemoryLayout>();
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

            Self::map_handle(name, handle)
        }

        fn map_handle(name: &str, handle: HANDLE) -> EqWinResult<Self> {
            let total_bytes = size_of::<SharedMemoryLayout>();
            let view = unsafe { MapViewOfFile(handle, FILE_MAP_ALL_ACCESS, 0, 0, total_bytes) };
            if view.Value.is_null() {
                let _ = unsafe { CloseHandle(handle) };
                return Err(EqWinError::IpcError(format!(
                    "MapViewOfFile('{name}') returned null view"
                )));
            }
            Ok(Self { handle, view })
        }

        fn layout_ptr_mut(&mut self) -> *mut SharedMemoryLayout {
            self.view.Value as *mut SharedMemoryLayout
        }

        fn layout_ptr(&self) -> *const SharedMemoryLayout {
            self.view.Value as *const SharedMemoryLayout
        }

        pub fn write_snapshot(&mut self, snapshot: &DspParametersSnapshot) {
            let layout = self.layout_ptr_mut();
            unsafe {
                let block_ptr = addr_of_mut!((*layout).parameters);
                SeqlockBlock::write_snapshot(block_ptr, snapshot);
            }
        }

        pub fn pop_telemetry(&mut self, out: &mut [f32]) -> TelemetrySnapshot {
            let layout = self.layout_ptr_mut();
            unsafe {
                let ring_ptr = addr_of_mut!((*layout).telemetry);
                TelemetryRingLayout::pop_samples(ring_ptr, out)
            }
        }

        pub fn peek_telemetry_meta(&self) -> TelemetrySnapshot {
            let layout = self.layout_ptr();
            unsafe {
                let ring_ptr = addr_of!((*layout).telemetry);
                TelemetryRingLayout::peek_meta(ring_ptr)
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

    fn to_wide_null(value: &str) -> Vec<u16> {
        OsStr::new(value)
            .encode_wide()
            .chain(std::iter::once(0))
            .collect()
    }
}
