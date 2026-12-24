#pragma once

#include "eqwin/dsp/IAudioProcessor.hpp"
#include "eqwin/dsp/ParametricEqBand.hpp"
#include "eqwin/ipc/IpcContract.hpp"

#include <array>
#include <cstddef>
#include <cstdint>

namespace eqwin::dsp {

class EqualizerRack final : public IAudioProcessor {
public:
    EqualizerRack() noexcept = default;

    void prepare(double sampleRate, size_t maxBlockSize, size_t channels) override;
    void reset() noexcept override;
    void processBlock(float* interleaved, size_t frameCount, size_t channels) noexcept override;
    void setEnabled(bool enabled) noexcept override;
    [[nodiscard]] bool isEnabled() const noexcept override;

    void setActiveBandCount(uint32_t count) noexcept;
    [[nodiscard]] uint32_t activeBandCount() const noexcept;

    void setBandParameters(size_t index, const ipc::EqBandParams& params) noexcept;
    void applySnapshot(const ipc::DspParametersSnapshot& snapshot) noexcept;

    [[nodiscard]] double combinedMagnitudeDbAt(double frequencyHz) const noexcept;
    [[nodiscard]] const ParametricEqBand& band(size_t index) const noexcept;

private:
    std::array<ParametricEqBand, ipc::EQWIN_MAX_BANDS> bands_{};
    uint32_t activeBandCount_ = 0u;
    bool enabled_ = true;
};

} // namespace eqwin::dsp
