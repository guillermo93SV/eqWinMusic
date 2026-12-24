use std::f64::consts::FRAC_PI_4;

use crate::domain::models::{EpicenterDto, FilterType};
use crate::dsp::biquad::{BiquadCoefficients, BiquadFilter};
use crate::dsp::equalizer_rack::MAX_DSP_CHANNELS;
use crate::dsp::processor::AudioProcessor;
use crate::dsp::smoother::ParameterSmoother;

const BUTTERWORTH_Q: f64 = 0.707_106_781_186_547_6;
const ZERO_CROSS_HYSTERESIS: f64 = 0.002;
const WET_GAIN_SCALE: f64 = 0.95;

/// Purist Digital Epicenter sub-harmonic bass restorer (`AudioProcessor`, zero allocations).
///
/// Signal flow:
/// 1. Mono bass sum (`0.5 * (L + R)`)
/// 2. 4th-order BandPass detector centered at `2.0 * sweep_hz` (`Q = (1.6 / wide).clamp(0.7, 3.2)`)
/// 3. Musical amplitude envelope follower (~4 ms attack / ~45 ms release)
/// 4. Hysteresis-guarded octave-down flip-flop divider (`f / 2`) modulated by tracked envelope
/// 5. 4th-order Butterworth LowPass (`24 dB/oct`) at `(sweep_hz * 1.45).clamp(40.0, 95.0)` for pure sine reconstruction
/// 6. 4th-order Butterworth PFM subsonic HighPass (`24 dB/oct`) at `pfm_subsonic_hz` (20..40 Hz)
/// 7. Click-free parallel wet mix summed coherently into L & R with 10 ms enable/disable crossfade
pub struct EpicenterBassStage {
    enabled: bool,
    intensity_norm: f64,
    sweep_hz: f64,
    wide: f64,
    pfm_subsonic_hz: f64,
    sample_rate: f64,

    // Coefficients
    detector_coeffs: BiquadCoefficients,
    recon_lp_coeffs: BiquadCoefficients,
    pfm_hp_coeffs: BiquadCoefficients,

    // Detector & octave-down synthesis state
    detector_bp1: BiquadFilter,
    detector_bp2: BiquadFilter,
    attack_coeff: f64,
    release_coeff: f64,
    envelope: f64,
    zero_cross_armed: bool,
    divider_sign: f64,
    recon_lp1: BiquadFilter,
    recon_lp2: BiquadFilter,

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
            detector_coeffs: BiquadCoefficients::identity(),
            recon_lp_coeffs: BiquadCoefficients::identity(),
            pfm_hp_coeffs: BiquadCoefficients::identity(),
            detector_bp1: BiquadFilter::new(),
            detector_bp2: BiquadFilter::new(),
            attack_coeff: 0.01,
            release_coeff: 0.001,
            envelope: 0.0,
            zero_cross_armed: true,
            divider_sign: 1.0,
            recon_lp1: BiquadFilter::new(),
            recon_lp2: BiquadFilter::new(),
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

        let detector_freq = (2.0 * self.sweep_hz).clamp(40.0, 200.0);
        let detector_q = (1.6 / self.wide).clamp(0.7, 3.2);
        self.detector_coeffs = BiquadCoefficients::from_params(
            FilterType::BandPass,
            detector_freq,
            0.0,
            detector_q,
            sr,
        );

        let recon_cutoff = (self.sweep_hz * 1.45).clamp(40.0, 95.0);
        self.recon_lp_coeffs = BiquadCoefficients::from_params(
            FilterType::LowPass,
            recon_cutoff,
            0.0,
            BUTTERWORTH_Q,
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
        self.attack_coeff = (1.0 - (-1.0 / (0.004 * sr)).exp()).clamp(1e-5, 1.0);
        self.release_coeff = (1.0 - (-1.0 / (0.045 * sr)).exp()).clamp(1e-6, 1.0);
        self.wet_gain.configure(sr, 10.0);
        self.enable_mix.configure(sr, 10.0);
        self.recompute_coefficients();
    }

    fn reset(&mut self) {
        self.detector_bp1.reset();
        self.detector_bp2.reset();
        self.recon_lp1.reset();
        self.recon_lp2.reset();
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

            // 2. 4th-order BandPass detector centered at 2 * sweep_hz
            let bp_mid = self.detector_bp1.process_sample(mono, &self.detector_coeffs);
            let detected = self.detector_bp2.process_sample(bp_mid, &self.detector_coeffs);

            // 3. Musical amplitude envelope follower (~4 ms attack / ~45 ms release)
            let rectified = detected.abs();
            if rectified > self.envelope {
                self.envelope += self.attack_coeff * (rectified - self.envelope);
            } else {
                self.envelope += self.release_coeff * (rectified - self.envelope);
                if self.envelope < 1e-12 {
                    self.envelope = 0.0;
                }
            }

            // 4. Purist hysteresis-guarded octave-down sub-harmonic divider (f / 2)
            if detected < -ZERO_CROSS_HYSTERESIS {
                self.zero_cross_armed = true;
            } else if self.zero_cross_armed && detected > ZERO_CROSS_HYSTERESIS {
                self.zero_cross_armed = false;
                self.divider_sign = -self.divider_sign;
            }

            // Fundamental of a unit square wave is 4/pi; scaling by pi/4 matches input envelope.
            let raw_sub = self.divider_sign * self.envelope * FRAC_PI_4;

            // 5. 4th-order Butterworth LowPass (24 dB/oct) for pure warm sine reconstruction
            let lp_mid = self.recon_lp1.process_sample(raw_sub, &self.recon_lp_coeffs);
            let pure_sub = self.recon_lp2.process_sample(lp_mid, &self.recon_lp_coeffs);

            let wet_g = self.wet_gain.next();
            let mix = self.enable_mix.next();
            let sub_injection = pure_sub * wet_g;

            // 6 & 7. Parallel wet sum into L/R + 24 dB/oct PFM subsonic protection + click-free crossfade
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

    /// Single-bin DFT magnitude at `target_hz` over the left channel of an interleaved stereo slice.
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
        let frames = 32_000; // Second half = 16_000 samples (exact 15 cycles @ 45 Hz, 30 @ 90 Hz)
        let input = generate_stereo_sine(90.0, sr, frames, 0.5);

        // Disabled baseline: zero energy at 45 Hz and bit-clean passthrough
        let mut disabled_stage = EpicenterBassStage::new();
        disabled_stage.prepare(sr, 2);
        disabled_stage.configure(&EpicenterDto {
            enabled: false,
            intensity: 60.0,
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
        assert!(dry_45hz < 1e-4, "Dry 90 Hz signal should have ~0 energy at 45 Hz, got {dry_45hz}");

        // Enabled Epicenter targeting 45 Hz from 90 Hz detector
        let mut active_stage = EpicenterBassStage::new();
        active_stage.prepare(sr, 2);
        active_stage.configure(&EpicenterDto {
            enabled: true,
            intensity: 60.0,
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
            wet_45hz > 0.12,
            "Expected strong synthesized 45 Hz fundamental (> 0.12), got {wet_45hz:.5}"
        );
        assert!(
            wet_45hz > wet_135hz * 5.0,
            "4th-order sine reconstruction must suppress 135 Hz 3rd harmonic (45Hz={wet_45hz:.4}, 135Hz={wet_135hz:.4})"
        );
    }

    #[test]
    fn pfm_28hz_subsonic_filter_strongly_attenuates_15hz_signal() {
        let sr = 48_000.0;
        let frames = 24_000; // 500 ms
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
