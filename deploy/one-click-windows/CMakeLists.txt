cmake_minimum_required(VERSION 3.20)
project(WartungOneClick VERSION 1.0.0 LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)

if(MSVC)
  set(CMAKE_MSVC_RUNTIME_LIBRARY "MultiThreaded$<$<CONFIG:Debug>:Debug>")
endif()

add_compile_definitions(UNICODE _UNICODE NOMINMAX WIN32_LEAN_AND_MEAN)

if(MSVC)
  add_compile_options(/W4 /utf-8 /EHsc)
endif()

add_library(oneclick_core STATIC
  src/core/config_payload.cpp
  src/core/crypto_utils.cpp
  src/core/rustdesk_ops.cpp
)
target_include_directories(oneclick_core PUBLIC ${CMAKE_CURRENT_SOURCE_DIR}/src)
target_link_libraries(oneclick_core PUBLIC bcrypt winhttp advapi32 shell32)

add_library(oneclick_ui STATIC
  src/ui/win32_ui.cpp
)
target_include_directories(oneclick_ui PUBLIC ${CMAKE_CURRENT_SOURCE_DIR}/src)
target_link_libraries(oneclick_ui PUBLIC oneclick_core comctl32 gdiplus user32 gdi32 ole32)

add_executable(Wartung-Spontan WIN32
  src/spontan_main.cpp
  manifests/asInvoker.manifest
)
target_link_libraries(Wartung-Spontan PRIVATE oneclick_ui)
if(MSVC)
  target_link_options(Wartung-Spontan PRIVATE "/MANIFESTUAC:level='asInvoker' uiAccess='false'")
endif()

add_executable(Wartung-Festzugang-Setup WIN32
  src/festzugang_main.cpp
  manifests/requireAdmin.manifest
)
target_link_libraries(Wartung-Festzugang-Setup PRIVATE oneclick_ui)
if(MSVC)
  target_link_options(Wartung-Festzugang-Setup PRIVATE "/MANIFESTUAC:level='requireAdministrator' uiAccess='false'")
endif()

add_executable(wartung-pack
  src/wartung_pack.cpp
)
target_link_libraries(wartung-pack PRIVATE oneclick_core)

enable_testing()
add_executable(test_oneclick_core
  tests/test_oneclick_core.cpp
)
target_link_libraries(test_oneclick_core PRIVATE oneclick_core)
add_test(NAME oneclick_core_tests COMMAND test_oneclick_core $<TARGET_FILE:Wartung-Spontan> $<TARGET_FILE:wartung-pack>)
