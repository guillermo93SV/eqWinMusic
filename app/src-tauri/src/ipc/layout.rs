use std::ptr::{addr_of, addr_of_mut};
use std::sync::atomic::{fence, AtomicU64, Ordering};

use crate::domain::models::{ChannelMask, DspStateDto, EqBandDto, FilterType};

/// ASCII `'EQWN'` magic header shared with `native/eqwin-ipc/include/eqwin/ipc/IpcContract.hpp`.
pub const EQWIN_IPC_MAGIC: u32 = 0x4551_574E;

/// Wire schema version matching `eqwin::ipc::EQWIN_IPC_VERSION`.
pub const EQWIN_IPC_VERSION: u32 = 1;

/// Fixed upper bound on parametric equalizer bands matching `eqwin::ipc::EQWIN_MAX_BANDS`.
pub const EQWIN_MAX_BANDS: usize = 32;

/// Power-of-two capacity of the SPSC telemetry ring buffer matching `eqwin::ipc::EQWIN_TELEMETRY_SAMPLES`.
pub const EQWIN_TELEMETRY_SAMPLES: usize = 2048;

/// Global Windows shared memory object created by the elevated/service APO (`audiodg.exe`).
pub const EQWIN_GLOBAL_SHM_NAME: &str = r"Global\eqWinMusic_Shared_v1";

/// Session-local Windows shared memory object fallback used before APO activation.
pub const EQWIN_LOCAL_SHM_NAME: &str = r"Local\eqWinMusic_Shared_v1";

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
    /// `block_ptr` must be valid, 64-byte aligned, and externally synchronized against other writers.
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

/// Snapshot metadata returned when reading or peeking from `TelemetryRingLayout`.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct TelemetrySnapshot {
    pub samples_read: usize,
    pub sample_rate_hz: u32,
    pub channel_count: u32,
    pub peak_left: f32,
    pub peak_right: f32,
    pub write_index: u64,
}

/// Cache-line aligned SPSC telemetry ring buffer (exact 8384 bytes, 64-byte aligned).
/// Layout MUST remain byte-for-byte identical to `eqwin::ipc::TelemetryRingLayout`.
#[repr(C, align(64))]
pub struct TelemetryRingLayout {
    pub write_index: AtomicU64,
    pub _pad_write: [u8; 56],
    pub read_index: AtomicU64,
    pub _pad_read: [u8; 56],
    pub sample_rate_hz: u32,
    pub channel_count: u32,
    pub peak_left: f32,
    pub peak_right: f32,
    pub _pad_meta: [u8; 48],
    pub samples: [f32; EQWIN_TELEMETRY_SAMPLES],
}

impl Default for TelemetryRingLayout {
    fn default() -> Self {
        Self {
            write_index: AtomicU64::new(0),
            _pad_write: [0u8; 56],
            read_index: AtomicU64::new(0),
            _pad_read: [0u8; 56],
            sample_rate_hz: 48_000,
            channel_count: 2,
            peak_left: 0.0,
            peak_right: 0.0,
            _pad_meta: [0u8; 48],
            samples: [0.0; EQWIN_TELEMETRY_SAMPLES],
        }
    }
}

impl TelemetryRingLayout {
    const INDEX_MASK: usize = EQWIN_TELEMETRY_SAMPLES - 1;

    /// Pops up to `out.len()` mono samples matching `SpscTelemetryRingBuffer::popSamples`.
    ///
    /// # Safety
    /// `layout_ptr` must point to a valid, 64-byte aligned `TelemetryRingLayout`, and only
    /// one consumer may advance `read_index` concurrently.
    pub unsafe fn pop_samples(layout_ptr: *mut Self, out: &mut [f32]) -> TelemetrySnapshot {
        let read_ref: &AtomicU64 = &*addr_of!((*layout_ptr).read_index);
        let write_ref: &AtomicU64 = &*addr_of!((*layout_ptr).write_index);

        let read_idx = read_ref.load(Ordering::Relaxed);
        let write_idx = write_ref.load(Ordering::Acquire);
        let available = write_idx.wrapping_sub(read_idx);

        let mut samples_read = 0usize;
        if !out.is_empty() && available > 0 && available <= EQWIN_TELEMETRY_SAMPLES as u64 {
            let to_read = out.len().min(available as usize);
            let start_offset = (read_idx as usize) & Self::INDEX_MASK;
            let first_chunk = to_read.min(EQWIN_TELEMETRY_SAMPLES - start_offset);
            let ring_base = addr_of!((*layout_ptr).samples) as *const f32;

            std::ptr::copy_nonoverlapping(ring_base.add(start_offset), out.as_mut_ptr(), first_chunk);

            let second_chunk = to_read - first_chunk;
            if second_chunk > 0 {
                std::ptr::copy_nonoverlapping(
                    ring_base,
                    out.as_mut_ptr().add(first_chunk),
                    second_chunk,
                );
            }

            read_ref.store(read_idx.wrapping_add(to_read as u64), Ordering::Release);
            samples_read = to_read;
        }

        let mut meta = Self::peek_meta(layout_ptr);
        meta.samples_read = samples_read;
        meta.write_index = write_idx;
        meta
    }

    /// Reads current telemetry metadata without advancing `read_index`.
    ///
    /// # Safety
    /// `layout_ptr` must point to a valid, 64-byte aligned `TelemetryRingLayout`.
    pub unsafe fn peek_meta(layout_ptr: *const Self) -> TelemetrySnapshot {
        let write_index = (&*addr_of!((*layout_ptr).write_index)).load(Ordering::Acquire);
        let raw_sr = std::ptr::read_volatile(addr_of!((*layout_ptr).sample_rate_hz));
        let raw_ch = std::ptr::read_volatile(addr_of!((*layout_ptr).channel_count));
        let raw_pl = std::ptr::read_volatile(addr_of!((*layout_ptr).peak_left));
        let raw_pr = std::ptr::read_volatile(addr_of!((*layout_ptr).peak_right));

        TelemetrySnapshot {
            samples_read: 0,
            sample_rate_hz: if raw_sr == 0 { 48_000 } else { raw_sr },
            channel_count: if raw_ch == 0 { 2 } else { raw_ch },
            peak_left: if raw_pl.is_finite() {
                raw_pl.clamp(0.0, 1.0)
            } else {
                0.0
            },
            peak_right: if raw_pr.is_finite() {
                raw_pr.clamp(0.0, 1.0)
            } else {
                0.0
            },
            write_index,
        }
    }

    /// Producer helper mirroring `SpscTelemetryRingBuffer::pushSamples` (used in tests).
    ///
    /// # Safety
    /// `layout_ptr` must point to a valid, 64-byte aligned `TelemetryRingLayout`.
    pub unsafe fn push_samples(
        layout_ptr: *mut Self,
        samples: &[f32],
        sample_rate_hz: u32,
        peak_left: f32,
        peak_right: f32,
    ) -> usize {
        let write_ref: &AtomicU64 = &*addr_of!((*layout_ptr).write_index);
        let read_ref: &AtomicU64 = &*addr_of!((*layout_ptr).read_index);

        let write_idx = write_ref.load(Ordering::Relaxed);
        let read_idx = read_ref.load(Ordering::Acquire);
        let used = write_idx.wrapping_sub(read_idx);
        if used >= EQWIN_TELEMETRY_SAMPLES as u64 || samples.is_empty() {
            return 0;
        }

        let free_space = EQWIN_TELEMETRY_SAMPLES - used as usize;
        let to_write = samples.len().min(free_space);
        let start_offset = (write_idx as usize) & Self::INDEX_MASK;
        let first_chunk = to_write.min(EQWIN_TELEMETRY_SAMPLES - start_offset);
        let ring_base = addr_of_mut!((*layout_ptr).samples) as *mut f32;

        std::ptr::copy_nonoverlapping(samples.as_ptr(), ring_base.add(start_offset), first_chunk);

        let second_chunk = to_write - first_chunk;
        if second_chunk > 0 {
            std::ptr::copy_nonoverlapping(
                samples.as_ptr().add(first_chunk),
                ring_base,
                second_chunk,
            );
        }

        std::ptr::write_volatile(addr_of_mut!((*layout_ptr).sample_rate_hz), sample_rate_hz);
        std::ptr::write_volatile(addr_of_mut!((*layout_ptr).channel_count), 2);
        std::ptr::write_volatile(addr_of_mut!((*layout_ptr).peak_left), peak_left);
        std::ptr::write_volatile(addr_of_mut!((*layout_ptr).peak_right), peak_right);

        write_ref.store(write_idx.wrapping_add(to_write as u64), Ordering::Release);
        to_write
    }
}

/// Complete unified shared memory region (exact 9536 bytes, 64-byte aligned).
/// Layout MUST remain byte-for-byte identical to `eqwin::ipc::SharedMemoryLayout`.
#[repr(C, align(64))]
#[derive(Default)]
pub struct SharedMemoryLayout {
    pub parameters: SeqlockBlock,
    pub telemetry: TelemetryRingLayout,
}

#[cfg(test)]
mod tests {
    use std::mem::{align_of, offset_of, size_of};

    use super::*;
    use crate::domain::models::{
        ChannelMask, EpicenterDto, EqBandDto, EqMode, FilterType, InputLevelerDto,
    };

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
    fn telemetry_ring_and_shared_memory_layout_match_cpp_byte_for_byte() {
        assert_eq!(align_of::<TelemetryRingLayout>(), 64);
        assert_eq!(offset_of!(TelemetryRingLayout, write_index), 0);
        assert_eq!(offset_of!(TelemetryRingLayout, read_index), 64);
        assert_eq!(offset_of!(TelemetryRingLayout, sample_rate_hz), 128);
        assert_eq!(offset_of!(TelemetryRingLayout, channel_count), 132);
        assert_eq!(offset_of!(TelemetryRingLayout, peak_left), 136);
        assert_eq!(offset_of!(TelemetryRingLayout, peak_right), 140);
        assert_eq!(offset_of!(TelemetryRingLayout, samples), 192);
        assert_eq!(
            size_of::<TelemetryRingLayout>(),
            192 + 4 * EQWIN_TELEMETRY_SAMPLES
        );
        assert_eq!(size_of::<TelemetryRingLayout>(), 8384);

        assert_eq!(align_of::<SharedMemoryLayout>(), 64);
        assert_eq!(offset_of!(SharedMemoryLayout, parameters), 0);
        assert_eq!(offset_of!(SharedMemoryLayout, telemetry), 1152);
        assert_eq!(size_of::<SharedMemoryLayout>(), 9536);
    }

    #[test]
    fn telemetry_ring_push_pop_handles_wraparound() {
        let mut ring = Box::new(TelemetryRingLayout::default());
        let ptr: *mut TelemetryRingLayout = ring.as_mut();

        let chunk_a: Vec<f32> = (0..1500).map(|i| i as f32).collect();
        let mut out_a = vec![0.0f32; 1500];

        unsafe {
            let written = TelemetryRingLayout::push_samples(ptr, &chunk_a, 48_000, 0.5, 0.4);
            assert_eq!(written, 1500);

            let snap = TelemetryRingLayout::pop_samples(ptr, &mut out_a);
            assert_eq!(snap.samples_read, 1500);
            assert_eq!(snap.sample_rate_hz, 48_000);
            assert_eq!(snap.peak_left, 0.5);
            assert_eq!(out_a, chunk_a);

            // Second push crosses the 2048 boundary (1500..2500 -> wraps into 0..452)
            let chunk_b: Vec<f32> = (0..1000).map(|i| (i as f32) * 0.25).collect();
            let written_b = TelemetryRingLayout::push_samples(ptr, &chunk_b, 96_000, 0.8, 0.7);
            assert_eq!(written_b, 1000);

            let mut out_b = vec![0.0f32; 1000];
            let snap_b = TelemetryRingLayout::pop_samples(ptr, &mut out_b);
            assert_eq!(snap_b.samples_read, 1000);
            assert_eq!(snap_b.sample_rate_hz, 96_000);
            assert_eq!(out_b, chunk_b);
        }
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
            epicenter: EpicenterDto::default(),
            input_leveler: InputLevelerDto::default(),
            auto_loudness: crate::domain::models::AutoLoudnessDto::default(),
            stereo_stage: crate::domain::models::StereoStageDto::default(),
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
