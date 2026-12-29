use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, Ordering};
use std::sync::{mpsc, Arc, Mutex, RwLock};
use std::thread::{self, JoinHandle};
use std::time::Instant;

use crate::audio::capture_provider::{is_virtual_cable_render_name, CaptureDeviceProvider};
use crate::audio::device_provider::AudioDeviceProvider;
use crate::audio::policy_config::DefaultEndpointPolicy;
use crate::audio::spectrum_service::LiveSpectrumService;
use crate::domain::error::{EqWinError, EqWinResult};
use crate::domain::models::{
    AudioDeviceDto, CaptureDeviceDto, DspStateDto, EngineStatusDto, DEFAULT_SILENT_DBFS,
};

/// Tauri event emitted whenever pass-through routing, idle standby, or reconnect status changes.
pub const ENGINE_STATUS_CHANGED_EVENT: &str = "eqwin://engine-status-changed";

const POLICY_SUPPRESSION_WINDOW_MS: u64 = 800;

type StatusEmitterFn = Arc<dyn Fn(EngineStatusDto) + Send + Sync>;

struct ActiveWorker {
    running: Arc<AtomicBool>,
    join_handle: Option<JoinHandle<()>>,
}

impl ActiveWorker {
    fn stop_and_join(&mut self) {
        self.running.store(false, Ordering::Release);
        if let Some(handle) = self.join_handle.take() {
            let _ = handle.join();
        }
    }
}

/// Real-time eqMac-style WASAPI pass-through engine:
/// `Virtual Cable Capture -> RealtimeDspEngine -> Physical Render Endpoint (e.g. HT-S40R)`.
///
/// Manages automatic Windows default endpoint switching (preserving `eCommunications`),
/// Bluetooth idle-silence standby, sleep/wake auto-reconnect, and guaranteed exit restoration.
pub struct WasapiPassthroughEngine {
    device_provider: Arc<dyn AudioDeviceProvider>,
    capture_provider: Arc<dyn CaptureDeviceProvider>,
    spectrum_service: Arc<LiveSpectrumService>,
    endpoint_policy: Arc<dyn DefaultEndpointPolicy>,
    desired_dsp_state: Arc<RwLock<DspStateDto>>,
    dsp_state_version: Arc<AtomicU64>,
    master_volume_bits: Arc<AtomicU32>,
    low_latency_mode: Arc<AtomicBool>,
    latency_ms_bits: Arc<AtomicU32>,
    limiter_gr_bits: Arc<AtomicU32>,
    epicenter_gr_bits: Arc<AtomicU32>,
    input_rms_dbfs_bits: Arc<AtomicU32>,
    input_leveler_gain_bits: Arc<AtomicU32>,
    idle_standby: Arc<AtomicBool>,
    status: Arc<RwLock<EngineStatusDto>>,
    last_physical_render_id: Arc<RwLock<Option<String>>>,
    status_emitter: Arc<RwLock<Option<StatusEmitterFn>>>,
    monotonic_epoch: Instant,
    suppress_default_change_until_ms: AtomicU64,
    worker: Mutex<Option<ActiveWorker>>,
}

impl WasapiPassthroughEngine {
    pub fn new(
        device_provider: Arc<dyn AudioDeviceProvider>,
        capture_provider: Arc<dyn CaptureDeviceProvider>,
        spectrum_service: Arc<LiveSpectrumService>,
        endpoint_policy: Arc<dyn DefaultEndpointPolicy>,
    ) -> Self {
        Self {
            device_provider,
            capture_provider,
            spectrum_service,
            endpoint_policy,
            desired_dsp_state: Arc::new(RwLock::new(DspStateDto::default())),
            dsp_state_version: Arc::new(AtomicU64::new(1)),
            master_volume_bits: Arc::new(AtomicU32::new(0.8f32.to_bits())),
            low_latency_mode: Arc::new(AtomicBool::new(false)),
            latency_ms_bits: Arc::new(AtomicU32::new(0.0f32.to_bits())),
            limiter_gr_bits: Arc::new(AtomicU32::new(0.0f32.to_bits())),
            epicenter_gr_bits: Arc::new(AtomicU32::new(0.0f32.to_bits())),
            input_rms_dbfs_bits: Arc::new(AtomicU32::new(DEFAULT_SILENT_DBFS.to_bits())),
            input_leveler_gain_bits: Arc::new(AtomicU32::new(0.0f32.to_bits())),
            idle_standby: Arc::new(AtomicBool::new(false)),
            status: Arc::new(RwLock::new(EngineStatusDto::default())),
            last_physical_render_id: Arc::new(RwLock::new(None)),
            status_emitter: Arc::new(RwLock::new(None)),
            monotonic_epoch: Instant::now(),
            suppress_default_change_until_ms: AtomicU64::new(0),
            worker: Mutex::new(None),
        }
    }

    /// Attaches a status event publisher (typically emitting `"eqwin://engine-status-changed"`).
    pub fn attach_status_emitter<F>(&self, emitter: F)
    where
        F: Fn(EngineStatusDto) + Send + Sync + 'static,
    {
        if let Ok(mut guard) = self.status_emitter.write() {
            *guard = Some(Arc::new(emitter));
        }
    }

    /// Returns `true` during the short window after eqWinMusic itself changed the Windows default
    /// playback endpoint, preventing feedback loops in `WasapiDeviceWatcher`.
    pub fn is_policy_switch_suppressed(&self) -> bool {
        let now_ms = self.monotonic_epoch.elapsed().as_millis() as u64;
        now_ms < self.suppress_default_change_until_ms.load(Ordering::Acquire)
    }

    fn suppress_policy_notifications(&self, duration_ms: u64) {
        let now_ms = self.monotonic_epoch.elapsed().as_millis() as u64;
        self.suppress_default_change_until_ms
            .store(now_ms.saturating_add(duration_ms), Ordering::Release);
    }

    /// Updates the live DSP parameters consumed lock-free by the high-priority audio thread.
    pub fn update_dsp_state(&self, state: &DspStateDto) {
        if let Ok(mut guard) = self.desired_dsp_state.write() {
            *guard = state.sanitized();
            self.dsp_state_version.fetch_add(1, Ordering::Release);
        }
    }

    /// Updates the live Windows master volume (`0.0..=1.0`) consumed lock-free by `AutoLoudnessStage`.
    pub fn update_master_volume(&self, volume: f32) {
        let safe = if volume.is_finite() {
            volume.clamp(0.0, 1.0)
        } else {
            0.8
        };
        self.master_volume_bits
            .store(safe.to_bits(), Ordering::Relaxed);
    }

    /// Toggles Low-Latency Mode (6 ms WASAPI buffer / 2 ms poll vs standard 20 ms / 4 ms),
    /// hot-restarting the active audio stream when currently running.
    pub fn set_low_latency_mode(&self, enabled: bool) -> EqWinResult<EngineStatusDto> {
        self.low_latency_mode.store(enabled, Ordering::Release);

        let (is_active, capture_id, render_id) = self
            .status
            .read()
            .map(|s| {
                (
                    s.active,
                    s.capture_device_id.clone(),
                    s.render_device_id.clone(),
                )
            })
            .unwrap_or((false, None, None));

        if is_active {
            return self.start(capture_id, render_id);
        }

        if let Ok(mut guard) = self.status.write() {
            guard.low_latency_mode = enabled;
            guard.latency_ms = 0.0;
        }
        let snapshot = self.status();
        self.emit_status(snapshot.clone());
        Ok(snapshot)
    }

    /// Returns a live snapshot of engine routing, sample rate, limiter gain reduction, idle standby, and errors.
    pub fn status(&self) -> EngineStatusDto {
        let mut dto = self
            .status
            .read()
            .map(|guard| guard.clone())
            .unwrap_or_default();
        dto.limiter_gain_reduction_db = if dto.active {
            f32::from_bits(self.limiter_gr_bits.load(Ordering::Relaxed))
        } else {
            0.0
        };
        dto.epicenter_gr_db = if dto.active {
            f32::from_bits(self.epicenter_gr_bits.load(Ordering::Relaxed))
        } else {
            0.0
        };
        dto.input_rms_dbfs = if dto.active {
            f32::from_bits(self.input_rms_dbfs_bits.load(Ordering::Relaxed))
        } else {
            DEFAULT_SILENT_DBFS
        };
        dto.input_leveler_gain_db = if dto.active {
            f32::from_bits(self.input_leveler_gain_bits.load(Ordering::Relaxed))
        } else {
            0.0
        };
        dto.idle_standby = if dto.active {
            self.idle_standby.load(Ordering::Acquire)
        } else {
            false
        };
        dto.low_latency_mode = self.low_latency_mode.load(Ordering::Acquire);
        dto.latency_ms = if dto.active {
            let measured = f32::from_bits(self.latency_ms_bits.load(Ordering::Relaxed));
            if measured > 0.0 {
                measured
            } else if dto.low_latency_mode {
                12.0
            } else {
                60.0
            }
        } else {
            0.0
        };
        dto
    }

    /// Starts real-time pass-through from a virtual cable capture endpoint to a physical output
    /// and automatically switches Windows default playback (`eConsole` + `eMultimedia`) to the virtual cable.
    pub fn start(
        &self,
        capture_device_id: Option<String>,
        render_device_id: Option<String>,
    ) -> EqWinResult<EngineStatusDto> {
        self.stop_worker_only();

        let capture_dev = self.resolve_capture_device(capture_device_id.as_deref())?;
        let render_dev = self.resolve_render_device(render_device_id.as_deref())?;
        let capture_is_virtual = capture_dev.is_virtual_cable;
        let render_id_for_policy = render_dev.id.clone();

        // Critical acoustic feedback safety guard: never render back into VB-Audio / CABLE Input!
        if is_virtual_cable_render_name(&render_dev.name) {
            let msg = format!(
                "Refused to render into virtual cable '{}' to prevent acoustic feedback loop",
                render_dev.name
            );
            self.record_error(&msg);
            return Err(EqWinError::Validation(msg));
        }

        let running = Arc::new(AtomicBool::new(true));
        let run_flag = Arc::clone(&running);
        let dsp_state = Arc::clone(&self.desired_dsp_state);
        let dsp_version = Arc::clone(&self.dsp_state_version);
        let master_vol = Arc::clone(&self.master_volume_bits);
        let low_latency = self.low_latency_mode.load(Ordering::Acquire);
        let latency_bits = Arc::clone(&self.latency_ms_bits);
        let limiter_gr = Arc::clone(&self.limiter_gr_bits);
        let epicenter_gr = Arc::clone(&self.epicenter_gr_bits);
        let input_rms = Arc::clone(&self.input_rms_dbfs_bits);
        let input_gain = Arc::clone(&self.input_leveler_gain_bits);
        let idle_flag = Arc::clone(&self.idle_standby);
        let status_ref = Arc::clone(&self.status);
        let last_phys_ref = Arc::clone(&self.last_physical_render_id);
        let emitter_ref = Arc::clone(&self.status_emitter);
        let spectrum_ref = Arc::clone(&self.spectrum_service);
        let device_provider_ref = Arc::clone(&self.device_provider);

        let cap_clone = capture_dev.clone();
        let ren_clone = render_dev.clone();

        let (init_tx, init_rx) = mpsc::sync_channel::<EqWinResult<(u32, f32)>>(1);

        let join_handle = thread::Builder::new()
            .name("eqwin-wasapi-passthrough".to_string())
            .spawn(move || {
                #[cfg(windows)]
                win_passthrough::run_audio_thread(
                    cap_clone,
                    ren_clone,
                    device_provider_ref,
                    run_flag,
                    dsp_state,
                    dsp_version,
                    master_vol,
                    low_latency,
                    latency_bits,
                    limiter_gr,
                    epicenter_gr,
                    input_rms,
                    input_gain,
                    idle_flag,
                    status_ref,
                    last_phys_ref,
                    emitter_ref,
                    spectrum_ref,
                    init_tx,
                );

                #[cfg(not(windows))]
                {
                    let _ = (
                        cap_clone,
                        ren_clone,
                        device_provider_ref,
                        run_flag,
                        dsp_state,
                        dsp_version,
                        master_vol,
                        low_latency,
                        latency_bits,
                        limiter_gr,
                        epicenter_gr,
                        input_rms,
                        input_gain,
                        idle_flag,
                        status_ref,
                        last_phys_ref,
                        emitter_ref,
                        spectrum_ref,
                    );
                    let _ = init_tx.send(Err(EqWinError::AudioBackend(
                        "WASAPI pass-through is only available on Windows".to_string(),
                    )));
                }
            })
            .map_err(|err| {
                EqWinError::AudioBackend(format!("Failed to spawn audio thread: {err}"))
            })?;

        match init_rx.recv() {
            Ok(Ok((sample_rate_hz, latency_ms))) => {
                if let Ok(mut phys_guard) = self.last_physical_render_id.write() {
                    *phys_guard = Some(render_dev.id.clone());
                }
                self.idle_standby.store(false, Ordering::Release);
                self.latency_ms_bits
                    .store(latency_ms.to_bits(), Ordering::Relaxed);

                let active_status = EngineStatusDto {
                    active: true,
                    mode: "passthrough".to_string(),
                    capture_device_id: Some(capture_dev.id),
                    capture_device_name: Some(capture_dev.name),
                    render_device_id: Some(render_dev.id),
                    render_device_name: Some(render_dev.name),
                    sample_rate_hz,
                    limiter_gain_reduction_db: 0.0,
                    epicenter_gr_db: 0.0,
                    input_rms_dbfs: DEFAULT_SILENT_DBFS,
                    input_leveler_gain_db: 0.0,
                    idle_standby: false,
                    low_latency_mode: low_latency,
                    latency_ms,
                    last_error: None,
                };
                if let Ok(mut guard) = self.status.write() {
                    *guard = active_status.clone();
                }
                if let Ok(mut worker_guard) = self.worker.lock() {
                    *worker_guard = Some(ActiveWorker {
                        running,
                        join_handle: Some(join_handle),
                    });
                }

                // Route Windows default playback into the virtual cable ONLY when capturing from
                // the virtual cable; when capturing from an external hardware interface/mixer,
                // keep Windows default playback on the physical speakers.
                if capture_is_virtual {
                    self.switch_windows_default_to_virtual_cable();
                } else {
                    self.suppress_policy_notifications(POLICY_SUPPRESSION_WINDOW_MS);
                    let _ = self
                        .endpoint_policy
                        .set_default_playback_device(&render_id_for_policy);
                }
                self.emit_status(active_status.clone());
                Ok(active_status)
            }
            Ok(Err(err)) => {
                running.store(false, Ordering::Release);
                let _ = join_handle.join();
                self.record_error(&err.to_string());
                Err(err)
            }
            Err(_) => {
                running.store(false, Ordering::Release);
                let _ = join_handle.join();
                let err = EqWinError::AudioBackend(
                    "Audio worker terminated before initialization completed".to_string(),
                );
                self.record_error(&err.to_string());
                Err(err)
            }
        }
    }

    /// Hot-switches the active physical output render endpoint while preserving the virtual cable
    /// capture stream and Windows default routing.
    pub fn switch_render_device(&self, render_device_id: &str) -> EqWinResult<EngineStatusDto> {
        let target = self.resolve_render_device(Some(render_device_id))?;
        if is_virtual_cable_render_name(&target.name) {
            return Err(EqWinError::Validation(format!(
                "Refused to switch render output to virtual cable '{}'",
                target.name
            )));
        }

        let current_capture_id = self
            .status
            .read()
            .ok()
            .and_then(|s| s.capture_device_id.clone());

        self.start(current_capture_id, Some(target.id))
    }

    /// Emergency non-blocking restoration invoked from the process panic hook so a catastrophic
    /// crash can never leave Windows default playback stranded on the virtual cable.
    pub fn restore_physical_speakers_emergency(&self) {
        if let Ok(worker_guard) = self.worker.try_lock() {
            if let Some(worker) = worker_guard.as_ref() {
                worker.running.store(false, Ordering::Release);
            }
        }
        let phys_id = self
            .last_physical_render_id
            .try_read()
            .ok()
            .and_then(|guard| guard.clone());
        if let Some(id) = phys_id {
            let _ = self.endpoint_policy.set_default_playback_device(&id);
        }
    }

    /// Stops the real-time pass-through worker cleanly AND restores the last active physical
    /// speaker/headphone endpoint as Windows default (`eConsole` + `eMultimedia`).
    pub fn stop(&self) -> EngineStatusDto {
        self.stop_worker_only();

        let physical_to_restore = self
            .last_physical_render_id
            .write()
            .ok()
            .and_then(|mut guard| guard.take());

        if let Some(phys_id) = physical_to_restore {
            self.suppress_policy_notifications(POLICY_SUPPRESSION_WINDOW_MS);
            let _ = self.endpoint_policy.set_default_playback_device(&phys_id);
        }

        let mut standby = EngineStatusDto::default();
        standby.low_latency_mode = self.low_latency_mode.load(Ordering::Acquire);
        if let Ok(mut status_guard) = self.status.write() {
            *status_guard = standby.clone();
        }
        self.emit_status(standby.clone());
        standby
    }

    /// Auto-starts pass-through if BOTH a virtual cable capture endpoint and a physical output exist,
    /// preferring `preferred_render_id` when still active and physical.
    pub fn try_autostart_with_preferred(&self, preferred_render_id: Option<&str>) {
        let has_virtual = self
            .capture_provider
            .list_capture_devices()
            .map(|devs| devs.iter().any(|d| d.is_virtual_cable))
            .unwrap_or(false);
        if !has_virtual {
            return;
        }

        let Ok(outputs) = self.device_provider.list_output_devices() else {
            return;
        };

        let physical_outputs: Vec<&AudioDeviceDto> = outputs
            .iter()
            .filter(|d| !is_virtual_cable_render_name(&d.name))
            .collect();
        if physical_outputs.is_empty() {
            return;
        }

        let chosen_render_id = preferred_render_id
            .filter(|id| !id.trim().is_empty())
            .and_then(|pref| physical_outputs.iter().find(|d| d.id == pref))
            .map(|d| d.id.clone());

        if let Err(err) = self.start(None, chosen_render_id) {
            self.record_error(&err.to_string());
        }
    }

    /// Convenience wrapper delegating to `try_autostart_with_preferred(None)`.
    pub fn try_autostart(&self) {
        self.try_autostart_with_preferred(None);
    }

    fn stop_worker_only(&self) {
        if let Ok(mut worker_guard) = self.worker.lock() {
            if let Some(mut worker) = worker_guard.take() {
                worker.stop_and_join();
            }
        }
        self.limiter_gr_bits
            .store(0.0f32.to_bits(), Ordering::Relaxed);
        self.epicenter_gr_bits
            .store(0.0f32.to_bits(), Ordering::Relaxed);
        self.input_rms_dbfs_bits
            .store(DEFAULT_SILENT_DBFS.to_bits(), Ordering::Relaxed);
        self.input_leveler_gain_bits
            .store(0.0f32.to_bits(), Ordering::Relaxed);
        self.latency_ms_bits
            .store(0.0f32.to_bits(), Ordering::Relaxed);
        self.idle_standby.store(false, Ordering::Release);
    }

    fn switch_windows_default_to_virtual_cable(&self) {
        let Ok(outputs) = self.device_provider.list_output_devices() else {
            return;
        };
        if let Some(virtual_render) = outputs
            .into_iter()
            .find(|d| is_virtual_cable_render_name(&d.name))
        {
            self.suppress_policy_notifications(POLICY_SUPPRESSION_WINDOW_MS);
            let _ = self
                .endpoint_policy
                .set_default_playback_device(&virtual_render.id);
        }
    }

    fn resolve_capture_device(
        &self,
        requested_id: Option<&str>,
    ) -> EqWinResult<CaptureDeviceDto> {
        let devices = self.capture_provider.list_capture_devices()?;
        if let Some(id) = requested_id.filter(|s| !s.trim().is_empty()) {
            return devices.into_iter().find(|d| d.id == id).ok_or_else(|| {
                EqWinError::DeviceNotFound(format!("Capture device '{id}' not found"))
            });
        }

        devices
            .into_iter()
            .find(|d| d.is_virtual_cable)
            .ok_or_else(|| {
                EqWinError::DeviceNotFound(
                    "No VB-Audio / virtual cable capture device found".to_string(),
                )
            })
    }

    fn resolve_render_device(&self, requested_id: Option<&str>) -> EqWinResult<AudioDeviceDto> {
        let devices = self.device_provider.list_output_devices()?;
        if let Some(id) = requested_id.filter(|s| !s.trim().is_empty()) {
            return devices.into_iter().find(|d| d.id == id).ok_or_else(|| {
                EqWinError::DeviceNotFound(format!("Output device '{id}' not found"))
            });
        }

        // Prefer default device if it is physical; otherwise pick the first physical output (e.g. HT-S40R)
        if let Some(def_physical) = devices
            .iter()
            .find(|d| d.is_default && !is_virtual_cable_render_name(&d.name))
        {
            return Ok(def_physical.clone());
        }

        devices
            .into_iter()
            .find(|d| !is_virtual_cable_render_name(&d.name))
            .ok_or_else(|| {
                EqWinError::DeviceNotFound(
                    "No physical audio output device found for pass-through".to_string(),
                )
            })
    }

    fn record_error(&self, message: &str) {
        let snapshot = if let Ok(mut guard) = self.status.write() {
            guard.active = false;
            guard.mode = "standby".to_string();
            guard.idle_standby = false;
            guard.last_error = Some(message.to_string());
            Some(guard.clone())
        } else {
            None
        };
        if let Some(dto) = snapshot {
            self.emit_status(dto);
        }
    }

    fn emit_status(&self, status: EngineStatusDto) {
        if let Ok(guard) = self.status_emitter.read() {
            if let Some(cb) = guard.as_ref() {
                cb(status);
            }
        }
    }
}

impl Drop for WasapiPassthroughEngine {
    fn drop(&mut self) {
        let _ = self.stop();
    }
}

#[cfg(windows)]
mod win_passthrough {
    use std::ffi::{c_void, OsStr};
    use std::os::windows::ffi::OsStrExt;
    use std::ptr::addr_of;
    use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, Ordering};
    use std::sync::{mpsc, Arc, RwLock};
    use std::thread;
    use std::time::Duration;

    use windows::core::PCWSTR;
    use windows::Win32::Media::Audio::{
        IAudioCaptureClient, IAudioClient, IAudioRenderClient, IMMDeviceEnumerator,
        MMDeviceEnumerator, AUDCLNT_BUFFERFLAGS_SILENT, AUDCLNT_SHAREMODE_SHARED, WAVEFORMATEX,
        WAVEFORMATEXTENSIBLE, WAVE_FORMAT_PCM,
    };
    use windows::Win32::Media::KernelStreaming::{
        KSDATAFORMAT_SUBTYPE_PCM, WAVE_FORMAT_EXTENSIBLE,
    };
    use windows::Win32::Media::Multimedia::{
        KSDATAFORMAT_SUBTYPE_IEEE_FLOAT, WAVE_FORMAT_IEEE_FLOAT,
    };
    use windows::Win32::System::Com::{CoCreateInstance, CoTaskMemFree, CLSCTX_ALL};
    use windows::Win32::System::Threading::{
        GetCurrentThread, SetThreadPriority, THREAD_PRIORITY_TIME_CRITICAL,
    };

    use crate::audio::capture_provider::is_virtual_cable_render_name;
    use crate::audio::com_guard::ComApartmentGuard;
    use crate::audio::device_provider::AudioDeviceProvider;
    use crate::audio::passthrough_engine::StatusEmitterFn;
    use crate::audio::spectrum_service::LiveSpectrumService;
    use crate::domain::error::{EqWinError, EqWinResult};
    use crate::domain::models::{
        AudioDeviceDto, CaptureDeviceDto, DspStateDto, EngineStatusDto, DEFAULT_SILENT_DBFS,
    };
    use crate::dsp::{CubicHermiteResampler, IdleSilenceDetector, RealtimeDspEngine, SilenceState};

    const BACKOFF_SCHEDULE_MS: [u64; 4] = [250, 500, 1_000, 2_000];

    #[derive(Debug, Clone, Copy, PartialEq, Eq)]
    pub(super) enum SampleFormat {
        Float32,
        Pcm16,
        Pcm24,
        Pcm32,
    }

    impl SampleFormat {
        #[inline]
        pub(super) const fn bytes_per_sample(self) -> usize {
            match self {
                Self::Float32 | Self::Pcm32 => 4,
                Self::Pcm24 => 3,
                Self::Pcm16 => 2,
            }
        }
    }

    struct StreamFormat {
        sample_rate: u32,
        channels: usize,
        encoding: SampleFormat,
    }

    struct ActiveStreams {
        capture_client: IAudioClient,
        capture_reader: IAudioCaptureClient,
        capture_fmt: StreamFormat,
        render_client: IAudioClient,
        render_writer: IAudioRenderClient,
        render_fmt: StreamFormat,
        render_buffer_frames: usize,
        latency_ms: f32,
    }

    impl Drop for ActiveStreams {
        fn drop(&mut self) {
            let _ = unsafe { self.capture_client.Stop() };
            let _ = unsafe { self.render_client.Stop() };
        }
    }

    #[allow(clippy::too_many_arguments)]
    pub fn run_audio_thread(
        capture_dev: CaptureDeviceDto,
        initial_render_dev: AudioDeviceDto,
        device_provider: Arc<dyn AudioDeviceProvider>,
        running: Arc<AtomicBool>,
        desired_dsp_state: Arc<RwLock<DspStateDto>>,
        dsp_state_version: Arc<AtomicU64>,
        master_volume_bits: Arc<AtomicU32>,
        low_latency: bool,
        latency_ms_bits: Arc<AtomicU32>,
        limiter_gr_bits: Arc<AtomicU32>,
        epicenter_gr_bits: Arc<AtomicU32>,
        input_rms_dbfs_bits: Arc<AtomicU32>,
        input_leveler_gain_bits: Arc<AtomicU32>,
        idle_standby_flag: Arc<AtomicBool>,
        status_ref: Arc<RwLock<EngineStatusDto>>,
        last_phys_ref: Arc<RwLock<Option<String>>>,
        emitter_ref: Arc<RwLock<Option<StatusEmitterFn>>>,
        spectrum_service: Arc<LiveSpectrumService>,
        init_tx: mpsc::SyncSender<EqWinResult<(u32, f32)>>,
    ) {
        let _com = match ComApartmentGuard::enter() {
            Ok(guard) => guard,
            Err(err) => {
                let _ = init_tx.send(Err(err));
                return;
            }
        };

        // Elevate audio thread to TIME_CRITICAL for glitch-free Bluetooth/WASAPI streaming.
        let _ = unsafe { SetThreadPriority(GetCurrentThread(), THREAD_PRIORITY_TIME_CRITICAL) };

        let mut init_tx = Some(init_tx);
        let mut active_render_dev = initial_render_dev;
        let mut backoff_idx = 0usize;

        // Outer reconnect loop handles sleep/wake, Bluetooth power-off, and Audiosrv restarts.
        while running.load(Ordering::Acquire) {
            let is_reconnect = init_tx.is_none();

            if is_reconnect {
                if let Some(resolved) =
                    resolve_available_physical_render(&device_provider, &active_render_dev)
                {
                    active_render_dev = resolved;
                }
            }

            let streams = match open_streams(&capture_dev.id, &active_render_dev.id, low_latency) {
                Ok(s) => {
                    backoff_idx = 0;
                    latency_ms_bits.store(s.latency_ms.to_bits(), Ordering::Relaxed);
                    if let Some(tx) = init_tx.take() {
                        let _ = tx.send(Ok((s.render_fmt.sample_rate, s.latency_ms)));
                    } else {
                        publish_reconnected_status(
                            &capture_dev,
                            &active_render_dev,
                            s.render_fmt.sample_rate,
                            low_latency,
                            s.latency_ms,
                            &idle_standby_flag,
                            &status_ref,
                            &last_phys_ref,
                            &emitter_ref,
                        );
                    }
                    s
                }
                Err(err) => {
                    if let Some(tx) = init_tx.take() {
                        let _ = tx.send(Err(err));
                        return;
                    }
                    mark_stream_error(
                        &status_ref,
                        &latency_ms_bits,
                        &limiter_gr_bits,
                        &epicenter_gr_bits,
                        &input_rms_dbfs_bits,
                        &input_leveler_gain_bits,
                        &idle_standby_flag,
                        &emitter_ref,
                        err.to_string(),
                    );
                    let delay_ms = BACKOFF_SCHEDULE_MS[backoff_idx.min(BACKOFF_SCHEDULE_MS.len() - 1)];
                    backoff_idx = (backoff_idx + 1).min(BACKOFF_SCHEDULE_MS.len() - 1);
                    if !sleep_interruptible(&running, delay_ms) {
                        break;
                    }
                    continue;
                }
            };

            let stream_err = match std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                run_streaming_loop(
                    &streams,
                    &running,
                    &desired_dsp_state,
                    &dsp_state_version,
                    &master_volume_bits,
                    low_latency,
                    &limiter_gr_bits,
                    &epicenter_gr_bits,
                    &input_rms_dbfs_bits,
                    &input_leveler_gain_bits,
                    &idle_standby_flag,
                    &status_ref,
                    &emitter_ref,
                    &spectrum_service,
                )
            })) {
                Ok(res) => res,
                Err(_) => Err(EqWinError::AudioBackend(
                    "Recovered from unexpected panic in real-time audio loop; restarting stream"
                        .to_string(),
                )),
            };

            drop(streams);

            if !running.load(Ordering::Acquire) {
                break;
            }

            if let Err(err) = stream_err {
                mark_stream_error(
                    &status_ref,
                    &latency_ms_bits,
                    &limiter_gr_bits,
                    &epicenter_gr_bits,
                    &input_rms_dbfs_bits,
                    &input_leveler_gain_bits,
                    &idle_standby_flag,
                    &emitter_ref,
                    err.to_string(),
                );
                let delay_ms = BACKOFF_SCHEDULE_MS[backoff_idx.min(BACKOFF_SCHEDULE_MS.len() - 1)];
                backoff_idx = (backoff_idx + 1).min(BACKOFF_SCHEDULE_MS.len() - 1);
                if !sleep_interruptible(&running, delay_ms) {
                    break;
                }
            }
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn run_streaming_loop(
        streams: &ActiveStreams,
        running: &AtomicBool,
        desired_dsp_state: &RwLock<DspStateDto>,
        dsp_state_version: &AtomicU64,
        master_volume_bits: &AtomicU32,
        low_latency: bool,
        limiter_gr_bits: &AtomicU32,
        epicenter_gr_bits: &AtomicU32,
        input_rms_dbfs_bits: &AtomicU32,
        input_leveler_gain_bits: &AtomicU32,
        idle_standby_flag: &AtomicBool,
        status_ref: &RwLock<EngineStatusDto>,
        emitter_ref: &RwLock<Option<StatusEmitterFn>>,
        spectrum_service: &LiveSpectrumService,
    ) -> EqWinResult<()> {
        let capture_sr = streams.capture_fmt.sample_rate;
        let render_sr = streams.render_fmt.sample_rate;
        let render_ch = streams.render_fmt.channels;
        let max_block_frames = ((capture_sr.max(render_sr) as usize) / 10).clamp(4096, 38_400);

        let mut dsp_engine = RealtimeDspEngine::new();
        dsp_engine.prepare(render_sr as f64, render_ch, max_block_frames);

        let mut local_version = 0u64;
        if let Ok(state) = desired_dsp_state.read() {
            dsp_engine.apply_state(&state);
            local_version = dsp_state_version.load(Ordering::Acquire);
        }

        let mut last_master_vol_bits = master_volume_bits.load(Ordering::Relaxed);
        dsp_engine.update_master_volume(f32::from_bits(last_master_vol_bits));

        let mut resampler = CubicHermiteResampler::new(capture_sr, render_sr, render_ch);
        let mut silence_detector = IdleSilenceDetector::default_for_rate(capture_sr);
        let mut render_paused = false;

        let poll_sleep_ms: u64 = if low_latency { 2 } else { 3 };
        let wake_prefill_ms: usize = if low_latency { 6 } else { 15 };

        // Pre-allocated reusable buffers (zero heap allocations inside audio hot loop)
        let mut captured_interleaved = Vec::<f32>::with_capacity(max_block_frames * render_ch);
        let mut resampled_interleaved = Vec::<f32>::with_capacity(max_block_frames * render_ch);
        let mut mono_telemetry = Vec::<f32>::with_capacity(max_block_frames);
        let idle_tick_frames = ((capture_sr as usize * poll_sleep_ms as usize) / 1000).clamp(1, 256);
        let silent_tick_buf = vec![0.0f32; idle_tick_frames * render_ch];

        let max_padding_ms = if low_latency { 18 } else { 45 };
        let max_padding_frames = ((render_sr as usize * max_padding_ms) / 1000)
            .min(streams.render_buffer_frames.saturating_sub(128))
            .max(256);

        while running.load(Ordering::Acquire) {
            // 1. Lock-free fast check for live DSP parameter and master volume updates
            let latest_version = dsp_state_version.load(Ordering::Acquire);
            if latest_version != local_version {
                if let Ok(state) = desired_dsp_state.try_read() {
                    dsp_engine.apply_state(&state);
                    local_version = latest_version;
                }
            }
            let current_vol_bits = master_volume_bits.load(Ordering::Relaxed);
            if current_vol_bits != last_master_vol_bits {
                dsp_engine.update_master_volume(f32::from_bits(current_vol_bits));
                last_master_vol_bits = current_vol_bits;
            }

            // 2. Drain capture packets into interleaved float32 matching render channels
            captured_interleaved.clear();
            let capture_frames = drain_capture_packets(
                &streams.capture_reader,
                &streams.capture_fmt,
                render_ch,
                max_block_frames,
                &mut captured_interleaved,
            )?;

            if capture_frames == 0 {
                // Still advance silence countdown when VB-Cable produces no packets
                let state = silence_detector.observe_block(
                    &silent_tick_buf,
                    idle_tick_frames,
                    render_ch,
                );
                if state == SilenceState::IdleStandby && !render_paused {
                    enter_idle_standby(
                        streams,
                        limiter_gr_bits,
                        epicenter_gr_bits,
                        input_rms_dbfs_bits,
                        input_leveler_gain_bits,
                        idle_standby_flag,
                        status_ref,
                        emitter_ref,
                    );
                    render_paused = true;
                }
                thread::sleep(Duration::from_millis(poll_sleep_ms));
                continue;
            }

            // 3. Bluetooth battery-saving silence gate (8s silence -> stop/reset render stream)
            let silence_state =
                silence_detector.observe_block(&captured_interleaved, capture_frames, render_ch);
            if silence_state == SilenceState::IdleStandby {
                if !render_paused {
                    enter_idle_standby(
                        streams,
                        limiter_gr_bits,
                        epicenter_gr_bits,
                        input_rms_dbfs_bits,
                        input_leveler_gain_bits,
                        idle_standby_flag,
                        status_ref,
                        emitter_ref,
                    );
                    render_paused = true;
                }
                continue;
            }

            if render_paused {
                wake_from_idle_standby(
                    streams,
                    &mut dsp_engine,
                    wake_prefill_ms,
                    idle_standby_flag,
                    status_ref,
                    emitter_ref,
                )?;
                render_paused = false;
            }

            // 4. High-fidelity Cubic Hermite resampling when sample rates differ
            let (work_buf, work_frames) = if resampler.is_passthrough() {
                (&mut captured_interleaved, capture_frames)
            } else {
                let out_frames = resampler.process(
                    &captured_interleaved,
                    capture_frames,
                    &mut resampled_interleaved,
                );
                (&mut resampled_interleaved, out_frames)
            };

            if work_frames == 0 {
                continue;
            }

            // 5. Real-time OOP DSP pipeline (InputLeveler -> Preamp -> 32-band EQ -> Epicenter -> Balance -> Bass Limiter)
            dsp_engine.process_block(work_buf, work_frames, render_ch);
            limiter_gr_bits.store(
                dsp_engine.limiter_gain_reduction_db().to_bits(),
                Ordering::Relaxed,
            );
            epicenter_gr_bits.store(
                dsp_engine.epicenter_gain_reduction_db().to_bits(),
                Ordering::Relaxed,
            );
            input_rms_dbfs_bits.store(dsp_engine.input_rms_dbfs().to_bits(), Ordering::Relaxed);
            input_leveler_gain_bits.store(
                dsp_engine.input_leveler_gain_db().to_bits(),
                Ordering::Relaxed,
            );

            // 6. Non-blocking post-EQ telemetry tap into LiveSpectrumService
            mono_telemetry.clear();
            let mut peak_l = 0.0f32;
            let mut peak_r = 0.0f32;
            for frame in 0..work_frames {
                let base = frame * render_ch;
                let l = work_buf[base];
                let r = if render_ch >= 2 {
                    work_buf[base + 1]
                } else {
                    l
                };
                peak_l = peak_l.max(l.abs());
                peak_r = peak_r.max(r.abs());
                mono_telemetry.push(0.5 * (l + r));
            }
            spectrum_service.push_dsp_samples(&mono_telemetry, render_sr, peak_l, peak_r);

            // 7. Write processed frames to physical render endpoint with adaptive Bluetooth drift guard
            write_render_frames(
                &streams.render_client,
                &streams.render_writer,
                &streams.render_fmt,
                streams.render_buffer_frames,
                max_padding_frames,
                work_buf,
                work_frames,
            )?;
        }

        Ok(())
    }

    #[allow(clippy::too_many_arguments)]
    fn enter_idle_standby(
        streams: &ActiveStreams,
        limiter_gr_bits: &AtomicU32,
        epicenter_gr_bits: &AtomicU32,
        input_rms_dbfs_bits: &AtomicU32,
        input_leveler_gain_bits: &AtomicU32,
        idle_standby_flag: &AtomicBool,
        status_ref: &RwLock<EngineStatusDto>,
        emitter_ref: &RwLock<Option<StatusEmitterFn>>,
    ) {
        let _ = unsafe { streams.render_client.Stop() };
        let _ = unsafe { streams.render_client.Reset() };
        limiter_gr_bits.store(0.0f32.to_bits(), Ordering::Relaxed);
        epicenter_gr_bits.store(0.0f32.to_bits(), Ordering::Relaxed);
        input_rms_dbfs_bits.store(DEFAULT_SILENT_DBFS.to_bits(), Ordering::Relaxed);
        input_leveler_gain_bits.store(0.0f32.to_bits(), Ordering::Relaxed);
        idle_standby_flag.store(true, Ordering::Release);

        let snapshot = if let Ok(mut guard) = status_ref.write() {
            guard.idle_standby = true;
            guard.limiter_gain_reduction_db = 0.0;
            guard.epicenter_gr_db = 0.0;
            guard.input_rms_dbfs = DEFAULT_SILENT_DBFS;
            guard.input_leveler_gain_db = 0.0;
            Some(guard.clone())
        } else {
            None
        };
        if let Some(dto) = snapshot {
            notify_emitter(emitter_ref, dto);
        }
    }

    fn wake_from_idle_standby(
        streams: &ActiveStreams,
        dsp_engine: &mut RealtimeDspEngine,
        prefill_ms: usize,
        idle_standby_flag: &AtomicBool,
        status_ref: &RwLock<EngineStatusDto>,
        emitter_ref: &RwLock<Option<StatusEmitterFn>>,
    ) -> EqWinResult<()> {
        dsp_engine.reset();
        prefill_render_silence(
            &streams.render_writer,
            &streams.render_fmt,
            streams.render_buffer_frames,
            prefill_ms,
        );
        unsafe { streams.render_client.Start() }.map_err(|err| {
            EqWinError::AudioBackend(format!("Render Start after idle standby failed: {err}"))
        })?;

        idle_standby_flag.store(false, Ordering::Release);
        let snapshot = if let Ok(mut guard) = status_ref.write() {
            guard.idle_standby = false;
            Some(guard.clone())
        } else {
            None
        };
        if let Some(dto) = snapshot {
            notify_emitter(emitter_ref, dto);
        }
        Ok(())
    }

    fn resolve_available_physical_render(
        device_provider: &Arc<dyn AudioDeviceProvider>,
        current: &AudioDeviceDto,
    ) -> Option<AudioDeviceDto> {
        let devices = device_provider.list_output_devices().ok()?;
        if let Some(still_present) = devices.iter().find(|d| d.id == current.id) {
            return Some(still_present.clone());
        }
        devices
            .into_iter()
            .find(|d| !is_virtual_cable_render_name(&d.name))
    }

    #[allow(clippy::too_many_arguments)]
    fn publish_reconnected_status(
        capture_dev: &CaptureDeviceDto,
        render_dev: &AudioDeviceDto,
        sample_rate_hz: u32,
        low_latency_mode: bool,
        latency_ms: f32,
        idle_standby_flag: &AtomicBool,
        status_ref: &RwLock<EngineStatusDto>,
        last_phys_ref: &RwLock<Option<String>>,
        emitter_ref: &RwLock<Option<StatusEmitterFn>>,
    ) {
        idle_standby_flag.store(false, Ordering::Release);
        if let Ok(mut phys_guard) = last_phys_ref.write() {
            *phys_guard = Some(render_dev.id.clone());
        }
        let dto = EngineStatusDto {
            active: true,
            mode: "passthrough".to_string(),
            capture_device_id: Some(capture_dev.id.clone()),
            capture_device_name: Some(capture_dev.name.clone()),
            render_device_id: Some(render_dev.id.clone()),
            render_device_name: Some(render_dev.name.clone()),
            sample_rate_hz,
            limiter_gain_reduction_db: 0.0,
            epicenter_gr_db: 0.0,
            input_rms_dbfs: DEFAULT_SILENT_DBFS,
            input_leveler_gain_db: 0.0,
            idle_standby: false,
            low_latency_mode,
            latency_ms,
            last_error: None,
        };
        if let Ok(mut guard) = status_ref.write() {
            *guard = dto.clone();
        }
        notify_emitter(emitter_ref, dto);
    }

    fn sleep_interruptible(running: &AtomicBool, total_ms: u64) -> bool {
        let mut remaining = total_ms;
        while remaining > 0 {
            if !running.load(Ordering::Acquire) {
                return false;
            }
            let step = remaining.min(50);
            thread::sleep(Duration::from_millis(step));
            remaining -= step;
        }
        running.load(Ordering::Acquire)
    }

    pub(super) fn buffer_timings_for_mode(low_latency: bool) -> (i64, i64, usize) {
        if low_latency {
            // 10 ms capture / 12 ms render (above Windows 10 ms shared-mode period to avoid underruns)
            (100_000, 120_000, 6)
        } else {
            // Battle-tested 25 ms capture / 60 ms render / 20 ms prefill for glitch-free Bluetooth A2DP
            (250_000, 600_000, 20)
        }
    }

    fn open_streams(
        capture_id: &str,
        render_id: &str,
        low_latency: bool,
    ) -> EqWinResult<ActiveStreams> {
        let (capture_buffer_hns, render_buffer_hns, prefill_ms) =
            buffer_timings_for_mode(low_latency);

        let enumerator: IMMDeviceEnumerator =
            unsafe { CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL) }.map_err(|err| {
                EqWinError::AudioBackend(format!("MMDeviceEnumerator failed: {err}"))
            })?;

        let cap_wide = to_wide_null(capture_id);
        let ren_wide = to_wide_null(render_id);

        let cap_dev = unsafe { enumerator.GetDevice(PCWSTR(cap_wide.as_ptr())) }.map_err(|err| {
            EqWinError::DeviceNotFound(format!("Failed to open capture endpoint: {err}"))
        })?;
        let ren_dev = unsafe { enumerator.GetDevice(PCWSTR(ren_wide.as_ptr())) }.map_err(|err| {
            EqWinError::DeviceNotFound(format!("Failed to open render endpoint: {err}"))
        })?;

        let capture_client: IAudioClient =
            unsafe { cap_dev.Activate(CLSCTX_ALL, None) }.map_err(|err| {
                EqWinError::AudioBackend(format!("Capture IAudioClient activate failed: {err}"))
            })?;
        let render_client: IAudioClient =
            unsafe { ren_dev.Activate(CLSCTX_ALL, None) }.map_err(|err| {
                EqWinError::AudioBackend(format!("Render IAudioClient activate failed: {err}"))
            })?;

        let cap_fmt_ptr = unsafe { capture_client.GetMixFormat() }.map_err(|err| {
            EqWinError::AudioBackend(format!("Capture GetMixFormat failed: {err}"))
        })?;
        let capture_fmt_res = parse_stream_format(cap_fmt_ptr);
        let cap_init = if capture_fmt_res.is_ok() {
            unsafe {
                capture_client.Initialize(
                    AUDCLNT_SHAREMODE_SHARED,
                    0,
                    capture_buffer_hns,
                    0,
                    cap_fmt_ptr,
                    None,
                )
            }
        } else {
            Ok(())
        };
        unsafe { CoTaskMemFree(Some(cap_fmt_ptr as *const c_void)) };
        let capture_fmt = capture_fmt_res?;
        cap_init.map_err(|err| {
            EqWinError::AudioBackend(format!("Capture Initialize failed: {err}"))
        })?;

        let ren_fmt_ptr = unsafe { render_client.GetMixFormat() }.map_err(|err| {
            EqWinError::AudioBackend(format!("Render GetMixFormat failed: {err}"))
        })?;
        let render_fmt_res = parse_stream_format(ren_fmt_ptr);
        let ren_init = if render_fmt_res.is_ok() {
            unsafe {
                render_client.Initialize(
                    AUDCLNT_SHAREMODE_SHARED,
                    0,
                    render_buffer_hns,
                    0,
                    ren_fmt_ptr,
                    None,
                )
            }
        } else {
            Ok(())
        };
        unsafe { CoTaskMemFree(Some(ren_fmt_ptr as *const c_void)) };
        let render_fmt = render_fmt_res?;
        ren_init.map_err(|err| {
            EqWinError::AudioBackend(format!("Render Initialize failed: {err}"))
        })?;

        let render_buffer_frames = unsafe { render_client.GetBufferSize() }.map_err(|err| {
            EqWinError::AudioBackend(format!("Render GetBufferSize failed: {err}"))
        })? as usize;

        let latency_ms = if render_buffer_frames > 0 && render_fmt.sample_rate > 0 {
            (render_buffer_frames as f32 / render_fmt.sample_rate as f32) * 1000.0
        } else if low_latency {
            12.0
        } else {
            60.0
        };

        let capture_reader: IAudioCaptureClient =
            unsafe { capture_client.GetService() }.map_err(|err| {
                EqWinError::AudioBackend(format!("IAudioCaptureClient failed: {err}"))
            })?;
        let render_writer: IAudioRenderClient =
            unsafe { render_client.GetService() }.map_err(|err| {
                EqWinError::AudioBackend(format!("IAudioRenderClient failed: {err}"))
            })?;

        prefill_render_silence(&render_writer, &render_fmt, render_buffer_frames, prefill_ms);

        unsafe { capture_client.Start() }.map_err(|err| {
            EqWinError::AudioBackend(format!("Capture Start failed: {err}"))
        })?;
        unsafe { render_client.Start() }.map_err(|err| {
            let _ = unsafe { capture_client.Stop() };
            EqWinError::AudioBackend(format!("Render Start failed: {err}"))
        })?;

        Ok(ActiveStreams {
            capture_client,
            capture_reader,
            capture_fmt,
            render_client,
            render_writer,
            render_fmt,
            render_buffer_frames,
            latency_ms,
        })
    }

    fn prefill_render_silence(
        render_writer: &IAudioRenderClient,
        render_fmt: &StreamFormat,
        render_buffer_frames: usize,
        duration_ms: usize,
    ) {
        let prefill =
            ((render_fmt.sample_rate as usize * duration_ms) / 1000).min(render_buffer_frames / 2);
        if prefill == 0 {
            return;
        }
        if let Ok(ptr) = unsafe { render_writer.GetBuffer(prefill as u32) } {
            let bytes_per_sample = render_fmt.encoding.bytes_per_sample();
            unsafe {
                std::ptr::write_bytes(ptr, 0, prefill * render_fmt.channels * bytes_per_sample);
                let _ = render_writer.ReleaseBuffer(prefill as u32, 0);
            }
        }
    }

    fn drain_capture_packets(
        reader: &IAudioCaptureClient,
        cap_fmt: &StreamFormat,
        target_channels: usize,
        max_frames_per_drain: usize,
        out_interleaved: &mut Vec<f32>,
    ) -> EqWinResult<usize> {
        let mut total_frames = 0usize;

        loop {
            let packet_frames = unsafe { reader.GetNextPacketSize() }.map_err(|err| {
                EqWinError::AudioBackend(format!("Capture GetNextPacketSize failed: {err}"))
            })?;
            if packet_frames == 0 {
                break;
            }

            let mut data_ptr = std::ptr::null_mut();
            let mut frames = 0u32;
            let mut flags = 0u32;
            unsafe { reader.GetBuffer(&mut data_ptr, &mut frames, &mut flags, None, None) }
                .map_err(|err| EqWinError::AudioBackend(format!("Capture GetBuffer failed: {err}")))?;

            let count = frames as usize;
            let is_silent = (flags & (AUDCLNT_BUFFERFLAGS_SILENT.0 as u32)) != 0;

            if count > 0 && total_frames.saturating_add(count) <= max_frames_per_drain {
                if is_silent || data_ptr.is_null() {
                    out_interleaved.resize(out_interleaved.len() + count * target_channels, 0.0);
                } else {
                    let byte_len = count
                        .saturating_mul(cap_fmt.channels)
                        .saturating_mul(cap_fmt.encoding.bytes_per_sample());
                    let raw_bytes = unsafe { std::slice::from_raw_parts(data_ptr, byte_len) };
                    decode_capture_bytes_to_f32(
                        raw_bytes,
                        count,
                        cap_fmt.channels,
                        cap_fmt.encoding,
                        target_channels,
                        out_interleaved,
                    );
                }
                total_frames += count;
            }

            unsafe { reader.ReleaseBuffer(frames) }.map_err(|err| {
                EqWinError::AudioBackend(format!("Capture ReleaseBuffer failed: {err}"))
            })?;
        }

        Ok(total_frames)
    }

    fn write_render_frames(
        render_client: &IAudioClient,
        render_writer: &IAudioRenderClient,
        ren_fmt: &StreamFormat,
        buffer_frames: usize,
        max_padding_frames: usize,
        interleaved: &[f32],
        frames: usize,
    ) -> EqWinResult<()> {
        let ch = ren_fmt.channels;
        if ch == 0 || frames == 0 {
            return Ok(());
        }
        let safe_frames = frames.min(interleaved.len() / ch);
        if safe_frames == 0 {
            return Ok(());
        }

        let padding = unsafe { render_client.GetCurrentPadding() }.map_err(|err| {
            EqWinError::AudioBackend(format!("Render GetCurrentPadding failed: {err}"))
        })? as usize;

        let available = buffer_frames.saturating_sub(padding);
        if available == 0 {
            return Ok(());
        }

        let (start_frame, frames_to_write) = if padding > max_padding_frames {
            let trim = (padding - max_padding_frames).min(safe_frames.saturating_sub(1));
            let remaining = safe_frames - trim;
            (trim, remaining.min(available))
        } else {
            (0, safe_frames.min(available))
        };

        if frames_to_write == 0 {
            return Ok(());
        }

        let start_idx = start_frame.saturating_mul(ch);
        let end_idx = start_frame.saturating_add(frames_to_write).saturating_mul(ch);
        if end_idx > interleaved.len() {
            return Ok(());
        }

        let dst_ptr = unsafe { render_writer.GetBuffer(frames_to_write as u32) }.map_err(|err| {
            EqWinError::AudioBackend(format!("Render GetBuffer failed: {err}"))
        })?;

        let src_slice = &interleaved[start_idx..end_idx];
        let dst_byte_len = src_slice.len().saturating_mul(ren_fmt.encoding.bytes_per_sample());
        let dst_bytes = unsafe { std::slice::from_raw_parts_mut(dst_ptr, dst_byte_len) };
        encode_f32_to_render_bytes(src_slice, dst_bytes, ren_fmt.encoding);

        unsafe { render_writer.ReleaseBuffer(frames_to_write as u32, 0) }.map_err(|err| {
            EqWinError::AudioBackend(format!("Render ReleaseBuffer failed: {err}"))
        })
    }

    pub(super) fn decode_capture_bytes_to_f32(
        src_bytes: &[u8],
        frames: usize,
        src_ch: usize,
        encoding: SampleFormat,
        dst_ch: usize,
        out: &mut Vec<f32>,
    ) {
        if frames == 0 || src_ch == 0 || dst_ch == 0 {
            return;
        }
        let bps = encoding.bytes_per_sample();
        let frame_bytes = src_ch.saturating_mul(bps);
        let avail_frames = (src_bytes.len() / frame_bytes).min(frames);
        let mut scratch = [0.0f32; 8];
        let capped_src = src_ch.min(8);

        for f in 0..avail_frames {
            let frame_off = f * frame_bytes;
            for c in 0..capped_src {
                let off = frame_off + c * bps;
                scratch[c] = match encoding {
                    SampleFormat::Float32 => {
                        let v = f32::from_le_bytes([
                            src_bytes[off],
                            src_bytes[off + 1],
                            src_bytes[off + 2],
                            src_bytes[off + 3],
                        ]);
                        sanitize(v)
                    }
                    SampleFormat::Pcm16 => {
                        let v = i16::from_le_bytes([src_bytes[off], src_bytes[off + 1]]);
                        v as f32 * (1.0 / 32768.0)
                    }
                    SampleFormat::Pcm24 => {
                        // Sign-extend 24-bit signed little-endian integer into i32
                        let b0 = src_bytes[off] as i32;
                        let b1 = (src_bytes[off + 1] as i32) << 8;
                        let b2 = ((src_bytes[off + 2] as i8) as i32) << 16;
                        (b0 | b1 | b2) as f32 * (1.0 / 8_388_608.0)
                    }
                    SampleFormat::Pcm32 => {
                        let v = i32::from_le_bytes([
                            src_bytes[off],
                            src_bytes[off + 1],
                            src_bytes[off + 2],
                            src_bytes[off + 3],
                        ]);
                        (v as f64 / 2_147_483_648.0) as f32
                    }
                };
            }
            write_adapted_frame(&scratch[..capped_src], capped_src, dst_ch, out);
        }
    }

    #[inline]
    fn write_adapted_frame(frame: &[f32], src_ch: usize, dst_ch: usize, out: &mut Vec<f32>) {
        let l = sanitize(frame[0]);
        let r = if src_ch >= 2 { sanitize(frame[1]) } else { l };
        for c in 0..dst_ch {
            let sample = match c {
                0 => l,
                1 => r,
                idx if idx < src_ch => sanitize(frame[idx]),
                _ => 0.0,
            };
            out.push(sample);
        }
    }

    pub(super) fn encode_f32_to_render_bytes(
        src: &[f32],
        dst_bytes: &mut [u8],
        encoding: SampleFormat,
    ) {
        let bps = encoding.bytes_per_sample();
        let count = src.len().min(dst_bytes.len() / bps);
        match encoding {
            SampleFormat::Float32 => {
                for (idx, &sample) in src[..count].iter().enumerate() {
                    let bytes = sanitize(sample).to_le_bytes();
                    dst_bytes[idx * 4..idx * 4 + 4].copy_from_slice(&bytes);
                }
            }
            SampleFormat::Pcm16 => {
                for (idx, &sample) in src[..count].iter().enumerate() {
                    let clamped = sanitize(sample).clamp(-1.0, 1.0);
                    let q = (clamped * 32767.0).round() as i16;
                    dst_bytes[idx * 2..idx * 2 + 2].copy_from_slice(&q.to_le_bytes());
                }
            }
            SampleFormat::Pcm24 => {
                for (idx, &sample) in src[..count].iter().enumerate() {
                    let clamped = sanitize(sample).clamp(-1.0, 1.0);
                    let q = (clamped as f64 * 8_388_607.0).round() as i32;
                    let bytes = q.to_le_bytes();
                    dst_bytes[idx * 3] = bytes[0];
                    dst_bytes[idx * 3 + 1] = bytes[1];
                    dst_bytes[idx * 3 + 2] = bytes[2];
                }
            }
            SampleFormat::Pcm32 => {
                for (idx, &sample) in src[..count].iter().enumerate() {
                    let clamped = sanitize(sample).clamp(-1.0, 1.0);
                    let q = (clamped as f64 * 2_147_483_647.0).round() as i32;
                    dst_bytes[idx * 4..idx * 4 + 4].copy_from_slice(&q.to_le_bytes());
                }
            }
        }
    }

    fn parse_stream_format(format_ptr: *const WAVEFORMATEX) -> EqWinResult<StreamFormat> {
        if format_ptr.is_null() {
            return Err(EqWinError::AudioBackend(
                "WASAPI returned null WAVEFORMATEX pointer".to_string(),
            ));
        }
        unsafe {
            let sample_rate = std::ptr::read_unaligned(addr_of!((*format_ptr).nSamplesPerSec));
            let channels = std::ptr::read_unaligned(addr_of!((*format_ptr).nChannels)) as usize;
            let tag = std::ptr::read_unaligned(addr_of!((*format_ptr).wFormatTag));
            let bits = std::ptr::read_unaligned(addr_of!((*format_ptr).wBitsPerSample));

            let encoding = if tag == WAVE_FORMAT_IEEE_FLOAT as u16 && bits == 32 {
                SampleFormat::Float32
            } else if tag == WAVE_FORMAT_PCM as u16 {
                match bits {
                    16 => SampleFormat::Pcm16,
                    24 => SampleFormat::Pcm24,
                    32 => SampleFormat::Pcm32,
                    _ => {
                        return Err(EqWinError::AudioBackend(format!(
                            "Unsupported WASAPI PCM bit depth: {bits}-bit"
                        )));
                    }
                }
            } else if tag == WAVE_FORMAT_EXTENSIBLE as u16 {
                let ext = format_ptr as *const WAVEFORMATEXTENSIBLE;
                let sub = std::ptr::read_unaligned(addr_of!((*ext).SubFormat));
                if sub == KSDATAFORMAT_SUBTYPE_IEEE_FLOAT && bits == 32 {
                    SampleFormat::Float32
                } else if sub == KSDATAFORMAT_SUBTYPE_PCM {
                    match bits {
                        16 => SampleFormat::Pcm16,
                        24 => SampleFormat::Pcm24,
                        32 => SampleFormat::Pcm32,
                        _ => {
                            return Err(EqWinError::AudioBackend(format!(
                                "Unsupported WASAPI extensible PCM bit depth: {bits}-bit"
                            )));
                        }
                    }
                } else {
                    return Err(EqWinError::AudioBackend(format!(
                        "Unsupported WASAPI extensible stream subtype ({bits}-bit)"
                    )));
                }
            } else {
                return Err(EqWinError::AudioBackend(format!(
                    "Unsupported WASAPI format tag 0x{tag:04x} ({bits}-bit)"
                )));
            };

            Ok(StreamFormat {
                sample_rate: if sample_rate == 0 {
                    48_000
                } else {
                    sample_rate.clamp(8_000, 384_000)
                },
                channels: channels.clamp(1, 8),
                encoding,
            })
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn mark_stream_error(
        status_ref: &RwLock<EngineStatusDto>,
        latency_ms_bits: &AtomicU32,
        limiter_gr_bits: &AtomicU32,
        epicenter_gr_bits: &AtomicU32,
        input_rms_dbfs_bits: &AtomicU32,
        input_leveler_gain_bits: &AtomicU32,
        idle_standby_flag: &AtomicBool,
        emitter_ref: &RwLock<Option<StatusEmitterFn>>,
        error: String,
    ) {
        latency_ms_bits.store(0.0f32.to_bits(), Ordering::Relaxed);
        limiter_gr_bits.store(0.0f32.to_bits(), Ordering::Relaxed);
        epicenter_gr_bits.store(0.0f32.to_bits(), Ordering::Relaxed);
        input_rms_dbfs_bits.store(DEFAULT_SILENT_DBFS.to_bits(), Ordering::Relaxed);
        input_leveler_gain_bits.store(0.0f32.to_bits(), Ordering::Relaxed);
        idle_standby_flag.store(false, Ordering::Release);
        let snapshot = if let Ok(mut guard) = status_ref.write() {
            guard.active = false;
            guard.mode = "standby".to_string();
            guard.idle_standby = false;
            guard.latency_ms = 0.0;
            guard.epicenter_gr_db = 0.0;
            guard.input_rms_dbfs = DEFAULT_SILENT_DBFS;
            guard.input_leveler_gain_db = 0.0;
            guard.last_error = Some(error);
            Some(guard.clone())
        } else {
            None
        };
        if let Some(dto) = snapshot {
            notify_emitter(emitter_ref, dto);
        }
    }

    fn notify_emitter(emitter_ref: &RwLock<Option<StatusEmitterFn>>, dto: EngineStatusDto) {
        if let Ok(guard) = emitter_ref.read() {
            if let Some(cb) = guard.as_ref() {
                cb(dto);
            }
        }
    }

    #[inline]
    fn sanitize(v: f32) -> f32 {
        if v.is_finite() {
            v
        } else {
            0.0
        }
    }

    fn to_wide_null(s: &str) -> Vec<u16> {
        OsStr::new(s)
            .encode_wide()
            .chain(std::iter::once(0))
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::audio::policy_config::MockEndpointPolicy;
    use crate::domain::models::DeviceType;
    use crate::ipc::InMemoryDspBridge;

    struct StubDeviceProvider(Vec<AudioDeviceDto>);
    impl AudioDeviceProvider for StubDeviceProvider {
        fn list_output_devices(&self) -> EqWinResult<Vec<AudioDeviceDto>> {
            Ok(self.0.clone())
        }
        fn get_default_device(&self) -> EqWinResult<Option<AudioDeviceDto>> {
            Ok(self.0.iter().find(|d| d.is_default).cloned())
        }
    }

    struct StubCaptureProvider(Vec<CaptureDeviceDto>);
    impl CaptureDeviceProvider for StubCaptureProvider {
        fn list_capture_devices(&self) -> EqWinResult<Vec<CaptureDeviceDto>> {
            Ok(self.0.clone())
        }
    }

    #[test]
    fn refuses_feedback_loop_when_render_device_is_virtual_cable() {
        let dev_prov = Arc::new(StubDeviceProvider(vec![AudioDeviceDto {
            id: "ren-cable".into(),
            name: "CABLE Input (VB-Audio Virtual Cable)".into(),
            is_default: true,
            device_type: DeviceType::Unknown,
        }]));
        let cap_prov = Arc::new(StubCaptureProvider(vec![CaptureDeviceDto {
            id: "cap-cable".into(),
            name: "CABLE Output (VB-Audio Virtual Cable)".into(),
            is_virtual_cable: true,
        }]));
        let spectrum = Arc::new(LiveSpectrumService::new(Arc::new(InMemoryDspBridge::new())));
        let policy = Arc::new(MockEndpointPolicy::new());
        let engine = WasapiPassthroughEngine::new(dev_prov, cap_prov, spectrum, policy.clone());

        let result = engine.start(Some("cap-cable".into()), Some("ren-cable".into()));
        assert!(matches!(result, Err(EqWinError::Validation(_))));
        assert!(!engine.status().active);
        assert!(engine.status().last_error.is_some());
        assert!(policy.recorded_switches().is_empty());

        let switch_res = engine.switch_render_device("ren-cable");
        assert!(matches!(switch_res, Err(EqWinError::Validation(_))));
    }

    #[test]
    fn stop_restores_last_physical_render_device_and_sets_suppression_window() {
        let dev_prov = Arc::new(StubDeviceProvider(vec![
            AudioDeviceDto {
                id: "ren-cable".into(),
                name: "CABLE Input (VB-Audio Virtual Cable)".into(),
                is_default: true,
                device_type: DeviceType::Unknown,
            },
            AudioDeviceDto {
                id: "ren-hts40r".into(),
                name: "Speakers (HT-S40R)".into(),
                is_default: false,
                device_type: DeviceType::Bluetooth,
            },
        ]));
        let cap_prov = Arc::new(StubCaptureProvider(vec![]));
        let spectrum = Arc::new(LiveSpectrumService::new(Arc::new(InMemoryDspBridge::new())));
        let policy = Arc::new(MockEndpointPolicy::new());
        let engine = WasapiPassthroughEngine::new(dev_prov, cap_prov, spectrum, policy.clone());

        // Simulate active physical speaker remembered before exit
        *engine.last_physical_render_id.write().unwrap() = Some("ren-hts40r".to_string());
        assert!(!engine.is_policy_switch_suppressed());

        let standby = engine.stop();
        assert!(!standby.active);
        assert!(!standby.idle_standby);
        assert_eq!(policy.last_switched().as_deref(), Some("ren-hts40r"));
        assert!(engine.is_policy_switch_suppressed());
    }

    #[test]
    fn updates_low_latency_mode_and_master_volume_atomically() {
        let dev_prov = Arc::new(StubDeviceProvider(vec![]));
        let cap_prov = Arc::new(StubCaptureProvider(vec![]));
        let spectrum = Arc::new(LiveSpectrumService::new(Arc::new(InMemoryDspBridge::new())));
        let policy = Arc::new(MockEndpointPolicy::new());
        let engine = WasapiPassthroughEngine::new(dev_prov, cap_prov, spectrum, policy);

        assert!(!engine.status().low_latency_mode);
        assert_eq!(engine.status().latency_ms, 0.0);

        let updated = engine.set_low_latency_mode(true).unwrap();
        assert!(updated.low_latency_mode);
        assert!(engine.status().low_latency_mode);

        engine.update_master_volume(0.25);
        assert!(
            (f32::from_bits(engine.master_volume_bits.load(Ordering::Relaxed)) - 0.25).abs()
                < 1e-6
        );
        engine.update_master_volume(f32::NAN);
        assert!(
            (f32::from_bits(engine.master_volume_bits.load(Ordering::Relaxed)) - 0.8).abs() < 1e-6
        );
    }

    #[cfg(windows)]
    #[test]
    fn standard_mode_preserves_60ms_bluetooth_a2dp_render_buffer_without_underruns() {
        let (cap_std, ren_std, prefill_std) = win_passthrough::buffer_timings_for_mode(false);
        assert!(
            cap_std >= 250_000,
            "Standard capture buffer must be >= 25 ms, got {cap_std}"
        );
        assert!(
            ren_std >= 600_000,
            "Standard render buffer must be >= 60 ms for glitch-free Bluetooth A2DP playback, got {ren_std}"
        );
        assert!(prefill_std >= 20, "Standard prefill must be >= 20 ms");

        let (cap_ll, ren_ll, prefill_ll) = win_passthrough::buffer_timings_for_mode(true);
        assert!(
            ren_ll >= 120_000 && cap_ll >= 100_000 && prefill_ll >= 5,
            "Low-latency WASAPI shared buffer must stay above Windows 10 ms period to prevent crackling"
        );
    }

    #[cfg(windows)]
    #[test]
    fn pcm16_pcm24_pcm32_and_float32_dac_codecs_roundtrip_safely_without_overflow() {
        use win_passthrough::{
            decode_capture_bytes_to_f32, encode_f32_to_render_bytes, SampleFormat,
        };

        let formats = [
            SampleFormat::Float32,
            SampleFormat::Pcm16,
            SampleFormat::Pcm24,
            SampleFormat::Pcm32,
        ];
        let src_samples = vec![
            0.0f32, 0.5, -0.5, 0.999, -0.999, f32::NAN, f32::INFINITY, -2.5,
        ];

        for fmt in formats {
            let mut encoded = vec![0u8; src_samples.len() * fmt.bytes_per_sample()];
            encode_f32_to_render_bytes(&src_samples, &mut encoded, fmt);

            // Decode across mono, stereo, 5.1 (6ch), and 7.1 (8ch) targets
            for dst_ch in [1usize, 2, 6, 8] {
                let mut decoded = Vec::new();
                decode_capture_bytes_to_f32(&encoded, 4, 2, fmt, dst_ch, &mut decoded);
                assert_eq!(decoded.len(), 4 * dst_ch);
                assert!(
                    decoded.iter().all(|s| s.is_finite()),
                    "Codec {fmt:?} emitted non-finite sample on dst_ch={dst_ch}"
                );
            }

            // Accuracy check on clean sample 0.5 and -0.5
            let mut clean_out = Vec::new();
            decode_capture_bytes_to_f32(&encoded, 4, 2, fmt, 2, &mut clean_out);
            assert!((clean_out[1] - 0.5).abs() < 1e-3, "Codec {fmt:?} inaccurate on +0.5");
            assert!((clean_out[2] + 0.5).abs() < 1e-3, "Codec {fmt:?} inaccurate on -0.5");

            // Truncated byte buffer must never panic or read out of bounds
            let mut trunc_out = Vec::new();
            decode_capture_bytes_to_f32(&encoded[..3], 64, 2, fmt, 2, &mut trunc_out);
            assert!(trunc_out.iter().all(|s| s.is_finite()));
        }
    }

    #[test]
    fn emergency_panic_recovery_restores_physical_speakers_and_concurrent_stress_is_safe() {
        let dev_prov = Arc::new(StubDeviceProvider(vec![AudioDeviceDto {
            id: "ren-dac".into(),
            name: "USB Hi-Res DAC".into(),
            is_default: true,
            device_type: DeviceType::Usb,
        }]));
        let cap_prov = Arc::new(StubCaptureProvider(vec![]));
        let spectrum = Arc::new(LiveSpectrumService::new(Arc::new(InMemoryDspBridge::new())));
        let policy = Arc::new(MockEndpointPolicy::new());
        let engine = Arc::new(WasapiPassthroughEngine::new(
            dev_prov,
            cap_prov,
            spectrum,
            policy.clone(),
        ));

        *engine.last_physical_render_id.write().unwrap() = Some("ren-dac".to_string());

        // 8 concurrent threads hammering DSP updates, volume sync, status reads, and mode switches
        let mut handles = Vec::new();
        for t in 0..8usize {
            let eng = Arc::clone(&engine);
            handles.push(thread::spawn(move || {
                for i in 0..200u32 {
                    let mut dto = DspStateDto::default();
                    dto.preamp_db = ((i + t as u32) % 20) as f32 - 10.0;
                    dto.bypass = (i & 1) == 0;
                    eng.update_dsp_state(&dto);
                    eng.update_master_volume((i % 100) as f32 / 100.0);
                    let st = eng.status();
                    assert!(st.latency_ms.is_finite());
                    let _ = eng.set_low_latency_mode((i & 2) != 0);
                }
            }));
        }
        for h in handles {
            h.join().expect("Concurrent stress worker panicked");
        }

        // Simulate global panic hook restoring physical speakers without deadlocking
        engine.restore_physical_speakers_emergency();
        assert_eq!(policy.last_switched().as_deref(), Some("ren-dac"));
    }
}
