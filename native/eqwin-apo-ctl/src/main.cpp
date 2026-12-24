#include "eqwin/apo/ApoGuidConfig.hpp"
#include "eqwin/apoctl/ApoEndpointInstaller.hpp"
#include "eqwin/apoctl/ComRegistrationService.hpp"
#include "eqwin/apoctl/EndpointDiscoveryService.hpp"
#include "eqwin/apoctl/FxPropertiesBackupStore.hpp"

#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#include <objbase.h>

#include <iostream>
#include <string>
#include <vector>

namespace {

class ComScope {
public:
    ComScope() noexcept {
        initialized_ = SUCCEEDED(CoInitializeEx(nullptr, COINIT_MULTITHREADED));
    }
    ~ComScope() noexcept {
        if (initialized_) {
            CoUninitialize();
        }
    }
    ComScope(const ComScope&) = delete;
    ComScope& operator=(const ComScope&) = delete;

private:
    bool initialized_ = false;
};

void printUsage() {
    std::wcout
        << L"eqwin_apo_ctl - Safe eqWinMusic GFX APO Registration & FxProperties Manager\n"
        << L"CLSID: " << eqwin::apo::kEqWinGfxApoClsidString << L"\n\n"
        << L"Usage:\n"
        << L"  eqwin_apo_ctl list\n"
        << L"  eqwin_apo_ctl status\n"
        << L"  eqwin_apo_ctl install --dll <path> [--device <guid>] [--no-restart]\n"
        << L"  eqwin_apo_ctl uninstall [--device <guid>] [--no-restart]\n";
}

int handleList(const eqwin::apoctl::EndpointDiscoveryService& discovery,
               const eqwin::apoctl::ApoEndpointInstaller& installer,
               const eqwin::apoctl::FxPropertiesBackupStore& backups) {
    std::vector<eqwin::apoctl::AudioEndpointInfo> endpoints;
    std::wstring error;
    if (!discovery.listRenderEndpoints(endpoints, error)) {
        std::wcerr << L"[ERROR] " << error << L"\n";
        return 1;
    }

    for (const auto& ep : endpoints) {
        const bool attached = installer.isAttachedToEndpoint(ep.deviceGuid);
        const bool hasBackup = backups.hasBackup(ep.deviceGuid);
        std::wcout << (ep.isDefault ? L"* " : L"  ")
                   << ep.deviceGuid << L"  " << ep.friendlyName
                   << L"  [apo=" << (attached ? L"attached" : L"none")
                   << L", backup=" << (hasBackup ? L"yes" : L"no") << L"]\n";
    }
    return 0;
}

int handleStatus(const eqwin::apoctl::ComRegistrationService& reg,
                 const eqwin::apoctl::EndpointDiscoveryService& discovery,
                 const eqwin::apoctl::ApoEndpointInstaller& installer,
                 const eqwin::apoctl::FxPropertiesBackupStore& backups) {
    std::wstring dllPath;
    const bool registered = reg.isRegistered(&dllPath);
    std::wcout << L"APO CLSID:        " << eqwin::apo::kEqWinGfxApoClsidString << L"\n";
    std::wcout << L"COM Registered:   " << (registered ? L"YES" : L"NO") << L"\n";
    if (!dllPath.empty()) {
        std::wcout << L"Registered DLL:   " << dllPath << L"\n";
    }
    std::wcout << L"Backup Directory: " << backups.backupDirectory().wstring() << L"\n\n";
    std::wcout << L"Active Render Endpoints:\n";
    return handleList(discovery, installer, backups);
}

int handleInstall(int argc,
                  wchar_t* argv[],
                  const eqwin::apoctl::ComRegistrationService& reg,
                  const eqwin::apoctl::EndpointDiscoveryService& discovery,
                  const eqwin::apoctl::ApoEndpointInstaller& installer) {
    std::wstring dllPath;
    std::wstring deviceGuid;
    bool restartAudio = true;

    for (int i = 2; i < argc; ++i) {
        const std::wstring arg = argv[i];
        if (arg == L"--dll" && i + 1 < argc) {
            dllPath = argv[++i];
        } else if (arg == L"--device" && i + 1 < argc) {
            deviceGuid = argv[++i];
        } else if (arg == L"--no-restart") {
            restartAudio = false;
        }
    }

    if (dllPath.empty()) {
        std::wcerr << L"[ERROR] Missing required --dll <path> argument.\n";
        return 2;
    }

    std::wstring error;
    if (!reg.registerDll(dllPath, error)) {
        std::wcerr << L"[ERROR] " << error << L"\n";
        return 1;
    }
    std::wcout << L"[OK] Registered COM APO DLL: " << dllPath << L"\n";

    eqwin::apoctl::AudioEndpointInfo target{};
    const bool found = deviceGuid.empty()
                           ? discovery.getDefaultRenderEndpoint(target, error)
                           : discovery.findEndpointByGuid(deviceGuid, target, error);
    if (!found) {
        std::wcerr << L"[ERROR] " << error << L"\n";
        return 1;
    }

    if (!installer.attachToEndpoint(target.deviceGuid, error)) {
        std::wcerr << L"[ERROR] " << error << L"\n";
        return 1;
    }
    std::wcout << L"[OK] Attached GFX APO to endpoint " << target.deviceGuid
               << L" (" << target.friendlyName << L")\n";

    if (restartAudio) {
        if (!installer.restartAudioService(error)) {
            std::wcerr << L"[WARN] " << error << L"\n";
            return 1;
        }
        std::wcout << L"[OK] Restarted Windows Audio service (Audiosrv).\n";
    }
    return 0;
}

int handleUninstall(int argc,
                    wchar_t* argv[],
                    const eqwin::apoctl::ComRegistrationService& reg,
                    const eqwin::apoctl::EndpointDiscoveryService& discovery,
                    const eqwin::apoctl::ApoEndpointInstaller& installer) {
    std::wstring deviceGuid;
    bool restartAudio = true;

    for (int i = 2; i < argc; ++i) {
        const std::wstring arg = argv[i];
        if (arg == L"--device" && i + 1 < argc) {
            deviceGuid = argv[++i];
        } else if (arg == L"--no-restart") {
            restartAudio = false;
        }
    }

    std::wstring error;
    if (!deviceGuid.empty()) {
        if (!installer.detachFromEndpoint(deviceGuid, error)) {
            std::wcerr << L"[ERROR] " << error << L"\n";
            return 1;
        }
        std::wcout << L"[OK] Restored FxProperties for endpoint " << deviceGuid << L"\n";
    } else {
        std::vector<eqwin::apoctl::AudioEndpointInfo> endpoints;
        if (discovery.listRenderEndpoints(endpoints, error)) {
            for (const auto& ep : endpoints) {
                if (installer.isAttachedToEndpoint(ep.deviceGuid)) {
                    if (!installer.detachFromEndpoint(ep.deviceGuid, error)) {
                        std::wcerr << L"[ERROR] " << error << L"\n";
                        return 1;
                    }
                    std::wcout << L"[OK] Restored FxProperties for endpoint " << ep.deviceGuid << L"\n";
                }
            }
        }
    }

    if (!reg.unregisterDll(error)) {
        std::wcerr << L"[ERROR] " << error << L"\n";
        return 1;
    }
    std::wcout << L"[OK] Unregistered COM APO CLSID.\n";

    if (restartAudio) {
        if (!installer.restartAudioService(error)) {
            std::wcerr << L"[WARN] " << error << L"\n";
            return 1;
        }
        std::wcout << L"[OK] Restarted Windows Audio service (Audiosrv).\n";
    }
    return 0;
}

} // namespace

int wmain(int argc, wchar_t* argv[]) {
    if (argc < 2) {
        printUsage();
        return 0;
    }

    ComScope comScope;
    const eqwin::apoctl::ComRegistrationService regService;
    const eqwin::apoctl::EndpointDiscoveryService discoveryService;
    const eqwin::apoctl::FxPropertiesBackupStore backupStore;
    const eqwin::apoctl::ApoEndpointInstaller installer(backupStore);

    const std::wstring command = argv[1];
    if (command == L"list") {
        return handleList(discoveryService, installer, backupStore);
    }
    if (command == L"status") {
        return handleStatus(regService, discoveryService, installer, backupStore);
    }
    if (command == L"install") {
        return handleInstall(argc, argv, regService, discoveryService, installer);
    }
    if (command == L"uninstall") {
        return handleUninstall(argc, argv, regService, discoveryService, installer);
    }

    printUsage();
    return 2;
}
