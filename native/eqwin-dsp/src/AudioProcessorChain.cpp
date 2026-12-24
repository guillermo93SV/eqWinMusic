#include "eqwin/dsp/AudioProcessorChain.hpp"

#include "eqwin/dsp/AudioMath.hpp"

#include <algorithm>
#include <cstring>

namespace eqwin::dsp {

bool AudioProcessorChain::addProcessor(IAudioProcessor* processor) noexcept {
    if (processor == nullptr || count_ >= kMaxProcessors) {
        return false;
    }
    processors_[count_++] = processor;
    return true;
}

void AudioProcessorChain::clearProcessors() noexcept {
    processors_.fill(nullptr);
    count_ = 0u;
}

size_t AudioProcessorChain::processorCount() const noexcept {
    return count_;
}

void AudioProcessorChain::prepare(double sampleRate, size_t maxBlockSize, size_t channels) {
    wetMixSmoother_.prepare(sampleRate, kBypassCrossfadeMs);
    for (size_t i = 0u; i < count_; ++i) {
        if (processors_[i] != nullptr) {
            processors_[i]->prepare(sampleRate, maxBlockSize, channels);
        }
    }
    wetMixSmoother_.reset(enabled_ ? 1.0 : 0.0);
}

void AudioProcessorChain::reset() noexcept {
    for (size_t i = 0u; i < count_; ++i) {
        if (processors_[i] != nullptr) {
            processors_[i]->reset();
        }
    }
    wetMixSmoother_.reset(enabled_ ? 1.0 : 0.0);
}

void AudioProcessorChain::processBlock(float* interleaved, size_t frameCount, size_t channels) noexcept {
    if (interleaved == nullptr || frameCount == 0u || channels == 0u) {
        return;
    }

    if (!enabled_ && !wetMixSmoother_.isSmoothing()) {
        return;
    }

    if (enabled_ && !wetMixSmoother_.isSmoothing()) {
        processActiveChain(interleaved, frameCount, channels);
        return;
    }

    if (channels <= kMaxChannels) {
        processCrossfade(interleaved, frameCount, channels);
    } else {
        wetMixSmoother_.skip(frameCount);
        if (enabled_) {
            processActiveChain(interleaved, frameCount, channels);
        }
    }
}

void AudioProcessorChain::setEnabled(bool enabled) noexcept {
    enabled_ = enabled;
    wetMixSmoother_.setTarget(enabled_ ? 1.0 : 0.0);
}

bool AudioProcessorChain::isEnabled() const noexcept {
    return enabled_;
}

void AudioProcessorChain::processActiveChain(float* interleaved, size_t frameCount, size_t channels) noexcept {
    for (size_t i = 0u; i < count_; ++i) {
        if (processors_[i] != nullptr) {
            processors_[i]->processBlock(interleaved, frameCount, channels);
        }
    }
}

void AudioProcessorChain::processCrossfade(float* interleaved, size_t frameCount, size_t channels) noexcept {
    size_t framesRemaining = frameCount;
    float* cursor = interleaved;

    while (framesRemaining > 0u) {
        const size_t chunkFrames = std::min(framesRemaining, kCrossfadeChunkFrames);
        const size_t sampleCount = chunkFrames * channels;

        std::memcpy(dryBuffer_.data(), cursor, sampleCount * sizeof(float));
        processActiveChain(cursor, chunkFrames, channels);

        for (size_t frame = 0u; frame < chunkFrames; ++frame) {
            const double wet = wetMixSmoother_.next();
            const double dry = 1.0 - wet;
            const size_t base = frame * channels;

            for (size_t ch = 0u; ch < channels; ++ch) {
                const double drySample = static_cast<double>(AudioMath::sanitizeSample(dryBuffer_[base + ch]));
                const double wetSample = static_cast<double>(AudioMath::sanitizeSample(cursor[base + ch]));
                cursor[base + ch] = AudioMath::sanitizeSample(static_cast<float>(dry * drySample + wet * wetSample));
            }
        }

        cursor += sampleCount;
        framesRemaining -= chunkFrames;
    }
}

} // namespace eqwin::dsp
