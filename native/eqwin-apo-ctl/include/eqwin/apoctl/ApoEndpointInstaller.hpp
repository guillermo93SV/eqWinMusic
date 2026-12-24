#pragma once

#include "eqwin/apoctl/FxPropertiesBackupStore.hpp"

#include <string>

namespace eqwin::apoctl {

class ApoEndpointInstaller {
public:
    explicit ApoEndpointInstaller(const FxPropertiesBackupStore& backupStore) noexcept;

    [[nodiscard]] bool isAttachedToEndpoint(const std::wstring& deviceGuid) const;

    [[nodiscard]] bool attachToEndpoint(const std::wstring& deviceGuid,
                                        std::wstring& outError) const;

    [[nodiscard]] bool detachFromEndpoint(const std::wstring& deviceGuid,
                                          std::wstring& outError) const;

    [[nodiscard]] bool restartAudioService(std::wstring& outError) const;

private:
    const FxPropertiesBackupStore& backupStore_;
};

} // namespace eqwin::apoctl
