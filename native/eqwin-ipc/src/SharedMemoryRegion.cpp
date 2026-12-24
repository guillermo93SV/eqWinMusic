#include "eqwin/ipc/SharedMemoryRegion.hpp"

#include <utility>

#ifdef _WIN32
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#include <sddl.h>
#endif

namespace eqwin::ipc {

SharedMemoryRegion::~SharedMemoryRegion() noexcept {
    close();
}

SharedMemoryRegion::SharedMemoryRegion(SharedMemoryRegion&& other) noexcept
    : mappingHandle_(std::exchange(other.mappingHandle_, nullptr)),
      view_(std::exchange(other.view_, nullptr)),
      sizeBytes_(std::exchange(other.sizeBytes_, 0u)),
      lastError_(std::exchange(other.lastError_, 0u)) {}

SharedMemoryRegion& SharedMemoryRegion::operator=(SharedMemoryRegion&& other) noexcept {
    if (this != &other) {
        close();
        mappingHandle_ = std::exchange(other.mappingHandle_, nullptr);
        view_ = std::exchange(other.view_, nullptr);
        sizeBytes_ = std::exchange(other.sizeBytes_, 0u);
        lastError_ = std::exchange(other.lastError_, 0u);
    }
    return *this;
}

bool SharedMemoryRegion::createOrOpen(const std::wstring& name,
                                      size_t sizeBytes,
                                      const wchar_t* sddl) noexcept {
    close();
    lastError_ = 0u;

    if (name.empty() || sizeBytes == 0u) {
        return false;
    }

#ifdef _WIN32
    SECURITY_ATTRIBUTES securityAttributes{};
    SECURITY_ATTRIBUTES* securityPtr = nullptr;
    PSECURITY_DESCRIPTOR securityDescriptor = nullptr;

    if (sddl != nullptr) {
        if (!ConvertStringSecurityDescriptorToSecurityDescriptorW(
                sddl, SDDL_REVISION_1, &securityDescriptor, nullptr)) {
            lastError_ = static_cast<uint32_t>(GetLastError());
            return false;
        }
        securityAttributes.nLength = sizeof(SECURITY_ATTRIBUTES);
        securityAttributes.lpSecurityDescriptor = securityDescriptor;
        securityAttributes.bInheritHandle = FALSE;
        securityPtr = &securityAttributes;
    }

    const uint64_t size64 = static_cast<uint64_t>(sizeBytes);
    const DWORD sizeHigh = static_cast<DWORD>((size64 >> 32u) & 0xFFFFFFFFu);
    const DWORD sizeLow = static_cast<DWORD>(size64 & 0xFFFFFFFFu);

    HANDLE handle = CreateFileMappingW(
        INVALID_HANDLE_VALUE, securityPtr, PAGE_READWRITE, sizeHigh, sizeLow, name.c_str());

    if (securityDescriptor != nullptr) {
        LocalFree(securityDescriptor);
    }

    if (handle == nullptr) {
        lastError_ = static_cast<uint32_t>(GetLastError());
        return false;
    }

    void* mapped = MapViewOfFile(handle, FILE_MAP_ALL_ACCESS, 0u, 0u, sizeBytes);
    if (mapped == nullptr) {
        lastError_ = static_cast<uint32_t>(GetLastError());
        CloseHandle(handle);
        return false;
    }

    mappingHandle_ = handle;
    view_ = mapped;
    sizeBytes_ = sizeBytes;
    return true;
#else
    (void)name;
    (void)sizeBytes;
    (void)sddl;
    return false;
#endif
}

bool SharedMemoryRegion::openExisting(const std::wstring& name,
                                      size_t sizeBytes,
                                      bool readOnly) noexcept {
    close();
    lastError_ = 0u;

    if (name.empty() || sizeBytes == 0u) {
        return false;
    }

#ifdef _WIN32
    const DWORD access = readOnly ? FILE_MAP_READ : FILE_MAP_ALL_ACCESS;
    HANDLE handle = OpenFileMappingW(access, FALSE, name.c_str());
    if (handle == nullptr) {
        lastError_ = static_cast<uint32_t>(GetLastError());
        return false;
    }

    void* mapped = MapViewOfFile(handle, access, 0u, 0u, sizeBytes);
    if (mapped == nullptr) {
        lastError_ = static_cast<uint32_t>(GetLastError());
        CloseHandle(handle);
        return false;
    }

    mappingHandle_ = handle;
    view_ = mapped;
    sizeBytes_ = sizeBytes;
    return true;
#else
    (void)name;
    (void)sizeBytes;
    (void)readOnly;
    return false;
#endif
}

void SharedMemoryRegion::close() noexcept {
#ifdef _WIN32
    if (view_ != nullptr) {
        UnmapViewOfFile(view_);
        view_ = nullptr;
    }
    if (mappingHandle_ != nullptr) {
        CloseHandle(static_cast<HANDLE>(mappingHandle_));
        mappingHandle_ = nullptr;
    }
#endif
    sizeBytes_ = 0u;
}

bool SharedMemoryRegion::isOpen() const noexcept {
    return mappingHandle_ != nullptr && view_ != nullptr && sizeBytes_ > 0u;
}

void* SharedMemoryRegion::data() noexcept {
    return view_;
}

const void* SharedMemoryRegion::data() const noexcept {
    return view_;
}

size_t SharedMemoryRegion::size() const noexcept {
    return sizeBytes_;
}

uint32_t SharedMemoryRegion::lastError() const noexcept {
    return lastError_;
}

} // namespace eqwin::ipc
