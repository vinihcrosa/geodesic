#include "geodesic/belt.h"

#include <math.h>
#include <stdlib.h>

#define MASSIVE GEO_BELT_MASSIVE_COUNT

/* Small bodies processed together, so that their state stays in the processor's fastest cache. */
#define BLOCK 512

/* About 150 km. Avoids a division by zero if two bodies coincide. */
#define SOFTENING_SQUARED 1e-12

static const double DEGREE = 3.141592653589793 / 180.0;

typedef struct {
    double *x, *y, *z;
    double *vx, *vy, *vz;
    double *ax, *ay, *az;
} bodies;

struct geo_belt {
    int32_t small_count;
    double time;
    double mass[MASSIVE];
    double massive_storage[9 * MASSIVE];
    bodies massive;
    bodies small;
    double *storage; /* state of the small bodies */
    double *output;  /* interleaved positions */
};

/* ---------------------------------------------------------------- forces */

/* Adds the attraction of one mass to n bodies. Written so that compilers can use SIMD. */
static void add_attraction(int32_t n, double px, double py, double pz, double gm,
                           const double *restrict x, const double *restrict y,
                           const double *restrict z, double *restrict ax, double *restrict ay,
                           double *restrict az) {
    for (int32_t i = 0; i < n; ++i) {
        const double dx = px - x[i];
        const double dy = py - y[i];
        const double dz = pz - z[i];
        const double r2 = dx * dx + dy * dy + dz * dz + SOFTENING_SQUARED;
        const double f = gm / (r2 * sqrt(r2));
        ax[i] += f * dx;
        ay[i] += f * dy;
        az[i] += f * dz;
    }
}

static void accelerate_massive(geo_belt *belt) {
    bodies *b = &belt->massive;
    for (int32_t i = 0; i < MASSIVE; ++i) {
        b->ax[i] = b->ay[i] = b->az[i] = 0.0;
        for (int32_t j = 0; j < MASSIVE; ++j) {
            if (j != i) {
                add_attraction(1, b->x[j], b->y[j], b->z[j], GEO_G * belt->mass[j], b->x + i,
                               b->y + i, b->z + i, b->ax + i, b->ay + i, b->az + i);
            }
        }
    }
}

static void accelerate_small(geo_belt *belt, int32_t start, int32_t n) {
    const bodies *m = &belt->massive;
    bodies *s = &belt->small;
    for (int32_t i = start; i < start + n; ++i) {
        s->ax[i] = s->ay[i] = s->az[i] = 0.0;
    }
    for (int32_t j = 0; j < MASSIVE; ++j) {
        add_attraction(n, m->x[j], m->y[j], m->z[j], GEO_G * belt->mass[j], s->x + start,
                       s->y + start, s->z + start, s->ax + start, s->ay + start, s->az + start);
    }
}

/* ------------------------------------------------------------- leapfrog */

static void advance(int32_t n, double h, double *restrict value, const double *restrict rate) {
    for (int32_t i = 0; i < n; ++i) {
        value[i] += h * rate[i];
    }
}

static void kick(const bodies *b, int32_t start, int32_t n, double h) {
    advance(n, h, b->vx + start, b->ax + start);
    advance(n, h, b->vy + start, b->ay + start);
    advance(n, h, b->vz + start, b->az + start);
}

static void drift(const bodies *b, int32_t start, int32_t n, double h) {
    advance(n, h, b->x + start, b->vx + start);
    advance(n, h, b->y + start, b->vy + start);
    advance(n, h, b->z + start, b->vz + start);
}

int32_t geo_belt_step(geo_belt *belt, double dt, int32_t steps) {
    if (!belt || steps < 0 || !(fabs(dt) <= 1e6)) {
        return GEO_ERROR_INVALID_ARGUMENT;
    }
    const double half = 0.5 * dt;
    for (int32_t step = 0; step < steps; ++step) {
        kick(&belt->massive, 0, MASSIVE, half);
        drift(&belt->massive, 0, MASSIVE, dt);
        accelerate_massive(belt);
        kick(&belt->massive, 0, MASSIVE, half);

        /* The small bodies only need the new positions of the massive ones. */
        for (int32_t start = 0; start < belt->small_count; start += BLOCK) {
            const int32_t left = belt->small_count - start;
            const int32_t n = left < BLOCK ? left : BLOCK;
            kick(&belt->small, start, n, half);
            drift(&belt->small, start, n, dt);
            accelerate_small(belt, start, n);
            kick(&belt->small, start, n, half);
        }
        belt->time += dt;
    }
    return GEO_OK;
}

/* -------------------------------------------------------- initial state */

typedef struct {
    double mass;       /* solar masses */
    double a;          /* semi-major axis, AU */
    double e;          /* eccentricity */
    double i;          /* inclination, degrees */
    double node;       /* longitude of the ascending node, degrees */
    double perihelion; /* longitude of perihelion, degrees */
    double longitude;  /* mean longitude, degrees */
} orbit;

/*
 * Rounded elements for J2000 in the ecliptic frame, from "Approximate Positions of the Planets"
 * (JPL, https://ssd.jpl.nasa.gov/planets/approx_pos.html), and approximate elements of Ceres.
 */
static const orbit PLANETS[MASSIVE - 1] = {
    {1.6601e-7, 0.387099, 0.205636, 7.00498, 48.33077, 77.45780, 252.25032},
    {2.4478e-6, 0.723336, 0.006777, 3.39468, 76.67984, 131.60247, 181.97910},
    {3.0404e-6, 1.000003, 0.016711, 0.0, 0.0, 102.93768, 100.46457},
    {3.2272e-7, 1.523710, 0.093394, 1.84969, 49.55954, -23.94363, -4.55343},
    {9.5479e-4, 5.202887, 0.048386, 1.30440, 100.47391, 14.72848, 34.39644},
    {2.8589e-4, 9.536676, 0.053862, 2.48599, 113.66242, 92.59888, 49.95424},
    {4.3662e-5, 19.189165, 0.047257, 0.77264, 74.01693, 170.95428, 313.23810},
    {5.1514e-5, 30.069923, 0.008590, 1.77004, 131.78423, 44.96476, -55.12003},
    {4.72e-10, 2.7675, 0.0758, 10.593, 80.33, 153.9, 160.0},
};

static double solve_kepler(double mean_anomaly, double e) {
    double anomaly = mean_anomaly + e * sin(mean_anomaly);
    for (int32_t i = 0; i < 12; ++i) {
        anomaly -= (anomaly - e * sin(anomaly) - mean_anomaly) / (1.0 - e * cos(anomaly));
    }
    return anomaly;
}

static void place_on_orbit(const bodies *b, int32_t index, const orbit *o) {
    const double w = (o->perihelion - o->node) * DEGREE;
    const double node = o->node * DEGREE;
    const double inclination = o->i * DEGREE;
    const double anomaly = solve_kepler((o->longitude - o->perihelion) * DEGREE, o->e);
    const double shape = sqrt(1.0 - o->e * o->e);

    /* Position and velocity in the plane of the orbit. */
    const double n = sqrt(GEO_G * (1.0 + o->mass) / (o->a * o->a * o->a));
    const double rate = n / (1.0 - o->e * cos(anomaly));
    const double p = o->a * (cos(anomaly) - o->e);
    const double q = o->a * shape * sin(anomaly);
    const double vp = -o->a * sin(anomaly) * rate;
    const double vq = o->a * shape * cos(anomaly) * rate;

    const double px = cos(w) * cos(node) - sin(w) * sin(node) * cos(inclination);
    const double py = cos(w) * sin(node) + sin(w) * cos(node) * cos(inclination);
    const double pz = sin(w) * sin(inclination);
    const double qx = -sin(w) * cos(node) - cos(w) * sin(node) * cos(inclination);
    const double qy = -sin(w) * sin(node) + cos(w) * cos(node) * cos(inclination);
    const double qz = cos(w) * sin(inclination);

    b->x[index] = p * px + q * qx;
    b->y[index] = p * py + q * qy;
    b->z[index] = p * pz + q * qz;
    b->vx[index] = vp * px + vq * qx;
    b->vy[index] = vp * py + vq * qy;
    b->vz[index] = vp * pz + vq * qz;
}

/* SplitMix64, by Sebastiano Vigna (public domain algorithm). */
static double random_unit(uint64_t *state) {
    uint64_t z = (*state += UINT64_C(0x9E3779B97F4A7C15));
    z = (z ^ (z >> 30)) * UINT64_C(0xBF58476D1CE4E5B9);
    z = (z ^ (z >> 27)) * UINT64_C(0x94D049BB133111EB);
    return (double)((z ^ (z >> 31)) >> 11) * 0x1.0p-53;
}

static double random_rayleigh(uint64_t *state, double sigma) {
    return sigma * sqrt(-2.0 * log(1.0 - random_unit(state)));
}

/* Real belts have few bodies in these resonances with Jupiter (the Kirkwood gaps). */
static int in_resonance_gap(double a) {
    return fabs(a - 2.501) < 0.022 || fabs(a - 2.825) < 0.018 || fabs(a - 2.958) < 0.012 ||
           fabs(a - 3.278) < 0.03;
}

static void place_small_bodies(geo_belt *belt, uint32_t seed) {
    uint64_t state = seed;
    for (int32_t i = 0; i < belt->small_count; ++i) {
        orbit o = {0};
        do {
            o.a = 2.1 + 1.2 * random_unit(&state);
        } while (in_resonance_gap(o.a));
        o.e = fmin(random_rayleigh(&state, 0.09), 0.3);
        o.i = fmin(random_rayleigh(&state, 5.0), 30.0);
        o.node = 360.0 * random_unit(&state);
        o.perihelion = 360.0 * random_unit(&state);
        o.longitude = 360.0 * random_unit(&state);
        place_on_orbit(&belt->small, i, &o);
    }
}

/* Moves the origin to the center of mass, so that the system does not drift away. */
static void center_on_barycenter(geo_belt *belt) {
    double *const massive[6] = {belt->massive.x,  belt->massive.y,  belt->massive.z,
                                belt->massive.vx, belt->massive.vy, belt->massive.vz};
    double *const small[6] = {belt->small.x,  belt->small.y,  belt->small.z,
                              belt->small.vx, belt->small.vy, belt->small.vz};
    double total = 0.0;
    for (int32_t i = 0; i < MASSIVE; ++i) {
        total += belt->mass[i];
    }
    for (int32_t k = 0; k < 6; ++k) {
        double center = 0.0;
        for (int32_t i = 0; i < MASSIVE; ++i) {
            center += belt->mass[i] * massive[k][i];
        }
        center /= total;
        for (int32_t i = 0; i < MASSIVE; ++i) {
            massive[k][i] -= center;
        }
        for (int32_t i = 0; i < belt->small_count; ++i) {
            small[k][i] -= center;
        }
    }
}

static bodies split_storage(double *storage, size_t n) {
    return (bodies){storage,         storage + n,     storage + 2 * n,
                    storage + 3 * n, storage + 4 * n, storage + 5 * n,
                    storage + 6 * n, storage + 7 * n, storage + 8 * n};
}

geo_belt *geo_belt_create(int32_t small_count, uint32_t seed) {
    if (small_count < 0 || small_count > 1000000) {
        return NULL;
    }
    const size_t n = (size_t)small_count;
    geo_belt *belt = calloc(1, sizeof *belt);
    if (!belt) {
        return NULL;
    }
    belt->storage = calloc(9 * n + 1, sizeof(double));
    belt->output = calloc(3 * (n + MASSIVE), sizeof(double));
    if (!belt->storage || !belt->output) {
        geo_belt_destroy(belt);
        return NULL;
    }
    belt->small_count = small_count;
    belt->small = split_storage(belt->storage, n);
    belt->massive = split_storage(belt->massive_storage, MASSIVE);

    belt->mass[0] = 1.0;
    for (int32_t i = 1; i < MASSIVE; ++i) {
        belt->mass[i] = PLANETS[i - 1].mass;
        place_on_orbit(&belt->massive, i, &PLANETS[i - 1]);
    }
    place_small_bodies(belt, seed);
    center_on_barycenter(belt);

    accelerate_massive(belt);
    for (int32_t start = 0; start < small_count; start += BLOCK) {
        const int32_t left = small_count - start;
        accelerate_small(belt, start, left < BLOCK ? left : BLOCK);
    }
    return belt;
}

void geo_belt_destroy(geo_belt *belt) {
    if (belt) {
        free(belt->storage);
        free(belt->output);
        free(belt);
    }
}

/* --------------------------------------------------------------- output */

double geo_belt_time(const geo_belt *belt) { return belt->time; }

static double *write_positions(double *output, const bodies *b, int32_t n) {
    for (int32_t i = 0; i < n; ++i) {
        output[0] = b->x[i];
        output[1] = b->y[i];
        output[2] = b->z[i];
        output += 3;
    }
    return output;
}

const double *geo_belt_positions(geo_belt *belt) {
    double *next = write_positions(belt->output, &belt->massive, MASSIVE);
    write_positions(next, &belt->small, belt->small_count);
    return belt->output;
}

double geo_belt_massive_energy(const geo_belt *belt) {
    const bodies *b = &belt->massive;
    double energy = 0.0;
    for (int32_t i = 0; i < MASSIVE; ++i) {
        const double v2 = b->vx[i] * b->vx[i] + b->vy[i] * b->vy[i] + b->vz[i] * b->vz[i];
        energy += 0.5 * belt->mass[i] * v2;
        for (int32_t j = i + 1; j < MASSIVE; ++j) {
            const double dx = b->x[i] - b->x[j];
            const double dy = b->y[i] - b->y[j];
            const double dz = b->z[i] - b->z[j];
            const double r = sqrt(dx * dx + dy * dy + dz * dz + SOFTENING_SQUARED);
            energy -= GEO_G * belt->mass[i] * belt->mass[j] / r;
        }
    }
    return energy;
}
