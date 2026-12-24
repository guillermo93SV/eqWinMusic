#include "eqwin/apo/ApoGuidConfig.hpp"
#include "eqwin/apo/ApoSessionPipeline.hpp"
#include "eqwin/dsp/AudioMath.hpp"
#include "eqwin/ipc/IpcContract.hpp"
#include "eqwin/ipc/SeqlockParameterChannel.hpp"
#include "eqwin/ipc/SpscTelemetryRingBuffer.hpp"

#include <cmath>
#include <cstddef>
#include <iostream>
#include <vector>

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
            std::cerr << "  actual=" << (a) << " expected=" << (b) << " tol=" << (tol) << "\n";     \
            reportFailure(#a " ~= " #b, __FILE__, __LINE__);           \
        }                                                              \
    } while (false)

constexpr double kSampleRate = 48000.0;

void testUnpreparedPassthroughFallback() {
    eqwin::apo::ApoSessionPipeline pipeline;
    EXPECT_TRUE(!pipeline.isPrepared());

    const float input[4] = {0.25f, -0.5f, 0.75f, -0.1f};
    float output[4]{};
    pipeline.process(input, output, 2u, 2u);

    for (size_t i = 0u; i < 4u; ++i) {
        EXPECT_NEAR(output[i], input[i], 1e-6);
    }
}

void testEndToEndSeqlockDspAndTelemetry() {
    using namespace eqwin::apo;
    using namespace eqwin::dsp;
    using namespace eqwin::ipc;

    SharedMemoryLayout layout{};
    SeqlockParameterChannel writer(&layout.parameters);
    SpscTelemetryRingBuffer reader(&layout.telemetry);

    DspParametersSnapshot snap{};
    snap.bypass = 0u;
    snap.limiter_enabled = 1u;
    snap.preamp_db = 0.0f;
    snap.balance = 0.0f;
    snap.limiter_ceiling_db = -0.1f;
    snap.active_band_count = 1u;
    snap.bands[0].filter_type = static_cast<uint32_t>(FilterType::Peaking);
    snap.bands[0].channel_mask = static_cast<uint32_t>(ChannelMask::Both);
    snap.bands[0].enabled = 1u;
    snap.bands[0].frequency_hz = 1000.0f;
    snap.bands[0].gain_db = 6.0f;
    snap.bands[0].q_factor = 1.41f;
    writer.write(snap);

    ApoSessionPipeline pipeline;
    pipeline.attachExternalLayout(&layout);
    pipeline.prepare(kSampleRate, 512u, 2u);

    EXPECT_TRUE(pipeline.isPrepared());
    EXPECT_TRUE(pipeline.isSharedMemoryConnected());
    EXPECT_EQ(pipeline.lastAppliedSequence(), 2u);
    EXPECT_EQ(reader.sampleRateHz(), 48000u);
    EXPECT_EQ(reader.channelCount(), 2u);

    // Process 1 kHz stereo sine wave across multiple blocks and measure steady-state EQ boost.
    constexpr size_t kBlockFrames = 256u;
    constexpr size_t kBlocks = 32u;
    const double omega = AudioMath::kTwoPi * 1000.0 / kSampleRate;

    std::vector<float> input(kBlockFrames * 2u);
    std::vector<float> output(kBlockFrames * 2u);
    double inSq = 0.0;
    double outSq = 0.0;
    size_t telemetryPoppedTotal = 0u;
    std::vector<float> telemetryScratch(kBlockFrames);

    for (size_t blk = 0u; blk < kBlocks; ++blk) {
        for (size_t n = 0u; n < kBlockFrames; ++n) {
            const size_t idx = blk * kBlockFrames + n;
            const float s = 0.25f * static_cast<float>(std::sin(omega * static_cast<double>(idx)));
            input[2u * n] = s;
            input[2u * n + 1u] = s;
        }

        pipeline.process(input.data(), output.data(), kBlockFrames, 2u);

        if (blk >= 16u) {
            for (size_t n = 0u; n < kBlockFrames; ++n) {
                inSq += static_cast<double>(input[2u * n]) * static_cast<double>(input[2u * n]);
                outSq += static_cast<double>(output[2u * n]) * static_cast<double>(output[2u * n]);
            }
        }

        telemetryPoppedTotal += reader.popSamples(telemetryScratch.data(), telemetryScratch.size());
    }

    const double measuredGainDb = AudioMath::linearToDb(std::sqrt(outSq / inSq));
    EXPECT_NEAR(measuredGainDb, 6.0, 0.15);
    EXPECT_EQ(telemetryPoppedTotal, kBlockFrames * kBlocks);
    EXPECT_TRUE(reader.peakLeft() > 0.45f);
    EXPECT_TRUE(reader.peakRight() > 0.45f);

    // Live update: toggle bypass via seqlock and verify sequence updates on next process().
    snap.bypass = 1u;
    writer.write(snap);
    for (size_t blk = 0u; blk < 16u; ++blk) {
        pipeline.process(input.data(), output.data(), kBlockFrames, 2u);
    }
    EXPECT_EQ(pipeline.lastAppliedSequence(), 4u);
    EXPECT_TRUE(pipeline.engine().isBypassed());

    // After bypass settles, output matches input dry signal.
    pipeline.process(input.data(), output.data(), kBlockFrames, 2u);
    for (size_t i = 0u; i < input.size(); ++i) {
        EXPECT_NEAR(output[i], input[i], 1e-4);
    }
}

} // namespace

int main() {
    testUnpreparedPassthroughFallback();
    testEndToEndSeqlockDspAndTelemetry();

    if (gFailureCount == 0) {
        std::cout << "[PASS] All eqwin-apo pipeline tests passed.\n";
        return 0;
    }

    std::cerr << "[FAIL] eqwin-apo pipeline tests finished with " << gFailureCount << " failure(s).\n";
    return 1;
}
