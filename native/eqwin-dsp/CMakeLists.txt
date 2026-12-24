cmake_minimum_required(VERSION 3.20)

# Pure C++20 real-time DSP library (zero OS dependencies)
add_library(eqwin_dsp STATIC
    src/ParameterSmoother.cpp
    src/BiquadCoefficients.cpp
    src/BiquadFilter.cpp
    src/ParametricEqBand.cpp
    src/EqualizerRack.cpp
    src/GainStage.cpp
    src/StereoBalanceStage.cpp
    src/SoftClipLimiter.cpp
    src/AudioProcessorChain.cpp
    src/DspEngine.cpp
)

target_include_directories(eqwin_dsp PUBLIC
    ${CMAKE_CURRENT_SOURCE_DIR}/include
)
target_link_libraries(eqwin_dsp PUBLIC eqwin_ipc_contract)
target_compile_features(eqwin_dsp PUBLIC cxx_std_20)

if(MSVC)
    target_compile_options(eqwin_dsp PRIVATE /W4 /permissive-)
else()
    target_compile_options(eqwin_dsp PRIVATE -Wall -Wextra -Wpedantic)
endif()

if(EQWIN_BUILD_TESTS)
    add_executable(eqwin_dsp_tests tests/DspTests.cpp)
    target_link_libraries(eqwin_dsp_tests PRIVATE eqwin_dsp)
    if(MSVC)
        target_compile_options(eqwin_dsp_tests PRIVATE /W4 /permissive- /EHsc)
    else()
        target_compile_options(eqwin_dsp_tests PRIVATE -Wall -Wextra -Wpedantic)
    endif()
    add_test(NAME eqwin_dsp_tests COMMAND eqwin_dsp_tests)
endif()
