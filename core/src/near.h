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
               double *room, double *step);

/* Calculates the acceleration and the rate of change from the position and the velocity. */
void near_measure(near_body *body, const attractors *massive, double *room);

#endif
