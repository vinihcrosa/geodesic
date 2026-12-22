/*
 * Motion around a black hole that does not rotate: the generalized Newtonian force of Tejeda and
 * Rosswog (2013), MNRAS 433, 1930 (arXiv:1303.4068). See "Black hole" in docs/physics.md.
 */
#ifndef GEODESIC_SRC_HOLE_H
#define GEODESIC_SRC_HOLE_H

#include "geodesic/geodesic.h"

#include <math.h>
#include <stdbool.h>

/* A massive body that is a black hole. */
typedef struct {
    int32_t index;  /* among the massive bodies */
    double gm;      /* G * mass */
    double horizon; /* Schwarzschild radius, 2 G M / c^2 */
} hole_body;

/*
 * Closer than this to the horizon, compared with its radius, a body stops feeling any force. It is
 * well inside the radius of capture, so only bodies that cannot be captured reach it.
 */
#define HOLE_EDGE 1e-3

/*
 * Distance from the center, compared with the radius of the horizon, at which the hole captures a
 * body. In the time of a distant observer, which is the one of the simulation, nothing ever reaches
 * the horizon itself.
 */
#define HOLE_CAPTURE 1.01

double horizon_radius(double mass);

/*
 * What has to be added to the Newtonian acceleration of a body, from its position and velocity
 * relative to the hole. The complete force is
 *
 *   a = -GM x / r^3 (1 - rs / r)^2 + rs (x.v) / (r^2 (r - rs)) v - 3/2 rs |x × v|^2 / r^5 x
 *
 * which is written here so that the difference with Newton keeps all its digits far away.
 */
static inline void hole_correction(double gm, double horizon, const double x[3], const double v[3],
                                   double a[3]) {
    const double r2 = x[0] * x[0] + x[1] * x[1] + x[2] * x[2];
    const double inverse2 = 1.0 / r2;
    const double inverse = sqrt(inverse2);
    const double u = horizon * inverse;
    const double newton = gm * inverse2 * inverse;
    const double gap = 1.0 - u;
    if (!(gap > HOLE_EDGE)) {
        for (int32_t k = 0; k < 3; ++k) {
            a[k] = newton * x[k];
        }
        return;
    }
    const double falling = x[0] * v[0] + x[1] * v[1] + x[2] * v[2];
    const double v2 = v[0] * v[0] + v[1] * v[1] + v[2] * v[2];
    /* |x × v|^2, never negative because of rounding. */
    const double across = fmax(r2 * v2 - falling * falling, 0.0);
    const double radial = newton * u * (2.0 - u) - 1.5 * u * across * inverse2 * inverse2;
    const double along = u * falling * inverse2 / gap;
    for (int32_t k = 0; k < 3; ++k) {
        a[k] = radial * x[k] + along * v[k];
    }
}

/*
 * Adds the corrections to the acceleration of all the massive bodies. Each one is pulled by the
 * hole, and the hole receives the opposite force, so the total momentum does not change. Between
 * two holes, the lighter one is the body that moves around the other one. Vectors hold every x,
 * then every y, then every z.
 */
void attract_to_holes(int32_t hole_count, const hole_body *holes, int32_t n, const double *mass,
                      const double *position, const double *velocity, double *acceleration);

/*
 * Adds the corrections to `n` small bodies, whose arrays have the place `start`. `velocity` is the
 * one that they had `half` days ago, with the acceleration that is already in `a`.
 */
void bend_small(const hole_body *hole, const double position[3], const double velocity[3],
                double half, int32_t n, double *const x[3], double *const v[3], double *const a[3]);

/*
 * What the model adds to the kinetic energy of a body with mass one, and to its angular momentum
 * around the hole, from its position and velocity relative to it. Both are then constant.
 */
double hole_energy(double horizon, const double x[3], const double v[3]);
double hole_momentum_factor(double horizon, const double x[3]);

#endif
