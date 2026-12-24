use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, RwLock};
use std::thread;
use std::time::Duration;

use tauri::{AppHandle, Emitter, Manager, Runtime};

use crate::audio::fft_processor::FftProcessor;
use crate::audio::loopback_capturer::WasapiLoopbackCapturer;
use crate::domain::models::SpectrumFrameDto;
use crate::ipc::{DspBridge, EQWIN_TELEMETRY_SAMPLES};

pub const SPECTRUM_FRAME_EVENT: &str = "eqwin://spectrum-frame";
const MAIN_WINDOW_LABEL: &str = "main";
const TICK_INTERVAL_MS: u64 = 33; // ~30 Hz

struct DspTelemetryBuffer {
    samples: Vec<f32>,
    sample_rate_hz: u32,
    peak_left: f32,
    peak_right: f32,
}

impl DspTelemetryBuffer {
    fn new() -> Self {
        Self {
            samples: Vec::with_capacity(EQWIN_TELEMETRY_SAMPLES),
            sample_rate_hz: 48_000,
            peak_left: 0.0,
            peak_right: 0.0,
        }
    }
}

/// Background real-time spectrum service sourcing APO telemetry, live Pass-Through DSP,
/// or WASAPI Loopback fallback.
pub struct LiveSpectrumService {
    dsp_bridge: Arc<dyn DspBridge>,
    dsp_feed: Arc<Mutex<DspTelemetryBuffer>>,
    latest_frame: Arc<RwLock<SpectrumFrameDto>>,
    running: Arc<AtomicBool>,
    reset_loopback: Arc<AtomicBool>,
}

impl LiveSpectrumService {
    pub fn new(dsp_bridge: Arc<dyn DspBridge>) -> Self {
        Self {
            dsp_bridge,
            dsp_feed: Arc::new(Mutex::new(DspTelemetryBuffer::new())),
            latest_frame: Arc::new(RwLock::new(SpectrumFrameDto::default())),
            running: Arc::new(AtomicBool::new(false)),
            reset_loopback: Arc::new(AtomicBool::new(false)),
        }
    }

    /// Returns the most recently computed 64-band spectrum frame.
    pub fn latest_frame(&self) -> SpectrumFrameDto {
        self.latest_frame
            .read()
            .map(|guard| guard.clone())
            .unwrap_or_default()
    }

    /// Non-blocking real-time feeder called by `WasapiPassthroughEngine` after DSP processing.
    /// Uses `try_lock` so the audio thread never blocks even if the UI thread is draining samples.
    pub fn push_dsp_samples(
        &self,
        mono_samples: &[f32],
        sample_rate_hz: u32,
        peak_left: f32,
        peak_right: f32,
    ) {
        if mono_samples.is_empty() {
            return;
        }
        if let Ok(mut guard) = self.dsp_feed.try_lock() {
            guard.sample_rate_hz = if sample_rate_hz == 0 {
                48_000
            } else {
                sample_rate_hz
            };
            guard.peak_left = guard.peak_left.max(peak_left.clamp(0.0, 1.0));
            guard.peak_right = guard.peak_right.max(peak_right.clamp(0.0, 1.0));

            let remaining = EQWIN_TELEMETRY_SAMPLES.saturating_sub(guard.samples.len());
            if remaining == 0 {
                guard.samples.clear();
            }
            let take = mono_samples.len().min(EQWIN_TELEMETRY_SAMPLES);
            let start = mono_samples.len() - take;
            let space = EQWIN_TELEMETRY_SAMPLES.saturating_sub(guard.samples.len());
            if take > space {
                let drop_count = take - space;
                let drain_end = drop_count.min(guard.samples.len());
                guard.samples.drain(..drain_end);
            }
            guard.samples.extend_from_slice(&mono_samples[start..]);
        }
    }

    /// Signals the background loopback capturer to re-open on the new default render device.
    pub fn notify_default_device_changed(&self) {
        self.reset_loopback.store(true, Ordering::Release);
    }

    /// Starts the ~30 Hz background FFT & event emission worker thread.
    pub fn start<R: Runtime>(&self, app_handle: AppHandle<R>) {
        if self.running.swap(true, Ordering::AcqRel) {
            return;
        }

        let bridge = Arc::clone(&self.dsp_bridge);
        let dsp_feed = Arc::clone(&self.dsp_feed);
        let latest = Arc::clone(&self.latest_frame);
        let running = Arc::clone(&self.running);
        let reset_flag = Arc::clone(&self.reset_loopback);

        let _ = thread::Builder::new()
            .name("eqwin-spectrum-worker".to_string())
            .spawn(move || {
                #[cfg(windows)]
                let _com = crate::audio::com_guard::ComApartmentGuard::enter();

                let mut fft = FftProcessor::new();
                let mut loopback = WasapiLoopbackCapturer::new();
                let mut apo_buf = vec![0.0f32; EQWIN_TELEMETRY_SAMPLES];
                let mut dsp_buf = Vec::<f32>::with_capacity(EQWIN_TELEMETRY_SAMPLES);
                let mut loopback_buf = Vec::<f32>::with_capacity(2048);

                while running.load(Ordering::Acquire) {
                    if reset_flag.swap(false, Ordering::AcqRel) {
                        loopback.reset();
                    }

                    let frame = compute_next_frame(
                        bridge.as_ref(),
                        dsp_feed.as_ref(),
                        &mut loopback,
                        &mut fft,
                        &mut apo_buf,
                        &mut dsp_buf,
                        &mut loopback_buf,
                    );

                    if let Ok(mut guard) = latest.write() {
                        *guard = frame.clone();
                    }

                    if is_main_window_visible(&app_handle) {
                        let _ = app_handle.emit(SPECTRUM_FRAME_EVENT, &frame);
                    }

                    thread::sleep(Duration::from_millis(TICK_INTERVAL_MS));
                }
            });
    }

    /// Stops the background worker loop gracefully.
    pub fn stop(&self) {
        self.running.store(false, Ordering::Release);
    }
}

impl Drop for LiveSpectrumService {
    fn drop(&mut self) {
        self.stop();
    }
}

fn compute_next_frame(
    bridge: &dyn DspBridge,
    dsp_feed: &Mutex<DspTelemetryBuffer>,
    loopback: &mut WasapiLoopbackCapturer,
    fft: &mut FftProcessor,
    apo_buf: &mut [f32],
    dsp_buf: &mut Vec<f32>,
    loopback_buf: &mut Vec<f32>,
) -> SpectrumFrameDto {
    // 1. Prefer lock-free APO telemetry ring buffer whenever audiodg.exe is publishing samples.
    if let Some(telemetry) = bridge.read_telemetry_samples(apo_buf) {
        if telemetry.samples_read > 0 {
            let bins = fft.process(&apo_buf[..telemetry.samples_read], telemetry.sample_rate_hz);
            return SpectrumFrameDto {
                bins,
                peak_left: telemetry.peak_left,
                peak_right: telemetry.peak_right,
                source: "apo".to_string(),
                sample_rate_hz: telemetry.sample_rate_hz,
            };
        }
    }

    // 2. Next prefer live post-EQ samples from WasapiPassthroughEngine (real-time DSP response).
    if let Some((sr, peak_l, peak_r)) = drain_dsp_feed(dsp_feed, dsp_buf) {
        let bins = fft.process(dsp_buf, sr);
        return SpectrumFrameDto {
            bins,
            peak_left: peak_l,
            peak_right: peak_r,
            source: "dsp".to_string(),
            sample_rate_hz: sr,
        };
    }

    // 3. Fall back to native WASAPI Loopback capture on the default render endpoint.
    match loopback.poll_samples(loopback_buf) {
        Ok(poll) if poll.frames_captured > 0 && !loopback_buf.is_empty() => {
            let bins = fft.process(loopback_buf, poll.sample_rate_hz);
            SpectrumFrameDto {
                bins,
                peak_left: poll.peak_left,
                peak_right: poll.peak_right,
                source: "loopback".to_string(),
                sample_rate_hz: poll.sample_rate_hz,
            }
        }
        Ok(poll) => SpectrumFrameDto {
            bins: fft.decay_silence(),
            peak_left: 0.0,
            peak_right: 0.0,
            source: "loopback".to_string(),
            sample_rate_hz: if poll.sample_rate_hz == 0 {
                48_000
            } else {
                poll.sample_rate_hz
            },
        },
        Err(_) => SpectrumFrameDto {
            bins: fft.decay_silence(),
            peak_left: 0.0,
            peak_right: 0.0,
            source: "idle".to_string(),
            sample_rate_hz: 48_000,
        },
    }
}

fn drain_dsp_feed(
    dsp_feed: &Mutex<DspTelemetryBuffer>,
    out: &mut Vec<f32>,
) -> Option<(u32, f32, f32)> {
    out.clear();
    let mut guard = dsp_feed.lock().ok()?;
    if guard.samples.is_empty() {
        return None;
    }
    out.extend_from_slice(&guard.samples);
    let sr = guard.sample_rate_hz;
    let peak_l = guard.peak_left;
    let peak_r = guard.peak_right;
    guard.samples.clear();
    guard.peak_left = 0.0;
    guard.peak_right = 0.0;
    Some((sr, peak_l, peak_r))
}

fn is_main_window_visible<R: Runtime>(app_handle: &AppHandle<R>) -> bool {
    app_handle
        .get_webview_window(MAIN_WINDOW_LABEL)
        .and_then(|win| win.is_visible().ok())
        .unwrap_or(false)
}
