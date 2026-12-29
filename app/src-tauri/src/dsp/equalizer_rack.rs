use crate::domain::models::{ChannelMask, EqBandDto, FilterType};
use crate::dsp::biquad::{BiquadCoefficients, BiquadFilter};
use crate::dsp::processor::AudioProcessor;
use crate::dsp::smoother::ParameterSmoother;
use crate::ipc::EQWIN_MAX_BANDS;

/// Maximum number of interleaved channels processed without heap allocation.
pub const MAX_DSP_CHANNELS: usize = 8;

/// Single parametric EQ band composing per-channel biquads, channel mask, and click-free bypass.
#[derive(Debug, Clone)]
pub struct ParametricEqBand {
    filter_type: FilterType,
    frequency_hz: f64,
    gain_db: f64,
    q_factor: f64,
    channel_mask: ChannelMask,
    enabled: bool,
    sample_rate: f64,
    coeffs: BiquadCoefficients,
    filters: [BiquadFilter; MAX_DSP_CHANNELS],
    wet_mix: ParameterSmoother,
}

impl Default for ParametricEqBand {
    fn default() -> Self {
        Self::new()
    }
}

impl ParametricEqBand {
    pub fn new() -> Self {
        Self {
            filter_type: FilterType::Peaking,
            frequency_hz: 1_000.0,
            gain_db: 0.0,
            q_factor: 1.41,
            channel_mask: ChannelMask::Both,
            enabled: false,
            sample_rate: 48_000.0,
            coeffs: BiquadCoefficients::identity(),
            filters: [BiquadFilter::new(); MAX_DSP_CHANNELS],
            wet_mix: ParameterSmoother::new(0.0),
        }
    }

    pub fn prepare(&mut self, sample_rate: f64) {
        self.sample_rate = sample_rate.max(8_000.0);
        self.wet_mix.configure(self.sample_rate, 8.0);
        self.recompute_coefficients();
    }

    pub fn reset(&mut self) {
        for filter in &mut self.filters {
            filter.reset();
        }
    }

    pub fn configure(&mut self, dto: &EqBandDto) {
        let safe = dto.sanitized();
        let params_changed = self.filter_type != safe.filter_type
            || (self.frequency_hz - safe.frequency_hz as f64).abs() > 1e-6
            || (self.gain_db - safe.gain_db as f64).abs() > 1e-6
            || (self.q_factor - safe.q_factor as f64).abs() > 1e-6;

        self.filter_type = safe.filter_type;
        self.frequency_hz = safe.frequency_hz as f64;
        self.gain_db = safe.gain_db as f64;
        self.q_factor = safe.q_factor as f64;
        self.channel_mask = safe.channel_mask;
        self.enabled = safe.enabled;
        self.wet_mix.set_target(if safe.enabled { 1.0 } else { 0.0 });

        if params_changed {
            self.recompute_coefficients();
        }
    }

    pub fn deactivate(&mut self) {
        self.enabled = false;
        self.wet_mix.set_target(0.0);
    }

    #[inline]
    fn applies_to_channel(&self, channel: usize) -> bool {
        match self.channel_mask {
            ChannelMask::Both => true,
            ChannelMask::Left => channel == 0,
            ChannelMask::Right => channel == 1,
        }
    }

    fn recompute_coefficients(&mut self) {
        self.coeffs = BiquadCoefficients::from_params(
            self.filter_type,
            self.frequency_hz,
            self.gain_db,
            self.q_factor,
            self.sample_rate,
        );
    }

    /// Processes a block in-place for this single band with smooth enable/disable crossfade.
    pub fn process_block(&mut self, interleaved: &mut [f32], frames: usize, channels: usize) {
        if !self.enabled && self.wet_mix.current() < 1e-6 {
            return;
        }
        let ch_count = channels.min(MAX_DSP_CHANNELS);
        if ch_count == 0 || frames == 0 {
            return;
        }
        let Some(needed) = frames.checked_mul(channels) else {
            return;
        };
        if interleaved.len() < needed {
            return;
        }

        for frame in 0..frames {
            let mix = self.wet_mix.next();
            let base = frame * channels;
            for ch in 0..ch_count {
                if !self.applies_to_channel(ch) {
                    continue;
                }
                let dry = interleaved[base + ch] as f64;
                let wet = self.filters[ch].process_sample(dry, &self.coeffs);
                interleaved[base + ch] = (dry + mix * (wet - dry)) as f32;
            }
        }
    }
}

/// Fixed-capacity cascade of up to 32 `ParametricEqBand` instances (zero heap allocations in audio loop).
pub struct EqualizerRack {
    bands: [ParametricEqBand; EQWIN_MAX_BANDS],
    active_count: usize,
    sample_rate: f64,
    enabled: bool,
}

impl Default for EqualizerRack {
    fn default() -> Self {
        Self::new()
    }
}

impl EqualizerRack {
    pub fn new() -> Self {
        Self {
            bands: std::array::from_fn(|_| ParametricEqBand::new()),
            active_count: 0,
            sample_rate: 48_000.0,
            enabled: true,
        }
    }

    /// Updates band parameters in-place without allocating.
    pub fn configure_bands(&mut self, bands: &[EqBandDto]) {
        let count = bands.len().min(EQWIN_MAX_BANDS);
        for (slot, dto) in self.bands.iter_mut().take(count).zip(bands.iter()) {
            slot.configure(dto);
        }
        for slot in self.bands.iter_mut().skip(count) {
            slot.deactivate();
        }
        self.active_count = count;
    }

    pub fn active_band_count(&self) -> usize {
        self.active_count
    }
}

impl AudioProcessor for EqualizerRack {
    fn prepare(&mut self, sample_rate: f64, _channels: usize) {
        self.sample_rate = sample_rate.max(8_000.0);
        for band in &mut self.bands {
            band.prepare(self.sample_rate);
        }
    }

    fn reset(&mut self) {
        for band in &mut self.bands {
            band.reset();
        }
    }

    fn process_block(&mut self, interleaved: &mut [f32], frames: usize, channels: usize) {
        if !self.enabled || channels == 0 || frames == 0 {
            return;
        }
        for band in &mut self.bands {
            band.process_block(interleaved, frames, channels);
        }
    }

    fn set_enabled(&mut self, enabled: bool) {
        self.enabled = enabled;
    }

    fn is_enabled(&self) -> bool {
        self.enabled
    }
}
