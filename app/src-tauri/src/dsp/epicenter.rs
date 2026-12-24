use std::f64::consts::FRAC_PI_4;

use crate::domain::models::{EpicenterDto, FilterType};
use crate::dsp::biquad::{BiquadCoefficients, BiquadFilter};
use crate::dsp::equalizer_rack::MAX_DSP_CHANNELS;
use crate::dsp::processor::AudioProcessor;
use crate::dsp::smoother::ParameterSmoother;

const BUTTERWORTH_Q: f64 = 0.707_106_781_186_547_6;
const ZERO_CROSS_HYSTERESIS: f64 = 0.0005; // ~ -66 dBFS: catches soft streaming tracks cleanly
const NOISE_GATE_THRESHOLD: f64 = 0.0012;  // dead silent during pauses / quiet noise floor
const ENVELOPE_MAKEUP_DRIVE: f64 = 4.2;    // restores weak -24 dBFS bass energy to musical sub levels
const ENVELOPE_SOFT_CEILING: f64 = 0.68;
const WET_GAIN_SCALE: f64 = 2.2;           // calibrated so 35-55% is unmistakably felt on HT-S40R
const PARABASS_RESONANCE_DB: f64 = 6.0;    // classic AudioControl Para-BASS resonant contour at Sweep

/// Purist Digital Epicenter sub-harmonic bass restorer (`AudioProcessor`, zero allocations).
///
/// Signal flow modeled after the hardware AudioControl Epicenter + Para-BASS stage:
/// 1. Mono bass sum (`0.5 * (L + R)`)
/// 2. Musical BandPass detector centered at `2.0 * sweep_hz` (`Q = (1.05 / wide).clamp(0.55, 2.0)`)
///    + 55 Hz HighPass guard so upper-bass fundamentals trigger cleanly without sub rumble confusion
/// 3. Musical amplitude envelope follower (~3 ms attack / ~65 ms release) with soft-compressed
///    restoration makeup gain and noise-floor gate
/// 4. Hysteresis-guarded octave-down flip-flop divider (`f / 2`) modulated by restored envelope
/// 5. 4th-order Butterworth LowPass (`24 dB/oct`) for pure warm sinusoidal sub-bass reconstruction
/// 6. Authentic `Para-BASS` resonant Peaking contour tuned to `sweep_hz` with bandwidth `wide`
/// 7. 4th-order Butterworth PFM subsonic HighPass (`24 dB/oct`) at `pfm_subsonic_hz` (20..40 Hz)
/// 8. Click-free parallel wet mix summed coherently into L & R before `TransparentBassLimiter`
pub struct EpicenterBassStage {
    enabled: bool,
    intensity_norm: f64,
    sweep_hz: f64,
    wide: f64,
    pfm_subsonic_hz: f64,
    sample_rate: f64,

    // Coefficients
    detector_hp_coeffs: BiquadCoefficients,
    detector_bp_coeffs: BiquadCoefficients,
    recon_lp_coeffs: BiquadCoefficients,
    parabass_coeffs: BiquadCoefficients,
    pfm_hp_coeffs: BiquadCoefficients,

    // Detector & octave-down synthesis state
    detector_hp: BiquadFilter,
    detector_bp: BiquadFilter,
    attack_coeff: f64,
    release_coeff: f64,
    envelope: f64,
    zero_cross_armed: bool,
    divider_sign: f64,
    recon_lp1: BiquadFilter,
    recon_lp2: BiquadFilter,
    parabass_eq: BiquadFilter,

    // Per-channel 24 dB/oct PFM subsonic speaker protection filters
    pfm_out_hp1: [BiquadFilter; MAX_DSP_CHANNELS],
    pfm_out_hp2: [BiquadFilter; MAX_DSP_CHANNELS],

    // Click-free smoothers
    wet_gain: ParameterSmoother,
    enable_mix: ParameterSmoother,
}

impl Default for EpicenterBassStage {
    fn default() -> Self {
        Self::new()
    }
}

impl EpicenterBassStage {
    pub fn new() -> Self {
        let defaults = EpicenterDto::default();
        let mut stage = Self {
            enabled: defaults.enabled,
            intensity_norm: (defaults.intensity as f64) * 0.01,
            sweep_hz: defaults.sweep_hz as f64,
            wide: defaults.wide as f64,
            pfm_subsonic_hz: defaults.pfm_subsonic_hz as f64,
            sample_rate: 48_000.0,
            detector_hp_coeffs: BiquadCoefficients::identity(),
            detector_bp_coeffs: BiquadCoefficients::identity(),
            recon_lp_coeffs: BiquadCoefficients::identity(),
            parabass_coeffs: BiquadCoefficients::identity(),
            pfm_hp_coeffs: BiquadCoefficients::identity(),
            detector_hp: BiquadFilter::new(),
            detector_bp: BiquadFilter::new(),
            attack_coeff: 0.01,
            release_coeff: 0.001,
            envelope: 0.0,
            zero_cross_armed: true,
            divider_sign: 1.0,
            recon_lp1: BiquadFilter::new(),
            recon_lp2: BiquadFilter::new(),
            parabass_eq: BiquadFilter::new(),
            pfm_out_hp1: [BiquadFilter::new(); MAX_DSP_CHANNELS],
            pfm_out_hp2: [BiquadFilter::new(); MAX_DSP_CHANNELS],
            wet_gain: ParameterSmoother::new(0.0),
            enable_mix: ParameterSmoother::new(0.0),
        };
        stage.prepare(48_000.0, 2);
        stage
    }

    /// Updates Epicenter parameters safely without allocating memory.
    pub fn configure(&mut self, dto: &EpicenterDto) {
        let safe = dto.sanitized();
        let next_intensity = (safe.intensity as f64) * 0.01;
        let next_sweep = safe.sweep_hz as f64;
        let next_wide = safe.wide as f64;
        let next_pfm = safe.pfm_subsonic_hz as f64;

        let filter_params_changed = (self.sweep_hz - next_sweep).abs() > 1e-6
            || (self.wide - next_wide).abs() > 1e-6
            || (self.pfm_subsonic_hz - next_pfm).abs() > 1e-6;

        self.enabled = safe.enabled;
        self.intensity_norm = next_intensity;
        self.sweep_hz = next_sweep;
        self.wide = next_wide;
        self.pfm_subsonic_hz = next_pfm;

        self.enable_mix.set_target(if safe.enabled { 1.0 } else { 0.0 });
        self.wet_gain.set_target(if safe.enabled {
            next_intensity * WET_GAIN_SCALE
        } else {
            0.0
        });

        if filter_params_changed {
            self.recompute_coefficients();
        }
    }

    fn recompute_coefficients(&mut self) {
        let sr = self.sample_rate.max(8_000.0);

        // Guard HPF keeps existing sub-45 Hz rumble from confusing the 2f zero-crossing detector
        let det_hp_freq = (self.sweep_hz * 1.25).clamp(45.0, 85.0);
        self.detector_hp_coeffs = BiquadCoefficients::from_params(
            FilterType::HighPass,
            det_hp_freq,
            0.0,
            BUTTERWORTH_Q,
            sr,
        );

        // Musical 2nd-order BandPass extracts the entire upper-bass fundamental region around 2 * sweep
        let detector_freq = (2.0 * self.sweep_hz).clamp(50.0, 180.0);
        let detector_q = (1.05 / self.wide).clamp(0.55, 2.0);
        self.detector_bp_coeffs = BiquadCoefficients::from_params(
            FilterType::BandPass,
            detector_freq,
            0.0,
            detector_q,
            sr,
        );

        // 4th-order Butterworth LowPass turns the divided octave square wave into a pure sub-bass sine
        let recon_cutoff = (self.sweep_hz * 1.40).clamp(40.0, 92.0);
        self.recon_lp_coeffs = BiquadCoefficients::from_params(
            FilterType::LowPass,
            recon_cutoff,
            0.0,
            BUTTERWORTH_Q,
            sr,
        );

        // Authentic Para-BASS resonant contour centered on Sweep with bandwidth controlled by Wide
        let parabass_q = (1.5 / self.wide).clamp(0.75, 2.5);
        self.parabass_coeffs = BiquadCoefficients::from_params(
            FilterType::Peaking,
            self.sweep_hz.clamp(27.0, 63.0),
            PARABASS_RESONANCE_DB,
            parabass_q,
            sr,
        );

        let pfm_cutoff = self.pfm_subsonic_hz.clamp(20.0, 40.0);
        self.pfm_hp_coeffs = BiquadCoefficients::from_params(
            FilterType::HighPass,
            pfm_cutoff,
            0.0,
            BUTTERWORTH_Q,
            sr,
        );
    }
}

impl AudioProcessor for EpicenterBassStage {
    fn prepare(&mut self, sample_rate: f64, _channels: usize) {
        let sr = sample_rate.max(8_000.0);
        self.sample_rate = sr;
        self.attack_coeff = (1.0 - (-1.0 / (0.003 * sr)).exp()).clamp(1e-5, 1.0);
        self.release_coeff = (1.0 - (-1.0 / (0.065 * sr)).exp()).clamp(1e-6, 1.0);
        self.wet_gain.configure(sr, 10.0);
        self.enable_mix.configure(sr, 10.0);
        self.recompute_coefficients();
    }

    fn reset(&mut self) {
        self.detector_hp.reset();
        self.detector_bp.reset();
        self.recon_lp1.reset();
        self.recon_lp2.reset();
        self.parabass_eq.reset();
        for ch in 0..MAX_DSP_CHANNELS {
            self.pfm_out_hp1[ch].reset();
            self.pfm_out_hp2[ch].reset();
        }
        self.envelope = 0.0;
        self.zero_cross_armed = true;
        self.divider_sign = 1.0;

        let target_mix = if self.enabled { 1.0 } else { 0.0 };
        let target_wet = if self.enabled {
            self.intensity_norm * WET_GAIN_SCALE
        } else {
            0.0
        };
        self.enable_mix.snap_to(target_mix);
        self.wet_gain.snap_to(target_wet);
    }

    fn process_block(&mut self, interleaved: &mut [f32], frames: usize, channels: usize) {
        if frames == 0 || channels == 0 {
            return;
        }
        let sample_count = frames * channels;
        if interleaved.len() < sample_count {
            return;
        }

        // Bit-clean zero-cost passthrough once disabled and crossfade has settled
        if !self.enabled && self.enable_mix.current() < 1e-6 && self.wet_gain.current() < 1e-6 {
            return;
        }

        let ch_count = channels.min(MAX_DSP_CHANNELS);

        for frame in 0..frames {
            let base = frame * channels;

            // 1. Mono bass sum
            let ch0 = sanitize_f64(interleaved[base]);
            let mono = if channels >= 2 {
                0.5 * (ch0 + sanitize_f64(interleaved[base + 1]))
            } else {
                ch0
            };

            // 2. Musical BandPass detector centered at 2 * sweep_hz
            let hp_clean = self.detector_hp.process_sample(mono, &self.detector_hp_coeffs);
            let detected = self
                .detector_bp
                .process_sample(hp_clean, &self.detector_bp_coeffs);

            // 3. Musical amplitude envelope follower (~3 ms attack / ~65 ms release)
            let rectified = detected.abs();
            if rectified > self.envelope {
                self.envelope += self.attack_coeff * (rectified - self.envelope);
            } else {
                self.envelope += self.release_coeff * (rectified - self.envelope);
                if self.envelope < 1e-12 {
                    self.envelope = 0.0;
                }
            }

            // Soft-compressed auto-leveling restoration envelope with clean silence gate
            let gated_env = (self.envelope - NOISE_GATE_THRESHOLD).max(0.0);
            let restored_env = (gated_env * ENVELOPE_MAKEUP_DRIVE).tanh() * ENVELOPE_SOFT_CEILING;

            // 4. Purist hysteresis-guarded octave-down sub-harmonic divider (f / 2)
            if detected < -ZERO_CROSS_HYSTERESIS {
                self.zero_cross_armed = true;
            } else if self.zero_cross_armed && detected > ZERO_CROSS_HYSTERESIS {
                self.zero_cross_armed = false;
                self.divider_sign = -self.divider_sign;
            }

            let raw_sub = self.divider_sign * restored_env * FRAC_PI_4;

            // 5. 4th-order Butterworth LowPass (24 dB/oct) for pure warm sine reconstruction
            let lp_mid = self.recon_lp1.process_sample(raw_sub, &self.recon_lp_coeffs);
            let pure_sub = self.recon_lp2.process_sample(lp_mid, &self.recon_lp_coeffs);

            // 6. Authentic Para-BASS resonant contour tuned to Sweep / Wide
            let shaped_sub = self
                .parabass_eq
                .process_sample(pure_sub, &self.parabass_coeffs);

            let wet_g = self.wet_gain.next();
            let mix = self.enable_mix.next();
            let sub_injection = shaped_sub * wet_g;

            // 7 & 8. Parallel wet sum into L/R + 24 dB/oct PFM subsonic protection + click-free crossfade
            for ch in 0..ch_count {
                let dry = sanitize_f64(interleaved[base + ch]);
                let summed = if ch < 2 { dry + sub_injection } else { dry };

                let hp_mid = self.pfm_out_hp1[ch].process_sample(summed, &self.pfm_hp_coeffs);
                let protected = self.pfm_out_hp2[ch].process_sample(hp_mid, &self.pfm_hp_coeffs);

                let out = dry + mix * (protected - dry);
                interleaved[base + ch] = if out.is_finite() { out as f32 } else { 0.0 };
            }
        }
    }

    fn set_enabled(&mut self, enabled: bool) {
        self.enabled = enabled;
        self.enable_mix.set_target(if enabled { 1.0 } else { 0.0 });
        self.wet_gain.set_target(if enabled {
            self.intensity_norm * WET_GAIN_SCALE
        } else {
            0.0
        });
    }

    fn is_enabled(&self) -> bool {
        self.enabled
    }
}

#[inline]
fn sanitize_f64(v: f32) -> f64 {
    if v.is_finite() {
        v as f64
    } else {
        0.0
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

    fn dft_magnitude_left(interleaved: &[f32], sample_rate: f64, target_hz: f64) -> f64 {
        let frames = interleaved.len() / 2;
        if frames == 0 {
            return 0.0;
        }
        let mut re = 0.0_f64;
        let mut im = 0.0_f64;
        let omega = 2.0 * PI * target_hz / sample_rate;
        for n in 0..frames {
            let x = interleaved[n * 2] as f64;
            let angle = omega * n as f64;
            re += x * angle.cos();
            im -= x * angle.sin();
        }
        2.0 * (re * re + im * im).sqrt() / frames as f64
    }

    fn rms_left(interleaved: &[f32]) -> f64 {
        let frames = interleaved.len() / 2;
        if frames == 0 {
            return 0.0;
        }
        let sum_sq: f64 = (0..frames)
            .map(|n| {
                let s = interleaved[n * 2] as f64;
                s * s
            })
            .sum();
        (sum_sq / frames as f64).sqrt()
    }

    #[test]
    fn synthesizes_strong_45hz_octave_down_fundamental_from_90hz_input() {
        let sr = 48_000.0;
        let frames = 32_000;
        let input = generate_stereo_sine(90.0, sr, frames, 0.5);

        let mut disabled_stage = EpicenterBassStage::new();
        disabled_stage.prepare(sr, 2);
        disabled_stage.configure(&EpicenterDto {
            enabled: false,
            intensity: 50.0,
            sweep_hz: 45.0,
            wide: 1.0,
            pfm_subsonic_hz: 28.0,
        });
        disabled_stage.reset();

        let mut dry_out = input.clone();
        disabled_stage.process_block(&mut dry_out, frames, 2);
        assert_eq!(dry_out, input, "Disabled Epicenter must be bit-clean passthrough");

        let steady_start = (frames / 2) * 2;
        let dry_45hz = dft_magnitude_left(&dry_out[steady_start..], sr, 45.0);
        assert!(dry_45hz < 1e-4);

        let mut active_stage = EpicenterBassStage::new();
        active_stage.prepare(sr, 2);
        active_stage.configure(&EpicenterDto {
            enabled: true,
            intensity: 50.0,
            sweep_hz: 45.0,
            wide: 1.0,
            pfm_subsonic_hz: 28.0,
        });
        active_stage.reset();

        let mut wet_out = input.clone();
        active_stage.process_block(&mut wet_out, frames, 2);

        assert!(wet_out.iter().all(|s| s.is_finite()));
        let wet_45hz = dft_magnitude_left(&wet_out[steady_start..], sr, 45.0);
        let wet_135hz = dft_magnitude_left(&wet_out[steady_start..], sr, 135.0);

        assert!(
            wet_45hz > 0.45,
            "Expected bold synthesized 45 Hz sub-bass (> 0.45), got {wet_45hz:.5}"
        );
        assert!(
            wet_45hz > wet_135hz * 5.0,
            "4th-order sine reconstruction must suppress 135 Hz 3rd harmonic (45Hz={wet_45hz:.4}, 135Hz={wet_135hz:.4})"
        );
    }

    #[test]
    fn restores_audible_sub_bass_even_on_quiet_minus_24dbfs_streaming_track() {
        let sr = 48_000.0;
        let frames = 32_000;
        // 0.06 amplitude (~ -24.4 dBFS), typical of an isolated bass region on Apple Music Web
        let input = generate_stereo_sine(94.0, sr, frames, 0.06);

        let mut stage = EpicenterBassStage::new();
        stage.prepare(sr, 2);
        stage.configure(&EpicenterDto {
            enabled: true,
            intensity: 50.0,
            sweep_hz: 47.0,
            wide: 1.0,
            pfm_subsonic_hz: 28.0,
        });
        stage.reset();

        let mut out = input.clone();
        stage.process_block(&mut out, frames, 2);

        let steady_start = (frames / 2) * 2;
        let restored_47hz = dft_magnitude_left(&out[steady_start..], sr, 47.0);
        // Sub-bass restoration should clearly exceed the weak input bass component itself
        assert!(
            restored_47hz > 0.14,
            "Expected unmistakably audible 47 Hz restoration (> 0.14) from quiet -24 dBFS track, got {restored_47hz:.5}"
        );
    }

    #[test]
    fn silence_gate_keeps_noise_floor_silent_when_no_bass_is_present() {
        let sr = 48_000.0;
        let frames = 8_000;
        let mut stage = EpicenterBassStage::new();
        stage.prepare(sr, 2);
        stage.configure(&EpicenterDto {
            enabled: true,
            intensity: 80.0,
            sweep_hz: 45.0,
            wide: 1.0,
            pfm_subsonic_hz: 28.0,
        });
        stage.reset();

        let mut buf = vec![0.0_f32; frames * 2];
        stage.process_block(&mut buf, frames, 2);
        assert!(rms_left(&buf) < 1e-6, "Silent input must stay completely silent");
    }

    #[test]
    fn pfm_28hz_subsonic_filter_strongly_attenuates_15hz_signal() {
        let sr = 48_000.0;
        let frames = 24_000;
        let input = generate_stereo_sine(15.0, sr, frames, 0.6);

        let mut stage = EpicenterBassStage::new();
        stage.prepare(sr, 2);
        stage.configure(&EpicenterDto {
            enabled: true,
            intensity: 40.0,
            sweep_hz: 42.0,
            wide: 1.0,
            pfm_subsonic_hz: 28.0,
        });
        stage.reset();

        let mut out = input.clone();
        stage.process_block(&mut out, frames, 2);

        assert!(out.iter().all(|s| s.is_finite()));

        let steady_start = (frames / 2) * 2;
        let in_rms = rms_left(&input[steady_start..]);
        let out_rms = rms_left(&out[steady_start..]);
        let attenuation_db = 20.0 * (out_rms / in_rms).log10();

        assert!(
            attenuation_db < -18.0,
            "Expected 24 dB/oct PFM @ 28 Hz to attenuate 15 Hz by > 18 dB, got {attenuation_db:.2} dB"
        );
    }

    #[test]
    fn recovers_cleanly_from_nan_input_without_propagating_non_finite_samples() {
        let sr = 48_000.0;
        let mut stage = EpicenterBassStage::new();
        stage.prepare(sr, 2);
        stage.configure(&EpicenterDto {
            enabled: true,
            intensity: 50.0,
            sweep_hz: 42.0,
            wide: 1.0,
            pfm_subsonic_hz: 28.0,
        });
        stage.reset();

        let mut buf = generate_stereo_sine(84.0, sr, 512, 0.4);
        buf[20] = f32::NAN;
        buf[21] = f32::INFINITY;
        stage.process_block(&mut buf, 512, 2);

        assert!(buf.iter().all(|s| s.is_finite()));
    }
}
