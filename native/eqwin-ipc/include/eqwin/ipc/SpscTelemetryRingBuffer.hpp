#pragma once

#include "eqwin/ipc/IpcContract.hpp"

#include <cstddef>
#include <cstdint>

namespace eqwin::ipc {

class SpscTelemetryRingBuffer {
public:
    static constexpr size_t kCapacity = EQWIN_TELEMETRY_SAMPLES;
    static constexpr size_t kIndexMask = kCapacity - 1u;

    explicit SpscTelemetryRingBuffer(TelemetryRingLayout* layout) noexcept;

    [[nodiscard]] bool isValid() const noexcept;
    void reset() noexcept;

    void setStreamMetadata(uint32_t sampleRateHz, uint32_t channelCount) noexcept;
    [[nodiscard]] uint32_t sampleRateHz() const noexcept;
    [[nodiscard]] uint32_t channelCount() const noexcept;
    [[nodiscard]] float peakLeft() const noexcept;
    [[nodiscard]] float peakRight() const noexcept;

    size_t pushSamples(const float* samples, size_t count) noexcept;
    size_t pushInterleavedAsMono(const float* interleaved, size_t frameCount, size_t channels) noexcept;
    size_t popSamples(float* outSamples, size_t maxCount) noexcept;

    [[nodiscard]] size_t availableToRead() const noexcept;
    [[nodiscard]] size_t availableToWrite() const noexcept;
    [[nodiscard]] static constexpr size_t capacity() noexcept { return kCapacity; }

private:
    TelemetryRingLayout* layout_ = nullptr;
};

} // namespace eqwin::ipc
