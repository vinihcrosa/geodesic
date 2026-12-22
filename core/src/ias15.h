/*
 * IAS15: integrator of order 15 with an adaptive step, for the massive bodies.
 *
 * Written from Rein and Spiegel (2015), MNRAS 446, 1424 (arXiv:1409.4779), with the step size of
 * Pham, Rein and Spiegel (2024), OJAp 7, 1 (arXiv:2401.02849). See docs/physics.md.
 *
 * Vectors hold every x, then every y, then every z.
 */
#ifndef GEODESIC_SRC_IAS15_H
#define GEODESIC_SRC_IAS15_H

#include "geodesic/geodesic.h"
#include "hole.h"

#include <stdbool.h>

/* Terms of the acceleration series after the constant one. */
#define IAS15_TERMS 7

/* Completed steps whose trajectory can still be read. */
#define IAS15_HISTORY 64

/* A moment in time as the sum of two numbers, to add many small steps without losing precision. */
typedef struct {
    double high, low;
} split_time;

typedef struct {
    split_time start;
    double duration;
} ias15_segment;

/* A body that is not a sphere, with the constants of its gravity field already multiplied. */
typedef struct {
    int32_t index;
    double second; /* G * mass * J2 * radius^2 */
    double fourth; /* G * mass * J4 * radius^4 */
    double pole[3];
} flattened_body;

typedef struct {
    int32_t count;
    int32_t capacity;
    double minimum_step;
    geo_force force;
    void *force_context;

    /* State at the end of the last completed step. */
    split_time time;
    double *mass;
    flattened_body *flattened;
    int32_t flattened_count;
    hole_body *holes;
    int32_t hole_count;
    double *x, *x_low; /* the low parts hold what does not fit in the high ones */
    double *v, *v_low;
    double *a;
    double *strength;    /* for each body, sum of the sizes of the attractions on it */
    double closest_rate; /* highest rate of change of a pair of bodies, 1 / day */

    /* Series of the last completed step, used to predict the next one. */
    double next_step;
    double last_step; /* zero if there is none */
    double *b[IAS15_TERMS];
    double *predicted[IAS15_TERMS];

    /* Work arrays of the step in progress. */
    double *trial_b[IAS15_TERMS];
    double *trial_predicted[IAS15_TERMS];
    double *g[IAS15_TERMS];
    double *trial_x, *trial_v, *trial_a, *trial_strength;
    double *pull; /* of one flattened body on the others */

    /* Circular list of the last steps. */
    ias15_segment segments[IAS15_HISTORY];
    double *history; /* for each step: x, v, a and the series */
    int32_t first_segment;
    int32_t segment_count;

    int64_t steps;
    double *storage;
} ias15;

/* Makes room for this many bodies. Keeps the state unchanged if there is no memory. */
bool ias15_reserve(ias15 *s, int32_t bodies);
void ias15_free(ias15 *s);

/* Copies the state and the remembered steps. The target must have enough room. */
void ias15_copy(ias15 *target, const ias15 *source);

/*
 * Starts again from the given state, which must fit in the reserved room. There is one shape for
 * each body, with radius zero for spheres, and the matter tells which ones are black holes.
 */
void ias15_start(ias15 *s, double time, int32_t count, double *const fields[GEO_FIELD_COUNT],
                 const geo_shape *shapes, const geo_matter *matter);

/* The constants of a shape for a body of the given mass. The length of its pole must be one. */
flattened_body describe_flattening(const geo_shape *shape, double mass, int32_t index);

/* Extra potential around a flattened body, at the given position relative to it. */
double flattening_potential(const flattened_body *body, double dx, double dy, double dz);

/* Advances one step of any size. Never allocates memory. After an error the state is the same. */
geo_status ias15_step(ias15 *s);

/* Time reached by the completed steps. */
double ias15_time(const ias15 *s);

/* Forgets the steps that end before the given time. */
void ias15_forget(ias15 *s, double time);

/*
 * Position, and velocity unless it is NULL, of every body at any time covered by the steps that
 * are still remembered, or at the current time.
 */
void ias15_evaluate(const ias15 *s, double time, double *restrict x, double *restrict v);

/* The remembered steps, from 0 to segment_count - 1: which one contains a time, and its end. */
int32_t ias15_find_step(const ias15 *s, double time);
double ias15_step_end(const ias15 *s, int32_t step);

/* Positions of every body at the start of a remembered step, followed by the velocities. */
const double *ias15_step_start(const ias15 *s, int32_t step);

/* Position and velocity of one body at a time inside a remembered step. */
void ias15_locate(const ias15 *s, int32_t step, int32_t body, double time, double state[6]);

#endif
