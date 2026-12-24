cmake_minimum_required(VERSION 3.20)

project(eqWinMusicNative VERSION 0.1.0 LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)

option(EQWIN_BUILD_TESTS "Build native C++20 unit test suites" ON)

if(EQWIN_BUILD_TESTS)
    enable_testing()
endif()

add_subdirectory(eqwin-ipc)
add_subdirectory(eqwin-dsp)
add_subdirectory(eqwin-apo)
add_subdirectory(eqwin-apo-ctl)
