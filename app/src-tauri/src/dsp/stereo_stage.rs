use std::f64::consts::{FRAC_1_SQRT_2, PI};

use crate::domain::models::{FilterType, StereoStageDto, MIN_MONO_BASS_HZ};
use crate::dsp::biquad::{BiquadCoefficients, BiquadFilter};
use crate::dsp::processor::AudioProcessor;
use crate::dsp::smoother::ParameterSmoother;

const CROSSFEED_LP_HZ: f64 = 700.0;
const CROSSFEED_MAX_BLEED: f64 = 0.28;

/// Stereo image processor combining:
/// 1. Phase-coherent Linkwitz-Riley 4th-order (cascaded 2nd-order Butterworth) Mono Bass split
///    collapsing sub-bass below `mono_bass_hz` (`40..=200 Hz`) cleanly to dead-center mono;
/// 2. Mid/Side stereo width scaling (`0.0..=1.5`) on the high band (or full band when mono bass is off);
/// 3. Acoustic headphone crossfeed (`0.0..=1.0`) via a 700 Hz 1-pole LPF with unity loudness normalization;
/// 4. Click-free smoothed enable/bypass crossfade.
pub struct StereoStage {
    enabled: bool,
    mono_bass_hz: f64,
    sample_rate: f64,

    // Linkwitz-Riley 4th-order LP/HP crossover (two cascaded Butterworth Q=0.7071 sections per channel)
    lp_coeffs: BiquadCoefficients,
    hp_coeffs: BiquadCoefficients,
    lp_stage1: [BiquadFilter; 2],
    lp_stage2: [BiquadFilter; 2],
    hp_stage1: [BiquadFilter; 2],
    hp_stage2: [BiquadFilter; 2],

    // 1-pole 700 Hz LPF state for acoustic headphone crossfeed
    crossfeed_coeff: f64,
    crossfeed_lp: [f64; 2],

    // Zip-free parameter smoothers
    width_smoother: ParameterSmoother,
    crossfeed_smoother: ParameterSmoother,
    wet_mix: ParameterSmoother,
}

impl Default for StereoStage {
    fn default() -> Self {
        Self::new()
    }
}

impl StereoStage {
    pub fn new() -> Self {
        let defaults = StereoStageDto::default();
        let mut stage = Self {
            enabled: defaults.enabled,
            mono_bass_hz: defaults.mono_bass_hz as f64,
            sample_rate: 48_000.0,
            lp_coeffs: BiquadCoefficients::identity(),
            hp_coeffs: BiquadCoefficients::identity(),
            lp_stage1: [BiquadFilter::new(); 2],
            lp_stage2: [BiquadFilter::new(); 2],
            hp_stage1: [BiquadFilter::new(); 2],
            hp_stage2: [BiquadFilter::new(); 2],
            crossfeed_coeff: 0.1,
            crossfeed_lp: [0.0; 2],
            width_smoother: ParameterSmoother::new(defaults.width as f64),
            crossfeed_smoother: ParameterSmoother::new(defaults.crossfeed as f64),
            wet_mix: ParameterSmoother::new(0.0),
        };
        stage.prepare(48_000.0, 2);
        stage
    }

    /// Updates StereoStage parameters safely without heap allocations.
    pub fn configure(&mut self, dto: &StereoStageDto) {
        let safe = dto.sanitized();
        let next_mono_hz = safe.mono_bass_hz as f64;
        let freq_changed = (next_mono_hz - self.mono_bass_hz).abs() > 0.05;

        self.enabled = safe.enabled;
        self.mono_bass_hz = next_mono_hz;
        self.width_smoother.set_target(safe.width as f64);
        self.crossfeed_smoother.set_target(safe.crossfeed as f64);
        self.wet_mix.set_target(if safe.enabled { 1.0 } else { 0.0 });

        if freq_changed {
            self.recompute_crossover();
        }
    }

    fn recompute_crossover(&mut self) {
        if self.mono_bass_hz >= MIN_MONO_BASS_HZ as f64 {
            self.lp_coeffs = BiquadCoefficients::from_params(
                FilterType::LowPass,
                self.mono_bass_hz,
                0.0,
                FRAC_1_SQRT_2,
                self.sample_rate,
            );
            self.hp_coeffs = BiquadCoefficients::from_params(
                FilterType::HighPass,
                self.mono_bass_hz,
                0.0,
                FRAC_1_SQRT_2,
                self.sample_rate,
            );
        } else {
            self.lp_coeffs = BiquadCoefficients::identity();
            self.hp_coeffs = BiquadCoefficients::identity();
        }
    }

    #[inline]
    fn apply_mono_bass_and_width(&mut self, l: f64, r: f64, width: f64) -> (f64, f64) {
        if self.mono_bass_hz >= MIN_MONO_BASS_HZ as f64 {
            let low_l = self.lp_stage2[0]
                .process_sample(self.lp_stage1[0].process_sample(l, &self.lp_coeffs), &self.lp_coeffs);
            let low_r = self.lp_stage2[1]
                .process_sample(self.lp_stage1[1].process_sample(r, &self.lp_coeffs), &self.lp_coeffs);
            let low_mono = 0.5 * (low_l + low_r);

            let high_l = self.hp_stage2[0]
                .process_sample(self.hp_stage1[0].process_sample(l, &self.hp_coeffs), &self.hp_coeffs);
            let high_r = self.hp_stage2[1]
                .process_sample(self.hp_stage1[1].process_sample(r, &self.hp_coeffs), &self.hp_coeffs);

            let mid = 0.5 * (high_l + high_r);
            let side = 0.5 * (high_l - high_r) * width;
            (low_mono + mid + side, low_mono + mid - side)
        } else {
            let mid = 0.5 * (l + r);
            let side = 0.5 * (l - r) * width;
            (mid + side, mid - side)
        }
    }

    #[inline]
    fn apply_crossfeed(&mut self, l: f64, r: f64, crossfeed: f64) -> (f64, f64) {
        self.crossfeed_lp[0] = flush_denormal(
            self.crossfeed_lp[0] + self.crossfeed_coeff * (l - self.crossfeed_lp[0]),
        );
        self.crossfeed_lp[1] = flush_denormal(
            self.crossfeed_lp[1] + self.crossfeed_coeff * (r - self.crossfeed_lp[1]),
        );

        let amount = crossfeed * CROSSFEED_MAX_BLEED;
        if amount <= 1e-6 {
            return (l, r);
        }

        let norm = 1.0 / (1.0 + amount);
        let out_l = (l + amount * self.crossfeed_lp[1]) * norm;
        let out_r = (r + amount * self.crossfeed_lp[0]) * norm;
        (out_l, out_r)
    }
}

impl AudioProcessor for StereoStage {
    fn prepare(&mut self, sample_rate: f64, _channels: usize) {
        let sr = sample_rate.max(8_000.0);
        self.sample_rate = sr;
        self.crossfeed_coeff = (1.0 - (-2.0 * PI * CROSSFEED_LP_HZ / sr).exp()).clamp(1e-6, 1.0);
        self.width_smoother.configure(sr, 10.0);
        self.crossfeed_smoother.configure(sr, 10.0);
        self.wet_mix.configure(sr, 10.0);
        self.recompute_crossover();
    }

    fn reset(&mut self) {
        for ch in 0..2 {
            self.lp_stage1[ch].reset();
            self.lp_stage2[ch].reset();
            self.hp_stage1[ch].reset();
            self.hp_stage2[ch].reset();
            self.crossfeed_lp[ch] = 0.0;
        }
        let target_width = self.width_smoother.target();
        let target_cf = self.crossfeed_smoother.target();
        self.width_smoother.snap_to(target_width);
        self.crossfeed_smoother.snap_to(target_cf);
        self.wet_mix.snap_to(if self.enabled { 1.0 } else { 0.0 });
    }

    fn process_block(&mut self, interleaved: &mut [f32], frames: usize, channels: usize) {
        // Safe pass-through on mono or empty blocks
        if frames == 0 || channels < 2 {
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

        for frame in 0..frames {
            let base = frame * channels;
            let dry_l = sanitize_f64(interleaved[base]);
            let dry_r = sanitize_f64(interleaved[base + 1]);

            let width = self.width_smoother.next();
            let crossfeed = self.crossfeed_smoother.next();
            let wet = self.wet_mix.next();
            let dry_w = 1.0 - wet;

            let (staged_l, staged_r) = self.apply_mono_bass_and_width(dry_l, dry_r, width);
            let (proc_l, proc_r) = self.apply_crossfeed(staged_l, staged_r, crossfeed);

            interleaved[base] = (dry_l * dry_w + proc_l * wet) as f32;
            interleaved[base + 1] = (dry_r * dry_w + proc_r * wet) as f32;
        }
    }

    fn set_enabled(&mut self, enabled: bool) {
        self.enabled = enabled;
        self.wet_mix.set_target(if enabled { 1.0 } else { 0.0 });
    }

    fn is_enabled(&self) -> bool {
        self.enabled
    }
}

#[inline]
fn sanitize_f64(value: f32) -> f64 {
    if value.is_finite() {
        value as f64
    } else {
        0.0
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

#[cfg(test)]
mod tests {
    use super::*;

    fn rms_channel(interleaved: &[f32], channel: usize, start_frame: usize) -> f64 {
        let frames = interleaved.len() / 2;
        let mut sum_sq = 0.0;
        let mut count = 0usize;
        for f in start_frame..frames {
            let s = interleaved[f * 2 + channel] as f64;
            sum_sq += s * s;
            count += 1;
        }
        (sum_sq / count.max(1) as f64).sqrt()
    }

    fn rms_side(interleaved: &[f32], start_frame: usize) -> f64 {
        let frames = interleaved.len() / 2;
        let mut sum_sq = 0.0;
        let mut count = 0usize;
        for f in start_frame..frames {
            let l = interleaved[f * 2] as f64;
            let r = interleaved[f * 2 + 1] as f64;
            let side = 0.5 * (l - r);
            sum_sq += side * side;
            count += 1;
        }
        (sum_sq / count.max(1) as f64).sqrt()
    }

    #[test]
    fn mono_bass_collapses_antiphase_60hz_while_preserving_1khz_stereo_separation() {
        let sr = 48_000.0;
        let frames = 9_600;
        let mut stage = StereoStage::new();
        stage.prepare(sr, 2);
        stage.configure(&StereoStageDto {
            enabled: true,
            width: 1.0,
            mono_bass_hz: 120.0,
            crossfeed: 0.0,
        });
        stage.reset();

        // Anti-phase 60 Hz sub-bass (L = +sin, R = -sin)
        let mut sub_buf = Vec::with_capacity(frames * 2);
        for n in 0..frames {
            let s = (0.5 * (2.0 * PI * 60.0 * n as f64 / sr).sin()) as f32;
            sub_buf.push(s);
            sub_buf.push(-s);
        }
        let dry_sub_side = rms_side(&sub_buf, frames / 2);
        stage.process_block(&mut sub_buf, frames, 2);
        assert!(sub_buf.iter().all(|s| s.is_finite()));
        let wet_sub_side = rms_side(&sub_buf, frames / 2);
        let sub_attenuation_db = 20.0 * (wet_sub_side / dry_sub_side).log10();
        assert!(
            sub_attenuation_db < -12.0,
            "Expected mono bass to collapse anti-phase 60 Hz by > 12 dB, got {sub_attenuation_db:.2} dB"
        );

        // Anti-phase 1 kHz stereo signal must remain intact
        stage.reset();
        let mut mid_buf = Vec::with_capacity(frames * 2);
        for n in 0..frames {
            let s = (0.5 * (2.0 * PI * 1_000.0 * n as f64 / sr).sin()) as f32;
            mid_buf.push(s);
            mid_buf.push(-s);
        }
        let dry_mid_side = rms_side(&mid_buf, frames / 2);
        stage.process_block(&mut mid_buf, frames, 2);
        assert!(mid_buf.iter().all(|s| s.is_finite()));
        let wet_mid_side = rms_side(&mid_buf, frames / 2);
        let mid_ratio = wet_mid_side / dry_mid_side;
        assert!(
            (0.95..=1.05).contains(&mid_ratio),
            "Expected 1 kHz stereo separation preserved (~1.0), got {mid_ratio:.3}"
        );
    }

    #[test]
    fn width_zero_collapses_stereo_to_mono_and_width_1_4_widens_side_channel() {
        let sr = 48_000.0;
        let frames = 4_800;

        // Stereo signal with distinct L and R content
        let mut dry = Vec::with_capacity(frames * 2);
        for n in 0..frames {
            let l = (0.4 * (2.0 * PI * 800.0 * n as f64 / sr).sin()) as f32;
            let r = (0.1 * (2.0 * PI * 800.0 * n as f64 / sr).sin()) as f32;
            dry.push(l);
            dry.push(r);
        }
        let dry_side = rms_side(&dry, frames / 2);

        // Width = 0.0 -> collapses to mono (L == R)
        let mut mono_buf = dry.clone();
        let mut stage = StereoStage::new();
        stage.prepare(sr, 2);
        stage.configure(&StereoStageDto {
            enabled: true,
            width: 0.0,
            mono_bass_hz: 0.0,
            crossfeed: 0.0,
        });
        stage.reset();
        stage.process_block(&mut mono_buf, frames, 2);
        assert!(mono_buf.iter().all(|s| s.is_finite()));
        assert!(
            rms_side(&mono_buf, frames / 2) < 1e-6,
            "width = 0.0 must collapse stereo signal to mono"
        );

        // Width = 1.4 -> widens side energy by ~1.4x
        let mut wide_buf = dry.clone();
        stage.configure(&StereoStageDto {
            enabled: true,
            width: 1.4,
            mono_bass_hz: 0.0,
            crossfeed: 0.0,
        });
        stage.reset();
        stage.process_block(&mut wide_buf, frames, 2);
        assert!(wide_buf.iter().all(|s| s.is_finite()));
        let wide_side = rms_side(&wide_buf, frames / 2);
        let ratio = wide_side / dry_side;
        assert!(
            (1.38..=1.42).contains(&ratio),
            "Expected width=1.4 to scale side by ~1.4x, got {ratio:.3}"
        );
    }

    #[test]
    fn crossfeed_bleeds_left_channel_smoothly_into_right_with_unity_loudness() {
        let sr = 48_000.0;
        let frames = 4_800;
        let mut stage = StereoStage::new();
        stage.prepare(sr, 2);
        stage.configure(&StereoStageDto {
            enabled: true,
            width: 1.0,
            mono_bass_hz: 0.0,
            crossfeed: 1.0,
        });
        stage.reset();

        // Hard-panned 250 Hz tone on Left only
        let mut hard_left = Vec::with_capacity(frames * 2);
        for n in 0..frames {
            let l = (0.5 * (2.0 * PI * 250.0 * n as f64 / sr).sin()) as f32;
            hard_left.push(l);
            hard_left.push(0.0);
        }
        stage.process_block(&mut hard_left, frames, 2);
        assert!(hard_left.iter().all(|s| s.is_finite()));

        let right_bleed = rms_channel(&hard_left, 1, frames / 2);
        let left_level = rms_channel(&hard_left, 0, frames / 2);
        assert!(
            right_bleed > 0.04 && right_bleed < left_level * 0.4,
            "Expected smooth crossfeed bleed into R (got R={right_bleed:.4}, L={left_level:.4})"
        );

        // Correlated mono low-frequency signal should retain unity loudness (~1.0)
        stage.reset();
        let mut mono_tone = Vec::with_capacity(frames * 2);
        for n in 0..frames {
            let s = (0.4 * (2.0 * PI * 150.0 * n as f64 / sr).sin()) as f32;
            mono_tone.push(s);
            mono_tone.push(s);
        }
        let dry_rms = rms_channel(&mono_tone, 0, frames / 2);
        stage.process_block(&mut mono_tone, frames, 2);
        let wet_rms = rms_channel(&mono_tone, 0, frames / 2);
        let unity_ratio = wet_rms / dry_rms;
        assert!(
            (0.95..=1.05).contains(&unity_ratio),
            "Expected unity-gain normalization on correlated bass (~1.0), got {unity_ratio:.3}"
        );
    }

    #[test]
    fn mono_input_passes_through_safely() {
        let mut stage = StereoStage::new();
        stage.prepare(48_000.0, 1);
        stage.configure(&StereoStageDto {
            enabled: true,
            width: 1.5,
            mono_bass_hz: 120.0,
            crossfeed: 0.8,
        });
        stage.reset();

        let dry = vec![0.25f32, -0.5, 0.75, -0.125];
        let mut wet = dry.clone();
        stage.process_block(&mut wet, 4, 1);
        assert_eq!(wet, dry);
    }
}
