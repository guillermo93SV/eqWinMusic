#pragma once

#include "eqwin/dsp/BiquadCoefficients.hpp"

namespace eqwin::dsp {

class BiquadFilter {
public:
    BiquadFilter() noexcept = default;

    void setCoefficients(const BiquadCoefficients& coeffs) noexcept;
    [[nodiscard]] const BiquadCoefficients& coefficients() const noexcept;

    void reset() noexcept;
    [[nodiscard]] double processSample(double input) noexcept;

private:
    BiquadCoefficients coeffs_ = BiquadCoefficients::identity();
    double s1_ = 0.0;
    double s2_ = 0.0;
};

} // namespace eqwin::dsp
