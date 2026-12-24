#include "eqwin/dsp/BiquadCoefficients.hpp"

#include "eqwin/dsp/AudioMath.hpp"

#include <algorithm>
#include <cmath>

namespace eqwin::dsp {

namespace {

constexpr double kZeroGainEpsilon = 1.0e-6;
constexpr double kMinDenominator = 1.0e-15;

[[nodiscard]] BiquadCoefficients normalize(double b0,
                                           double b1,
                                           double b2,
                                           double a0,
                                           double a1,
                                           double a2) noexcept {
    if (!std::isfinite(a0) || std::abs(a0) < kMinDenominator) {
        return BiquadCoefficients::identity();
    }

    const double invA0 = 1.0 / a0;
    const BiquadCoefficients result{
        b0 * invA0,
        b1 * invA0,
        b2 * invA0,
        a1 * invA0,
        a2 * invA0,
    };

    return result.isValid() ? result : BiquadCoefficients::identity();
}

} // namespace

BiquadCoefficients BiquadCoefficients::calculate(ipc::FilterType type,
                                                 double sampleRate,
                                                 double frequencyHz,
                                                 double gainDb,
                                                 double qFactor) noexcept {
    const double validRate = (std::isfinite(sampleRate) && sampleRate >= 8000.0) ? sampleRate : 48000.0;
    const double clampedFreq = AudioMath::clampFrequency(frequencyHz, validRate);
    const double clampedQ = AudioMath::clampQ(qFactor);
    const double clampedGain = AudioMath::clampGainDb(gainDb);

    const double omega = AudioMath::kTwoPi * clampedFreq / validRate;
    const double cosW = std::cos(omega);
    const double sinW = std::sin(omega);
    const double alpha = sinW / (2.0 * clampedQ);

    switch (type) {
        case ipc::FilterType::Peaking: {
            if (std::abs(clampedGain) < kZeroGainEpsilon) {
                return identity();
            }
            const double amp = std::pow(10.0, clampedGain / 40.0);
            return normalize(1.0 + alpha * amp,
                             -2.0 * cosW,
                             1.0 - alpha * amp,
                             1.0 + alpha / amp,
                             -2.0 * cosW,
                             1.0 - alpha / amp);
        }

        case ipc::FilterType::LowShelf: {
            if (std::abs(clampedGain) < kZeroGainEpsilon) {
                return identity();
            }
            const double amp = std::pow(10.0, clampedGain / 40.0);
            const double twoSqrtAAlpha = 2.0 * std::sqrt(amp) * alpha;
            return normalize(amp * ((amp + 1.0) - (amp - 1.0) * cosW + twoSqrtAAlpha),
                             2.0 * amp * ((amp - 1.0) - (amp + 1.0) * cosW),
                             amp * ((amp + 1.0) - (amp - 1.0) * cosW - twoSqrtAAlpha),
                             (amp + 1.0) + (amp - 1.0) * cosW + twoSqrtAAlpha,
                             -2.0 * ((amp - 1.0) + (amp + 1.0) * cosW),
                             (amp + 1.0) + (amp - 1.0) * cosW - twoSqrtAAlpha);
        }

        case ipc::FilterType::HighShelf: {
            if (std::abs(clampedGain) < kZeroGainEpsilon) {
                return identity();
            }
            const double amp = std::pow(10.0, clampedGain / 40.0);
            const double twoSqrtAAlpha = 2.0 * std::sqrt(amp) * alpha;
            return normalize(amp * ((amp + 1.0) + (amp - 1.0) * cosW + twoSqrtAAlpha),
                             -2.0 * amp * ((amp - 1.0) + (amp + 1.0) * cosW),
                             amp * ((amp + 1.0) + (amp - 1.0) * cosW - twoSqrtAAlpha),
                             (amp + 1.0) - (amp - 1.0) * cosW + twoSqrtAAlpha,
                             2.0 * ((amp - 1.0) - (amp + 1.0) * cosW),
                             (amp + 1.0) - (amp - 1.0) * cosW - twoSqrtAAlpha);
        }

        case ipc::FilterType::LowPass: {
            const double oneMinusCos = 1.0 - cosW;
            return normalize(0.5 * oneMinusCos,
                             oneMinusCos,
                             0.5 * oneMinusCos,
                             1.0 + alpha,
                             -2.0 * cosW,
                             1.0 - alpha);
        }

        case ipc::FilterType::HighPass: {
            const double onePlusCos = 1.0 + cosW;
            return normalize(0.5 * onePlusCos,
                             -onePlusCos,
                             0.5 * onePlusCos,
                             1.0 + alpha,
                             -2.0 * cosW,
                             1.0 - alpha);
        }

        case ipc::FilterType::Notch: {
            return normalize(1.0,
                             -2.0 * cosW,
                             1.0,
                             1.0 + alpha,
                             -2.0 * cosW,
                             1.0 - alpha);
        }

        case ipc::FilterType::BandPass: {
            return normalize(alpha,
                             0.0,
                             -alpha,
                             1.0 + alpha,
                             -2.0 * cosW,
                             1.0 - alpha);
        }

        case ipc::FilterType::AllPass: {
            return normalize(1.0 - alpha,
                             -2.0 * cosW,
                             1.0 + alpha,
                             1.0 + alpha,
                             -2.0 * cosW,
                             1.0 - alpha);
        }
    }

    return identity();
}

double BiquadCoefficients::magnitudeAt(double frequencyHz, double sampleRate) const noexcept {
    if (!isValid() || !std::isfinite(sampleRate) || sampleRate <= 0.0 ||
        !std::isfinite(frequencyHz) || frequencyHz < 0.0) {
        return 1.0;
    }

    const double phi = AudioMath::kTwoPi * std::min(frequencyHz, 0.5 * sampleRate) / sampleRate;
    const double sinHalf = std::sin(0.5 * phi);
    const double u = sinHalf * sinHalf;

    const double bSum = b0 + b1 + b2;
    const double numSq = bSum * bSum - 4.0 * (b0 * b1 + 4.0 * b0 * b2 + b1 * b2) * u +
                         16.0 * b0 * b2 * u * u;

    const double aSum = 1.0 + a1 + a2;
    const double denSq = aSum * aSum - 4.0 * (a1 + 4.0 * a2 + a1 * a2) * u +
                         16.0 * a2 * u * u;

    const double safeNum = std::max(0.0, numSq);
    const double safeDen = std::max(1.0e-30, denSq);
    return std::sqrt(safeNum / safeDen);
}

double BiquadCoefficients::magnitudeDbAt(double frequencyHz, double sampleRate) const noexcept {
    return AudioMath::linearToDb(magnitudeAt(frequencyHz, sampleRate));
}

bool BiquadCoefficients::isValid() const noexcept {
    return std::isfinite(b0) && std::isfinite(b1) && std::isfinite(b2) &&
           std::isfinite(a1) && std::isfinite(a2);
}

} // namespace eqwin::dsp
