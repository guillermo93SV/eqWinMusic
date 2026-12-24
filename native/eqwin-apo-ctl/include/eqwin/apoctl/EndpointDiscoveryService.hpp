#pragma once

#include <string>
#include <vector>

namespace eqwin::apoctl {

struct AudioEndpointInfo {
    std::wstring id;
    std::wstring deviceGuid;
    std::wstring friendlyName;
    bool isDefault = false;
};

class EndpointDiscoveryService {
public:
    [[nodiscard]] bool listRenderEndpoints(std::vector<AudioEndpointInfo>& outEndpoints,
                                           std::wstring& outError) const;

    [[nodiscard]] bool getDefaultRenderEndpoint(AudioEndpointInfo& outInfo,
                                                std::wstring& outError) const;

    [[nodiscard]] bool findEndpointByGuid(const std::wstring& deviceGuid,
                                          AudioEndpointInfo& outInfo,
                                          std::wstring& outError) const;

    [[nodiscard]] static std::wstring normalizeGuid(const std::wstring& rawGuid);
    [[nodiscard]] static std::wstring extractGuidFromEndpointId(const std::wstring& endpointId);
};

} // namespace eqwin::apoctl
