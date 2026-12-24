#pragma once

#include "eqwin/dsp/IAudioProcessor.hpp"
#include "eqwin/dsp/ParameterSmoother.hpp"

#include <cstddef>

namespace eqwin::dsp {

class SoftClipLimiter final : public IAudioProcessor {
public:
    static constexpr double kDefaultCeilingDb = -0.1;
    static constexpr double kDefaultKneeDb = 0.4;
    static constexpr double kMinCeilingDb = -24.0;
    static constexpr double kMaxCeilingDb = 0.0;
    static constexpr double kDefaultSmoothMs = 10.0;

    SoftClipLimiter() noexcept;

    void prepare(double sampleRate, size_t maxBlockSize, size_t channels) override;
    void reset() noexcept override;
    void processBlock(float* interleaved, size_t frameCount, size_t channels) noexcept override;
    void setEnabled(bool enabled) noexcept override;
    [[nodiscard]] bool isEnabled() const noexcept override;

    void setCeilingDb(double ceilingDb) noexcept;
    [[nodiscard]] double ceilingDb() const noexcept;
    [[nodiscard]] float ceilingLinear() const noexcept;

private:
    [[nodiscard]] static double shapeSample(double sample, double ceiling, double threshold) noexcept;

    ParameterSmoother ceilingSmoother_;
    double ceilingDb_ = kDefaultCeilingDb;
    double kneeLinearRatio_ = 1.0;
    bool enabled_ = true;
};

} // namespace eqwin::dsp
