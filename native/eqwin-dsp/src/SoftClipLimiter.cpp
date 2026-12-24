#include "eqwin/dsp/SoftClipLimiter.hpp"

#include "eqwin/dsp/AudioMath.hpp"

#include <algorithm>
#include <cmath>

namespace eqwin::dsp {

SoftClipLimiter::SoftClipLimiter() noexcept
    : ceilingSmoother_(AudioMath::dbToLinear(kDefaultCeilingDb)),
      ceilingDb_(kDefaultCeilingDb),
      kneeLinearRatio_(AudioMath::dbToLinear(-kDefaultKneeDb)) {}

void SoftClipLimiter::prepare(double sampleRate, size_t maxBlockSize, size_t channels) {
    (void)maxBlockSize;
    (void)channels;
    ceilingSmoother_.prepare(sampleRate, kDefaultSmoothMs);
    reset();
}

void SoftClipLimiter::reset() noexcept {
    ceilingSmoother_.reset(AudioMath::dbToLinear(ceilingDb_));
}

void SoftClipLimiter::processBlock(float* interleaved, size_t frameCount, size_t channels) noexcept {
    if (!enabled_ || interleaved == nullptr || frameCount == 0u || channels == 0u) {
        return;
    }

    for (size_t frame = 0u; frame < frameCount; ++frame) {
        const double ceiling = ceilingSmoother_.next();
        const double threshold = ceiling * kneeLinearRatio_;
        const size_t base = frame * channels;

        for (size_t ch = 0u; ch < channels; ++ch) {
            const double input = static_cast<double>(AudioMath::sanitizeSample(interleaved[base + ch]));
            const double shaped = shapeSample(input, ceiling, threshold);
            interleaved[base + ch] = AudioMath::sanitizeSample(static_cast<float>(shaped));
        }
    }
}

void SoftClipLimiter::setEnabled(bool enabled) noexcept {
    enabled_ = enabled;
}

bool SoftClipLimiter::isEnabled() const noexcept {
    return enabled_;
}

void SoftClipLimiter::setCeilingDb(double ceilingDb) noexcept {
    ceilingDb_ = std::isfinite(ceilingDb)
                     ? std::clamp(ceilingDb, kMinCeilingDb, kMaxCeilingDb)
                     : kDefaultCeilingDb;
    ceilingSmoother_.setTarget(AudioMath::dbToLinear(ceilingDb_));
}

double SoftClipLimiter::ceilingDb() const noexcept {
    return ceilingDb_;
}

float SoftClipLimiter::ceilingLinear() const noexcept {
    return static_cast<float>(AudioMath::dbToLinear(ceilingDb_));
}

double SoftClipLimiter::shapeSample(double sample, double ceiling, double threshold) noexcept {
    const double magnitude = std::abs(sample);
    if (magnitude <= threshold) {
        return sample;
    }

    const double headroom = std::max(ceiling - threshold, 1.0e-6);
    const double excess = magnitude - threshold;
    const double shapedMag = threshold + headroom * std::tanh(excess / headroom);
    const double clampedMag = std::min(shapedMag, ceiling);
    return (sample >= 0.0) ? clampedMag : -clampedMag;
}

} // namespace eqwin::dsp
