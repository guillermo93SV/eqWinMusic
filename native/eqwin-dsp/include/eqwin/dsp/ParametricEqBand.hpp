#pragma once

#include "eqwin/dsp/BiquadCoefficients.hpp"
#include "eqwin/dsp/BiquadFilter.hpp"
#include "eqwin/dsp/ParameterSmoother.hpp"
#include "eqwin/ipc/IpcContract.hpp"

#include <array>
#include <cstddef>

namespace eqwin::dsp {

class ParametricEqBand {
public:
    static constexpr size_t kMaxChannels = 8u;
    static constexpr double kBypassSmoothMs = 8.0;
    static constexpr double kCoeffSmoothMs = 8.0;

    ParametricEqBand() noexcept = default;

    void prepare(double sampleRate, size_t channels) noexcept;
    void reset() noexcept;

    void setParameters(const ipc::EqBandParams& params) noexcept;
    void processBlock(float* interleaved, size_t frameCount, size_t channels) noexcept;

    [[nodiscard]] bool isActive() const noexcept;
    [[nodiscard]] double magnitudeAt(double frequencyHz) const noexcept;
    [[nodiscard]] const ipc::EqBandParams& parameters() const noexcept;

private:
    [[nodiscard]] bool appliesToChannel(size_t channelIndex) const noexcept;
    void advanceCoefficients() noexcept;
    void applyCoefficientsToFilters() noexcept;
    [[nodiscard]] bool areCoefficientsSettled() const noexcept;

    std::array<BiquadFilter, kMaxChannels> filters_{};
    ipc::EqBandParams params_{};
    BiquadCoefficients currentCoeffs_ = BiquadCoefficients::identity();
    BiquadCoefficients targetCoeffs_ = BiquadCoefficients::identity();
    ParameterSmoother wetMixSmoother_{0.0};
    double sampleRate_ = 48000.0;
    double coeffSmoothAlpha_ = 1.0;
    size_t preparedChannels_ = 2u;
    bool coeffsDirty_ = false;
};

} // namespace eqwin::dsp
