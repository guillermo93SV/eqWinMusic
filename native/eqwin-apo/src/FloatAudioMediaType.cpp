#include "eqwin/apo/FloatAudioMediaType.hpp"

#ifdef _WIN32

#include <cmath>
#include <cstring>

namespace eqwin::apo {

namespace {

[[nodiscard]] DWORD defaultChannelMaskForCount(uint32_t channels) noexcept {
    switch (channels) {
        case 1u: return SPEAKER_FRONT_CENTER;
        case 2u: return SPEAKER_FRONT_LEFT | SPEAKER_FRONT_RIGHT;
        case 4u: return SPEAKER_FRONT_LEFT | SPEAKER_FRONT_RIGHT | SPEAKER_BACK_LEFT | SPEAKER_BACK_RIGHT;
        case 6u: return KSAUDIO_SPEAKER_5POINT1;
        case 8u: return KSAUDIO_SPEAKER_7POINT1_SURROUND;
        default: return 0u;
    }
}

} // namespace

FloatAudioMediaType::FloatAudioMediaType(uint32_t channels, float sampleRate, DWORD channelMask) noexcept {
    const WORD ch = static_cast<WORD>(channels);
    const DWORD rate = static_cast<DWORD>(std::lround(sampleRate));
    const DWORD effectiveMask = (channelMask != 0u) ? channelMask : defaultChannelMaskForCount(channels);

    format_.Format.wFormatTag = WAVE_FORMAT_EXTENSIBLE;
    format_.Format.nChannels = ch;
    format_.Format.nSamplesPerSec = rate;
    format_.Format.wBitsPerSample = 32u;
    format_.Format.nBlockAlign = static_cast<WORD>(ch * 4u);
    format_.Format.nAvgBytesPerSec = rate * static_cast<DWORD>(format_.Format.nBlockAlign);
    format_.Format.cbSize = sizeof(WAVEFORMATEXTENSIBLE) - sizeof(WAVEFORMATEX);
    format_.Samples.wValidBitsPerSample = 32u;
    format_.dwChannelMask = effectiveMask;
    format_.SubFormat = KSDATAFORMAT_SUBTYPE_IEEE_FLOAT;

    uncompressed_.guidFormatType = KSDATAFORMAT_SUBTYPE_IEEE_FLOAT;
    uncompressed_.dwSamplesPerFrame = channels;
    uncompressed_.dwBytesPerSampleContainer = 4u;
    uncompressed_.dwValidBitsPerSample = 32u;
    uncompressed_.fFramesPerSecond = sampleRate;
    uncompressed_.dwChannelMask = effectiveMask;
}

HRESULT STDMETHODCALLTYPE FloatAudioMediaType::QueryInterface(REFIID riid, void** ppvObject) {
    if (ppvObject == nullptr) {
        return E_POINTER;
    }
    *ppvObject = nullptr;

    if (IsEqualIID(riid, __uuidof(IUnknown)) || IsEqualIID(riid, __uuidof(IAudioMediaType))) {
        *ppvObject = static_cast<IAudioMediaType*>(this);
        AddRef();
        return S_OK;
    }
    return E_NOINTERFACE;
}

ULONG STDMETHODCALLTYPE FloatAudioMediaType::AddRef() {
    return refCount_.fetch_add(1u, std::memory_order_relaxed) + 1u;
}

ULONG STDMETHODCALLTYPE FloatAudioMediaType::Release() {
    const ULONG remaining = refCount_.fetch_sub(1u, std::memory_order_acq_rel) - 1u;
    if (remaining == 0u) {
        delete this;
    }
    return remaining;
}

HRESULT STDMETHODCALLTYPE FloatAudioMediaType::IsCompressedFormat(BOOL* pfCompressed) {
    if (pfCompressed == nullptr) {
        return E_POINTER;
    }
    *pfCompressed = FALSE;
    return S_OK;
}

HRESULT STDMETHODCALLTYPE FloatAudioMediaType::IsEqual(IAudioMediaType* pIAudioType, DWORD* pdwFlags) {
    if (pIAudioType == nullptr || pdwFlags == nullptr) {
        return E_POINTER;
    }

    *pdwFlags = 0u;
    UNCOMPRESSEDAUDIOFORMAT other{};
    if (FAILED(pIAudioType->GetUncompressedAudioFormat(&other))) {
        return S_FALSE;
    }

    if (IsEqualGUID(other.guidFormatType, uncompressed_.guidFormatType)) {
        *pdwFlags |= AUDIOMEDIATYPE_EQUAL_FORMAT_TYPES;
    }

    if (other.dwSamplesPerFrame == uncompressed_.dwSamplesPerFrame &&
        other.dwBytesPerSampleContainer == uncompressed_.dwBytesPerSampleContainer &&
        other.dwValidBitsPerSample == uncompressed_.dwValidBitsPerSample &&
        std::abs(other.fFramesPerSecond - uncompressed_.fFramesPerSecond) < 1.0f &&
        other.dwChannelMask == uncompressed_.dwChannelMask) {
        *pdwFlags |= AUDIOMEDIATYPE_EQUAL_FORMAT_DATA;
    }

    const DWORD fullMatch = AUDIOMEDIATYPE_EQUAL_FORMAT_TYPES | AUDIOMEDIATYPE_EQUAL_FORMAT_DATA;
    return ((*pdwFlags & fullMatch) == fullMatch) ? S_OK : S_FALSE;
}

const WAVEFORMATEX* STDMETHODCALLTYPE FloatAudioMediaType::GetAudioFormat() {
    return &format_.Format;
}

HRESULT STDMETHODCALLTYPE FloatAudioMediaType::GetUncompressedAudioFormat(
    UNCOMPRESSEDAUDIOFORMAT* pUncompressedAudioFormat) {
    if (pUncompressedAudioFormat == nullptr) {
        return E_POINTER;
    }
    *pUncompressedAudioFormat = uncompressed_;
    return S_OK;
}

} // namespace eqwin::apo

#endif // _WIN32
