use serde::{Deserialize, Serialize};

use crate::domain::error::{EqWinError, EqWinResult};

pub const MIN_FREQ_HZ: f32 = 20.0;
pub const MAX_FREQ_HZ: f32 = 20_000.0;
pub const MIN_GAIN_DB: f32 = -24.0;
pub const MAX_GAIN_DB: f32 = 24.0;
pub const MIN_Q: f32 = 0.1;
pub const MAX_Q: f32 = 20.0;
pub const MIN_PREAMP_DB: f32 = -24.0;
pub const MAX_PREAMP_DB: f32 = 24.0;
pub const MIN_BALANCE: f32 = -1.0;
pub const MAX_BALANCE: f32 = 1.0;
pub const MIN_LIMITER_CEILING_DB: f32 = -12.0;
pub const MAX_LIMITER_CEILING_DB: f32 = 0.0;
pub const DEFAULT_LIMITER_CEILING_DB: f32 = -0.1;
pub const MAX_EQ_BANDS: usize = 32;

/// Heuristic category for a Windows audio output endpoint.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum DeviceType {
    Speakers,
    Headphones,
    Bluetooth,
    Usb,
    Hdmi,
    Unknown,
}

impl DeviceType {
    /// Classifies an endpoint from its Windows friendly name.
    pub fn classify_from_name(name: &str) -> Self {
        let lower = name.to_ascii_lowercase();
        if lower.contains("bluetooth")
            || lower.contains("airpods")
            || lower.contains("buds")
            || lower.contains("hands-free")
            || lower.contains("wh-1000")
        {
            Self::Bluetooth
        } else if lower.contains("headphone")
            || lower.contains("headset")
            || lower.contains("earphone")
            || lower.contains("auricular")
        {
            Self::Headphones
        } else if lower.contains("hdmi") || lower.contains("displayport") || lower.contains("nvidia")
        {
            Self::Hdmi
        } else if lower.contains("usb") || lower.contains("dac") || lower.contains("focusrite") {
            Self::Usb
        } else if lower.contains("speaker")
            || lower.contains("altavoz")
            || lower.contains("realtek")
            || lower.contains("line out")
        {
            Self::Speakers
        } else {
            Self::Unknown
        }
    }
}

/// Output endpoint representation returned to the frontend.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioDeviceDto {
    pub id: String,
    pub name: String,
    pub is_default: bool,
    pub device_type: DeviceType,
}

/// Per-application WASAPI session snapshot.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppSessionDto {
    pub id: String,
    pub pid: u32,
    pub name: String,
    pub process_name: String,
    pub volume: f32,
    pub muted: bool,
    pub peak_level: f32,
    pub is_active: bool,
    pub is_system_sounds: bool,
}

/// Supported IIR biquad filter topologies matching `native/eqwin-ipc`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum FilterType {
    Peaking,
    LowShelf,
    HighShelf,
    LowPass,
    HighPass,
    Notch,
    BandPass,
    AllPass,
}

impl FilterType {
    /// Stable wire discriminant matching `eqwin::ipc::FilterType`.
    pub const fn to_ipc_code(self) -> u32 {
        match self {
            Self::Peaking => 0,
            Self::LowShelf => 1,
            Self::HighShelf => 2,
            Self::LowPass => 3,
            Self::HighPass => 4,
            Self::Notch => 5,
            Self::BandPass => 6,
            Self::AllPass => 7,
        }
    }
}

/// Target channel bitmask matching `eqwin::ipc::ChannelMask` and frontend `ChannelMask`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ChannelMask {
    #[serde(alias = "stereo")]
    Both,
    Left,
    Right,
}

impl ChannelMask {
    /// Stable bitmask matching `eqwin::ipc::ChannelMask` (Left=1, Right=2, Both=3).
    pub const fn to_ipc_bits(self) -> u32 {
        match self {
            Self::Left => 1,
            Self::Right => 2,
            Self::Both => 3,
        }
    }
}

/// Equalizer UI complexity mode mapped onto the same biquad engine.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum EqMode {
    Basic,
    Advanced,
    Expert,
}

/// Single equalizer band parameters matching frontend `EqBandDto`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EqBandDto {
    pub id: String,
    #[serde(alias = "type")]
    pub filter_type: FilterType,
    #[serde(alias = "frequency")]
    pub frequency_hz: f32,
    #[serde(alias = "gain")]
    pub gain_db: f32,
    #[serde(alias = "q")]
    pub q_factor: f32,
    #[serde(alias = "channel")]
    pub channel_mask: ChannelMask,
    pub enabled: bool,
}

impl EqBandDto {
    /// Validates that all numerical parameters are finite and in range.
    pub fn validate(&self) -> EqWinResult<()> {
        if !self.frequency_hz.is_finite()
            || !(MIN_FREQ_HZ..=MAX_FREQ_HZ).contains(&self.frequency_hz)
        {
            return Err(EqWinError::Validation(format!(
                "Band '{}' frequency {} Hz out of range [{}, {}]",
                self.id, self.frequency_hz, MIN_FREQ_HZ, MAX_FREQ_HZ
            )));
        }
        if !self.gain_db.is_finite() || !(MIN_GAIN_DB..=MAX_GAIN_DB).contains(&self.gain_db) {
            return Err(EqWinError::Validation(format!(
                "Band '{}' gain {} dB out of range [{}, {}]",
                self.id, self.gain_db, MIN_GAIN_DB, MAX_GAIN_DB
            )));
        }
        if !self.q_factor.is_finite() || !(MIN_Q..=MAX_Q).contains(&self.q_factor) {
            return Err(EqWinError::Validation(format!(
                "Band '{}' Q {} out of range [{}, {}]",
                self.id, self.q_factor, MIN_Q, MAX_Q
            )));
        }
        Ok(())
    }

    /// Returns a safe copy with NaN/Inf replaced and values clamped to DSP bounds.
    pub fn sanitized(&self) -> Self {
        Self {
            id: self.id.clone(),
            filter_type: self.filter_type,
            frequency_hz: sanitize_clamped(self.frequency_hz, 1_000.0, MIN_FREQ_HZ, MAX_FREQ_HZ),
            gain_db: sanitize_clamped(self.gain_db, 0.0, MIN_GAIN_DB, MAX_GAIN_DB),
            q_factor: sanitize_clamped(self.q_factor, 1.41, MIN_Q, MAX_Q),
            channel_mask: self.channel_mask,
            enabled: self.enabled,
        }
    }
}

fn default_limiter_ceiling_db() -> f32 {
    DEFAULT_LIMITER_CEILING_DB
}

pub const MIN_EPICENTER_INTENSITY: f32 = 0.0;
pub const MAX_EPICENTER_INTENSITY: f32 = 100.0;
pub const MIN_EPICENTER_SWEEP_HZ: f32 = 27.0;
pub const MAX_EPICENTER_SWEEP_HZ: f32 = 63.0;
pub const MIN_EPICENTER_WIDE: f32 = 0.5;
pub const MAX_EPICENTER_WIDE: f32 = 2.0;
pub const MIN_EPICENTER_PFM_HZ: f32 = 20.0;
pub const MAX_EPICENTER_PFM_HZ: f32 = 40.0;
pub const MIN_EPICENTER_OUTPUT_CEILING_DB: f32 = -12.0;
pub const MAX_EPICENTER_OUTPUT_CEILING_DB: f32 = 0.0;
pub const DEFAULT_EPICENTER_OUTPUT_CEILING_DB: f32 = -3.0;

pub const MIN_INPUT_LEVELER_TARGET_DBFS: f32 = -20.0;
pub const MAX_INPUT_LEVELER_TARGET_DBFS: f32 = -10.0;
pub const DEFAULT_INPUT_LEVELER_TARGET_DBFS: f32 = -14.0;
pub const MIN_INPUT_LEVELER_MAX_BOOST_DB: f32 = 0.0;
pub const MAX_INPUT_LEVELER_MAX_BOOST_DB: f32 = 14.0;
pub const DEFAULT_INPUT_LEVELER_MAX_BOOST_DB: f32 = 9.0;
pub const DEFAULT_SILENT_DBFS: f32 = -60.0;

fn default_input_leveler_target_dbfs() -> f32 {
    DEFAULT_INPUT_LEVELER_TARGET_DBFS
}

fn default_input_leveler_max_boost_db() -> f32 {
    DEFAULT_INPUT_LEVELER_MAX_BOOST_DB
}

fn default_silent_dbfs() -> f32 {
    DEFAULT_SILENT_DBFS
}

/// Ballistic speed profile for the real-time Input Auto-Leveler.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum LevelerSpeed {
    Gentle,
    #[default]
    Normal,
    Fast,
}

/// Real-time Input Auto-Leveler / Loudness Normalizer configuration.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InputLevelerDto {
    #[serde(default)]
    pub enabled: bool,
    #[serde(default = "default_input_leveler_target_dbfs")]
    pub target_dbfs: f32,
    #[serde(default = "default_input_leveler_max_boost_db")]
    pub max_boost_db: f32,
    #[serde(default)]
    pub speed: LevelerSpeed,
}

impl Default for InputLevelerDto {
    fn default() -> Self {
        Self {
            enabled: false,
            target_dbfs: DEFAULT_INPUT_LEVELER_TARGET_DBFS,
            max_boost_db: DEFAULT_INPUT_LEVELER_MAX_BOOST_DB,
            speed: LevelerSpeed::Normal,
        }
    }
}

impl InputLevelerDto {
    /// Returns a clamped, NaN-free copy safe to apply to the real-time audio engine.
    pub fn sanitized(&self) -> Self {
        Self {
            enabled: self.enabled,
            target_dbfs: sanitize_clamped(
                self.target_dbfs,
                DEFAULT_INPUT_LEVELER_TARGET_DBFS,
                MIN_INPUT_LEVELER_TARGET_DBFS,
                MAX_INPUT_LEVELER_TARGET_DBFS,
            ),
            max_boost_db: sanitize_clamped(
                self.max_boost_db,
                DEFAULT_INPUT_LEVELER_MAX_BOOST_DB,
                MIN_INPUT_LEVELER_MAX_BOOST_DB,
                MAX_INPUT_LEVELER_MAX_BOOST_DB,
            ),
            speed: self.speed,
        }
    }
}

fn default_epicenter_leveler_enabled() -> bool {
    true
}

fn default_epicenter_output_ceiling_db() -> f32 {
    DEFAULT_EPICENTER_OUTPUT_CEILING_DB
}

/// Purist Digital Epicenter sub-harmonic bass restorer parameters.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EpicenterDto {
    pub enabled: bool,
    pub intensity: f32,
    pub sweep_hz: f32,
    pub wide: f32,
    pub pfm_subsonic_hz: f32,
    #[serde(default = "default_epicenter_leveler_enabled")]
    pub leveler_enabled: bool,
    #[serde(default = "default_epicenter_output_ceiling_db")]
    pub output_ceiling_db: f32,
}

impl Default for EpicenterDto {
    fn default() -> Self {
        Self {
            enabled: false,
            intensity: 38.0,
            sweep_hz: 42.0,
            wide: 1.0,
            pfm_subsonic_hz: 28.0,
            leveler_enabled: default_epicenter_leveler_enabled(),
            output_ceiling_db: default_epicenter_output_ceiling_db(),
        }
    }
}

impl EpicenterDto {
    /// Returns a clamped, NaN-free copy safe to apply to the real-time audio engine.
    pub fn sanitized(&self) -> Self {
        Self {
            enabled: self.enabled,
            intensity: sanitize_clamped(
                self.intensity,
                38.0,
                MIN_EPICENTER_INTENSITY,
                MAX_EPICENTER_INTENSITY,
            ),
            sweep_hz: sanitize_clamped(
                self.sweep_hz,
                42.0,
                MIN_EPICENTER_SWEEP_HZ,
                MAX_EPICENTER_SWEEP_HZ,
            ),
            wide: sanitize_clamped(self.wide, 1.0, MIN_EPICENTER_WIDE, MAX_EPICENTER_WIDE),
            pfm_subsonic_hz: sanitize_clamped(
                self.pfm_subsonic_hz,
                28.0,
                MIN_EPICENTER_PFM_HZ,
                MAX_EPICENTER_PFM_HZ,
            ),
            leveler_enabled: self.leveler_enabled,
            output_ceiling_db: sanitize_clamped(
                self.output_ceiling_db,
                DEFAULT_EPICENTER_OUTPUT_CEILING_DB,
                MIN_EPICENTER_OUTPUT_CEILING_DB,
                MAX_EPICENTER_OUTPUT_CEILING_DB,
            ),
        }
    }
}

pub const MIN_AUTO_LOUDNESS_STRENGTH: f32 = 0.0;
pub const MAX_AUTO_LOUDNESS_STRENGTH: f32 = 1.0;
pub const DEFAULT_AUTO_LOUDNESS_STRENGTH: f32 = 0.55;

pub const MIN_STEREO_WIDTH: f32 = 0.0;
pub const MAX_STEREO_WIDTH: f32 = 1.5;
pub const DEFAULT_STEREO_WIDTH: f32 = 1.0;
pub const MIN_MONO_BASS_HZ: f32 = 40.0;
pub const MAX_MONO_BASS_HZ: f32 = 200.0;
pub const DEFAULT_MONO_BASS_HZ: f32 = 100.0;
pub const MIN_CROSSFEED: f32 = 0.0;
pub const MAX_CROSSFEED: f32 = 1.0;
pub const DEFAULT_CROSSFEED: f32 = 0.0;

fn default_auto_loudness_strength() -> f32 {
    DEFAULT_AUTO_LOUDNESS_STRENGTH
}

fn default_stereo_width() -> f32 {
    DEFAULT_STEREO_WIDTH
}

fn default_mono_bass_hz() -> f32 {
    DEFAULT_MONO_BASS_HZ
}

/// Fletcher-Munson equal-loudness contour compensation parameters.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AutoLoudnessDto {
    #[serde(default)]
    pub enabled: bool,
    #[serde(default = "default_auto_loudness_strength")]
    pub strength: f32,
}

impl Default for AutoLoudnessDto {
    fn default() -> Self {
        Self {
            enabled: false,
            strength: DEFAULT_AUTO_LOUDNESS_STRENGTH,
        }
    }
}

impl AutoLoudnessDto {
    /// Returns a clamped, NaN-free copy safe to apply to real-time DSP.
    pub fn sanitized(&self) -> Self {
        Self {
            enabled: self.enabled,
            strength: sanitize_clamped(
                self.strength,
                DEFAULT_AUTO_LOUDNESS_STRENGTH,
                MIN_AUTO_LOUDNESS_STRENGTH,
                MAX_AUTO_LOUDNESS_STRENGTH,
            ),
        }
    }
}

/// Stereo image width, Mono Bass crossover, and acoustic headphone crossfeed parameters.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StereoStageDto {
    #[serde(default)]
    pub enabled: bool,
    #[serde(default = "default_stereo_width")]
    pub width: f32,
    #[serde(default = "default_mono_bass_hz")]
    pub mono_bass_hz: f32,
    #[serde(default)]
    pub crossfeed: f32,
}

impl Default for StereoStageDto {
    fn default() -> Self {
        Self {
            enabled: false,
            width: DEFAULT_STEREO_WIDTH,
            mono_bass_hz: DEFAULT_MONO_BASS_HZ,
            crossfeed: DEFAULT_CROSSFEED,
        }
    }
}

impl StereoStageDto {
    /// Returns a clamped, NaN-free copy safe to apply to real-time DSP.
    /// Values of `mono_bass_hz < 40.0` clamp to `0.0` (meaning mono bass off).
    pub fn sanitized(&self) -> Self {
        let mono_bass_hz = if !self.mono_bass_hz.is_finite() {
            DEFAULT_MONO_BASS_HZ
        } else if self.mono_bass_hz < MIN_MONO_BASS_HZ {
            0.0
        } else {
            self.mono_bass_hz.clamp(MIN_MONO_BASS_HZ, MAX_MONO_BASS_HZ)
        };

        Self {
            enabled: self.enabled,
            width: sanitize_clamped(
                self.width,
                DEFAULT_STEREO_WIDTH,
                MIN_STEREO_WIDTH,
                MAX_STEREO_WIDTH,
            ),
            mono_bass_hz,
            crossfeed: sanitize_clamped(
                self.crossfeed,
                DEFAULT_CROSSFEED,
                MIN_CROSSFEED,
                MAX_CROSSFEED,
            ),
        }
    }
}

/// Complete real-time DSP state matching frontend `DspStateDto`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DspStateDto {
    pub bypass: bool,
    pub preamp_db: f32,
    pub balance: f32,
    pub limiter_enabled: bool,
    #[serde(default = "default_limiter_ceiling_db")]
    pub limiter_ceiling_db: f32,
    pub mode: EqMode,
    pub active_preset_id: Option<String>,
    pub bands: Vec<EqBandDto>,
    #[serde(default)]
    pub epicenter: EpicenterDto,
    #[serde(default)]
    pub input_leveler: InputLevelerDto,
    #[serde(default)]
    pub auto_loudness: AutoLoudnessDto,
    #[serde(default)]
    pub stereo_stage: StereoStageDto,
}

impl Default for DspStateDto {
    fn default() -> Self {
        crate::domain::factory_presets::default_advanced_state()
    }
}

impl DspStateDto {
    /// Validates every scalar control and equalizer band.
    pub fn validate(&self) -> EqWinResult<()> {
        if self.bands.len() > MAX_EQ_BANDS {
            return Err(EqWinError::Validation(format!(
                "Too many EQ bands: {} (max {})",
                self.bands.len(),
                MAX_EQ_BANDS
            )));
        }
        if !self.preamp_db.is_finite() || !(MIN_PREAMP_DB..=MAX_PREAMP_DB).contains(&self.preamp_db)
        {
            return Err(EqWinError::Validation(format!(
                "Preamp {} dB out of range",
                self.preamp_db
            )));
        }
        if !self.balance.is_finite() || !(MIN_BALANCE..=MAX_BALANCE).contains(&self.balance) {
            return Err(EqWinError::Validation(format!(
                "Balance {} out of range",
                self.balance
            )));
        }
        if !self.limiter_ceiling_db.is_finite()
            || !(MIN_LIMITER_CEILING_DB..=MAX_LIMITER_CEILING_DB).contains(&self.limiter_ceiling_db)
        {
            return Err(EqWinError::Validation(format!(
                "Limiter ceiling {} dB out of range",
                self.limiter_ceiling_db
            )));
        }
        for band in &self.bands {
            band.validate()?;
        }
        Ok(())
    }

    /// Returns a clamped, NaN-free state safe to publish to real-time DSP.
    pub fn sanitized(&self) -> Self {
        Self {
            bypass: self.bypass,
            preamp_db: sanitize_clamped(self.preamp_db, 0.0, MIN_PREAMP_DB, MAX_PREAMP_DB),
            balance: sanitize_clamped(self.balance, 0.0, MIN_BALANCE, MAX_BALANCE),
            limiter_enabled: self.limiter_enabled,
            limiter_ceiling_db: sanitize_clamped(
                self.limiter_ceiling_db,
                DEFAULT_LIMITER_CEILING_DB,
                MIN_LIMITER_CEILING_DB,
                MAX_LIMITER_CEILING_DB,
            ),
            mode: self.mode,
            active_preset_id: self.active_preset_id.clone(),
            bands: self
                .bands
                .iter()
                .take(MAX_EQ_BANDS)
                .map(EqBandDto::sanitized)
                .collect(),
            epicenter: self.epicenter.sanitized(),
            input_leveler: self.input_leveler.sanitized(),
            auto_loudness: self.auto_loudness.sanitized(),
            stereo_stage: self.stereo_stage.sanitized(),
        }
    }
}

/// Origin category for an equalizer preset matching frontend `PresetCategory`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum PresetCategory {
    Factory,
    User,
    #[serde(rename = "autoeq")]
    AutoEq,
}

/// Named equalizer preset matching frontend `PresetDto`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PresetDto {
    pub id: String,
    pub name: String,
    pub category: PresetCategory,
    pub mode: EqMode,
    pub preamp_db: f32,
    pub bands: Vec<EqBandDto>,
    #[serde(default)]
    pub device_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub epicenter: Option<EpicenterDto>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub input_leveler: Option<InputLevelerDto>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub auto_loudness: Option<AutoLoudnessDto>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stereo_stage: Option<StereoStageDto>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub limiter_enabled: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub limiter_ceiling_db: Option<f32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub balance: Option<f32>,
}

impl PresetDto {
    /// Returns true when the preset belongs to the immutable factory bank.
    pub const fn is_factory(&self) -> bool {
        matches!(self.category, PresetCategory::Factory)
    }

    pub fn validate(&self) -> EqWinResult<()> {
        if self.name.trim().is_empty() {
            return Err(EqWinError::Validation(
                "Preset name must not be empty".to_string(),
            ));
        }
        if !self.preamp_db.is_finite() || !(MIN_PREAMP_DB..=MAX_PREAMP_DB).contains(&self.preamp_db)
        {
            return Err(EqWinError::Validation(format!(
                "Preset '{}' preamp {} dB out of range",
                self.name, self.preamp_db
            )));
        }
        if self.bands.len() > MAX_EQ_BANDS {
            return Err(EqWinError::Validation(format!(
                "Preset '{}' has {} bands (max {})",
                self.name,
                self.bands.len(),
                MAX_EQ_BANDS
            )));
        }
        for band in &self.bands {
            band.validate()?;
        }
        Ok(())
    }
}

/// Replaces non-finite floats with `fallback` and clamps to `[min, max]`.
pub fn sanitize_clamped(value: f32, fallback: f32, min: f32, max: f32) -> f32 {
    if value.is_finite() {
        value.clamp(min, max)
    } else {
        fallback.clamp(min, max)
    }
}

/// System default endpoint master volume & mute snapshot.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MasterVolumeDto {
    pub level: f32,
    pub muted: bool,
}

impl Default for MasterVolumeDto {
    fn default() -> Self {
        Self {
            level: 1.0,
            muted: false,
        }
    }
}

/// Live diagnostics for the native Windows GFX APO and shared memory channel.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ApoStatusDto {
    pub dll_registered: bool,
    pub active_on_default_device: bool,
    pub shared_memory_mode: String,
    pub telemetry_active: bool,
    pub sample_rate_hz: u32,
    pub peak_left: f32,
    pub peak_right: f32,
}

impl Default for ApoStatusDto {
    fn default() -> Self {
        Self {
            dll_registered: false,
            active_on_default_device: false,
            shared_memory_mode: "memory".to_string(),
            telemetry_active: false,
            sample_rate_hz: 48_000,
            peak_left: 0.0,
            peak_right: 0.0,
        }
    }
}

/// Real-time 64-band logarithmic FFT spectrum frame emitted to the UI.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SpectrumFrameDto {
    pub bins: Vec<f32>,
    pub peak_left: f32,
    pub peak_right: f32,
    pub source: String,
    pub sample_rate_hz: u32,
}

impl Default for SpectrumFrameDto {
    fn default() -> Self {
        Self {
            bins: vec![0.0; 64],
            peak_left: 0.0,
            peak_right: 0.0,
            source: "idle".to_string(),
            sample_rate_hz: 48_000,
        }
    }
}

/// Active Windows audio capture endpoint representation.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CaptureDeviceDto {
    pub id: String,
    pub name: String,
    pub is_virtual_cable: bool,
}

/// Live status of the real-time audio processing engine (`"passthrough"` | `"apo"` | `"standby"`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EngineStatusDto {
    pub active: bool,
    pub mode: String,
    pub capture_device_id: Option<String>,
    pub capture_device_name: Option<String>,
    pub render_device_id: Option<String>,
    pub render_device_name: Option<String>,
    pub sample_rate_hz: u32,
    pub limiter_gain_reduction_db: f32,
    #[serde(default)]
    pub epicenter_gr_db: f32,
    #[serde(default = "default_silent_dbfs")]
    pub input_rms_dbfs: f32,
    #[serde(default)]
    pub input_leveler_gain_db: f32,
    #[serde(default)]
    pub idle_standby: bool,
    #[serde(default)]
    pub low_latency_mode: bool,
    #[serde(default)]
    pub latency_ms: f32,
    pub last_error: Option<String>,
}

impl Default for EngineStatusDto {
    fn default() -> Self {
        Self {
            active: false,
            mode: "standby".to_string(),
            capture_device_id: None,
            capture_device_name: None,
            render_device_id: None,
            render_device_name: None,
            sample_rate_hz: 48_000,
            limiter_gain_reduction_db: 0.0,
            epicenter_gr_db: 0.0,
            input_rms_dbfs: DEFAULT_SILENT_DBFS,
            input_leveler_gain_db: 0.0,
            idle_standby: false,
            low_latency_mode: false,
            latency_ms: 0.0,
            last_error: None,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn classifies_common_windows_device_names() {
        assert_eq!(
            DeviceType::classify_from_name("Sony WH-1000XM5 Hands-Free AG Audio"),
            DeviceType::Bluetooth
        );
        assert_eq!(
            DeviceType::classify_from_name("Headphones (Sennheiser HD 600)"),
            DeviceType::Headphones
        );
        assert_eq!(
            DeviceType::classify_from_name("NVIDIA High Definition Audio (HDMI)"),
            DeviceType::Hdmi
        );
        assert_eq!(
            DeviceType::classify_from_name("Focusrite USB Audio DAC"),
            DeviceType::Usb
        );
        assert_eq!(
            DeviceType::classify_from_name("Speakers (Realtek(R) Audio)"),
            DeviceType::Speakers
        );
        assert_eq!(
            DeviceType::classify_from_name("Virtual Cable Input"),
            DeviceType::Unknown
        );
    }

    #[test]
    fn deserializes_exact_frontend_camel_case_json_contract() {
        let json = r#"{
            "bypass": false,
            "preampDb": -2.5,
            "balance": 0.1,
            "limiterEnabled": true,
            "mode": "expert",
            "activePresetId": "factory-flat",
            "bands": [
                {
                    "id": "b1",
                    "filterType": "lowShelf",
                    "frequencyHz": 80.0,
                    "gainDb": 4.0,
                    "qFactor": 0.71,
                    "channelMask": "both",
                    "enabled": true
                }
            ]
        }"#;

        let state: DspStateDto = serde_json::from_str(json).expect("frontend JSON must parse");
        assert!(!state.bypass);
        assert_eq!(state.preamp_db, -2.5);
        assert_eq!(state.limiter_ceiling_db, DEFAULT_LIMITER_CEILING_DB);
        assert_eq!(state.mode, EqMode::Expert);
        assert_eq!(state.bands[0].filter_type, FilterType::LowShelf);
        assert_eq!(state.bands[0].q_factor, 0.71);
        assert_eq!(state.bands[0].channel_mask, ChannelMask::Both);
        assert!(!state.epicenter.enabled);
        assert_eq!(state.epicenter.sweep_hz, 42.0);
        assert_eq!(state.epicenter.pfm_subsonic_hz, 28.0);
        assert!(!state.auto_loudness.enabled);
        assert_eq!(state.auto_loudness.strength, DEFAULT_AUTO_LOUDNESS_STRENGTH);
        assert!(!state.stereo_stage.enabled);
        assert_eq!(state.stereo_stage.width, DEFAULT_STEREO_WIDTH);
        assert_eq!(state.stereo_stage.mono_bass_hz, DEFAULT_MONO_BASS_HZ);
        assert_eq!(state.stereo_stage.crossfeed, DEFAULT_CROSSFEED);
    }

    #[test]
    fn auto_loudness_and_stereo_stage_dtos_sanitize_and_default_compatibly() {
        let dirty_loudness = AutoLoudnessDto {
            enabled: true,
            strength: 2.5,
        };
        assert_eq!(dirty_loudness.sanitized().strength, 1.0);
        let nan_loudness = AutoLoudnessDto {
            enabled: true,
            strength: f32::NAN,
        };
        assert_eq!(
            nan_loudness.sanitized().strength,
            DEFAULT_AUTO_LOUDNESS_STRENGTH
        );

        let dirty_stereo = StereoStageDto {
            enabled: true,
            width: 3.0,
            mono_bass_hz: 25.0,
            crossfeed: -0.5,
        };
        let clean_stereo = dirty_stereo.sanitized();
        assert_eq!(clean_stereo.width, MAX_STEREO_WIDTH);
        assert_eq!(clean_stereo.mono_bass_hz, 0.0);
        assert_eq!(clean_stereo.crossfeed, 0.0);

        let high_mono = StereoStageDto {
            enabled: true,
            width: f32::NAN,
            mono_bass_hz: 350.0,
            crossfeed: 2.0,
        }
        .sanitized();
        assert_eq!(high_mono.width, DEFAULT_STEREO_WIDTH);
        assert_eq!(high_mono.mono_bass_hz, MAX_MONO_BASS_HZ);
        assert_eq!(high_mono.crossfeed, 1.0);

        let parsed_loudness: AutoLoudnessDto = serde_json::from_str("{}").unwrap();
        assert_eq!(parsed_loudness, AutoLoudnessDto::default());
        let parsed_stereo: StereoStageDto = serde_json::from_str("{}").unwrap();
        assert_eq!(parsed_stereo, StereoStageDto::default());
    }

    #[test]
    fn epicenter_dto_sanitizes_out_of_range_and_nan_values() {
        let dirty = EpicenterDto {
            enabled: true,
            intensity: 250.0,
            sweep_hz: f32::NAN,
            wide: 0.1,
            pfm_subsonic_hz: 99.0,
            leveler_enabled: true,
            output_ceiling_db: 6.0,
        };
        let clean = dirty.sanitized();
        assert!(clean.enabled);
        assert_eq!(clean.intensity, 100.0);
        assert_eq!(clean.sweep_hz, 42.0);
        assert_eq!(clean.wide, 0.5);
        assert_eq!(clean.pfm_subsonic_hz, 40.0);
        assert!(clean.leveler_enabled);
        assert_eq!(clean.output_ceiling_db, 0.0);

        // Verify backwards compatibility with legacy session.json missing new leveler fields
        let legacy_json =
            r#"{"enabled":true,"intensity":45.0,"sweepHz":42.0,"wide":1.0,"pfmSubsonicHz":28.0}"#;
        let parsed: EpicenterDto = serde_json::from_str(legacy_json).expect("legacy json parses");
        assert!(parsed.leveler_enabled);
        assert_eq!(parsed.output_ceiling_db, DEFAULT_EPICENTER_OUTPUT_CEILING_DB);
    }

    #[test]
    fn input_leveler_dto_sanitizes_and_defaults_compatibly() {
        let dirty = InputLevelerDto {
            enabled: true,
            target_dbfs: f32::NAN,
            max_boost_db: 30.0,
            speed: LevelerSpeed::Fast,
        };
        let clean = dirty.sanitized();
        assert!(clean.enabled);
        assert_eq!(clean.target_dbfs, DEFAULT_INPUT_LEVELER_TARGET_DBFS);
        assert_eq!(clean.max_boost_db, MAX_INPUT_LEVELER_MAX_BOOST_DB);
        assert_eq!(clean.speed, LevelerSpeed::Fast);

        let empty_json = "{}";
        let parsed: InputLevelerDto =
            serde_json::from_str(empty_json).expect("empty json uses defaults");
        assert!(!parsed.enabled);
        assert_eq!(parsed.target_dbfs, -14.0);
        assert_eq!(parsed.max_boost_db, 9.0);
        assert_eq!(parsed.speed, LevelerSpeed::Normal);
    }

    #[test]
    fn rejects_invalid_band_parameters() {
        let bad_band = EqBandDto {
            id: "bad".into(),
            filter_type: FilterType::Peaking,
            frequency_hz: 5.0,
            gain_db: 0.0,
            q_factor: 1.0,
            channel_mask: ChannelMask::Both,
            enabled: true,
        };
        assert!(bad_band.validate().is_err());
    }
}
