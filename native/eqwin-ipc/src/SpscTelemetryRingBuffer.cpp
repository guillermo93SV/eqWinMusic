#include "eqwin/ipc/SpscTelemetryRingBuffer.hpp"

#include <algorithm>
#include <atomic>
#include <cmath>
#include <cstring>

namespace eqwin::ipc {

SpscTelemetryRingBuffer::SpscTelemetryRingBuffer(TelemetryRingLayout* layout) noexcept
    : layout_(layout) {}

bool SpscTelemetryRingBuffer::isValid() const noexcept {
    return layout_ != nullptr;
}

void SpscTelemetryRingBuffer::reset() noexcept {
    if (layout_ == nullptr) {
        return;
    }
    layout_->write_index.store(0u, std::memory_order_relaxed);
    layout_->read_index.store(0u, std::memory_order_release);
    layout_->peak_left = 0.0f;
    layout_->peak_right = 0.0f;
}

void SpscTelemetryRingBuffer::setStreamMetadata(uint32_t sampleRateHz, uint32_t channelCount) noexcept {
    if (layout_ == nullptr) {
        return;
    }
    layout_->sample_rate_hz = sampleRateHz;
    layout_->channel_count = channelCount;
}

uint32_t SpscTelemetryRingBuffer::sampleRateHz() const noexcept {
    return layout_ != nullptr ? layout_->sample_rate_hz : 0u;
}

uint32_t SpscTelemetryRingBuffer::channelCount() const noexcept {
    return layout_ != nullptr ? layout_->channel_count : 0u;
}

float SpscTelemetryRingBuffer::peakLeft() const noexcept {
    return layout_ != nullptr ? layout_->peak_left : 0.0f;
}

float SpscTelemetryRingBuffer::peakRight() const noexcept {
    return layout_ != nullptr ? layout_->peak_right : 0.0f;
}

size_t SpscTelemetryRingBuffer::pushSamples(const float* samples, size_t count) noexcept {
    if (layout_ == nullptr || samples == nullptr || count == 0u) {
        return 0u;
    }

    const uint64_t writeIdx = layout_->write_index.load(std::memory_order_relaxed);
    const uint64_t readIdx = layout_->read_index.load(std::memory_order_acquire);
    const uint64_t used = writeIdx - readIdx;
    if (used >= kCapacity) {
        return 0u;
    }

    const size_t freeSpace = static_cast<size_t>(kCapacity - used);
    const size_t toWrite = std::min(count, freeSpace);
    const size_t startOffset = static_cast<size_t>(writeIdx & kIndexMask);
    const size_t firstChunk = std::min(toWrite, kCapacity - startOffset);

    std::memcpy(&layout_->samples[startOffset], samples, firstChunk * sizeof(float));

    const size_t secondChunk = toWrite - firstChunk;
    if (secondChunk > 0u) {
        std::memcpy(&layout_->samples[0], samples + firstChunk, secondChunk * sizeof(float));
    }

    layout_->write_index.store(writeIdx + toWrite, std::memory_order_release);
    return toWrite;
}

size_t SpscTelemetryRingBuffer::pushInterleavedAsMono(const float* interleaved,
                                                      size_t frameCount,
                                                      size_t channels) noexcept {
    if (layout_ == nullptr || interleaved == nullptr || frameCount == 0u || channels == 0u) {
        return 0u;
    }

    const uint64_t writeIdx = layout_->write_index.load(std::memory_order_relaxed);
    const uint64_t readIdx = layout_->read_index.load(std::memory_order_acquire);
    const uint64_t used = writeIdx - readIdx;
    const size_t freeSpace = (used < kCapacity) ? static_cast<size_t>(kCapacity - used) : 0u;
    const size_t toWrite = std::min(frameCount, freeSpace);

    float peakL = 0.0f;
    float peakR = 0.0f;

    for (size_t frame = 0u; frame < frameCount; ++frame) {
        const size_t base = frame * channels;
        const float left = std::isfinite(interleaved[base]) ? interleaved[base] : 0.0f;
        const float right = (channels >= 2u && std::isfinite(interleaved[base + 1u]))
                                ? interleaved[base + 1u]
                                : left;

        peakL = std::max(peakL, std::abs(left));
        peakR = std::max(peakR, std::abs(right));

        if (frame < toWrite) {
            const float mono = 0.5f * (left + right);
            const size_t slot = static_cast<size_t>((writeIdx + frame) & kIndexMask);
            layout_->samples[slot] = mono;
        }
    }

    layout_->peak_left = peakL;
    layout_->peak_right = peakR;

    if (toWrite > 0u) {
        layout_->write_index.store(writeIdx + toWrite, std::memory_order_release);
    }
    return toWrite;
}

size_t SpscTelemetryRingBuffer::popSamples(float* outSamples, size_t maxCount) noexcept {
    if (layout_ == nullptr || outSamples == nullptr || maxCount == 0u) {
        return 0u;
    }

    const uint64_t readIdx = layout_->read_index.load(std::memory_order_relaxed);
    const uint64_t writeIdx = layout_->write_index.load(std::memory_order_acquire);
    const uint64_t available = writeIdx - readIdx;
    if (available == 0u || available > kCapacity) {
        return 0u;
    }

    const size_t toRead = std::min(maxCount, static_cast<size_t>(available));
    const size_t startOffset = static_cast<size_t>(readIdx & kIndexMask);
    const size_t firstChunk = std::min(toRead, kCapacity - startOffset);

    std::memcpy(outSamples, &layout_->samples[startOffset], firstChunk * sizeof(float));

    const size_t secondChunk = toRead - firstChunk;
    if (secondChunk > 0u) {
        std::memcpy(outSamples + firstChunk, &layout_->samples[0], secondChunk * sizeof(float));
    }

    layout_->read_index.store(readIdx + toRead, std::memory_order_release);
    return toRead;
}

size_t SpscTelemetryRingBuffer::availableToRead() const noexcept {
    if (layout_ == nullptr) {
        return 0u;
    }
    const uint64_t writeIdx = layout_->write_index.load(std::memory_order_acquire);
    const uint64_t readIdx = layout_->read_index.load(std::memory_order_acquire);
    const uint64_t diff = writeIdx - readIdx;
    return diff <= kCapacity ? static_cast<size_t>(diff) : 0u;
}

size_t SpscTelemetryRingBuffer::availableToWrite() const noexcept {
    if (layout_ == nullptr) {
        return 0u;
    }
    const size_t used = availableToRead();
    return used <= kCapacity ? (kCapacity - used) : 0u;
}

} // namespace eqwin::ipc
