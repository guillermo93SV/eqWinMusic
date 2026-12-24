#include "eqwin/dsp/AudioMath.hpp"
#include "eqwin/dsp/AudioProcessorChain.hpp"
#include "eqwin/dsp/BiquadCoefficients.hpp"
#include "eqwin/dsp/BiquadFilter.hpp"
#include "eqwin/dsp/DspEngine.hpp"
#include "eqwin/dsp/EqualizerRack.hpp"
#include "eqwin/dsp/GainStage.hpp"
#include "eqwin/dsp/ParameterSmoother.hpp"
#include "eqwin/dsp/ParametricEqBand.hpp"
#include "eqwin/dsp/SoftClipLimiter.hpp"
#include "eqwin/dsp/StereoBalanceStage.hpp"

#include <algorithm>
#include <cmath>
#include <cstddef>
#include <iostream>
#include <limits>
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

#define EXPECT_NEAR(a, b, tol)                                         \
    do {                                                               \
        if (std::abs(static_cast<double>(a) - static_cast<double>(b)) > static_cast<double>(tol)) { \
            std::cerr << "  actual=" << (a) << " expected=" << (b) << " tol=" << (tol) << "\n";     \
            reportFailure(#a " ~= " #b, __FILE__, __LINE__);           \
        }                                                              \
    } while (false)

constexpr double kSampleRate = 48000.0;

double measureSineGainDb(eqwin::dsp::BiquadFilter& filter, double frequencyHz, double sampleRate) {
    filter.reset();
    constexpr size_t kWarmup = 4096u;
    constexpr size_t kMeasure = 4096u;
    const double omega = eqwin::dsp::AudioMath::kTwoPi * frequencyHz / sampleRate;

    double inSqSum = 0.0;
    double outSqSum = 0.0;
    for (size_t n = 0u; n < kWarmup + kMeasure; ++n) {
        const double x = 0.5 * std::sin(omega * static_cast<double>(n));
        const double y = filter.processSample(x);
        if (n >= kWarmup) {
            inSqSum += x * x;
            outSqSum += y * y;
        }
    }

    const double rmsIn = std::sqrt(inSqSum / static_cast<double>(kMeasure));
    const double rmsOut = std::sqrt(outSqSum / static_cast<double>(kMeasure));
    return eqwin::dsp::AudioMath::linearToDb(rmsOut / rmsIn);
}

void testBiquadCoefficientsAllTypes() {
    using namespace eqwin::dsp;
    using eqwin::ipc::FilterType;

    // 1. Peaking boost & cut
    const auto peakBoost = BiquadCoefficients::calculate(FilterType::Peaking, kSampleRate, 1000.0, 6.0, 1.41);
    EXPECT_NEAR(peakBoost.magnitudeDbAt(1000.0, kSampleRate), 6.0, 0.02);
    EXPECT_NEAR(peakBoost.magnitudeDbAt(20.0, kSampleRate), 0.0, 0.05);
    EXPECT_NEAR(peakBoost.magnitudeDbAt(20000.0, kSampleRate), 0.0, 0.05);

    const auto peakCut = BiquadCoefficients::calculate(FilterType::Peaking, kSampleRate, 250.0, -9.0, 2.0);
    EXPECT_NEAR(peakCut.magnitudeDbAt(250.0, kSampleRate), -9.0, 0.02);

    // 2. Flat 0 dB peaking produces exact identity
    const auto flatPeak = BiquadCoefficients::calculate(FilterType::Peaking, kSampleRate, 1000.0, 0.0, 1.0);
    EXPECT_NEAR(flatPeak.b0, 1.0, 1e-12);
    EXPECT_NEAR(flatPeak.b1, 0.0, 1e-12);
    EXPECT_NEAR(flatPeak.b2, 0.0, 1e-12);
    EXPECT_NEAR(flatPeak.a1, 0.0, 1e-12);
    EXPECT_NEAR(flatPeak.a2, 0.0, 1e-12);

    // 3. Low Shelf +6 dB @ 100 Hz
    const auto lowShelf = BiquadCoefficients::calculate(FilterType::LowShelf, kSampleRate, 100.0, 6.0, 0.7071);
    EXPECT_NEAR(lowShelf.magnitudeDbAt(20.0, kSampleRate), 6.0, 0.15);
    EXPECT_NEAR(lowShelf.magnitudeDbAt(100.0, kSampleRate), 3.0, 0.1);
    EXPECT_NEAR(lowShelf.magnitudeDbAt(10000.0, kSampleRate), 0.0, 0.05);

    // 4. High Shelf -6 dB @ 8 kHz
    const auto highShelf = BiquadCoefficients::calculate(FilterType::HighShelf, kSampleRate, 8000.0, -6.0, 0.7071);
    EXPECT_NEAR(highShelf.magnitudeDbAt(20.0, kSampleRate), 0.0, 0.05);
    EXPECT_NEAR(highShelf.magnitudeDbAt(8000.0, kSampleRate), -3.0, 0.1);
    EXPECT_NEAR(highShelf.magnitudeDbAt(22000.0, kSampleRate), -6.0, 0.3);

    // 5. Low Pass & High Pass (Butterworth Q=0.7071 -> -3 dB at cutoff)
    const auto lp = BiquadCoefficients::calculate(FilterType::LowPass, kSampleRate, 1000.0, 0.0, 0.70710678);
    EXPECT_NEAR(lp.magnitudeDbAt(50.0, kSampleRate), 0.0, 0.05);
    EXPECT_NEAR(lp.magnitudeDbAt(1000.0, kSampleRate), -3.01, 0.05);
    EXPECT_TRUE(lp.magnitudeDbAt(10000.0, kSampleRate) < -35.0);

    const auto hp = BiquadCoefficients::calculate(FilterType::HighPass, kSampleRate, 1000.0, 0.0, 0.70710678);
    EXPECT_NEAR(hp.magnitudeDbAt(12000.0, kSampleRate), 0.0, 0.1);
    EXPECT_NEAR(hp.magnitudeDbAt(1000.0, kSampleRate), -3.01, 0.05);
    EXPECT_TRUE(hp.magnitudeDbAt(50.0, kSampleRate) < -35.0);

    // 6. Notch, BandPass, AllPass
    const auto notch = BiquadCoefficients::calculate(FilterType::Notch, kSampleRate, 1000.0, 0.0, 4.0);
    EXPECT_TRUE(notch.magnitudeDbAt(1000.0, kSampleRate) < -60.0);
    EXPECT_NEAR(notch.magnitudeDbAt(100.0, kSampleRate), 0.0, 0.1);

    const auto bp = BiquadCoefficients::calculate(FilterType::BandPass, kSampleRate, 1000.0, 0.0, 2.0);
    EXPECT_NEAR(bp.magnitudeDbAt(1000.0, kSampleRate), 0.0, 0.05);
    EXPECT_TRUE(bp.magnitudeDbAt(100.0, kSampleRate) < -15.0);

    const auto ap = BiquadCoefficients::calculate(FilterType::AllPass, kSampleRate, 1000.0, 0.0, 1.0);
    EXPECT_NEAR(ap.magnitudeDbAt(50.0, kSampleRate), 0.0, 1e-6);
    EXPECT_NEAR(ap.magnitudeDbAt(1000.0, kSampleRate), 0.0, 1e-6);
    EXPECT_NEAR(ap.magnitudeDbAt(15000.0, kSampleRate), 0.0, 1e-6);
}

void testBiquadFilterAccuracyAndSafety() {
    using namespace eqwin::dsp;
    using eqwin::ipc::FilterType;

    BiquadFilter filter;

    // Peaking +6 dB @ 1 kHz time-domain sine verification
    filter.setCoefficients(BiquadCoefficients::calculate(FilterType::Peaking, kSampleRate, 1000.0, 6.0, 1.41));
    EXPECT_NEAR(measureSineGainDb(filter, 1000.0, kSampleRate), 6.0, 0.05);
    EXPECT_NEAR(measureSineGainDb(filter, 100.0, kSampleRate), 0.0, 0.15);

    // Peaking -6 dB @ 1 kHz
    filter.setCoefficients(BiquadCoefficients::calculate(FilterType::Peaking, kSampleRate, 1000.0, -6.0, 1.41));
    EXPECT_NEAR(measureSineGainDb(filter, 1000.0, kSampleRate), -6.0, 0.05);

    // Flat 0 dB pass-through
    filter.setCoefficients(BiquadCoefficients::calculate(FilterType::Peaking, kSampleRate, 1000.0, 0.0, 1.0));
    filter.reset();
    for (int i = 0; i < 64; ++i) {
        const double x = std::sin(0.1 * static_cast<double>(i));
        EXPECT_NEAR(filter.processSample(x), x, 1e-12);
    }

    // NaN / Inf / Denormal safety
    filter.setCoefficients(BiquadCoefficients::calculate(FilterType::Peaking, kSampleRate, 1000.0, 6.0, 2.0));
    filter.reset();
    const double nanVal = std::numeric_limits<double>::quiet_NaN();
    const double infVal = std::numeric_limits<double>::infinity();
    EXPECT_TRUE(std::isfinite(filter.processSample(nanVal)));
    EXPECT_TRUE(std::isfinite(filter.processSample(infVal)));
    EXPECT_TRUE(std::isfinite(filter.processSample(1e-30)));
    EXPECT_NEAR(filter.processSample(1e-30), 0.0, 1e-15);

    // Filter still works cleanly after NaN injection
    const double recovered = filter.processSample(0.5);
    EXPECT_TRUE(std::isfinite(recovered));
    EXPECT_TRUE(std::abs(recovered) > 0.1);
}

void testParameterSmootherConvergence() {
    using namespace eqwin::dsp;

    ParameterSmoother smoother(0.0);
    smoother.prepare(kSampleRate, 10.0); // 10 ms -> 480 samples
    smoother.setTarget(1.0);

    double prev = smoother.current();
    double maxDelta = 0.0;
    for (int i = 0; i < 480; ++i) {
        const double val = smoother.next();
        EXPECT_TRUE(val >= prev);
        maxDelta = std::max(maxDelta, val - prev);
        prev = val;
    }

    // No single-sample jump (smooth anti-zipper trajectory)
    EXPECT_TRUE(maxDelta < 0.02);
    // >99% converged by 10 ms
    EXPECT_TRUE(smoother.current() > 0.99);

    // Converges fully and snaps to exact target
    for (int i = 0; i < 2000; ++i) {
        (void)smoother.next();
    }
    EXPECT_TRUE(!smoother.isSmoothing());
    EXPECT_NEAR(smoother.current(), 1.0, 1e-12);
}

void testGainAndStereoBalanceStages() {
    using namespace eqwin::dsp;

    GainStage gain;
    gain.prepare(kSampleRate, 256u, 2u);
    gain.setGainDb(6.0205999); // ~2.0x linear
    gain.reset();

    std::vector<float> buf(512u, 0.25f);
    gain.processBlock(buf.data(), 256u, 2u);
    EXPECT_NEAR(buf[510], 0.5f, 1e-4);
    EXPECT_NEAR(buf[511], 0.5f, 1e-4);

    // Disable returns to unity smoothly
    gain.setEnabled(false);
    std::vector<float> rampBuf(4096u, 0.5f);
    gain.processBlock(rampBuf.data(), 2048u, 2u);
    EXPECT_NEAR(rampBuf[4094], 0.5f, 1e-4);

    // Stereo balance attenuation-only check
    StereoBalanceStage balance;
    balance.prepare(kSampleRate, 256u, 2u);
    balance.setBalance(0.5); // Pan right -> Left attenuated to 0.5, Right stays 1.0
    balance.reset();

    std::vector<float> stereo(512u, 0.8f);
    balance.processBlock(stereo.data(), 256u, 2u);
    EXPECT_NEAR(stereo[510], 0.4f, 1e-5);
    EXPECT_NEAR(stereo[511], 0.8f, 1e-5);

    balance.setBalance(-1.0); // Full left -> Left 1.0, Right 0.0
    balance.reset();
    std::fill(stereo.begin(), stereo.end(), 0.8f);
    balance.processBlock(stereo.data(), 256u, 2u);
    EXPECT_NEAR(stereo[510], 0.8f, 1e-5);
    EXPECT_NEAR(stereo[511], 0.0f, 1e-5);
}

void testSoftClipLimiterCeiling() {
    using namespace eqwin::dsp;

    SoftClipLimiter limiter;
    limiter.prepare(kSampleRate, 256u, 2u);
    limiter.setCeilingDb(-0.1);
    limiter.reset();

    // Below threshold: transparent linear pass-through
    std::vector<float> quiet = {0.25f, -0.5f, 0.1f, -0.3f};
    std::vector<float> quietOrig = quiet;
    limiter.processBlock(quiet.data(), 2u, 2u);
    for (size_t i = 0u; i < quiet.size(); ++i) {
        EXPECT_NEAR(quiet[i], quietOrig[i], 1e-6);
    }

    // Extreme overload: strictly enforces ceiling
    const float defaultCeiling = limiter.ceilingLinear();
    std::vector<float> loud(2048u);
    for (size_t i = 0u; i < loud.size(); ++i) {
        loud[i] = 8.0f * std::sin(0.05f * static_cast<float>(i));
    }
    limiter.processBlock(loud.data(), 1024u, 2u);
    for (float s : loud) {
        EXPECT_TRUE(std::isfinite(s));
        EXPECT_TRUE(std::abs(s) <= defaultCeiling + 1e-6f);
    }

    // Custom -3.0 dBFS ceiling
    limiter.setCeilingDb(-3.0);
    limiter.reset();
    const float customCeiling = limiter.ceilingLinear();
    std::vector<float> hot = {5.0f, -5.0f, 20.0f, -20.0f};
    limiter.processBlock(hot.data(), 2u, 2u);
    for (float s : hot) {
        EXPECT_TRUE(std::abs(s) <= customCeiling + 1e-6f);
    }
    EXPECT_NEAR(hot[0], -hot[1], 1e-6); // Odd symmetry
}

void testParametricBandChannelMask() {
    using namespace eqwin::dsp;
    using namespace eqwin::ipc;

    ParametricEqBand band;
    band.prepare(kSampleRate, 2u);

    EqBandParams params{};
    params.filter_type = static_cast<uint32_t>(FilterType::Peaking);
    params.channel_mask = static_cast<uint32_t>(ChannelMask::Left);
    params.enabled = 1u;
    params.frequency_hz = 1000.0f;
    params.gain_db = 6.0f;
    params.q_factor = 1.41f;
    band.setParameters(params);
    band.reset();

    constexpr size_t kFrames = 8192u;
    std::vector<float> stereo(kFrames * 2u);
    const double omega = AudioMath::kTwoPi * 1000.0 / kSampleRate;
    for (size_t n = 0u; n < kFrames; ++n) {
        const float s = 0.25f * static_cast<float>(std::sin(omega * static_cast<double>(n)));
        stereo[2u * n] = s;
        stereo[2u * n + 1u] = s;
    }

    band.processBlock(stereo.data(), kFrames, 2u);

    double sqL = 0.0;
    double sqR = 0.0;
    for (size_t n = 4096u; n < kFrames; ++n) {
        sqL += static_cast<double>(stereo[2u * n]) * static_cast<double>(stereo[2u * n]);
        sqR += static_cast<double>(stereo[2u * n + 1u]) * static_cast<double>(stereo[2u * n + 1u]);
    }
    const double gainDiffDb = AudioMath::linearToDb(std::sqrt(sqL / sqR));
    EXPECT_NEAR(gainDiffDb, 6.0, 0.1);
}

void testAudioProcessorChainCrossfadeBypass() {
    using namespace eqwin::dsp;

    GainStage gain;
    gain.setGainDb(6.0205999); // ~2.0x

    AudioProcessorChain chain;
    EXPECT_TRUE(chain.addProcessor(&gain));
    chain.prepare(kSampleRate, 512u, 2u);
    chain.reset();

    // Process steady active block -> output ~ 1.0
    std::vector<float> block1(128u, 0.5f);
    chain.processBlock(block1.data(), 64u, 2u);
    EXPECT_NEAR(block1[126], 1.0f, 1e-4);

    // Toggle bypass -> smooth transition from 1.0 down to 0.5 without clicks
    chain.setEnabled(false);
    std::vector<float> transition(4096u, 0.5f);
    chain.processBlock(transition.data(), 2048u, 2u);

    float prev = 1.0f;
    float maxJump = 0.0f;
    for (size_t frame = 0u; frame < 2048u; ++frame) {
        const float sample = transition[frame * 2u];
        maxJump = std::max(maxJump, std::abs(sample - prev));
        prev = sample;
    }

    EXPECT_TRUE(maxJump < 0.02f);
    EXPECT_NEAR(transition[4094], 0.5f, 1e-4); // Fully dry after settling
}

void testDspEngineSnapshotAndBypass() {
    using namespace eqwin::dsp;
    using namespace eqwin::ipc;

    DspEngine engine;
    engine.prepare(kSampleRate, 512u, 2u);

    // Reject corrupted magic
    DspParametersSnapshot bad{};
    bad.magic = 0x12345678u;
    EXPECT_TRUE(!engine.applySnapshot(bad));

    // Apply valid multi-band snapshot
    DspParametersSnapshot snap{};
    snap.bypass = 0u;
    snap.limiter_enabled = 1u;
    snap.preamp_db = 3.0f;
    snap.balance = 0.0f;
    snap.limiter_ceiling_db = -0.5f;
    snap.active_band_count = 2u;

    snap.bands[0].filter_type = static_cast<uint32_t>(FilterType::LowShelf);
    snap.bands[0].channel_mask = static_cast<uint32_t>(ChannelMask::Both);
    snap.bands[0].enabled = 1u;
    snap.bands[0].frequency_hz = 100.0f;
    snap.bands[0].gain_db = 4.0f;
    snap.bands[0].q_factor = 0.7071f;

    snap.bands[1].filter_type = static_cast<uint32_t>(FilterType::Peaking);
    snap.bands[1].channel_mask = static_cast<uint32_t>(ChannelMask::Both);
    snap.bands[1].enabled = 1u;
    snap.bands[1].frequency_hz = 1000.0f;
    snap.bands[1].gain_db = -3.0f;
    snap.bands[1].q_factor = 1.41f;

    EXPECT_TRUE(engine.applySnapshot(snap));
    engine.reset();

    // Verify predicted combined curve (preamp +3 dB + peaking -3 dB @ 1 kHz ~= 0 dB)
    EXPECT_NEAR(engine.frequencyResponseDbAt(1000.0), 0.0, 0.1);
    // Low freq: preamp +3 dB + low shelf +4 dB ~= +7 dB
    EXPECT_NEAR(engine.frequencyResponseDbAt(20.0), 7.0, 0.2);

    // Process hot low-frequency signal -> limiter strictly caps at -0.5 dBFS
    const float ceiling = engine.limiter().ceilingLinear();
    std::vector<float> audio(2048u);
    const double omega = AudioMath::kTwoPi * 40.0 / kSampleRate;
    for (size_t n = 0u; n < 1024u; ++n) {
        const float s = 0.9f * static_cast<float>(std::sin(omega * static_cast<double>(n)));
        audio[2u * n] = s;
        audio[2u * n + 1u] = s;
    }
    engine.processBlock(audio.data(), 1024u, 2u);
    for (float s : audio) {
        EXPECT_TRUE(std::isfinite(s));
        EXPECT_TRUE(std::abs(s) <= ceiling + 1e-6f);
    }

    // Global bypass restores dry signal cleanly
    snap.bypass = 1u;
    EXPECT_TRUE(engine.applySnapshot(snap));
    EXPECT_TRUE(engine.isBypassed());
    EXPECT_NEAR(engine.frequencyResponseDbAt(20.0), 0.0, 1e-9);
    engine.reset();

    std::vector<float> dry = {0.3f, -0.4f, 0.2f, -0.1f};
    std::vector<float> dryExpected = dry;
    engine.processBlock(dry.data(), 2u, 2u);
    for (size_t i = 0u; i < dry.size(); ++i) {
        EXPECT_NEAR(dry[i], dryExpected[i], 1e-6);
    }
}

} // namespace

int main() {
    testBiquadCoefficientsAllTypes();
    testBiquadFilterAccuracyAndSafety();
    testParameterSmootherConvergence();
    testGainAndStereoBalanceStages();
    testSoftClipLimiterCeiling();
    testParametricBandChannelMask();
    testAudioProcessorChainCrossfadeBypass();
    testDspEngineSnapshotAndBypass();

    if (gFailureCount == 0) {
        std::cout << "[PASS] All eqwin-dsp tests passed.\n";
        return 0;
    }

    std::cerr << "[FAIL] eqwin-dsp tests finished with " << gFailureCount << " failure(s).\n";
    return 1;
}
