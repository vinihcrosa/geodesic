/*
 * Leapfrog in its kick-drift-kick form, for the small bodies.
 *
 * All small bodies share a regular grid of steps. Inside each step, a body close to something
 * that attracts it strongly divides its own step by powers of two. Positions of the massive
 * bodies come from the IAS15 series, so both groups see the same trajectory.
 */
#ifndef GEODESIC_SRC_LEAPFROG_H
#define GEODESIC_SRC_LEAPFROG_H

#include "ias15.h"

/* Position, velocity, acceleration and how fast the situation changes, see measure in the code. */
#define LEAPFROG_VALUES 10

/* Bodies processed together when they need shorter steps. */
#define LEAPFROG_GROUP 64

/* A step can be divided this many times by two. */
#define LEAPFROG_MAX_DEPTH 24

typedef struct {
    double values[LEAPFROG_VALUES][LEAPFROG_GROUP];
} leapfrog_group;

/* What attracts the small bodies. */
typedef struct {
    const ias15 *trajectory;
    const double *radius;
} attractors;

typedef struct {
    int32_t count;
    int32_t capacity;

    double step; /* of the grid, in days */
    /* Largest product of a step and the rate of change of a body. */
    double precision;
    double origin;
    int64_t tick; /* end of the last step, in parts of the grid step from the origin */

    /* The last step: when it started, when it ended and the state at both ends. */
    double start, end;
    double *from[LEAPFROG_VALUES];
    double *to[LEAPFROG_VALUES];
    /* Bodies that needed shorter steps in it. */
    int32_t *refined;
    int32_t refined_count;

    /* Work space, reserved in advance. */
    leapfrog_group *groups;
    double *massive_state;
    int32_t massive_capacity;
} leapfrog;

bool leapfrog_reserve(leapfrog *s, int32_t bodies);
bool leapfrog_reserve_massive(leapfrog *s, int32_t bodies);
void leapfrog_free(leapfrog *s);

/* Copies the state and the last step. The target must have enough room. */
void leapfrog_copy(leapfrog *target, const leapfrog *source);

/* Starts again from the given state, which must fit in the reserved room. */
void leapfrog_start(leapfrog *s, double time, int32_t count, double *const fields[GEO_FIELD_COUNT],
                    const attractors *massive);

/*
 * End of the next step if it is divided by two at least the given number of times, or zero if
 * that is too many. The grid may require more divisions, which the function writes back.
 */
double leapfrog_next_end(const leapfrog *s, int32_t *divisions);

/* Advances one step. The trajectory of the massive bodies must already cover it. */
void leapfrog_step(leapfrog *s, int32_t divisions, const attractors *massive);

/* Writes the position and velocity of every body at a time inside the last step. */
void leapfrog_evaluate(leapfrog *s, double time, double *const fields[GEO_FIELD_COUNT],
                       const attractors *massive);

#endif
