#pragma once

#include <algorithm>
#include <cmath>

namespace eqwin::dsp {

class AudioMath {
public:
    static constexpr double kPi = 3.14159265358979323846;
    static constexpr double kTwoPi = 2.0 * kPi;
    static constexpr double kMinFrequencyHz = 10.0;
    static constexpr double kMaxNyquistRatio = 0.495;
    static constexpr double kMinQ = 0.1;
    static constexpr double kMaxQ = 24.0;
    static constexpr double kMinGainDb = -36.0;
    static constexpr double kMaxGainDb = 36.0;
    static constexpr double kDenormalThreshold = 1.0e-15;
    static constexpr float kFloatDenormalThreshold = 1.0e-15f;
    static constexpr double kMinLinearForDb = 1.0e-6;

    [[nodiscard]] static double dbToLinear(double db) noexcept {
        if (!std::isfinite(db)) {
            return 1.0;
        }
        return std::pow(10.0, db / 20.0);
    }

    [[nodiscard]] static double linearToDb(double linear) noexcept {
        if (!std::isfinite(linear)) {
            return -120.0;
        }
        const double magnitude = std::max(std::abs(linear), kMinLinearForDb);
        return 20.0 * std::log10(magnitude);
    }

    [[nodiscard]] static double clampFrequency(double frequencyHz, double sampleRate) noexcept {
        const double validRate = (std::isfinite(sampleRate) && sampleRate >= 8000.0) ? sampleRate : 48000.0;
        const double maxFreq = validRate * kMaxNyquistRatio;
        if (!std::isfinite(frequencyHz)) {
            return std::min(1000.0, maxFreq);
        }
        return std::clamp(frequencyHz, kMinFrequencyHz, maxFreq);
    }

    [[nodiscard]] static double clampQ(double qFactor) noexcept {
        if (!std::isfinite(qFactor)) {
            return 0.7071067811865476;
        }
        return std::clamp(qFactor, kMinQ, kMaxQ);
    }

    [[nodiscard]] static double clampGainDb(double gainDb) noexcept {
        if (!std::isfinite(gainDb)) {
            return 0.0;
        }
        return std::clamp(gainDb, kMinGainDb, kMaxGainDb);
    }

    [[nodiscard]] static double flushDenormal(double value) noexcept {
        if (!std::isfinite(value) || std::abs(value) < kDenormalThreshold) {
            return 0.0;
        }
        return value;
    }

    [[nodiscard]] static double sanitizeDouble(double value, double fallback = 0.0) noexcept {
        if (!std::isfinite(value)) {
            return fallback;
        }
        return (std::abs(value) < kDenormalThreshold) ? 0.0 : value;
    }

    [[nodiscard]] static float sanitizeSample(float sample) noexcept {
        if (!std::isfinite(sample) || std::abs(sample) < kFloatDenormalThreshold) {
            return 0.0f;
        }
        return sample;
    }
};

} // namespace eqwin::dsp
