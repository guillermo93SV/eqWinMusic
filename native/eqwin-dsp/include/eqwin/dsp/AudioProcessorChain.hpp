#pragma once

#include "eqwin/dsp/IAudioProcessor.hpp"
#include "eqwin/dsp/ParameterSmoother.hpp"

#include <array>
#include <cstddef>

namespace eqwin::dsp {

class AudioProcessorChain final : public IAudioProcessor {
public:
    static constexpr size_t kMaxProcessors = 16u;
    static constexpr size_t kMaxChannels = 8u;
    static constexpr size_t kCrossfadeChunkFrames = 64u;
    static constexpr double kBypassCrossfadeMs = 8.0;

    AudioProcessorChain() noexcept = default;

    [[nodiscard]] bool addProcessor(IAudioProcessor* processor) noexcept;
    void clearProcessors() noexcept;
    [[nodiscard]] size_t processorCount() const noexcept;

    void prepare(double sampleRate, size_t maxBlockSize, size_t channels) override;
    void reset() noexcept override;
    void processBlock(float* interleaved, size_t frameCount, size_t channels) noexcept override;
    void setEnabled(bool enabled) noexcept override;
    [[nodiscard]] bool isEnabled() const noexcept override;

private:
    void processActiveChain(float* interleaved, size_t frameCount, size_t channels) noexcept;
    void processCrossfade(float* interleaved, size_t frameCount, size_t channels) noexcept;

    std::array<IAudioProcessor*, kMaxProcessors> processors_{};
    std::array<float, kCrossfadeChunkFrames * kMaxChannels> dryBuffer_{};
    ParameterSmoother wetMixSmoother_{1.0};
    size_t count_ = 0u;
    bool enabled_ = true;
};

} // namespace eqwin::dsp
