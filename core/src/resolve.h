/* Changes the bodies of a simulation after an impact. */
#ifndef GEODESIC_SRC_RESOLVE_H
#define GEODESIC_SRC_RESOLVE_H

#include "geodesic/geodesic.h"

/*
 * Two bodies touch now: they merge or separate, and the result is reported. Their fields have to be
 * valid at the current time. Afterwards the integrators have to start again.
 */
void resolve_contact(geo_simulation *s, const int32_t ids[2]);

/* Adds a collision to the ones that wait to be read, if there is room. */
void report_collision(geo_simulation *s, const geo_collision *collision);

#endif
