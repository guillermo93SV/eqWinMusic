#pragma once

#include <cstddef>

namespace eqwin::dsp {

class ParameterSmoother {
public:
    static constexpr double kDefaultSmoothingTimeMs = 10.0;
    static constexpr double kSnapEpsilon = 1.0e-7;

    ParameterSmoother() noexcept = default;
    explicit ParameterSmoother(double initialValue) noexcept;

    void prepare(double sampleRate, double smoothingTimeMs = kDefaultSmoothingTimeMs) noexcept;
    void reset(double value) noexcept;
    void setTarget(double targetValue) noexcept;

    [[nodiscard]] double next() noexcept;
    void skip(size_t sampleCount) noexcept;

    [[nodiscard]] double current() const noexcept;
    [[nodiscard]] double target() const noexcept;
    [[nodiscard]] bool isSmoothing() const noexcept;

private:
    double current_ = 0.0;
    double target_ = 0.0;
    double coeff_ = 1.0;
};

} // namespace eqwin::dsp
