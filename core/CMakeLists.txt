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
  # Lets the compiler use vector square roots. Nothing here reads errno.
  -fno-math-errno
)

if(GEO_SANITIZE)
  add_compile_options(-fsanitize=address,undefined -fno-sanitize-recover=all -fno-omit-frame-pointer -O1)
  add_link_options(-fsanitize=address,undefined)
endif()

set(GEO_SOURCES src/orbit.c src/simulation.c src/advance.c src/ias15.c src/leapfrog.c src/near.c src/collide.c
  src/impact.c src/breakup.c
  src/resolve.c src/hole.c src/tide.c src/disk.c src/clock.c)

if(EMSCRIPTEN)
  # Modules without generated JavaScript: the worker instantiates them directly.
  # The same source is built with and without SIMD, to compare them.
  foreach(target geodesic geodesic-scalar)
    add_executable(${target} ${GEO_SOURCES})
    target_include_directories(${target} PUBLIC include)
    target_compile_options(${target} PRIVATE -O3)
    target_link_options(${target} PRIVATE --no-entry -sSTANDALONE_WASM=1 -sALLOW_MEMORY_GROWTH=1)
    set_target_properties(${target} PROPERTIES SUFFIX .wasm)
  endforeach()
  target_compile_options(geodesic PRIVATE -msimd128)
else()
  add_library(geodesic STATIC ${GEO_SOURCES})
  target_include_directories(geodesic PUBLIC include)
  target_link_libraries(geodesic PUBLIC m)

  enable_testing()
  function(add_core_test name)
    add_executable(test_${name} tests/test_${name}.c)
    target_link_libraries(test_${name} PRIVATE geodesic)
    target_include_directories(test_${name} PRIVATE src)
    target_compile_definitions(
      test_${name} PRIVATE REFERENCE_DIRECTORY="${CMAKE_CURRENT_SOURCE_DIR}/tests/reference")
  endfunction()

  foreach(test orbit simulation ias15 leapfrog shape solar_system collide impact breakup save field hole near capture tide disk clock geodesic)
    add_core_test(${test})
    add_test(NAME ${test} COMMAND test_${test})
  endforeach()

  # Comparisons with other programs. Long ones run on demand, see "npm run test:accuracy".
  add_core_test(reference)
  foreach(case horizons planets complete asteroids)
    add_test(NAME reference_${case} COMMAND test_reference ${case})
  endforeach()
  foreach(case horizons-decade complete-decade complete-energy)
    add_test(NAME reference_${case} COMMAND test_reference ${case})
    set_tests_properties(reference_${case} PROPERTIES LABELS long)
  endforeach()
  add_core_test(session)
  add_test(NAME session COMMAND test_session 3)
  set_tests_properties(session PROPERTIES LABELS long)
endif()
