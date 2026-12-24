use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, RwLock};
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

/// Background real-time spectrum service sourcing APO telemetry first, then WASAPI Loopback.
pub struct LiveSpectrumService {
    dsp_bridge: Arc<dyn DspBridge>,
    latest_frame: Arc<RwLock<SpectrumFrameDto>>,
    running: Arc<AtomicBool>,
    reset_loopback: Arc<AtomicBool>,
}

impl LiveSpectrumService {
    pub fn new(dsp_bridge: Arc<dyn DspBridge>) -> Self {
        Self {
            dsp_bridge,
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
                let mut loopback_buf = Vec::<f32>::with_capacity(2048);

                while running.load(Ordering::Acquire) {
                    if reset_flag.swap(false, Ordering::AcqRel) {
                        loopback.reset();
                    }

                    let frame = compute_next_frame(
                        bridge.as_ref(),
                        &mut loopback,
                        &mut fft,
                        &mut apo_buf,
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
    loopback: &mut WasapiLoopbackCapturer,
    fft: &mut FftProcessor,
    apo_buf: &mut [f32],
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

    // 2. Fall back to native WASAPI Loopback capture on the default render endpoint.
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

fn is_main_window_visible<R: Runtime>(app_handle: &AppHandle<R>) -> bool {
    app_handle
        .get_webview_window(MAIN_WINDOW_LABEL)
        .and_then(|win| win.is_visible().ok())
        .unwrap_or(false)
}
