/*
 * Phase 0 prototype: gravity from a few massive bodies on many small bodies, with a simple
 * leapfrog. Phase 1 replaces it with the real simulation core.
 */
#ifndef GEODESIC_BELT_H
#define GEODESIC_BELT_H

#include "geodesic/geodesic.h"

#ifdef __cplusplus
extern "C" {
#endif

/* The Sun, eight planets and Ceres. */
#define GEO_BELT_MASSIVE_COUNT 10

#define GEO_OK 0
#define GEO_ERROR_INVALID_ARGUMENT (-1)

typedef struct geo_belt geo_belt;

/*
 * Creates the Sun, the planets, Ceres and small_count bodies between 2.1 and 3.3 AU. The same
 * seed always gives the same bodies. Returns NULL for an invalid count or without memory.
 */
GEO_API geo_belt *geo_belt_create(int32_t small_count, uint32_t seed);
GEO_API void geo_belt_destroy(geo_belt *belt);

/* Advances the given number of steps of dt days. Never allocates memory. */
GEO_API int32_t geo_belt_step(geo_belt *belt, double dt, int32_t steps);

/* Simulated time in days. */
GEO_API double geo_belt_time(const geo_belt *belt);

/*
 * Copies all positions to an internal buffer as x, y, z triples in AU: first the massive bodies,
 * then the small ones. The buffer lives as long as the simulation.
 */
GEO_API const double *geo_belt_positions(geo_belt *belt);

/* Total energy of the massive bodies, in solar mass * AU^2 / day^2. */
GEO_API double geo_belt_massive_energy(const geo_belt *belt);

#ifdef __cplusplus
}
#endif

#endif
