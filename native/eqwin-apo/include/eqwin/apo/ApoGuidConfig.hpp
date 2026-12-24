#pragma once

#include <cstdint>

#ifdef _WIN32
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#include <audioenginebaseapo.h>
#include <combaseapi.h>
#include <cwchar>
#endif

namespace eqwin::apo {

// Fixed CLSID shared across eqwin_apo.dll, eqwin_apo_ctl.exe, and Rust ApoStatusInspector.
inline constexpr const wchar_t* kEqWinGfxApoClsidString = L"{7E3A4C91-5B2D-4F8E-9A14-3C8B2D6E1F05}";
inline constexpr const wchar_t* kEqWinGfxApoFriendlyName = L"eqWinMusic GFX Audio Processing Object";
inline constexpr const wchar_t* kEqWinGfxApoCopyright = L"Copyright (c) eqWinMusic Contributors";

inline constexpr uint32_t kEqWinApoMajorVersion = 1u;
inline constexpr uint32_t kEqWinApoMinorVersion = 0u;
inline constexpr uint32_t kEqWinApoMinChannels = 1u;
inline constexpr uint32_t kEqWinApoMaxChannels = 8u;
inline constexpr float kEqWinApoMinSampleRate = 8000.0f;
inline constexpr float kEqWinApoMaxSampleRate = 384000.0f;

#ifdef _WIN32

// {7E3A4C91-5B2D-4F8E-9A14-3C8B2D6E1F05}
inline constexpr CLSID kEqWinGfxApoClsid = {
    0x7E3A4C91u,
    0x5B2Du,
    0x4F8Eu,
    {0x9Au, 0x14u, 0x3Cu, 0x8Bu, 0x2Du, 0x6Eu, 0x1Fu, 0x05u}
};

inline constexpr uint32_t kEqWinApoInterfaceCount = 5u;

inline constexpr APO_FLAG kEqWinApoFlags = static_cast<APO_FLAG>(
    APO_FLAG_INPLACE |
    APO_FLAG_SAMPLESPERFRAME_MUST_MATCH |
    APO_FLAG_FRAMESPERSECOND_MUST_MATCH |
    APO_FLAG_BITSPERSAMPLE_MUST_MATCH);

[[nodiscard]] inline APO_REG_PROPERTIES* allocateRegistrationProperties() noexcept {
    const size_t totalBytes =
        sizeof(APO_REG_PROPERTIES) + (kEqWinApoInterfaceCount - 1u) * sizeof(IID);

    auto* props = static_cast<APO_REG_PROPERTIES*>(CoTaskMemAlloc(totalBytes));
    if (props == nullptr) {
        return nullptr;
    }

    ZeroMemory(props, totalBytes);
    props->clsid = kEqWinGfxApoClsid;
    props->Flags = kEqWinApoFlags;
    wcsncpy_s(props->szFriendlyName, kEqWinGfxApoFriendlyName, _TRUNCATE);
    wcsncpy_s(props->szCopyrightInfo, kEqWinGfxApoCopyright, _TRUNCATE);
    props->u32MajorVersion = kEqWinApoMajorVersion;
    props->u32MinorVersion = kEqWinApoMinorVersion;
    props->u32MinInputConnections = 1u;
    props->u32MaxInputConnections = 1u;
    props->u32MinOutputConnections = 1u;
    props->u32MaxOutputConnections = 1u;
    props->u32MaxInstances = 0xFFFFFFFFu;
    props->u32NumAPOInterfaces = kEqWinApoInterfaceCount;
    props->iidAPOInterfaceList[0] = __uuidof(IAudioProcessingObject);
    props->iidAPOInterfaceList[1] = __uuidof(IAudioProcessingObjectRT);
    props->iidAPOInterfaceList[2] = __uuidof(IAudioProcessingObjectConfiguration);
    props->iidAPOInterfaceList[3] = __uuidof(IAudioSystemEffects);
    props->iidAPOInterfaceList[4] = __uuidof(IAudioSystemEffects2);
    return props;
}

#endif // _WIN32

} // namespace eqwin::apo
