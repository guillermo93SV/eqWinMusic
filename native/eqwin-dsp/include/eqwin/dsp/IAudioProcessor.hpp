#pragma once

#include <cstddef>

namespace eqwin::dsp {

class IAudioProcessor {
public:
    virtual ~IAudioProcessor() = default;

    virtual void prepare(double sampleRate, size_t maxBlockSize, size_t channels) = 0;
    virtual void reset() noexcept = 0;
    virtual void processBlock(float* interleaved, size_t frameCount, size_t channels) noexcept = 0;
    virtual void setEnabled(bool enabled) noexcept = 0;
    [[nodiscard]] virtual bool isEnabled() const noexcept = 0;
};

} // namespace eqwin::dsp
