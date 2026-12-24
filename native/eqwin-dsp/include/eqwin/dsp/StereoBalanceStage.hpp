#pragma once

#include "eqwin/dsp/IAudioProcessor.hpp"
#include "eqwin/dsp/ParameterSmoother.hpp"

#include <cstddef>

namespace eqwin::dsp {

class StereoBalanceStage final : public IAudioProcessor {
public:
    static constexpr double kDefaultSmoothMs = 10.0;

    StereoBalanceStage() noexcept;

    void prepare(double sampleRate, size_t maxBlockSize, size_t channels) override;
    void reset() noexcept override;
    void processBlock(float* interleaved, size_t frameCount, size_t channels) noexcept override;
    void setEnabled(bool enabled) noexcept override;
    [[nodiscard]] bool isEnabled() const noexcept override;

    void setBalance(double balance) noexcept;
    [[nodiscard]] double balance() const noexcept;

private:
    void updateTargets() noexcept;

    ParameterSmoother leftGainSmoother_{1.0};
    ParameterSmoother rightGainSmoother_{1.0};
    double balance_ = 0.0;
    bool enabled_ = true;
};

} // namespace eqwin::dsp
