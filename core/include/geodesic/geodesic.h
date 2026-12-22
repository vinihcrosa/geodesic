/*
 * Public interface of the Geodesic physics core.
 *
 * Units: astronomical unit (AU), day and solar mass. See docs/physics.md.
 * The core knows nothing about JavaScript, the browser or rendering.
 */
#ifndef GEODESIC_GEODESIC_H
#define GEODESIC_GEODESIC_H

#include <stdint.h>

#if defined(__EMSCRIPTEN__)
#define GEO_API __attribute__((used, visibility("default")))
#else
#define GEO_API
#endif

#ifdef __cplusplus
extern "C" {
#endif

/* Version of this interface. It changes when an exported function changes. */
#define GEO_INTERFACE_VERSION 1

/*
 * Gravitational constant in AU^3 / (solar mass * day^2): the square of the
 * Gaussian gravitational constant, k = 0.01720209895.
 */
#define GEO_G 2.9591220828559115e-4

GEO_API int32_t geo_interface_version(void);

/*
 * Period, in days, of an elliptical orbit with the given semi-major axis (AU)
 * around the given total mass (solar masses), from Kepler's third law.
 * Returns NaN unless both arguments are positive and finite.
 */
GEO_API double geo_orbital_period(double semi_major_axis, double mass);

#ifdef __cplusplus
}
#endif

#endif
