#pragma once

#include "eqwin/dsp/AudioProcessorChain.hpp"
#include "eqwin/dsp/EqualizerRack.hpp"
#include "eqwin/dsp/GainStage.hpp"
#include "eqwin/dsp/SoftClipLimiter.hpp"
#include "eqwin/dsp/StereoBalanceStage.hpp"
#include "eqwin/ipc/IpcContract.hpp"

#include <cstddef>

namespace eqwin::dsp {

class DspEngine {
public:
    DspEngine() noexcept;

    void prepare(double sampleRate, size_t maxBlockSize, size_t channels);
    void reset() noexcept;

    bool applySnapshot(const ipc::DspParametersSnapshot& snapshot) noexcept;
    void processBlock(float* interleaved, size_t frameCount, size_t channels) noexcept;

    [[nodiscard]] bool isBypassed() const noexcept;
    [[nodiscard]] double frequencyResponseDbAt(double frequencyHz) const noexcept;

    [[nodiscard]] const GainStage& gainStage() const noexcept { return gainStage_; }
    [[nodiscard]] const EqualizerRack& equalizerRack() const noexcept { return equalizerRack_; }
    [[nodiscard]] const StereoBalanceStage& balanceStage() const noexcept { return balanceStage_; }
    [[nodiscard]] const SoftClipLimiter& limiter() const noexcept { return limiter_; }
    [[nodiscard]] const AudioProcessorChain& chain() const noexcept { return chain_; }

private:
    GainStage gainStage_{};
    EqualizerRack equalizerRack_{};
    StereoBalanceStage balanceStage_{};
    SoftClipLimiter limiter_{};
    AudioProcessorChain chain_{};
};

} // namespace eqwin::dsp
