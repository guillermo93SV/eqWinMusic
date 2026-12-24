use crate::dsp::equalizer_rack::MAX_DSP_CHANNELS;

/// Lightweight stateful streaming linear sample-rate converter for mismatched capture/render rates
/// (e.g., 44.1 kHz virtual cable -> 48 kHz Bluetooth A2DP endpoint).
pub struct LinearResampler {
    src_rate: u32,
    dst_rate: u32,
    channels: usize,
    step: f64,
    phase: f64,
    prev_frame: [f32; MAX_DSP_CHANNELS],
    has_prev: bool,
}

impl Default for LinearResampler {
    fn default() -> Self {
        Self::new(48_000, 48_000, 2)
    }
}

impl LinearResampler {
    pub fn new(src_rate: u32, dst_rate: u32, channels: usize) -> Self {
        let mut resampler = Self {
            src_rate: 48_000,
            dst_rate: 48_000,
            channels: 2,
            step: 1.0,
            phase: 0.0,
            prev_frame: [0.0; MAX_DSP_CHANNELS],
            has_prev: false,
        };
        resampler.configure(src_rate, dst_rate, channels);
        resampler
    }

    /// Configures source rate, destination rate, and channel count.
    pub fn configure(&mut self, src_rate: u32, dst_rate: u32, channels: usize) {
        self.src_rate = src_rate.max(8_000);
        self.dst_rate = dst_rate.max(8_000);
        self.channels = channels.clamp(1, MAX_DSP_CHANNELS);
        self.step = self.src_rate as f64 / self.dst_rate as f64;
        self.reset();
    }

    pub fn reset(&mut self) {
        self.phase = 0.0;
        self.prev_frame = [0.0; MAX_DSP_CHANNELS];
        self.has_prev = false;
    }

    pub fn is_passthrough(&self) -> bool {
        self.src_rate == self.dst_rate
    }

    /// Resamples interleaved input frames into `output` (clearing `output` first, reusing its capacity).
    /// Returns the number of output frames written.
    pub fn process(&mut self, input: &[f32], in_frames: usize, output: &mut Vec<f32>) -> usize {
        output.clear();
        if in_frames == 0 || self.channels == 0 {
            return 0;
        }

        let ch = self.channels;
        let needed_samples = in_frames * ch;
        if input.len() < needed_samples {
            return 0;
        }

        if self.src_rate == self.dst_rate {
            output.extend_from_slice(&input[..needed_samples]);
            return in_frames;
        }

        if !self.has_prev {
            self.prev_frame[..ch].copy_from_slice(&input[..ch]);
            self.has_prev = true;
        }

        let in_frames_f = in_frames as f64;
        let mut out_frames = 0usize;

        while self.phase < in_frames_f {
            let idx = self.phase.floor() as isize;
            let frac = (self.phase - idx as f64) as f32;

            for c in 0..ch {
                let s0 = if idx <= 0 {
                    self.prev_frame[c]
                } else {
                    input[((idx as usize) - 1) * ch + c]
                };
                let s1 = input[(idx as usize).min(in_frames - 1) * ch + c];
                output.push(s0 + frac * (s1 - s0));
            }

            self.phase += self.step;
            out_frames += 1;
        }

        self.phase -= in_frames_f;
        let last_base = (in_frames - 1) * ch;
        self.prev_frame[..ch].copy_from_slice(&input[last_base..last_base + ch]);

        out_frames
    }
}
