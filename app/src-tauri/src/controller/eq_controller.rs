use std::sync::{Arc, RwLock};

use crate::audio::{AppSessionMixer, AudioDeviceProvider};
use crate::domain::error::{EqWinError, EqWinResult};
use crate::domain::models::{AppSessionDto, AudioDeviceDto, DspStateDto, PresetDto};
use crate::ipc::DspBridge;
use crate::presets::PresetRepository;

/// Thin application facade coordinating injected audio, IPC, and preset collaborators.
pub struct EqController {
    device_provider: Arc<dyn AudioDeviceProvider>,
    session_mixer: Arc<dyn AppSessionMixer>,
    dsp_bridge: Arc<dyn DspBridge>,
    preset_repository: Arc<dyn PresetRepository>,
    current_dsp_state: RwLock<DspStateDto>,
}

impl EqController {
    /// Constructs a controller with explicit dependency injection for all collaborators.
    pub fn new(
        device_provider: Arc<dyn AudioDeviceProvider>,
        session_mixer: Arc<dyn AppSessionMixer>,
        dsp_bridge: Arc<dyn DspBridge>,
        preset_repository: Arc<dyn PresetRepository>,
    ) -> Self {
        let initial_state = DspStateDto::default();
        let _ = dsp_bridge.publish_state(&initial_state);

        Self {
            device_provider,
            session_mixer,
            dsp_bridge,
            preset_repository,
            current_dsp_state: RwLock::new(initial_state),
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

        let bridge = Arc::new(InMemoryDspBridge::new());
        let repo = Arc::new(InMemoryPresetRepository::new());

        let controller = EqController::new(devices, mixer, bridge.clone(), repo);
        (controller, bridge)
    }

    #[test]
    fn lists_devices_and_controls_per_app_sessions() {
        let (controller, _bridge) = build_test_harness();

        let devices = controller.get_audio_devices().unwrap();
        assert_eq!(devices.len(), 2);
        assert_eq!(controller.get_default_device().unwrap().unwrap().id, "dev-1");

        controller.set_app_volume("sess-spotify", 1.75).unwrap();
        controller.set_app_mute("sess-spotify", true).unwrap();

        let sessions = controller.get_app_sessions().unwrap();
        assert_eq!(sessions[0].volume, 1.0);
        assert!(sessions[0].muted);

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
            })
            .unwrap();

        assert!(!saved.id.is_empty());
        assert_eq!(controller.list_presets().unwrap().len(), initial.len() + 1);

        controller.delete_preset(&saved.id).unwrap();
        assert_eq!(controller.list_presets().unwrap().len(), initial.len());
    }
}
