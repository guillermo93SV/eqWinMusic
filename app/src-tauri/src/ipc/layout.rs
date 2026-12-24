use std::ptr::{addr_of, addr_of_mut};
use std::sync::atomic::{fence, AtomicU64, Ordering};

use crate::domain::models::{ChannelMask, DspStateDto, EqBandDto, FilterType};

/// ASCII `'EQWN'` magic header shared with `native/eqwin-ipc/include/eqwin/ipc/IpcContract.hpp`.
pub const EQWIN_IPC_MAGIC: u32 = 0x4551_574E;

/// Wire schema version matching `eqwin::ipc::EQWIN_IPC_VERSION`.
pub const EQWIN_IPC_VERSION: u32 = 1;

/// Fixed upper bound on parametric equalizer bands matching `eqwin::ipc::EQWIN_MAX_BANDS`.
pub const EQWIN_MAX_BANDS: usize = 32;

/// Default Windows shared memory object name for the parameter seqlock.
pub const EQWIN_SHM_NAME: &str = r"Local\eqWinMusic_Params_v1";

/// Binary representation of a single EQ band (exact 32 bytes, 4-byte aligned).
/// Layout MUST remain byte-for-byte identical to `eqwin::ipc::EqBandParams`.
#[repr(C)]
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct EqBandParams {
    pub filter_type: u32,
    pub channel_mask: u32,
    pub enabled: u32,
    pub reserved: u32,
    pub frequency_hz: f32,
    pub gain_db: f32,
    pub q_factor: f32,
    pub padding: f32,
}

impl Default for EqBandParams {
    fn default() -> Self {
        Self {
            filter_type: FilterType::Peaking.to_ipc_code(),
            channel_mask: ChannelMask::Both.to_ipc_bits(),
            enabled: 0,
            reserved: 0,
            frequency_hz: 1_000.0,
            gain_db: 0.0,
            q_factor: 1.0,
            padding: 0.0,
        }
    }
}

impl From<&EqBandDto> for EqBandParams {
    fn from(band: &EqBandDto) -> Self {
        let safe = band.sanitized();
        Self {
            filter_type: safe.filter_type.to_ipc_code(),
            channel_mask: safe.channel_mask.to_ipc_bits(),
            enabled: u32::from(safe.enabled),
            reserved: 0,
            frequency_hz: safe.frequency_hz,
            gain_db: safe.gain_db,
            q_factor: safe.q_factor,
            padding: 0.0,
        }
    }
}

/// Binary snapshot of all real-time DSP parameters (exact 1056 bytes).
/// Layout MUST remain byte-for-byte identical to `eqwin::ipc::DspParametersSnapshot`.
#[repr(C)]
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct DspParametersSnapshot {
    pub magic: u32,
    pub version: u32,
    pub bypass: u32,
    pub limiter_enabled: u32,
    pub preamp_db: f32,
    pub balance: f32,
    pub limiter_ceiling_db: f32,
    pub active_band_count: u32,
    pub bands: [EqBandParams; EQWIN_MAX_BANDS],
}

impl Default for DspParametersSnapshot {
    fn default() -> Self {
        Self {
            magic: EQWIN_IPC_MAGIC,
            version: EQWIN_IPC_VERSION,
            bypass: 0,
            limiter_enabled: 1,
            preamp_db: 0.0,
            balance: 0.0,
            limiter_ceiling_db: -0.1,
            active_band_count: 0,
            bands: [EqBandParams::default(); EQWIN_MAX_BANDS],
        }
    }
}

impl DspParametersSnapshot {
    /// Verifies header invariants matching `SeqlockParameterChannel::isValidSnapshot`.
    pub const fn is_valid(&self) -> bool {
        self.magic == EQWIN_IPC_MAGIC
            && self.version == EQWIN_IPC_VERSION
            && (self.active_band_count as usize) <= EQWIN_MAX_BANDS
    }
}

impl From<&DspStateDto> for DspParametersSnapshot {
    fn from(state: &DspStateDto) -> Self {
        let safe = state.sanitized();
        let mut bands = [EqBandParams::default(); EQWIN_MAX_BANDS];
        let count = safe.bands.len().min(EQWIN_MAX_BANDS);

        for (slot, band) in bands.iter_mut().take(count).zip(safe.bands.iter()) {
            *slot = EqBandParams::from(band);
        }

        Self {
            magic: EQWIN_IPC_MAGIC,
            version: EQWIN_IPC_VERSION,
            bypass: u32::from(safe.bypass),
            limiter_enabled: u32::from(safe.limiter_enabled),
            preamp_db: safe.preamp_db,
            balance: safe.balance,
            limiter_ceiling_db: safe.limiter_ceiling_db,
            active_band_count: count as u32,
            bands,
        }
    }
}

/// Cache-line aligned seqlock container (exact 1152 bytes, 64-byte aligned).
/// Layout MUST remain byte-for-byte identical to `eqwin::ipc::SeqlockBlock`.
#[repr(C, align(64))]
pub struct SeqlockBlock {
    pub sequence: AtomicU64,
    pub sequence_padding: [u8; 56],
    pub payload: DspParametersSnapshot,
}

impl Default for SeqlockBlock {
    fn default() -> Self {
        Self {
            sequence: AtomicU64::new(0),
            sequence_padding: [0u8; 56],
            payload: DspParametersSnapshot::default(),
        }
    }
}

impl SeqlockBlock {
    /// Performs a lock-free single-writer seqlock update matching `SeqlockParameterChannel::write`.
    ///
    /// # Safety
    /// `block_ptr` must be valid, properly aligned to 64 bytes, and no other writer may write
    /// concurrently to the same block.
    pub unsafe fn write_snapshot(block_ptr: *mut Self, snapshot: &DspParametersSnapshot) {
        let mut sanitized = *snapshot;
        sanitized.magic = EQWIN_IPC_MAGIC;
        sanitized.version = EQWIN_IPC_VERSION;
        sanitized.active_band_count = sanitized.active_band_count.min(EQWIN_MAX_BANDS as u32);

        let seq_ref: &AtomicU64 = &*addr_of!((*block_ptr).sequence);
        let current_seq = seq_ref.load(Ordering::Relaxed);
        let odd_seq = if (current_seq & 1) == 0 {
            current_seq.wrapping_add(1)
        } else {
            current_seq
        };

        seq_ref.store(odd_seq, Ordering::Relaxed);
        fence(Ordering::Release);

        std::ptr::write_volatile(addr_of_mut!((*block_ptr).payload), sanitized);

        seq_ref.store(odd_seq.wrapping_add(1), Ordering::Release);
    }

    /// Performs a lock-free seqlock read matching `SeqlockParameterChannel::tryRead`.
    ///
    /// # Safety
    /// `block_ptr` must point to a valid, 64-byte aligned `SeqlockBlock`.
    pub unsafe fn try_read_snapshot(
        block_ptr: *const Self,
        max_retries: u32,
    ) -> Option<(DspParametersSnapshot, u64)> {
        let seq_ref: &AtomicU64 = &*addr_of!((*block_ptr).sequence);

        for _ in 0..max_retries {
            let seq_before = seq_ref.load(Ordering::Acquire);
            if (seq_before & 1) != 0 {
                continue;
            }

            let local_copy = std::ptr::read_volatile(addr_of!((*block_ptr).payload));
            fence(Ordering::Acquire);

            let seq_after = seq_ref.load(Ordering::Relaxed);
            if seq_before == seq_after && local_copy.is_valid() {
                return Some((local_copy, seq_after));
            }
        }

        None
    }
}

#[cfg(test)]
mod tests {
    use std::mem::{align_of, offset_of, size_of};

    use super::*;
    use crate::domain::models::{ChannelMask, EqBandDto, EqMode, FilterType};

    #[test]
    fn eq_band_params_matches_cpp_32_byte_layout() {
        assert_eq!(size_of::<EqBandParams>(), 32);
        assert_eq!(align_of::<EqBandParams>(), 4);
        assert_eq!(offset_of!(EqBandParams, filter_type), 0);
        assert_eq!(offset_of!(EqBandParams, channel_mask), 4);
        assert_eq!(offset_of!(EqBandParams, enabled), 8);
        assert_eq!(offset_of!(EqBandParams, reserved), 12);
        assert_eq!(offset_of!(EqBandParams, frequency_hz), 16);
        assert_eq!(offset_of!(EqBandParams, gain_db), 20);
        assert_eq!(offset_of!(EqBandParams, q_factor), 24);
        assert_eq!(offset_of!(EqBandParams, padding), 28);
    }

    #[test]
    fn dsp_parameters_snapshot_matches_cpp_offsets() {
        assert_eq!(offset_of!(DspParametersSnapshot, magic), 0);
        assert_eq!(offset_of!(DspParametersSnapshot, version), 4);
        assert_eq!(offset_of!(DspParametersSnapshot, bypass), 8);
        assert_eq!(offset_of!(DspParametersSnapshot, limiter_enabled), 12);
        assert_eq!(offset_of!(DspParametersSnapshot, preamp_db), 16);
        assert_eq!(offset_of!(DspParametersSnapshot, balance), 20);
        assert_eq!(offset_of!(DspParametersSnapshot, limiter_ceiling_db), 24);
        assert_eq!(offset_of!(DspParametersSnapshot, active_band_count), 28);
        assert_eq!(offset_of!(DspParametersSnapshot, bands), 32);
        assert_eq!(
            size_of::<DspParametersSnapshot>(),
            32 + 32 * EQWIN_MAX_BANDS
        );
    }

    #[test]
    fn seqlock_block_is_64_byte_aligned_and_1152_bytes() {
        assert_eq!(align_of::<SeqlockBlock>(), 64);
        assert_eq!(offset_of!(SeqlockBlock, sequence), 0);
        assert_eq!(offset_of!(SeqlockBlock, payload), 64);
        assert_eq!(size_of::<SeqlockBlock>(), 1152);
    }

    #[test]
    fn snapshot_conversion_clamps_out_of_range_and_nan_values() {
        let mut bands = Vec::new();
        for i in 0..40 {
            bands.push(EqBandDto {
                id: format!("b-{i}"),
                filter_type: FilterType::LowShelf,
                frequency_hz: if i == 0 { 5.0 } else { 99_999.0 },
                gain_db: if i == 0 { f32::NAN } else { 60.0 },
                q_factor: if i == 0 { -2.0 } else { 100.0 },
                channel_mask: ChannelMask::Left,
                enabled: true,
            });
        }

        let state = DspStateDto {
            bypass: true,
            preamp_db: 42.0,
            balance: -5.0,
            limiter_enabled: true,
            limiter_ceiling_db: 3.0,
            mode: EqMode::Expert,
            active_preset_id: None,
            bands,
        };

        let snapshot = DspParametersSnapshot::from(&state);
        assert!(snapshot.is_valid());
        assert_eq!(snapshot.magic, EQWIN_IPC_MAGIC);
        assert_eq!(snapshot.version, EQWIN_IPC_VERSION);
        assert_eq!(snapshot.bypass, 1);
        assert_eq!(snapshot.limiter_enabled, 1);
        assert_eq!(snapshot.preamp_db, 24.0);
        assert_eq!(snapshot.balance, -1.0);
        assert_eq!(snapshot.limiter_ceiling_db, 0.0);
        assert_eq!(snapshot.active_band_count, EQWIN_MAX_BANDS as u32);

        assert_eq!(snapshot.bands[0].frequency_hz, 20.0);
        assert_eq!(snapshot.bands[0].gain_db, 0.0);
        assert_eq!(snapshot.bands[0].q_factor, 0.1);
        assert_eq!(snapshot.bands[0].filter_type, 1);
        assert_eq!(snapshot.bands[0].channel_mask, 1);

        assert_eq!(snapshot.bands[1].frequency_hz, 20_000.0);
        assert_eq!(snapshot.bands[1].gain_db, 24.0);
        assert_eq!(snapshot.bands[1].q_factor, 20.0);
    }

    #[test]
    fn seqlock_write_and_read_roundtrip_increments_even_sequence() {
        let mut block = Box::new(SeqlockBlock::default());
        let ptr: *mut SeqlockBlock = block.as_mut();

        let mut snap = DspParametersSnapshot::default();
        snap.preamp_db = -3.5;
        snap.active_band_count = 2;

        unsafe {
            SeqlockBlock::write_snapshot(ptr, &snap);
            let (read_back, seq) = SeqlockBlock::try_read_snapshot(ptr, 4).expect("valid read");
            assert_eq!(seq, 2);
            assert_eq!(read_back.preamp_db, -3.5);
            assert_eq!(read_back.active_band_count, 2);
        }
    }
}
