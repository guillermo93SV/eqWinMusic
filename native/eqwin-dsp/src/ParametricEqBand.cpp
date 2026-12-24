#include "eqwin/dsp/ParametricEqBand.hpp"

#include "eqwin/dsp/AudioMath.hpp"

#include <algorithm>
#include <cmath>

namespace eqwin::dsp {

namespace {

constexpr double kCoeffSnapEpsilon = 1.0e-7;

[[nodiscard]] ipc::FilterType decodeFilterType(uint32_t rawType) noexcept {
    if (rawType <= static_cast<uint32_t>(ipc::FilterType::AllPass)) {
        return static_cast<ipc::FilterType>(rawType);
    }
    return ipc::FilterType::Peaking;
}

} // namespace

void ParametricEqBand::prepare(double sampleRate, size_t channels) noexcept {
    sampleRate_ = (std::isfinite(sampleRate) && sampleRate >= 8000.0) ? sampleRate : 48000.0;
    preparedChannels_ = std::clamp<size_t>(channels, 1u, kMaxChannels);

    wetMixSmoother_.prepare(sampleRate_, kBypassSmoothMs);

    const double tauSamples = ((kCoeffSmoothMs * 0.001) * sampleRate_) / 5.0;
    coeffSmoothAlpha_ = (tauSamples > 1.0e-6) ? (1.0 - std::exp(-1.0 / tauSamples)) : 1.0;

    setParameters(params_);
    reset();
}

void ParametricEqBand::reset() noexcept {
    currentCoeffs_ = targetCoeffs_;
    coeffsDirty_ = false;
    applyCoefficientsToFilters();

    for (auto& filter : filters_) {
        filter.reset();
    }

    wetMixSmoother_.reset(params_.enabled != 0u ? 1.0 : 0.0);
}

void ParametricEqBand::setParameters(const ipc::EqBandParams& params) noexcept {
    params_ = params;

    const ipc::FilterType type = decodeFilterType(params_.filter_type);
    targetCoeffs_ = BiquadCoefficients::calculate(
        type, sampleRate_, params_.frequency_hz, params_.gain_db, params_.q_factor);

    coeffsDirty_ = !areCoefficientsSettled();
    wetMixSmoother_.setTarget(params_.enabled != 0u ? 1.0 : 0.0);
}

void ParametricEqBand::processBlock(float* interleaved, size_t frameCount, size_t channels) noexcept {
    if (interleaved == nullptr || frameCount == 0u || channels == 0u || !isActive()) {
        return;
    }

    const size_t processedChannels = std::min(channels, kMaxChannels);

    for (size_t frame = 0u; frame < frameCount; ++frame) {
        if (coeffsDirty_) {
            advanceCoefficients();
        }

        const double wet = wetMixSmoother_.next();
        const double dry = 1.0 - wet;
        const size_t frameBase = frame * channels;

        for (size_t ch = 0u; ch < processedChannels; ++ch) {
            if (!appliesToChannel(ch)) {
                continue;
            }

            const double input = static_cast<double>(AudioMath::sanitizeSample(interleaved[frameBase + ch]));
            const double filtered = filters_[ch].processSample(input);
            const double output = dry * input + wet * filtered;
            interleaved[frameBase + ch] = AudioMath::sanitizeSample(static_cast<float>(output));
        }
    }
}

bool ParametricEqBand::isActive() const noexcept {
    return params_.enabled != 0u || wetMixSmoother_.isSmoothing();
}

double ParametricEqBand::magnitudeAt(double frequencyHz) const noexcept {
    if (params_.enabled == 0u) {
        return 1.0;
    }
    return targetCoeffs_.magnitudeAt(frequencyHz, sampleRate_);
}

const ipc::EqBandParams& ParametricEqBand::parameters() const noexcept {
    return params_;
}

bool ParametricEqBand::appliesToChannel(size_t channelIndex) const noexcept {
    const uint32_t mask = params_.channel_mask;
    if (channelIndex == 0u) {
        return (mask & static_cast<uint32_t>(ipc::ChannelMask::Left)) != 0u;
    }
    if (channelIndex == 1u) {
        return (mask & static_cast<uint32_t>(ipc::ChannelMask::Right)) != 0u;
    }
    return mask == static_cast<uint32_t>(ipc::ChannelMask::Both);
}

void ParametricEqBand::advanceCoefficients() noexcept {
    currentCoeffs_.b0 += coeffSmoothAlpha_ * (targetCoeffs_.b0 - currentCoeffs_.b0);
    currentCoeffs_.b1 += coeffSmoothAlpha_ * (targetCoeffs_.b1 - currentCoeffs_.b1);
    currentCoeffs_.b2 += coeffSmoothAlpha_ * (targetCoeffs_.b2 - currentCoeffs_.b2);
    currentCoeffs_.a1 += coeffSmoothAlpha_ * (targetCoeffs_.a1 - currentCoeffs_.a1);
    currentCoeffs_.a2 += coeffSmoothAlpha_ * (targetCoeffs_.a2 - currentCoeffs_.a2);

    if (areCoefficientsSettled()) {
        currentCoeffs_ = targetCoeffs_;
        coeffsDirty_ = false;
    }

    applyCoefficientsToFilters();
}

void ParametricEqBand::applyCoefficientsToFilters() noexcept {
    for (size_t ch = 0u; ch < kMaxChannels; ++ch) {
        filters_[ch].setCoefficients(currentCoeffs_);
    }
}

bool ParametricEqBand::areCoefficientsSettled() const noexcept {
    return std::abs(targetCoeffs_.b0 - currentCoeffs_.b0) <= kCoeffSnapEpsilon &&
           std::abs(targetCoeffs_.b1 - currentCoeffs_.b1) <= kCoeffSnapEpsilon &&
           std::abs(targetCoeffs_.b2 - currentCoeffs_.b2) <= kCoeffSnapEpsilon &&
           std::abs(targetCoeffs_.a1 - currentCoeffs_.a1) <= kCoeffSnapEpsilon &&
           std::abs(targetCoeffs_.a2 - currentCoeffs_.a2) <= kCoeffSnapEpsilon;
}

} // namespace eqwin::dsp
