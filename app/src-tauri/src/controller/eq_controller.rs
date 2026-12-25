use std::sync::{Arc, RwLock};

use crate::audio::{AppSessionMixer, AudioDeviceProvider, EndpointVolumeController};
use crate::domain::error::{EqWinError, EqWinResult};
use crate::domain::models::{
    AppSessionDto, AudioDeviceDto, DspStateDto, MasterVolumeDto, PresetDto,
};
use crate::ipc::DspBridge;
use crate::presets::PresetRepository;

/// Thin application facade coordinating injected audio, master volume, IPC, and preset collaborators.
pub struct EqController {
    device_provider: Arc<dyn AudioDeviceProvider>,
    session_mixer: Arc<dyn AppSessionMixer>,
    endpoint_volume: Arc<dyn EndpointVolumeController>,
    dsp_bridge: Arc<dyn DspBridge>,
    preset_repository: Arc<dyn PresetRepository>,
    current_dsp_state: RwLock<DspStateDto>,
}

impl EqController {
    /// Constructs a controller with explicit dependency injection and default flat DSP state.
    pub fn new(
        device_provider: Arc<dyn AudioDeviceProvider>,
        session_mixer: Arc<dyn AppSessionMixer>,
        endpoint_volume: Arc<dyn EndpointVolumeController>,
        dsp_bridge: Arc<dyn DspBridge>,
        preset_repository: Arc<dyn PresetRepository>,
    ) -> Self {
        Self::with_initial_state(
            device_provider,
            session_mixer,
            endpoint_volume,
            dsp_bridge,
            preset_repository,
            DspStateDto::default(),
        )
    }

    /// Constructs a controller seeded with a previously persisted `DspStateDto`.
    pub fn with_initial_state(
        device_provider: Arc<dyn AudioDeviceProvider>,
        session_mixer: Arc<dyn AppSessionMixer>,
        endpoint_volume: Arc<dyn EndpointVolumeController>,
        dsp_bridge: Arc<dyn DspBridge>,
        preset_repository: Arc<dyn PresetRepository>,
        initial_state: DspStateDto,
    ) -> Self {
        let sanitized = initial_state.sanitized();
        let _ = dsp_bridge.publish_state(&sanitized);

        Self {
            device_provider,
            session_mixer,
            endpoint_volume,
            dsp_bridge,
            preset_repository,
            current_dsp_state: RwLock::new(sanitized),
        }
    }

    pub fn get_audio_devices(&self) -> EqWinResult<Vec<AudioDeviceDto>> {
        self.device_provider.list_output_devices()
    }

    pub fn get_default_device(&self) -> EqWinResult<Option<AudioDeviceDto>> {
        self.device_provider.get_default_device()
    }

    pub fn get_app_sessions(&self) -> EqWinResult<Vec<AppSessionDto>> {
        self.session_mixer.list_sessions()
    }

    pub fn set_app_volume(&self, session_id: &str, volume: f32) -> EqWinResult<()> {
        if !volume.is_finite() {
            return Err(EqWinError::Validation(
                "Volume must be a finite float".to_string(),
            ));
        }
        self.session_mixer
            .set_session_volume(session_id, volume.clamp(0.0, 1.0))
    }

    pub fn set_app_mute(&self, session_id: &str, muted: bool) -> EqWinResult<()> {
        self.session_mixer.set_session_mute(session_id, muted)
    }

    pub fn get_master_volume(&self) -> EqWinResult<MasterVolumeDto> {
        self.endpoint_volume.get_master_volume()
    }

    pub fn set_master_volume(&self, level: f32) -> EqWinResult<()> {
        if !level.is_finite() {
            return Err(EqWinError::Validation(
                "Master volume must be a finite float".to_string(),
            ));
        }
        self.endpoint_volume
            .set_master_volume(level.clamp(0.0, 1.0))
    }

    pub fn set_master_mute(&self, muted: bool) -> EqWinResult<()> {
        self.endpoint_volume.set_master_mute(muted)
    }

    pub fn get_dsp_state(&self) -> EqWinResult<DspStateDto> {
        self.current_dsp_state
            .read()
            .map(|guard| guard.clone())
            .map_err(|_| EqWinError::IpcError("DSP state lock poisoned".to_string()))
    }

    pub fn apply_dsp_state(&self, state: DspStateDto) -> EqWinResult<()> {
        let sanitized = state.sanitized();
        self.dsp_bridge.publish_state(&sanitized)?;

        let mut guard = self
            .current_dsp_state
            .write()
            .map_err(|_| EqWinError::IpcError("DSP state lock poisoned".to_string()))?;
        *guard = sanitized;
        Ok(())
    }

    /// Automatically applies any Super Preset bound to `device_id`, returning the new state if matched.
    pub fn apply_super_preset_for_device(&self, device_id: &str) -> EqWinResult<Option<DspStateDto>> {
        if device_id.trim().is_empty() {
            return Ok(None);
        }

        let presets = self.preset_repository.list_all()?;
        let Some(matched) = presets
            .into_iter()
            .find(|preset| preset.device_id.as_deref() == Some(device_id))
        else {
            return Ok(None);
        };

        let current = self.get_dsp_state()?;
        let updated = DspStateDto {
            bypass: current.bypass,
            preamp_db: matched.preamp_db,
            balance: matched.balance.unwrap_or(current.balance),
            limiter_enabled: matched.limiter_enabled.unwrap_or(current.limiter_enabled),
            limiter_ceiling_db: matched
                .limiter_ceiling_db
                .unwrap_or(current.limiter_ceiling_db),
            mode: matched.mode,
            active_preset_id: Some(matched.id),
            bands: matched.bands,
            epicenter: matched.epicenter.unwrap_or(current.epicenter),
            input_leveler: matched.input_leveler.unwrap_or(current.input_leveler),
            auto_loudness: matched.auto_loudness.unwrap_or(current.auto_loudness),
            stereo_stage: matched.stereo_stage.unwrap_or(current.stereo_stage),
        }
        .sanitized();

        self.apply_dsp_state(updated.clone())?;
        Ok(Some(updated))
    }

    pub fn is_dsp_connected(&self) -> bool {
        self.dsp_bridge.is_connected()
    }

    pub fn list_presets(&self) -> EqWinResult<Vec<PresetDto>> {
        self.preset_repository.list_all()
    }

    pub fn save_preset(&self, preset: PresetDto) -> EqWinResult<PresetDto> {
        self.preset_repository.save(preset)
    }

    pub fn delete_preset(&self, preset_id: &str) -> EqWinResult<()> {
        self.preset_repository.delete(preset_id)
    }
}

#[cfg(test)]
mod tests {
    use std::sync::Mutex;

    use super::*;
    use crate::domain::factory_presets::default_basic_state;
    use crate::domain::models::{
        ChannelMask, DeviceType, EqBandDto, EqMode, FilterType, PresetCategory,
    };
    use crate::ipc::InMemoryDspBridge;
    use crate::presets::InMemoryPresetRepository;

    struct MockDeviceProvider {
        devices: Vec<AudioDeviceDto>,
    }

    impl AudioDeviceProvider for MockDeviceProvider {
        fn list_output_devices(&self) -> EqWinResult<Vec<AudioDeviceDto>> {
            Ok(self.devices.clone())
        }

        fn get_default_device(&self) -> EqWinResult<Option<AudioDeviceDto>> {
            Ok(self.devices.iter().find(|d| d.is_default).cloned())
        }
    }

    struct MockSessionMixer {
        sessions: Mutex<Vec<AppSessionDto>>,
    }

    impl AppSessionMixer for MockSessionMixer {
        fn list_sessions(&self) -> EqWinResult<Vec<AppSessionDto>> {
            Ok(self.sessions.lock().unwrap().clone())
        }

        fn set_session_volume(&self, session_id: &str, volume: f32) -> EqWinResult<()> {
            let mut guard = self.sessions.lock().unwrap();
            let session = guard
                .iter_mut()
                .find(|s| s.id == session_id)
                .ok_or_else(|| EqWinError::SessionNotFound(session_id.to_string()))?;
            session.volume = volume;
            Ok(())
        }

        fn set_session_mute(&self, session_id: &str, muted: bool) -> EqWinResult<()> {
            let mut guard = self.sessions.lock().unwrap();
            let session = guard
                .iter_mut()
                .find(|s| s.id == session_id)
                .ok_or_else(|| EqWinError::SessionNotFound(session_id.to_string()))?;
            session.muted = muted;
            Ok(())
        }
    }

    struct MockEndpointVolume {
        state: Mutex<MasterVolumeDto>,
    }

    impl EndpointVolumeController for MockEndpointVolume {
        fn get_master_volume(&self) -> EqWinResult<MasterVolumeDto> {
            Ok(*self.state.lock().unwrap())
        }

        fn set_master_volume(&self, level: f32) -> EqWinResult<()> {
            self.state.lock().unwrap().level = level;
            Ok(())
        }

        fn set_master_mute(&self, muted: bool) -> EqWinResult<()> {
            self.state.lock().unwrap().muted = muted;
            Ok(())
        }
    }

    fn build_test_harness() -> (EqController, Arc<InMemoryDspBridge>) {
        let devices = Arc::new(MockDeviceProvider {
            devices: vec![
                AudioDeviceDto {
                    id: "dev-1".into(),
                    name: "Sony WH-1000XM5 Bluetooth".into(),
                    is_default: true,
                    device_type: DeviceType::Bluetooth,
                },
                AudioDeviceDto {
                    id: "dev-2".into(),
                    name: "Realtek High Definition Audio Speakers".into(),
                    is_default: false,
                    device_type: DeviceType::Speakers,
                },
            ],
        });

        let mixer = Arc::new(MockSessionMixer {
            sessions: Mutex::new(vec![AppSessionDto {
                id: "sess-spotify".into(),
                pid: 4242,
                name: "Spotify".into(),
                process_name: "Spotify.exe".into(),
                volume: 0.8,
                muted: false,
                peak_level: 0.35,
                is_active: true,
                is_system_sounds: false,
            }]),
        });

        let master = Arc::new(MockEndpointVolume {
            state: Mutex::new(MasterVolumeDto {
                level: 0.65,
                muted: false,
            }),
        });

        let bridge = Arc::new(InMemoryDspBridge::new());
        let repo = Arc::new(InMemoryPresetRepository::new());

        let controller = EqController::new(devices, mixer, master, bridge.clone(), repo);
        (controller, bridge)
    }

    #[test]
    fn lists_devices_and_controls_per_app_sessions_and_master_volume() {
        let (controller, _bridge) = build_test_harness();

        let devices = controller.get_audio_devices().unwrap();
        assert_eq!(devices.len(), 2);
        assert_eq!(controller.get_default_device().unwrap().unwrap().id, "dev-1");

        controller.set_app_volume("sess-spotify", 1.75).unwrap();
        controller.set_app_mute("sess-spotify", true).unwrap();

        let sessions = controller.get_app_sessions().unwrap();
        assert_eq!(sessions[0].volume, 1.0);
        assert!(sessions[0].muted);

        assert_eq!(controller.get_master_volume().unwrap().level, 0.65);
        controller.set_master_volume(1.5).unwrap();
        controller.set_master_mute(true).unwrap();
        let master = controller.get_master_volume().unwrap();
        assert_eq!(master.level, 1.0);
        assert!(master.muted);

        let err = controller.set_app_volume("missing-session", 0.5);
        assert!(matches!(err, Err(EqWinError::SessionNotFound(_))));
    }

    #[test]
    fn applies_dsp_state_and_publishes_to_seqlock_bridge() {
        let (controller, bridge) = build_test_harness();
        assert_eq!(bridge.publish_count(), 1);
        assert!(controller.is_dsp_connected());

        let mut custom = default_basic_state();
        custom.preamp_db = 30.0; // Should clamp to 24.0
        custom.balance = -0.25;
        custom.bands[0].gain_db = 6.0;

        controller.apply_dsp_state(custom).unwrap();
        assert_eq!(bridge.publish_count(), 2);

        let stored = controller.get_dsp_state().unwrap();
        assert_eq!(stored.preamp_db, 24.0);
        assert_eq!(stored.balance, -0.25);

        let snapshot = bridge.latest_snapshot().expect("snapshot published");
        assert_eq!(snapshot.preamp_db, 24.0);
        assert_eq!(snapshot.balance, -0.25);
        assert_eq!(snapshot.active_band_count, 3);
        assert_eq!(snapshot.bands[0].gain_db, 6.0);
    }

    #[test]
    fn auto_applies_super_preset_when_default_device_changes() {
        let (controller, bridge) = build_test_harness();

        let saved = controller
            .save_preset(PresetDto {
                id: String::new(),
                name: "Sony WH-1000XM5 Profile".into(),
                category: PresetCategory::User,
                mode: EqMode::Expert,
                preamp_db: -3.5,
                bands: vec![EqBandDto {
                    id: "b1".into(),
                    filter_type: FilterType::LowShelf,
                    frequency_hz: 90.0,
                    gain_db: -4.0,
                    q_factor: 0.71,
                    channel_mask: ChannelMask::Both,
                    enabled: true,
                }],
                device_id: Some("dev-1".into()),
                epicenter: None,
                input_leveler: None,
                auto_loudness: None,
                stereo_stage: None,
                limiter_enabled: None,
                limiter_ceiling_db: None,
                balance: None,
            })
            .unwrap();

        let applied = controller
            .apply_super_preset_for_device("dev-1")
            .unwrap()
            .expect("linked super preset should apply");
        assert_eq!(applied.active_preset_id.as_deref(), Some(saved.id.as_str()));
        assert_eq!(applied.preamp_db, -3.5);
        assert_eq!(applied.bands.len(), 1);
        assert_eq!(bridge.latest_snapshot().unwrap().preamp_db, -3.5);

        assert!(controller
            .apply_super_preset_for_device("unmapped-dev")
            .unwrap()
            .is_none());
    }

    #[test]
    fn manages_user_presets_and_protects_factory_presets() {
        let (controller, _bridge) = build_test_harness();

        let initial = controller.list_presets().unwrap();
        assert!(initial.len() >= 6);

        let delete_factory = controller.delete_preset("factory-flat");
        assert!(matches!(
            delete_factory,
            Err(EqWinError::FactoryPresetReadOnly(_))
        ));

        let saved = controller
            .save_preset(PresetDto {
                id: String::new(),
                name: "My Headphones".into(),
                category: PresetCategory::User,
                mode: EqMode::Expert,
                preamp_db: -2.0,
                bands: vec![EqBandDto {
                    id: "b1".into(),
                    filter_type: FilterType::Peaking,
                    frequency_hz: 120.0,
                    gain_db: 3.5,
                    q_factor: 1.2,
                    channel_mask: ChannelMask::Both,
                    enabled: true,
                }],
                device_id: Some("dev-1".into()),
                epicenter: None,
                input_leveler: None,
                auto_loudness: None,
                stereo_stage: None,
                limiter_enabled: None,
                limiter_ceiling_db: None,
                balance: None,
            })
            .unwrap();

        assert!(!saved.id.is_empty());
        assert_eq!(controller.list_presets().unwrap().len(), initial.len() + 1);

        controller.delete_preset(&saved.id).unwrap();
        assert_eq!(controller.list_presets().unwrap().len(), initial.len());
    }
}
