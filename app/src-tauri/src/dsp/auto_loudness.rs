use crate::domain::models::{AutoLoudnessDto, FilterType};
use crate::dsp::biquad::{BiquadCoefficients, BiquadFilter};
use crate::dsp::processor::AudioProcessor;
use crate::dsp::smoother::ParameterSmoother;

const MAX_CHANNELS: usize = 8;
const VOLUME_THRESHOLD: f64 = 0.65;
const VOLUME_FLOOR: f64 = 0.05;
const VOLUME_SPAN: f64 = VOLUME_THRESHOLD - VOLUME_FLOOR; // 0.60
const CURVE_EXPONENT: f64 = 1.25;
const MAX_BASS_BOOST_DB: f64 = 8.5;
const MAX_TREBLE_BOOST_DB: f64 = 3.5;
const LOW_SHELF_HZ: f64 = 85.0;
const HIGH_SHELF_HZ: f64 = 10_000.0;
const SHELF_Q: f64 = 0.68;
const COEFF_UPDATE_STRIDE: usize = 32;
const COEFF_EPSILON_DB: f64 = 0.005;

/// Fletcher-Munson equal-loudness contour compensation stage (`AudioProcessor`, zero allocations).
///
/// Automatically applies smooth, volume-dependent low-shelf (`85 Hz`, `Q = 0.68`) and high-shelf
/// (`10 kHz`, `Q = 0.68`) compensation when system master volume drops below `65%`, remaining
/// completely transparent at normal listening levels (`>= 65%`) or when bypassed.
pub struct AutoLoudnessStage {
    enabled: bool,
    strength: f64,
    master_volume: f64,
    sample_rate: f64,
    low_filters: [BiquadFilter; MAX_CHANNELS],
    high_filters: [BiquadFilter; MAX_CHANNELS],
    low_coeffs: BiquadCoefficients,
    high_coeffs: BiquadCoefficients,
    applied_bass_db: f64,
    applied_treble_db: f64,
    bass_smoother: ParameterSmoother,
    treble_smoother: ParameterSmoother,
    wet_mix: ParameterSmoother,
    frames_until_coeff_refresh: usize,
}

impl Default for AutoLoudnessStage {
    fn default() -> Self {
        Self::new()
    }
}

impl AutoLoudnessStage {
    pub fn new() -> Self {
        let defaults = AutoLoudnessDto::default();
        let mut stage = Self {
            enabled: defaults.enabled,
            strength: defaults.strength as f64,
            master_volume: 0.8,
            sample_rate: 48_000.0,
            low_filters: [BiquadFilter::new(); MAX_CHANNELS],
            high_filters: [BiquadFilter::new(); MAX_CHANNELS],
            low_coeffs: BiquadCoefficients::identity(),
            high_coeffs: BiquadCoefficients::identity(),
            applied_bass_db: 0.0,
            applied_treble_db: 0.0,
            bass_smoother: ParameterSmoother::new(0.0),
            treble_smoother: ParameterSmoother::new(0.0),
            wet_mix: ParameterSmoother::new(0.0),
            frames_until_coeff_refresh: 0,
        };
        stage.prepare(48_000.0, 2);
        stage
    }

    /// Updates Auto-Loudness parameters safely without heap allocations.
    pub fn configure(&mut self, dto: &AutoLoudnessDto) {
        let safe = dto.sanitized();
        self.enabled = safe.enabled;
        self.strength = safe.strength as f64;
        self.wet_mix.set_target(if safe.enabled { 1.0 } else { 0.0 });
        self.update_target_boosts();
    }

    /// Updates the tracked Windows master volume (`0.0..=1.0`) driving the loudness contour.
    pub fn set_master_volume(&mut self, volume: f64) {
        let safe = if volume.is_finite() {
            volume.clamp(0.0, 1.0)
        } else {
            0.8
        };
        if (safe - self.master_volume).abs() < 1e-5 {
            return;
        }
        self.master_volume = safe;
        self.update_target_boosts();
    }

    /// Computes target `(bass_boost_db, treble_boost_db)` for the current state and volume.
    pub fn target_boosts_db(&self) -> (f64, f64) {
        if !self.enabled || self.master_volume >= VOLUME_THRESHOLD || self.strength <= 1e-6 {
            return (0.0, 0.0);
        }
        let clamped_vol = self.master_volume.clamp(VOLUME_FLOOR, VOLUME_THRESHOLD);
        let norm = (VOLUME_THRESHOLD - clamped_vol) / VOLUME_SPAN;
        let factor = norm.powf(CURVE_EXPONENT) * self.strength;
        (MAX_BASS_BOOST_DB * factor, MAX_TREBLE_BOOST_DB * factor)
    }

    fn update_target_boosts(&mut self) {
        let (bass_db, treble_db) = self.target_boosts_db();
        self.bass_smoother.set_target(bass_db);
        self.treble_smoother.set_target(treble_db);
    }

    fn refresh_coefficients(&mut self, bass_db: f64, treble_db: f64) {
        self.applied_bass_db = bass_db;
        self.applied_treble_db = treble_db;

        self.low_coeffs = if bass_db.abs() < 1e-4 {
            BiquadCoefficients::identity()
        } else {
            BiquadCoefficients::from_params(
                FilterType::LowShelf,
                LOW_SHELF_HZ,
                bass_db,
                SHELF_Q,
                self.sample_rate,
            )
        };

        self.high_coeffs = if treble_db.abs() < 1e-4 {
            BiquadCoefficients::identity()
        } else {
            BiquadCoefficients::from_params(
                FilterType::HighShelf,
                HIGH_SHELF_HZ,
                treble_db,
                SHELF_Q,
                self.sample_rate,
            )
        };
    }
}

impl AudioProcessor for AutoLoudnessStage {
    fn prepare(&mut self, sample_rate: f64, _channels: usize) {
        let sr = sample_rate.max(8_000.0);
        self.sample_rate = sr;
        self.bass_smoother.configure(sr, 25.0);
        self.treble_smoother.configure(sr, 25.0);
        self.wet_mix.configure(sr, 12.0);
        self.update_target_boosts();
        self.refresh_coefficients(self.bass_smoother.current(), self.treble_smoother.current());
    }

    fn reset(&mut self) {
        for ch in 0..MAX_CHANNELS {
            self.low_filters[ch].reset();
            self.high_filters[ch].reset();
        }
        let (bass_db, treble_db) = self.target_boosts_db();
        self.bass_smoother.snap_to(bass_db);
        self.treble_smoother.snap_to(treble_db);
        self.wet_mix.snap_to(if self.enabled { 1.0 } else { 0.0 });
        self.frames_until_coeff_refresh = 0;
        self.refresh_coefficients(bass_db, treble_db);
    }

    fn process_block(&mut self, interleaved: &mut [f32], frames: usize, channels: usize) {
        if frames == 0 || channels == 0 {
            return;
        }
        let sample_count = frames * channels;
        if interleaved.len() < sample_count {
            return;
        }

        // Fast bit-exact bypass once disabled and crossfade has settled
        if !self.enabled && self.wet_mix.current() < 1e-6 {
            return;
        }

        // Fast transparent pass-through when volume >= 65% and boosts have settled at 0 dB
        let boosts_settled_zero = self.bass_smoother.target().abs() < 1e-4
            && self.bass_smoother.current().abs() < 1e-4
            && self.treble_smoother.target().abs() < 1e-4
            && self.treble_smoother.current().abs() < 1e-4;
        if boosts_settled_zero {
            for _ in 0..frames {
                let _ = self.wet_mix.next();
            }
            if self.applied_bass_db.abs() >= 1e-4 || self.applied_treble_db.abs() >= 1e-4 {
                self.refresh_coefficients(0.0, 0.0);
            }
            return;
        }

        let active_channels = channels.min(MAX_CHANNELS);

        for frame in 0..frames {
            let bass_db = self.bass_smoother.next();
            let treble_db = self.treble_smoother.next();
            let wet = self.wet_mix.next();
            let dry_w = 1.0 - wet;

            if self.frames_until_coeff_refresh == 0 {
                if (bass_db - self.applied_bass_db).abs() > COEFF_EPSILON_DB
                    || (treble_db - self.applied_treble_db).abs() > COEFF_EPSILON_DB
                {
                    self.refresh_coefficients(bass_db, treble_db);
                }
                self.frames_until_coeff_refresh = COEFF_UPDATE_STRIDE;
            } else {
                self.frames_until_coeff_refresh -= 1;
            }

            let base = frame * channels;
            for ch in 0..active_channels {
                let raw = interleaved[base + ch];
                let dry = if raw.is_finite() { raw as f64 } else { 0.0 };
                let after_low = self.low_filters[ch].process_sample(dry, &self.low_coeffs);
                let processed = self.high_filters[ch].process_sample(after_low, &self.high_coeffs);
                interleaved[base + ch] = (dry * dry_w + processed * wet) as f32;
            }
        }
    }

    fn set_enabled(&mut self, enabled: bool) {
        self.enabled = enabled;
        self.wet_mix.set_target(if enabled { 1.0 } else { 0.0 });
        self.update_target_boosts();
    }

    fn is_enabled(&self) -> bool {
        self.enabled
    }
}

#[cfg(test)]
mod tests {
    use std::f64::consts::PI;

    use super::*;

    fn generate_stereo_sine(freq_hz: f64, sample_rate: f64, frames: usize, amp: f64) -> Vec<f32> {
        let mut out = Vec::with_capacity(frames * 2);
        for n in 0..frames {
            let s = (amp * (2.0 * PI * freq_hz * n as f64 / sample_rate).sin()) as f32;
            out.push(s);
            out.push(s);
        }
        out
    }

    fn rms(samples: &[f32]) -> f64 {
        let sum_sq: f64 = samples.iter().map(|&s| (s as f64) * (s as f64)).sum();
        (sum_sq / samples.len().max(1) as f64).sqrt()
    }

    fn measure_gain_db(stage: &mut AutoLoudnessStage, freq_hz: f64) -> f64 {
        let sr = 48_000.0;
        let frames = 9_600; // 200 ms so smoothers & shelves settle completely
        let dry = generate_stereo_sine(freq_hz, sr, frames, 0.2);
        let mut wet = dry.clone();

        stage.reset();
        stage.process_block(&mut wet, frames, 2);

        assert!(wet.iter().all(|s| s.is_finite()), "Output must stay finite");
        let start = frames; // steady-state second half
        20.0 * (rms(&wet[start..]) / rms(&dry[start..])).log10()
    }

    #[test]
    fn transparent_at_high_listening_volume_0_8() {
        let mut stage = AutoLoudnessStage::new();
        stage.prepare(48_000.0, 2);
        stage.configure(&AutoLoudnessDto {
            enabled: true,
            strength: 1.0,
        });
        stage.set_master_volume(0.8);
        stage.reset();

        assert_eq!(stage.target_boosts_db(), (0.0, 0.0));

        let dry = generate_stereo_sine(60.0, 48_000.0, 4_800, 0.25);
        let mut wet = dry.clone();
        stage.process_block(&mut wet, 4_800, 2);
        assert_eq!(wet, dry, "AutoLoudness must be transparent at volume 0.8");
    }

    #[test]
    fn boosts_bass_and_treble_while_staying_neutral_at_1khz_at_volume_0_2() {
        let mut stage = AutoLoudnessStage::new();
        stage.prepare(48_000.0, 2);
        stage.configure(&AutoLoudnessDto {
            enabled: true,
            strength: 1.0,
        });
        stage.set_master_volume(0.2);
        stage.reset();

        let gain_60hz = measure_gain_db(&mut stage, 60.0);
        let gain_1khz = measure_gain_db(&mut stage, 1_000.0);
        let gain_12khz = measure_gain_db(&mut stage, 12_000.0);

        assert!(
            (4.0..=8.0).contains(&gain_60hz),
            "Expected +4..+8 dB bass lift at 60 Hz (vol=0.2), got {gain_60hz:.2} dB"
        );
        assert!(
            gain_1khz.abs() < 0.35,
            "Expected neutral 1 kHz midrange (within ±0.35 dB), got {gain_1khz:.2} dB"
        );
        assert!(
            (1.5..=3.5).contains(&gain_12khz),
            "Expected +1.5..+3.5 dB treble lift at 12 kHz (vol=0.2), got {gain_12khz:.2} dB"
        );
    }

    #[test]
    fn disabled_mode_passes_audio_unchanged_and_handles_non_finite_volume() {
        let mut stage = AutoLoudnessStage::new();
        stage.prepare(48_000.0, 2);
        stage.set_master_volume(f64::NAN);
        stage.configure(&AutoLoudnessDto {
            enabled: false,
            strength: 1.0,
        });
        stage.reset();

        let dry = generate_stereo_sine(80.0, 48_000.0, 2_048, 0.3);
        let mut wet = dry.clone();
        stage.process_block(&mut wet, 2_048, 2);
        assert_eq!(wet, dry);
    }
}
