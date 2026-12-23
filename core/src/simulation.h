/* Internal state of a simulation. Not part of the public interface. */
#ifndef GEODESIC_SRC_SIMULATION_H
#define GEODESIC_SRC_SIMULATION_H

#include "collide.h"
#include "disk.h"
#include "geodesic/geodesic.h"
#include "ias15.h"
#include "impact.h"
#include "leapfrog.h"

#include <stdbool.h>

/*
 * All the bodies of one kind, with one array for each value. This is what the public interface
 * shows: the state at the current time. Integrators have their own copy of the state, usually a
 * little ahead of that time.
 */
typedef struct {
    int32_t count;
    int32_t capacity;
    int32_t *ids;
    double *fields[GEO_FIELD_COUNT];
    geo_traits *traits;
    geo_matter *matter;
    /* Radius used for collisions, from the real one and the traits. */
    double *contact;
    /* The fields still have to be read from the integrator, for the current time. */
    bool outdated;
    /* The bodies changed from outside: the integrator has to start again from the fields. */
    bool edited;
} body_set;

struct geo_simulation {
    double time;
    uint32_t revision;
    int32_t next_id;
    /* Position of each body in its arrays, by identifier: 2 * index + kind, or -1 if removed. */
    int32_t *slots;
    int32_t slot_capacity;
    body_set sets[GEO_KIND_COUNT];
    /* One for each massive body, in the same order. The radius is zero for a sphere. */
    geo_shape *shapes;
    int32_t shape_capacity;
    ias15 massive;
    leapfrog small;
    geo_collision_mode collisions;
    detector contacts;
    /* Collisions until the current time that nobody has read. */
    geo_collision reports[GEO_MAX_REPORTS];
    int32_t report_count;
    double mass_limit;
    geo_fragment_limits fragments;
    piece *pieces; /* room for the ones of an impact */
    geo_losses losses;
    hole_disk disks[GEO_MAX_DISKS];
    geo_clock clocks[GEO_MAX_CLOCKS];
    double clock_time; /* the clocks are right until this moment */
};

/* Finds the place of a body from its identifier. */
bool locate_body(const geo_simulation *s, int32_t id, geo_kind *kind, int32_t *index);

/* Makes the fields of a kind valid at the current time. */
void update_fields(geo_simulation *simulation, geo_kind kind);

/*
 * The same for both kinds. Needed before any change from outside: the small bodies are read with
 * the trajectory of the massive ones, which a change makes invalid.
 */
void update_all_fields(geo_simulation *simulation);

#endif
