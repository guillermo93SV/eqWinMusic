#include "eqwin/apoctl/FxPropertiesBackupStore.hpp"

#include "eqwin/apoctl/EndpointDiscoveryService.hpp"

#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>

#include <fstream>
#include <sstream>

namespace eqwin::apoctl {

namespace {

[[nodiscard]] std::string wideToUtf8(const std::wstring& input) {
    if (input.empty()) {
        return {};
    }
    const int needed = WideCharToMultiByte(
        CP_UTF8, 0, input.c_str(), static_cast<int>(input.size()), nullptr, 0, nullptr, nullptr);
    if (needed <= 0) {
        return {};
    }
    std::string out(static_cast<size_t>(needed), '\0');
    (void)WideCharToMultiByte(
        CP_UTF8, 0, input.c_str(), static_cast<int>(input.size()), out.data(), needed, nullptr, nullptr);
    return out;
}

[[nodiscard]] std::wstring utf8ToWide(const std::string& input) {
    if (input.empty()) {
        return {};
    }
    const int needed = MultiByteToWideChar(
        CP_UTF8, 0, input.c_str(), static_cast<int>(input.size()), nullptr, 0);
    if (needed <= 0) {
        return {};
    }
    std::wstring out(static_cast<size_t>(needed), L'\0');
    (void)MultiByteToWideChar(
        CP_UTF8, 0, input.c_str(), static_cast<int>(input.size()), out.data(), needed);
    return out;
}

[[nodiscard]] std::string escapeJson(const std::string& text) {
    std::string escaped;
    escaped.reserve(text.size() + 8u);
    for (char c : text) {
        if (c == '\\' || c == '"') {
            escaped.push_back('\\');
        }
        escaped.push_back(c);
    }
    return escaped;
}

[[nodiscard]] std::string unescapeJson(const std::string& text) {
    std::string out;
    out.reserve(text.size());
    for (size_t i = 0u; i < text.size(); ++i) {
        if (text[i] == '\\' && i + 1u < text.size()) {
            ++i;
        }
        out.push_back(text[i]);
    }
    return out;
}

[[nodiscard]] bool extractJsonString(const std::string& json,
                                     const std::string& fieldName,
                                     std::string& outValue,
                                     bool& outIsNull) {
    const std::string needle = "\"" + fieldName + "\"";
    const size_t keyPos = json.find(needle);
    if (keyPos == std::string::npos) {
        return false;
    }

    size_t pos = json.find(':', keyPos + needle.size());
    if (pos == std::string::npos) {
        return false;
    }
    ++pos;
    while (pos < json.size() && (json[pos] == ' ' || json[pos] == '\t' || json[pos] == '\r' || json[pos] == '\n')) {
        ++pos;
    }

    if (json.compare(pos, 4u, "null") == 0) {
        outIsNull = true;
        outValue.clear();
        return true;
    }

    if (pos >= json.size() || json[pos] != '"') {
        return false;
    }
    ++pos;

    std::string raw;
    while (pos < json.size()) {
        if (json[pos] == '\\' && pos + 1u < json.size()) {
            raw.push_back(json[pos]);
            raw.push_back(json[pos + 1u]);
            pos += 2u;
            continue;
        }
        if (json[pos] == '"') {
            outIsNull = false;
            outValue = unescapeJson(raw);
            return true;
        }
        raw.push_back(json[pos++]);
    }
    return false;
}

} // namespace

std::wstring FxPropertiesBackupStore::fxPropertiesRegistryPath(const std::wstring& deviceGuid) {
    const std::wstring norm = EndpointDiscoveryService::normalizeGuid(deviceGuid);
    return L"SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\MMDevices\\Audio\\Render\\" +
           norm + L"\\FxProperties";
}

std::filesystem::path FxPropertiesBackupStore::backupDirectory() const {
    wchar_t programData[MAX_PATH]{};
    const DWORD len = GetEnvironmentVariableW(L"PROGRAMDATA", programData, MAX_PATH);
    std::filesystem::path root = (len > 0u && len < MAX_PATH)
                                     ? std::filesystem::path(programData)
                                     : std::filesystem::path(L"C:\\ProgramData");
    return root / L"eqWinMusic" / L"backups";
}

std::filesystem::path FxPropertiesBackupStore::backupPathForDevice(const std::wstring& deviceGuid) const {
    const std::wstring norm = EndpointDiscoveryService::normalizeGuid(deviceGuid);
    return backupDirectory() / (norm + L".json");
}

bool FxPropertiesBackupStore::hasBackup(const std::wstring& deviceGuid) const {
    std::error_code ec;
    return std::filesystem::exists(backupPathForDevice(deviceGuid), ec);
}

bool FxPropertiesBackupStore::captureFromRegistry(const std::wstring& deviceGuid,
                                                  FxPropertiesBackup& outBackup,
                                                  std::wstring& outError) const {
    outBackup.deviceGuid = EndpointDiscoveryService::normalizeGuid(deviceGuid);
    outBackup.entries.clear();

    HKEY fxKey = nullptr;
    const LONG status = RegOpenKeyExW(
        HKEY_LOCAL_MACHINE, fxPropertiesRegistryPath(outBackup.deviceGuid).c_str(),
        0u, KEY_READ, &fxKey);
    if (status != ERROR_SUCCESS) {
        outError = L"Unable to open FxProperties registry key for device " + outBackup.deviceGuid +
                   L" (Win32 error " + std::to_wstring(status) + L").";
        return false;
    }

    for (const wchar_t* keyName : kTrackedFxKeys) {
        FxPropertyEntry entry{};
        entry.keyName = keyName;

        wchar_t valueBuf[512]{};
        DWORD bytes = sizeof(valueBuf);
        DWORD type = 0u;
        const LONG queryStatus = RegQueryValueExW(
            fxKey, keyName, nullptr, &type, reinterpret_cast<LPBYTE>(valueBuf), &bytes);
        if (queryStatus == ERROR_SUCCESS && (type == REG_SZ || type == REG_EXPAND_SZ)) {
            entry.existed = true;
            entry.value = valueBuf;
        }
        outBackup.entries.push_back(std::move(entry));
    }

    RegCloseKey(fxKey);
    return true;
}

bool FxPropertiesBackupStore::saveBackup(const FxPropertiesBackup& backup,
                                         std::wstring& outError) const {
    std::error_code ec;
    std::filesystem::create_directories(backupDirectory(), ec);
    if (ec) {
        outError = L"Failed to create backup directory: " + backupDirectory().wstring();
        return false;
    }

    const std::filesystem::path target = backupPathForDevice(backup.deviceGuid);
    std::ofstream file(target, std::ios::out | std::ios::trunc | std::ios::binary);
    if (!file.is_open()) {
        outError = L"Failed to open backup file for writing: " + target.wstring();
        return false;
    }

    file << "{\n";
    file << "  \"device_guid\": \"" << escapeJson(wideToUtf8(backup.deviceGuid)) << "\",\n";
    file << "  \"fx_properties\": {\n";
    for (size_t i = 0u; i < backup.entries.size(); ++i) {
        const auto& entry = backup.entries[i];
        file << "    \"" << escapeJson(wideToUtf8(entry.keyName)) << "\": ";
        if (entry.existed) {
            file << "\"" << escapeJson(wideToUtf8(entry.value)) << "\"";
        } else {
            file << "null";
        }
        file << ((i + 1u < backup.entries.size()) ? ",\n" : "\n");
    }
    file << "  }\n";
    file << "}\n";

    if (!file.good()) {
        outError = L"Failed while writing backup JSON: " + target.wstring();
        return false;
    }
    return true;
}

bool FxPropertiesBackupStore::loadBackup(const std::wstring& deviceGuid,
                                         FxPropertiesBackup& outBackup,
                                         std::wstring& outError) const {
    const std::filesystem::path source = backupPathForDevice(deviceGuid);
    std::ifstream file(source, std::ios::in | std::ios::binary);
    if (!file.is_open()) {
        outError = L"Backup file not found: " + source.wstring();
        return false;
    }

    std::ostringstream buffer;
    buffer << file.rdbuf();
    const std::string content = buffer.str();

    outBackup.deviceGuid = EndpointDiscoveryService::normalizeGuid(deviceGuid);
    outBackup.entries.clear();

    for (const wchar_t* keyName : kTrackedFxKeys) {
        FxPropertyEntry entry{};
        entry.keyName = keyName;
        std::string utf8Val;
        bool isNull = true;
        if (extractJsonString(content, wideToUtf8(keyName), utf8Val, isNull)) {
            entry.existed = !isNull;
            entry.value = isNull ? L"" : utf8ToWide(utf8Val);
        }
        outBackup.entries.push_back(std::move(entry));
    }

    return true;
}

bool FxPropertiesBackupStore::restoreToRegistry(const FxPropertiesBackup& backup,
                                                std::wstring& outError) const {
    HKEY fxKey = nullptr;
    const LONG status = RegOpenKeyExW(
        HKEY_LOCAL_MACHINE, fxPropertiesRegistryPath(backup.deviceGuid).c_str(),
        0u, KEY_SET_VALUE, &fxKey);
    if (status != ERROR_SUCCESS) {
        outError = L"Unable to open FxProperties for restore (Win32 error " +
                   std::to_wstring(status) + L"; run as Administrator).";
        return false;
    }

    for (const auto& entry : backup.entries) {
        if (entry.existed) {
            const DWORD bytes = static_cast<DWORD>((entry.value.size() + 1u) * sizeof(wchar_t));
            const LONG s = RegSetValueExW(
                fxKey, entry.keyName.c_str(), 0u, REG_SZ,
                reinterpret_cast<const BYTE*>(entry.value.c_str()), bytes);
            if (s != ERROR_SUCCESS) {
                RegCloseKey(fxKey);
                outError = L"Failed restoring FxProperties key " + entry.keyName;
                return false;
            }
        } else {
            const LONG s = RegDeleteValueW(fxKey, entry.keyName.c_str());
            if (s != ERROR_SUCCESS && s != ERROR_FILE_NOT_FOUND) {
                RegCloseKey(fxKey);
                outError = L"Failed removing added FxProperties key " + entry.keyName;
                return false;
            }
        }
    }

    RegCloseKey(fxKey);
    return true;
}

bool FxPropertiesBackupStore::removeBackup(const std::wstring& deviceGuid) const {
    std::error_code ec;
    return std::filesystem::remove(backupPathForDevice(deviceGuid), ec);
}

} // namespace eqwin::apoctl
