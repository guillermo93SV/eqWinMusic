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
        self.input_leveler.prepare(sample_rate, channels);
        self.gain_stage.prepare(sample_rate, channels);
        self.epicenter.prepare(sample_rate, channels);
        self.eq_rack.prepare(sample_rate, channels);
        self.auto_loudness.prepare(sample_rate, channels);
        self.stereo_stage.prepare(sample_rate, channels);
        self.balance_stage.prepare(sample_rate, channels);
        self.limiter.prepare(sample_rate, channels);
        self.wet_mix.configure(sample_rate, 8.0);
        let scratch_len = max_frames.max(1024) * channels.max(1);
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
        let sample_count = frames * channels;
        if interleaved.len() < sample_count {
            return;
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
    use crate::dsp::resampler::LinearResampler;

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
}
