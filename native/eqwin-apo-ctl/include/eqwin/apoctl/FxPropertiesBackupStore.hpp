#pragma once

#include <array>
#include <filesystem>
#include <string>
#include <vector>

namespace eqwin::apoctl {

struct FxPropertyEntry {
    std::wstring keyName;
    bool existed = false;
    std::wstring value;
};

struct FxPropertiesBackup {
    std::wstring deviceGuid;
    std::vector<FxPropertyEntry> entries;
};

class FxPropertiesBackupStore {
public:
    static constexpr const wchar_t* kPreMixEffectClsid = L"{d04e05a6-594b-4fb6-a80d-01af5eed7d1d},1";
    static constexpr const wchar_t* kPostMixEffectClsid = L"{d04e05a6-594b-4fb6-a80d-01af5eed7d1d},2";
    static constexpr const wchar_t* kStreamEffectClsid = L"{d04e05a6-594b-4fb6-a80d-01af5eed7d1d},5";
    static constexpr const wchar_t* kModeEffectClsid = L"{d04e05a6-594b-4fb6-a80d-01af5eed7d1d},6";
    static constexpr const wchar_t* kEndpointEffectClsid = L"{d04e05a6-594b-4fb6-a80d-01af5eed7d1d},7";

    static constexpr std::array<const wchar_t*, 5> kTrackedFxKeys = {
        kPreMixEffectClsid,
        kPostMixEffectClsid,
        kStreamEffectClsid,
        kModeEffectClsid,
        kEndpointEffectClsid
    };

    [[nodiscard]] static std::wstring fxPropertiesRegistryPath(const std::wstring& deviceGuid);
    [[nodiscard]] std::filesystem::path backupDirectory() const;
    [[nodiscard]] std::filesystem::path backupPathForDevice(const std::wstring& deviceGuid) const;
    [[nodiscard]] bool hasBackup(const std::wstring& deviceGuid) const;

    [[nodiscard]] bool captureFromRegistry(const std::wstring& deviceGuid,
                                           FxPropertiesBackup& outBackup,
                                           std::wstring& outError) const;

    [[nodiscard]] bool saveBackup(const FxPropertiesBackup& backup,
                                  std::wstring& outError) const;

    [[nodiscard]] bool loadBackup(const std::wstring& deviceGuid,
                                  FxPropertiesBackup& outBackup,
                                  std::wstring& outError) const;

    [[nodiscard]] bool restoreToRegistry(const FxPropertiesBackup& backup,
                                         std::wstring& outError) const;

    [[nodiscard]] bool removeBackup(const std::wstring& deviceGuid) const;
};

} // namespace eqwin::apoctl
