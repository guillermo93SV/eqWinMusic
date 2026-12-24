#include "eqwin/dsp/ParameterSmoother.hpp"

#include "eqwin/dsp/AudioMath.hpp"

#include <cmath>

namespace eqwin::dsp {

ParameterSmoother::ParameterSmoother(double initialValue) noexcept
    : current_(AudioMath::sanitizeDouble(initialValue, 0.0)),
      target_(current_) {}

void ParameterSmoother::prepare(double sampleRate, double smoothingTimeMs) noexcept {
    if (!std::isfinite(sampleRate) || sampleRate <= 0.0 ||
        !std::isfinite(smoothingTimeMs) || smoothingTimeMs <= 0.0) {
        coeff_ = 1.0;
        return;
    }

    // smoothingTimeMs represents ~99.3% settling time (5 time constants).
    const double totalSamples = (smoothingTimeMs * 0.001) * sampleRate;
    const double tauSamples = totalSamples / 5.0;
    if (tauSamples <= 1.0e-6) {
        coeff_ = 1.0;
        return;
    }

    coeff_ = 1.0 - std::exp(-1.0 / tauSamples);
}

void ParameterSmoother::reset(double value) noexcept {
    const double safe = AudioMath::sanitizeDouble(value, 0.0);
    current_ = safe;
    target_ = safe;
}

void ParameterSmoother::setTarget(double targetValue) noexcept {
    target_ = AudioMath::sanitizeDouble(targetValue, target_);
}

double ParameterSmoother::next() noexcept {
    if (!isSmoothing()) {
        current_ = target_;
        return current_;
    }

    current_ += coeff_ * (target_ - current_);
    if (std::abs(target_ - current_) <= kSnapEpsilon) {
        current_ = target_;
    }
    return current_;
}

void ParameterSmoother::skip(size_t sampleCount) noexcept {
    if (!isSmoothing() || sampleCount == 0u) {
        current_ = target_;
        return;
    }

    const double decay = std::pow(1.0 - coeff_, static_cast<double>(sampleCount));
    current_ = target_ + (current_ - target_) * decay;
    if (std::abs(target_ - current_) <= kSnapEpsilon) {
        current_ = target_;
    }
}

double ParameterSmoother::current() const noexcept {
    return current_;
}

double ParameterSmoother::target() const noexcept {
    return target_;
}

bool ParameterSmoother::isSmoothing() const noexcept {
    return std::abs(target_ - current_) > kSnapEpsilon;
}

} // namespace eqwin::dsp
