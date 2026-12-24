#include "eqwin/apo/ApoClassFactory.hpp"

#ifdef _WIN32

#include "eqwin/apo/EqWinApoComObject.hpp"

#include <new>

namespace eqwin::apo {

ApoClassFactory::ApoClassFactory() noexcept {
    incrementDllObjectCount();
}

ApoClassFactory::~ApoClassFactory() noexcept {
    decrementDllObjectCount();
}

HRESULT STDMETHODCALLTYPE ApoClassFactory::QueryInterface(REFIID riid, void** ppvObject) {
    if (ppvObject == nullptr) {
        return E_POINTER;
    }
    *ppvObject = nullptr;

    if (IsEqualIID(riid, __uuidof(IUnknown)) || IsEqualIID(riid, __uuidof(IClassFactory))) {
        *ppvObject = static_cast<IClassFactory*>(this);
        AddRef();
        return S_OK;
    }
    return E_NOINTERFACE;
}

ULONG STDMETHODCALLTYPE ApoClassFactory::AddRef() {
    return refCount_.fetch_add(1u, std::memory_order_relaxed) + 1u;
}

ULONG STDMETHODCALLTYPE ApoClassFactory::Release() {
    const ULONG remaining = refCount_.fetch_sub(1u, std::memory_order_acq_rel) - 1u;
    if (remaining == 0u) {
        delete this;
    }
    return remaining;
}

HRESULT STDMETHODCALLTYPE ApoClassFactory::CreateInstance(
    IUnknown* pUnkOuter,
    REFIID riid,
    void** ppvObject) {
    if (ppvObject == nullptr) {
        return E_POINTER;
    }
    *ppvObject = nullptr;

    if (pUnkOuter != nullptr) {
        return CLASS_E_NOAGGREGATION;
    }

    auto* instance = new (std::nothrow) EqWinApoComObject();
    if (instance == nullptr) {
        return E_OUTOFMEMORY;
    }

    const HRESULT hr = instance->QueryInterface(riid, ppvObject);
    instance->Release();
    return hr;
}

HRESULT STDMETHODCALLTYPE ApoClassFactory::LockServer(BOOL fLock) {
    if (fLock) {
        incrementDllLockCount();
    } else {
        decrementDllLockCount();
    }
    return S_OK;
}

} // namespace eqwin::apo

#endif // _WIN32
