#pragma once

#include <cstddef>
#include <cstdint>
#include <string>

namespace eqwin::ipc {

class SharedMemoryRegion {
public:
    static constexpr const wchar_t* kDefaultApoSddl = L"D:(A;;GA;;;BA)(A;;GA;;;SY)(A;;GA;;;LS)(A;;GA;;;IU)";

    SharedMemoryRegion() noexcept = default;
    ~SharedMemoryRegion() noexcept;

    SharedMemoryRegion(const SharedMemoryRegion&) = delete;
    SharedMemoryRegion& operator=(const SharedMemoryRegion&) = delete;

    SharedMemoryRegion(SharedMemoryRegion&& other) noexcept;
    SharedMemoryRegion& operator=(SharedMemoryRegion&& other) noexcept;

    [[nodiscard]] bool createOrOpen(const std::wstring& name,
                                    size_t sizeBytes,
                                    const wchar_t* sddl = nullptr) noexcept;

    [[nodiscard]] bool openExisting(const std::wstring& name,
                                    size_t sizeBytes,
                                    bool readOnly = false) noexcept;

    void close() noexcept;

    [[nodiscard]] bool isOpen() const noexcept;
    [[nodiscard]] void* data() noexcept;
    [[nodiscard]] const void* data() const noexcept;
    [[nodiscard]] size_t size() const noexcept;
    [[nodiscard]] uint32_t lastError() const noexcept;

    template <typename T>
    [[nodiscard]] T* as() noexcept {
        if (!isOpen() || sizeBytes_ < sizeof(T)) {
            return nullptr;
        }
        return reinterpret_cast<T*>(view_);
    }

    template <typename T>
    [[nodiscard]] const T* as() const noexcept {
        if (!isOpen() || sizeBytes_ < sizeof(T)) {
            return nullptr;
        }
        return reinterpret_cast<const T*>(view_);
    }

private:
    void* mappingHandle_ = nullptr;
    void* view_ = nullptr;
    size_t sizeBytes_ = 0u;
    uint32_t lastError_ = 0u;
};

} // namespace eqwin::ipc
