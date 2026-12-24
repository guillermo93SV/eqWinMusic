#pragma once

#include "eqwin/ipc/IpcContract.hpp"

namespace eqwin::dsp {

struct BiquadCoefficients {
    double b0 = 1.0;
    double b1 = 0.0;
    double b2 = 0.0;
    double a1 = 0.0;
    double a2 = 0.0;

    [[nodiscard]] static constexpr BiquadCoefficients identity() noexcept {
        return BiquadCoefficients{1.0, 0.0, 0.0, 0.0, 0.0};
    }

    [[nodiscard]] static BiquadCoefficients calculate(ipc::FilterType type,
                                                      double sampleRate,
                                                      double frequencyHz,
                                                      double gainDb,
                                                      double qFactor) noexcept;

    [[nodiscard]] double magnitudeAt(double frequencyHz, double sampleRate) const noexcept;
    [[nodiscard]] double magnitudeDbAt(double frequencyHz, double sampleRate) const noexcept;
    [[nodiscard]] bool isValid() const noexcept;
};

} // namespace eqwin::dsp
