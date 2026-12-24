use serde::Serialize;
use thiserror::Error;

/// Unified domain and infrastructure error hierarchy for eqWinMusic.
#[derive(Debug, Error)]
pub enum EqWinError {
    #[error("Windows COM initialization failed: {0}")]
    ComInit(String),

    #[error("Windows Core Audio error: {0}")]
    AudioBackend(String),

    #[error("Audio output device not found: {0}")]
    DeviceNotFound(String),

    #[error("Application audio session not found: {0}")]
    SessionNotFound(String),

    #[error("Shared memory IPC error: {0}")]
    IpcError(String),

    #[error("Preset storage error: {0}")]
    PresetStorage(String),

    #[error("Preset not found: {0}")]
    PresetNotFound(String),

    #[error("Factory preset cannot be modified or deleted: {0}")]
    FactoryPresetReadOnly(String),

    #[error("Validation error: {0}")]
    Validation(String),
}

/// Convenience result alias used across backend modules.
pub type EqWinResult<T> = Result<T, EqWinError>;

impl Serialize for EqWinError {
    fn serialize<S>(&self, serializer: S) -> Result<S::Ok, S::Error>
    where
        S: serde::Serializer,
    {
        serializer.serialize_str(&self.to_string())
    }
}
