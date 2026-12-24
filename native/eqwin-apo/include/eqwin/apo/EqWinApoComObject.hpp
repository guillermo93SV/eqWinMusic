#pragma once

#ifdef _WIN32

#include "eqwin/apo/ApoSessionPipeline.hpp"

#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#include <audioenginebaseapo.h>

#include <atomic>
#include <cstdint>

namespace eqwin::apo {

void incrementDllObjectCount() noexcept;
void decrementDllObjectCount() noexcept;
void incrementDllLockCount() noexcept;
void decrementDllLockCount() noexcept;
[[nodiscard]] bool canDllUnloadNow() noexcept;

class EqWinApoComObject final : public IAudioProcessingObject,
                                public IAudioProcessingObjectRT,
                                public IAudioProcessingObjectConfiguration,
                                public IAudioSystemEffects2 {
public:
    EqWinApoComObject() noexcept;

    // IUnknown
    HRESULT STDMETHODCALLTYPE QueryInterface(REFIID riid, void** ppvObject) override;
    ULONG STDMETHODCALLTYPE AddRef() override;
    ULONG STDMETHODCALLTYPE Release() override;

    // IAudioProcessingObject
    HRESULT STDMETHODCALLTYPE Reset() override;
    HRESULT STDMETHODCALLTYPE GetLatency(HNSTIME* pTime) override;
    HRESULT STDMETHODCALLTYPE GetRegistrationProperties(APO_REG_PROPERTIES** ppRegProps) override;
    HRESULT STDMETHODCALLTYPE Initialize(UINT32 cbDataSize, BYTE* pbyData) override;
    HRESULT STDMETHODCALLTYPE IsInputFormatSupported(
        IAudioMediaType* pOppositeFormat,
        IAudioMediaType* pRequestedInputFormat,
        IAudioMediaType** ppSupportedInputFormat) override;
    HRESULT STDMETHODCALLTYPE IsOutputFormatSupported(
        IAudioMediaType* pOppositeFormat,
        IAudioMediaType* pRequestedOutputFormat,
        IAudioMediaType** ppSupportedOutputFormat) override;
    HRESULT STDMETHODCALLTYPE GetInputChannelCount(UINT32* pu32ChannelCount) override;

    // IAudioProcessingObjectConfiguration
    HRESULT STDMETHODCALLTYPE LockForProcess(
        UINT32 u32NumInputConnections,
        APO_CONNECTION_DESCRIPTOR** ppInputConnections,
        UINT32 u32NumOutputConnections,
        APO_CONNECTION_DESCRIPTOR** ppOutputConnections) override;
    HRESULT STDMETHODCALLTYPE UnlockForProcess() override;

    // IAudioProcessingObjectRT
    void STDMETHODCALLTYPE APOProcess(
        UINT32 u32NumInputConnections,
        APO_CONNECTION_PROPERTY** ppInputConnections,
        UINT32 u32NumOutputConnections,
        APO_CONNECTION_PROPERTY** ppOutputConnections) override;
    UINT32 STDMETHODCALLTYPE CalcInputFrames(UINT32 u32OutputFrameCount) override;
    UINT32 STDMETHODCALLTYPE CalcOutputFrames(UINT32 u32InputFrameCount) override;

    // IAudioSystemEffects2
    HRESULT STDMETHODCALLTYPE GetEffectsList(
        LPGUID* ppEffectsIds,
        UINT* pcEffects,
        HANDLE Event) override;

private:
    ~EqWinApoComObject() noexcept;

    [[nodiscard]] static HRESULT validateFormatPair(
        IAudioMediaType* oppositeFormat,
        IAudioMediaType* requestedFormat,
        IAudioMediaType** supportedFormat) noexcept;

    std::atomic<ULONG> refCount_{1u};
    ApoSessionPipeline pipeline_{};
    UINT32 channels_ = 0u;
    UINT32 maxFrameCount_ = 0u;
    bool initialized_ = false;
    bool locked_ = false;
};

} // namespace eqwin::apo

#endif // _WIN32
