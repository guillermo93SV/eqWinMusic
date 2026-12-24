#pragma once

#include "eqwin/ipc/IpcContract.hpp"

#include <cstdint>

namespace eqwin::ipc {

class SeqlockParameterChannel {
public:
    static constexpr uint32_t kDefaultMaxReadRetries = 4u;

    explicit SeqlockParameterChannel(SeqlockBlock* block) noexcept;

    [[nodiscard]] bool isValid() const noexcept;
    void initializeDefaults() noexcept;

    void write(const DspParametersSnapshot& snapshot) noexcept;

    [[nodiscard]] bool tryRead(DspParametersSnapshot& outSnapshot,
                               uint64_t* outSequence = nullptr,
                               uint32_t maxRetries = kDefaultMaxReadRetries) const noexcept;

    [[nodiscard]] uint64_t currentSequence() const noexcept;

    [[nodiscard]] static bool isValidSnapshot(const DspParametersSnapshot& snapshot) noexcept;

private:
    SeqlockBlock* block_ = nullptr;
};

} // namespace eqwin::ipc
