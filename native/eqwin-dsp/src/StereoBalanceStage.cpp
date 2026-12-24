#include "eqwin/dsp/StereoBalanceStage.hpp"

#include "eqwin/dsp/AudioMath.hpp"

#include <algorithm>
#include <cmath>

namespace eqwin::dsp {

StereoBalanceStage::StereoBalanceStage() noexcept
    : leftGainSmoother_(1.0),
      rightGainSmoother_(1.0) {}

void StereoBalanceStage::prepare(double sampleRate, size_t maxBlockSize, size_t channels) {
    (void)maxBlockSize;
    (void)channels;
    leftGainSmoother_.prepare(sampleRate, kDefaultSmoothMs);
    rightGainSmoother_.prepare(sampleRate, kDefaultSmoothMs);
    reset();
}

void StereoBalanceStage::reset() noexcept {
    const double leftTarget = (enabled_ && balance_ > 0.0) ? (1.0 - balance_) : 1.0;
    const double rightTarget = (enabled_ && balance_ < 0.0) ? (1.0 + balance_) : 1.0;
    leftGainSmoother_.reset(leftTarget);
    rightGainSmoother_.reset(rightTarget);
}

void StereoBalanceStage::processBlock(float* interleaved, size_t frameCount, size_t channels) noexcept {
    if (interleaved == nullptr || frameCount == 0u || channels < 2u) {
        return;
    }

    const bool smoothing = leftGainSmoother_.isSmoothing() || rightGainSmoother_.isSmoothing();
    if (!smoothing &&
        std::abs(leftGainSmoother_.current() - 1.0) <= 1.0e-7 &&
        std::abs(rightGainSmoother_.current() - 1.0) <= 1.0e-7) {
        return;
    }

    for (size_t frame = 0u; frame < frameCount; ++frame) {
        const double leftGain = leftGainSmoother_.next();
        const double rightGain = rightGainSmoother_.next();
        const size_t base = frame * channels;

        const float leftIn = AudioMath::sanitizeSample(interleaved[base]);
        const float rightIn = AudioMath::sanitizeSample(interleaved[base + 1u]);

        interleaved[base] = AudioMath::sanitizeSample(static_cast<float>(static_cast<double>(leftIn) * leftGain));
        interleaved[base + 1u] = AudioMath::sanitizeSample(static_cast<float>(static_cast<double>(rightIn) * rightGain));
    }
}

void StereoBalanceStage::setEnabled(bool enabled) noexcept {
    enabled_ = enabled;
    updateTargets();
}

bool StereoBalanceStage::isEnabled() const noexcept {
    return enabled_;
}

void StereoBalanceStage::setBalance(double balance) noexcept {
    balance_ = std::isfinite(balance) ? std::clamp(balance, -1.0, 1.0) : 0.0;
    updateTargets();
}

double StereoBalanceStage::balance() const noexcept {
    return balance_;
}

void StereoBalanceStage::updateTargets() noexcept {
    if (!enabled_) {
        leftGainSmoother_.setTarget(1.0);
        rightGainSmoother_.setTarget(1.0);
        return;
    }

    const double leftTarget = (balance_ > 0.0) ? (1.0 - balance_) : 1.0;
    const double rightTarget = (balance_ < 0.0) ? (1.0 + balance_) : 1.0;
    leftGainSmoother_.setTarget(leftTarget);
    rightGainSmoother_.setTarget(rightTarget);
}

} // namespace eqwin::dsp
