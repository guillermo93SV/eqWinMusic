use std::fs::{self, File};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::{Deserialize, Serialize};

use crate::domain::error::{EqWinError, EqWinResult};
use crate::domain::models::DspStateDto;

/// Persistent user audio session restored on application startup.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct PersistedSession {
    pub dsp_state: DspStateDto,
    #[serde(default)]
    pub preferred_render_device_id: Option<String>,
}

impl PersistedSession {
    /// Returns a NaN-free, range-clamped copy safe to serialize or apply to real-time DSP.
    pub fn sanitized(&self) -> Self {
        let preferred_render_device_id = self
            .preferred_render_device_id
            .as_deref()
            .map(str::trim)
            .filter(|id| !id.is_empty())
            .map(ToOwned::to_owned);

        Self {
            dsp_state: self.dsp_state.sanitized(),
            preferred_render_device_id,
        }
    }
}

/// Persistence contract for saving and restoring the user's active DSP session.
pub trait SessionStore: Send + Sync {
    /// Loads the persisted session if present and valid; returns `Ok(None)` when absent or corrupted.
    fn load(&self) -> EqWinResult<Option<PersistedSession>>;

    /// Atomically persists the provided session snapshot.
    fn save(&self, session: &PersistedSession) -> EqWinResult<()>;
}

/// Atomic JSON session store backed by `%APPDATA%\eqWinMusic\session.json`.
pub struct JsonSessionStore {
    file_path: PathBuf,
    io_lock: Mutex<()>,
}

impl JsonSessionStore {
    /// Creates a store backed by `%APPDATA%\eqWinMusic\session.json`.
    pub fn default_appdata() -> Self {
        let base_dir = std::env::var_os("APPDATA")
            .map(PathBuf::from)
            .unwrap_or_else(std::env::temp_dir);
        Self::with_path(base_dir.join("eqWinMusic").join("session.json"))
    }

    /// Creates a store backed by an explicit file path (useful for deterministic unit tests).
    pub fn with_path(file_path: PathBuf) -> Self {
        Self {
            file_path,
            io_lock: Mutex::new(()),
        }
    }

    /// Returns the backing JSON file path.
    pub fn file_path(&self) -> &Path {
        &self.file_path
    }

    fn temp_path(&self) -> PathBuf {
        let mut os = self.file_path.as_os_str().to_os_string();
        os.push(".tmp");
        PathBuf::from(os)
    }

    fn write_atomic_unlocked(&self, payload: &str) -> EqWinResult<()> {
        if let Some(parent) = self.file_path.parent() {
            fs::create_dir_all(parent).map_err(|err| {
                EqWinError::PresetStorage(format!(
                    "Failed to create session directory '{}': {err}",
                    parent.display()
                ))
            })?;
        }

        let tmp_path = self.temp_path();
        write_and_sync_temp_file(&tmp_path, payload.as_bytes())?;

        if let Err(rename_err) = fs::rename(&tmp_path, &self.file_path) {
            // Fallback when Windows AV/indexer momentarily locks the target file during atomic rename.
            if let Err(copy_err) = fs::copy(&tmp_path, &self.file_path) {
                let _ = fs::remove_file(&tmp_path);
                return Err(EqWinError::PresetStorage(format!(
                    "Failed to commit session file '{}' (rename: {rename_err}; copy fallback: {copy_err})",
                    self.file_path.display()
                )));
            }
            let _ = fs::remove_file(&tmp_path);
        }

        Ok(())
    }
}

impl SessionStore for JsonSessionStore {
    fn load(&self) -> EqWinResult<Option<PersistedSession>> {
        let _guard = self.io_lock.lock().map_err(|_| {
            EqWinError::PresetStorage("Session store lock poisoned".to_string())
        })?;

        if !self.file_path.exists() {
            return Ok(None);
        }

        let raw = fs::read_to_string(&self.file_path).map_err(|err| {
            EqWinError::PresetStorage(format!(
                "Failed to read session file '{}': {err}",
                self.file_path.display()
            ))
        })?;

        if raw.trim().is_empty() {
            return Ok(None);
        }

        // Gracefully recover from truncated or corrupted JSON so startup never fails.
        match serde_json::from_str::<PersistedSession>(&raw) {
            Ok(session) => Ok(Some(session.sanitized())),
            Err(_) => Ok(None),
        }
    }

    fn save(&self, session: &PersistedSession) -> EqWinResult<()> {
        let _guard = self.io_lock.lock().map_err(|_| {
            EqWinError::PresetStorage("Session store lock poisoned".to_string())
        })?;

        let sanitized = session.sanitized();
        let payload = serde_json::to_string_pretty(&sanitized).map_err(|err| {
            EqWinError::PresetStorage(format!("Failed to serialize session: {err}"))
        })?;

        self.write_atomic_unlocked(&payload)
    }
}

fn write_and_sync_temp_file(tmp_path: &Path, bytes: &[u8]) -> EqWinResult<()> {
    let mut file = File::create(tmp_path).map_err(|err| {
        EqWinError::PresetStorage(format!(
            "Failed to create temp session file '{}': {err}",
            tmp_path.display()
        ))
    })?;

    if let Err(err) = file.write_all(bytes).and_then(|()| file.sync_all()) {
        drop(file);
        let _ = fs::remove_file(tmp_path);
        return Err(EqWinError::PresetStorage(format!(
            "Failed to write temp session file '{}': {err}",
            tmp_path.display()
        )));
    }

    Ok(())
}

/// Pure in-memory session store for isolated unit tests.
pub struct InMemorySessionStore {
    stored: Mutex<Option<PersistedSession>>,
}

impl Default for InMemorySessionStore {
    fn default() -> Self {
        Self::new()
    }
}

impl InMemorySessionStore {
    pub fn new() -> Self {
        Self {
            stored: Mutex::new(None),
        }
    }

    pub fn with_initial(session: PersistedSession) -> Self {
        Self {
            stored: Mutex::new(Some(session.sanitized())),
        }
    }
}

impl SessionStore for InMemorySessionStore {
    fn load(&self) -> EqWinResult<Option<PersistedSession>> {
        let guard = self
            .stored
            .lock()
            .map_err(|_| EqWinError::PresetStorage("InMemorySessionStore poisoned".to_string()))?;
        Ok(guard.clone())
    }

    fn save(&self, session: &PersistedSession) -> EqWinResult<()> {
        let mut guard = self
            .stored
            .lock()
            .map_err(|_| EqWinError::PresetStorage("InMemorySessionStore poisoned".to_string()))?;
        *guard = Some(session.sanitized());
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::models::{
        AutoLoudnessDto, ChannelMask, EpicenterDto, EqBandDto, EqMode, FilterType,
        InputLevelerDto, StereoStageDto,
    };
    use uuid::Uuid;

    fn sample_session(preamp_db: f32, device_id: Option<&str>) -> PersistedSession {
        PersistedSession {
            dsp_state: DspStateDto {
                bypass: false,
                preamp_db,
                balance: -0.15,
                limiter_enabled: true,
                limiter_ceiling_db: -0.2,
                mode: EqMode::Expert,
                active_preset_id: Some("user-warm-bt".to_string()),
                bands: vec![EqBandDto {
                    id: "b-low".to_string(),
                    filter_type: FilterType::LowShelf,
                    frequency_hz: 85.0,
                    gain_db: 4.5,
                    q_factor: 0.71,
                    channel_mask: ChannelMask::Both,
                    enabled: true,
                }],
                epicenter: EpicenterDto::default(),
                input_leveler: InputLevelerDto::default(),
                auto_loudness: AutoLoudnessDto::default(),
                stereo_stage: StereoStageDto::default(),
            },
            preferred_render_device_id: device_id.map(ToOwned::to_owned),
        }
    }

    fn unique_temp_session_path() -> PathBuf {
        std::env::temp_dir()
            .join(format!("eqwinmusic-session-test-{}", Uuid::new_v4()))
            .join("session.json")
    }

    #[test]
    fn json_session_store_roundtrips_camel_case_payload() {
        let path = unique_temp_session_path();
        let store = JsonSessionStore::with_path(path.clone());
        assert_eq!(store.load().unwrap(), None);

        let expected = sample_session(-2.5, Some("{0.0.0.00000000}.{bt-device}"));
        store.save(&expected).unwrap();

        let raw = fs::read_to_string(&path).unwrap();
        assert!(raw.contains("\"dspState\""));
        assert!(raw.contains("\"preferredRenderDeviceId\""));

        let reloaded = JsonSessionStore::with_path(path.clone()).load().unwrap();
        assert_eq!(reloaded, Some(expected));

        if let Some(parent) = path.parent() {
            let _ = fs::remove_dir_all(parent);
        }
    }

    #[test]
    fn corrupted_json_recovers_gracefully_without_error() {
        let path = unique_temp_session_path();
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent).unwrap();
        }
        fs::write(&path, "{ \"dspState\": { broken_json ::: ").unwrap();

        let store = JsonSessionStore::with_path(path.clone());
        assert_eq!(store.load().unwrap(), None);

        // Subsequent save cleanly repairs the file.
        let repaired = sample_session(1.0, None);
        store.save(&repaired).unwrap();
        assert_eq!(store.load().unwrap(), Some(repaired));

        if let Some(parent) = path.parent() {
            let _ = fs::remove_dir_all(parent);
        }
    }

    #[test]
    fn atomic_overwrite_replaces_file_and_leaves_no_tmp_residue() {
        let path = unique_temp_session_path();
        let store = JsonSessionStore::with_path(path.clone());

        let first = sample_session(-3.0, Some("dev-1"));
        store.save(&first).unwrap();
        assert_eq!(store.load().unwrap(), Some(first));

        let second = sample_session(2.5, Some("dev-2"));
        store.save(&second).unwrap();
        assert_eq!(store.load().unwrap(), Some(second));

        let mut tmp_os = path.as_os_str().to_os_string();
        tmp_os.push(".tmp");
        assert!(
            !PathBuf::from(tmp_os).exists(),
            "Temporary .tmp file must not remain after atomic commit"
        );

        if let Some(parent) = path.parent() {
            let _ = fs::remove_dir_all(parent);
        }
    }

    #[test]
    fn in_memory_session_store_saves_and_loads() {
        let store = InMemorySessionStore::new();
        assert_eq!(store.load().unwrap(), None);

        let session = sample_session(-1.0, Some("dev-mem"));
        store.save(&session).unwrap();
        assert_eq!(store.load().unwrap(), Some(session));
    }
}
