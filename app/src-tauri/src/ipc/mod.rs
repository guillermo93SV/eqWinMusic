pub mod dsp_bridge;
pub mod layout;

pub use dsp_bridge::{
    DspBridge, FanoutDspBridge, InMemoryDspBridge, SharedMemoryDspBridge, SharedMemoryMode,
};
pub use layout::{
    DspParametersSnapshot, EqBandParams, SeqlockBlock, SharedMemoryLayout, TelemetryRingLayout,
    TelemetrySnapshot, EQWIN_GLOBAL_SHM_NAME, EQWIN_IPC_MAGIC, EQWIN_IPC_VERSION,
    EQWIN_LOCAL_SHM_NAME, EQWIN_MAX_BANDS, EQWIN_TELEMETRY_SAMPLES,
};
