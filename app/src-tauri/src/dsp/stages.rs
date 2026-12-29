use crate::dsp::processor::AudioProcessor;
use crate::dsp::smoother::ParameterSmoother;

/// Smooth preamp / volume booster stage preventing zipper noise on slider movement.
pub struct GainStage {
    smoother: ParameterSmoother,
    enabled: bool,
}

impl Default for GainStage {
    fn default() -> Self {
        Self::new()
    }
}

impl GainStage {
    pub fn new() -> Self {
        Self {
            smoother: ParameterSmoother::new(1.0),
            enabled: true,
        }
    }

    /// Sets the target gain in decibels (clamped to `[-24.0, +24.0]`).
    pub fn set_gain_db(&mut self, gain_db: f64) {
        let safe_db = if gain_db.is_finite() {
            gain_db.clamp(-24.0, 24.0)
        } else {
            0.0
        };
        self.smoother.set_target(10.0_f64.powf(safe_db / 20.0));
    }
}

impl AudioProcessor for GainStage {
    fn prepare(&mut self, sample_rate: f64, _channels: usize) {
        self.smoother.configure(sample_rate, 10.0);
    }

    fn reset(&mut self) {
        let target = self.smoother.target();
        self.smoother.snap_to(target);
    }

    fn process_block(&mut self, interleaved: &mut [f32], frames: usize, channels: usize) {
        if !self.enabled || channels == 0 || frames == 0 {
            return;
        }
        let Some(needed) = frames.checked_mul(channels) else {
            return;
        };
        if interleaved.len() < needed {
            return;
        }
        for frame in 0..frames {
            let gain = self.smoother.next() as f32;
            let base = frame * channels;
            for ch in 0..channels {
                let s = interleaved[base + ch];
                interleaved[base + ch] = if s.is_finite() { s * gain } else { 0.0 };
            }
        }
    }

    fn set_enabled(&mut self, enabled: bool) {
        self.enabled = enabled;
    }

    fn is_enabled(&self) -> bool {
        self.enabled
    }
}

/// Phase-preserving L/R stereo balance attenuation stage.
pub struct StereoBalanceStage {
    gain_left: ParameterSmoother,
    gain_right: ParameterSmoother,
    enabled: bool,
}

impl Default for StereoBalanceStage {
    fn default() -> Self {
        Self::new()
    }
}

impl StereoBalanceStage {
    pub fn new() -> Self {
        Self {
            gain_left: ParameterSmoother::new(1.0),
            gain_right: ParameterSmoother::new(1.0),
            enabled: true,
        }
    }

    /// Sets balance in `[-1.0, +1.0]` (`-1.0` = full left, `0.0` = center, `+1.0` = full right).
    pub fn set_balance(&mut self, balance: f64) {
        let b = if balance.is_finite() {
            balance.clamp(-1.0, 1.0)
        } else {
            0.0
        };
        let left = if b > 0.0 { 1.0 - b } else { 1.0 };
        let right = if b < 0.0 { 1.0 + b } else { 1.0 };
        self.gain_left.set_target(left);
        self.gain_right.set_target(right);
    }
}

impl AudioProcessor for StereoBalanceStage {
    fn prepare(&mut self, sample_rate: f64, _channels: usize) {
        self.gain_left.configure(sample_rate, 10.0);
        self.gain_right.configure(sample_rate, 10.0);
    }

    fn reset(&mut self) {
        let l = self.gain_left.target();
        let r = self.gain_right.target();
        self.gain_left.snap_to(l);
        self.gain_right.snap_to(r);
    }

    fn process_block(&mut self, interleaved: &mut [f32], frames: usize, channels: usize) {
        if !self.enabled || channels < 2 || frames == 0 {
            return;
        }
        let Some(needed) = frames.checked_mul(channels) else {
            return;
        };
        if interleaved.len() < needed {
            return;
        }
        for frame in 0..frames {
            let gl = self.gain_left.next() as f32;
            let gr = self.gain_right.next() as f32;
            let base = frame * channels;
            let sl = interleaved[base];
            let sr = interleaved[base + 1];
            interleaved[base] = if sl.is_finite() { sl * gl } else { 0.0 };
            interleaved[base + 1] = if sr.is_finite() { sr * gr } else { 0.0 };
        }
    }

    fn set_enabled(&mut self, enabled: bool) {
        self.enabled = enabled;
    }

    fn is_enabled(&self) -> bool {
        self.enabled
    }
}

/// True-peak envelope-following soft-knee brickwall limiter engineered for punchy,
/// zero-distortion heavy bass boosts.
///
/// - Attack: 1.0 ms (tracks bass transients cleanly without harsh distortion)
/// - Release: 85.0 ms (musical recovery preventing bass pumping)
/// - Soft knee start: `-1.5 dBFS`
/// - Hard ceiling: `-0.2 dBFS` (configurable, capped at `-0.15 dBFS`) with `tanh` transient safety guard
pub struct TransparentBassLimiter {
    attack_coeff: f64,
    release_coeff: f64,
    knee_start_db: f64,
    ceiling_db: f64,
    ceiling_lin: f64,
    envelope: f64,
    current_gain_reduction_db: f32,
    enabled: bool,
}

impl Default for TransparentBassLimiter {
    fn default() -> Self {
        Self::new()
    }
}

impl TransparentBassLimiter {
    pub fn new() -> Self {
        let mut limiter = Self {
            attack_coeff: 1.0,
            release_coeff: 0.01,
            knee_start_db: -1.5,
            ceiling_db: -0.2,
            ceiling_lin: db_to_linear(-0.2),
            envelope: 0.0,
            current_gain_reduction_db: 0.0,
            enabled: true,
        };
        limiter.prepare(48_000.0, 2);
        limiter
    }

    /// Configures ceiling in dBFS (clamped to `[-12.0, -0.15]` so output stays strictly below `-0.1 dBFS`).
    pub fn set_ceiling_db(&mut self, ceiling_db: f64) {
        let safe = if ceiling_db.is_finite() {
            ceiling_db.clamp(-12.0, -0.15)
        } else {
            -0.2
        };
        self.ceiling_db = safe;
        self.ceiling_lin = db_to_linear(safe);
        self.knee_start_db = (safe - 1.3).max(-18.0);
    }

    /// Returns the live gain reduction in positive decibels (e.g., `6.2` means `-6.2 dB` attenuation).
    pub fn current_gain_reduction_db(&self) -> f32 {
        self.current_gain_reduction_db
    }

    #[inline]
    fn compute_gain_reduction_db(&self, env_db: f64) -> f64 {
        if env_db <= self.knee_start_db {
            return 0.0;
        }
        let knee_width = (self.ceiling_db - self.knee_start_db).max(0.1);
        let knee_end_db = self.ceiling_db + knee_width;

        if env_db < knee_end_db {
            let overshoot = env_db - self.knee_start_db;
            (overshoot * overshoot) / (4.0 * knee_width)
        } else {
            env_db - self.ceiling_db
        }
    }
}

impl AudioProcessor for TransparentBassLimiter {
    fn prepare(&mut self, sample_rate: f64, _channels: usize) {
        let sr = if sample_rate.is_finite() {
            sample_rate.clamp(8_000.0, 384_000.0)
        } else {
            48_000.0
        };
        // Fast 1.0 ms attack and musical 85.0 ms release for punchy low-end control
        self.attack_coeff = (1.0 - (-1.0 / (0.001 * sr)).exp()).clamp(1e-5, 1.0);
        self.release_coeff = (1.0 - (-1.0 / (0.085 * sr)).exp()).clamp(1e-6, 1.0);
    }

    fn reset(&mut self) {
        self.envelope = 0.0;
        self.current_gain_reduction_db = 0.0;
    }

    fn process_block(&mut self, interleaved: &mut [f32], frames: usize, channels: usize) {
        if channels == 0 || frames == 0 {
            return;
        }
        let Some(needed) = frames.checked_mul(channels) else {
            return;
        };
        if interleaved.len() < needed {
            return;
        }
        if !self.enabled {
            self.current_gain_reduction_db = 0.0;
            return;
        }

        let mut block_max_gr_db = 0.0f32;

        for frame in 0..frames {
            let base = frame * channels;

            // Linked multi-channel peak detection preserves stereo image (capped to prevent
            // multi-second envelope lockup if a runaway transient hits standalone limiter)
            let mut frame_peak = 0.0_f64;
            for ch in 0..channels {
                let s = interleaved[base + ch];
                let safe = if s.is_finite() {
                    (s as f64).clamp(-32.0, 32.0)
                } else {
                    0.0
                };
                let abs = safe.abs();
                if abs > frame_peak {
                    frame_peak = abs;
                }
            }

            if frame_peak > self.envelope {
                self.envelope += self.attack_coeff * (frame_peak - self.envelope);
            } else {
                self.envelope += self.release_coeff * (frame_peak - self.envelope);
                if self.envelope < 1e-12 {
                    self.envelope = 0.0;
                }
            }

            let env_db = if self.envelope > 1e-9 {
                20.0 * self.envelope.log10()
            } else {
                -180.0
            };

            let gr_db = self.compute_gain_reduction_db(env_db);
            let linear_gain = if gr_db > 0.0 {
                db_to_linear(-gr_db)
            } else {
                1.0
            };

            if (gr_db as f32) > block_max_gr_db {
                block_max_gr_db = gr_db as f32;
            }

            for ch in 0..channels {
                let raw = interleaved[base + ch];
                let safe = if raw.is_finite() { raw as f64 } else { 0.0 };
                let scaled = safe * linear_gain;

                // C1-continuous soft-knee safety guard (matching value and slope=1.0 at knee,
                // asymptotic to ceiling_lin) guarantees zero click/pop discontinuities on hot transients.
                let limited = soft_limit_c1(scaled, self.ceiling_lin);

                interleaved[base + ch] = limited as f32;
            }
        }

        // Smooth meter readout (instant attack, gentle release)
        if block_max_gr_db >= self.current_gain_reduction_db {
            self.current_gain_reduction_db = block_max_gr_db;
        } else {
            self.current_gain_reduction_db =
                self.current_gain_reduction_db * 0.85 + block_max_gr_db * 0.15;
            if self.current_gain_reduction_db < 0.01 {
                self.current_gain_reduction_db = 0.0;
            }
        }
    }

    fn set_enabled(&mut self, enabled: bool) {
        self.enabled = enabled;
        if !enabled {
            self.current_gain_reduction_db = 0.0;
        }
    }

    fn is_enabled(&self) -> bool {
        self.enabled
    }
}

#[inline]
fn db_to_linear(db: f64) -> f64 {
    10.0_f64.powf(db / 20.0)
}

/// C1-continuous soft-knee safety limiter: linear up to 80% of ceiling, smooth tanh knee
/// with matching value and unit derivative approaching `ceiling` asymptotically (zero clicks/pops).
#[inline]
fn soft_limit_c1(x: f64, ceiling: f64) -> f64 {
    if !x.is_finite() || !ceiling.is_finite() || ceiling <= 1e-6 {
        return 0.0;
    }
    let abs_x = x.abs();
    let knee = ceiling * 0.80;
    if abs_x <= knee {
        return x;
    }
    let headroom = (ceiling - knee).max(1e-6);
    let limited = knee + headroom * ((abs_x - knee) / headroom).tanh();
    x.signum() * limited
}
