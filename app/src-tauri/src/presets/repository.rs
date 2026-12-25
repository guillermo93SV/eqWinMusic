use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use uuid::Uuid;

use crate::domain::error::{EqWinError, EqWinResult};
use crate::domain::factory_presets::curated_factory_presets;
use crate::domain::models::{PresetCategory, PresetDto};

/// Persistence contract for equalizer presets and Super Presets.
pub trait PresetRepository: Send + Sync {
    /// Returns all curated factory presets merged with user-saved presets.
    fn list_all(&self) -> EqWinResult<Vec<PresetDto>>;

    /// Validates and persists a user or AutoEQ preset, returning the stored copy.
    fn save(&self, preset: PresetDto) -> EqWinResult<PresetDto>;

    /// Deletes a user preset by ID. Rejects factory presets.
    fn delete(&self, preset_id: &str) -> EqWinResult<()>;
}

/// JSON file repository storing user presets in `%APPDATA%\eqWinMusic\presets.json`.
pub struct JsonPresetRepository {
    file_path: PathBuf,
    factory_presets: Vec<PresetDto>,
    io_lock: Mutex<()>,
}

impl JsonPresetRepository {
    /// Creates a repository backed by `%APPDATA%\eqWinMusic\presets.json`.
    pub fn default_appdata() -> Self {
        let base_dir = std::env::var_os("APPDATA")
            .map(PathBuf::from)
            .unwrap_or_else(std::env::temp_dir);
        Self::with_path(base_dir.join("eqWinMusic").join("presets.json"))
    }

    /// Creates a repository backed by an explicit file path (useful for tests).
    pub fn with_path(file_path: PathBuf) -> Self {
        Self {
            file_path,
            factory_presets: curated_factory_presets(),
            io_lock: Mutex::new(()),
        }
    }

    pub fn file_path(&self) -> &Path {
        &self.file_path
    }

    fn is_factory_id(&self, preset_id: &str) -> bool {
        self.factory_presets.iter().any(|p| p.id == preset_id)
    }

    fn read_user_presets_unlocked(&self) -> EqWinResult<Vec<PresetDto>> {
        if !self.file_path.exists() {
            return Ok(Vec::new());
        }
        let raw = fs::read_to_string(&self.file_path).map_err(|err| {
            EqWinError::PresetStorage(format!(
                "Failed to read presets file '{}': {err}",
                self.file_path.display()
            ))
        })?;

        if raw.trim().is_empty() {
            return Ok(Vec::new());
        }

        serde_json::from_str::<Vec<PresetDto>>(&raw).map_err(|err| {
            EqWinError::PresetStorage(format!(
                "Failed to parse presets JSON '{}': {err}",
                self.file_path.display()
            ))
        })
    }

    fn write_user_presets_unlocked(&self, presets: &[PresetDto]) -> EqWinResult<()> {
        if let Some(parent) = self.file_path.parent() {
            fs::create_dir_all(parent).map_err(|err| {
                EqWinError::PresetStorage(format!(
                    "Failed to create preset directory '{}': {err}",
                    parent.display()
                ))
            })?;
        }

        let payload = serde_json::to_string_pretty(presets).map_err(|err| {
            EqWinError::PresetStorage(format!("Failed to serialize presets: {err}"))
        })?;

        fs::write(&self.file_path, payload).map_err(|err| {
            EqWinError::PresetStorage(format!(
                "Failed to write presets file '{}': {err}",
                self.file_path.display()
            ))
        })
    }
}

impl PresetRepository for JsonPresetRepository {
    fn list_all(&self) -> EqWinResult<Vec<PresetDto>> {
        let _guard = self.io_lock.lock().map_err(|_| {
            EqWinError::PresetStorage("Preset repository lock poisoned".to_string())
        })?;

        let mut user_presets = self.read_user_presets_unlocked()?;
        user_presets.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));

        let mut combined = Vec::with_capacity(self.factory_presets.len() + user_presets.len());
        combined.extend(self.factory_presets.iter().cloned());
        combined.extend(user_presets);
        Ok(combined)
    }

    fn save(&self, preset: PresetDto) -> EqWinResult<PresetDto> {
        preset.validate()?;
        if preset.is_factory() || self.is_factory_id(&preset.id) {
            return Err(EqWinError::FactoryPresetReadOnly(preset.id));
        }

        let _guard = self.io_lock.lock().map_err(|_| {
            EqWinError::PresetStorage("Preset repository lock poisoned".to_string())
        })?;

        let normalized = normalize_user_preset(preset);
        let mut user_presets = self.read_user_presets_unlocked()?;

        if let Some(existing) = user_presets.iter_mut().find(|p| p.id == normalized.id) {
            *existing = normalized.clone();
        } else {
            user_presets.push(normalized.clone());
        }

        self.write_user_presets_unlocked(&user_presets)?;
        Ok(normalized)
    }

    fn delete(&self, preset_id: &str) -> EqWinResult<()> {
        if self.is_factory_id(preset_id) {
            return Err(EqWinError::FactoryPresetReadOnly(preset_id.to_string()));
        }

        let _guard = self.io_lock.lock().map_err(|_| {
            EqWinError::PresetStorage("Preset repository lock poisoned".to_string())
        })?;

        let mut user_presets = self.read_user_presets_unlocked()?;
        let original_len = user_presets.len();
        user_presets.retain(|preset| preset.id != preset_id);

        if user_presets.len() == original_len {
            return Err(EqWinError::PresetNotFound(preset_id.to_string()));
        }

        self.write_user_presets_unlocked(&user_presets)
    }
}

/// Pure in-memory repository used in isolated unit tests.
pub struct InMemoryPresetRepository {
    factory_presets: Vec<PresetDto>,
    user_presets: Mutex<Vec<PresetDto>>,
}

impl Default for InMemoryPresetRepository {
    fn default() -> Self {
        Self::new()
    }
}

impl InMemoryPresetRepository {
    pub fn new() -> Self {
        Self {
            factory_presets: curated_factory_presets(),
            user_presets: Mutex::new(Vec::new()),
        }
    }

    fn is_factory_id(&self, preset_id: &str) -> bool {
        self.factory_presets.iter().any(|p| p.id == preset_id)
    }
}

impl PresetRepository for InMemoryPresetRepository {
    fn list_all(&self) -> EqWinResult<Vec<PresetDto>> {
        let user = self
            .user_presets
            .lock()
            .map_err(|_| EqWinError::PresetStorage("InMemoryPresetRepository poisoned".into()))?;
        let mut combined = self.factory_presets.clone();
        combined.extend(user.iter().cloned());
        Ok(combined)
    }

    fn save(&self, preset: PresetDto) -> EqWinResult<PresetDto> {
        preset.validate()?;
        if preset.is_factory() || self.is_factory_id(&preset.id) {
            return Err(EqWinError::FactoryPresetReadOnly(preset.id));
        }

        let normalized = normalize_user_preset(preset);
        let mut user = self
            .user_presets
            .lock()
            .map_err(|_| EqWinError::PresetStorage("InMemoryPresetRepository poisoned".into()))?;

        if let Some(existing) = user.iter_mut().find(|p| p.id == normalized.id) {
            *existing = normalized.clone();
        } else {
            user.push(normalized.clone());
        }

        Ok(normalized)
    }

    fn delete(&self, preset_id: &str) -> EqWinResult<()> {
        if self.is_factory_id(preset_id) {
            return Err(EqWinError::FactoryPresetReadOnly(preset_id.to_string()));
        }

        let mut user = self
            .user_presets
            .lock()
            .map_err(|_| EqWinError::PresetStorage("InMemoryPresetRepository poisoned".into()))?;

        let original_len = user.len();
        user.retain(|p| p.id != preset_id);

        if user.len() == original_len {
            return Err(EqWinError::PresetNotFound(preset_id.to_string()));
        }

        Ok(())
    }
}

fn normalize_user_preset(mut preset: PresetDto) -> PresetDto {
    if preset.id.trim().is_empty() {
        preset.id = format!("user-{}", Uuid::new_v4());
    }
    preset.name = preset.name.trim().to_string();
    if matches!(preset.category, PresetCategory::Factory) {
        preset.category = PresetCategory::User;
    }
    preset
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::models::{ChannelMask, EqBandDto, EqMode, FilterType};

    #[test]
    fn json_repository_persists_updates_and_deletes_user_presets() {
        let temp_file = std::env::temp_dir()
            .join(format!("eqwinmusic-test-{}", Uuid::new_v4()))
            .join("presets.json");

        let repo = JsonPresetRepository::with_path(temp_file.clone());
        let initial_count = repo.list_all().unwrap().len();
        assert!(initial_count >= 6);

        let created = repo
            .save(PresetDto {
                id: String::new(),
                name: "Studio Monitor".into(),
                category: PresetCategory::User,
                mode: EqMode::Expert,
                preamp_db: -1.5,
                bands: vec![EqBandDto {
                    id: "b1".into(),
                    filter_type: FilterType::HighShelf,
                    frequency_hz: 10_000.0,
                    gain_db: 2.0,
                    q_factor: 0.71,
                    channel_mask: ChannelMask::Both,
                    enabled: true,
                }],
                device_id: None,
                epicenter: None,
                input_leveler: None,
                auto_loudness: None,
                stereo_stage: None,
                limiter_enabled: None,
                limiter_ceiling_db: None,
                balance: None,
            })
            .unwrap();

        let reloaded = JsonPresetRepository::with_path(temp_file.clone())
            .list_all()
            .unwrap();
        assert_eq!(reloaded.len(), initial_count + 1);
        assert!(reloaded.iter().any(|p| p.id == created.id));

        repo.delete(&created.id).unwrap();
        assert_eq!(repo.list_all().unwrap().len(), initial_count);

        if let Some(parent) = temp_file.parent() {
            let _ = fs::remove_dir_all(parent);
        }
    }
}
