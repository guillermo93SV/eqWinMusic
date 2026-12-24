cmake_minimum_required(VERSION 3.20)

# Pure header-only binary contract (zero OS dependencies; usable by eqwin-dsp)
add_library(eqwin_ipc_contract INTERFACE)
target_include_directories(eqwin_ipc_contract INTERFACE
    ${CMAKE_CURRENT_SOURCE_DIR}/include
)
target_compile_features(eqwin_ipc_contract INTERFACE cxx_std_20)

# Lock-free IPC channels & Win32 shared memory region
add_library(eqwin_ipc STATIC
    src/SharedMemoryRegion.cpp
    src/SeqlockParameterChannel.cpp
    src/SpscTelemetryRingBuffer.cpp
)

target_link_libraries(eqwin_ipc PUBLIC eqwin_ipc_contract)
target_compile_features(eqwin_ipc PUBLIC cxx_std_20)

if(WIN32)
    target_link_libraries(eqwin_ipc PRIVATE Advapi32)
endif()

if(MSVC)
    target_compile_options(eqwin_ipc PRIVATE /W4 /permissive-)
else()
    target_compile_options(eqwin_ipc PRIVATE -Wall -Wextra -Wpedantic)
endif()

if(EQWIN_BUILD_TESTS)
    add_executable(eqwin_ipc_tests tests/IpcTests.cpp)
    target_link_libraries(eqwin_ipc_tests PRIVATE eqwin_ipc)
    if(MSVC)
        target_compile_options(eqwin_ipc_tests PRIVATE /W4 /permissive- /EHsc)
    else()
        target_compile_options(eqwin_ipc_tests PRIVATE -Wall -Wextra -Wpedantic)
    endif()
    add_test(NAME eqwin_ipc_tests COMMAND eqwin_ipc_tests)
endif()
