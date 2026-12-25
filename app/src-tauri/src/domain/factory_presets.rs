use crate::domain::models::{
    AutoLoudnessDto, ChannelMask, DspStateDto, EpicenterDto, EqBandDto, EqMode, FilterType,
    InputLevelerDto, PresetCategory, PresetDto, StereoStageDto, DEFAULT_LIMITER_CEILING_DB,
};

/// ISO 10-band graphic EQ center frequencies in Hz.
pub const ISO_10_BAND_FREQUENCIES: [f32; 10] = [
    32.0, 64.0, 125.0, 250.0, 500.0, 1_000.0, 2_000.0, 4_000.0, 8_000.0, 16_000.0,
];

/// Builds a default 3-band Basic mode DSP state (Bass / Mids / Treble).
pub fn default_basic_state() -> DspStateDto {
    DspStateDto {
        bypass: false,
        preamp_db: 0.0,
        balance: 0.0,
        limiter_enabled: true,
        limiter_ceiling_db: DEFAULT_LIMITER_CEILING_DB,
        mode: EqMode::Basic,
        active_preset_id: Some("factory-flat".to_string()),
        bands: vec![
            make_band("basic-bass", 100.0, 0.0, 0.71, FilterType::LowShelf),
            make_band("basic-mids", 1_000.0, 0.0, 1.0, FilterType::Peaking),
            make_band("basic-treble", 8_000.0, 0.0, 0.71, FilterType::HighShelf),
        ],
        epicenter: EpicenterDto::default(),
        input_leveler: InputLevelerDto::default(),
        auto_loudness: AutoLoudnessDto::default(),
        stereo_stage: StereoStageDto::default(),
    }
}

/// Builds a flat, ripple-free 10-band ISO Advanced mode DSP state:
/// - Band 1 (32 Hz): LowShelf Q=0.71
/// - Bands 2..9 (64..8000 Hz): Peaking Q=0.92
/// - Band 10 (16000 Hz): HighShelf Q=0.71
pub fn default_advanced_state() -> DspStateDto {
    DspStateDto {
        bypass: false,
        preamp_db: 0.0,
        balance: 0.0,
        limiter_enabled: true,
        limiter_ceiling_db: DEFAULT_LIMITER_CEILING_DB,
        mode: EqMode::Advanced,
        active_preset_id: Some("factory-flat".to_string()),
        bands: build_ten_bands([0.0; 10]),
        epicenter: EpicenterDto::default(),
        input_leveler: InputLevelerDto::default(),
        auto_loudness: AutoLoudnessDto::default(),
        stereo_stage: StereoStageDto::default(),
    }
}

/// Builds a default Expert parametric DSP state seeded with 10 smooth ISO bands.
pub fn default_expert_state() -> DspStateDto {
    DspStateDto {
        bypass: false,
        preamp_db: 0.0,
        balance: 0.0,
        limiter_enabled: true,
        limiter_ceiling_db: DEFAULT_LIMITER_CEILING_DB,
        mode: EqMode::Expert,
        active_preset_id: None,
        bands: build_ten_bands([0.0; 10]),
        epicenter: EpicenterDto::default(),
        input_leveler: InputLevelerDto::default(),
        auto_loudness: AutoLoudnessDto::default(),
        stereo_stage: StereoStageDto::default(),
    }
}

/// Returns the immutable curated set of built-in factory presets.
pub fn curated_factory_presets() -> Vec<PresetDto> {
    vec![
        make_factory_preset("factory-flat", "Flat", 0.0, [0.0; 10]),
        make_clean_bass_punch_preset(),
        make_factory_preset(
            "factory-bass-boost",
            "Bass Boost",
            -3.0,
            [5.0, 4.5, 3.0, 1.0, 0.0, 0.0, 0.0, 0.5, 1.0, 1.0],
        ),
        make_factory_preset(
            "factory-vocal-clarity",
            "Vocal Clarity",
            -1.5,
            [-2.0, -1.5, -1.0, 0.5, 2.0, 3.0, 3.5, 2.0, 0.5, -0.5],
        ),
        make_factory_preset(
            "factory-acoustic",
            "Acoustic",
            -1.5,
            [1.5, 1.0, 0.5, 0.0, 1.0, 1.5, 2.0, 2.5, 2.0, 1.5],
        ),
        make_factory_preset(
            "factory-electronic",
            "Electronic",
            -2.5,
            [4.0, 3.5, 1.5, -0.5, -1.0, 0.5, 1.5, 2.5, 3.5, 3.0],
        ),
        make_factory_preset(
            "factory-late-night",
            "Late Night",
            -1.0,
            [-3.5, -2.5, -1.0, 0.5, 1.5, 2.0, 1.5, 0.5, -1.0, -2.0],
        ),
    ]
}

fn make_clean_bass_punch_preset() -> PresetDto {
    PresetDto {
        id: "factory-clean-bass-punch".to_string(),
        name: "Clean Bass Punch".to_string(),
        category: PresetCategory::Factory,
        mode: EqMode::Expert,
        preamp_db: -2.0,
        bands: vec![
            make_band("cbp-subsonic", 24.0, 0.0, 0.71, FilterType::HighPass),
            make_band("cbp-sub-shelf", 55.0, 7.5, 0.75, FilterType::LowShelf),
            make_band("cbp-punch", 115.0, 3.0, 1.20, FilterType::Peaking),
            make_band("cbp-mud-cut", 260.0, -1.8, 1.40, FilterType::Peaking),
            make_band("cbp-clarity", 3_500.0, 1.2, 1.00, FilterType::Peaking),
        ],
        device_id: None,
        epicenter: None,
        input_leveler: None,
        auto_loudness: None,
        stereo_stage: None,
        limiter_enabled: None,
        limiter_ceiling_db: None,
        balance: None,
    }
}

fn build_ten_bands(gains: [f32; 10]) -> Vec<EqBandDto> {
    ISO_10_BAND_FREQUENCIES
        .iter()
        .zip(gains.iter())
        .enumerate()
        .map(|(index, (&freq, &gain))| {
            let (filter_type, q_factor) = match index {
                0 => (FilterType::LowShelf, 0.71),
                9 => (FilterType::HighShelf, 0.71),
                _ => (FilterType::Peaking, 0.92),
            };
            make_band(&format!("band-{}", index + 1), freq, gain, q_factor, filter_type)
        })
        .collect()
}

fn make_factory_preset(id: &str, name: &str, preamp_db: f32, gains: [f32; 10]) -> PresetDto {
    PresetDto {
        id: id.to_string(),
        name: name.to_string(),
        category: PresetCategory::Factory,
        mode: EqMode::Advanced,
        preamp_db,
        bands: build_ten_bands(gains),
        device_id: None,
        epicenter: None,
        input_leveler: None,
        auto_loudness: None,
        stereo_stage: None,
        limiter_enabled: None,
        limiter_ceiling_db: None,
        balance: None,
    }
}

fn make_band(
    id: &str,
    frequency_hz: f32,
    gain_db: f32,
    q_factor: f32,
    filter_type: FilterType,
) -> EqBandDto {
    EqBandDto {
        id: id.to_string(),
        filter_type,
        frequency_hz,
        gain_db,
        q_factor,
        channel_mask: ChannelMask::Both,
        enabled: true,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn default_advanced_state_uses_smooth_ripple_free_iso_topology() {
        let state = default_advanced_state();
        assert_eq!(state.bands.len(), 10);

        assert_eq!(state.bands[0].frequency_hz, 32.0);
        assert_eq!(state.bands[0].filter_type, FilterType::LowShelf);
        assert_eq!(state.bands[0].q_factor, 0.71);

        for band in &state.bands[1..9] {
            assert_eq!(band.filter_type, FilterType::Peaking);
            assert_eq!(band.q_factor, 0.92);
        }

        assert_eq!(state.bands[9].frequency_hz, 16_000.0);
        assert_eq!(state.bands[9].filter_type, FilterType::HighShelf);
        assert_eq!(state.bands[9].q_factor, 0.71);
    }
}
