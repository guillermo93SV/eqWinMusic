#ifdef _WIN32

#include "eqwin/apo/ApoClassFactory.hpp"
#include "eqwin/apo/ApoGuidConfig.hpp"
#include "eqwin/apo/EqWinApoComObject.hpp"

#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>

#include <new>
#include <string>

namespace {

HMODULE gModuleHandle = nullptr;

[[nodiscard]] LONG setRegString(HKEY key, const wchar_t* name, const std::wstring& value) noexcept {
    const DWORD bytes = static_cast<DWORD>((value.size() + 1u) * sizeof(wchar_t));
    return RegSetValueExW(key, name, 0u, REG_SZ, reinterpret_cast<const BYTE*>(value.c_str()), bytes);
}

[[nodiscard]] LONG setRegDword(HKEY key, const wchar_t* name, DWORD value) noexcept {
    return RegSetValueExW(key, name, 0u, REG_DWORD, reinterpret_cast<const BYTE*>(&value), sizeof(DWORD));
}

[[nodiscard]] std::wstring clsidKeyPath() {
    return std::wstring(L"SOFTWARE\\Classes\\CLSID\\") + eqwin::apo::kEqWinGfxApoClsidString;
}

[[nodiscard]] std::wstring apoKeyPath() {
    return std::wstring(L"SOFTWARE\\Classes\\AudioEngine\\AudioProcessingObjects\\") +
           eqwin::apo::kEqWinGfxApoClsidString;
}

} // namespace

BOOL WINAPI DllMain(HINSTANCE hInstance, DWORD reason, LPVOID reserved) {
    (void)reserved;
    if (reason == DLL_PROCESS_ATTACH) {
        gModuleHandle = hInstance;
        DisableThreadLibraryCalls(hInstance);
    }
    return TRUE;
}

STDAPI DllGetClassObject(REFCLSID rclsid, REFIID riid, LPVOID* ppv) {
    if (ppv == nullptr) {
        return E_POINTER;
    }
    *ppv = nullptr;

    if (!IsEqualCLSID(rclsid, eqwin::apo::kEqWinGfxApoClsid)) {
        return CLASS_E_CLASSNOTAVAILABLE;
    }

    auto* factory = new (std::nothrow) eqwin::apo::ApoClassFactory();
    if (factory == nullptr) {
        return E_OUTOFMEMORY;
    }

    const HRESULT hr = factory->QueryInterface(riid, ppv);
    factory->Release();
    return hr;
}

STDAPI DllCanUnloadNow() {
    return eqwin::apo::canDllUnloadNow() ? S_OK : S_FALSE;
}

STDAPI DllRegisterServer() {
    wchar_t modulePath[MAX_PATH]{};
    const DWORD len = GetModuleFileNameW(gModuleHandle, modulePath, MAX_PATH);
    if (len == 0u || len >= MAX_PATH) {
        return HRESULT_FROM_WIN32(GetLastError());
    }

    // 1. Register COM InprocServer32 entry
    HKEY clsidKey = nullptr;
    LONG status = RegCreateKeyExW(
        HKEY_LOCAL_MACHINE, clsidKeyPath().c_str(), 0u, nullptr,
        REG_OPTION_NON_VOLATILE, KEY_WRITE, nullptr, &clsidKey, nullptr);
    if (status != ERROR_SUCCESS) {
        return HRESULT_FROM_WIN32(status);
    }

    status = setRegString(clsidKey, nullptr, eqwin::apo::kEqWinGfxApoFriendlyName);
    HKEY inprocKey = nullptr;
    if (status == ERROR_SUCCESS) {
        status = RegCreateKeyExW(
            clsidKey, L"InprocServer32", 0u, nullptr,
            REG_OPTION_NON_VOLATILE, KEY_WRITE, nullptr, &inprocKey, nullptr);
    }
    if (status == ERROR_SUCCESS) {
        status = setRegString(inprocKey, nullptr, modulePath);
    }
    if (status == ERROR_SUCCESS) {
        status = setRegString(inprocKey, L"ThreadingModel", L"Both");
    }
    if (inprocKey != nullptr) {
        RegCloseKey(inprocKey);
    }
    RegCloseKey(clsidKey);
    if (status != ERROR_SUCCESS) {
        return HRESULT_FROM_WIN32(status);
    }

    // 2. Register AudioEngine APO metadata
    HKEY apoKey = nullptr;
    status = RegCreateKeyExW(
        HKEY_LOCAL_MACHINE, apoKeyPath().c_str(), 0u, nullptr,
        REG_OPTION_NON_VOLATILE, KEY_WRITE, nullptr, &apoKey, nullptr);
    if (status != ERROR_SUCCESS) {
        return HRESULT_FROM_WIN32(status);
    }

    status = setRegString(apoKey, L"FriendlyName", eqwin::apo::kEqWinGfxApoFriendlyName);
    if (status == ERROR_SUCCESS) status = setRegString(apoKey, L"Copyright", eqwin::apo::kEqWinGfxApoCopyright);
    if (status == ERROR_SUCCESS) status = setRegDword(apoKey, L"MajorVersion", eqwin::apo::kEqWinApoMajorVersion);
    if (status == ERROR_SUCCESS) status = setRegDword(apoKey, L"MinorVersion", eqwin::apo::kEqWinApoMinorVersion);
    if (status == ERROR_SUCCESS) status = setRegDword(apoKey, L"Flags", static_cast<DWORD>(eqwin::apo::kEqWinApoFlags));
    if (status == ERROR_SUCCESS) status = setRegDword(apoKey, L"MinInputConnections", 1u);
    if (status == ERROR_SUCCESS) status = setRegDword(apoKey, L"MaxInputConnections", 1u);
    if (status == ERROR_SUCCESS) status = setRegDword(apoKey, L"MinOutputConnections", 1u);
    if (status == ERROR_SUCCESS) status = setRegDword(apoKey, L"MaxOutputConnections", 1u);
    if (status == ERROR_SUCCESS) status = setRegDword(apoKey, L"MaxInstanceCount", 0xFFFFFFFFu);
    if (status == ERROR_SUCCESS) status = setRegDword(apoKey, L"NumAPOInterfaces", eqwin::apo::kEqWinApoInterfaceCount);
    if (status == ERROR_SUCCESS) status = setRegString(apoKey, L"APOInterface0", L"{FD7F2B29-24D0-4B5C-B177-592C39F9CA10}");
    if (status == ERROR_SUCCESS) status = setRegString(apoKey, L"APOInterface1", L"{9E1D6A6D-DDBC-4E95-A4C7-AD64BA37846C}");
    if (status == ERROR_SUCCESS) status = setRegString(apoKey, L"APOInterface2", L"{0E5ED805-ABA6-49C3-8F9A-2B8C889C4FA8}");
    if (status == ERROR_SUCCESS) status = setRegString(apoKey, L"APOInterface3", L"{5FA00F27-ADD6-499A-8A9D-6B98521FA75B}");

    RegCloseKey(apoKey);
    return HRESULT_FROM_WIN32(status);
}

STDAPI DllUnregisterServer() {
    const LONG s1 = RegDeleteTreeW(HKEY_LOCAL_MACHINE, clsidKeyPath().c_str());
    const LONG s2 = RegDeleteTreeW(HKEY_LOCAL_MACHINE, apoKeyPath().c_str());

    if (s1 != ERROR_SUCCESS && s1 != ERROR_FILE_NOT_FOUND) {
        return HRESULT_FROM_WIN32(s1);
    }
    if (s2 != ERROR_SUCCESS && s2 != ERROR_FILE_NOT_FOUND) {
        return HRESULT_FROM_WIN32(s2);
    }
    return S_OK;
}

#endif // _WIN32
