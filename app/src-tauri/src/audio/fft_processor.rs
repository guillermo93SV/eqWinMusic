use std::f32::consts::PI;

pub const FFT_SIZE: usize = 1024;
pub const SPECTRUM_BANDS: usize = 64;
const MIN_FREQ_HZ: f32 = 20.0;
const MAX_FREQ_HZ: f32 = 20_000.0;
const NOISE_FLOOR_DB: f32 = -72.0;
const ATTACK_ALPHA: f32 = 0.65;
const RELEASE_ALPHA: f32 = 0.18;

/// Zero-dependency radix-2 Cooley-Tukey FFT spectrum analyzer with 64 log-spaced bands.
pub struct FftProcessor {
    window: Vec<f32>,
    bit_rev: Vec<usize>,
    twiddles_re: Vec<f32>,
    twiddles_im: Vec<f32>,
    ring_input: Vec<f32>,
    smoothed_bins: Vec<f32>,
    band_edges_hz: Vec<(f32, f32)>,
}

impl Default for FftProcessor {
    fn default() -> Self {
        Self::new()
    }
}

impl FftProcessor {
    /// Precomputes Hann window, bit-reversal indices, twiddle factors, and 64 log band edges.
    pub fn new() -> Self {
        let log2_n = FFT_SIZE.trailing_zeros() as usize;
        let window: Vec<f32> = (0..FFT_SIZE)
            .map(|n| 0.5 * (1.0 - (2.0 * PI * n as f32 / (FFT_SIZE - 1) as f32).cos()))
            .collect();

        let bit_rev: Vec<usize> = (0..FFT_SIZE)
            .map(|i| reverse_bits(i, log2_n))
            .collect();

        let half = FFT_SIZE / 2;
        let mut twiddles_re = Vec::with_capacity(half);
        let mut twiddles_im = Vec::with_capacity(half);
        for k in 0..half {
            let angle = -2.0 * PI * k as f32 / FFT_SIZE as f32;
            twiddles_re.push(angle.cos());
            twiddles_im.push(angle.sin());
        }

        let ratio = MAX_FREQ_HZ / MIN_FREQ_HZ;
        let band_edges_hz: Vec<(f32, f32)> = (0..SPECTRUM_BANDS)
            .map(|band| {
                let low = MIN_FREQ_HZ * ratio.powf(band as f32 / SPECTRUM_BANDS as f32);
                let high = MIN_FREQ_HZ * ratio.powf((band + 1) as f32 / SPECTRUM_BANDS as f32);
                (low, high)
            })
            .collect();

        Self {
            window,
            bit_rev,
            twiddles_re,
            twiddles_im,
            ring_input: vec![0.0; FFT_SIZE],
            smoothed_bins: vec![0.0; SPECTRUM_BANDS],
            band_edges_hz,
        }
    }

    /// Maps a frequency in Hz to its corresponding log-spaced band index `[0, 63]`.
    pub fn band_index_for_frequency(freq_hz: f32) -> usize {
        let clamped = freq_hz.clamp(MIN_FREQ_HZ, MAX_FREQ_HZ);
        let norm = (clamped / MIN_FREQ_HZ).ln() / (MAX_FREQ_HZ / MIN_FREQ_HZ).ln();
        ((norm * SPECTRUM_BANDS as f32).floor() as usize).min(SPECTRUM_BANDS - 1)
    }

    /// Feeds new mono PCM samples into the rolling 1024-sample buffer and computes 64 smoothed bins.
    pub fn process(&mut self, samples: &[f32], sample_rate_hz: u32) -> Vec<f32> {
        self.push_into_rolling_buffer(samples);

        let mut re = vec![0.0f32; FFT_SIZE];
        let mut im = vec![0.0f32; FFT_SIZE];
        for i in 0..FFT_SIZE {
            let src = self.ring_input[i];
            let safe = if src.is_finite() { src } else { 0.0 };
            re[self.bit_rev[i]] = safe * self.window[i];
        }

        self.execute_radix2_fft(&mut re, &mut im);

        let half = FFT_SIZE / 2;
        let norm_scale = 4.0 / FFT_SIZE as f32; // Compensates Hann coherent gain (0.5) & single-sided spectrum
        let mut magnitudes = vec![0.0f32; half];
        for k in 0..half {
            magnitudes[k] = (re[k] * re[k] + im[k] * im[k]).sqrt() * norm_scale;
        }

        let sr = if sample_rate_hz == 0 {
            48_000.0
        } else {
            sample_rate_hz as f32
        };
        let bin_hz = sr / FFT_SIZE as f32;

        for (band_idx, &(f_low, f_high)) in self.band_edges_hz.iter().enumerate() {
            let mag = sample_band_magnitude(&magnitudes, f_low, f_high, bin_hz);
            let db = if mag > 1e-9 {
                20.0 * mag.log10()
            } else {
                NOISE_FLOOR_DB
            };
            let target = ((db - NOISE_FLOOR_DB) / (-NOISE_FLOOR_DB)).clamp(0.0, 1.0);

            let prev = self.smoothed_bins[band_idx];
            let alpha = if target >= prev {
                ATTACK_ALPHA
            } else {
                RELEASE_ALPHA
            };
            self.smoothed_bins[band_idx] = prev + alpha * (target - prev);
        }

        self.smoothed_bins.clone()
    }

    /// Decays smoothed bars smoothly toward zero during silence.
    pub fn decay_silence(&mut self) -> Vec<f32> {
        for bin in &mut self.smoothed_bins {
            *bin *= 1.0 - RELEASE_ALPHA;
            if *bin < 0.001 {
                *bin = 0.0;
            }
        }
        self.smoothed_bins.clone()
    }

    fn push_into_rolling_buffer(&mut self, samples: &[f32]) {
        if samples.is_empty() {
            return;
        }
        if samples.len() >= FFT_SIZE {
            let start = samples.len() - FFT_SIZE;
            self.ring_input.copy_from_slice(&samples[start..]);
        } else {
            let keep = FFT_SIZE - samples.len();
            self.ring_input.copy_within(samples.len().., 0);
            self.ring_input[keep..].copy_from_slice(samples);
        }
    }

    fn execute_radix2_fft(&self, re: &mut [f32], im: &mut [f32]) {
        let mut size = 2;
        while size <= FFT_SIZE {
            let half = size / 2;
            let step = FFT_SIZE / size;

            for start in (0..FFT_SIZE).step_by(size) {
                for j in 0..half {
                    let tw_idx = j * step;
                    let wr = self.twiddles_re[tw_idx];
                    let wi = self.twiddles_im[tw_idx];

                    let even = start + j;
                    let odd = even + half;

                    let tr = wr * re[odd] - wi * im[odd];
                    let ti = wr * im[odd] + wi * re[odd];

                    re[odd] = re[even] - tr;
                    im[odd] = im[even] - ti;
                    re[even] += tr;
                    im[even] += ti;
                }
            }
            size <<= 1;
        }
    }
}

fn sample_band_magnitude(magnitudes: &[f32], f_low: f32, f_high: f32, bin_hz: f32) -> f32 {
    let max_bin = magnitudes.len().saturating_sub(1);
    let low_f = (f_low / bin_hz).clamp(1.0, max_bin as f32);
    let high_f = (f_high / bin_hz).clamp(low_f, max_bin as f32);

    let k_low = low_f.floor() as usize;
    let k_high = high_f.ceil() as usize;

    if k_high <= k_low + 1 {
        let center_f = ((f_low * f_high).sqrt() / bin_hz).clamp(1.0, max_bin as f32);
        let idx = center_f.floor() as usize;
        let frac = center_f - idx as f32;
        let next = (idx + 1).min(max_bin);
        magnitudes[idx] * (1.0 - frac) + magnitudes[next] * frac
    } else {
        let mut peak = 0.0f32;
        for &mag in &magnitudes[k_low..=k_high.min(max_bin)] {
            if mag > peak {
                peak = mag;
            }
        }
        peak
    }
}

fn reverse_bits(mut value: usize, bits: usize) -> usize {
    let mut reversed = 0;
    for _ in 0..bits {
        reversed = (reversed << 1) | (value & 1);
        value >>= 1;
    }
    reversed
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn detects_1khz_sine_wave_in_expected_logarithmic_bin() {
        let mut fft = FftProcessor::new();
        let sample_rate = 48_000u32;
        let freq = 1_000.0f32;

        let sine: Vec<f32> = (0..FFT_SIZE)
            .map(|n| (2.0 * PI * freq * n as f32 / sample_rate as f32).sin())
            .collect();

        // Feed a few frames so attack smoothing reaches steady-state
        let mut bins = Vec::new();
        for _ in 0..6 {
            bins = fft.process(&sine, sample_rate);
        }

        assert_eq!(bins.len(), SPECTRUM_BANDS);

        let expected_bin = FftProcessor::band_index_for_frequency(freq);
        let (peak_bin, &peak_val) = bins
            .iter()
            .enumerate()
            .max_by(|a, b| a.1.partial_cmp(b.1).unwrap())
            .unwrap();

        assert!(
            peak_bin.abs_diff(expected_bin) <= 1,
            "Expected peak near bin {expected_bin}, got bin {peak_bin} (value {peak_val})"
        );
        assert!(peak_val > 0.85, "Expected strong peak > 0.85, got {peak_val}");
        assert!(bins[0] < 0.15, "Low bass bin should stay quiet, got {}", bins[0]);
        assert!(
            bins[SPECTRUM_BANDS - 1] < 0.15,
            "Ultra-high bin should stay quiet, got {}",
            bins[SPECTRUM_BANDS - 1]
        );
    }

    #[test]
    fn silence_stays_zero_and_release_decays_smoothly() {
        let mut fft = FftProcessor::new();
        let silence = vec![0.0f32; FFT_SIZE];
        let bins = fft.process(&silence, 48_000);
        assert!(bins.iter().all(|&v| v == 0.0));

        let tone: Vec<f32> = (0..FFT_SIZE)
            .map(|n| (2.0 * PI * 440.0 * n as f32 / 48_000.0).sin())
            .collect();
        let energized = fft.process(&tone, 48_000);
        let peak_before = energized.iter().copied().fold(0.0f32, f32::max);
        assert!(peak_before > 0.5);

        let decayed = fft.decay_silence();
        let peak_after = decayed.iter().copied().fold(0.0f32, f32::max);
        assert!(peak_after < peak_before && peak_after > 0.0);
    }
}
