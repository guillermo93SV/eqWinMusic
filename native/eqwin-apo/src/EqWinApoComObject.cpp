#include "eqwin/apo/EqWinApoComObject.hpp"

#ifdef _WIN32

#include "eqwin/apo/ApoGuidConfig.hpp"
#include "eqwin/apo/FloatAudioMediaType.hpp"

#include <mmreg.h>
#include <ks.h>
#include <ksmedia.h>

#include <cmath>
#include <new>

namespace eqwin::apo {

namespace {

std::atomic<long> gDllObjectCount{0};
std::atomic<long> gDllLockCount{0};

[[nodiscard]] bool isFloat32Format(const UNCOMPRESSEDAUDIOFORMAT& fmt) noexcept {
    return IsEqualGUID(fmt.guidFormatType, KSDATAFORMAT_SUBTYPE_IEEE_FLOAT) &&
           fmt.dwBytesPerSampleContainer == 4u &&
           fmt.dwValidBitsPerSample == 32u;
}

[[nodiscard]] bool isRangeSupported(const UNCOMPRESSEDAUDIOFORMAT& fmt) noexcept {
    return fmt.dwSamplesPerFrame >= kEqWinApoMinChannels &&
           fmt.dwSamplesPerFrame <= kEqWinApoMaxChannels &&
           fmt.fFramesPerSecond >= kEqWinApoMinSampleRate &&
           fmt.fFramesPerSecond <= kEqWinApoMaxSampleRate;
}

} // namespace

void incrementDllObjectCount() noexcept {
    gDllObjectCount.fetch_add(1, std::memory_order_relaxed);
}

void decrementDllObjectCount() noexcept {
    gDllObjectCount.fetch_sub(1, std::memory_order_acq_rel);
}

void incrementDllLockCount() noexcept {
    gDllLockCount.fetch_add(1, std::memory_order_relaxed);
}

void decrementDllLockCount() noexcept {
    gDllLockCount.fetch_sub(1, std::memory_order_acq_rel);
}

bool canDllUnloadNow() noexcept {
    return gDllObjectCount.load(std::memory_order_acquire) == 0 &&
           gDllLockCount.load(std::memory_order_acquire) == 0;
}

EqWinApoComObject::EqWinApoComObject() noexcept {
    incrementDllObjectCount();
}

EqWinApoComObject::~EqWinApoComObject() noexcept {
    decrementDllObjectCount();
}

HRESULT STDMETHODCALLTYPE EqWinApoComObject::QueryInterface(REFIID riid, void** ppvObject) {
    if (ppvObject == nullptr) {
        return E_POINTER;
    }
    *ppvObject = nullptr;

    if (IsEqualIID(riid, __uuidof(IUnknown)) || IsEqualIID(riid, __uuidof(IAudioProcessingObject))) {
        *ppvObject = static_cast<IAudioProcessingObject*>(this);
    } else if (IsEqualIID(riid, __uuidof(IAudioProcessingObjectRT))) {
        *ppvObject = static_cast<IAudioProcessingObjectRT*>(this);
    } else if (IsEqualIID(riid, __uuidof(IAudioProcessingObjectConfiguration))) {
        *ppvObject = static_cast<IAudioProcessingObjectConfiguration*>(this);
    } else if (IsEqualIID(riid, __uuidof(IAudioSystemEffects))) {
        *ppvObject = static_cast<IAudioSystemEffects*>(this);
    } else if (IsEqualIID(riid, __uuidof(IAudioSystemEffects2))) {
        *ppvObject = static_cast<IAudioSystemEffects2*>(this);
    } else {
        return E_NOINTERFACE;
    }

    AddRef();
    return S_OK;
}

ULONG STDMETHODCALLTYPE EqWinApoComObject::AddRef() {
    return refCount_.fetch_add(1u, std::memory_order_relaxed) + 1u;
}

ULONG STDMETHODCALLTYPE EqWinApoComObject::Release() {
    const ULONG remaining = refCount_.fetch_sub(1u, std::memory_order_acq_rel) - 1u;
    if (remaining == 0u) {
        delete this;
    }
    return remaining;
}

HRESULT STDMETHODCALLTYPE EqWinApoComObject::Reset() {
    pipeline_.reset();
    return S_OK;
}

HRESULT STDMETHODCALLTYPE EqWinApoComObject::GetLatency(HNSTIME* pTime) {
    if (pTime == nullptr) {
        return E_POINTER;
    }
    *pTime = 0;
    return S_OK;
}

HRESULT STDMETHODCALLTYPE EqWinApoComObject::GetRegistrationProperties(APO_REG_PROPERTIES** ppRegProps) {
    if (ppRegProps == nullptr) {
        return E_POINTER;
    }
    *ppRegProps = allocateRegistrationProperties();
    return (*ppRegProps != nullptr) ? S_OK : E_OUTOFMEMORY;
}

HRESULT STDMETHODCALLTYPE EqWinApoComObject::Initialize(UINT32 cbDataSize, BYTE* pbyData) {
    if (initialized_) {
        return APOERR_ALREADY_INITIALIZED;
    }

    if (pbyData != nullptr && cbDataSize >= sizeof(APOInitBaseStruct)) {
        const auto* initBase = reinterpret_cast<const APOInitBaseStruct*>(pbyData);
        if (!IsEqualCLSID(initBase->clsid, kEqWinGfxApoClsid)) {
            return APOERR_INVALID_APO_CLSID;
        }
    }

    initialized_ = true;
    return S_OK;
}

HRESULT STDMETHODCALLTYPE EqWinApoComObject::IsInputFormatSupported(
    IAudioMediaType* pOppositeFormat,
    IAudioMediaType* pRequestedInputFormat,
    IAudioMediaType** ppSupportedInputFormat) {
    return validateFormatPair(pOppositeFormat, pRequestedInputFormat, ppSupportedInputFormat);
}

HRESULT STDMETHODCALLTYPE EqWinApoComObject::IsOutputFormatSupported(
    IAudioMediaType* pOppositeFormat,
    IAudioMediaType* pRequestedOutputFormat,
    IAudioMediaType** ppSupportedOutputFormat) {
    return validateFormatPair(pOppositeFormat, pRequestedOutputFormat, ppSupportedOutputFormat);
}

HRESULT STDMETHODCALLTYPE EqWinApoComObject::GetInputChannelCount(UINT32* pu32ChannelCount) {
    if (pu32ChannelCount == nullptr) {
        return E_POINTER;
    }
    if (!locked_) {
        return APOERR_NOT_INITIALIZED;
    }
    *pu32ChannelCount = channels_;
    return S_OK;
}

HRESULT STDMETHODCALLTYPE EqWinApoComObject::LockForProcess(
    UINT32 u32NumInputConnections,
    APO_CONNECTION_DESCRIPTOR** ppInputConnections,
    UINT32 u32NumOutputConnections,
    APO_CONNECTION_DESCRIPTOR** ppOutputConnections) {
    if (locked_) {
        return APOERR_APO_LOCKED;
    }
    if (u32NumInputConnections != 1u || u32NumOutputConnections != 1u) {
        return APOERR_NUM_CONNECTIONS_INVALID;
    }
    if (ppInputConnections == nullptr || ppOutputConnections == nullptr ||
        ppInputConnections[0] == nullptr || ppOutputConnections[0] == nullptr) {
        return E_POINTER;
    }

    const APO_CONNECTION_DESCRIPTOR* inDesc = ppInputConnections[0];
    const APO_CONNECTION_DESCRIPTOR* outDesc = ppOutputConnections[0];
    if (inDesc->pFormat == nullptr || outDesc->pFormat == nullptr) {
        return APOERR_INVALID_CONNECTION_FORMAT;
    }

    UNCOMPRESSEDAUDIOFORMAT inFmt{};
    UNCOMPRESSEDAUDIOFORMAT outFmt{};
    if (FAILED(inDesc->pFormat->GetUncompressedAudioFormat(&inFmt)) ||
        FAILED(outDesc->pFormat->GetUncompressedAudioFormat(&outFmt))) {
        return APOERR_FORMAT_NOT_SUPPORTED;
    }

    if (!isFloat32Format(inFmt) || !isFloat32Format(outFmt) ||
        !isRangeSupported(inFmt) ||
        inFmt.dwSamplesPerFrame != outFmt.dwSamplesPerFrame ||
        std::abs(inFmt.fFramesPerSecond - outFmt.fFramesPerSecond) >= 1.0f) {
        return APOERR_FORMAT_NOT_SUPPORTED;
    }

    channels_ = inFmt.dwSamplesPerFrame;
    maxFrameCount_ = inDesc->u32MaxFrameCount;
    pipeline_.prepare(static_cast<double>(inFmt.fFramesPerSecond), maxFrameCount_, channels_);
    locked_ = true;
    return S_OK;
}

HRESULT STDMETHODCALLTYPE EqWinApoComObject::UnlockForProcess() {
    if (!locked_) {
        return APOERR_ALREADY_UNLOCKED;
    }
    locked_ = false;
    return S_OK;
}

void STDMETHODCALLTYPE EqWinApoComObject::APOProcess(
    UINT32 u32NumInputConnections,
    APO_CONNECTION_PROPERTY** ppInputConnections,
    UINT32 u32NumOutputConnections,
    APO_CONNECTION_PROPERTY** ppOutputConnections) {
    if (u32NumInputConnections != 1u || u32NumOutputConnections != 1u ||
        ppInputConnections == nullptr || ppOutputConnections == nullptr ||
        ppInputConnections[0] == nullptr || ppOutputConnections[0] == nullptr) {
        return;
    }

    const APO_CONNECTION_PROPERTY* inConn = ppInputConnections[0];
    APO_CONNECTION_PROPERTY* outConn = ppOutputConnections[0];
    const UINT32 frameCount = inConn->u32ValidFrameCount;

    if (inConn->u32BufferFlags == BUFFER_SILENT) {
        outConn->u32ValidFrameCount = frameCount;
        outConn->u32BufferFlags = BUFFER_SILENT;
        return;
    }

    if (inConn->u32BufferFlags != BUFFER_VALID || frameCount == 0u) {
        outConn->u32ValidFrameCount = 0u;
        outConn->u32BufferFlags = BUFFER_INVALID;
        return;
    }

    const auto* input = reinterpret_cast<const float*>(inConn->pBuffer);
    auto* output = reinterpret_cast<float*>(outConn->pBuffer);

    pipeline_.process(input, output, static_cast<size_t>(frameCount), static_cast<size_t>(channels_));

    outConn->u32ValidFrameCount = frameCount;
    outConn->u32BufferFlags = BUFFER_VALID;
}

UINT32 STDMETHODCALLTYPE EqWinApoComObject::CalcInputFrames(UINT32 u32OutputFrameCount) {
    return u32OutputFrameCount;
}

UINT32 STDMETHODCALLTYPE EqWinApoComObject::CalcOutputFrames(UINT32 u32InputFrameCount) {
    return u32InputFrameCount;
}

HRESULT STDMETHODCALLTYPE EqWinApoComObject::GetEffectsList(
    LPGUID* ppEffectsIds,
    UINT* pcEffects,
    HANDLE Event) {
    (void)Event;
    if (ppEffectsIds == nullptr || pcEffects == nullptr) {
        return E_POINTER;
    }
    *ppEffectsIds = nullptr;
    *pcEffects = 0u;
    return S_OK;
}

HRESULT EqWinApoComObject::validateFormatPair(
    IAudioMediaType* oppositeFormat,
    IAudioMediaType* requestedFormat,
    IAudioMediaType** supportedFormat) noexcept {
    if (requestedFormat == nullptr || supportedFormat == nullptr) {
        return E_POINTER;
    }
    *supportedFormat = nullptr;

    BOOL compressed = TRUE;
    if (FAILED(requestedFormat->IsCompressedFormat(&compressed)) || compressed) {
        return APOERR_FORMAT_NOT_SUPPORTED;
    }

    UNCOMPRESSEDAUDIOFORMAT reqFmt{};
    if (FAILED(requestedFormat->GetUncompressedAudioFormat(&reqFmt)) || !isRangeSupported(reqFmt)) {
        return APOERR_FORMAT_NOT_SUPPORTED;
    }

    UNCOMPRESSEDAUDIOFORMAT targetFmt = reqFmt;
    bool exactMatch = isFloat32Format(reqFmt);

    if (oppositeFormat != nullptr) {
        UNCOMPRESSEDAUDIOFORMAT oppFmt{};
        if (FAILED(oppositeFormat->GetUncompressedAudioFormat(&oppFmt)) || !isRangeSupported(oppFmt)) {
            return APOERR_FORMAT_NOT_SUPPORTED;
        }
        if (reqFmt.dwSamplesPerFrame != oppFmt.dwSamplesPerFrame ||
            std::abs(reqFmt.fFramesPerSecond - oppFmt.fFramesPerSecond) >= 1.0f) {
            exactMatch = false;
            targetFmt.dwSamplesPerFrame = oppFmt.dwSamplesPerFrame;
            targetFmt.fFramesPerSecond = oppFmt.fFramesPerSecond;
            targetFmt.dwChannelMask = oppFmt.dwChannelMask;
        }
    }

    if (exactMatch) {
        requestedFormat->AddRef();
        *supportedFormat = requestedFormat;
        return S_OK;
    }

    auto* suggested = new (std::nothrow) FloatAudioMediaType(
        targetFmt.dwSamplesPerFrame, targetFmt.fFramesPerSecond, targetFmt.dwChannelMask);
    if (suggested == nullptr) {
        return E_OUTOFMEMORY;
    }

    *supportedFormat = suggested;
    return S_FALSE;
}

} // namespace eqwin::apo

#endif // _WIN32
