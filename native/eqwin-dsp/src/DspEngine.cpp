#include "eqwin/dsp/DspEngine.hpp"

namespace eqwin::dsp {

DspEngine::DspEngine() noexcept {
    (void)chain_.addProcessor(&gainStage_);
    (void)chain_.addProcessor(&equalizerRack_);
    (void)chain_.addProcessor(&balanceStage_);
    (void)chain_.addProcessor(&limiter_);
}

void DspEngine::prepare(double sampleRate, size_t maxBlockSize, size_t channels) {
    chain_.prepare(sampleRate, maxBlockSize, channels);
}

void DspEngine::reset() noexcept {
    chain_.reset();
}

bool DspEngine::applySnapshot(const ipc::DspParametersSnapshot& snapshot) noexcept {
    if (snapshot.magic != ipc::EQWIN_IPC_MAGIC ||
        snapshot.version != ipc::EQWIN_IPC_VERSION ||
        snapshot.active_band_count > ipc::EQWIN_MAX_BANDS) {
        return false;
    }

    chain_.setEnabled(snapshot.bypass == 0u);
    gainStage_.setGainDb(static_cast<double>(snapshot.preamp_db));
    equalizerRack_.applySnapshot(snapshot);
    balanceStage_.setBalance(static_cast<double>(snapshot.balance));
    limiter_.setEnabled(snapshot.limiter_enabled != 0u);
    limiter_.setCeilingDb(static_cast<double>(snapshot.limiter_ceiling_db));
    return true;
}

void DspEngine::processBlock(float* interleaved, size_t frameCount, size_t channels) noexcept {
    chain_.processBlock(interleaved, frameCount, channels);
}

bool DspEngine::isBypassed() const noexcept {
    return !chain_.isEnabled();
}

double DspEngine::frequencyResponseDbAt(double frequencyHz) const noexcept {
    if (isBypassed()) {
        return 0.0;
    }
    return gainStage_.gainDb() + equalizerRack_.combinedMagnitudeDbAt(frequencyHz);
}

} // namespace eqwin::dsp
