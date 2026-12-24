#pragma once

#include <atomic>
#include <cstddef>
#include <cstdint>
#include <type_traits>

namespace eqwin::ipc {

inline constexpr uint32_t EQWIN_IPC_MAGIC = 0x4551574Eu; // 'EQWN'
inline constexpr uint32_t EQWIN_IPC_VERSION = 1u;
inline constexpr uint32_t EQWIN_MAX_BANDS = 32u;
inline constexpr uint32_t EQWIN_TELEMETRY_SAMPLES = 2048u;

inline constexpr const wchar_t* EQWIN_SHM_GLOBAL_NAME = L"Global\\eqWinMusic_Shared_v1";
inline constexpr const wchar_t* EQWIN_SHM_LOCAL_NAME = L"Local\\eqWinMusic_Shared_v1";

static_assert((EQWIN_TELEMETRY_SAMPLES & (EQWIN_TELEMETRY_SAMPLES - 1u)) == 0u,
              "EQWIN_TELEMETRY_SAMPLES must be a power of two");

enum class FilterType : uint32_t {
    Peaking = 0u,
    LowShelf = 1u,
    HighShelf = 2u,
    LowPass = 3u,
    HighPass = 4u,
    Notch = 5u,
    BandPass = 6u,
    AllPass = 7u
};

enum class ChannelMask : uint32_t {
    Left = 1u,
    Right = 2u,
    Both = 3u
};

struct EqBandParams {
    uint32_t filter_type = static_cast<uint32_t>(FilterType::Peaking);
    uint32_t channel_mask = static_cast<uint32_t>(ChannelMask::Both);
    uint32_t enabled = 0u;
    uint32_t reserved = 0u;
    float frequency_hz = 1000.0f;
    float gain_db = 0.0f;
    float q_factor = 1.0f;
    float padding = 0.0f;
};

static_assert(sizeof(EqBandParams) == 32u, "EqBandParams must be exactly 32 bytes");
static_assert(alignof(EqBandParams) == 4u, "EqBandParams alignment must be 4 bytes");
static_assert(std::is_trivially_copyable_v<EqBandParams>, "EqBandParams must be trivially copyable");

struct DspParametersSnapshot {
    uint32_t magic = EQWIN_IPC_MAGIC;
    uint32_t version = EQWIN_IPC_VERSION;
    uint32_t bypass = 0u;
    uint32_t limiter_enabled = 1u;
    float preamp_db = 0.0f;
    float balance = 0.0f;
    float limiter_ceiling_db = -0.1f;
    uint32_t active_band_count = 0u;
    EqBandParams bands[EQWIN_MAX_BANDS]{};
};

static_assert(offsetof(DspParametersSnapshot, magic) == 0u);
static_assert(offsetof(DspParametersSnapshot, version) == 4u);
static_assert(offsetof(DspParametersSnapshot, bypass) == 8u);
static_assert(offsetof(DspParametersSnapshot, limiter_enabled) == 12u);
static_assert(offsetof(DspParametersSnapshot, preamp_db) == 16u);
static_assert(offsetof(DspParametersSnapshot, balance) == 20u);
static_assert(offsetof(DspParametersSnapshot, limiter_ceiling_db) == 24u);
static_assert(offsetof(DspParametersSnapshot, active_band_count) == 28u);
static_assert(offsetof(DspParametersSnapshot, bands) == 32u);
static_assert(sizeof(DspParametersSnapshot) == 32u + 32u * EQWIN_MAX_BANDS);
static_assert(std::is_trivially_copyable_v<DspParametersSnapshot>);

struct alignas(64) SeqlockBlock {
    std::atomic<uint64_t> sequence{0u};
    uint8_t sequence_padding[56]{};
    DspParametersSnapshot payload{};
    uint8_t trailing_padding[32]{};
};

static_assert(sizeof(std::atomic<uint64_t>) == 8u, "atomic<uint64_t> must be 8 bytes");
static_assert(std::atomic<uint64_t>::is_always_lock_free, "atomic<uint64_t> must be lock-free");
static_assert(alignof(SeqlockBlock) == 64u, "SeqlockBlock must be 64-byte aligned");
static_assert(offsetof(SeqlockBlock, sequence) == 0u);
static_assert(offsetof(SeqlockBlock, payload) == 64u);
static_assert(sizeof(SeqlockBlock) == 1152u, "SeqlockBlock must match Rust #[repr(C, align(64))] size");

struct alignas(64) TelemetryRingLayout {
    std::atomic<uint64_t> write_index{0u};
    uint8_t write_padding[56]{};
    std::atomic<uint64_t> read_index{0u};
    uint8_t read_padding[56]{};
    uint32_t sample_rate_hz = 48000u;
    uint32_t channel_count = 2u;
    float peak_left = 0.0f;
    float peak_right = 0.0f;
    uint8_t meta_padding[48]{};
    float samples[EQWIN_TELEMETRY_SAMPLES]{};
};

static_assert(alignof(TelemetryRingLayout) == 64u);
static_assert(offsetof(TelemetryRingLayout, write_index) == 0u);
static_assert(offsetof(TelemetryRingLayout, read_index) == 64u);
static_assert(offsetof(TelemetryRingLayout, sample_rate_hz) == 128u);
static_assert(offsetof(TelemetryRingLayout, samples) == 192u);
static_assert(sizeof(TelemetryRingLayout) == 192u + sizeof(float) * EQWIN_TELEMETRY_SAMPLES);

struct alignas(64) SharedMemoryLayout {
    SeqlockBlock parameters{};
    TelemetryRingLayout telemetry{};
};

static_assert(alignof(SharedMemoryLayout) == 64u);
static_assert(offsetof(SharedMemoryLayout, parameters) == 0u);
static_assert(offsetof(SharedMemoryLayout, telemetry) == sizeof(SeqlockBlock));
static_assert(sizeof(SharedMemoryLayout) == 9536u,
              "SharedMemoryLayout must be exactly 9536 bytes (SeqlockBlock + TelemetryRingLayout)");

} // namespace eqwin::ipc
