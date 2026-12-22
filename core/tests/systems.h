/* Systems of bodies shared by the native tests. */
#ifndef GEODESIC_TESTS_SYSTEMS_H
#define GEODESIC_TESTS_SYSTEMS_H

#include "check.h"
#include "geodesic/geodesic.h"

#define DEGREE (3.141592653589793 / 180.0)
#define YEAR 365.25

/* Mass, a, e, i, longitudes of the node, of the perihelion and of the planet at J2000. */
static const double PLANETS[8][7] = {
    {1.6601e-7, 0.387099, 0.205636, 7.00498, 48.33077, 77.45780, 252.25032},
    {2.4478e-6, 0.723336, 0.006777, 3.39468, 76.67984, 131.60247, 181.97910},
    {3.0404e-6, 1.000003, 0.016711, 0.0, 0.0, 102.93768, 100.46457},
    {3.2272e-7, 1.523710, 0.093394, 1.84969, 49.55954, -23.94363, -4.55343},
    {9.5479e-4, 5.202887, 0.048386, 1.30440, 100.47391, 14.72848, 34.39644},
    {2.8589e-4, 9.536676, 0.053862, 2.48599, 113.66242, 92.59888, 49.95424},
    {4.3662e-5, 19.189165, 0.047257, 0.77264, 74.01693, 170.95428, 313.23810},
    {5.1514e-5, 30.069923, 0.008590, 1.77004, 131.78423, 44.96476, -55.12003},
};

/* Adds a massive body in orbit around another one and returns its identifier. */
static inline int32_t add_in_orbit(geo_simulation *s, geo_kind kind, int32_t center,
                                   const geo_orbit *orbit, double mass) {
    geo_body around;
    CHECK(geo_get(s, center, &around) == GEO_OK);
    geo_body b = {.mass = mass};
    CHECK(geo_state_from_orbit(orbit, around.mass + mass, &b) == GEO_OK);
    b.x += around.x;
    b.y += around.y;
    b.z += around.z;
    b.vx += around.vx;
    b.vy += around.vy;
    b.vz += around.vz;
    const int32_t id = geo_add(s, kind, &b);
    CHECK(id > 0);
    return id;
}

/* Moves the origin to the center of mass of the massive bodies and stops its motion. */
static inline void center(geo_simulation *s) {
    geo_totals t;
    CHECK(geo_calculate_totals(s, GEO_MASSIVE, &t) == GEO_OK);
    const int32_t count = geo_count(s, GEO_MASSIVE);
    double position[3] = {0.0, 0.0, 0.0};
    for (int32_t i = 0; i < count; ++i) {
        const double mass = geo_field(s, GEO_MASSIVE, GEO_MASS)[i];
        for (int c = 0; c < 3; ++c) {
            position[c] += mass * geo_field(s, GEO_MASSIVE, (geo_field_index)(GEO_X + c))[i];
        }
    }
    for (int k = 0; k < GEO_KIND_COUNT; ++k) {
        for (int32_t i = 0; i < geo_count(s, (geo_kind)k); ++i) {
            const int32_t id = geo_ids(s, (geo_kind)k)[i];
            geo_body b;
            CHECK(geo_get(s, id, &b) == GEO_OK);
            b.x -= position[0] / t.mass;
            b.y -= position[1] / t.mass;
            b.z -= position[2] / t.mass;
            b.vx -= t.momentum[0] / t.mass;
            b.vy -= t.momentum[1] / t.mass;
            b.vz -= t.momentum[2] / t.mass;
            CHECK(geo_set(s, id, &b) == GEO_OK);
        }
    }
}

/* The Sun, with identifier 1, and the eight planets, with identifiers from 2. */
static inline geo_simulation *create_solar_system(void) {
    geo_simulation *s = geo_create();
    const geo_body sun = {.mass = 1.0};
    CHECK(geo_add(s, GEO_MASSIVE, &sun) == 1);
    for (int i = 0; i < 8; ++i) {
        const double *p = PLANETS[i];
        const geo_orbit orbit = {.semi_major_axis = p[1],
                                 .eccentricity = p[2],
                                 .inclination = p[3] * DEGREE,
                                 .ascending_node = p[4] * DEGREE,
                                 .argument_of_pericenter = (p[5] - p[4]) * DEGREE,
                                 .mean_anomaly = (p[6] - p[5]) * DEGREE};
        (void)add_in_orbit(s, GEO_MASSIVE, 1, &orbit, p[0]);
    }
    center(s);
    return s;
}

static inline double total_energy(geo_simulation *s) {
    geo_totals totals;
    CHECK(geo_calculate_totals(s, GEO_MASSIVE, &totals) == GEO_OK);
    return totals.kinetic_energy + totals.potential_energy;
}

#endif
