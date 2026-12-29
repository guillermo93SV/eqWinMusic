use crate::domain::models::DspStateDto;
use crate::dsp::auto_loudness::AutoLoudnessStage;
use crate::dsp::epicenter::EpicenterBassStage;
use crate::dsp::equalizer_rack::EqualizerRack;
use crate::dsp::input_leveler::InputLevelerStage;
use crate::dsp::processor::AudioProcessor;
use crate::dsp::smoother::ParameterSmoother;
use crate::dsp::stages::{GainStage, StereoBalanceStage, TransparentBassLimiter};
use crate::dsp::stereo_stage::StereoStage;

/// Real-time OOP DSP signal chain facade (studio hardware cascade order):
/// `[1] InputLevelerStage -> [2] EpicenterBassStage::process_synthesis -> [3] GainStage
///  -> [4] EqualizerRack -> [5] AutoLoudnessStage -> [6] EpicenterBassStage::process_subsonic_protection
///  -> [7] StereoStage -> [8] StereoBalanceStage -> [9] TransparentBassLimiter`
/// with click-free bypass crossfade and zero allocations in `process_block`.
pub struct RealtimeDspEngine {
    input_leveler: InputLevelerStage,
    gain_stage: GainStage,
    epicenter: EpicenterBassStage,
    eq_rack: EqualizerRack,
    auto_loudness: AutoLoudnessStage,
    stereo_stage: StereoStage,
    balance_stage: StereoBalanceStage,
    limiter: TransparentBassLimiter,
    wet_mix: ParameterSmoother,
    bypass: bool,
    raw_dry_scratch: Vec<f32>,
}

impl Default for RealtimeDspEngine {
    fn default() -> Self {
        Self::new()
    }
}

impl RealtimeDspEngine {
    pub fn new() -> Self {
        Self {
            input_leveler: InputLevelerStage::new(),
            gain_stage: GainStage::new(),
            epicenter: EpicenterBassStage::new(),
            eq_rack: EqualizerRack::new(),
            auto_loudness: AutoLoudnessStage::new(),
            stereo_stage: StereoStage::new(),
            balance_stage: StereoBalanceStage::new(),
            limiter: TransparentBassLimiter::new(),
            wet_mix: ParameterSmoother::new(1.0),
            bypass: false,
            raw_dry_scratch: Vec::new(),
        }
    }

    /// Pre-allocates scratch memory and prepares every stage for the stream format.
    pub fn prepare(&mut self, sample_rate: f64, channels: usize, max_frames: usize) {
        let safe_sr = if sample_rate.is_finite() {
            sample_rate.clamp(8_000.0, 384_000.0)
        } else {
            48_000.0
        };
        let safe_ch = channels.clamp(1, 8);
        self.input_leveler.prepare(safe_sr, safe_ch);
        self.gain_stage.prepare(safe_sr, safe_ch);
        self.epicenter.prepare(safe_sr, safe_ch);
        self.eq_rack.prepare(safe_sr, safe_ch);
        self.auto_loudness.prepare(safe_sr, safe_ch);
        self.stereo_stage.prepare(safe_sr, safe_ch);
        self.balance_stage.prepare(safe_sr, safe_ch);
        self.limiter.prepare(safe_sr, safe_ch);
        self.wet_mix.configure(safe_sr, 8.0);
        let scratch_len = max_frames.clamp(1024, 65_536).saturating_mul(safe_ch);
        self.raw_dry_scratch.resize(scratch_len, 0.0);
    }

    /// Clears all internal filter and envelope states without reallocating.
    pub fn reset(&mut self) {
        self.input_leveler.reset();
        self.gain_stage.reset();
        self.epicenter.reset();
        self.eq_rack.reset();
        self.auto_loudness.reset();
        self.stereo_stage.reset();
        self.balance_stage.reset();
        self.limiter.reset();
        self.wet_mix.snap_to(if self.bypass { 0.0 } else { 1.0 });
    }

    /// Applies a `DspStateDto` snapshot safely across all stages without allocations.
    pub fn apply_state(&mut self, state: &DspStateDto) {
        let safe = state.sanitized();
        self.bypass = safe.bypass;
        self.wet_mix.set_target(if safe.bypass { 0.0 } else { 1.0 });
        self.input_leveler.configure(&safe.input_leveler);
        self.gain_stage.set_gain_db(safe.preamp_db as f64);
        self.epicenter.configure(&safe.epicenter);
        self.eq_rack.configure_bands(&safe.bands);
        self.auto_loudness.configure(&safe.auto_loudness);
        self.stereo_stage.configure(&safe.stereo_stage);
        self.balance_stage.set_balance(safe.balance as f64);
        self.limiter.set_enabled(safe.limiter_enabled);
        self.limiter
            .set_ceiling_db((safe.limiter_ceiling_db as f64).min(-0.2));
    }

    /// Feeds the live Windows master volume (`0.0..=1.0`) into the Fletcher-Munson Auto-Loudness stage.
    pub fn update_master_volume(&mut self, volume: f32) {
        self.auto_loudness.set_master_volume(volume as f64);
    }

    /// Processes an interleaved float32 audio block in-place with zero heap allocations.
    pub fn process_block(&mut self, interleaved: &mut [f32], frames: usize, channels: usize) {
        if frames == 0 || channels == 0 {
            return;
        }
        let Some(sample_count) = frames.checked_mul(channels) else {
            return;
        };
        if interleaved.len() < sample_count {
            return;
        }

        // Sanitize incoming samples before any stage (protects envelopes & IIR filters from
        // corrupt NaN/Inf/driver-garbage spikes that could otherwise duck audio for seconds)
        for sample in &mut interleaved[..sample_count] {
            if !sample.is_finite() {
                *sample = 0.0;
            } else if *sample > 16.0 {
                *sample = 16.0;
            } else if *sample < -16.0 {
                *sample = -16.0;
            }
        }

        // Fast bypass path once crossfade has fully settled at dry
        if self.bypass && self.wet_mix.current() < 1e-6 {
            return;
        }

        let needs_crossfade = self.bypass || (self.wet_mix.current() - 1.0).abs() > 1e-6;
        let can_crossfade = needs_crossfade && self.raw_dry_scratch.len() >= sample_count;
        if can_crossfade {
            self.raw_dry_scratch[..sample_count].copy_from_slice(&interleaved[..sample_count]);
        }

        // Studio hardware cascade order:
        // [1] Input Auto-Leveler normalizes quiet tracks before synthesis & EQ
        self.input_leveler
            .process_block(interleaved, frames, channels);
        // [2] Epicenter synthesis (3-voice + SubBassLeveler + Para-BASS) feeds directly into EQ
        self.epicenter
            .process_synthesis(interleaved, frames, channels);
        // [3] Preamp / Output Gain
        self.gain_stage.process_block(interleaved, frames, channels);
        // [4] EqualizerRack (10-Band / Basic / Expert + Shelves) sculpts Epicenter's sub-bass
        self.eq_rack.process_block(interleaved, frames, channels);
        // [5] Fletcher-Munson Auto-Loudness equal-loudness contour
        self.auto_loudness
            .process_block(interleaved, frames, channels);
        // [6] Post-EQ 24 dB/oct PFM subsonic HighPass protects compact subwoofers
        self.epicenter
            .process_subsonic_protection(interleaved, frames, channels);
        // [7] Stereo Stage (Mono Bass + Mid/Side Width + Headphone Crossfeed)
        self.stereo_stage
            .process_block(interleaved, frames, channels);
        // [8] Stereo L/R Balance
        self.balance_stage
            .process_block(interleaved, frames, channels);
        // [9] Transparent True-Peak Bass Limiter
        self.limiter.process_block(interleaved, frames, channels);

        if can_crossfade {
            for frame in 0..frames {
                let wet = self.wet_mix.next() as f32;
                let dry_w = 1.0 - wet;
                let base = frame * channels;
                for ch in 0..channels {
                    let idx = base + ch;
                    interleaved[idx] = self.raw_dry_scratch[idx] * dry_w + interleaved[idx] * wet;
                }
            }
        }

        // Final acoustic safety rail: guarantee finite output and prevent runaway speaker blasts
        // even when the Master Limiter is disabled.
        for sample in &mut interleaved[..sample_count] {
            if !sample.is_finite() {
                *sample = 0.0;
            } else if *sample > 4.0 {
                *sample = 4.0;
            } else if *sample < -4.0 {
                *sample = -4.0;
            }
        }
    }

    /// Returns the limiter's current gain reduction in positive dB.
    pub fn limiter_gain_reduction_db(&self) -> f32 {
        self.limiter.current_gain_reduction_db()
    }

    /// Returns the Epicenter dedicated sub-bass output leveler's live gain reduction in positive dB.
    pub fn epicenter_gain_reduction_db(&self) -> f32 {
        self.epicenter.current_gain_reduction_db()
    }

    /// Returns the live short-term input RMS loudness in dBFS (`[-60.0, 0.0]`).
    pub fn input_rms_dbfs(&self) -> f32 {
        self.input_leveler.input_rms_dbfs()
    }

    /// Returns the signed gain currently applied by the Input Auto-Leveler in dB.
    pub fn input_leveler_gain_db(&self) -> f32 {
        self.input_leveler.current_gain_db()
    }
}

#[cfg(test)]
mod tests {
    use std::f32::consts::PI;

    use super::*;
    use crate::domain::models::{
        AutoLoudnessDto, ChannelMask, EpicenterDto, EqBandDto, EqMode, FilterType,
        InputLevelerDto, StereoStageDto,
    };
    use crate::dsp::resampler::{CubicHermiteResampler, LinearResampler};

    fn generate_stereo_sine(freq_hz: f32, sample_rate: f32, frames: usize, amp: f32) -> Vec<f32> {
        let mut buf = Vec::with_capacity(frames * 2);
        for n in 0..frames {
            let s = amp * (2.0 * PI * freq_hz * n as f32 / sample_rate).sin();
            buf.push(s);
            buf.push(s);
        }
        buf
    }

    fn rms(samples: &[f32]) -> f32 {
        let sum_sq: f64 = samples.iter().map(|&s| (s as f64) * (s as f64)).sum();
        (sum_sq / samples.len().max(1) as f64).sqrt() as f32
    }

    #[test]
    fn low_shelf_60hz_plus_10db_boosts_bass_energy_accurately() {
        let sample_rate = 48_000.0;
        let frames = 4800; // 100 ms so biquad & smoothers reach steady state
        let mut engine = RealtimeDspEngine::new();
        engine.prepare(sample_rate, 2, frames);

        let state = DspStateDto {
            bypass: false,
            preamp_db: 0.0,
            balance: 0.0,
            limiter_enabled: false,
            limiter_ceiling_db: -0.2,
            mode: EqMode::Expert,
            active_preset_id: None,
            bands: vec![EqBandDto {
                id: "bass".into(),
                filter_type: FilterType::LowShelf,
                frequency_hz: 120.0,
                gain_db: 10.0,
                q_factor: 0.71,
                channel_mask: ChannelMask::Both,
                enabled: true,
            }],
            epicenter: EpicenterDto::default(),
            input_leveler: InputLevelerDto::default(),
            auto_loudness: AutoLoudnessDto::default(),
            stereo_stage: StereoStageDto::default(),
        };
        engine.apply_state(&state);

        let dry = generate_stereo_sine(60.0, sample_rate as f32, frames, 0.1);
        let mut wet = dry.clone();
        engine.process_block(&mut wet, frames, 2);

        // Measure steady-state second half
        let half = frames;
        let dry_rms = rms(&dry[half..]);
        let wet_rms = rms(&wet[half..]);
        let measured_gain_db = 20.0 * (wet_rms / dry_rms).log10();

        assert!(
            measured_gain_db > 7.5 && measured_gain_db < 11.0,
            "Expected ~+9..10 dB gain at 60 Hz for 120 Hz +10 dB LowShelf, got {measured_gain_db:.2} dB"
        );
    }

    #[test]
    fn transparent_bass_limiter_tames_overdriven_60hz_bass_below_minus_0_1_dbfs() {
        let sample_rate = 48_000.0;
        let frames = 4800;
        let mut engine = RealtimeDspEngine::new();
        engine.prepare(sample_rate, 2, frames);

        // +12 dB preamp on an already hot 0.85 amplitude 60 Hz bass sine (~+10.6 dBFS input)
        let state = DspStateDto {
            bypass: false,
            preamp_db: 12.0,
            balance: 0.0,
            limiter_enabled: true,
            limiter_ceiling_db: -0.2,
            mode: EqMode::Expert,
            active_preset_id: None,
            bands: vec![],
            epicenter: EpicenterDto::default(),
            input_leveler: InputLevelerDto::default(),
            auto_loudness: AutoLoudnessDto::default(),
            stereo_stage: StereoStageDto::default(),
        };
        engine.apply_state(&state);

        let mut buf = generate_stereo_sine(60.0, sample_rate as f32, frames, 0.85);
        engine.process_block(&mut buf, frames, 2);

        let minus_0_1_dbfs_lin = 10.0_f32.powf(-0.1 / 20.0); // ~0.98855
        let mut peak = 0.0f32;
        for &s in &buf {
            assert!(s.is_finite(), "Limiter emitted NaN/Inf sample");
            peak = peak.max(s.abs());
        }

        assert!(
            peak <= minus_0_1_dbfs_lin,
            "Peak {peak:.5} exceeded -0.1 dBFS ceiling ({minus_0_1_dbfs_lin:.5})"
        );
        let gr_db = engine.limiter_gain_reduction_db();
        assert!(
            gr_db > 5.0,
            "Expected positive limiter gain reduction > 5 dB on +12 dB overdriven bass, got {gr_db:.2} dB"
        );
    }

    #[test]
    fn linear_resampler_converts_44100_to_48000_and_back_cleanly() {
        let mut up = LinearResampler::new(44_100, 48_000, 2);
        let input_up = generate_stereo_sine(440.0, 44_100.0, 441, 0.5);
        let mut out_up = Vec::with_capacity(1024);
        let frames_up = up.process(&input_up, 441, &mut out_up);
        assert!(
            (478..=482).contains(&frames_up),
            "Expected ~480 frames for 10 ms 44.1->48 kHz, got {frames_up}"
        );
        assert_eq!(out_up.len(), frames_up * 2);
        assert!(out_up.iter().all(|s| s.is_finite() && s.abs() <= 0.51));

        let mut down = LinearResampler::new(48_000, 44_100, 2);
        let input_down = generate_stereo_sine(440.0, 48_000.0, 480, 0.5);
        let mut out_down = Vec::with_capacity(1024);
        let frames_down = down.process(&input_down, 480, &mut out_down);
        assert!(
            (439..=443).contains(&frames_down),
            "Expected ~441 frames for 10 ms 48->44.1 kHz, got {frames_down}"
        );
        assert_eq!(out_down.len(), frames_down * 2);
        assert!(out_down.iter().all(|s| s.is_finite() && s.abs() <= 0.51));
    }

    fn build_full_maxed_rack_state() -> DspStateDto {
        use crate::domain::models::LevelerSpeed;
        DspStateDto {
            bypass: false,
            preamp_db: 12.0,
            balance: 0.15,
            limiter_enabled: true,
            limiter_ceiling_db: -0.3,
            mode: EqMode::Expert,
            active_preset_id: None,
            bands: (0..32)
                .map(|i| EqBandDto {
                    id: format!("b{i}"),
                    filter_type: match i % 4 {
                        0 => FilterType::Peaking,
                        1 => FilterType::LowShelf,
                        2 => FilterType::HighShelf,
                        _ => FilterType::Peaking,
                    },
                    frequency_hz: 20.0 * (1.23_f32.powi(i as i32)).min(19_500.0),
                    gain_db: if i % 2 == 0 { 10.0 } else { -6.0 },
                    q_factor: 1.41,
                    channel_mask: ChannelMask::Both,
                    enabled: true,
                })
                .collect(),
            epicenter: EpicenterDto {
                enabled: true,
                intensity: 100.0,
                sweep_hz: 48.0,
                wide: 1.5,
                pfm_subsonic_hz: 26.0,
                leveler_enabled: true,
                output_ceiling_db: -1.0,
            },
            input_leveler: InputLevelerDto {
                enabled: true,
                target_dbfs: -12.0,
                max_boost_db: 12.0,
                speed: LevelerSpeed::Fast,
            },
            auto_loudness: AutoLoudnessDto {
                enabled: true,
                strength: 1.0,
            },
            stereo_stage: StereoStageDto {
                enabled: true,
                width: 1.45,
                mono_bass_hz: 120.0,
                crossfeed: 0.55,
            },
        }
    }

    #[test]
    fn master_limiter_c1_soft_knee_is_completely_click_and_pop_free_across_ceiling() {
        let sr = 48_000.0;
        let frames = 4800;
        let mut engine = RealtimeDspEngine::new();
        engine.prepare(sr, 2, frames);

        let mut state = DspStateDto::default();
        state.preamp_db = 14.0;
        state.limiter_enabled = true;
        state.limiter_ceiling_db = -0.3;
        engine.apply_state(&state);

        // Smooth amplitude ramp crossing directly through the limiter knee and ceiling
        let mut buf = Vec::with_capacity(frames * 2);
        for n in 0..frames {
            let env = (n as f32 / frames as f32) * 1.2;
            let s = env * (2.0 * PI * 60.0 * n as f32 / sr as f32).sin();
            buf.push(s);
            buf.push(s);
        }
        engine.process_block(&mut buf, frames, 2);

        let ceiling_lin = 10.0_f32.powf(-0.2 / 20.0);
        let mut max_step = 0.0f32;
        for f in 1..frames {
            let prev = buf[(f - 1) * 2];
            let curr = buf[f * 2];
            assert!(curr.is_finite(), "Non-finite sample at frame {f}");
            assert!(
                curr.abs() <= ceiling_lin,
                "Limiter exceeded ceiling at frame {f}: {curr}"
            );
            max_step = max_step.max((curr - prev).abs());
        }
        // A 60 Hz sine at 48 kHz has max slope ~2*pi*60/48000 = 0.00785/sample;
        // a discontinuous tanh branch used to cause a 0.24 step jump!
        assert!(
            max_step < 0.05,
            "Detected audible click/pop discontinuity in Master Limiter: max_step={max_step:.4}"
        );
    }

    #[test]
    fn torture_extreme_sample_rates_channel_layouts_and_block_sizes() {
        let rates = [0.0, f64::NAN, f64::INFINITY, 8_000.0, 22_050.0, 44_100.0, 48_000.0, 96_000.0, 192_000.0, 384_000.0];
        let channels_list = [0usize, 1, 2, 4, 6, 8];
        let block_sizes = [0usize, 1, 7, 128, 4096];
        let maxed = build_full_maxed_rack_state();

        for &sr in &rates {
            for &ch in &channels_list {
                let mut engine = RealtimeDspEngine::new();
                engine.prepare(sr, ch, 1024);
                engine.apply_state(&maxed);
                engine.update_master_volume(0.15);

                for &frames in &block_sizes {
                    let len = frames.saturating_mul(ch);
                    let mut buf: Vec<f32> = (0..len)
                        .map(|i| 0.6 * ((i as f32) * 0.031).sin())
                        .collect();
                    engine.process_block(&mut buf, frames, ch);
                    assert!(
                        buf.iter().all(|s| s.is_finite() && s.abs() <= 4.0),
                        "Invalid output for sr={sr}, ch={ch}, frames={frames}"
                    );
                }

                // Short/truncated buffer must safely no-op without panicking
                let mut short_buf = vec![0.25f32; 3];
                engine.process_block(&mut short_buf, 128, ch.max(1));
            }
        }
    }

    #[test]
    fn torture_poisoned_nan_inf_subnormal_and_huge_spikes_recover_cleanly() {
        let sr = 48_000.0;
        let frames = 1024;
        for limiter_enabled in [true, false] {
            let mut engine = RealtimeDspEngine::new();
            engine.prepare(sr, 2, frames);
            let mut state = build_full_maxed_rack_state();
            state.limiter_enabled = limiter_enabled;
            engine.apply_state(&state);

            // Feed poisoned audio through resampler first, then through the full 9-stage DSP chain
            let mut resampler = CubicHermiteResampler::new(44_100, 48_000, 2);
            let mut poisoned = vec![0.0f32; frames * 2];
            for i in 0..poisoned.len() {
                poisoned[i] = match i % 7 {
                    0 => f32::NAN,
                    1 => f32::INFINITY,
                    2 => f32::NEG_INFINITY,
                    3 => 1e-42,
                    4 => 1e15,
                    5 => -1e15,
                    _ => 0.4,
                };
            }
            let mut resampled = Vec::with_capacity(frames * 3);
            let out_frames = resampler.process(&poisoned, frames, &mut resampled);
            assert!(resampled.iter().all(|s| s.is_finite()), "Resampler leaked NaN/Inf");

            engine.process_block(&mut resampled, out_frames, 2);
            assert!(
                resampled.iter().all(|s| s.is_finite() && s.abs() <= 4.0),
                "DSP emitted non-finite or runaway sample (limiter_enabled={limiter_enabled})"
            );

            // Feed normal clean 440 Hz sine and prove filters self-healed back to valid audio
            let mut recovery = generate_stereo_sine(440.0, sr as f32, 2400, 0.35);
            engine.process_block(&mut recovery, 2400, 2);
            assert!(recovery.iter().all(|s| s.is_finite() && s.abs() <= 4.0));
            let recovered_rms = rms(&recovery[2400..]);
            assert!(
                recovered_rms > 0.01,
                "Engine failed to recover clean audio after NaN/Inf shock: rms={recovered_rms}"
            );
        }
    }

    #[test]
    fn chaos_fuzz_1000_blocks_rapid_live_parameter_mutations_zero_crashes() {
        use crate::domain::models::LevelerSpeed;

        let sr = 48_000.0;
        let frames = 256;
        let mut engine = RealtimeDspEngine::new();
        engine.prepare(sr, 2, frames);

        // Deterministic xorshift64 PRNG (zero external crate dependency)
        let mut seed: u64 = 0x5EED_C0DE_CAFE_BABE;
        let mut next_u32 = || {
            seed ^= seed << 13;
            seed ^= seed >> 7;
            seed ^= seed << 17;
            (seed & 0xFFFF_FFFF) as u32
        };

        let mut base_state = build_full_maxed_rack_state();
        for block in 0..1000u32 {
            let r = next_u32();
            base_state.bypass = (r & 15) == 0;
            base_state.preamp_db = if (r & 31) == 1 {
                f32::NAN
            } else {
                ((r % 48) as f32) - 24.0
            };
            base_state.balance = ((r % 201) as f32 - 100.0) / 100.0;
            base_state.limiter_enabled = (r & 3) != 0;
            base_state.limiter_ceiling_db = -((r % 120) as f32) / 10.0;
            base_state.epicenter.enabled = (r & 2) != 0;
            base_state.epicenter.intensity = (r % 120) as f32;
            base_state.epicenter.sweep_hz = 25.0 + (r % 80) as f32;
            base_state.epicenter.pfm_subsonic_hz = 15.0 + (r % 55) as f32;
            base_state.input_leveler.enabled = (r & 4) != 0;
            base_state.input_leveler.speed = match r % 3 {
                0 => LevelerSpeed::Gentle,
                1 => LevelerSpeed::Normal,
                _ => LevelerSpeed::Fast,
            };
            base_state.auto_loudness.enabled = (r & 8) != 0;
            base_state.auto_loudness.strength = ((r % 120) as f32) / 100.0;
            base_state.stereo_stage.enabled = (r & 16) != 0;
            base_state.stereo_stage.width = ((r % 160) as f32) / 100.0;
            base_state.stereo_stage.mono_bass_hz = if (r & 32) != 0 {
                40.0 + (r % 160) as f32
            } else {
                0.0
            };
            if let Some(band) = base_state.bands.get_mut((r as usize) % 32) {
                band.gain_db = ((r % 48) as f32) - 24.0;
                band.frequency_hz = 15.0 + (r % 22_000) as f32;
                band.q_factor = 0.05 + ((r % 150) as f32) / 10.0;
                band.enabled = (r & 64) != 0;
            }

            engine.apply_state(&base_state);
            engine.update_master_volume(if (r & 127) == 0 {
                f32::NAN
            } else {
                (r % 101) as f32 / 100.0
            });

            let mut audio = generate_stereo_sine(
                45.0 + (block % 400) as f32,
                sr as f32,
                frames,
                0.7,
            );
            engine.process_block(&mut audio, frames, 2);

            assert!(
                audio.iter().all(|s| s.is_finite() && s.abs() <= 4.0),
                "Chaos fuzz failed on block {block}"
            );
            assert!(engine.limiter_gain_reduction_db().is_finite());
            assert!(engine.epicenter_gain_reduction_db().is_finite());
            assert!(engine.input_rms_dbfs().is_finite());
            assert!(engine.input_leveler_gain_db().is_finite());
        }
    }
}
