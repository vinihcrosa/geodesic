/*
 * Movement of small bodies near a black hole: a Runge-Kutta method of order 8 by Dormand and
 * Prince, in which each body chooses its own steps. Unlike leapfrog, it needs no special care for
 * a force that depends on the velocity. See "Near a black hole" in docs/physics.md.
 */
#ifndef GEODESIC_SRC_NEAR_H
#define GEODESIC_SRC_NEAR_H

#include "ias15.h"

/* What attracts the small bodies. */
typedef struct {
    const ias15 *trajectory;
    const double *radius;
    const geo_traits *traits; /* of the small bodies, in their order */
} attractors;

/*
 * States of the massive bodies at the last moments that were needed. The bodies near a black hole
 * divide the same step of the grid, mostly in the same number of parts, so they need the same
 * moments again and again: after a star is torn apart, 96% of the times.
 */
#define NEAR_MOMENTS 512
typedef struct {
    double times[NEAR_MOMENTS]; /* not a number where there is nothing */
    double *states;
    int32_t bodies; /* that fit in the room, if a single moment is kept */
    int32_t count;  /* moments that fit with the current bodies, a power of two */
} near_moments;

/* Reserves room for a number of massive bodies. */
bool near_reserve(near_moments *moments, int32_t bodies);

/* Forgets everything, because the trajectory of the massive bodies can be another one. */
void near_forget(near_moments *moments, int32_t bodies);

/* A body at one moment. */
typedef struct {
    double time;
    double state[6]; /* position and velocity */
    double acceleration[3];
    /* Square of the rate at which its situation changes, the same as in leapfrog. */
    double change;
} near_body;

/*
 * True if a body can come so near to a hole during the next `step` days that this method has to
 * move it. One that it was already moving has to go further away, so that a body at the limit does
 * not change all the time.
 */
bool near_hole(const attractors *massive, const double *massive_state, const double state[6],
               double step, bool already);

/*
 * Advances a body until a moment that its own steps choose, at most `end`. `step` is the length to
 * try, or zero if it is unknown, and receives the one of the next step. `room` holds the state of
 * the massive bodies.
 */
void near_step(near_body *body, double end, double tolerance, const attractors *massive,
               near_moments *moments, double *step);

#endif
