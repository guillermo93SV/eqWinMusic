#include "eqwin/ipc/SeqlockParameterChannel.hpp"

#include <algorithm>
#include <atomic>
#include <cstring>

namespace eqwin::ipc {

SeqlockParameterChannel::SeqlockParameterChannel(SeqlockBlock* block) noexcept
    : block_(block) {}

bool SeqlockParameterChannel::isValid() const noexcept {
    return block_ != nullptr;
}

void SeqlockParameterChannel::initializeDefaults() noexcept {
    if (block_ == nullptr) {
        return;
    }
    DspParametersSnapshot defaults{};
    write(defaults);
}

void SeqlockParameterChannel::write(const DspParametersSnapshot& snapshot) noexcept {
    if (block_ == nullptr) {
        return;
    }

    DspParametersSnapshot sanitized = snapshot;
    sanitized.magic = EQWIN_IPC_MAGIC;
    sanitized.version = EQWIN_IPC_VERSION;
    sanitized.active_band_count = std::min(sanitized.active_band_count, EQWIN_MAX_BANDS);

    const uint64_t currentSeq = block_->sequence.load(std::memory_order_relaxed);
    const uint64_t oddSeq = ((currentSeq & 1u) == 0u) ? (currentSeq + 1u) : currentSeq;

    block_->sequence.store(oddSeq, std::memory_order_relaxed);
    std::atomic_thread_fence(std::memory_order_release);

    std::memcpy(&block_->payload, &sanitized, sizeof(DspParametersSnapshot));

    block_->sequence.store(oddSeq + 1u, std::memory_order_release);
}

bool SeqlockParameterChannel::tryRead(DspParametersSnapshot& outSnapshot,
                                      uint64_t* outSequence,
                                      uint32_t maxRetries) const noexcept {
    if (block_ == nullptr || maxRetries == 0u) {
        return false;
    }

    for (uint32_t attempt = 0u; attempt < maxRetries; ++attempt) {
        const uint64_t seqBefore = block_->sequence.load(std::memory_order_acquire);
        if ((seqBefore & 1u) != 0u) {
            continue;
        }

        DspParametersSnapshot localCopy{};
        std::memcpy(&localCopy, &block_->payload, sizeof(DspParametersSnapshot));
        std::atomic_thread_fence(std::memory_order_acquire);

        const uint64_t seqAfter = block_->sequence.load(std::memory_order_relaxed);
        if (seqBefore == seqAfter) {
            if (!isValidSnapshot(localCopy)) {
                return false;
            }
            outSnapshot = localCopy;
            if (outSequence != nullptr) {
                *outSequence = seqAfter;
            }
            return true;
        }
    }

    return false;
}

uint64_t SeqlockParameterChannel::currentSequence() const noexcept {
    if (block_ == nullptr) {
        return 0u;
    }
    return block_->sequence.load(std::memory_order_acquire);
}

bool SeqlockParameterChannel::isValidSnapshot(const DspParametersSnapshot& snapshot) noexcept {
    return snapshot.magic == EQWIN_IPC_MAGIC &&
           snapshot.version == EQWIN_IPC_VERSION &&
           snapshot.active_band_count <= EQWIN_MAX_BANDS;
}

} // namespace eqwin::ipc
