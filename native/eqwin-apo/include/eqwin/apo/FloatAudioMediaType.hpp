#pragma once

#ifdef _WIN32

#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#include <audiomediatype.h>
#include <mmreg.h>
#include <ks.h>
#include <ksmedia.h>

#include <atomic>
#include <cstdint>

namespace eqwin::apo {

class FloatAudioMediaType final : public IAudioMediaType {
public:
    FloatAudioMediaType(uint32_t channels, float sampleRate, DWORD channelMask) noexcept;

    // IUnknown
    HRESULT STDMETHODCALLTYPE QueryInterface(REFIID riid, void** ppvObject) override;
    ULONG STDMETHODCALLTYPE AddRef() override;
    ULONG STDMETHODCALLTYPE Release() override;

    // IAudioMediaType
    HRESULT STDMETHODCALLTYPE IsCompressedFormat(BOOL* pfCompressed) override;
    HRESULT STDMETHODCALLTYPE IsEqual(IAudioMediaType* pIAudioType, DWORD* pdwFlags) override;
    const WAVEFORMATEX* STDMETHODCALLTYPE GetAudioFormat() override;
    HRESULT STDMETHODCALLTYPE GetUncompressedAudioFormat(
        UNCOMPRESSEDAUDIOFORMAT* pUncompressedAudioFormat) override;

private:
    ~FloatAudioMediaType() noexcept = default;

    std::atomic<ULONG> refCount_{1u};
    WAVEFORMATEXTENSIBLE format_{};
    UNCOMPRESSEDAUDIOFORMAT uncompressed_{};
};

} // namespace eqwin::apo

#endif // _WIN32
