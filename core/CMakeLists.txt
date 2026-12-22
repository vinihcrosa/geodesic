cmake_minimum_required(VERSION 3.25)
project(geodesic_core VERSION 0.1.0 LANGUAGES C)

set(CMAKE_C_STANDARD 11)
set(CMAKE_C_STANDARD_REQUIRED ON)
set(CMAKE_C_EXTENSIONS OFF)

option(GEO_SANITIZE "Build with address and undefined-behavior sanitizers" OFF)

add_compile_options(
  -Wall -Wextra -Wpedantic -Werror -Wshadow -Wconversion -Wsign-conversion
  -Wdouble-promotion -Wstrict-prototypes -Wmissing-prototypes -Wvla -Wundef
  # Fused multiply-add would make results differ between processors.
  -ffp-contract=off
)

if(GEO_SANITIZE)
  add_compile_options(-fsanitize=address,undefined -fno-sanitize-recover=all -fno-omit-frame-pointer)
  add_link_options(-fsanitize=address,undefined)
endif()

set(GEO_SOURCES src/orbit.c)

if(EMSCRIPTEN)
  # A module without generated JavaScript: the worker instantiates it directly.
  add_executable(geodesic ${GEO_SOURCES})
  target_include_directories(geodesic PUBLIC include)
  target_link_options(geodesic PRIVATE --no-entry -sSTANDALONE_WASM=1 -sALLOW_MEMORY_GROWTH=1)
  set_target_properties(geodesic PROPERTIES SUFFIX .wasm)
else()
  add_library(geodesic STATIC ${GEO_SOURCES})
  target_include_directories(geodesic PUBLIC include)
  target_link_libraries(geodesic PUBLIC m)

  enable_testing()
  foreach(test orbit proof_failure proof_memory)
    add_executable(test_${test} tests/test_${test}.c)
    target_link_libraries(test_${test} PRIVATE geodesic)
    add_test(NAME ${test} COMMAND test_${test})
  endforeach()
endif()
