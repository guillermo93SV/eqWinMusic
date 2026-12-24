#pragma once

#include <string>

namespace eqwin::apoctl {

class ComRegistrationService {
public:
    [[nodiscard]] bool registerDll(const std::wstring& dllPath, std::wstring& outError) const;
    [[nodiscard]] bool unregisterDll(std::wstring& outError) const;
    [[nodiscard]] bool isRegistered(std::wstring* outDllPath = nullptr) const;
};

} // namespace eqwin::apoctl
