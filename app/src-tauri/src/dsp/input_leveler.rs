use crate::domain::models::{InputLevelerDto, LevelerSpeed};
use crate::dsp::processor::AudioProcessor;
use crate::dsp::smoother::ParameterSmoother;

const SILENT_FLOOR_DBFS: f64 = -60.0;
const SILENCE_GATE_DBFS: f64 = -48.0;
const MAX_ATTENUATION_DB: f64 = -12.0;
const PEAK_SAFETY_CEILING_DBFS: f64 = -1.0;
const RMS_WINDOW_SECS: f64 = 0.350;
const GATE_RELAX_SECS: f64 = 2.0;

/// Real-time OOP Input Auto-Leveler / Loudness Normalizer (`AudioProcessor`, zero allocations).
///
/// Always tracks a 350 ms stereo RMS input loudness window (even when disabled) so the UI meter
/// stays live. When enabled, rides input loudness smoothly toward `target_dbfs` using asymmetric
/// ballistics (`Gentle` / `Normal` / `Fast`), a `-48 dBFS` silence gate preventing noise-floor
/// pumping, a fast `-1.0 dBFS` peak safety guard, and a click-free 10 ms enable/disable crossfade.
pub struct InputLevelerStage {
    enabled: bool,
    target_dbfs: f64,
    max_boost_db: f64,
    speed: LevelerSpeed,
    sample_rate: f64,

    // Always-on 350 ms stereo RMS analyzer & fast peak guard
    rms_coeff: f64,
    rms_sq: f64,
    peak_attack_coeff: f64,
    peak_release_coeff: f64,
    fast_peak_env: f64,

    // Asymmetric gain riding ballistics
    rise_coeff: f64,
    duck_coeff: f64,
    gate_relax_coeff: f64,
    smoothed_gain_db: f64,
    enable_mix: ParameterSmoother,

    // Live telemetry
    last_measured_dbfs: f32,
    last_applied_gain_db: f32,
}

impl Default for InputLevelerStage {
    fn default() -> Self {
        Self::new()
    }
}

impl InputLevelerStage {
    pub fn new() -> Self {
        let defaults = InputLevelerDto::default();
        let mut stage = Self {
            enabled: defaults.enabled,
            target_dbfs: defaults.target_dbfs as f64,
            max_boost_db: defaults.max_boost_db as f64,
            speed: defaults.speed,
            sample_rate: 48_000.0,
            rms_coeff: 0.001,
            rms_sq: 0.0,
            peak_attack_coeff: 0.1,
            peak_release_coeff: 0.001,
            fast_peak_env: 0.0,
            rise_coeff: 0.001,
            duck_coeff: 0.001,
            gate_relax_coeff: 0.0001,
            smoothed_gain_db: 0.0,
            enable_mix: ParameterSmoother::new(0.0),
            last_measured_dbfs: SILENT_FLOOR_DBFS as f32,
            last_applied_gain_db: 0.0,
        };
        stage.prepare(48_000.0, 2);
        stage
    }

    /// Updates Input Auto-Leveler parameters safely without heap allocations.
    pub fn configure(&mut self, dto: &InputLevelerDto) {
        let safe = dto.sanitized();
        let speed_changed = self.speed != safe.speed;

        self.enabled = safe.enabled;
        self.target_dbfs = safe.target_dbfs as f64;
        self.max_boost_db = safe.max_boost_db as f64;
        self.speed = safe.speed;
        self.enable_mix.set_target(if safe.enabled { 1.0 } else { 0.0 });

        if speed_changed {
            self.recompute_ballistics();
        }
    }

    /// Returns the live short-term input RMS loudness in dBFS (`[-60.0, 0.0]`).
    pub fn input_rms_dbfs(&self) -> f32 {
        self.last_measured_dbfs
    }

    /// Returns the currently applied signed gain in dB (positive = boost, negative = duck).
    pub fn current_gain_db(&self) -> f32 {
        self.last_applied_gain_db
    }

    fn recompute_ballistics(&mut self) {
        let sr = self.sample_rate.max(8_000.0);
        let (rise_ms, duck_ms) = match self.speed {
            LevelerSpeed::Gentle => (1200.0, 140.0),
            LevelerSpeed::Normal => (650.0, 80.0),
            LevelerSpeed::Fast => (280.0, 40.0),
        };
        self.rise_coeff = time_constant_coeff(rise_ms * 0.001, sr);
        self.duck_coeff = time_constant_coeff(duck_ms * 0.001, sr);
        self.gate_relax_coeff = time_constant_coeff(GATE_RELAX_SECS, sr);
    }
}

impl AudioProcessor for InputLevelerStage {
    fn prepare(&mut self, sample_rate: f64, _channels: usize) {
        let sr = sample_rate.max(8_000.0);
        self.sample_rate = sr;
        self.rms_coeff = time_constant_coeff(RMS_WINDOW_SECS, sr);
        self.peak_attack_coeff = time_constant_coeff(0.001, sr);
        self.peak_release_coeff = time_constant_coeff(0.120, sr);
        self.enable_mix.configure(sr, 10.0);
        self.recompute_ballistics();
    }

    fn reset(&mut self) {
        self.rms_sq = 0.0;
        self.fast_peak_env = 0.0;
        self.smoothed_gain_db = 0.0;
        self.last_measured_dbfs = SILENT_FLOOR_DBFS as f32;
        self.last_applied_gain_db = 0.0;
        self.enable_mix.snap_to(if self.enabled { 1.0 } else { 0.0 });
    }

    fn process_block(&mut self, interleaved: &mut [f32], frames: usize, channels: usize) {
        if frames == 0 || channels == 0 {
            return;
        }
        let sample_count = frames * channels;
        if interleaved.len() < sample_count {
            return;
        }

        let fully_disabled = !self.enabled && self.enable_mix.current() < 1e-6;
        let mut measured_dbfs = SILENT_FLOOR_DBFS;
        let mut applied_db = 0.0_f64;

        for frame in 0..frames {
            let base = frame * channels;

            // 1. Always-on 350 ms stereo RMS loudness analyzer & fast peak envelope
            let l = sanitize_f64(interleaved[base]);
            let r = if channels >= 2 {
                sanitize_f64(interleaved[base + 1])
            } else {
                l
            };
            let power = 0.5 * (l * l + r * r);
            self.rms_sq += self.rms_coeff * (power - self.rms_sq);
            if self.rms_sq < 1e-18 {
                self.rms_sq = 0.0;
            }

            let rms = self.rms_sq.sqrt();
            measured_dbfs = if rms > 1e-6 {
                (20.0 * rms.log10()).clamp(SILENT_FLOOR_DBFS, 0.0)
            } else {
                SILENT_FLOOR_DBFS
            };

            let mut frame_peak = l.abs().max(r.abs());
            for ch in 2..channels {
                frame_peak = frame_peak.max(sanitize_f64(interleaved[base + ch]).abs());
            }
            if frame_peak > self.fast_peak_env {
                self.fast_peak_env += self.peak_attack_coeff * (frame_peak - self.fast_peak_env);
            } else {
                self.fast_peak_env += self.peak_release_coeff * (frame_peak - self.fast_peak_env);
                if self.fast_peak_env < 1e-12 {
                    self.fast_peak_env = 0.0;
                }
            }

            if fully_disabled {
                // Keep gain smoothly relaxed to 0 dB while returning bit-exact passthrough audio
                self.smoothed_gain_db = 0.0;
                continue;
            }

            // 2. Smart silence / quiet-intro gate (-48 dBFS) & asymmetric loudness riding
            if measured_dbfs < SILENCE_GATE_DBFS {
                self.smoothed_gain_db += self.gate_relax_coeff * (0.0 - self.smoothed_gain_db);
                if self.smoothed_gain_db.abs() < 1e-4 {
                    self.smoothed_gain_db = 0.0;
                }
            } else {
                let raw_desired_db =
                    (self.target_dbfs - measured_dbfs).clamp(MAX_ATTENUATION_DB, self.max_boost_db);
                let peak_dbfs = if self.fast_peak_env > 1e-6 {
                    20.0 * self.fast_peak_env.log10()
                } else {
                    SILENT_FLOOR_DBFS
                };
                let peak_safe_max_db =
                    (PEAK_SAFETY_CEILING_DBFS - peak_dbfs).clamp(MAX_ATTENUATION_DB, self.max_boost_db);
                let desired_db = raw_desired_db.min(peak_safe_max_db);

                let coeff = if desired_db > self.smoothed_gain_db {
                    self.rise_coeff
                } else {
                    self.duck_coeff
                };
                self.smoothed_gain_db += coeff * (desired_db - self.smoothed_gain_db);
            }

            // 3. Click-free 10 ms enable/disable crossfade
            let mix = self.enable_mix.next();
            applied_db = self.smoothed_gain_db * mix;
            let linear_gain = 10.0_f64.powf(applied_db / 20.0) as f32;

            for ch in 0..channels {
                let raw = interleaved[base + ch];
                interleaved[base + ch] = if raw.is_finite() {
                    raw * linear_gain
                } else {
                    0.0
                };
            }
        }

        self.last_measured_dbfs = measured_dbfs as f32;
        self.last_applied_gain_db = if fully_disabled {
            0.0
        } else {
            applied_db as f32
        };
    }

    fn set_enabled(&mut self, enabled: bool) {
        self.enabled = enabled;
        self.enable_mix.set_target(if enabled { 1.0 } else { 0.0 });
    }

    fn is_enabled(&self) -> bool {
        self.enabled
    }
}

#[inline]
fn time_constant_coeff(tau_secs: f64, sample_rate: f64) -> f64 {
    let tau_samples = (tau_secs * sample_rate).max(1.0);
    (1.0 - (-1.0 / tau_samples).exp()).clamp(1e-7, 1.0)
}

#[inline]
fn sanitize_f64(value: f32) -> f64 {
    if value.is_finite() {
        (value as f64).clamp(-16.0, 16.0)
    } else {
        0.0
    }
}

#[cfg(test)]
mod tests {
    use std::f64::consts::PI;

    use super::*;

    /// Generates a stereo sine wave whose RMS equals `rms_dbfs` dBFS.
    fn generate_stereo_sine_at_rms_dbfs(
        freq_hz: f64,
        sample_rate: f64,
        secs: f64,
        rms_dbfs: f64,
    ) -> Vec<f32> {
        let frames = (sample_rate * secs) as usize;
        // Peak of a sine wave is RMS * sqrt(2)
        let peak = 10.0_f64.powf(rms_dbfs / 20.0) * std::f64::consts::SQRT_2;
        let mut out = Vec::with_capacity(frames * 2);
        for n in 0..frames {
            let s = (peak * (2.0 * PI * freq_hz * n as f64 / sample_rate).sin()) as f32;
            out.push(s);
            out.push(s);
        }
        out
    }

    fn measure_rms_dbfs(interleaved: &[f32]) -> f64 {
        if interleaved.is_empty() {
            return -60.0;
        }
        let sum_sq: f64 = interleaved.iter().map(|&s| (s as f64) * (s as f64)).sum();
        let rms = (sum_sq / interleaved.len() as f64).sqrt();
        if rms > 1e-6 {
            20.0 * rms.log10()
        } else {
            -60.0
        }
    }

    #[test]
    fn boosts_quiet_song_toward_target_dbfs_cleanly() {
        let sr = 48_000.0;
        let mut buf = generate_stereo_sine_at_rms_dbfs(440.0, sr, 2.5, -26.0);

        let mut leveler = InputLevelerStage::new();
        leveler.prepare(sr, 2);
        leveler.configure(&InputLevelerDto {
            enabled: true,
            target_dbfs: -14.0,
            max_boost_db: 10.0,
            speed: LevelerSpeed::Fast,
        });
        leveler.reset();

        for chunk in buf.chunks_mut(512 * 2) {
            let f = chunk.len() / 2;
            leveler.process_block(chunk, f, 2);
        }

        let gain_db = leveler.current_gain_db();
        let tail_start = (buf.len() * 3) / 4;
        let out_rms_dbfs = measure_rms_dbfs(&buf[tail_start..]);

        assert!(
            gain_db > 8.0 && gain_db <= 10.05,
            "Expected quiet -26 dBFS song to receive > +8 dB boost (capped at +10 dB), got {gain_db:.2} dB"
        );
        assert!(
            (out_rms_dbfs - (-14.0)).abs() <= 2.5,
            "Expected output RMS within ±2.5 dB of -14 dBFS, got {out_rms_dbfs:.2} dBFS"
        );
    }

    #[test]
    fn ducks_hot_loud_song_smoothly_toward_target_dbfs() {
        let sr = 48_000.0;
        let mut buf = generate_stereo_sine_at_rms_dbfs(440.0, sr, 2.0, -7.0);

        let mut leveler = InputLevelerStage::new();
        leveler.prepare(sr, 2);
        leveler.configure(&InputLevelerDto {
            enabled: true,
            target_dbfs: -14.0,
            max_boost_db: 9.0,
            speed: LevelerSpeed::Normal,
        });
        leveler.reset();

        for chunk in buf.chunks_mut(512 * 2) {
            let f = chunk.len() / 2;
            leveler.process_block(chunk, f, 2);
        }

        let gain_db = leveler.current_gain_db();
        let tail_start = (buf.len() * 3) / 4;
        let out_rms_dbfs = measure_rms_dbfs(&buf[tail_start..]);

        assert!(
            gain_db < -4.0,
            "Expected loud -7 dBFS song to be ducked (< -4 dB), got {gain_db:.2} dB"
        );
        assert!(
            (out_rms_dbfs - (-14.0)).abs() <= 1.5,
            "Expected hot song output RMS near -14 dBFS, got {out_rms_dbfs:.2} dBFS"
        );
    }

    #[test]
    fn silence_gate_never_boosts_background_noise_floor() {
        let sr = 48_000.0;
        let mut buf = generate_stereo_sine_at_rms_dbfs(300.0, sr, 2.0, -55.0);

        let mut leveler = InputLevelerStage::new();
        leveler.prepare(sr, 2);
        leveler.configure(&InputLevelerDto {
            enabled: true,
            target_dbfs: -14.0,
            max_boost_db: 12.0,
            speed: LevelerSpeed::Fast,
        });
        leveler.reset();

        for chunk in buf.chunks_mut(512 * 2) {
            let f = chunk.len() / 2;
            leveler.process_block(chunk, f, 2);
        }

        assert!(
            leveler.current_gain_db().abs() < 0.2,
            "Silence gate must never boost -55 dBFS noise floor, got {:.3} dB",
            leveler.current_gain_db()
        );
    }

    #[test]
    fn disabled_mode_is_bit_exact_passthrough_while_reporting_live_input_rms() {
        let sr = 48_000.0;
        let input = generate_stereo_sine_at_rms_dbfs(1_000.0, sr, 1.5, -18.0);
        let mut out = input.clone();

        let mut leveler = InputLevelerStage::new();
        leveler.prepare(sr, 2);
        leveler.configure(&InputLevelerDto {
            enabled: false,
            target_dbfs: -14.0,
            max_boost_db: 9.0,
            speed: LevelerSpeed::Normal,
        });
        leveler.reset();

        for chunk in out.chunks_mut(512 * 2) {
            let f = chunk.len() / 2;
            leveler.process_block(chunk, f, 2);
        }

        assert_eq!(out, input, "Disabled InputLevelerStage must be bit-exact passthrough");
        assert_eq!(leveler.current_gain_db(), 0.0);
        assert!(
            (leveler.input_rms_dbfs() - (-18.0)).abs() < 0.8,
            "Disabled InputLevelerStage must still report live input RMS (-18 dBFS), got {:.2}",
            leveler.input_rms_dbfs()
        );
    }
}
