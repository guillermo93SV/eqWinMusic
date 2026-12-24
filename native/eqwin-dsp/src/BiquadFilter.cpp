#include "eqwin/dsp/BiquadFilter.hpp"

#include "eqwin/dsp/AudioMath.hpp"

#include <cmath>

namespace eqwin::dsp {

void BiquadFilter::setCoefficients(const BiquadCoefficients& coeffs) noexcept {
    if (coeffs.isValid()) {
        coeffs_ = coeffs;
    } else {
        coeffs_ = BiquadCoefficients::identity();
    }
}

const BiquadCoefficients& BiquadFilter::coefficients() const noexcept {
    return coeffs_;
}

void BiquadFilter::reset() noexcept {
    s1_ = 0.0;
    s2_ = 0.0;
}

double BiquadFilter::processSample(double input) noexcept {
    const double x = AudioMath::sanitizeDouble(input, 0.0);
    const double y = coeffs_.b0 * x + s1_;
    s1_ = AudioMath::flushDenormal(coeffs_.b1 * x - coeffs_.a1 * y + s2_);
    s2_ = AudioMath::flushDenormal(coeffs_.b2 * x - coeffs_.a2 * y);

    if (!std::isfinite(y)) {
        reset();
        return 0.0;
    }
    return AudioMath::flushDenormal(y);
}

} // namespace eqwin::dsp
