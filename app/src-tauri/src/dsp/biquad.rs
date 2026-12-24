use std::f64::consts::PI;

use crate::domain::models::FilterType;

/// Normalized 64-bit biquad IIR filter coefficients (`a0 = 1.0`).
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct BiquadCoefficients {
    pub b0: f64,
    pub b1: f64,
    pub b2: f64,
    pub a1: f64,
    pub a2: f64,
}

impl Default for BiquadCoefficients {
    fn default() -> Self {
        Self::identity()
    }
}

impl BiquadCoefficients {
    /// Unity passthrough coefficients (`y[n] = x[n]`).
    pub const fn identity() -> Self {
        Self {
            b0: 1.0,
            b1: 0.0,
            b2: 0.0,
            a1: 0.0,
            a2: 0.0,
        }
    }

    /// Computes RBJ Audio EQ Cookbook coefficients in 64-bit floating point for all 8 filter types.
    pub fn from_params(
        filter_type: FilterType,
        freq_hz: f64,
        gain_db: f64,
        q_factor: f64,
        sample_rate: f64,
    ) -> Self {
        let sr = sample_rate.max(8_000.0);
        let max_freq = (sr * 0.48).max(20.0);
        let freq = if freq_hz.is_finite() {
            freq_hz.clamp(10.0, max_freq)
        } else {
            1_000.0
        };
        let gain = if gain_db.is_finite() {
            gain_db.clamp(-24.0, 24.0)
        } else {
            0.0
        };
        let q = if q_factor.is_finite() {
            q_factor.clamp(0.1, 20.0)
        } else {
            1.0
        };

        let w0 = 2.0 * PI * freq / sr;
        let cos_w0 = w0.cos();
        let sin_w0 = w0.sin();
        let alpha = sin_w0 / (2.0 * q);
        let amp = 10.0_f64.powf(gain / 40.0);

        let (b0, b1, b2, a0, a1, a2) = match filter_type {
            FilterType::Peaking => (
                1.0 + alpha * amp,
                -2.0 * cos_w0,
                1.0 - alpha * amp,
                1.0 + alpha / amp,
                -2.0 * cos_w0,
                1.0 - alpha / amp,
            ),
            FilterType::LowShelf => {
                let two_sqrt_a_alpha = 2.0 * amp.sqrt() * alpha;
                let a_plus_1 = amp + 1.0;
                let a_minus_1 = amp - 1.0;
                (
                    amp * (a_plus_1 - a_minus_1 * cos_w0 + two_sqrt_a_alpha),
                    2.0 * amp * (a_minus_1 - a_plus_1 * cos_w0),
                    amp * (a_plus_1 - a_minus_1 * cos_w0 - two_sqrt_a_alpha),
                    a_plus_1 + a_minus_1 * cos_w0 + two_sqrt_a_alpha,
                    -2.0 * (a_minus_1 + a_plus_1 * cos_w0),
                    a_plus_1 + a_minus_1 * cos_w0 - two_sqrt_a_alpha,
                )
            }
            FilterType::HighShelf => {
                let two_sqrt_a_alpha = 2.0 * amp.sqrt() * alpha;
                let a_plus_1 = amp + 1.0;
                let a_minus_1 = amp - 1.0;
                (
                    amp * (a_plus_1 + a_minus_1 * cos_w0 + two_sqrt_a_alpha),
                    -2.0 * amp * (a_minus_1 + a_plus_1 * cos_w0),
                    amp * (a_plus_1 + a_minus_1 * cos_w0 - two_sqrt_a_alpha),
                    a_plus_1 - a_minus_1 * cos_w0 + two_sqrt_a_alpha,
                    2.0 * (a_minus_1 - a_plus_1 * cos_w0),
                    a_plus_1 - a_minus_1 * cos_w0 - two_sqrt_a_alpha,
                )
            }
            FilterType::LowPass => (
                (1.0 - cos_w0) * 0.5,
                1.0 - cos_w0,
                (1.0 - cos_w0) * 0.5,
                1.0 + alpha,
                -2.0 * cos_w0,
                1.0 - alpha,
            ),
            FilterType::HighPass => (
                (1.0 + cos_w0) * 0.5,
                -(1.0 + cos_w0),
                (1.0 + cos_w0) * 0.5,
                1.0 + alpha,
                -2.0 * cos_w0,
                1.0 - alpha,
            ),
            FilterType::Notch => (
                1.0,
                -2.0 * cos_w0,
                1.0,
                1.0 + alpha,
                -2.0 * cos_w0,
                1.0 - alpha,
            ),
            FilterType::BandPass => (
                alpha,
                0.0,
                -alpha,
                1.0 + alpha,
                -2.0 * cos_w0,
                1.0 - alpha,
            ),
            FilterType::AllPass => (
                1.0 - alpha,
                -2.0 * cos_w0,
                1.0 + alpha,
                1.0 + alpha,
                -2.0 * cos_w0,
                1.0 - alpha,
            ),
        };

        if !a0.is_finite() || a0.abs() < 1e-12 {
            return Self::identity();
        }

        let inv_a0 = 1.0 / a0;
        let normalized = Self {
            b0: b0 * inv_a0,
            b1: b1 * inv_a0,
            b2: b2 * inv_a0,
            a1: a1 * inv_a0,
            a2: a2 * inv_a0,
        };

        if normalized.b0.is_finite()
            && normalized.b1.is_finite()
            && normalized.b2.is_finite()
            && normalized.a1.is_finite()
            && normalized.a2.is_finite()
        {
            normalized
        } else {
            Self::identity()
        }
    }
}

/// Per-channel Transposed Direct Form II (TDF-II) 64-bit biquad filter with denormal/NaN guards.
#[derive(Debug, Clone, Copy, Default)]
pub struct BiquadFilter {
    z1: f64,
    z2: f64,
}

impl BiquadFilter {
    pub const fn new() -> Self {
        Self { z1: 0.0, z2: 0.0 }
    }

    #[inline]
    pub fn reset(&mut self) {
        self.z1 = 0.0;
        self.z2 = 0.0;
    }

    #[inline]
    pub fn process_sample(&mut self, input: f64, c: &BiquadCoefficients) -> f64 {
        let x = if input.is_finite() { input } else { 0.0 };
        let y = c.b0 * x + self.z1;
        let next_z1 = c.b1 * x - c.a1 * y + self.z2;
        let next_z2 = c.b2 * x - c.a2 * y;

        if !y.is_finite() || !next_z1.is_finite() || !next_z2.is_finite() {
            self.reset();
            return 0.0;
        }

        self.z1 = flush_denormal(next_z1);
        self.z2 = flush_denormal(next_z2);
        y
    }
}

#[inline]
fn flush_denormal(value: f64) -> f64 {
    if value.abs() < 1e-24 {
        0.0
    } else {
        value
    }
}
