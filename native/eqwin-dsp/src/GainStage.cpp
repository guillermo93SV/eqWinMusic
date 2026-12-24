#include "eqwin/dsp/GainStage.hpp"

#include "eqwin/dsp/AudioMath.hpp"

#include <cmath>

namespace eqwin::dsp {

GainStage::GainStage() noexcept
    : gainSmoother_(1.0) {}

void GainStage::prepare(double sampleRate, size_t maxBlockSize, size_t channels) {
    (void)maxBlockSize;
    (void)channels;
    gainSmoother_.prepare(sampleRate, kDefaultSmoothMs);
    reset();
}

void GainStage::reset() noexcept {
    gainSmoother_.reset(enabled_ ? targetLinear_ : 1.0);
}

void GainStage::processBlock(float* interleaved, size_t frameCount, size_t channels) noexcept {
    if (interleaved == nullptr || frameCount == 0u || channels == 0u) {
        return;
    }

    if (!enabled_ && !gainSmoother_.isSmoothing()) {
        return;
    }

    if (!gainSmoother_.isSmoothing() && std::abs(gainSmoother_.current() - 1.0) <= 1.0e-7) {
        return;
    }

    for (size_t frame = 0u; frame < frameCount; ++frame) {
        const double gain = gainSmoother_.next();
        const size_t base = frame * channels;
        for (size_t ch = 0u; ch < channels; ++ch) {
            const float input = AudioMath::sanitizeSample(interleaved[base + ch]);
            interleaved[base + ch] = AudioMath::sanitizeSample(static_cast<float>(static_cast<double>(input) * gain));
        }
    }
}

void GainStage::setEnabled(bool enabled) noexcept {
    enabled_ = enabled;
    updateTarget();
}

bool GainStage::isEnabled() const noexcept {
    return enabled_;
}

void GainStage::setGainDb(double gainDb) noexcept {
    gainDb_ = AudioMath::clampGainDb(gainDb);
    targetLinear_ = AudioMath::dbToLinear(gainDb_);
    updateTarget();
}

double GainStage::gainDb() const noexcept {
    return gainDb_;
}

double GainStage::currentLinearGain() const noexcept {
    return gainSmoother_.current();
}

void GainStage::updateTarget() noexcept {
    gainSmoother_.setTarget(enabled_ ? targetLinear_ : 1.0);
}

} // namespace eqwin::dsp
