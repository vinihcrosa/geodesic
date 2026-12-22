/*
 * Clocks that travel with some bodies, compared with the one of a distant observer, which is the
 * time of the simulation. See "Local clocks" in docs/physics.md.
 */
#ifndef GEODESIC_SRC_CLOCK_H
#define GEODESIC_SRC_CLOCK_H

#include "geodesic/geodesic.h"

/* Brings the clocks to a moment that every body has reached. The integrators must still remember
 * the movement since the last time. */
void follow_clocks(geo_simulation *s, double time);

#endif
