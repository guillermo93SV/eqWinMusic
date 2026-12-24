cmake_minimum_required(VERSION 3.20)

if(WIN32)
    add_executable(eqwin_apo_ctl
        src/ComRegistrationService.cpp
        src/EndpointDiscoveryService.cpp
        src/FxPropertiesBackupStore.cpp
        src/ApoEndpointInstaller.cpp
        src/main.cpp
    )

    target_include_directories(eqwin_apo_ctl PRIVATE
        ${CMAKE_CURRENT_SOURCE_DIR}/include
    )

    target_link_libraries(eqwin_apo_ctl PRIVATE
        eqwin_apo_config
        ole32
        uuid
        advapi32
        propsys
    )

    target_compile_features(eqwin_apo_ctl PRIVATE cxx_std_20)

    if(MSVC)
        target_compile_options(eqwin_apo_ctl PRIVATE /W4 /permissive- /EHsc)
    else()
        target_compile_options(eqwin_apo_ctl PRIVATE -Wall -Wextra -Wpedantic)
    endif()
endif()
