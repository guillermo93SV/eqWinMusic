#include "eqwin/apoctl/EndpointDiscoveryService.hpp"

#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#include <initguid.h>
#include <mmdeviceapi.h>
#include <functiondiscoverykeys_devpkey.h>
#include <propsys.h>

#include <algorithm>
#include <cwctype>

namespace eqwin::apoctl {

namespace {

[[nodiscard]] std::wstring toLowerCopy(std::wstring value) {
    std::transform(value.begin(), value.end(), value.begin(),
                   [](wchar_t c) { return static_cast<wchar_t>(std::towlower(c)); });
    return value;
}

[[nodiscard]] std::wstring readFriendlyName(IMMDevice* device) {
    if (device == nullptr) {
        return L"(unknown)";
    }

    IPropertyStore* props = nullptr;
    if (FAILED(device->OpenPropertyStore(STGM_READ, &props)) || props == nullptr) {
        return L"(unknown)";
    }

    PROPVARIANT var{};
    PropVariantInit(&var);
    std::wstring result = L"(unknown)";
    if (SUCCEEDED(props->GetValue(PKEY_Device_FriendlyName, &var)) &&
        var.vt == VT_LPWSTR && var.pwszVal != nullptr) {
        result = var.pwszVal;
    }
    PropVariantClear(&var);
    props->Release();
    return result;
}

[[nodiscard]] std::wstring readDeviceId(IMMDevice* device) {
    if (device == nullptr) {
        return {};
    }
    LPWSTR rawId = nullptr;
    if (FAILED(device->GetId(&rawId)) || rawId == nullptr) {
        return {};
    }
    std::wstring id(rawId);
    CoTaskMemFree(rawId);
    return id;
}

} // namespace

std::wstring EndpointDiscoveryService::normalizeGuid(const std::wstring& rawGuid) {
    if (rawGuid.empty()) {
        return {};
    }
    std::wstring trimmed = rawGuid;
    if (trimmed.front() != L'{') {
        trimmed.insert(trimmed.begin(), L'{');
    }
    if (trimmed.back() != L'}') {
        trimmed.push_back(L'}');
    }
    return toLowerCopy(trimmed);
}

std::wstring EndpointDiscoveryService::extractGuidFromEndpointId(const std::wstring& endpointId) {
    const size_t dotPos = endpointId.rfind(L'.');
    const std::wstring suffix = (dotPos != std::wstring::npos) ? endpointId.substr(dotPos + 1u) : endpointId;
    return normalizeGuid(suffix);
}

bool EndpointDiscoveryService::listRenderEndpoints(std::vector<AudioEndpointInfo>& outEndpoints,
                                                   std::wstring& outError) const {
    outEndpoints.clear();

    IMMDeviceEnumerator* enumerator = nullptr;
    HRESULT hr = CoCreateInstance(
        __uuidof(MMDeviceEnumerator), nullptr, CLSCTX_ALL,
        __uuidof(IMMDeviceEnumerator), reinterpret_cast<void**>(&enumerator));
    if (FAILED(hr) || enumerator == nullptr) {
        outError = L"Failed to create MMDeviceEnumerator.";
        return false;
    }

    std::wstring defaultId;
    IMMDevice* defaultDevice = nullptr;
    if (SUCCEEDED(enumerator->GetDefaultAudioEndpoint(eRender, eConsole, &defaultDevice)) &&
        defaultDevice != nullptr) {
        defaultId = readDeviceId(defaultDevice);
        defaultDevice->Release();
    }

    IMMDeviceCollection* collection = nullptr;
    hr = enumerator->EnumAudioEndpoints(eRender, DEVICE_STATE_ACTIVE, &collection);
    if (FAILED(hr) || collection == nullptr) {
        enumerator->Release();
        outError = L"Failed to enumerate active render endpoints.";
        return false;
    }

    UINT count = 0u;
    (void)collection->GetCount(&count);
    for (UINT i = 0u; i < count; ++i) {
        IMMDevice* device = nullptr;
        if (SUCCEEDED(collection->Item(i, &device)) && device != nullptr) {
            AudioEndpointInfo info{};
            info.id = readDeviceId(device);
            info.deviceGuid = extractGuidFromEndpointId(info.id);
            info.friendlyName = readFriendlyName(device);
            info.isDefault = (!defaultId.empty() && toLowerCopy(info.id) == toLowerCopy(defaultId));
            outEndpoints.push_back(std::move(info));
            device->Release();
        }
    }

    collection->Release();
    enumerator->Release();
    return true;
}

bool EndpointDiscoveryService::getDefaultRenderEndpoint(AudioEndpointInfo& outInfo,
                                                        std::wstring& outError) const {
    std::vector<AudioEndpointInfo> endpoints;
    if (!listRenderEndpoints(endpoints, outError)) {
        return false;
    }

    for (const auto& ep : endpoints) {
        if (ep.isDefault) {
            outInfo = ep;
            return true;
        }
    }

    if (!endpoints.empty()) {
        outInfo = endpoints.front();
        return true;
    }

    outError = L"No active Windows render audio endpoints found.";
    return false;
}

bool EndpointDiscoveryService::findEndpointByGuid(const std::wstring& deviceGuid,
                                                  AudioEndpointInfo& outInfo,
                                                  std::wstring& outError) const {
    const std::wstring normalized = normalizeGuid(deviceGuid);
    std::vector<AudioEndpointInfo> endpoints;
    if (!listRenderEndpoints(endpoints, outError)) {
        return false;
    }

    for (const auto& ep : endpoints) {
        if (ep.deviceGuid == normalized || toLowerCopy(ep.id) == toLowerCopy(deviceGuid)) {
            outInfo = ep;
            return true;
        }
    }

    outError = L"Render endpoint not found for GUID: " + deviceGuid;
    return false;
}

} // namespace eqwin::apoctl
