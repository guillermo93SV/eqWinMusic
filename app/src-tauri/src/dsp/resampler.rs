use crate::dsp::equalizer_rack::MAX_DSP_CHANNELS;

const HISTORY_FRAMES: usize = 4;
const HISTORY_MASK: usize = HISTORY_FRAMES - 1;
const MIN_SAMPLE_RATE_HZ: u32 = 8_000;

/// Real-time, zero-allocation 4-point Catmull-Rom / Cubic Hermite streaming resampler.
///
/// Maintains a 4-frame circular history window (`y[-1], y[0], y[1], y[2]`) per channel
/// across streaming blocks for click-free boundaries and preserved high frequencies (>14 kHz)
/// on 44.1 kHz <-> 48 kHz conversions, with a fast passthrough path when `in_rate == out_rate`.
pub struct CubicHermiteResampler {
    in_rate: u32,
    out_rate: u32,
    channels: usize,
    step: f64,
    phase: f64,
    history: [[f32; MAX_DSP_CHANNELS]; HISTORY_FRAMES],
    write_pos: usize,
    initialized: bool,
}

/// Backward-compatible alias preserving all existing `LinearResampler` call sites.
pub type LinearResampler = CubicHermiteResampler;

impl Default for CubicHermiteResampler {
    fn default() -> Self {
        Self::new(48_000, 48_000, 2)
    }
}

impl CubicHermiteResampler {
    /// Creates a new resampler configured for `in_rate -> out_rate` with `1..=8` channels.
    pub fn new(in_rate: u32, out_rate: u32, channels: usize) -> Self {
        let mut resampler = Self {
            in_rate: 48_000,
            out_rate: 48_000,
            channels: 2,
            step: 1.0,
            phase: 0.0,
            history: [[0.0; MAX_DSP_CHANNELS]; HISTORY_FRAMES],
            write_pos: 0,
            initialized: false,
        };
        resampler.configure(in_rate, out_rate, channels);
        resampler
    }

    /// Reconfigures source rate, destination rate, and channel count, resetting filter history.
    pub fn configure(&mut self, in_rate: u32, out_rate: u32, channels: usize) {
        self.in_rate = in_rate.clamp(MIN_SAMPLE_RATE_HZ, 384_000);
        self.out_rate = out_rate.clamp(MIN_SAMPLE_RATE_HZ, 384_000);
        self.channels = channels.clamp(1, MAX_DSP_CHANNELS);
        self.step = self.in_rate as f64 / self.out_rate as f64;
        self.reset();
    }

    /// Clears the 4-frame history ring and resets fractional phase to zero.
    pub fn reset(&mut self) {
        self.phase = 0.0;
        self.history = [[0.0; MAX_DSP_CHANNELS]; HISTORY_FRAMES];
        self.write_pos = 0;
        self.initialized = false;
    }

    /// Returns `true` when input and output sample rates match and no interpolation is needed.
    pub fn is_passthrough(&self) -> bool {
        self.in_rate == self.out_rate
    }

    /// Resamples `in_frames` interleaved input frames into `output`, reusing its capacity.
    ///
    /// Clears `output` without shrinking and returns the number of output frames written.
    pub fn process(&mut self, input: &[f32], in_frames: usize, output: &mut Vec<f32>) -> usize {
        output.clear();
        if in_frames == 0 || self.channels == 0 {
            return 0;
        }

        let ch = self.channels;
        let needed_samples = in_frames.saturating_mul(ch);
        if input.len() < needed_samples {
            return 0;
        }

        if self.in_rate == self.out_rate {
            output.extend(
                input[..needed_samples]
                    .iter()
                    .map(|&s| if s.is_finite() { s } else { 0.0 }),
            );
            return in_frames;
        }

        let mut out_frames = 0usize;

        for frame_idx in 0..in_frames {
            let base = frame_idx * ch;
            let frame = &input[base..base + ch];

            if !self.initialized {
                self.prime_history(frame, ch);
            } else {
                self.push_frame(frame, ch);
            }

            out_frames += self.emit_interpolated_frames(ch, output);
            self.phase -= 1.0;
        }

        out_frames
    }

    /// Convenience wrapper deriving `in_frames` from `input.len() / channels`.
    pub fn process_slice(&mut self, input: &[f32], output: &mut Vec<f32>) -> usize {
        if self.channels == 0 {
            output.clear();
            return 0;
        }
        let in_frames = input.len() / self.channels;
        self.process(input, in_frames, output)
    }

    #[inline]
    fn prime_history(&mut self, first_frame: &[f32], ch: usize) {
        for slot in &mut self.history {
            for c in 0..ch {
                let s = first_frame[c];
                slot[c] = if s.is_finite() { s } else { 0.0 };
            }
        }
        self.write_pos = 0;
        self.initialized = true;
    }

    #[inline]
    fn push_frame(&mut self, frame: &[f32], ch: usize) {
        for c in 0..ch {
            let s = frame[c];
            self.history[self.write_pos][c] = if s.is_finite() { s } else { 0.0 };
        }
        self.write_pos = (self.write_pos + 1) & HISTORY_MASK;
    }

    #[inline]
    fn emit_interpolated_frames(&mut self, ch: usize, output: &mut Vec<f32>) -> usize {
        let i0 = self.write_pos;
        let i1 = (self.write_pos + 1) & HISTORY_MASK;
        let i2 = (self.write_pos + 2) & HISTORY_MASK;
        let i3 = (self.write_pos + 3) & HISTORY_MASK;

        let mut emitted = 0usize;
        while self.phase < 1.0 {
            let t = self.phase as f32;
            for c in 0..ch {
                let sample = catmull_rom_hermite(
                    self.history[i0][c],
                    self.history[i1][c],
                    self.history[i2][c],
                    self.history[i3][c],
                    t,
                );
                output.push(sample);
            }
            self.phase += self.step;
            emitted += 1;
        }
        emitted
    }
}

/// Evaluates a 4-point Catmull-Rom cubic Hermite spline for `t in [0.0, 1.0)`.
#[inline]
fn catmull_rom_hermite(y0: f32, y1: f32, y2: f32, y3: f32, t: f32) -> f32 {
    let c0 = y1;
    let c1 = 0.5 * (y2 - y0);
    let c2 = y0 - 2.5 * y1 + 2.0 * y2 - 0.5 * y3;
    let c3 = 0.5 * (y3 - y0) + 1.5 * (y1 - y2);
    ((c3 * t + c2) * t + c1) * t + c0
}

#[cfg(test)]
mod tests {
    use std::f64::consts::PI;

    use super::*;

    fn generate_interleaved_sine(
        freq_hz: f64,
        sample_rate: f64,
        frames: usize,
        channels: usize,
        amplitude: f64,
    ) -> Vec<f32> {
        let mut buf = Vec::with_capacity(frames * channels);
        for n in 0..frames {
            let phase = 2.0 * PI * freq_hz * (n as f64) / sample_rate;
            for c in 0..channels {
                let ch_offset = (c as f64) * 0.35;
                buf.push((amplitude * (phase + ch_offset).sin()) as f32);
            }
        }
        buf
    }

    /// Reference 2-point linear interpolator with matching 2-frame alignment for error comparison.
    fn reference_linear_resample_mono(input: &[f32], in_rate: u32, out_rate: u32) -> Vec<f32> {
        let step = in_rate as f64 / out_rate as f64;
        let mut phase = 0.0f64;
        let mut history = [input[0]; 4];
        let mut out = Vec::new();
        for (idx, &sample) in input.iter().enumerate() {
            if idx > 0 {
                history[0] = history[1];
                history[1] = history[2];
                history[2] = history[3];
                history[3] = sample;
            }
            while phase < 1.0 {
                let t = phase as f32;
                out.push(history[1] + t * (history[2] - history[1]));
                phase += step;
            }
            phase -= 1.0;
        }
        out
    }

    #[test]
    fn passthrough_is_bit_exact_and_reuses_output_capacity() {
        let mut resampler = CubicHermiteResampler::new(48_000, 48_000, 2);
        assert!(resampler.is_passthrough());

        let input = generate_interleaved_sine(1_000.0, 48_000.0, 256, 2, 0.75);
        let mut output = Vec::with_capacity(2048);
        let initial_cap = output.capacity();

        let frames = resampler.process(&input, 256, &mut output);
        assert_eq!(frames, 256);
        assert_eq!(output, input);
        assert_eq!(output.capacity(), initial_cap);
    }

    #[test]
    fn preserves_15khz_sine_on_44100_to_48000_with_much_higher_fidelity_than_linear() {
        let in_rate = 44_100u32;
        let out_rate = 48_000u32;
        let freq_hz = 15_000.0f64;
        let in_frames = 4_410usize; // 100 ms

        let input = generate_interleaved_sine(freq_hz, in_rate as f64, in_frames, 1, 0.8);
        let mut cubic = CubicHermiteResampler::new(in_rate, out_rate, 1);
        let mut cubic_out = Vec::with_capacity(6_000);
        let out_frames = cubic.process(&input, in_frames, &mut cubic_out);
        assert!(
            (4_799..=4_801).contains(&out_frames),
            "Expected ~4800 frames for 100 ms 44.1->48 kHz, got {out_frames}"
        );

        let linear_out = reference_linear_resample_mono(&input, in_rate, out_rate);
        assert_eq!(linear_out.len(), cubic_out.len());

        // Skip initial priming frames and compare steady-state waveform against analytical 15 kHz sine
        // accounting for the causal 2-input-sample latency of the 4-point window.
        let step = in_rate as f64 / out_rate as f64;
        let skip = 32usize;
        let end = out_frames - 32;

        let mut cubic_sq_err = 0.0f64;
        let mut linear_sq_err = 0.0f64;
        let mut ref_sq_energy = 0.0f64;
        let mut cubic_sq_energy = 0.0f64;
        let mut linear_sq_energy = 0.0f64;

        for k in skip..end {
            let input_pos = (k as f64) * step - 2.0;
            let ideal = 0.8 * (2.0 * PI * freq_hz * input_pos / (in_rate as f64)).sin();
            let c_val = cubic_out[k] as f64;
            let l_val = linear_out[k] as f64;

            cubic_sq_err += (c_val - ideal).powi(2);
            linear_sq_err += (l_val - ideal).powi(2);
            ref_sq_energy += ideal.powi(2);
            cubic_sq_energy += c_val.powi(2);
            linear_sq_energy += l_val.powi(2);
        }

        let cubic_rmse = (cubic_sq_err / (end - skip) as f64).sqrt();
        let linear_rmse = (linear_sq_err / (end - skip) as f64).sqrt();
        let cubic_rms_ratio = (cubic_sq_energy / ref_sq_energy).sqrt();
        let linear_rms_ratio = (linear_sq_energy / ref_sq_energy).sqrt();

        assert!(
            cubic_rmse < linear_rmse * 0.70,
            "Cubic Hermite RMSE ({cubic_rmse:.5}) must significantly beat linear RMSE ({linear_rmse:.5}) at 15 kHz"
        );
        assert!(
            cubic_rms_ratio > 0.82 && cubic_rms_ratio > linear_rms_ratio + 0.08,
            "Expected crisp 15 kHz retention (cubic={:.1}%, linear={:.1}%)",
            cubic_rms_ratio * 100.0,
            linear_rms_ratio * 100.0
        );
    }

    #[test]
    fn streaming_across_irregular_block_boundaries_is_bit_identical_to_single_block() {
        let input = generate_interleaved_sine(12_000.0, 44_100.0, 882, 2, 0.6);

        let mut whole = CubicHermiteResampler::new(44_100, 48_000, 2);
        let mut whole_out = Vec::with_capacity(2048);
        let whole_frames = whole.process(&input, 882, &mut whole_out);

        let mut chunked = CubicHermiteResampler::new(44_100, 48_000, 2);
        let mut chunk_scratch = Vec::with_capacity(512);
        let mut chunked_out = Vec::with_capacity(2048);
        let chunk_sizes = [1usize, 2, 3, 7, 15, 64, 129, 31, 100, 250, 280];
        let mut offset = 0usize;
        let mut chunk_idx = 0usize;

        while offset < 882 {
            let take = chunk_sizes[chunk_idx % chunk_sizes.len()].min(882 - offset);
            let slice = &input[offset * 2..(offset + take) * 2];
            chunked.process(slice, take, &mut chunk_scratch);
            chunked_out.extend_from_slice(&chunk_scratch);
            offset += take;
            chunk_idx += 1;
        }

        assert_eq!(chunked_out.len(), whole_frames * 2);
        assert_eq!(chunked_out, whole_out);
    }

    #[test]
    fn supports_eight_channels_and_downsampling_with_linear_alias() {
        let mut resampler = LinearResampler::new(48_000, 44_100, MAX_DSP_CHANNELS);
        let input = generate_interleaved_sine(1_000.0, 48_000.0, 480, MAX_DSP_CHANNELS, 0.5);
        let mut output = Vec::with_capacity(512 * MAX_DSP_CHANNELS);

        let frames = resampler.process_slice(&input, &mut output);
        assert!((440..=442).contains(&frames));
        assert_eq!(output.len(), frames * MAX_DSP_CHANNELS);
        assert!(output.iter().all(|s| s.is_finite() && s.abs() <= 0.55));

        resampler.reset();
        let frames_after_reset = resampler.process(&input, 480, &mut output);
        assert_eq!(frames_after_reset, frames);
    }
}
