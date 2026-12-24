#include "eqwin/apo/ApoSessionPipeline.hpp"

#include "eqwin/apo/ApoGuidConfig.hpp"

#include <cmath>
#include <cstring>

namespace eqwin::apo {

void ApoSessionPipeline::attachExternalLayout(ipc::SharedMemoryLayout* layout) noexcept {
    externalLayout_ = (layout != nullptr);
    bindLayout(layout);
}

void ApoSessionPipeline::prepare(double sampleRate, size_t maxFrames, size_t channels) {
    prepared_ = false;

    if (!std::isfinite(sampleRate) ||
        sampleRate < static_cast<double>(kEqWinApoMinSampleRate) ||
        sampleRate > static_cast<double>(kEqWinApoMaxSampleRate) ||
        channels < kEqWinApoMinChannels ||
        channels > kEqWinApoMaxChannels) {
        return;
    }

    sampleRate_ = sampleRate;
    channels_ = channels;
    engine_.prepare(sampleRate_, maxFrames > 0u ? maxFrames : 512u, channels_);

    if (!externalLayout_) {
        ensureSharedMemoryConnected();
    }

    if (telemetryRing_.isValid()) {
        telemetryRing_.setStreamMetadata(
            static_cast<uint32_t>(std::lround(sampleRate_)),
            static_cast<uint32_t>(channels_));
    }

    lastAppliedSequence_ = 0u;
    pollParameters();
    engine_.reset();
    prepared_ = true;
}

void ApoSessionPipeline::reset() noexcept {
    engine_.reset();
    lastAppliedSequence_ = 0u;
}

void ApoSessionPipeline::process(const float* input,
                                 float* output,
                                 size_t frameCount,
                                 size_t channels) noexcept {
    if (output == nullptr || frameCount == 0u || channels == 0u) {
        return;
    }

    const size_t totalSamples = frameCount * channels;
    if (input != nullptr && input != output) {
        std::memcpy(output, input, totalSamples * sizeof(float));
    }

    // Safety fallback: never drop Windows audio if uninitialized or channel mismatch.
    if (!prepared_ || channels != channels_) {
        return;
    }

    pollParameters();
    engine_.processBlock(output, frameCount, channels);

    if (telemetryRing_.isValid()) {
        (void)telemetryRing_.pushInterleavedAsMono(output, frameCount, channels);
    }
}

bool ApoSessionPipeline::isPrepared() const noexcept {
    return prepared_;
}

bool ApoSessionPipeline::isSharedMemoryConnected() const noexcept {
    return boundLayout_ != nullptr;
}

uint64_t ApoSessionPipeline::lastAppliedSequence() const noexcept {
    return lastAppliedSequence_;
}

void ApoSessionPipeline::ensureSharedMemoryConnected() noexcept {
    if (sharedMemory_.isOpen()) {
        bindLayout(sharedMemory_.as<ipc::SharedMemoryLayout>());
        return;
    }

    bool opened = sharedMemory_.createOrOpen(
        ipc::EQWIN_SHM_GLOBAL_NAME,
        sizeof(ipc::SharedMemoryLayout),
        ipc::SharedMemoryRegion::kDefaultApoSddl);

    if (!opened) {
        opened = sharedMemory_.createOrOpen(
            ipc::EQWIN_SHM_LOCAL_NAME,
            sizeof(ipc::SharedMemoryLayout),
            nullptr);
    }

    if (!opened) {
        bindLayout(nullptr);
        return;
    }

    auto* layout = sharedMemory_.as<ipc::SharedMemoryLayout>();
    bindLayout(layout);

    if (layout != nullptr &&
        !ipc::SeqlockParameterChannel::isValidSnapshot(layout->parameters.payload)) {
        paramChannel_.initializeDefaults();
        telemetryRing_.reset();
    }
}

void ApoSessionPipeline::bindLayout(ipc::SharedMemoryLayout* layout) noexcept {
    boundLayout_ = layout;
    if (layout != nullptr) {
        paramChannel_ = ipc::SeqlockParameterChannel(&layout->parameters);
        telemetryRing_ = ipc::SpscTelemetryRingBuffer(&layout->telemetry);
    } else {
        paramChannel_ = ipc::SeqlockParameterChannel(nullptr);
        telemetryRing_ = ipc::SpscTelemetryRingBuffer(nullptr);
    }
}

void ApoSessionPipeline::pollParameters() noexcept {
    if (!paramChannel_.isValid()) {
        return;
    }

    const uint64_t seq = paramChannel_.currentSequence();
    if (seq == lastAppliedSequence_ || (seq & 1u) != 0u) {
        return;
    }

    ipc::DspParametersSnapshot snapshot{};
    uint64_t readSeq = 0u;
    if (paramChannel_.tryRead(snapshot, &readSeq, 2u)) {
        if (engine_.applySnapshot(snapshot)) {
            lastAppliedSequence_ = readSeq;
        }
    }
}

} // namespace eqwin::apo
