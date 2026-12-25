use std::f64::consts::FRAC_PI_4;

use crate::domain::models::{EpicenterDto, FilterType};
use crate::dsp::biquad::{BiquadCoefficients, BiquadFilter};
use crate::dsp::equalizer_rack::MAX_DSP_CHANNELS;
use crate::dsp::processor::AudioProcessor;
use crate::dsp::smoother::ParameterSmoother;

const BUTTERWORTH_Q: f64 = 0.707_106_781_186_547_6;
// 2nd-order Q=1.65 gives fast transient kick lock (~15 ms) while rejecting vocals/guitars
const DETECTOR_VOICE_Q: f64 = 1.65;
const ZERO_CROSS_HYSTERESIS: f64 = 0.0002; // ~ -74 dBFS
const NOISE_GATE_THRESHOLD: f64 = 0.0006;
const ENVELOPE_MAKEUP_DRIVE: f64 = 8.0;
const ENVELOPE_SOFT_CEILING: f64 = 0.78;
const WET_SUB_SCALE: f64 = 1.55;
// Authentic AudioControl Para-BASS active contour (up to +9 dB at 100% intensity right on Sweep)
const MAX_PARABASS_CONTOUR_DB: f64 = 9.0;
const DRY_SUB_DETECTOR_LP_HZ: f64 = 70.0;
const DRY_SUB_DUCK_THRESHOLD: f64 = 0.14;
const DRY_SUB_DUCK_SLOPE: f64 = 5.0;

// Three overlapping sub-harmonic voices cover the entire bass guitar & kick octave with ZERO dead zones
const VOICE_RATIOS: [f64; 3] = [0.78, 1.00, 1.28];

/// Dedicated OOP sub-bass output leveler exclusively for the Epicenter restoration path.
///
/// Tracks existing sub-bass presence (`75 Hz` 2nd-order LowPass) to smoothly duck restoration
/// on already bass-heavy mixes and enforces a distortion-free `output_ceiling_db` ceiling
/// (`2 ms` attack / `120 ms` release + soft `tanh` guard) without ever touching mids or highs.
#[derive(Debug, Clone)]
pub struct SubBassLeveler {
    enabled: bool,
    output_ceiling_db: f64,
    ceiling_linear_target: f64,
    ceiling_smoother: ParameterSmoother,

    dry_sub_lp_coeffs: BiquadCoefficients,
    dry_sub_lp1: BiquadFilter,
    dry_sub_lp2: BiquadFilter,
    dry_sub_env: f64,
    dry_attack_coeff: f64,
    dry_release_coeff: f64,

    pred_env: f64,
    leveler_attack_coeff: f64,
    leveler_release_coeff: f64,
    gr_smoothed: f64,
    gr_attack_coeff: f64,
    gr_release_coeff: f64,
    current_gr_db: f32,
}

impl Default for SubBassLeveler {
    fn default() -> Self {
        Self::new()
    }
}

impl SubBassLeveler {
    pub fn new() -> Self {
        let mut leveler = Self {
            enabled: true,
            output_ceiling_db: -3.0,
            ceiling_linear_target: db_to_linear(-3.0),
            ceiling_smoother: ParameterSmoother::new(db_to_linear(-3.0)),
            dry_sub_lp_coeffs: BiquadCoefficients::identity(),
            dry_sub_lp1: BiquadFilter::new(),
            dry_sub_lp2: BiquadFilter::new(),
            dry_sub_env: 0.0,
            dry_attack_coeff: 0.01,
            dry_release_coeff: 0.001,
            pred_env: 0.0,
            leveler_attack_coeff: 0.01,
            leveler_release_coeff: 0.001,
            gr_smoothed: 1.0,
            gr_attack_coeff: 0.01,
            gr_release_coeff: 0.001,
            current_gr_db: 0.0,
        };
        leveler.prepare(48_000.0);
        leveler
    }

    pub fn prepare(&mut self, sample_rate: f64) {
        let sr = sample_rate.max(8_000.0);
        self.dry_sub_lp_coeffs = BiquadCoefficients::from_params(
            FilterType::LowPass,
            DRY_SUB_DETECTOR_LP_HZ,
            0.0,
            BUTTERWORTH_Q,
            sr,
        );
        self.dry_attack_coeff = (1.0 - (-1.0 / (0.004 * sr)).exp()).clamp(1e-5, 1.0);
        self.dry_release_coeff = (1.0 - (-1.0 / (0.090 * sr)).exp()).clamp(1e-6, 1.0);
        self.leveler_attack_coeff = (1.0 - (-1.0 / (0.002 * sr)).exp()).clamp(1e-5, 1.0);
        self.leveler_release_coeff = (1.0 - (-1.0 / (0.120 * sr)).exp()).clamp(1e-6, 1.0);
        self.gr_attack_coeff = (1.0 - (-1.0 / (0.0012 * sr)).exp()).clamp(1e-5, 1.0);
        self.gr_release_coeff = (1.0 - (-1.0 / (0.050 * sr)).exp()).clamp(1e-6, 1.0);
        self.ceiling_smoother.configure(sr, 10.0);
    }

    pub fn configure(&mut self, enabled: bool, output_ceiling_db: f64) {
        let clamped_db = if output_ceiling_db.is_finite() {
            output_ceiling_db.clamp(-12.0, 0.0)
        } else {
            -3.0
        };
        self.enabled = enabled;
        self.output_ceiling_db = clamped_db;
        self.ceiling_linear_target = db_to_linear(clamped_db);
        self.ceiling_smoother.set_target(self.ceiling_linear_target);
        if !enabled {
            self.current_gr_db = 0.0;
        }
    }

    pub fn reset(&mut self) {
        self.dry_sub_lp1.reset();
        self.dry_sub_lp2.reset();
        self.dry_sub_env = 0.0;
        self.pred_env = 0.0;
        self.gr_smoothed = 1.0;
        self.current_gr_db = 0.0;
        self.ceiling_smoother.snap_to(self.ceiling_linear_target);
    }

    pub fn clear_meter(&mut self) {
        self.current_gr_db = 0.0;
    }

    pub fn ceiling_linear(&self) -> f64 {
        self.ceiling_linear_target
    }

    pub fn current_gain_reduction_db(&self) -> f32 {
        self.current_gr_db
    }

    /// Dynamically levels `sub_signal` based on existing dry sub-bass presence and `output_ceiling_db`.
    /// Returns `(leveled_sub, sample_gr_db, contour_scale)` with zero heap allocations.
    #[inline]
    pub fn process_sample(&mut self, dry_mono: f64, sub_signal: f64) -> (f64, f32, f64) {
        let lp1 = self
            .dry_sub_lp1
            .process_sample(dry_mono, &self.dry_sub_lp_coeffs);
        let dry_sub = self.dry_sub_lp2.process_sample(lp1, &self.dry_sub_lp_coeffs);
        let dry_rect = dry_sub.abs();
        if dry_rect > self.dry_sub_env {
            self.dry_sub_env += self.dry_attack_coeff * (dry_rect - self.dry_sub_env);
        } else {
            self.dry_sub_env += self.dry_release_coeff * (dry_rect - self.dry_sub_env);
            if self.dry_sub_env < 1e-12 {
                self.dry_sub_env = 0.0;
            }
        }

        let ceiling = self.ceiling_smoother.next().clamp(0.05, 1.0);

        if !self.enabled {
            self.pred_env = 0.0;
            return (sub_signal * ceiling, 0.0, 1.0);
        }

        // Smooth ducking when dry track already carries strong sub-bass (> 0.14)
        let excess_dry_sub = (self.dry_sub_env - DRY_SUB_DUCK_THRESHOLD).max(0.0);
        let duck = 1.0 / (1.0 + excess_dry_sub * DRY_SUB_DUCK_SLOPE);
        let ducked_sub = sub_signal * duck;

        // Smooth peak-envelope follower (2 ms attack / 120 ms release) on combined sub-bass level
        let predicted_sub_level = self.dry_sub_env + ducked_sub.abs();
        if predicted_sub_level > self.pred_env {
            self.pred_env += self.leveler_attack_coeff * (predicted_sub_level - self.pred_env);
        } else {
            self.pred_env += self.leveler_release_coeff * (predicted_sub_level - self.pred_env);
            if self.pred_env < 1e-12 {
                self.pred_env = 0.0;
            }
        }

        let target_gr = if self.pred_env > ceiling {
            let sub_headroom = (ceiling - self.dry_sub_env).max(0.0);
            let sub_portion = (self.pred_env - self.dry_sub_env).max(1e-6);
            (sub_headroom / sub_portion).clamp(0.0, 1.0)
        } else {
            1.0
        };

        // Smooth gain reduction so rapid bass transients never introduce step-change clicks
        let gr_coeff = if target_gr < self.gr_smoothed {
            self.gr_attack_coeff
        } else {
            self.gr_release_coeff
        };
        self.gr_smoothed += gr_coeff * (target_gr - self.gr_smoothed);

        let leveled = ducked_sub * self.gr_smoothed;
        let sub_ceiling = ((ceiling - self.dry_sub_env).max(0.02)) * 0.90;
        let safe_sub = soft_limit_c1(leveled, sub_ceiling);

        let combined_gain = (duck * self.gr_smoothed).clamp(0.01, 1.0);
        let gr_db = if sub_signal.abs() > 1e-6 {
            (-20.0 * combined_gain.log10()).max(0.0) as f32
        } else {
            0.0
        };

        (safe_sub, gr_db, (duck * self.gr_smoothed).clamp(0.0, 1.0))
    }

    /// Smoothly updates the block-level gain reduction meter for UI telemetry.
    pub fn update_block_meter(&mut self, block_peak_gr_db: f32) {
        if !self.enabled {
            self.current_gr_db = 0.0;
            return;
        }
        if block_peak_gr_db >= self.current_gr_db {
            self.current_gr_db = block_peak_gr_db;
        } else {
            self.current_gr_db = self.current_gr_db * 0.85 + block_peak_gr_db * 0.15;
            if self.current_gr_db < 0.01 {
                self.current_gr_db = 0.0;
            }
        }
    }
}

#[inline]
fn db_to_linear(db: f64) -> f64 {
    10.0_f64.powf(db / 20.0)
}

/// C1-continuous soft-knee limiter (continuous value AND derivative across the knee boundary)
/// preventing the abrupt 24% step discontinuity of a piecewise `if |x| > c { c * tanh(x/c) }`.
#[inline]
fn soft_limit_c1(x: f64, ceiling: f64) -> f64 {
    let c = ceiling.max(0.02);
    let knee = 0.65 * c;
    let ax = x.abs();
    if ax <= knee {
        x
    } else {
        let headroom = c - knee;
        x.signum() * (knee + headroom * ((ax - knee) / headroom).tanh())
    }
}

/// Single fast-transient octave-down sub-harmonic synthesizer voice:
/// `2*f BandPass -> Envelope -> Hysteresis f/2 Flip-Flop -> Soft Pre-LP -> 4th-order Pure Sine LowPass`.
#[derive(Debug, Clone)]
struct SubHarmonicVoice {
    det_coeffs: BiquadCoefficients,
    lp_coeffs: BiquadCoefficients,
    det_bp: BiquadFilter,
    lp1: BiquadFilter,
    lp2: BiquadFilter,
    envelope: f64,
    zero_cross_armed: bool,
    divider_sign: f64,
    divider_smooth: f64,
    divider_lp_coeff: f64,
}

impl SubHarmonicVoice {
    fn new() -> Self {
        Self {
            det_coeffs: BiquadCoefficients::identity(),
            lp_coeffs: BiquadCoefficients::identity(),
            det_bp: BiquadFilter::new(),
            lp1: BiquadFilter::new(),
            lp2: BiquadFilter::new(),
            envelope: 0.0,
            zero_cross_armed: true,
            divider_sign: 1.0,
            divider_smooth: 0.0,
            divider_lp_coeff: 0.02,
        }
    }

    fn configure(&mut self, target_sub_hz: f64, sample_rate: f64) {
        let sr = sample_rate.max(8_000.0);
        let det_hz = (2.0 * target_sub_hz).clamp(52.0, 220.0);
        self.det_coeffs = BiquadCoefficients::from_params(
            FilterType::BandPass,
            det_hz,
            0.0,
            DETECTOR_VOICE_Q,
            sr,
        );

        let lp_hz = (target_sub_hz * 1.48).clamp(40.0, 108.0);
        self.lp_coeffs = BiquadCoefficients::from_params(
            FilterType::LowPass,
            lp_hz,
            0.0,
            BUTTERWORTH_Q,
            sr,
        );

        // Gentle 1-pole pre-smoothing rounds off high-frequency square-wave edges without attenuating fundamental sub-bass
        let pre_smooth_hz = (target_sub_hz * 4.5).clamp(130.0, 320.0);
        self.divider_lp_coeff =
            (1.0 - (-2.0 * std::f64::consts::PI * pre_smooth_hz / sr).exp()).clamp(1e-4, 1.0);
    }

    fn reset(&mut self) {
        self.det_bp.reset();
        self.lp1.reset();
        self.lp2.reset();
        self.envelope = 0.0;
        self.zero_cross_armed = true;
        self.divider_sign = 1.0;
        self.divider_smooth = 0.0;
    }

    #[inline]
    fn process_sample(&mut self, mono_in: f64, attack_coeff: f64, release_coeff: f64) -> f64 {
        let detected = self.det_bp.process_sample(mono_in, &self.det_coeffs);

        let rectified = detected.abs();
        if rectified > self.envelope {
            self.envelope += attack_coeff * (rectified - self.envelope);
        } else {
            self.envelope += release_coeff * (rectified - self.envelope);
            if self.envelope < 1e-12 {
                self.envelope = 0.0;
            }
        }

        if detected < -ZERO_CROSS_HYSTERESIS {
            self.zero_cross_armed = true;
        } else if self.zero_cross_armed && detected > ZERO_CROSS_HYSTERESIS {
            self.zero_cross_armed = false;
            self.divider_sign = -self.divider_sign;
        }

        // Smooth quadratic soft-knee noise gate eliminates threshold onset clicks
        let gate_width = 0.0012;
        let gated = if self.envelope <= NOISE_GATE_THRESHOLD {
            0.0
        } else if self.envelope < NOISE_GATE_THRESHOLD + gate_width {
            let t = (self.envelope - NOISE_GATE_THRESHOLD) / gate_width;
            0.5 * gate_width * t * t
        } else {
            self.envelope - NOISE_GATE_THRESHOLD - 0.5 * gate_width
        };

        let restored_env = (gated * ENVELOPE_MAKEUP_DRIVE).tanh() * ENVELOPE_SOFT_CEILING;
        self.divider_smooth += self.divider_lp_coeff * (self.divider_sign - self.divider_smooth);
        let raw_sub = self.divider_smooth * restored_env * FRAC_PI_4;

        let lp1 = self.lp1.process_sample(raw_sub, &self.lp_coeffs);
        self.lp2.process_sample(lp1, &self.lp_coeffs)
    }
}

/// Purist 3-Voice Digital Epicenter Sub-Harmonic Bass Restorer + Active Para-BASS Contour
/// (`AudioProcessor`, zero allocations in `process_block`).
///
/// Signal flow:
/// 1. 3 overlapping fast-transient sub-harmonic voices (`0.78x`, `1.00x`, `1.28x Sweep`)
///    covering every bass guitar & kick note (`55-160 Hz -> 27.5-80 Hz`) with zero dead zones.
/// 2. Coherent mono sub-bass injection summed into L & R (scaled by `Intensity` and `Wide`).
/// 3. Active `Para-BASS` resonant Peaking contour centered on `Sweep` (bandwidth `Wide`, gain
///    proportional to `Intensity`) sculpting BOTH synthesized and natural sub-bass seamlessly.
/// 4. 4th-order Butterworth PFM subsonic HighPass (`24 dB/oct` at `pfm_subsonic_hz`) protecting
///    compact subwoofers (e.g. Sony HT-S40R 6.3") from below-tuning excursion.
pub struct EpicenterBassStage {
    enabled: bool,
    intensity_norm: f64,
    sweep_hz: f64,
    wide: f64,
    pfm_subsonic_hz: f64,
    sample_rate: f64,

    voices: [SubHarmonicVoice; 3],
    side_voice_weight: f64,

    // Shared 4th-order Butterworth LowPass pre-filter rejects vocals/guitars (>160 Hz) before detection
    pre_lp_coeffs: BiquadCoefficients,
    pre_lp1: BiquadFilter,
    pre_lp2: BiquadFilter,

    attack_coeff: f64,
    release_coeff: f64,

    // Per-channel active Para-BASS contour & 24 dB/oct PFM subsonic protection
    parabass_coeffs: BiquadCoefficients,
    parabass_out: [BiquadFilter; MAX_DSP_CHANNELS],

    pfm_hp_coeffs: BiquadCoefficients,
    pfm_out_hp1: [BiquadFilter; MAX_DSP_CHANNELS],
    pfm_out_hp2: [BiquadFilter; MAX_DSP_CHANNELS],

    leveler: SubBassLeveler,
    wet_gain: ParameterSmoother,
    synth_enable_mix: ParameterSmoother,
    pfm_enable_mix: ParameterSmoother,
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
            voices: [
                SubHarmonicVoice::new(),
                SubHarmonicVoice::new(),
                SubHarmonicVoice::new(),
            ],
            side_voice_weight: 0.45,
            pre_lp_coeffs: BiquadCoefficients::identity(),
            pre_lp1: BiquadFilter::new(),
            pre_lp2: BiquadFilter::new(),
            attack_coeff: 0.01,
            release_coeff: 0.001,
            parabass_coeffs: BiquadCoefficients::identity(),
            parabass_out: [BiquadFilter::new(); MAX_DSP_CHANNELS],
            pfm_hp_coeffs: BiquadCoefficients::identity(),
            pfm_out_hp1: [BiquadFilter::new(); MAX_DSP_CHANNELS],
            pfm_out_hp2: [BiquadFilter::new(); MAX_DSP_CHANNELS],
            leveler: SubBassLeveler::new(),
            wet_gain: ParameterSmoother::new(0.0),
            synth_enable_mix: ParameterSmoother::new(0.0),
            pfm_enable_mix: ParameterSmoother::new(0.0),
        };
        stage.leveler
            .configure(defaults.leveler_enabled, defaults.output_ceiling_db as f64);
        stage.prepare(48_000.0, 2);
        stage
    }

    /// Returns the dedicated Epicenter sub-bass leveler's live gain reduction in positive dB.
    pub fn current_gain_reduction_db(&self) -> f32 {
        if self.enabled {
            self.leveler.current_gain_reduction_db()
        } else {
            0.0
        }
    }

    /// Updates Epicenter parameters safely without allocating memory.
    pub fn configure(&mut self, dto: &EpicenterDto) {
        let safe = dto.sanitized();
        let next_intensity = (safe.intensity as f64) * 0.01;
        let next_sweep = safe.sweep_hz as f64;
        let next_wide = safe.wide as f64;
        let next_pfm = safe.pfm_subsonic_hz as f64;
        let prev_ceiling = self.leveler.ceiling_linear();

        self.leveler
            .configure(safe.leveler_enabled, safe.output_ceiling_db as f64);
        let next_ceiling = self.leveler.ceiling_linear();

        let filter_params_changed = (self.sweep_hz - next_sweep).abs() > 1e-6
            || (self.wide - next_wide).abs() > 1e-6
            || (self.pfm_subsonic_hz - next_pfm).abs() > 1e-6
            || (self.intensity_norm - next_intensity).abs() > 1e-6
            || (prev_ceiling - next_ceiling).abs() > 1e-6
            || self.enabled != safe.enabled;

        self.enabled = safe.enabled;
        self.intensity_norm = next_intensity;
        self.sweep_hz = next_sweep;
        self.wide = next_wide;
        self.pfm_subsonic_hz = next_pfm;
        // Wide blends the flanking sub-harmonic voices (0.78x and 1.28x Sweep) around the center voice
        self.side_voice_weight = ((next_wide - 0.5) / 1.5).clamp(0.18, 0.85);

        self.synth_enable_mix
            .set_target(if safe.enabled { 1.0 } else { 0.0 });
        self.pfm_enable_mix
            .set_target(if safe.enabled { 1.0 } else { 0.0 });
        self.wet_gain.set_target(if safe.enabled {
            next_intensity * WET_SUB_SCALE
        } else {
            0.0
        });

        if filter_params_changed {
            self.recompute_coefficients();
        }
    }

    fn recompute_coefficients(&mut self) {
        let sr = self.sample_rate.max(8_000.0);
        let center_hz = self.sweep_hz.clamp(27.0, 63.0);

        // 4th-order LowPass pre-filter strips vocals/guitars (> ~155 Hz) before the 3 bass detectors
        let pre_lp_hz = (center_hz * 3.0).clamp(115.0, 175.0);
        self.pre_lp_coeffs = BiquadCoefficients::from_params(
            FilterType::LowPass,
            pre_lp_hz,
            0.0,
            BUTTERWORTH_Q,
            sr,
        );

        for (i, &ratio) in VOICE_RATIOS.iter().enumerate() {
            let voice_hz = (center_hz * ratio).clamp(24.0, 82.0);
            self.voices[i].configure(voice_hz, sr);
        }

        // Authentic Para-BASS active resonant contour at Sweep with Q controlled by Wide,
        // scaled cleanly by the sub-bass output ceiling so lowering the leveler tames total Epicenter bass.
        let parabass_q = (1.55 / self.wide).clamp(0.70, 2.8);
        let parabass_db = if self.enabled {
            self.intensity_norm * MAX_PARABASS_CONTOUR_DB * self.leveler.ceiling_linear()
        } else {
            0.0
        };
        self.parabass_coeffs = BiquadCoefficients::from_params(
            FilterType::Peaking,
            center_hz,
            parabass_db,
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

    /// Stage A (Pre-EQ): 3-voice polyphonic sub-harmonic synthesis + `SubBassLeveler` +
    /// active `Para-BASS` contour with click-free enable/disable crossfade.
    /// Runs BEFORE `GainStage` and `EqualizerRack` so EQ bands directly sculpt restored sub-bass.
    pub fn process_synthesis(&mut self, interleaved: &mut [f32], frames: usize, channels: usize) {
        if frames == 0 || channels == 0 {
            return;
        }
        let sample_count = frames * channels;
        if interleaved.len() < sample_count {
            return;
        }

        if !self.enabled && self.synth_enable_mix.current() < 1e-6 && self.wet_gain.current() < 1e-6
        {
            self.leveler.clear_meter();
            return;
        }

        let ch_count = channels.min(MAX_DSP_CHANNELS);
        let mut block_peak_gr_db = 0.0_f32;

        for frame in 0..frames {
            let base = frame * channels;

            let c0 = sanitize_f64(interleaved[base]);
            let mono = if channels >= 2 {
                0.5 * (c0 + sanitize_f64(interleaved[base + 1]))
            } else {
                c0
            };

            // Strip vocals/guitars/hi-hats (24 dB/oct) so the 3 detectors lock purely onto bass
            let bass_only = self.pre_lp2.process_sample(
                self.pre_lp1.process_sample(mono, &self.pre_lp_coeffs),
                &self.pre_lp_coeffs,
            );

            // 3 overlapping sub-harmonic voices cover all bass notes seamlessly
            let v_low =
                self.voices[0].process_sample(bass_only, self.attack_coeff, self.release_coeff);
            let v_mid =
                self.voices[1].process_sample(bass_only, self.attack_coeff, self.release_coeff);
            let v_hi =
                self.voices[2].process_sample(bass_only, self.attack_coeff, self.release_coeff);

            let synthesized_sub = v_mid + (v_low + v_hi) * (self.side_voice_weight * 0.65);

            let wet_g = self.wet_gain.next();
            let mix = self.synth_enable_mix.next();
            let raw_sub_injection = synthesized_sub * wet_g;
            let (sub_injection, sample_gr_db, contour_scale) =
                self.leveler.process_sample(mono, raw_sub_injection);
            if sample_gr_db > block_peak_gr_db {
                block_peak_gr_db = sample_gr_db;
            }

            for ch in 0..ch_count {
                let dry = sanitize_f64(interleaved[base + ch]);
                let summed = if ch < 2 { dry + sub_injection } else { dry };

                let raw_contoured =
                    self.parabass_out[ch].process_sample(summed, &self.parabass_coeffs);
                let contoured = summed + (raw_contoured - summed) * contour_scale;

                let out = dry + mix * (contoured - dry);
                interleaved[base + ch] = if out.is_finite() { out as f32 } else { 0.0 };
            }
        }

        self.leveler.update_block_meter(block_peak_gr_db);
    }

    /// Stage B (Post-EQ): 24 dB/oct Butterworth PFM subsonic HighPass speaker protection
    /// with click-free enable/disable crossfade. Runs AFTER `EqualizerRack` so even heavy
    /// LowShelf EQ boosts cannot send dangerous subsonic excursion to compact subwoofers.
    pub fn process_subsonic_protection(
        &mut self,
        interleaved: &mut [f32],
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

        if !self.enabled && self.pfm_enable_mix.current() < 1e-6 {
            return;
        }

        let ch_count = channels.min(MAX_DSP_CHANNELS);

        for frame in 0..frames {
            let base = frame * channels;
            let mix = self.pfm_enable_mix.next();

            for ch in 0..ch_count {
                let dry = sanitize_f64(interleaved[base + ch]);
                let hp1 = self.pfm_out_hp1[ch].process_sample(dry, &self.pfm_hp_coeffs);
                let protected = self.pfm_out_hp2[ch].process_sample(hp1, &self.pfm_hp_coeffs);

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
        self.attack_coeff = (1.0 - (-1.0 / (0.0025 * sr)).exp()).clamp(1e-5, 1.0);
        self.release_coeff = (1.0 - (-1.0 / (0.075 * sr)).exp()).clamp(1e-6, 1.0);
        self.wet_gain.configure(sr, 10.0);
        self.synth_enable_mix.configure(sr, 10.0);
        self.pfm_enable_mix.configure(sr, 10.0);
        self.leveler.prepare(sr);
        self.recompute_coefficients();
    }

    fn reset(&mut self) {
        self.pre_lp1.reset();
        self.pre_lp2.reset();
        for v in &mut self.voices {
            v.reset();
        }
        for ch in 0..MAX_DSP_CHANNELS {
            self.parabass_out[ch].reset();
            self.pfm_out_hp1[ch].reset();
            self.pfm_out_hp2[ch].reset();
        }
        self.leveler.reset();

        let target_mix = if self.enabled { 1.0 } else { 0.0 };
        let target_wet = if self.enabled {
            self.intensity_norm * WET_SUB_SCALE
        } else {
            0.0
        };
        self.synth_enable_mix.snap_to(target_mix);
        self.pfm_enable_mix.snap_to(target_mix);
        self.wet_gain.snap_to(target_wet);
    }

    fn process_block(&mut self, interleaved: &mut [f32], frames: usize, channels: usize) {
        self.process_synthesis(interleaved, frames, channels);
        self.process_subsonic_protection(interleaved, frames, channels);
    }

    fn set_enabled(&mut self, enabled: bool) {
        self.enabled = enabled;
        let target = if enabled { 1.0 } else { 0.0 };
        self.synth_enable_mix.set_target(target);
        self.pfm_enable_mix.set_target(target);
        self.wet_gain.set_target(if enabled {
            self.intensity_norm * WET_SUB_SCALE
        } else {
            0.0
        });
        self.recompute_coefficients();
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

    /// Simulates a realistic 120 BPM kick + moving bassline (`D2 73Hz, E2 82Hz, G2 98Hz, A2 110Hz`)
    /// with upper-band guitar/vocals at Apple Music (-14 LUFS) levels and NO sub-55 Hz content.
    fn generate_realistic_apple_music_bass_groove(sample_rate: f64, total_secs: f64) -> Vec<f32> {
        let frames = (sample_rate * total_secs) as usize;
        let bass_notes = [73.42_f64, 82.41, 98.00, 110.00]; // D2, E2, G2, A2
        let beat_frames = (sample_rate * 0.5) as usize; // 120 BPM = 0.5s/beat
        let mut out = Vec::with_capacity(frames * 2);
        let mut bass_phase = 0.0_f64;

        for n in 0..frames {
            let t = n as f64 / sample_rate;
            let beat_idx = n / beat_frames;
            let beat_pos_sec = (n % beat_frames) as f64 / sample_rate;

            // 80 ms punchy kick transient sweeping 125 Hz -> 68 Hz (lacking deep 35-55 Hz sub)
            let kick_env = (-beat_pos_sec / 0.045).exp();
            let kick_freq = 68.0 + 57.0 * (-beat_pos_sec / 0.025).exp();
            let kick = 0.14 * kick_env * (2.0 * PI * kick_freq * beat_pos_sec).sin();

            // Moving bass guitar note (0.09 amplitude, ~ -21 dBFS)
            let note_hz = bass_notes[beat_idx % bass_notes.len()];
            bass_phase += 2.0 * PI * note_hz / sample_rate;
            let bass = 0.09 * bass_phase.sin();

            // Busy upper instrumentation (guitars + vocal + hi-hat)
            let upper = 0.14 * (2.0 * PI * 240.0 * t).sin()
                + 0.16 * (2.0 * PI * 520.0 * t).sin()
                + 0.10 * (2.0 * PI * 2400.0 * t).sin();

            let s = (kick + bass + upper) as f32;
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

    /// Computes RMS energy strictly inside the 28-62 Hz sub-bass band via 4th-order Butterworth BandPass.
    fn sub_bass_band_rms(interleaved: &[f32], sample_rate: f64) -> f64 {
        let hp_c = BiquadCoefficients::from_params(FilterType::HighPass, 28.0, 0.0, BUTTERWORTH_Q, sample_rate);
        let lp_c = BiquadCoefficients::from_params(FilterType::LowPass, 62.0, 0.0, BUTTERWORTH_Q, sample_rate);
        let mut hp1 = BiquadFilter::new();
        let mut hp2 = BiquadFilter::new();
        let mut lp1 = BiquadFilter::new();
        let mut lp2 = BiquadFilter::new();

        let frames = interleaved.len() / 2;
        let skip = frames / 4;
        let mut sum_sq = 0.0_f64;
        let mut count = 0usize;

        for n in 0..frames {
            let x = interleaved[n * 2] as f64;
            let y = lp2.process_sample(
                lp1.process_sample(
                    hp2.process_sample(hp1.process_sample(x, &hp_c), &hp_c),
                    &lp_c,
                ),
                &lp_c,
            );
            if n >= skip {
                sum_sq += y * y;
                count += 1;
            }
        }
        (sum_sq / count.max(1) as f64).sqrt()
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
    fn certifies_real_sub_bass_boost_on_realistic_moving_kick_and_bass_groove() {
        let sr = 48_000.0;
        let input = generate_realistic_apple_music_bass_groove(sr, 2.0);
        let frames = input.len() / 2;

        let dry_sub_rms = sub_bass_band_rms(&input, sr);

        let mut stage = EpicenterBassStage::new();
        stage.prepare(sr, 2);
        stage.configure(&EpicenterDto {
            enabled: true,
            intensity: 50.0,
            sweep_hz: 45.0,
            wide: 1.1,
            pfm_subsonic_hz: 28.0,
            ..EpicenterDto::default()
        });
        stage.reset();

        let mut out = input.clone();
        stage.process_block(&mut out, frames, 2);

        let wet_sub_rms = sub_bass_band_rms(&out, sr);
        let sub_gain_db = 20.0 * ((wet_sub_rms + 1e-9) / (dry_sub_rms + 1e-9)).log10();

        println!(
            "[CERTIFY GROOVE] dry_sub_rms={dry_sub_rms:.5} wet_sub_rms={wet_sub_rms:.5} delta=+{sub_gain_db:.2} dB"
        );
        assert!(
            sub_gain_db > 10.0,
            "Epicenter at 50% must deliver > +10 dB real sub-bass (28-62 Hz) restoration on realistic groove, got +{sub_gain_db:.2} dB"
        );
        assert!(
            wet_sub_rms > 0.12,
            "Restored sub-bass RMS must be unmistakably audible (> 0.12), got {wet_sub_rms:.5}"
        );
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
            ..EpicenterDto::default()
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
            ..EpicenterDto::default()
        });
        active_stage.reset();

        let mut wet_out = input.clone();
        active_stage.process_block(&mut wet_out, frames, 2);

        assert!(wet_out.iter().all(|s| s.is_finite()));
        let wet_45hz = dft_magnitude_left(&wet_out[steady_start..], sr, 45.0);
        let wet_135hz = dft_magnitude_left(&wet_out[steady_start..], sr, 135.0);

        println!("[CERTIFY 90->45Hz] wet_45hz={wet_45hz:.4} wet_135hz={wet_135hz:.4}");
        assert!(
            wet_45hz > 0.45,
            "Expected strong synthesized 45 Hz sub-bass (> 0.45), got {wet_45hz:.5}"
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

        let dry_45hz = dft_magnitude_left(&input[steady_start..], sr, 45.0);
        assert!(dry_45hz < 1e-3);

        let mut stage = EpicenterBassStage::new();
        stage.prepare(sr, 2);
        stage.configure(&EpicenterDto {
            enabled: true,
            intensity: 50.0,
            sweep_hz: 45.0,
            wide: 1.0,
            pfm_subsonic_hz: 28.0,
            ..EpicenterDto::default()
        });
        stage.reset();

        let mut out = input.clone();
        stage.process_block(&mut out, frames, 2);

        let wet_45hz = dft_magnitude_left(&out[steady_start..], sr, 45.0);
        println!("[CERTIFY POLYPHONIC] dry_45hz={dry_45hz:.5} wet_45hz={wet_45hz:.5}");
        assert!(
            wet_45hz > 0.30,
            "3-voice Epicenter must synthesize strong 45 Hz sub-bass (> 0.30) in busy polyphonic mix, got {wet_45hz:.5}"
        );
    }

    #[test]
    fn certifies_end_to_end_realtime_engine_and_fft_spectrum_with_user_10band_eq() {
        use crate::audio::fft_processor::FftProcessor;
        use crate::domain::factory_presets::default_advanced_state;
        use crate::dsp::engine::RealtimeDspEngine;

        let sr = 48_000.0;
        let input = generate_realistic_apple_music_bass_groove(sr, 2.0);
        let frames = input.len() / 2;

        // Reproduce the user's exact 10-band EQ curve (+9 dB @ 32 Hz, +8.5 dB @ 64 Hz, -6 dB preamp)
        let mut base_state = default_advanced_state();
        base_state.preamp_db = -6.0;
        base_state.limiter_enabled = true;
        let gains = [9.0, 8.5, 5.5, 1.0, 0.0, 0.0, 2.5, 4.0, 5.5, 9.0];
        for (band, &g) in base_state.bands.iter_mut().zip(gains.iter()) {
            band.gain_db = g;
        }

        // Run 1: User's 10-Band EQ with Epicenter OFF
        let mut state_off = base_state.clone();
        state_off.epicenter = EpicenterDto {
            enabled: false,
            intensity: 50.0,
            sweep_hz: 45.0,
            wide: 1.05,
            pfm_subsonic_hz: 28.0,
            ..EpicenterDto::default()
        };
        let mut eng_off = RealtimeDspEngine::new();
        eng_off.prepare(sr, 2, 1024);
        eng_off.apply_state(&state_off);
        eng_off.reset();

        let mut out_off = input.clone();
        for chunk in out_off.chunks_mut(512 * 2) {
            let f = chunk.len() / 2;
            eng_off.process_block(chunk, f, 2);
        }

        // Run 2: User's 10-Band EQ with Epicenter ON (50%, 45 Hz)
        let mut state_on = base_state.clone();
        state_on.epicenter.enabled = true;
        state_on.epicenter.intensity = 50.0;
        state_on.epicenter.sweep_hz = 45.0;
        state_on.epicenter.wide = 1.05;
        let mut eng_on = RealtimeDspEngine::new();
        eng_on.prepare(sr, 2, 1024);
        eng_on.apply_state(&state_on);
        eng_on.reset();

        let mut out_on = input.clone();
        for chunk in out_on.chunks_mut(512 * 2) {
            let f = chunk.len() / 2;
            eng_on.process_block(chunk, f, 2);
        }

        let rms_off = sub_bass_band_rms(&out_off, sr);
        let rms_on = sub_bass_band_rms(&out_on, sr);
        let gain_over_eq_db = 20.0 * ((rms_on + 1e-9) / (rms_off + 1e-9)).log10();

        // Verify live 4096-pt FFT low bins (28-62 Hz) visibly rise across rolling frames!
        let mut fft_off = FftProcessor::new();
        let mut fft_on = FftProcessor::new();
        let tail_start = (frames - 16_384) * 2;
        let mono_off: Vec<f32> = out_off[tail_start..].chunks_exact(2).map(|c| 0.5 * (c[0] + c[1])).collect();
        let mono_on: Vec<f32> = out_on[tail_start..].chunks_exact(2).map(|c| 0.5 * (c[0] + c[1])).collect();
        let mut bins_off = vec![0.0_f32; 64];
        let mut bins_on = vec![0.0_f32; 64];
        for (c_off, c_on) in mono_off.chunks(1024).zip(mono_on.chunks(1024)) {
            bins_off = fft_off.process(c_off, sr as u32);
            bins_on = fft_on.process(c_on, sr as u32);
        }
        let low_avg_off: f32 = bins_off[3..11].iter().sum::<f32>() / 8.0;
        let low_avg_on: f32 = bins_on[3..11].iter().sum::<f32>() / 8.0;

        let peak_on = out_on.iter().fold(0.0_f32, |acc, &s| acc.max(s.abs()));
        println!(
            "[CERTIFY E2E + USER 10-EQ] sub_rms_off={rms_off:.4} sub_rms_on={rms_on:.4} delta=+{gain_over_eq_db:.2} dB | fft_low_off={low_avg_off:.3} fft_low_on={low_avg_on:.3} | peak_on={peak_on:.3}"
        );

        assert!(
            gain_over_eq_db > 6.0,
            "Even ON TOP OF user's +9 dB 10-band EQ, Epicenter must add > +6 dB real sub-bass, got +{gain_over_eq_db:.2} dB"
        );
        assert!(
            low_avg_on > low_avg_off + 0.12,
            "4096-pt FFT sub-bass bars (28-62 Hz) must visibly rise on screen (off={low_avg_off:.3}, on={low_avg_on:.3})"
        );
        assert!(
            peak_on < 0.99,
            "Limiter must prevent clipping on full E2E chain (peak={peak_on:.3})"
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
            ..EpicenterDto::default()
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
            ..EpicenterDto::default()
        });
        stage.reset();

        let mut out = input.clone();
        stage.process_block(&mut out, frames, 2);

        let steady_start = (frames / 2) * 2;
        let in_rms = rms_left(&input[steady_start..]);
        let out_rms = rms_left(&out[steady_start..]);
        let attenuation_db = 20.0 * (out_rms / in_rms).log10();

        assert!(
            attenuation_db < -16.0,
            "Expected 24 dB/oct PFM @ 28 Hz to attenuate 15 Hz by > 16 dB (even with Para-BASS active), got {attenuation_db:.2} dB"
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
            ..EpicenterDto::default()
        });
        stage.reset();

        let mut buf = generate_stereo_sine(84.0, sr, 512, 0.4);
        buf[20] = f32::NAN;
        buf[21] = f32::INFINITY;
        stage.process_block(&mut buf, 512, 2);

        assert!(buf.iter().all(|s| s.is_finite()));
    }

    #[test]
    fn sub_bass_leveler_stays_transparent_on_bass_shy_track() {
        let sr = 48_000.0;
        let frames = 32_000;
        // Bass-shy track: modest 105 Hz bass harmonic + 1 kHz vocal, zero sub-bass below 60 Hz
        let mut input = Vec::with_capacity(frames * 2);
        for n in 0..frames {
            let t = n as f64 / sr;
            let s = (0.09 * (2.0 * PI * 105.0 * t).sin() + 0.15 * (2.0 * PI * 1_000.0 * t).sin())
                as f32;
            input.push(s);
            input.push(s);
        }

        let mut stage = EpicenterBassStage::new();
        stage.prepare(sr, 2);
        stage.configure(&EpicenterDto {
            enabled: true,
            intensity: 42.0,
            sweep_hz: 52.0,
            wide: 1.0,
            pfm_subsonic_hz: 28.0,
            leveler_enabled: true,
            output_ceiling_db: -3.0,
        });
        stage.reset();

        let mut out = input.clone();
        for chunk in out.chunks_mut(512 * 2) {
            let f = chunk.len() / 2;
            stage.process_block(chunk, f, 2);
        }

        let gr_db = stage.current_gain_reduction_db();
        let dry_sub = sub_bass_band_rms(&input, sr);
        let wet_sub = sub_bass_band_rms(&out, sr);

        assert!(
            gr_db < 1.0,
            "On bass-shy track, SubBassLeveler must stay transparent (GR < 1.0 dB), got {gr_db:.2} dB"
        );
        assert!(
            wet_sub > dry_sub * 5.0 && wet_sub > 0.10,
            "Bass-shy track must receive full Epicenter sub-bass restoration (dry={dry_sub:.5}, wet={wet_sub:.5})"
        );
    }

    #[test]
    fn sub_bass_leveler_actively_tames_hot_bass_heavy_track_without_clipping() {
        let sr = 48_000.0;
        let frames = 32_000;
        // Already bass-heavy track: hot 45 Hz sub + strong 90 Hz fundamental
        let mut input = Vec::with_capacity(frames * 2);
        for n in 0..frames {
            let t = n as f64 / sr;
            let s = (0.42 * (2.0 * PI * 45.0 * t).sin() + 0.32 * (2.0 * PI * 90.0 * t).sin())
                as f32;
            input.push(s);
            input.push(s);
        }

        let mut stage_leveled = EpicenterBassStage::new();
        stage_leveled.prepare(sr, 2);
        stage_leveled.configure(&EpicenterDto {
            enabled: true,
            intensity: 75.0,
            sweep_hz: 45.0,
            wide: 1.0,
            pfm_subsonic_hz: 28.0,
            leveler_enabled: true,
            output_ceiling_db: -3.0,
        });
        stage_leveled.reset();

        let mut out_leveled = input.clone();
        for chunk in out_leveled.chunks_mut(512 * 2) {
            let f = chunk.len() / 2;
            stage_leveled.process_block(chunk, f, 2);
        }

        let gr_db = stage_leveled.current_gain_reduction_db();
        let steady_start = (frames / 2) * 2;
        let peak_leveled = out_leveled[steady_start..]
            .iter()
            .fold(0.0_f32, |acc, &s| acc.max(s.abs()));

        // Compare against unleveled baseline at 0 dB ceiling
        let mut stage_unleveled = EpicenterBassStage::new();
        stage_unleveled.prepare(sr, 2);
        stage_unleveled.configure(&EpicenterDto {
            enabled: true,
            intensity: 75.0,
            sweep_hz: 45.0,
            wide: 1.0,
            pfm_subsonic_hz: 28.0,
            leveler_enabled: false,
            output_ceiling_db: 0.0,
        });
        stage_unleveled.reset();

        let mut out_unleveled = input;
        for chunk in out_unleveled.chunks_mut(512 * 2) {
            let f = chunk.len() / 2;
            stage_unleveled.process_block(chunk, f, 2);
        }
        let peak_unleveled = out_unleveled[steady_start..]
            .iter()
            .fold(0.0_f32, |acc, &s| acc.max(s.abs()));

        assert!(
            gr_db > 3.0,
            "On hot bass-heavy track, SubBassLeveler must actively engage (GR > 3.0 dB), got {gr_db:.2} dB"
        );
        assert!(
            peak_leveled < peak_unleveled * 0.75,
            "Leveled sub-bass peak ({peak_leveled:.3}) must be significantly controlled vs unleveled ({peak_unleveled:.3})"
        );
        assert!(
            peak_leveled < 1.0,
            "Leveled output must stay strictly below digital clipping on hot bass track (peak={peak_leveled:.3})"
        );
    }

    #[test]
    fn output_ceiling_minus_9db_significantly_reduces_epicenter_sub_bass_vs_0db() {
        let sr = 48_000.0;
        let frames = 32_000;
        // 90 Hz bass + 1 kHz mid vocal to verify mids stay untouched while sub-bass drops with ceiling
        let mut input = Vec::with_capacity(frames * 2);
        for n in 0..frames {
            let t = n as f64 / sr;
            let s = (0.20 * (2.0 * PI * 90.0 * t).sin() + 0.25 * (2.0 * PI * 1_000.0 * t).sin())
                as f32;
            input.push(s);
            input.push(s);
        }
        let steady_start = (frames / 2) * 2;

        let mut stage_0db = EpicenterBassStage::new();
        stage_0db.prepare(sr, 2);
        stage_0db.configure(&EpicenterDto {
            enabled: true,
            intensity: 65.0,
            sweep_hz: 45.0,
            wide: 1.0,
            pfm_subsonic_hz: 28.0,
            leveler_enabled: true,
            output_ceiling_db: 0.0,
        });
        stage_0db.reset();
        let mut out_0db = input.clone();
        stage_0db.process_block(&mut out_0db, frames, 2);

        let mut stage_m9db = EpicenterBassStage::new();
        stage_m9db.prepare(sr, 2);
        stage_m9db.configure(&EpicenterDto {
            enabled: true,
            intensity: 65.0,
            sweep_hz: 45.0,
            wide: 1.0,
            pfm_subsonic_hz: 28.0,
            leveler_enabled: true,
            output_ceiling_db: -9.0,
        });
        stage_m9db.reset();
        let mut out_m9db = input;
        stage_m9db.process_block(&mut out_m9db, frames, 2);

        let sub_0db = dft_magnitude_left(&out_0db[steady_start..], sr, 45.0);
        let sub_m9db = dft_magnitude_left(&out_m9db[steady_start..], sr, 45.0);
        let delta_sub_db = 20.0 * ((sub_m9db + 1e-9) / (sub_0db + 1e-9)).log10();

        let mid_0db = dft_magnitude_left(&out_0db[steady_start..], sr, 1_000.0);
        let mid_m9db = dft_magnitude_left(&out_m9db[steady_start..], sr, 1_000.0);
        let delta_mid_db = (20.0 * ((mid_m9db + 1e-9) / (mid_0db + 1e-9)).log10()).abs();

        assert!(
            delta_sub_db < -6.0,
            "Lowering outputCeilingDb from 0 dB to -9 dB must cut Epicenter sub-bass by > 6 dB, got {delta_sub_db:.2} dB (0dB={sub_0db:.4}, -9dB={sub_m9db:.4})"
        );
        assert!(
            delta_mid_db < 0.25,
            "Epicenter output ceiling must leave 1 kHz mids untouched (< 0.25 dB delta), got {delta_mid_db:.3} dB"
        );
    }

    #[test]
    fn cascade_order_allows_10band_eq_to_sculpt_epicenter_sub_bass() {
        use crate::domain::factory_presets::default_advanced_state;
        use crate::dsp::engine::RealtimeDspEngine;

        let sr = 48_000.0;
        let frames = 32_000;
        let input = generate_stereo_sine(90.0, sr, frames, 0.35);
        let steady_start = (frames / 2) * 2;

        // Run A: Epicenter ON (45 Hz, 50%) with 10-band EQ flat (0 dB)
        let mut flat_state = default_advanced_state();
        flat_state.limiter_enabled = false;
        flat_state.epicenter = EpicenterDto {
            enabled: true,
            intensity: 50.0,
            sweep_hz: 45.0,
            wide: 1.0,
            pfm_subsonic_hz: 28.0,
            ..EpicenterDto::default()
        };

        let mut eng_flat = RealtimeDspEngine::new();
        eng_flat.prepare(sr, 2, 1024);
        eng_flat.apply_state(&flat_state);
        eng_flat.reset();

        let mut out_flat = input.clone();
        for chunk in out_flat.chunks_mut(512 * 2) {
            let f = chunk.len() / 2;
            eng_flat.process_block(chunk, f, 2);
        }

        // Run B: Same Epicenter ON, but 32 Hz (LowShelf) & 64 Hz (Peaking) cut -9 dB in EQ10
        let mut cut_state = flat_state;
        cut_state.bands[0].gain_db = -9.0; // 32 Hz LowShelf
        cut_state.bands[1].gain_db = -9.0; // 64 Hz Peaking

        let mut eng_cut = RealtimeDspEngine::new();
        eng_cut.prepare(sr, 2, 1024);
        eng_cut.apply_state(&cut_state);
        eng_cut.reset();

        let mut out_cut = input;
        for chunk in out_cut.chunks_mut(512 * 2) {
            let f = chunk.len() / 2;
            eng_cut.process_block(chunk, f, 2);
        }

        let sub_flat = dft_magnitude_left(&out_flat[steady_start..], sr, 45.0);
        let sub_cut = dft_magnitude_left(&out_cut[steady_start..], sr, 45.0);
        let sculpt_delta_db = 20.0 * ((sub_cut + 1e-9) / (sub_flat + 1e-9)).log10();

        assert!(
            sub_flat > 0.20,
            "Flat EQ + Epicenter must produce strong 45 Hz sub-bass, got {sub_flat:.4}"
        );
        assert!(
            sculpt_delta_db < -5.0,
            "Cutting 32/64 Hz by -9 dB in EQ10 must attenuate Epicenter's 45 Hz output by > 5 dB, got {sculpt_delta_db:.2} dB (flat={sub_flat:.4}, cut={sub_cut:.4})"
        );
    }

    #[test]
    fn pfm_subsonic_protection_runs_after_eq_to_protect_subwoofer() {
        use crate::domain::factory_presets::default_advanced_state;
        use crate::dsp::engine::RealtimeDspEngine;

        let sr = 48_000.0;
        let frames = 32_000;
        let input = generate_stereo_sine(15.0, sr, frames, 0.45);
        let steady_start = (frames / 2) * 2;

        // Heavy +9 dB LowShelf @ 32 Hz PLUS Epicenter PFM @ 28 Hz
        let mut state = default_advanced_state();
        state.limiter_enabled = false;
        state.bands[0].gain_db = 9.0; // 32 Hz LowShelf +9 dB
        state.epicenter = EpicenterDto {
            enabled: true,
            intensity: 45.0,
            sweep_hz: 45.0,
            wide: 1.0,
            pfm_subsonic_hz: 28.0,
            ..EpicenterDto::default()
        };

        let mut engine = RealtimeDspEngine::new();
        engine.prepare(sr, 2, 1024);
        engine.apply_state(&state);
        engine.reset();

        let mut out = input.clone();
        for chunk in out.chunks_mut(512 * 2) {
            let f = chunk.len() / 2;
            engine.process_block(chunk, f, 2);
        }

        let in_rms = rms_left(&input[steady_start..]);
        let out_rms = rms_left(&out[steady_start..]);
        let net_db = 20.0 * ((out_rms + 1e-9) / (in_rms + 1e-9)).log10();

        assert!(
            net_db < -10.0,
            "Post-EQ 24 dB/oct PFM @ 28 Hz must attenuate 15 Hz rumble by > 10 dB even after +9 dB 32 Hz LowShelf, got {net_db:.2} dB"
        );
    }

    #[test]
    fn epicenter_sub_bass_leveler_is_completely_pop_and_click_free_across_transients() {
        // 1. Verify C1 soft limiter has ZERO step discontinuity across the knee & ceiling
        let ceiling = 0.45;
        let mut prev_y = soft_limit_c1(-1.2, ceiling);
        let mut max_step = 0.0_f64;
        for i in -12000..=12000 {
            let x = i as f64 * 0.0001;
            let y = soft_limit_c1(x, ceiling);
            max_step = max_step.max((y - prev_y).abs());
            prev_y = y;
            assert!(y.abs() <= ceiling + 1e-9, "soft_limit_c1 exceeded ceiling");
        }
        assert!(
            max_step < 0.00015,
            "soft_limit_c1 must be C1 continuous (no step pop), got max_step={max_step:.6}"
        );

        // 2. Real-world kick + bass transient burst using user's exact settings (53 Hz, -4.5 dB ceiling)
        let sr = 48_000.0;
        let frames = 24_000;
        let mut dry = Vec::with_capacity(frames * 2);
        for n in 0..frames {
            let t = n as f64 / sr;
            // Repeated punchy kick bursts (106 Hz + 53 Hz) crossing SubBassLeveler ceiling repeatedly
            let beat_phase = (t * 2.5).fract();
            let env = if beat_phase < 0.01 {
                beat_phase / 0.01
            } else {
                (-(beat_phase - 0.01) * 8.0).exp()
            };
            let s = (env
                * (0.55 * (2.0 * PI * 106.0 * t).sin() + 0.35 * (2.0 * PI * 53.0 * t).sin()))
                as f32;
            dry.push(s);
            dry.push(s);
        }

        let mut stage = EpicenterBassStage::new();
        stage.prepare(sr, 2);
        stage.configure(&EpicenterDto {
            enabled: true,
            intensity: 55.0,
            sweep_hz: 53.0,
            wide: 1.4,
            pfm_subsonic_hz: 24.0,
            leveler_enabled: true,
            output_ceiling_db: -4.5,
        });
        stage.reset();

        let mut wet = dry.clone();
        for chunk in wet.chunks_mut(512 * 2) {
            let f = chunk.len() / 2;
            stage.process_synthesis(chunk, f, 2);
        }

        // Inspect sample-to-sample slew of the ADDED Epicenter delta (wet - dry) on Left channel
        let mut prev_delta = (wet[0] - dry[0]) as f64;
        let mut max_delta_slew = 0.0_f64;
        for f in 1..frames {
            let delta = (wet[f * 2] - dry[f * 2]) as f64;
            max_delta_slew = max_delta_slew.max((delta - prev_delta).abs());
            prev_delta = delta;
        }

        assert!(
            max_delta_slew < 0.020,
            "Epicenter added sub-bass must be click/pop-free (max 1-sample slew < 0.020), got {max_delta_slew:.5}"
        );
    }
}
