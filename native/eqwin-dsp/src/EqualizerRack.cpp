#include "eqwin/dsp/EqualizerRack.hpp"

#include "eqwin/dsp/AudioMath.hpp"

#include <algorithm>

namespace eqwin::dsp {

void EqualizerRack::prepare(double sampleRate, size_t maxBlockSize, size_t channels) {
    (void)maxBlockSize;
    for (auto& band : bands_) {
        band.prepare(sampleRate, channels);
    }
}

void EqualizerRack::reset() noexcept {
    for (auto& band : bands_) {
        band.reset();
    }
}

void EqualizerRack::processBlock(float* interleaved, size_t frameCount, size_t channels) noexcept {
    if (!enabled_ || interleaved == nullptr || frameCount == 0u || channels == 0u) {
        return;
    }

    for (uint32_t i = 0u; i < activeBandCount_; ++i) {
        if (bands_[i].isActive()) {
            bands_[i].processBlock(interleaved, frameCount, channels);
        }
    }
}

void EqualizerRack::setEnabled(bool enabled) noexcept {
    enabled_ = enabled;
}

bool EqualizerRack::isEnabled() const noexcept {
    return enabled_;
}

void EqualizerRack::setActiveBandCount(uint32_t count) noexcept {
    activeBandCount_ = std::min(count, ipc::EQWIN_MAX_BANDS);
}

uint32_t EqualizerRack::activeBandCount() const noexcept {
    return activeBandCount_;
}

void EqualizerRack::setBandParameters(size_t index, const ipc::EqBandParams& params) noexcept {
    if (index >= ipc::EQWIN_MAX_BANDS) {
        return;
    }
    bands_[index].setParameters(params);
}

void EqualizerRack::applySnapshot(const ipc::DspParametersSnapshot& snapshot) noexcept {
    const uint32_t count = std::min(snapshot.active_band_count, ipc::EQWIN_MAX_BANDS);
    activeBandCount_ = count;

    for (uint32_t i = 0u; i < count; ++i) {
        bands_[i].setParameters(snapshot.bands[i]);
    }

    ipc::EqBandParams disabledParams{};
    disabledParams.enabled = 0u;
    for (uint32_t i = count; i < ipc::EQWIN_MAX_BANDS; ++i) {
        if (bands_[i].parameters().enabled != 0u) {
            bands_[i].setParameters(disabledParams);
        }
    }
}

double EqualizerRack::combinedMagnitudeDbAt(double frequencyHz) const noexcept {
    if (!enabled_) {
        return 0.0;
    }

    double totalLinear = 1.0;
    for (uint32_t i = 0u; i < activeBandCount_; ++i) {
        totalLinear *= bands_[i].magnitudeAt(frequencyHz);
    }
    return AudioMath::linearToDb(totalLinear);
}

const ParametricEqBand& EqualizerRack::band(size_t index) const noexcept {
    const size_t safeIndex = std::min(index, static_cast<size_t>(ipc::EQWIN_MAX_BANDS - 1u));
    return bands_[safeIndex];
}

} // namespace eqwin::dsp
