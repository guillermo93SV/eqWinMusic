cmake_minimum_required(VERSION 3.20)

# Shared APO CLSID & metadata header target (reused by eqwin-apo-ctl)
add_library(eqwin_apo_config INTERFACE)
target_include_directories(eqwin_apo_config INTERFACE
    ${CMAKE_CURRENT_SOURCE_DIR}/include
)
target_compile_features(eqwin_apo_config INTERFACE cxx_std_20)

# Reusable pipeline orchestrator (linked by both eqwin_apo.dll and unit tests)
add_library(eqwin_apo_core STATIC
    src/ApoSessionPipeline.cpp
)
target_link_libraries(eqwin_apo_core PUBLIC
    eqwin_apo_config
    eqwin_dsp
    eqwin_ipc
)
target_compile_features(eqwin_apo_core PUBLIC cxx_std_20)

if(MSVC)
    target_compile_options(eqwin_apo_core PRIVATE /W4 /permissive- /EHsc)
else()
    target_compile_options(eqwin_apo_core PRIVATE -Wall -Wextra -Wpedantic)
endif()

if(WIN32)
    add_library(eqwin_apo SHARED
        src/FloatAudioMediaType.cpp
        src/EqWinApoComObject.cpp
        src/ApoClassFactory.cpp
        src/DllMain.cpp
        eqwin_apo.def
    )
    target_link_libraries(eqwin_apo PRIVATE
        eqwin_apo_core
        ole32
        uuid
        advapi32
    )
    target_compile_features(eqwin_apo PRIVATE cxx_std_20)
    if(MSVC)
        target_compile_options(eqwin_apo PRIVATE /W4 /permissive- /EHsc)
    else()
        target_compile_options(eqwin_apo PRIVATE -Wall -Wextra -Wpedantic)
    endif()
endif()

if(EQWIN_BUILD_TESTS)
    add_executable(eqwin_apo_pipeline_tests tests/ApoPipelineTests.cpp)
    target_link_libraries(eqwin_apo_pipeline_tests PRIVATE eqwin_apo_core)
    if(MSVC)
        target_compile_options(eqwin_apo_pipeline_tests PRIVATE /W4 /permissive- /EHsc)
    else()
        target_compile_options(eqwin_apo_pipeline_tests PRIVATE -Wall -Wextra -Wpedantic)
    endif()
    add_test(NAME eqwin_apo_pipeline_tests COMMAND eqwin_apo_pipeline_tests)
endif()
