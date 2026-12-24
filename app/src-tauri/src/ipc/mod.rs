pub mod dsp_bridge;
pub mod layout;

pub use dsp_bridge::{DspBridge, InMemoryDspBridge, SharedMemoryDspBridge};
pub use layout::{
    DspParametersSnapshot, EqBandParams, SeqlockBlock, EQWIN_IPC_MAGIC, EQWIN_IPC_VERSION,
    EQWIN_MAX_BANDS, EQWIN_SHM_NAME,
};
