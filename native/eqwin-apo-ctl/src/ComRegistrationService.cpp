#include "eqwin/apoctl/ComRegistrationService.hpp"

#include "eqwin/apo/ApoGuidConfig.hpp"

#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>

#include <filesystem>

namespace eqwin::apoctl {

namespace {

[[nodiscard]] std::wstring clsidRegPath() {
    return std::wstring(L"SOFTWARE\\Classes\\CLSID\\") + eqwin::apo::kEqWinGfxApoClsidString;
}

[[nodiscard]] std::wstring hkcrClsidRegPath() {
    return std::wstring(L"CLSID\\") + eqwin::apo::kEqWinGfxApoClsidString + L"\\InprocServer32";
}

[[nodiscard]] std::wstring apoRegPath() {
    return std::wstring(L"SOFTWARE\\Classes\\AudioEngine\\AudioProcessingObjects\\") +
           eqwin::apo::kEqWinGfxApoClsidString;
}

[[nodiscard]] LONG writeString(HKEY key, const wchar_t* name, const std::wstring& value) noexcept {
    const DWORD bytes = static_cast<DWORD>((value.size() + 1u) * sizeof(wchar_t));
    return RegSetValueExW(key, name, 0u, REG_SZ, reinterpret_cast<const BYTE*>(value.c_str()), bytes);
}

[[nodiscard]] LONG writeDword(HKEY key, const wchar_t* name, DWORD value) noexcept {
    return RegSetValueExW(key, name, 0u, REG_DWORD, reinterpret_cast<const BYTE*>(&value), sizeof(DWORD));
}

[[nodiscard]] std::wstring formatWin32Error(const wchar_t* context, LONG code) {
    if (code == ERROR_ACCESS_DENIED) {
        return std::wstring(context) + L": access denied (run elevated as Administrator).";
    }
    return std::wstring(context) + L": Win32 error " + std::to_wstring(code) + L".";
}

} // namespace

bool ComRegistrationService::registerDll(const std::wstring& dllPath, std::wstring& outError) const {
    std::error_code ec;
    const std::filesystem::path absPath = std::filesystem::absolute(dllPath, ec);
    if (ec || !std::filesystem::exists(absPath, ec)) {
        outError = L"APO DLL path does not exist: " + dllPath;
        return false;
    }

    HKEY clsidKey = nullptr;
    LONG status = RegCreateKeyExW(
        HKEY_LOCAL_MACHINE, clsidRegPath().c_str(), 0u, nullptr,
        REG_OPTION_NON_VOLATILE, KEY_WRITE, nullptr, &clsidKey, nullptr);
    if (status != ERROR_SUCCESS) {
        outError = formatWin32Error(L"Failed creating CLSID registry key", status);
        return false;
    }

    status = writeString(clsidKey, nullptr, eqwin::apo::kEqWinGfxApoFriendlyName);
    HKEY inprocKey = nullptr;
    if (status == ERROR_SUCCESS) {
        status = RegCreateKeyExW(
            clsidKey, L"InprocServer32", 0u, nullptr,
            REG_OPTION_NON_VOLATILE, KEY_WRITE, nullptr, &inprocKey, nullptr);
    }
    if (status == ERROR_SUCCESS) {
        status = writeString(inprocKey, nullptr, absPath.wstring());
    }
    if (status == ERROR_SUCCESS) {
        status = writeString(inprocKey, L"ThreadingModel", L"Both");
    }
    if (inprocKey != nullptr) {
        RegCloseKey(inprocKey);
    }
    RegCloseKey(clsidKey);
    if (status != ERROR_SUCCESS) {
        outError = formatWin32Error(L"Failed writing InprocServer32 values", status);
        return false;
    }

    HKEY apoKey = nullptr;
    status = RegCreateKeyExW(
        HKEY_LOCAL_MACHINE, apoRegPath().c_str(), 0u, nullptr,
        REG_OPTION_NON_VOLATILE, KEY_WRITE, nullptr, &apoKey, nullptr);
    if (status != ERROR_SUCCESS) {
        outError = formatWin32Error(L"Failed creating AudioProcessingObjects registry key", status);
        return false;
    }

    status = writeString(apoKey, L"FriendlyName", eqwin::apo::kEqWinGfxApoFriendlyName);
    if (status == ERROR_SUCCESS) status = writeString(apoKey, L"Copyright", eqwin::apo::kEqWinGfxApoCopyright);
    if (status == ERROR_SUCCESS) status = writeDword(apoKey, L"MajorVersion", eqwin::apo::kEqWinApoMajorVersion);
    if (status == ERROR_SUCCESS) status = writeDword(apoKey, L"MinorVersion", eqwin::apo::kEqWinApoMinorVersion);
    if (status == ERROR_SUCCESS) status = writeDword(apoKey, L"Flags", static_cast<DWORD>(eqwin::apo::kEqWinApoFlags));
    if (status == ERROR_SUCCESS) status = writeDword(apoKey, L"MinInputConnections", 1u);
    if (status == ERROR_SUCCESS) status = writeDword(apoKey, L"MaxInputConnections", 1u);
    if (status == ERROR_SUCCESS) status = writeDword(apoKey, L"MinOutputConnections", 1u);
    if (status == ERROR_SUCCESS) status = writeDword(apoKey, L"MaxOutputConnections", 1u);
    if (status == ERROR_SUCCESS) status = writeDword(apoKey, L"MaxInstances", 0xFFFFFFFFu);
    (void)RegDeleteValueW(apoKey, L"MaxInstanceCount");
    if (status == ERROR_SUCCESS) status = writeDword(apoKey, L"NumAPOInterfaces", eqwin::apo::kEqWinApoInterfaceCount);
    if (status == ERROR_SUCCESS) status = writeString(apoKey, L"APOInterface0", L"{FD7F2B29-24D0-4B5C-B177-592C39F9CA10}");
    if (status == ERROR_SUCCESS) status = writeString(apoKey, L"APOInterface1", L"{9E1D6A6D-DDBC-4E95-A4C7-AD64BA37846C}");
    if (status == ERROR_SUCCESS) status = writeString(apoKey, L"APOInterface2", L"{0E5ED805-ABA6-49C3-8F9A-2B8C889C4FA8}");
    if (status == ERROR_SUCCESS) status = writeString(apoKey, L"APOInterface3", L"{5FA00F27-ADD6-499A-8A9D-6B98521FA75B}");
    if (status == ERROR_SUCCESS) status = writeString(apoKey, L"APOInterface4", L"{BAFE99D2-7436-44CE-9E0E-4D89AFBFFF56}");

    RegCloseKey(apoKey);
    if (status != ERROR_SUCCESS) {
        outError = formatWin32Error(L"Failed writing APO metadata values", status);
        return false;
    }

    return true;
}

bool ComRegistrationService::unregisterDll(std::wstring& outError) const {
    const LONG s1 = RegDeleteTreeW(HKEY_LOCAL_MACHINE, clsidRegPath().c_str());
    const LONG s2 = RegDeleteTreeW(HKEY_LOCAL_MACHINE, apoRegPath().c_str());

    if (s1 != ERROR_SUCCESS && s1 != ERROR_FILE_NOT_FOUND) {
        outError = formatWin32Error(L"Failed deleting CLSID registry key", s1);
        return false;
    }
    if (s2 != ERROR_SUCCESS && s2 != ERROR_FILE_NOT_FOUND) {
        outError = formatWin32Error(L"Failed deleting AudioProcessingObjects registry key", s2);
        return false;
    }
    return true;
}

bool ComRegistrationService::isRegistered(std::wstring* outDllPath) const {
    HKEY inprocKey = nullptr;
    if (RegOpenKeyExW(HKEY_CLASSES_ROOT, hkcrClsidRegPath().c_str(), 0u, KEY_READ, &inprocKey) != ERROR_SUCCESS) {
        return false;
    }

    if (outDllPath != nullptr) {
        wchar_t buf[MAX_PATH]{};
        DWORD bytes = sizeof(buf);
        DWORD type = 0u;
        if (RegQueryValueExW(inprocKey, nullptr, nullptr, &type, reinterpret_cast<LPBYTE>(buf), &bytes) == ERROR_SUCCESS &&
            (type == REG_SZ || type == REG_EXPAND_SZ)) {
            *outDllPath = buf;
        }
    }
    RegCloseKey(inprocKey);

    HKEY apoKey = nullptr;
    if (RegOpenKeyExW(HKEY_LOCAL_MACHINE, apoRegPath().c_str(), 0u, KEY_READ, &apoKey) != ERROR_SUCCESS) {
        return false;
    }
    RegCloseKey(apoKey);
    return true;
}

} // namespace eqwin::apoctl
