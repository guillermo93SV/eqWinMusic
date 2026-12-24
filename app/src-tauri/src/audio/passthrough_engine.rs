use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, Ordering};
use std::sync::{mpsc, Arc, Mutex, RwLock};
use std::thread::{self, JoinHandle};

use crate::audio::capture_provider::{
    is_virtual_cable_render_name, CaptureDeviceProvider,
};
use crate::audio::device_provider::AudioDeviceProvider;
use crate::audio::spectrum_service::LiveSpectrumService;
use crate::domain::error::{EqWinError, EqWinResult};
use crate::domain::models::{AudioDeviceDto, CaptureDeviceDto, DspStateDto, EngineStatusDto};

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
pub struct WasapiPassthroughEngine {
    device_provider: Arc<dyn AudioDeviceProvider>,
    capture_provider: Arc<dyn CaptureDeviceProvider>,
    spectrum_service: Arc<LiveSpectrumService>,
    desired_dsp_state: Arc<RwLock<DspStateDto>>,
    dsp_state_version: Arc<AtomicU64>,
    limiter_gr_bits: Arc<AtomicU32>,
    status: Arc<RwLock<EngineStatusDto>>,
    worker: Mutex<Option<ActiveWorker>>,
}

impl WasapiPassthroughEngine {
    pub fn new(
        device_provider: Arc<dyn AudioDeviceProvider>,
        capture_provider: Arc<dyn CaptureDeviceProvider>,
        spectrum_service: Arc<LiveSpectrumService>,
    ) -> Self {
        Self {
            device_provider,
            capture_provider,
            spectrum_service,
            desired_dsp_state: Arc::new(RwLock::new(DspStateDto::default())),
            dsp_state_version: Arc::new(AtomicU64::new(1)),
            limiter_gr_bits: Arc::new(AtomicU32::new(0.0f32.to_bits())),
            status: Arc::new(RwLock::new(EngineStatusDto::default())),
            worker: Mutex::new(None),
        }
    }

    /// Updates the live DSP parameters consumed lock-free by the high-priority audio thread.
    pub fn update_dsp_state(&self, state: &DspStateDto) {
        if let Ok(mut guard) = self.desired_dsp_state.write() {
            *guard = state.sanitized();
            self.dsp_state_version.fetch_add(1, Ordering::Release);
        }
    }

    /// Returns a live snapshot of engine routing, sample rate, limiter gain reduction, and errors.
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
        dto
    }

    /// Starts real-time pass-through from a virtual cable capture endpoint to a physical speaker/headphone.
    pub fn start(
        &self,
        capture_device_id: Option<String>,
        render_device_id: Option<String>,
    ) -> EqWinResult<EngineStatusDto> {
        let _ = self.stop();

        let capture_dev = self.resolve_capture_device(capture_device_id.as_deref())?;
        let render_dev = self.resolve_render_device(render_device_id.as_deref())?;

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
        let limiter_gr = Arc::clone(&self.limiter_gr_bits);
        let status_ref = Arc::clone(&self.status);
        let spectrum_ref = Arc::clone(&self.spectrum_service);

        let cap_clone = capture_dev.clone();
        let ren_clone = render_dev.clone();

        let (init_tx, init_rx) = mpsc::sync_channel::<EqWinResult<u32>>(1);

        let join_handle = thread::Builder::new()
            .name("eqwin-wasapi-passthrough".to_string())
            .spawn(move || {
                #[cfg(windows)]
                win_passthrough::run_audio_thread(
                    cap_clone,
                    ren_clone,
                    run_flag,
                    dsp_state,
                    dsp_version,
                    limiter_gr,
                    status_ref,
                    spectrum_ref,
                    init_tx,
                );

                #[cfg(not(windows))]
                {
                    let _ = (
                        cap_clone,
                        ren_clone,
                        run_flag,
                        dsp_state,
                        dsp_version,
                        limiter_gr,
                        status_ref,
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
            Ok(Ok(sample_rate_hz)) => {
                let active_status = EngineStatusDto {
                    active: true,
                    mode: "passthrough".to_string(),
                    capture_device_id: Some(capture_dev.id),
                    capture_device_name: Some(capture_dev.name),
                    render_device_id: Some(render_dev.id),
                    render_device_name: Some(render_dev.name),
                    sample_rate_hz,
                    limiter_gain_reduction_db: 0.0,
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

    /// Stops the real-time pass-through worker cleanly and returns standby status.
    pub fn stop(&self) -> EngineStatusDto {
        if let Ok(mut worker_guard) = self.worker.lock() {
            if let Some(mut worker) = worker_guard.take() {
                worker.stop_and_join();
            }
        }

        self.limiter_gr_bits
            .store(0.0f32.to_bits(), Ordering::Relaxed);

        let standby = EngineStatusDto::default();
        if let Ok(mut status_guard) = self.status.write() {
            *status_guard = standby.clone();
        }
        standby
    }

    /// Auto-starts pass-through only if BOTH a virtual cable capture endpoint and a physical
    /// render endpoint are present; records any error in `lastError` without throwing.
    pub fn try_autostart(&self) {
        let has_virtual = self
            .capture_provider
            .list_capture_devices()
            .map(|devs| devs.iter().any(|d| d.is_virtual_cable))
            .unwrap_or(false);
        if !has_virtual {
            return;
        }

        let has_physical = self
            .device_provider
            .list_output_devices()
            .map(|devs| devs.iter().any(|d| !is_virtual_cable_render_name(&d.name)))
            .unwrap_or(false);
        if !has_physical {
            return;
        }

        if let Err(err) = self.start(None, None) {
            self.record_error(&err.to_string());
        }
    }

    fn resolve_capture_device(
        &self,
        requested_id: Option<&str>,
    ) -> EqWinResult<CaptureDeviceDto> {
        let devices = self.capture_provider.list_capture_devices()?;
        if let Some(id) = requested_id.filter(|s| !s.trim().is_empty()) {
            return devices
                .into_iter()
                .find(|d| d.id == id)
                .ok_or_else(|| EqWinError::DeviceNotFound(format!("Capture device '{id}' not found")));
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
            return devices
                .into_iter()
                .find(|d| d.id == id)
                .ok_or_else(|| EqWinError::DeviceNotFound(format!("Output device '{id}' not found")));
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
        if let Ok(mut guard) = self.status.write() {
            guard.active = false;
            guard.mode = "standby".to_string();
            guard.last_error = Some(message.to_string());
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

    use crate::audio::com_guard::ComApartmentGuard;
    use crate::audio::spectrum_service::LiveSpectrumService;
    use crate::domain::error::{EqWinError, EqWinResult};
    use crate::domain::models::{AudioDeviceDto, CaptureDeviceDto, DspStateDto, EngineStatusDto};
    use crate::dsp::{LinearResampler, RealtimeDspEngine};

    #[derive(Debug, Clone, Copy, PartialEq, Eq)]
    enum SampleFormat {
        Float32,
        Pcm16,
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
        render_dev: AudioDeviceDto,
        running: Arc<AtomicBool>,
        desired_dsp_state: Arc<RwLock<DspStateDto>>,
        dsp_state_version: Arc<AtomicU64>,
        limiter_gr_bits: Arc<AtomicU32>,
        status_ref: Arc<RwLock<EngineStatusDto>>,
        spectrum_service: Arc<LiveSpectrumService>,
        init_tx: mpsc::SyncSender<EqWinResult<u32>>,
    ) {
        let _com = match ComApartmentGuard::enter() {
            Ok(guard) => guard,
            Err(err) => {
                let _ = init_tx.send(Err(err));
                return;
            }
        };

        // Elevate audio thread to TIME_CRITICAL for glitch-free Bluetooth/WASAPI streaming
        let _ = unsafe { SetThreadPriority(GetCurrentThread(), THREAD_PRIORITY_TIME_CRITICAL) };

        let streams = match open_streams(&capture_dev.id, &render_dev.id) {
            Ok(s) => s,
            Err(err) => {
                let _ = init_tx.send(Err(err));
                return;
            }
        };

        let render_sr = streams.render_fmt.sample_rate;
        let render_ch = streams.render_fmt.channels;
        let _ = init_tx.send(Ok(render_sr));

        let mut dsp_engine = RealtimeDspEngine::new();
        dsp_engine.prepare(render_sr as f64, render_ch, 4096);

        let mut local_version = 0u64;
        if let Ok(state) = desired_dsp_state.read() {
            dsp_engine.apply_state(&state);
            local_version = dsp_state_version.load(Ordering::Acquire);
        }

        let mut resampler = LinearResampler::new(
            streams.capture_fmt.sample_rate,
            render_sr,
            render_ch,
        );

        // Pre-allocated reusable buffers (zero allocations in audio loop)
        let mut captured_interleaved = Vec::<f32>::with_capacity(4096 * render_ch);
        let mut resampled_interleaved = Vec::<f32>::with_capacity(4096 * render_ch);
        let mut mono_telemetry = Vec::<f32>::with_capacity(4096);

        // Adaptive headroom target (~45 ms cap for Bluetooth A2DP stability without latency drift)
        let max_padding_frames = ((render_sr as usize * 45) / 1000)
            .min(streams.render_buffer_frames.saturating_sub(128))
            .max(256);

        while running.load(Ordering::Acquire) {
            // 1. Lock-free fast check for live DSP parameter updates
            let latest_version = dsp_state_version.load(Ordering::Acquire);
            if latest_version != local_version {
                if let Ok(state) = desired_dsp_state.try_read() {
                    dsp_engine.apply_state(&state);
                    local_version = latest_version;
                }
            }

            // 2. Drain all available capture packets into interleaved float32 matching render channels
            captured_interleaved.clear();
            let capture_frames = match drain_capture_packets(
                &streams.capture_reader,
                &streams.capture_fmt,
                render_ch,
                &mut captured_interleaved,
            ) {
                Ok(n) => n,
                Err(err) => {
                    mark_stream_error(&status_ref, &limiter_gr_bits, err.to_string());
                    break;
                }
            };

            if capture_frames == 0 {
                thread::sleep(Duration::from_millis(3));
                continue;
            }

            // 3. Resample if capture sample rate differs from render sample rate (e.g. 44.1 <-> 48 kHz)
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

            // 4. Process block in-place through RealtimeDspEngine (Preamp -> EQ -> Balance -> Bass Limiter)
            dsp_engine.process_block(work_buf, work_frames, render_ch);
            limiter_gr_bits.store(
                dsp_engine.limiter_gain_reduction_db().to_bits(),
                Ordering::Relaxed,
            );

            // 5. Tap post-EQ mono samples + L/R peaks into LiveSpectrumService (non-blocking)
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

            // 6. Write processed audio to render endpoint with adaptive Bluetooth drift protection
            if let Err(err) = write_render_frames(
                &streams.render_client,
                &streams.render_writer,
                &streams.render_fmt,
                streams.render_buffer_frames,
                max_padding_frames,
                work_buf,
                work_frames,
            ) {
                mark_stream_error(&status_ref, &limiter_gr_bits, err.to_string());
                break;
            }
        }
    }

    fn open_streams(capture_id: &str, render_id: &str) -> EqWinResult<ActiveStreams> {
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
        let capture_fmt = parse_stream_format(cap_fmt_ptr);
        let cap_init = unsafe {
            capture_client.Initialize(
                AUDCLNT_SHAREMODE_SHARED,
                0,
                250_000, // 25 ms capture buffer
                0,
                cap_fmt_ptr,
                None,
            )
        };
        unsafe { CoTaskMemFree(Some(cap_fmt_ptr as *const c_void)) };
        cap_init.map_err(|err| {
            EqWinError::AudioBackend(format!("Capture Initialize failed: {err}"))
        })?;

        let ren_fmt_ptr = unsafe { render_client.GetMixFormat() }.map_err(|err| {
            EqWinError::AudioBackend(format!("Render GetMixFormat failed: {err}"))
        })?;
        let render_fmt = parse_stream_format(ren_fmt_ptr);
        let ren_init = unsafe {
            render_client.Initialize(
                AUDCLNT_SHAREMODE_SHARED,
                0,
                600_000, // 60 ms render buffer for smooth Bluetooth A2DP playback
                0,
                ren_fmt_ptr,
                None,
            )
        };
        unsafe { CoTaskMemFree(Some(ren_fmt_ptr as *const c_void)) };
        ren_init.map_err(|err| {
            EqWinError::AudioBackend(format!("Render Initialize failed: {err}"))
        })?;

        let render_buffer_frames = unsafe { render_client.GetBufferSize() }.map_err(|err| {
            EqWinError::AudioBackend(format!("Render GetBufferSize failed: {err}"))
        })? as usize;

        let capture_reader: IAudioCaptureClient =
            unsafe { capture_client.GetService() }.map_err(|err| {
                EqWinError::AudioBackend(format!("IAudioCaptureClient failed: {err}"))
            })?;
        let render_writer: IAudioRenderClient =
            unsafe { render_client.GetService() }.map_err(|err| {
                EqWinError::AudioBackend(format!("IAudioRenderClient failed: {err}"))
            })?;

        // Pre-fill ~20 ms of silence to give Bluetooth render headroom on startup
        let prefill = ((render_fmt.sample_rate as usize) / 50).min(render_buffer_frames / 2);
        if prefill > 0 {
            if let Ok(ptr) = unsafe { render_writer.GetBuffer(prefill as u32) } {
                let bytes_per_sample = match render_fmt.encoding {
                    SampleFormat::Float32 => 4,
                    SampleFormat::Pcm16 => 2,
                };
                unsafe {
                    std::ptr::write_bytes(ptr, 0, prefill * render_fmt.channels * bytes_per_sample);
                    let _ = render_writer.ReleaseBuffer(prefill as u32, 0);
                }
            }
        }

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
        })
    }

    fn drain_capture_packets(
        reader: &IAudioCaptureClient,
        cap_fmt: &StreamFormat,
        target_channels: usize,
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

            // Cap single tick accumulation to prevent runaway growth under stall
            if total_frames + count <= 4096 {
                if is_silent || data_ptr.is_null() {
                    out_interleaved.resize(out_interleaved.len() + count * target_channels, 0.0);
                } else {
                    decode_capture_to_f32(
                        data_ptr,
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
        let padding = unsafe { render_client.GetCurrentPadding() }.map_err(|err| {
            EqWinError::AudioBackend(format!("Render GetCurrentPadding failed: {err}"))
        })? as usize;

        let available = buffer_frames.saturating_sub(padding);
        if available == 0 || frames == 0 {
            return Ok(());
        }

        // If clock drift pushed Bluetooth queue above target headroom, trim oldest surplus frames
        let (start_frame, frames_to_write) = if padding > max_padding_frames {
            let trim = (padding - max_padding_frames).min(frames.saturating_sub(1));
            let remaining = frames - trim;
            (trim, remaining.min(available))
        } else {
            (0, frames.min(available))
        };

        if frames_to_write == 0 {
            return Ok(());
        }

        let dst_ptr = unsafe { render_writer.GetBuffer(frames_to_write as u32) }.map_err(|err| {
            EqWinError::AudioBackend(format!("Render GetBuffer failed: {err}"))
        })?;

        let ch = ren_fmt.channels;
        let src_slice = &interleaved[start_frame * ch..(start_frame + frames_to_write) * ch];
        encode_f32_to_render(src_slice, dst_ptr, ren_fmt.encoding);

        unsafe { render_writer.ReleaseBuffer(frames_to_write as u32, 0) }.map_err(|err| {
            EqWinError::AudioBackend(format!("Render ReleaseBuffer failed: {err}"))
        })
    }

    fn decode_capture_to_f32(
        src_ptr: *const u8,
        frames: usize,
        src_ch: usize,
        encoding: SampleFormat,
        dst_ch: usize,
        out: &mut Vec<f32>,
    ) {
        match encoding {
            SampleFormat::Float32 => {
                let samples =
                    unsafe { std::slice::from_raw_parts(src_ptr as *const f32, frames * src_ch) };
                for frame in samples.chunks_exact(src_ch) {
                    write_adapted_frame(frame, src_ch, dst_ch, out);
                }
            }
            SampleFormat::Pcm16 => {
                let samples =
                    unsafe { std::slice::from_raw_parts(src_ptr as *const i16, frames * src_ch) };
                const SCALE: f32 = 1.0 / 32768.0;
                for frame in samples.chunks_exact(src_ch) {
                    let l = frame[0] as f32 * SCALE;
                    let r = if src_ch >= 2 {
                        frame[1] as f32 * SCALE
                    } else {
                        l
                    };
                    for c in 0..dst_ch {
                        let sample = match c {
                            0 => l,
                            1 => r,
                            idx if idx < src_ch => frame[idx] as f32 * SCALE,
                            _ => 0.0,
                        };
                        out.push(sample);
                    }
                }
            }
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

    fn encode_f32_to_render(src: &[f32], dst_ptr: *mut u8, encoding: SampleFormat) {
        match encoding {
            SampleFormat::Float32 => {
                let dst = unsafe { std::slice::from_raw_parts_mut(dst_ptr as *mut f32, src.len()) };
                dst.copy_from_slice(src);
            }
            SampleFormat::Pcm16 => {
                let dst = unsafe { std::slice::from_raw_parts_mut(dst_ptr as *mut i16, src.len()) };
                for (slot, &sample) in dst.iter_mut().zip(src.iter()) {
                    let clamped = sanitize(sample).clamp(-1.0, 1.0);
                    *slot = (clamped * 32767.0).round() as i16;
                }
            }
        }
    }

    fn parse_stream_format(format_ptr: *const WAVEFORMATEX) -> StreamFormat {
        unsafe {
            let sample_rate = std::ptr::read_unaligned(addr_of!((*format_ptr).nSamplesPerSec));
            let channels = std::ptr::read_unaligned(addr_of!((*format_ptr).nChannels)) as usize;
            let tag = std::ptr::read_unaligned(addr_of!((*format_ptr).wFormatTag));
            let bits = std::ptr::read_unaligned(addr_of!((*format_ptr).wBitsPerSample));

            let encoding = if tag == WAVE_FORMAT_IEEE_FLOAT as u16 {
                SampleFormat::Float32
            } else if tag == WAVE_FORMAT_PCM as u16 && bits == 16 {
                SampleFormat::Pcm16
            } else if tag == WAVE_FORMAT_EXTENSIBLE as u16 {
                let ext = format_ptr as *const WAVEFORMATEXTENSIBLE;
                let sub = std::ptr::read_unaligned(addr_of!((*ext).SubFormat));
                if sub == KSDATAFORMAT_SUBTYPE_IEEE_FLOAT {
                    SampleFormat::Float32
                } else if sub == KSDATAFORMAT_SUBTYPE_PCM && bits == 16 {
                    SampleFormat::Pcm16
                } else {
                    SampleFormat::Float32
                }
            } else {
                SampleFormat::Float32
            };

            StreamFormat {
                sample_rate: if sample_rate == 0 { 48_000 } else { sample_rate },
                channels: channels.clamp(1, 8),
                encoding,
            }
        }
    }

    fn mark_stream_error(
        status_ref: &RwLock<EngineStatusDto>,
        limiter_gr_bits: &AtomicU32,
        error: String,
    ) {
        limiter_gr_bits.store(0.0f32.to_bits(), Ordering::Relaxed);
        if let Ok(mut guard) = status_ref.write() {
            guard.active = false;
            guard.mode = "standby".to_string();
            guard.last_error = Some(error);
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
        let engine = WasapiPassthroughEngine::new(dev_prov, cap_prov, spectrum);

        let result = engine.start(Some("cap-cable".into()), Some("ren-cable".into()));
        assert!(matches!(result, Err(EqWinError::Validation(_))));
        assert!(!engine.status().active);
        assert!(engine.status().last_error.is_some());
    }
}
