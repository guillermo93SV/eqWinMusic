#pragma once

#include "eqwin/dsp/DspEngine.hpp"
#include "eqwin/ipc/IpcContract.hpp"
#include "eqwin/ipc/SeqlockParameterChannel.hpp"
#include "eqwin/ipc/SharedMemoryRegion.hpp"
#include "eqwin/ipc/SpscTelemetryRingBuffer.hpp"

#include <cstddef>
#include <cstdint>

namespace eqwin::apo {

class ApoSessionPipeline {
public:
    ApoSessionPipeline() noexcept = default;

    // Optional injection for unit tests (in-memory layout without Win32 shared memory).
    void attachExternalLayout(ipc::SharedMemoryLayout* layout) noexcept;

    void prepare(double sampleRate, size_t maxFrames, size_t channels);
    void reset() noexcept;

    void process(const float* input,
                 float* output,
                 size_t frameCount,
                 size_t channels) noexcept;

    [[nodiscard]] bool isPrepared() const noexcept;
    [[nodiscard]] bool isSharedMemoryConnected() const noexcept;
    [[nodiscard]] uint64_t lastAppliedSequence() const noexcept;
    [[nodiscard]] const dsp::DspEngine& engine() const noexcept { return engine_; }

private:
    void ensureSharedMemoryConnected() noexcept;
    void bindLayout(ipc::SharedMemoryLayout* layout) noexcept;
    void pollParameters() noexcept;

    dsp::DspEngine engine_{};
    ipc::SharedMemoryRegion sharedMemory_{};
    ipc::SharedMemoryLayout* boundLayout_ = nullptr;
    ipc::SeqlockParameterChannel paramChannel_{nullptr};
    ipc::SpscTelemetryRingBuffer telemetryRing_{nullptr};
    uint64_t lastAppliedSequence_ = 0u;
    double sampleRate_ = 48000.0;
    size_t channels_ = 0u;
    bool prepared_ = false;
    bool externalLayout_ = false;
};

} // namespace eqwin::apo
