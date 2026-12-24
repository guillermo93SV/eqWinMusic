#include "eqwin/apoctl/ApoEndpointInstaller.hpp"

#include "eqwin/apo/ApoGuidConfig.hpp"
#include "eqwin/apoctl/EndpointDiscoveryService.hpp"

#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#include <winsvc.h>

#include <algorithm>
#include <cwctype>

namespace eqwin::apoctl {

namespace {

[[nodiscard]] std::wstring toLowerCopy(std::wstring value) {
    std::transform(value.begin(), value.end(), value.begin(),
                   [](wchar_t c) { return static_cast<wchar_t>(std::towlower(c)); });
    return value;
}

[[nodiscard]] bool waitForServiceState(SC_HANDLE service, DWORD desiredState, DWORD timeoutMs) noexcept {
    const ULONGLONG deadline = GetTickCount64() + timeoutMs;
    SERVICE_STATUS_PROCESS status{};
    DWORD bytesNeeded = 0u;

    while (GetTickCount64() < deadline) {
        if (!QueryServiceStatusEx(service, SC_STATUS_PROCESS_INFO,
                                  reinterpret_cast<LPBYTE>(&status), sizeof(status), &bytesNeeded)) {
            return false;
        }
        if (status.dwCurrentState == desiredState) {
            return true;
        }
        Sleep(200u);
    }
    return false;
}

} // namespace

ApoEndpointInstaller::ApoEndpointInstaller(const FxPropertiesBackupStore& backupStore) noexcept
    : backupStore_(backupStore) {}

bool ApoEndpointInstaller::isAttachedToEndpoint(const std::wstring& deviceGuid) const {
    HKEY fxKey = nullptr;
    const std::wstring regPath = FxPropertiesBackupStore::fxPropertiesRegistryPath(deviceGuid);
    if (RegOpenKeyExW(HKEY_LOCAL_MACHINE, regPath.c_str(), 0u, KEY_READ, &fxKey) != ERROR_SUCCESS) {
        return false;
    }

    const std::wstring targetClsid = toLowerCopy(eqwin::apo::kEqWinGfxApoClsidString);
    const wchar_t* keysToCheck[] = {
        FxPropertiesBackupStore::kEndpointEffectClsid,
        FxPropertiesBackupStore::kPostMixEffectClsid
    };

    bool attached = false;
    for (const wchar_t* keyName : keysToCheck) {
        wchar_t valueBuf[256]{};
        DWORD bytes = sizeof(valueBuf);
        DWORD type = 0u;
        if (RegQueryValueExW(fxKey, keyName, nullptr, &type,
                             reinterpret_cast<LPBYTE>(valueBuf), &bytes) == ERROR_SUCCESS &&
            type == REG_SZ &&
            toLowerCopy(valueBuf) == targetClsid) {
            attached = true;
            break;
        }
    }

    RegCloseKey(fxKey);
    return attached;
}

bool ApoEndpointInstaller::attachToEndpoint(const std::wstring& deviceGuid,
                                            std::wstring& outError) const {
    const std::wstring normGuid = EndpointDiscoveryService::normalizeGuid(deviceGuid);

    // Mandatory safety rule: always back up original FxProperties before modifying registry.
    if (!backupStore_.hasBackup(normGuid) && !isAttachedToEndpoint(normGuid)) {
        FxPropertiesBackup backup{};
        if (!backupStore_.captureFromRegistry(normGuid, backup, outError)) {
            return false;
        }
        if (!backupStore_.saveBackup(backup, outError)) {
            return false;
        }
    }

    HKEY fxKey = nullptr;
    const std::wstring regPath = FxPropertiesBackupStore::fxPropertiesRegistryPath(normGuid);
    LONG status = RegOpenKeyExW(HKEY_LOCAL_MACHINE, regPath.c_str(), 0u, KEY_READ | KEY_SET_VALUE, &fxKey);
    if (status != ERROR_SUCCESS) {
        outError = (status == ERROR_ACCESS_DENIED)
                       ? L"Access denied opening FxProperties (run elevated as Administrator; note SYSTEM/TrustedInstaller ownership may require key ACL adjustment)."
                       : L"Failed opening FxProperties key (Win32 error " + std::to_wstring(status) + L").";
        return false;
    }

    // Detect whether this endpoint uses modern SFX/MFX/EFX (Windows 10/11) or legacy LFX/GFX.
    DWORD probeType = 0u;
    const bool usesModernSfxMfx =
        (RegQueryValueExW(fxKey, FxPropertiesBackupStore::kStreamEffectClsid, nullptr, &probeType, nullptr, nullptr) == ERROR_SUCCESS) ||
        (RegQueryValueExW(fxKey, FxPropertiesBackupStore::kModeEffectClsid, nullptr, &probeType, nullptr, nullptr) == ERROR_SUCCESS);

    const std::wstring clsid(eqwin::apo::kEqWinGfxApoClsidString);
    const DWORD clsidBytes = static_cast<DWORD>((clsid.size() + 1u) * sizeof(wchar_t));

    if (usesModernSfxMfx) {
        // Windows 10/11 modern endpoint: attach to EFX slot (,7) + DEFAULT processing mode.
        status = RegSetValueExW(
            fxKey, FxPropertiesBackupStore::kEndpointEffectClsid, 0u, REG_SZ,
            reinterpret_cast<const BYTE*>(clsid.c_str()), clsidBytes);

        if (status == ERROR_SUCCESS) {
            std::wstring multiMode(FxPropertiesBackupStore::kDefaultProcessingModeGuid);
            multiMode.push_back(L'\0'); // double-null terminated REG_MULTI_SZ
            const DWORD modeBytes = static_cast<DWORD>((multiMode.size() + 1u) * sizeof(wchar_t));
            status = RegSetValueExW(
                fxKey, FxPropertiesBackupStore::kEfxProcessingModes, 0u, REG_MULTI_SZ,
                reinterpret_cast<const BYTE*>(multiMode.c_str()), modeBytes);
        }
    } else {
        // Legacy endpoint: attach to PostMix GFX slot (,2).
        status = RegSetValueExW(
            fxKey, FxPropertiesBackupStore::kPostMixEffectClsid, 0u, REG_SZ,
            reinterpret_cast<const BYTE*>(clsid.c_str()), clsidBytes);
    }

    RegCloseKey(fxKey);
    if (status != ERROR_SUCCESS) {
        outError = L"Failed writing APO endpoint effect CLSID (Win32 error " + std::to_wstring(status) + L").";
        return false;
    }

    return true;
}

bool ApoEndpointInstaller::detachFromEndpoint(const std::wstring& deviceGuid,
                                              std::wstring& outError) const {
    const std::wstring normGuid = EndpointDiscoveryService::normalizeGuid(deviceGuid);

    if (backupStore_.hasBackup(normGuid)) {
        FxPropertiesBackup backup{};
        if (!backupStore_.loadBackup(normGuid, backup, outError)) {
            return false;
        }
        if (!backupStore_.restoreToRegistry(backup, outError)) {
            return false;
        }
        (void)backupStore_.removeBackup(normGuid);
        return true;
    }

    if (!isAttachedToEndpoint(normGuid)) {
        return true;
    }

    HKEY fxKey = nullptr;
    const std::wstring regPath = FxPropertiesBackupStore::fxPropertiesRegistryPath(normGuid);
    const LONG openStatus = RegOpenKeyExW(HKEY_LOCAL_MACHINE, regPath.c_str(), 0u, KEY_SET_VALUE, &fxKey);
    if (openStatus != ERROR_SUCCESS) {
        outError = L"Failed opening FxProperties to detach APO (Win32 error " + std::to_wstring(openStatus) + L").";
        return false;
    }

    const LONG delPost = RegDeleteValueW(fxKey, FxPropertiesBackupStore::kPostMixEffectClsid);
    const LONG delEfx = RegDeleteValueW(fxKey, FxPropertiesBackupStore::kEndpointEffectClsid);
    const LONG delModes = RegDeleteValueW(fxKey, FxPropertiesBackupStore::kEfxProcessingModes);
    RegCloseKey(fxKey);

    auto isOk = [](LONG s) { return s == ERROR_SUCCESS || s == ERROR_FILE_NOT_FOUND; };
    if (!isOk(delPost) || !isOk(delEfx) || !isOk(delModes)) {
        outError = L"Failed deleting APO effect keys from FxProperties.";
        return false;
    }
    return true;
}

bool ApoEndpointInstaller::restartAudioService(std::wstring& outError) const {
    SC_HANDLE scm = OpenSCManagerW(nullptr, nullptr, SC_MANAGER_CONNECT);
    if (scm == nullptr) {
        outError = L"Failed opening Service Control Manager (run as Administrator).";
        return false;
    }

    SC_HANDLE service = OpenServiceW(
        scm, L"Audiosrv", SERVICE_STOP | SERVICE_START | SERVICE_QUERY_STATUS);
    if (service == nullptr) {
        CloseServiceHandle(scm);
        outError = L"Failed opening Audiosrv service (Win32 error " + std::to_wstring(GetLastError()) + L").";
        return false;
    }

    SERVICE_STATUS stopStatus{};
    (void)ControlService(service, SERVICE_CONTROL_STOP, &stopStatus);
    (void)waitForServiceState(service, SERVICE_STOPPED, 10000u);

    const BOOL started = StartServiceW(service, 0u, nullptr);
    const DWORD startErr = GetLastError();
    bool ok = false;
    if (started || startErr == ERROR_SERVICE_ALREADY_RUNNING) {
        ok = waitForServiceState(service, SERVICE_RUNNING, 10000u);
    }

    CloseServiceHandle(service);
    CloseServiceHandle(scm);

    if (!ok) {
        outError = L"Failed to restart Windows Audio service (Audiosrv).";
        return false;
    }
    return true;
}

} // namespace eqwin::apoctl
