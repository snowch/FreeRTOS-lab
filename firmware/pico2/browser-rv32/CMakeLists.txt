cmake_minimum_required(VERSION 3.20)
set(PICO_BOARD pico2 CACHE STRING "Non-wireless Raspberry Pi Pico 2")
set(PICO_PLATFORM rp2350-riscv CACHE STRING "RP2350 Hazard3 RISC-V")
if(NOT PICO_BOARD STREQUAL "pico2" OR NOT PICO_PLATFORM STREQUAL "rp2350-riscv")
  message(FATAL_ERROR "Only Pico 2 RISC-V supported")
endif()
set(PICO_SDK_PATH "$ENV{PICO_SDK_PATH}" CACHE PATH "Pinned SDK path")
include("${PICO_SDK_PATH}/external/pico_sdk_import.cmake")
project(freertos_lab_lesson C CXX ASM)
set(CMAKE_C_STANDARD 11)
set(CMAKE_CXX_STANDARD 17)
pico_sdk_init()
set(LAB_PROFILE actual CACHE STRING "actual, actual-memory or model")
set(LAB_SOURCE "" CACHE FILEPATH "Exact learner C source")
if(NOT EXISTS "${LAB_SOURCE}" OR NOT LAB_SOURCE MATCHES "\\.c$")
  message(FATAL_ERROR "LAB_SOURCE must be a C file")
endif()
add_executable(pico2_lesson ../lesson/board.c "${LAB_SOURCE}")
# Only the application entry point is renamed. The exact learner source is
# compiled, without editing its algorithm, output or includes.
set_source_files_properties("${LAB_SOURCE}" PROPERTIES COMPILE_DEFINITIONS "main=lesson_main")
target_include_directories(pico2_lesson PRIVATE "${CMAKE_CURRENT_SOURCE_DIR}")
if(LAB_PROFILE STREQUAL "actual" OR LAB_PROFILE STREQUAL "actual-memory")
  set(FREERTOS_KERNEL_PATH "$ENV{FREERTOS_KERNEL_PATH}" CACHE PATH "Pinned kernel")
  set(COMMUNITY_PORT_PATH "$ENV{COMMUNITY_PORT_PATH}" CACHE PATH "Pinned community ports")
  set(FREERTOS_CONFIG_FILE_DIRECTORY "${CMAKE_CURRENT_SOURCE_DIR}")
  if(LAB_PROFILE STREQUAL "actual-memory")
    set(FREERTOS_CONFIG_FILE_DIRECTORY "${CMAKE_CURRENT_SOURCE_DIR}/memory")
    target_include_directories(pico2_lesson BEFORE PRIVATE "${FREERTOS_CONFIG_FILE_DIRECTORY}")
  endif()
  # Build the single audited port fix from the pinned checkout in a private
  # generated tree. The cache and original upstream source are never edited.
  set(LAB_PORT_PATCH_DIR "${CMAKE_CURRENT_BINARY_DIR}/patched-community-port")
  set(LAB_PORT_MATERIALIZER "${CMAKE_CURRENT_SOURCE_DIR}/../../../tools/prepare-pico2-rv32-port.py")
  find_package(Python3 REQUIRED COMPONENTS Interpreter)
  set_property(DIRECTORY APPEND PROPERTY CMAKE_CONFIGURE_DEPENDS
    "${LAB_PORT_MATERIALIZER}"
    "${CMAKE_CURRENT_SOURCE_DIR}/pins.json"
    "${CMAKE_CURRENT_SOURCE_DIR}/../pins.json"
    "${CMAKE_CURRENT_SOURCE_DIR}/preserve-tick-switch.patch")
  execute_process(COMMAND "${Python3_EXECUTABLE}" "${LAB_PORT_MATERIALIZER}"
    "${COMMUNITY_PORT_PATH}" "${LAB_PORT_PATCH_DIR}"
    COMMAND_ERROR_IS_FATAL ANY)
  add_subdirectory("${LAB_PORT_PATCH_DIR}/GCC/RP2350_RISC-V" "${CMAKE_CURRENT_BINARY_DIR}/freertos-port")
  target_sources(pico2_lesson PRIVATE app_port.c)
  target_link_libraries(pico2_lesson PRIVATE FreeRTOS-Kernel-Heap4)
  target_compile_definitions(pico2_lesson PRIVATE LAB_ACTUAL=1)
elseif(LAB_PROFILE STREQUAL "model")
  target_include_directories(pico2_lesson PRIVATE "${CMAKE_CURRENT_SOURCE_DIR}/../../../runtime/rv32/model")
else()
  message(FATAL_ERROR "LAB_PROFILE must be actual, actual-memory or model")
endif()
target_link_libraries(pico2_lesson PRIVATE pico_stdlib hardware_clocks)
# Every current lesson is a finite console experiment. Require the
# host's CDC DTR and do not let SDK init add a separate timeout/wait.
target_compile_definitions(pico2_lesson PRIVATE
  PICO_STDIO_USB_CONNECTION_WITHOUT_DTR=0
  PICO_STDIO_USB_CONNECT_WAIT_TIMEOUT_MS=0)
pico_enable_stdio_uart(pico2_lesson 0)
pico_enable_stdio_usb(pico2_lesson 1)
pico_add_extra_outputs(pico2_lesson)
# SDK runtime includes assertions that may embed source paths. Keep the
# relocatable portable/reproducible across checkout and cache directories.
get_filename_component(LAB_ROOT "${CMAKE_CURRENT_SOURCE_DIR}/../../.." ABSOLUTE)
target_compile_options(pico2_lesson PRIVATE
  "-ffile-prefix-map=${LAB_ROOT}=/lab"
  "-ffile-prefix-map=${PICO_SDK_PATH}=/pico-sdk"
  "-ffile-prefix-map=${FREERTOS_KERNEL_PATH}=/FreeRTOS-Kernel"
  "-ffile-prefix-map=${COMMUNITY_PORT_PATH}=/community-ports"
  "-ffile-prefix-map=${CMAKE_BINARY_DIR}=/build")

if(LAB_PROFILE STREQUAL "actual" OR LAB_PROFILE STREQUAL "actual-memory")
  target_compile_options(pico2_lesson PRIVATE
    "-ffile-prefix-map=${LAB_PORT_PATCH_DIR}=/community-ports")
endif()
