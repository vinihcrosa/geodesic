#include "hole.h"

double horizon_radius(double mass) {
    return 2.0 * GEO_G * mass / (GEO_SPEED_OF_LIGHT * GEO_SPEED_OF_LIGHT);
}

/* True if the body `j` moves around the hole, and not the opposite. */
static bool orbits(const hole_body *hole, int32_t hole_count, const hole_body *holes, int32_t j) {
    if (j == hole->index) {
        return false;
    }
    for (int32_t k = 0; k < hole_count; ++k) {
        if (holes[k].index == j) {
            return holes[k].gm < hole->gm || (holes[k].gm == hole->gm && hole->index < j);
        }
    }
    return true;
}

void attract_to_holes(int32_t hole_count, const hole_body *holes, int32_t n, const double *mass,
                      const double *position, const double *velocity, double *acceleration) {
    for (int32_t h = 0; h < hole_count; ++h) {
        const hole_body *hole = &holes[h];
        const int32_t i = hole->index;
        if (!(hole->gm > 0.0)) {
            continue;
        }
        double reaction[3] = {0.0, 0.0, 0.0};
        for (int32_t j = 0; j < n; ++j) {
            if (!orbits(hole, hole_count, holes, j)) {
                continue;
            }
            double x[3];
            double v[3];
            double a[3];
            for (int32_t c = 0; c < 3; ++c) {
                x[c] = position[c * n + j] - position[c * n + i];
                v[c] = velocity[c * n + j] - velocity[c * n + i];
            }
            hole_correction(hole->gm, hole->horizon, x, v, a);
            for (int32_t c = 0; c < 3; ++c) {
                acceleration[c * n + j] += a[c];
                reaction[c] += mass[j] * a[c];
            }
        }
        for (int32_t c = 0; c < 3; ++c) {
            acceleration[c * n + i] -= reaction[c] / mass[i];
        }
    }
}

void bend_small(const hole_body *hole, const double position[3], const double velocity[3],
                double half, int32_t n, double *const x[3], double *const v[3],
                double *const a[3]) {
    for (int32_t i = 0; i < n; ++i) {
        double dx[3];
        double dv[3];
        double change[3];
        for (int32_t c = 0; c < 3; ++c) {
            dx[c] = x[c][i] - position[c];
            dv[c] = v[c][i] + half * a[c][i] - velocity[c];
        }
        hole_correction(hole->gm, hole->horizon, dx, dv, change);
        for (int32_t c = 0; c < 3; ++c) {
            a[c][i] += change[c];
        }
    }
}

double hole_energy(double horizon, const double x[3], const double v[3]) {
    const double r2 = x[0] * x[0] + x[1] * x[1] + x[2] * x[2];
    const double gap = fmax(1.0 - horizon / sqrt(r2), HOLE_EDGE);
    const double falling = x[0] * v[0] + x[1] * v[1] + x[2] * v[2];
    const double radial2 = falling * falling / r2;
    const double across2 = fmax(v[0] * v[0] + v[1] * v[1] + v[2] * v[2] - radial2, 0.0);
    /* 1 / gap^2 - 1 and 1 / gap - 1, without losing digits. */
    const double u = 1.0 - gap;
    return 0.5 * (radial2 * u * (1.0 + gap) / (gap * gap) + across2 * u / gap);
}

double hole_momentum_factor(double horizon, const double x[3]) {
    const double r = sqrt(x[0] * x[0] + x[1] * x[1] + x[2] * x[2]);
    const double gap = fmax(1.0 - horizon / r, HOLE_EDGE);
    return (1.0 - gap) / gap;
}
