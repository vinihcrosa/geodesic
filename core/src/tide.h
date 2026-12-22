/*
 * What the tide of a body does to another one that comes too close. See "Tides" in docs/physics.md.
 */
#ifndef GEODESIC_SRC_TIDE_H
#define GEODESIC_SRC_TIDE_H

#include "geodesic/geodesic.h"
#include "impact.h"

/* Below this radius, 200 km, a body is held together by its strength and not by its gravity. */
#define TIDE_SOLID 1.337e-6

/*
 * Divides a body into parts with the same mass and the same velocity, where the gas was at that
 * moment. `away` goes from the center of the tide to the body. The parts are in that order, which
 * is also the one of their energy: the first ones are the most bound. False without memory.
 */
bool divide_body(const impact_body *whole, const double away[3], int32_t count, geo_body *parts);

#endif
