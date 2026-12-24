#include "eqwin/ipc/IpcContract.hpp"
#include "eqwin/ipc/SeqlockParameterChannel.hpp"
#include "eqwin/ipc/SharedMemoryRegion.hpp"
#include "eqwin/ipc/SpscTelemetryRingBuffer.hpp"

#include <atomic>
#include <cmath>
#include <cstdint>
#include <iostream>
#include <limits>
#include <string>
#include <thread>
#include <vector>

#ifdef _WIN32
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#include <windows.h>
#endif

namespace {

int gFailureCount = 0;

void reportFailure(const char* expr, const char* file, int line) {
    std::cerr << "[FAIL] " << file << ":" << line << " -> " << expr << "\n";
    ++gFailureCount;
}

#define EXPECT_TRUE(cond)                                              \
    do {                                                               \
        if (!(cond)) {                                                 \
            reportFailure(#cond, __FILE__, __LINE__);                  \
        }                                                              \
    } while (false)

#define EXPECT_EQ(a, b)                                                \
    do {                                                               \
        if (!((a) == (b))) {                                           \
            reportFailure(#a " == " #b, __FILE__, __LINE__);           \
        }                                                              \
    } while (false)

#define EXPECT_NEAR(a, b, tol)                                         \
    do {                                                               \
        if (std::abs(static_cast<double>(a) - static_cast<double>(b)) > static_cast<double>(tol)) { \
            reportFailure(#a " ~= " #b, __FILE__, __LINE__);           \
        }                                                              \
    } while (false)

void testBinaryLayoutContract() {
    using namespace eqwin::ipc;
    EXPECT_EQ(EQWIN_IPC_MAGIC, 0x4551574Eu);
    EXPECT_EQ(EQWIN_IPC_VERSION, 1u);
    EXPECT_EQ(EQWIN_MAX_BANDS, 32u);
    EXPECT_EQ(EQWIN_TELEMETRY_SAMPLES, 2048u);

    EXPECT_EQ(sizeof(EqBandParams), 32u);
    EXPECT_EQ(sizeof(DspParametersSnapshot), 1056u);
    EXPECT_EQ(sizeof(SeqlockBlock), 1152u);
    EXPECT_EQ(alignof(SeqlockBlock), 64u);
    EXPECT_EQ(offsetof(SeqlockBlock, payload), 64u);
}

void testSeqlockRoundtripAndValidation() {
    using namespace eqwin::ipc;

    SeqlockBlock block{};
    SeqlockParameterChannel channel(&block);
    EXPECT_TRUE(channel.isValid());

    channel.initializeDefaults();
    EXPECT_EQ(channel.currentSequence(), 2u);

    DspParametersSnapshot written{};
    written.bypass = 0u;
    written.limiter_enabled = 1u;
    written.preamp_db = 4.5f;
    written.balance = -0.35f;
    written.limiter_ceiling_db = -0.5f;
    written.active_band_count = 2u;
    written.bands[0].filter_type = static_cast<uint32_t>(FilterType::LowShelf);
    written.bands[0].channel_mask = static_cast<uint32_t>(ChannelMask::Both);
    written.bands[0].enabled = 1u;
    written.bands[0].frequency_hz = 100.0f;
    written.bands[0].gain_db = 3.5f;
    written.bands[0].q_factor = 0.707f;
    written.bands[1].filter_type = static_cast<uint32_t>(FilterType::Peaking);
    written.bands[1].channel_mask = static_cast<uint32_t>(ChannelMask::Left);
    written.bands[1].enabled = 1u;
    written.bands[1].frequency_hz = 1000.0f;
    written.bands[1].gain_db = -2.0f;
    written.bands[1].q_factor = 1.41f;

    channel.write(written);
    EXPECT_EQ(channel.currentSequence(), 4u);

    DspParametersSnapshot readBack{};
    uint64_t seq = 0u;
    EXPECT_TRUE(channel.tryRead(readBack, &seq));
    EXPECT_EQ(seq, 4u);
    EXPECT_NEAR(readBack.preamp_db, 4.5f, 1e-6);
    EXPECT_NEAR(readBack.balance, -0.35f, 1e-6);
    EXPECT_NEAR(readBack.limiter_ceiling_db, -0.5f, 1e-6);
    EXPECT_EQ(readBack.active_band_count, 2u);
    EXPECT_NEAR(readBack.bands[0].frequency_hz, 100.0f, 1e-6);
    EXPECT_NEAR(readBack.bands[1].gain_db, -2.0f, 1e-6);

    // Oversized band count is clamped safely by writer.
    written.active_band_count = 999u;
    channel.write(written);
    EXPECT_TRUE(channel.tryRead(readBack));
    EXPECT_EQ(readBack.active_band_count, EQWIN_MAX_BANDS);

    // Corrupted magic is rejected by reader.
    block.payload.magic = 0xDEADBEEFu;
    EXPECT_TRUE(!channel.tryRead(readBack));
}

void testSeqlockOddSequenceSkipsWithoutBlocking() {
    using namespace eqwin::ipc;

    SeqlockBlock block{};
    SeqlockParameterChannel channel(&block);
    channel.initializeDefaults();

    // Simulate writer mid-update (odd sequence number).
    block.sequence.store(3u, std::memory_order_release);

    DspParametersSnapshot snapshot{};
    EXPECT_TRUE(!channel.tryRead(snapshot, nullptr, 4u));
}

void testSeqlockMultithreadedConsistency() {
    using namespace eqwin::ipc;

    SeqlockBlock block{};
    SeqlockParameterChannel channel(&block);
    channel.initializeDefaults();

    constexpr int kIterations = 15000;
    std::atomic<bool> writerDone{false};
    std::atomic<int> tornReads{0};
    std::atomic<int> successfulReads{0};

    std::thread writer([&]() {
        for (int i = 1; i <= kIterations; ++i) {
            DspParametersSnapshot snap{};
            snap.preamp_db = static_cast<float>(i);
            snap.balance = static_cast<float>(i) * 0.00001f;
            snap.active_band_count = 1u;
            snap.bands[0].enabled = 1u;
            snap.bands[0].frequency_hz = 100.0f + static_cast<float>(i);
            snap.bands[0].gain_db = static_cast<float>(i) * -0.001f;
            channel.write(snap);
        }
        writerDone.store(true, std::memory_order_release);
    });

    std::thread reader([&]() {
        DspParametersSnapshot snap{};
        while (!writerDone.load(std::memory_order_acquire)) {
            if (channel.tryRead(snap, nullptr, 4u)) {
                successfulReads.fetch_add(1, std::memory_order_relaxed);
                if (snap.active_band_count == 1u) {
                    const float expectedFreq = 100.0f + snap.preamp_db;
                    const float expectedGain = snap.preamp_db * -0.001f;
                    if (std::abs(snap.bands[0].frequency_hz - expectedFreq) > 1e-4f ||
                        std::abs(snap.bands[0].gain_db - expectedGain) > 1e-4f) {
                        tornReads.fetch_add(1, std::memory_order_relaxed);
                    }
                }
            }
        }
    });

    writer.join();
    reader.join();

    EXPECT_EQ(tornReads.load(), 0);
    EXPECT_TRUE(successfulReads.load() > 0);
}

void testSpscRingBufferWraparoundAndCapacity() {
    using namespace eqwin::ipc;

    TelemetryRingLayout layout{};
    SpscTelemetryRingBuffer ring(&layout);
    EXPECT_TRUE(ring.isValid());
    ring.reset();

    EXPECT_EQ(ring.availableToRead(), 0u);
    EXPECT_EQ(ring.availableToWrite(), SpscTelemetryRingBuffer::kCapacity);

    std::vector<float> batch1(1500u);
    for (size_t i = 0u; i < batch1.size(); ++i) {
        batch1[i] = static_cast<float>(i);
    }

    EXPECT_EQ(ring.pushSamples(batch1.data(), batch1.size()), 1500u);
    EXPECT_EQ(ring.availableToRead(), 1500u);
    EXPECT_EQ(ring.availableToWrite(), 548u);

    std::vector<float> out1(1000u);
    EXPECT_EQ(ring.popSamples(out1.data(), out1.size()), 1000u);
    for (size_t i = 0u; i < out1.size(); ++i) {
        EXPECT_NEAR(out1[i], static_cast<float>(i), 1e-6);
    }
    EXPECT_EQ(ring.availableToRead(), 500u);

    // Push across wraparound boundary (1500 -> 2048 -> wraps to 0 -> 1000).
    std::vector<float> batch2(1600u);
    for (size_t i = 0u; i < batch2.size(); ++i) {
        batch2[i] = 10000.0f + static_cast<float>(i);
    }
    const size_t pushed2 = ring.pushSamples(batch2.data(), batch2.size());
    EXPECT_EQ(pushed2, 1548u); // Remaining free space = 2048 - 500
    EXPECT_EQ(ring.availableToWrite(), 0u);

    // Overflow push returns 0.
    const float extra = 42.0f;
    EXPECT_EQ(ring.pushSamples(&extra, 1u), 0u);

    // Drain remaining 500 from batch1 + 1548 from batch2.
    std::vector<float> drain(2048u);
    EXPECT_EQ(ring.popSamples(drain.data(), drain.size()), 2048u);
    for (size_t i = 0u; i < 500u; ++i) {
        EXPECT_NEAR(drain[i], static_cast<float>(1000u + i), 1e-6);
    }
    for (size_t i = 0u; i < 1548u; ++i) {
        EXPECT_NEAR(drain[500u + i], 10000.0f + static_cast<float>(i), 1e-6);
    }
    EXPECT_EQ(ring.availableToRead(), 0u);
}

void testSpscInterleavedMonoAndPeaks() {
    using namespace eqwin::ipc;

    TelemetryRingLayout layout{};
    SpscTelemetryRingBuffer ring(&layout);
    ring.reset();
    ring.setStreamMetadata(48000u, 2u);

    const float nanVal = std::numeric_limits<float>::quiet_NaN();
    const float stereo[8] = {
        0.2f, 0.6f,
        -0.8f, 0.4f,
        nanVal, 0.5f,
        0.1f, -0.9f,
    };

    EXPECT_EQ(ring.pushInterleavedAsMono(stereo, 4u, 2u), 4u);
    EXPECT_EQ(ring.sampleRateHz(), 48000u);
    EXPECT_EQ(ring.channelCount(), 2u);
    EXPECT_NEAR(ring.peakLeft(), 0.8f, 1e-6);
    EXPECT_NEAR(ring.peakRight(), 0.9f, 1e-6);

    float monoOut[4]{};
    EXPECT_EQ(ring.popSamples(monoOut, 4u), 4u);
    EXPECT_NEAR(monoOut[0], 0.4f, 1e-6);
    EXPECT_NEAR(monoOut[1], -0.2f, 1e-6);
    EXPECT_NEAR(monoOut[2], 0.25f, 1e-6); // NaN sanitized to 0.0 -> (0 + 0.5) / 2
    EXPECT_NEAR(monoOut[3], -0.4f, 1e-6);
}

void testSharedMemoryRegionWin32() {
#ifdef _WIN32
    using namespace eqwin::ipc;

    const std::wstring name =
        L"Local\\eqWinMusicIpcUnitTest_" + std::to_wstring(GetCurrentProcessId());

    SharedMemoryRegion writerRegion;
    EXPECT_TRUE(writerRegion.createOrOpen(name, sizeof(SharedMemoryLayout), nullptr));
    EXPECT_TRUE(writerRegion.isOpen());

    auto* writerLayout = writerRegion.as<SharedMemoryLayout>();
    EXPECT_TRUE(writerLayout != nullptr);
    new (writerLayout) SharedMemoryLayout{};

    SeqlockParameterChannel writerChannel(&writerLayout->parameters);
    DspParametersSnapshot snap{};
    snap.preamp_db = 6.0f;
    snap.balance = 0.25f;
    writerChannel.write(snap);

    SharedMemoryRegion readerRegion;
    EXPECT_TRUE(readerRegion.openExisting(name, sizeof(SharedMemoryLayout), true));
    EXPECT_TRUE(readerRegion.isOpen());

    // Test move semantics.
    SharedMemoryRegion movedReader = std::move(readerRegion);
    EXPECT_TRUE(!readerRegion.isOpen());
    EXPECT_TRUE(movedReader.isOpen());

    auto* readerLayout = const_cast<SharedMemoryLayout*>(movedReader.as<const SharedMemoryLayout>());
    EXPECT_TRUE(readerLayout != nullptr);

    SeqlockParameterChannel readerChannel(&readerLayout->parameters);
    DspParametersSnapshot readBack{};
    EXPECT_TRUE(readerChannel.tryRead(readBack));
    EXPECT_NEAR(readBack.preamp_db, 6.0f, 1e-6);
    EXPECT_NEAR(readBack.balance, 0.25f, 1e-6);
#endif
}

} // namespace

int main() {
    testBinaryLayoutContract();
    testSeqlockRoundtripAndValidation();
    testSeqlockOddSequenceSkipsWithoutBlocking();
    testSeqlockMultithreadedConsistency();
    testSpscRingBufferWraparoundAndCapacity();
    testSpscInterleavedMonoAndPeaks();
    testSharedMemoryRegionWin32();

    if (gFailureCount == 0) {
        std::cout << "[PASS] All eqwin-ipc tests passed.\n";
        return 0;
    }

    std::cerr << "[FAIL] eqwin-ipc tests finished with " << gFailureCount << " failure(s).\n";
    return 1;
}
