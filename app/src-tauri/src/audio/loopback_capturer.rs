use crate::domain::error::EqWinResult;

/// Result of polling available audio packets from the WASAPI loopback stream.
#[derive(Debug, Clone, Copy, Default)]
pub struct LoopbackPollResult {
    pub sample_rate_hz: u32,
    pub peak_left: f32,
    pub peak_right: f32,
    pub frames_captured: usize,
}

/// Captures system playback audio in real time via WASAPI Loopback (`AUDCLNT_STREAMFLAGS_LOOPBACK`).
#[cfg(windows)]
pub struct WasapiLoopbackCapturer {
    state: Option<win_loopback::LoopbackStream>,
}

#[cfg(windows)]
impl Default for WasapiLoopbackCapturer {
    fn default() -> Self {
        Self::new()
    }
}

#[cfg(windows)]
impl WasapiLoopbackCapturer {
    pub fn new() -> Self {
        Self { state: None }
    }

    /// Ensures the loopback capture stream is active on the current default render endpoint.
    pub fn ensure_open(&mut self) -> EqWinResult<u32> {
        if let Some(stream) = &self.state {
            return Ok(stream.sample_rate_hz());
        }
        let stream = win_loopback::LoopbackStream::open_default()?;
        let sr = stream.sample_rate_hz();
        self.state = Some(stream);
        Ok(sr)
    }

    /// Closes the current stream (e.g. after default device change or invalidation).
    pub fn reset(&mut self) {
        self.state = None;
    }

    /// Drains all available loopback audio packets into `out_mono` and returns peak levels.
    pub fn poll_samples(&mut self, out_mono: &mut Vec<f32>) -> EqWinResult<LoopbackPollResult> {
        self.ensure_open()?;
        let result = match self.state.as_mut() {
            Some(stream) => stream.poll_samples(out_mono),
            None => Ok(LoopbackPollResult::default()),
        };

        if result.is_err() {
            // Invalidate stream so next tick cleanly re-attaches to the active endpoint.
            self.state = None;
        }
        result
    }
}

#[cfg(windows)]
mod win_loopback {
    use std::ffi::c_void;
    use std::ptr::addr_of;

    use windows::Win32::Media::Audio::{
        eConsole, eRender, IAudioCaptureClient, IAudioClient, IMMDeviceEnumerator,
        MMDeviceEnumerator, AUDCLNT_BUFFERFLAGS_SILENT, AUDCLNT_SHAREMODE_SHARED,
        AUDCLNT_STREAMFLAGS_LOOPBACK, WAVEFORMATEX, WAVEFORMATEXTENSIBLE, WAVE_FORMAT_PCM,
    };
    use windows::Win32::Media::KernelStreaming::{
        KSDATAFORMAT_SUBTYPE_PCM, WAVE_FORMAT_EXTENSIBLE,
    };
    use windows::Win32::Media::Multimedia::{
        KSDATAFORMAT_SUBTYPE_IEEE_FLOAT, WAVE_FORMAT_IEEE_FLOAT,
    };
    use windows::Win32::System::Com::{CoCreateInstance, CoTaskMemFree, CLSCTX_ALL};

    use crate::audio::loopback_capturer::LoopbackPollResult;
    use crate::domain::error::{EqWinError, EqWinResult};

    #[derive(Debug, Clone, Copy, PartialEq, Eq)]
    enum SampleEncoding {
        Float32,
        Pcm16,
    }

    pub struct LoopbackStream {
        client: IAudioClient,
        capture: IAudioCaptureClient,
        sample_rate_hz: u32,
        channels: usize,
        encoding: SampleEncoding,
    }

    impl LoopbackStream {
        pub fn open_default() -> EqWinResult<Self> {
            let enumerator: IMMDeviceEnumerator =
                unsafe { CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL) }.map_err(
                    |err| EqWinError::AudioBackend(format!("MMDeviceEnumerator failed: {err}")),
                )?;

            let device = unsafe { enumerator.GetDefaultAudioEndpoint(eRender, eConsole) }
                .map_err(|err| {
                    EqWinError::DeviceNotFound(format!("Default render endpoint missing: {err}"))
                })?;

            let client: IAudioClient = unsafe { device.Activate(CLSCTX_ALL, None) }.map_err(
                |err| EqWinError::AudioBackend(format!("IAudioClient activation failed: {err}")),
            )?;

            let mix_format = unsafe { client.GetMixFormat() }.map_err(|err| {
                EqWinError::AudioBackend(format!("IAudioClient::GetMixFormat failed: {err}"))
            })?;

            let (sample_rate_hz, channels, encoding) = parse_mix_format(mix_format);

            // 20 ms shared loopback buffer (in 100-ns reference time units)
            let buffer_duration_hns: i64 = 200_000;
            let init_res = unsafe {
                client.Initialize(
                    AUDCLNT_SHAREMODE_SHARED,
                    AUDCLNT_STREAMFLAGS_LOOPBACK,
                    buffer_duration_hns,
                    0,
                    mix_format,
                    None,
                )
            };
            unsafe { CoTaskMemFree(Some(mix_format as *const c_void)) };
            init_res.map_err(|err| {
                EqWinError::AudioBackend(format!("Loopback Initialize failed: {err}"))
            })?;

            let capture: IAudioCaptureClient = unsafe { client.GetService() }.map_err(|err| {
                EqWinError::AudioBackend(format!("IAudioCaptureClient failed: {err}"))
            })?;

            unsafe { client.Start() }.map_err(|err| {
                EqWinError::AudioBackend(format!("Loopback Start failed: {err}"))
            })?;

            Ok(Self {
                client,
                capture,
                sample_rate_hz: if sample_rate_hz == 0 {
                    48_000
                } else {
                    sample_rate_hz
                },
                channels: channels.max(1),
                encoding,
            })
        }

        pub fn sample_rate_hz(&self) -> u32 {
            self.sample_rate_hz
        }

        pub fn poll_samples(&mut self, out_mono: &mut Vec<f32>) -> EqWinResult<LoopbackPollResult> {
            out_mono.clear();
            let mut peak_left = 0.0f32;
            let mut peak_right = 0.0f32;
            let mut total_frames = 0usize;

            loop {
                let packet_frames = unsafe { self.capture.GetNextPacketSize() }.map_err(|err| {
                    EqWinError::AudioBackend(format!("GetNextPacketSize failed: {err}"))
                })?;

                if packet_frames == 0 {
                    break;
                }

                let mut data_ptr = std::ptr::null_mut();
                let mut frames = 0u32;
                let mut flags = 0u32;

                unsafe {
                    self.capture
                        .GetBuffer(&mut data_ptr, &mut frames, &mut flags, None, None)
                }
                .map_err(|err| EqWinError::AudioBackend(format!("GetBuffer failed: {err}")))?;

                let frame_count = frames as usize;
                let is_silent = (flags & (AUDCLNT_BUFFERFLAGS_SILENT.0 as u32)) != 0;

                if is_silent || data_ptr.is_null() {
                    out_mono.resize(out_mono.len() + frame_count, 0.0);
                } else {
                    decode_interleaved_packet(
                        data_ptr,
                        frame_count,
                        self.channels,
                        self.encoding,
                        out_mono,
                        &mut peak_left,
                        &mut peak_right,
                    );
                }

                total_frames += frame_count;
                unsafe { self.capture.ReleaseBuffer(frames) }.map_err(|err| {
                    EqWinError::AudioBackend(format!("ReleaseBuffer failed: {err}"))
                })?;
            }

            Ok(LoopbackPollResult {
                sample_rate_hz: self.sample_rate_hz,
                peak_left: peak_left.clamp(0.0, 1.0),
                peak_right: peak_right.clamp(0.0, 1.0),
                frames_captured: total_frames,
            })
        }
    }

    impl Drop for LoopbackStream {
        fn drop(&mut self) {
            let _ = unsafe { self.client.Stop() };
        }
    }

    fn parse_mix_format(format_ptr: *const WAVEFORMATEX) -> (u32, usize, SampleEncoding) {
        unsafe {
            let sample_rate = std::ptr::read_unaligned(addr_of!((*format_ptr).nSamplesPerSec));
            let channels = std::ptr::read_unaligned(addr_of!((*format_ptr).nChannels)) as usize;
            let tag = std::ptr::read_unaligned(addr_of!((*format_ptr).wFormatTag));
            let bits = std::ptr::read_unaligned(addr_of!((*format_ptr).wBitsPerSample));

            let encoding = if tag == WAVE_FORMAT_IEEE_FLOAT as u16 {
                SampleEncoding::Float32
            } else if tag == WAVE_FORMAT_PCM as u16 && bits == 16 {
                SampleEncoding::Pcm16
            } else if tag == WAVE_FORMAT_EXTENSIBLE as u16 {
                let ext = format_ptr as *const WAVEFORMATEXTENSIBLE;
                let sub_format = std::ptr::read_unaligned(addr_of!((*ext).SubFormat));
                if sub_format == KSDATAFORMAT_SUBTYPE_IEEE_FLOAT {
                    SampleEncoding::Float32
                } else if sub_format == KSDATAFORMAT_SUBTYPE_PCM && bits == 16 {
                    SampleEncoding::Pcm16
                } else {
                    SampleEncoding::Float32
                }
            } else {
                SampleEncoding::Float32
            };

            (sample_rate, channels, encoding)
        }
    }

    fn decode_interleaved_packet(
        data_ptr: *const u8,
        frames: usize,
        channels: usize,
        encoding: SampleEncoding,
        out_mono: &mut Vec<f32>,
        peak_left: &mut f32,
        peak_right: &mut f32,
    ) {
        out_mono.reserve(frames);
        match encoding {
            SampleEncoding::Float32 => {
                let samples =
                    unsafe { std::slice::from_raw_parts(data_ptr as *const f32, frames * channels) };
                for frame in samples.chunks_exact(channels) {
                    let l = sanitize_sample(frame[0]);
                    let r = if channels >= 2 {
                        sanitize_sample(frame[1])
                    } else {
                        l
                    };
                    *peak_left = peak_left.max(l.abs());
                    *peak_right = peak_right.max(r.abs());
                    out_mono.push(0.5 * (l + r));
                }
            }
            SampleEncoding::Pcm16 => {
                let samples =
                    unsafe { std::slice::from_raw_parts(data_ptr as *const i16, frames * channels) };
                const SCALE: f32 = 1.0 / 32768.0;
                for frame in samples.chunks_exact(channels) {
                    let l = frame[0] as f32 * SCALE;
                    let r = if channels >= 2 {
                        frame[1] as f32 * SCALE
                    } else {
                        l
                    };
                    *peak_left = peak_left.max(l.abs());
                    *peak_right = peak_right.max(r.abs());
                    out_mono.push(0.5 * (l + r));
                }
            }
        }
    }

    #[inline]
    fn sanitize_sample(value: f32) -> f32 {
        if value.is_finite() {
            value
        } else {
            0.0
        }
    }
}

#[cfg(not(windows))]
pub struct WasapiLoopbackCapturer;

#[cfg(not(windows))]
impl Default for WasapiLoopbackCapturer {
    fn default() -> Self {
        Self
    }
}

#[cfg(not(windows))]
impl WasapiLoopbackCapturer {
    pub fn new() -> Self {
        Self
    }

    pub fn ensure_open(&mut self) -> EqWinResult<u32> {
        Ok(48_000)
    }

    pub fn reset(&mut self) {}

    pub fn poll_samples(&mut self, out_mono: &mut Vec<f32>) -> EqWinResult<LoopbackPollResult> {
        out_mono.clear();
        Ok(LoopbackPollResult {
            sample_rate_hz: 48_000,
            peak_left: 0.0,
            peak_right: 0.0,
            frames_captured: 0,
        })
    }
}
