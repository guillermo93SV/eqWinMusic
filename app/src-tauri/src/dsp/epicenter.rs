use std::f64::consts::FRAC_PI_4;

use crate::domain::models::{EpicenterDto, FilterType};
use crate::dsp::biquad::{BiquadCoefficients, BiquadFilter};
use crate::dsp::equalizer_rack::MAX_DSP_CHANNELS;
use crate::dsp::processor::AudioProcessor;
use crate::dsp::smoother::ParameterSmoother;

const BUTTERWORTH_Q: f64 = 0.707_106_781_186_547_6;
const DETECTOR_NARROW_Q: f64 = 2.8; // 4th-order narrow bandpass isolates pitch cleanly inside polyphonic mixes
const ZERO_CROSS_HYSTERESIS: f64 = 0.00025; // ~ -72 dBFS
const NOISE_GATE_THRESHOLD: f64 = 0.0008;
const ENVELOPE_MAKEUP_DRIVE: f64 = 7.5; // restores weak bass fundamentals in busy -14 LUFS streams
const ENVELOPE_SOFT_CEILING: f64 = 0.75;
const WET_GAIN_SCALE: f64 = 1.85;
const PARABASS_RESONANCE_DB: f64 = 5.5;
const VOICE2_FREQ_RATIO: f64 = 1.32; // Upper sub-octave punch (e.g. 58-62 Hz for 6.3" subwoofers)

/// Single narrow-band sub-harmonic synthesizer voice (4th-order narrow detector at `2*f`
/// -> musical envelope -> phase-locked octave-down divider -> 4th-order pure sine reconstruction).
#[derive(Debug, Clone)]
struct SubHarmonicVoice {
    det_coeffs: BiquadCoefficients,
    lp_coeffs: BiquadCoefficients,
    det_bp1: BiquadFilter,
    det_bp2: BiquadFilter,
    lp1: BiquadFilter,
    lp2: BiquadFilter,
    envelope: f64,
    zero_cross_armed: bool,
    divider_sign: f64,
}

impl SubHarmonicVoice {
    fn new() -> Self {
        Self {
            det_coeffs: BiquadCoefficients::identity(),
            lp_coeffs: BiquadCoefficients::identity(),
            det_bp1: BiquadFilter::new(),
            det_bp2: BiquadFilter::new(),
            lp1: BiquadFilter::new(),
            lp2: BiquadFilter::new(),
            envelope: 0.0,
            zero_cross_armed: true,
            divider_sign: 1.0,
        }
    }

    fn configure(&mut self, target_sub_hz: f64, sample_rate: f64) {
        let sr = sample_rate.max(8_000.0);
        let det_hz = (2.0 * target_sub_hz).clamp(50.0, 220.0);
        self.det_coeffs = BiquadCoefficients::from_params(
            FilterType::BandPass,
            det_hz,
            0.0,
            DETECTOR_NARROW_Q,
            sr,
        );

        // Generous 1.55x cutoff passes the target octave cleanly while removing 3f/2 harmonics
        let lp_hz = (target_sub_hz * 1.55).clamp(42.0, 115.0);
        self.lp_coeffs = BiquadCoefficients::from_params(
            FilterType::LowPass,
            lp_hz,
            0.0,
            BUTTERWORTH_Q,
            sr,
        );
    }

    fn reset(&mut self) {
        self.det_bp1.reset();
        self.det_bp2.reset();
        self.lp1.reset();
        self.lp2.reset();
        self.envelope = 0.0;
        self.zero_cross_armed = true;
        self.divider_sign = 1.0;
    }

    #[inline]
    fn process_sample(&mut self, mono_in: f64, attack_coeff: f64, release_coeff: f64) -> f64 {
        // 4th-order narrow bandpass strips vocals/guitars so zero-crossings lock to the bass octave
        let bp1 = self.det_bp1.process_sample(mono_in, &self.det_coeffs);
        let detected = self.det_bp2.process_sample(bp1, &self.det_coeffs);

        // Musical envelope follower
        let rectified = detected.abs();
        if rectified > self.envelope {
            self.envelope += attack_coeff * (rectified - self.envelope);
        } else {
            self.envelope += release_coeff * (rectified - self.envelope);
            if self.envelope < 1e-12 {
                self.envelope = 0.0;
            }
        }

        // Hysteresis-guarded f/2 flip-flop divider
        if detected < -ZERO_CROSS_HYSTERESIS {
            self.zero_cross_armed = true;
        } else if self.zero_cross_armed && detected > ZERO_CROSS_HYSTERESIS {
            self.zero_cross_armed = false;
            self.divider_sign = -self.divider_sign;
        }

        let gated = (self.envelope - NOISE_GATE_THRESHOLD).max(0.0);
        let restored_env = (gated * ENVELOPE_MAKEUP_DRIVE).tanh() * ENVELOPE_SOFT_CEILING;
        let raw_sub = self.divider_sign * restored_env * FRAC_PI_4;

        // 4th-order Butterworth sine reconstruction
        let lp1 = self.lp1.process_sample(raw_sub, &self.lp_coeffs);
        self.lp2.process_sample(lp1, &self.lp_coeffs)
    }
}

/// Purist Dual-Voice Digital Epicenter sub-harmonic bass restorer (`AudioProcessor`, zero allocations).
///
/// Combines two narrow phase-locked sub-harmonic synthesizer voices (like dbx 120A + AudioControl
/// Epicenter Para-BASS) so polyphonic music (Apple Music, rock, pop, cumbia, banda) cleanly
/// triggers deep, musical sub-bass without vocals or guitars scrambling the pitch divider:
/// 1. Voice 1: narrow 4th-order detector at `2 * sweep_hz` -> pure sub-octave at `sweep_hz`
/// 2. Voice 2: narrow 4th-order detector at `2 * (1.32 * sweep_hz)` -> upper punch sub-octave (scaled by `wide`)
/// 3. Authentic `Para-BASS` resonant contour at `sweep_hz`
/// 4. 4th-order PFM subsonic HighPass (`24 dB/oct`) at `pfm_subsonic_hz` protecting speakers/subwoofer
pub struct EpicenterBassStage {
    enabled: bool,
    intensity_norm: f64,
    sweep_hz: f64,
    wide: f64,
    pfm_subsonic_hz: f64,
    sample_rate: f64,

    voice_sub: SubHarmonicVoice,
    voice_punch: SubHarmonicVoice,
    voice2_blend: f64,

    attack_coeff: f64,
    release_coeff: f64,

    parabass_coeffs: BiquadCoefficients,
    parabass_eq: BiquadFilter,

    pfm_hp_coeffs: BiquadCoefficients,
    pfm_out_hp1: [BiquadFilter; MAX_DSP_CHANNELS],
    pfm_out_hp2: [BiquadFilter; MAX_DSP_CHANNELS],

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
            voice_sub: SubHarmonicVoice::new(),
            voice_punch: SubHarmonicVoice::new(),
            voice2_blend: 0.45,
            attack_coeff: 0.01,
            release_coeff: 0.001,
            parabass_coeffs: BiquadCoefficients::identity(),
            parabass_eq: BiquadFilter::new(),
            pfm_hp_coeffs: BiquadCoefficients::identity(),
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
        // Wide controls how much of the upper-sub punch voice (1.32 * Sweep) blends with the deep voice
        self.voice2_blend = ((next_wide - 0.5) / 1.5).clamp(0.15, 0.85);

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

        let sub1_hz = self.sweep_hz.clamp(27.0, 63.0);
        let sub2_hz = (sub1_hz * VOICE2_FREQ_RATIO).clamp(36.0, 78.0);
        self.voice_sub.configure(sub1_hz, sr);
        self.voice_punch.configure(sub2_hz, sr);

        let parabass_q = (1.4 / self.wide).clamp(0.75, 2.4);
        self.parabass_coeffs = BiquadCoefficients::from_params(
            FilterType::Peaking,
            sub1_hz,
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

    /// Processes audio in-place using an optional separate `detector_source` slice (e.g. pre-preamp
    /// dry audio) so lowering Output Gain for headroom never starves the sub-harmonic detector.
    pub fn process_block_with_detector(
        &mut self,
        interleaved: &mut [f32],
        detector_source: Option<&[f32]>,
        frames: usize,
        channels: usize,
    ) {
        if frames == 0 || channels == 0 {
            return;
        }
        let sample_count = frames * channels;
        if interleaved.len() < sample_count {
            return;
        }

        if !self.enabled && self.enable_mix.current() < 1e-6 && self.wet_gain.current() < 1e-6 {
            return;
        }

        let ch_count = channels.min(MAX_DSP_CHANNELS);
        let det_slice = detector_source.filter(|s| s.len() >= sample_count);

        for frame in 0..frames {
            let base = frame * channels;

            // Mono sum from pre-preamp detector source (when provided) or current buffer
            let mono = match det_slice {
                Some(src) => {
                    let c0 = sanitize_f64(src[base]);
                    if channels >= 2 {
                        0.5 * (c0 + sanitize_f64(src[base + 1]))
                    } else {
                        c0
                    }
                }
                None => {
                    let c0 = sanitize_f64(interleaved[base]);
                    if channels >= 2 {
                        0.5 * (c0 + sanitize_f64(interleaved[base + 1]))
                    } else {
                        c0
                    }
                }
            };

            // Dual narrow-band polyphonic sub-harmonic synthesis
            let sub_deep =
                self.voice_sub
                    .process_sample(mono, self.attack_coeff, self.release_coeff);
            let sub_punch =
                self.voice_punch
                    .process_sample(mono, self.attack_coeff, self.release_coeff);

            let combined_sub = sub_deep + sub_punch * self.voice2_blend;

            // Authentic Para-BASS resonant contour centered on Sweep
            let shaped_sub = self
                .parabass_eq
                .process_sample(combined_sub, &self.parabass_coeffs);

            let wet_g = self.wet_gain.next();
            let mix = self.enable_mix.next();
            let sub_injection = shaped_sub * wet_g;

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
}

impl AudioProcessor for EpicenterBassStage {
    fn prepare(&mut self, sample_rate: f64, _channels: usize) {
        let sr = sample_rate.max(8_000.0);
        self.sample_rate = sr;
        self.attack_coeff = (1.0 - (-1.0 / (0.003 * sr)).exp()).clamp(1e-5, 1.0);
        self.release_coeff = (1.0 - (-1.0 / (0.070 * sr)).exp()).clamp(1e-6, 1.0);
        self.wet_gain.configure(sr, 10.0);
        self.enable_mix.configure(sr, 10.0);
        self.recompute_coefficients();
    }

    fn reset(&mut self) {
        self.voice_sub.reset();
        self.voice_punch.reset();
        self.parabass_eq.reset();
        for ch in 0..MAX_DSP_CHANNELS {
            self.pfm_out_hp1[ch].reset();
            self.pfm_out_hp2[ch].reset();
        }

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
        self.process_block_with_detector(interleaved, None, frames, channels);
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

    fn generate_polyphonic_mix(sample_rate: f64, frames: usize) -> Vec<f32> {
        let mut out = Vec::with_capacity(frames * 2);
        for n in 0..frames {
            let t = n as f64 / sample_rate;
            // Weak 90 Hz bass guitar (0.07) buried under loud guitar (220 Hz), vocal (440 Hz),
            // snare/lead (1200 Hz), and hi-hat (4000 Hz) — realistic busy Apple Music mix!
            let s = 0.07 * (2.0 * PI * 90.0 * t).sin()
                + 0.24 * (2.0 * PI * 220.0 * t).sin()
                + 0.28 * (2.0 * PI * 440.0 * t).sin()
                + 0.20 * (2.0 * PI * 1200.0 * t).sin()
                + 0.14 * (2.0 * PI * 4000.0 * t).sin();
            out.push(s as f32);
            out.push(s as f32);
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
        assert!(dft_magnitude_left(&dry_out[steady_start..], sr, 45.0) < 1e-4);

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
            wet_45hz > 0.40,
            "Expected strong synthesized 45 Hz sub-bass (> 0.40), got {wet_45hz:.5}"
        );
        assert!(
            wet_45hz > wet_135hz * 5.0,
            "4th-order sine reconstruction must suppress 135 Hz 3rd harmonic (45Hz={wet_45hz:.4}, 135Hz={wet_135hz:.4})"
        );
    }

    #[test]
    fn synthesizes_massive_clean_45hz_sub_bass_inside_busy_polyphonic_song_mix() {
        let sr = 48_000.0;
        let frames = 32_000;
        let input = generate_polyphonic_mix(sr, frames);
        let steady_start = (frames / 2) * 2;

        // Dry polyphonic mix has zero 45 Hz energy
        let dry_45hz = dft_magnitude_left(&input[steady_start..], sr, 45.0);
        assert!(dry_45hz < 1e-3, "Expected dry polyphonic mix to lack 45 Hz, got {dry_45hz}");

        let mut stage = EpicenterBassStage::new();
        stage.prepare(sr, 2);
        stage.configure(&EpicenterDto {
            enabled: true,
            intensity: 50.0,
            sweep_hz: 45.0,
            wide: 1.0,
            pfm_subsonic_hz: 28.0,
        });
        stage.reset();

        let mut out = input.clone();
        stage.process_block(&mut out, frames, 2);

        let wet_45hz = dft_magnitude_left(&out[steady_start..], sr, 45.0);
        assert!(
            wet_45hz > 0.25,
            "Even inside a busy polyphonic mix (loud vocals/guitars/hats), narrow dual-voice Epicenter must synthesize strong 45 Hz sub-bass (> 0.25), got {wet_45hz:.5}"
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
        assert!(rms_left(&buf) < 1e-6);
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
