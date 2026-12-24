/// Default silence duration (in seconds) before entering Bluetooth battery-saving standby.
pub const DEFAULT_SILENCE_TIMEOUT_SECS: f32 = 8.0;

/// Default peak amplitude threshold (~ -72 dBFS) below which a block is treated as digital silence.
pub const DEFAULT_SILENCE_THRESHOLD_LINEAR: f32 = 0.00025;

/// Activity state tracked by [`IdleSilenceDetector`] for power-saving standby transitions.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SilenceState {
    Active,
    IdleStandby,
}

/// Real-time, zero-allocation digital silence detector for Bluetooth A2DP battery savings.
///
/// Tracks consecutive frames whose peak sample stays at or below a configurable linear threshold
/// (default `-72 dBFS` / `0.00025`). Transitions to [`SilenceState::IdleStandby`] once the
/// silence timeout elapses and wakes instantly to [`SilenceState::Active`] on the first audible
/// block.
#[derive(Debug, Clone)]
pub struct IdleSilenceDetector {
    timeout_frames: u64,
    threshold_linear: f32,
    silent_frames: u64,
    state: SilenceState,
}

impl IdleSilenceDetector {
    /// Creates a silence detector for `sample_rate` Hz with explicit timeout and linear threshold.
    pub fn new(sample_rate: u32, silence_timeout_secs: f32, threshold_linear: f32) -> Self {
        let safe_rate = sample_rate.max(1) as f64;
        let safe_secs = if silence_timeout_secs.is_finite() && silence_timeout_secs > 0.0 {
            silence_timeout_secs as f64
        } else {
            0.0
        };
        let timeout_frames = if safe_secs > 0.0 {
            (safe_rate * safe_secs).round().max(1.0) as u64
        } else {
            0
        };
        let safe_threshold = if threshold_linear.is_finite() {
            threshold_linear.max(0.0)
        } else {
            DEFAULT_SILENCE_THRESHOLD_LINEAR
        };

        Self {
            timeout_frames,
            threshold_linear: safe_threshold,
            silent_frames: 0,
            state: SilenceState::Active,
        }
    }

    /// Creates a detector with eqWinMusic defaults: `8.0` seconds timeout and `-72 dBFS` (`0.00025`).
    pub fn default_for_rate(sample_rate: u32) -> Self {
        Self::new(
            sample_rate,
            DEFAULT_SILENCE_TIMEOUT_SECS,
            DEFAULT_SILENCE_THRESHOLD_LINEAR,
        )
    }

    /// Resets accumulated silence and forces the detector back into [`SilenceState::Active`].
    pub fn reset(&mut self) {
        self.silent_frames = 0;
        self.state = SilenceState::Active;
    }

    /// Observes an interleaved audio block and returns the updated [`SilenceState`].
    ///
    /// Performs zero allocations and exits early as soon as any sample exceeds `threshold_linear`.
    pub fn observe_block(
        &mut self,
        interleaved: &[f32],
        frames: usize,
        channels: usize,
    ) -> SilenceState {
        if frames == 0 || channels == 0 {
            return self.state;
        }

        let sample_count = frames.saturating_mul(channels).min(interleaved.len());
        let has_signal = interleaved[..sample_count]
            .iter()
            .any(|&sample| sample.is_finite() && sample.abs() > self.threshold_linear);

        if has_signal {
            self.silent_frames = 0;
            self.state = SilenceState::Active;
            return SilenceState::Active;
        }

        self.silent_frames = self.silent_frames.saturating_add(frames as u64);
        if self.silent_frames >= self.timeout_frames {
            self.state = SilenceState::IdleStandby;
        }
        self.state
    }

    /// Returns `true` when the detector is currently in [`SilenceState::IdleStandby`].
    pub fn is_idle(&self) -> bool {
        matches!(self.state, SilenceState::IdleStandby)
    }

    /// Returns the current [`SilenceState`].
    pub fn state(&self) -> SilenceState {
        self.state
    }

    /// Returns the configured timeout expressed in audio frames.
    pub fn timeout_frames(&self) -> u64 {
        self.timeout_frames
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn enters_idle_standby_after_eight_seconds_of_digital_silence_and_wakes_in_one_block() {
        let sample_rate = 48_000u32;
        let channels = 2usize;
        let block_frames = 480usize; // 10 ms per block -> 800 blocks == 8.0 s
        let silent_block = vec![0.0f32; block_frames * channels];

        let mut detector = IdleSilenceDetector::default_for_rate(sample_rate);
        assert_eq!(detector.timeout_frames(), 384_000);
        assert!(!detector.is_idle());

        // 7.99 seconds of silence must still remain Active
        for _ in 0..799 {
            let state = detector.observe_block(&silent_block, block_frames, channels);
            assert_eq!(state, SilenceState::Active);
            assert!(!detector.is_idle());
        }

        // 800th silent block reaches 8.0 seconds -> IdleStandby
        let standby = detector.observe_block(&silent_block, block_frames, channels);
        assert_eq!(standby, SilenceState::IdleStandby);
        assert!(detector.is_idle());

        // A single block containing an audible sample (> -72 dBFS) wakes immediately
        let mut wake_block = vec![0.0f32; block_frames * channels];
        if let Some(last) = wake_block.last_mut() {
            *last = -0.001; // -60 dBFS on final sample
        }
        let woke = detector.observe_block(&wake_block, block_frames, channels);
        assert_eq!(woke, SilenceState::Active);
        assert!(!detector.is_idle());

        // Counter was reset, so another single silent block stays Active
        let still_active = detector.observe_block(&silent_block, block_frames, channels);
        assert_eq!(still_active, SilenceState::Active);
    }

    #[test]
    fn sub_threshold_dither_noise_still_transitions_to_standby() {
        let mut detector = IdleSilenceDetector::new(48_000, 0.05, DEFAULT_SILENCE_THRESHOLD_LINEAR);
        // 0.0002 is strictly below 0.00025 threshold
        let quiet_noise = vec![0.0002f32; 480 * 2];

        for _ in 0..4 {
            assert_eq!(
                detector.observe_block(&quiet_noise, 480, 2),
                SilenceState::Active
            );
        }
        assert_eq!(
            detector.observe_block(&quiet_noise, 480, 2),
            SilenceState::IdleStandby
        );

        detector.reset();
        assert_eq!(detector.state(), SilenceState::Active);
        assert!(!detector.is_idle());
    }

    #[test]
    fn ignores_empty_blocks_without_mutating_state() {
        let mut detector = IdleSilenceDetector::new(48_000, 0.01, 0.00025);
        assert_eq!(detector.observe_block(&[], 0, 2), SilenceState::Active);
        assert!(!detector.is_idle());
    }
}
