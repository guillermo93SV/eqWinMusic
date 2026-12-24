/// Exponential one-pole parameter smoother preventing zipper noise on live UI changes.
#[derive(Debug, Clone, Copy)]
pub struct ParameterSmoother {
    current: f64,
    target: f64,
    coeff: f64,
}

impl ParameterSmoother {
    /// Creates a smoother initialized to `initial_value` with a default 10 ms time constant at 48 kHz.
    pub fn new(initial_value: f64) -> Self {
        let mut smoother = Self {
            current: initial_value,
            target: initial_value,
            coeff: 1.0,
        };
        smoother.configure(48_000.0, 10.0);
        smoother
    }

    /// Updates the smoothing coefficient for `sample_rate` Hz and `time_ms` time constant.
    pub fn configure(&mut self, sample_rate: f64, time_ms: f64) {
        let sr = sample_rate.max(1.0);
        let tau_samples = (time_ms.max(0.05) * 0.001) * sr;
        self.coeff = (1.0 - (-1.0 / tau_samples).exp()).clamp(1e-6, 1.0);
    }

    /// Sets the target value to glide smoothly toward.
    #[inline]
    pub fn set_target(&mut self, target: f64) {
        if target.is_finite() {
            self.target = target;
        }
    }

    /// Immediately snaps both current and target values without smoothing.
    #[inline]
    pub fn snap_to(&mut self, value: f64) {
        let safe = if value.is_finite() { value } else { 0.0 };
        self.current = safe;
        self.target = safe;
    }

    /// Advances the smoother by one sample and returns the new smoothed value.
    #[inline]
    pub fn next(&mut self) -> f64 {
        let diff = self.target - self.current;
        if diff.abs() < 1e-12 {
            self.current = self.target;
        } else {
            self.current += self.coeff * diff;
        }
        self.current
    }

    #[inline]
    pub fn current(&self) -> f64 {
        self.current
    }

    #[inline]
    pub fn target(&self) -> f64 {
        self.target
    }
}
