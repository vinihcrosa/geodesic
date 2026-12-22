/* Internal state of a simulation. Not part of the public interface. */
#ifndef GEODESIC_SRC_SIMULATION_H
#define GEODESIC_SRC_SIMULATION_H

#include "geodesic/geodesic.h"

#include <stdbool.h>

/* All the bodies of one kind, with one array for each value. */
typedef struct {
    int32_t count;
    int32_t capacity;
    int32_t *ids;
    double *fields[GEO_FIELD_COUNT];
} body_set;

struct geo_simulation {
    double time;
    uint32_t revision;
    int32_t next_id;
    /* Position of each body in its arrays, by identifier: 2 * index + kind, or -1 if removed. */
    int32_t *slots;
    int32_t slot_capacity;
    body_set sets[GEO_KIND_COUNT];
};

#endif
