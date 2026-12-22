#include "simulation.h"
#include "systems.h"

#include <string.h>

static double distance(const geo_body *a, const geo_body *b) {
    return hypot(hypot(a->x - b->x, a->y - b->y), a->z - b->z);
}

/* Random number between 0 and 1. Any simple generator is enough here. */
static double random_unit(uint32_t *state) {
    *state = *state * 1664525u + 1013904223u;
    return (double)*state / 4294967296.0;
}

/* Small bodies between 2.1 and 3.3 AU, with eccentricities up to 0.3. */
static void add_belt(geo_simulation *s, int32_t count) {
    uint32_t state = 1;
    for (int32_t i = 0; i < count; ++i) {
        const geo_orbit orbit = {.semi_major_axis = 2.1 + 1.2 * random_unit(&state),
                                 .eccentricity = 0.3 * random_unit(&state),
                                 .inclination = 0.3 * random_unit(&state),
                                 .ascending_node = 6.28 * random_unit(&state),
                                 .argument_of_pericenter = 6.28 * random_unit(&state),
                                 .mean_anomaly = 6.28 * random_unit(&state)};
        (void)add_in_orbit(s, GEO_SMALL, 1, &orbit, 0.0);
    }
}

/* Energy per unit of mass of a small body around the only massive one. */
static double orbital_energy(geo_simulation *s, int32_t index) {
    geo_body b;
    geo_body sun;
    CHECK(geo_get(s, geo_ids(s, GEO_SMALL)[index], &b) == GEO_OK && geo_get(s, 1, &sun) == GEO_OK);
    const double v2 = b.vx * b.vx + b.vy * b.vy + b.vz * b.vz;
    return 0.5 * v2 - GEO_G * sun.mass / distance(&b, &sun);
}

static void test_belt_energy(void) {
    enum { COUNT = 100 };
    geo_simulation *s = geo_create();
    const geo_body sun = {.mass = 1.0};
    CHECK(geo_add(s, GEO_MASSIVE, &sun) == 1);
    add_belt(s, COUNT);
    double start[COUNT];
    for (int32_t i = 0; i < COUNT; ++i) {
        start[i] = orbital_energy(s, i);
    }
    /* A steady growth would make the last century worse than the first one. */
    double worst[10] = {0.0};
    double drift = 0.0;
    double mean[2] = {0.0, 0.0};
    for (int year = 1; year <= 1000; ++year) {
        CHECK(geo_advance(s, year * YEAR, 0) == GEO_OK);
        const int century = (year - 1) / 100;
        for (int32_t i = 0; i < COUNT; ++i) {
            const double error = orbital_energy(s, i) / start[i] - 1.0;
            worst[century] = fmax(worst[century], fabs(error));
            if (century == 0 || century == 9) {
                mean[century / 9] += error / (100 * COUNT);
            }
        }
    }
    drift = fabs(mean[1] - mean[0]);
    printf("%d small bodies around the Sun, 1000 years: energy error %.1e in the first century, "
           "%.1e in the last one; mean moved by %.1e\n",
           COUNT, worst[0], worst[9], drift);
    for (int century = 0; century < 10; ++century) {
        CHECK(worst[century] < 1e-4);
    }
    CHECK(worst[9] < 1.05 * worst[0]);
    CHECK(drift < 1e-6);
    geo_destroy(s);
}

/* Comets change the number of divisions in each revolution, which is harder for leapfrog. */
static void test_eccentric_orbits(void) {
    geo_simulation *s = geo_create();
    const geo_body sun = {.mass = 1.0, .radius = 0.00465};
    CHECK(geo_add(s, GEO_MASSIVE, &sun) == 1);
    for (int i = 0; i < 3; ++i) {
        const geo_orbit orbit = {.semi_major_axis = 3.0,
                                 .eccentricity = (double[]){0.6, 0.9, 0.98}[i],
                                 .mean_anomaly = 3.0};
        (void)add_in_orbit(s, GEO_SMALL, 1, &orbit, 0.0);
    }
    double start[3];
    double worst[3][2] = {{0.0}};
    for (int32_t i = 0; i < 3; ++i) {
        start[i] = orbital_energy(s, i);
    }
    for (int year = 1; year <= 1000; ++year) {
        CHECK(geo_advance(s, year * YEAR, 0) == GEO_OK);
        for (int32_t i = 0; i < 3; ++i) {
            double *w = &worst[i][year > 500];
            *w = fmax(*w, fabs(orbital_energy(s, i) / start[i] - 1.0));
        }
    }
    for (int32_t i = 0; i < 3; ++i) {
        CHECK(worst[i][1] < (i == 0 ? 1e-4 : i == 1 ? 2e-4 : 2e-3));
        printf("eccentricity %.2f, 1000 years: energy error %.1e, then %.1e\n",
               (double[]){0.6, 0.9, 0.98}[i], worst[i][0], worst[i][1]);
    }
    geo_destroy(s);
}

/* The Sun, Jupiter and a body that passes at about 0.01 AU from it, halfway through 200 days. */
static geo_simulation *create_encounter(double shorter, int32_t *jupiter, int32_t *small) {
    geo_simulation *s = geo_create();
    const geo_body sun = {.mass = 1.0};
    CHECK(geo_add(s, GEO_MASSIVE, &sun) == 1);
    const geo_orbit orbit = {.semi_major_axis = 5.2};
    *jupiter = add_in_orbit(s, GEO_MASSIVE, 1, &orbit, 9.5479e-4);
    geo_body b;
    CHECK(geo_get(s, *jupiter, &b) == GEO_OK);
    b.mass = 0.0;
    b.x += 0.4;
    b.y += 0.02;
    b.vx -= 0.004;
    *small = geo_add(s, GEO_SMALL, &b);
    CHECK(*small > 0);
    CHECK(geo_set_small_step(s, 1.0 / shorter) == GEO_OK);
    CHECK(geo_set_small_precision(s, 0.01 / shorter) == GEO_OK);
    return s;
}

static void test_close_encounter(void) {
    /* The reference moves the third body with IAS15. Its mass is zero, so it is the same problem.
     */
    int32_t jupiter;
    int32_t small;
    geo_simulation *s = create_encounter(1.0, &jupiter, &small);
    geo_body b;
    CHECK(geo_get(s, small, &b) == GEO_OK);
    CHECK(geo_remove(s, small) == GEO_OK);
    const int32_t exact_id = geo_add(s, GEO_MASSIVE, &b);
    double closest = 1.0;
    for (int i = 1; i <= 20000; ++i) {
        CHECK(geo_advance(s, 0.01 * i, 0) == GEO_OK);
        geo_body planet;
        CHECK(geo_get(s, exact_id, &b) == GEO_OK && geo_get(s, jupiter, &planet) == GEO_OK);
        closest = fmin(closest, distance(&b, &planet));
    }
    geo_body exact;
    CHECK(geo_get(s, exact_id, &exact) == GEO_OK);
    geo_destroy(s);
    printf("encounter with Jupiter at %.4f AU\n", closest);
    CHECK(closest < 0.012);

    double error[4];
    for (int k = 0; k < 4; ++k) {
        const double shorter = (double)(1 << 2 * k);
        s = create_encounter(shorter, &jupiter, &small);
        CHECK(geo_advance(s, 200.0, 0) == GEO_OK);
        CHECK(geo_get(s, small, &b) == GEO_OK);
        error[k] = distance(&b, &exact);
        printf("  steps %2.0f times shorter: error %.1e AU after 200 days\n", shorter, error[k]);
        geo_destroy(s);
    }
    CHECK(error[0] < 1e-4);
    /* Second order: steps 4 times shorter give an error about 16 times smaller. */
    CHECK(error[2] < error[1] / 8.0 && error[3] < error[2] / 8.0);
}

/* The Sun, the planets and a belt in which one body orbits the Earth and divides its steps. */
static geo_simulation *create_mixed_system(void) {
    geo_simulation *s = create_solar_system();
    add_belt(s, 600);
    const geo_orbit satellite = {.semi_major_axis = 0.001, .eccentricity = 0.3};
    (void)add_in_orbit(s, GEO_SMALL, 4, &satellite, 0.0);
    return s;
}

static void test_display_intervals(void) {
    geo_simulation *a = create_mixed_system();
    geo_simulation *b = create_mixed_system();
    CHECK(geo_advance(a, 500.0, 0) == GEO_OK);
    for (int i = 1; i <= 1777; ++i) {
        const double time = 500.0 * i / 1777;
        while (geo_advance(b, time, 3) == GEO_INCOMPLETE) {
        }
        CHECK(geo_time(b) == time);
        (void)geo_field(b, GEO_SMALL, GEO_X);
    }
    for (int32_t k = 0; k < GEO_KIND_COUNT; ++k) {
        for (int32_t f = 0; f < GEO_FIELD_COUNT; ++f) {
            CHECK(memcmp(geo_field(a, (geo_kind)k, (geo_field_index)f),
                         geo_field(b, (geo_kind)k, (geo_field_index)f),
                         (size_t)geo_count(a, (geo_kind)k) * sizeof(double)) == 0);
        }
    }
    geo_destroy(a);
    geo_destroy(b);
}

/* Between two steps, the position must follow the velocity, also during an encounter. */
static void test_intermediate_positions(void) {
    geo_simulation *s = create_mixed_system();
    const int32_t count = geo_count(s, GEO_SMALL);
    double largest[2] = {0.0, 0.0};
    static double before[3][601];
    static double speed[3][601];
    const double dt = 1.0 / 512;
    for (int i = 0; i <= 5 * 512; ++i) {
        CHECK(geo_advance(s, 100.0 + i * dt, 0) == GEO_OK);
        double error = 0.0;
        double satellite = 0.0;
        for (int c = 0; c < 3; ++c) {
            const double *x = geo_field(s, GEO_SMALL, (geo_field_index)(GEO_X + c));
            const double *v = geo_field(s, GEO_SMALL, (geo_field_index)(GEO_VX + c));
            for (int32_t j = 0; j < count; ++j) {
                const double expected = before[c][j] + 0.5 * dt * (speed[c][j] + v[j]);
                double *e = j < count - 1 ? &error : &satellite;
                *e = fmax(*e, fabs(x[j] - expected));
                before[c][j] = x[j];
                speed[c][j] = v[j];
            }
        }
        if (i > 0) {
            largest[0] = fmax(largest[0], error);
            largest[1] = fmax(largest[1], satellite);
        }
    }
    printf("jump between readings: %.1e AU in the belt, %.1e AU for a satellite of the Earth\n",
           largest[0], largest[1]);
    /* The tolerance in docs/physics.md, 150 km. Bodies that divide their steps reach it: the
     * position between two steps depends on how that interval is divided. */
    CHECK(largest[0] < 1e-6);
    CHECK(largest[1] < 1e-6);
    geo_destroy(s);
}

/* Changing small bodies must not touch the trajectory of the massive ones. */
static void test_small_bodies_do_not_disturb(void) {
    geo_simulation *alone = create_solar_system();
    geo_simulation *s = create_mixed_system();
    for (int i = 1; i <= 50; ++i) {
        CHECK(geo_advance(s, 7.3 * i, 0) == GEO_OK);
        const geo_body body = {.x = 0.5 + i, .vy = 0.01, .mass = 1e-9};
        const int32_t id = geo_add(s, GEO_SMALL, &body);
        CHECK(id > 0);
        CHECK(geo_remove(s, geo_ids(s, GEO_SMALL)[3 * i]) == GEO_OK);
        geo_body read;
        CHECK(geo_get(s, id, &read) == GEO_OK && read.x == body.x);
    }
    CHECK(geo_advance(alone, 1000.0, 0) == GEO_OK && geo_advance(s, 1000.0, 0) == GEO_OK);
    for (int32_t f = 0; f < 6; ++f) {
        CHECK(memcmp(geo_field(alone, GEO_MASSIVE, (geo_field_index)f),
                     geo_field(s, GEO_MASSIVE, (geo_field_index)f), 9 * sizeof(double)) == 0);
    }
    geo_destroy(alone);
    geo_destroy(s);
}

/* A close binary needs so many steps that its trajectory does not fit in memory for one day. */
static void test_fast_massive_bodies(void) {
    geo_simulation *s = geo_create();
    const geo_body star = {.mass = 0.5};
    CHECK(geo_add(s, GEO_MASSIVE, &star) == 1);
    const geo_orbit close = {.semi_major_axis = 0.002};
    (void)add_in_orbit(s, GEO_MASSIVE, 1, &close, 0.5);
    center(s);
    const geo_body planet = {.x = 1.0, .vy = sqrt(GEO_G)};
    const int32_t id = geo_add(s, GEO_SMALL, &planet);
    const double period = geo_orbital_period(1.0, 1.0);
    CHECK(geo_advance(s, period, 0) == GEO_OK);
    geo_body b;
    CHECK(geo_get(s, id, &b) == GEO_OK);
    printf("planet of a close binary: %.1e AU from its start after one year, %.0f steps\n",
           distance(&b, &planet), geo_massive_steps(s));
    CHECK(distance(&b, &planet) < 1e-3);
    geo_destroy(s);
}

/* Small bodies that reach the center of a massive one, or start there, must stay finite. */
static void test_fall_to_the_center(void) {
    geo_simulation *s = geo_create();
    const geo_body sun = {.mass = 1.0};
    const geo_body planet = {.x = 5.0, .vy = 0.0077, .mass = 1e-3, .radius = 4.8e-4};
    CHECK(geo_add(s, GEO_MASSIVE, &sun) == 1);
    CHECK(geo_add(s, GEO_MASSIVE, &planet) == 2);
    const geo_body bodies[3] = {{.x = 1.0}, {.x = 0.0}, {.x = 5.1, .vy = 0.0077}};
    CHECK(geo_add_many(s, GEO_SMALL, 3, bodies) > 0);
    CHECK(geo_advance(s, 200.0, 0) == GEO_OK);
    for (int32_t i = 0; i < 3; ++i) {
        CHECK(isfinite(geo_field(s, GEO_SMALL, GEO_X)[i]));
        CHECK(isfinite(geo_field(s, GEO_SMALL, GEO_VX)[i]));
    }
    geo_destroy(s);
}

static void test_without_attraction(void) {
    geo_simulation *s = geo_create();
    const geo_body body = {.x = 1.0, .vx = 0.25};
    CHECK(geo_add(s, GEO_SMALL, &body) == 1);
    CHECK(geo_advance(s, 10.3, 0) == GEO_OK);
    geo_body b;
    CHECK(geo_get(s, 1, &b) == GEO_OK);
    CHECK_NEAR(b.x, 1.0 + 0.25 * 10.3, 1e-14);
    CHECK(geo_remove(s, 1) == GEO_OK);
    CHECK(geo_advance(s, 20.0, 0) == GEO_OK);
    CHECK(geo_set_small_step(s, 0.0) == GEO_ERROR_INVALID_ARGUMENT);
    CHECK(geo_set_small_precision(s, 0.2) == GEO_ERROR_INVALID_ARGUMENT);
    geo_destroy(s);
}

static void check_equal(geo_simulation *a, geo_simulation *b) {
    CHECK(geo_time(a) == geo_time(b) && geo_revision(a) == geo_revision(b));
    for (int32_t k = 0; k < GEO_KIND_COUNT; ++k) {
        const geo_kind kind = (geo_kind)k;
        const size_t count = (size_t)geo_count(a, kind);
        CHECK(geo_count(a, kind) == geo_count(b, kind));
        CHECK(memcmp(geo_ids(a, kind), geo_ids(b, kind), count * sizeof(int32_t)) == 0);
        for (int32_t f = 0; f < GEO_FIELD_COUNT; ++f) {
            CHECK(memcmp(geo_field(a, kind, (geo_field_index)f),
                         geo_field(b, kind, (geo_field_index)f), count * sizeof(double)) == 0);
        }
    }
}

/* A copy continues exactly like the original, and can bring it back to a previous state. */
static void test_copy(void) {
    geo_simulation *s = create_mixed_system();
    geo_simulation *saved = geo_create();
    geo_simulation *other = geo_create();
    CHECK(geo_copy(other, saved) == GEO_OK && geo_count(other, GEO_SMALL) == 0);
    CHECK(geo_copy(NULL, s) == GEO_ERROR_INVALID_ARGUMENT);
    CHECK(geo_copy(saved, s) == GEO_OK); /* before the first step */
    check_equal(saved, s);
    CHECK(geo_advance(s, 100.3, 0) == GEO_OK && geo_advance(saved, 100.3, 0) == GEO_OK);
    check_equal(saved, s);
    CHECK(geo_advance(s, 200.7, 0) == GEO_OK);
    CHECK(geo_copy(other, s) == GEO_OK); /* the first copy must not depend on the original */

    const geo_body star = {.x = 3.0, .mass = 0.1};
    const int32_t id = geo_add(s, GEO_MASSIVE, &star);
    CHECK(id > 0);
    CHECK(geo_advance(s, 300.0, 0) == GEO_OK);
    CHECK(geo_copy(s, saved) == GEO_OK); /* back to day 100.3, without the star */
    geo_body b;
    CHECK(geo_get(s, id, &b) == GEO_ERROR_NOT_FOUND);
    CHECK(geo_advance(s, 200.7, 0) == GEO_OK);
    check_equal(s, other);
    CHECK(geo_advance(s, 500.0, 0) == GEO_OK && geo_advance(other, 500.0, 0) == GEO_OK);
    check_equal(s, other);
    geo_destroy(s);
    geo_destroy(saved);
    geo_destroy(other);
}

int main(void) {
    test_belt_energy();
    test_eccentric_orbits();
    test_close_encounter();
    test_display_intervals();
    test_intermediate_positions();
    test_small_bodies_do_not_disturb();
    test_fast_massive_bodies();
    test_fall_to_the_center();
    test_without_attraction();
    test_copy();
    return 0;
}
