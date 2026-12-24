#pragma once

#include "eqwin/dsp/IAudioProcessor.hpp"
#include "eqwin/dsp/ParameterSmoother.hpp"

#include <cstddef>

namespace eqwin::dsp {

class GainStage final : public IAudioProcessor {
public:
    static constexpr double kDefaultSmoothMs = 10.0;

    GainStage() noexcept;

    void prepare(double sampleRate, size_t maxBlockSize, size_t channels) override;
    void reset() noexcept override;
    void processBlock(float* interleaved, size_t frameCount, size_t channels) noexcept override;
    void setEnabled(bool enabled) noexcept override;
    [[nodiscard]] bool isEnabled() const noexcept override;

    void setGainDb(double gainDb) noexcept;
    [[nodiscard]] double gainDb() const noexcept;
    [[nodiscard]] double currentLinearGain() const noexcept;

private:
    void updateTarget() noexcept;

    ParameterSmoother gainSmoother_{1.0};
    double gainDb_ = 0.0;
    double targetLinear_ = 1.0;
    bool enabled_ = true;
};

} // namespace eqwin::dsp
