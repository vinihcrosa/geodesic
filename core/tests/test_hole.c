/* Motion around a black hole: the force itself, its limit far away and what it conserves. The
 * comparison with general relativity is in test_geodesic.c. */
#include <string.h>

#include "../src/hole.h"
#include "check.h"
#include "geodesic/geodesic.h"
#include "random.h"

#define C2 (GEO_SPEED_OF_LIGHT * GEO_SPEED_OF_LIGHT)
#define ARCSECONDS (3600.0 * 180.0 / GEO_PI)

static int32_t add_hole(geo_simulation *s, const geo_body *body) {
    const int32_t id = geo_add(s, GEO_MASSIVE, body);
    CHECK(id > 0);
    const geo_matter matter = {.material = GEO_BLACK_HOLE};
    CHECK(geo_set_matter(s, id, 1, &matter) == GEO_OK);
    return id;
}

static geo_body difference(geo_simulation *s, int32_t id, int32_t center) {
    geo_body b;
    geo_body c;
    CHECK(geo_get(s, id, &b) == GEO_OK);
    CHECK(geo_get(s, center, &c) == GEO_OK);
    b.x -= c.x;
    b.y -= c.y;
    b.z -= c.z;
    b.vx -= c.vx;
    b.vy -= c.vy;
    b.vz -= c.vz;
    return b;
}

/* Speed of a circular orbit of the model. */
static double circular_speed(double mass, double r) {
    const double u = horizon_radius(mass) / r;
    return sqrt(GEO_G * mass / r) * (1.0 - u) / sqrt(1.0 - 1.5 * u);
}

/* The formula of the paper, written as it is there, against the one of the core. */
static void test_formula(void) {
    const double mass = 3.0;
    const double gm = GEO_G * mass;
    const double rs = geo_horizon_radius(mass);
    CHECK_NEAR(rs, 2.0 * gm / C2, 1e-15 * rs);
    CHECK_NEAR(geo_horizon_radius(1.0) * GEO_KILOMETERS_PER_AU, 2.95325, 1e-5);
    uint64_t state = 7;
    for (int32_t i = 0; i < 20000; ++i) {
        /* From just outside of the horizon to 10,000 times its radius, up to the speed of light. */
        const double r = rs * (1.0 + 0.0011 * pow(1e7, random_between(&state, 0.0, 1.0)));
        const double speed = GEO_SPEED_OF_LIGHT * random_between(&state, 0.0, 1.0);
        const double a = random_between(&state, 0.0, 6.28);
        const double b = random_between(&state, 0.0, 6.28);
        const double z = random_between(&state, -1.0, 1.0);
        const double x[3] = {r * sqrt(1.0 - z * z) * cos(a), r * sqrt(1.0 - z * z) * sin(a), r * z};
        const double v[3] = {speed * cos(b), speed * sin(b) * 0.8, speed * sin(b) * 0.6};
        const double xv = x[0] * v[0] + x[1] * v[1] + x[2] * v[2];
        const double l[3] = {x[1] * v[2] - x[2] * v[1], x[2] * v[0] - x[0] * v[2],
                             x[0] * v[1] - x[1] * v[0]};
        const double l2 = l[0] * l[0] + l[1] * l[1] + l[2] * l[2];
        double added[3];
        hole_correction(gm, rs, x, v, added);
        const double gravity = gm / (r * r) * (1.0 - rs / r) * (1.0 - rs / r);
        const double falling = rs * xv / (r * r * (r - rs));
        const double turning = 1.5 * rs * l2 / pow(r, 5.0);
        const double size = gm / (r * r) + fabs(falling) * speed + turning * r;
        for (int32_t k = 0; k < 3; ++k) {
            const double expected = -gravity * x[k] / r + falling * v[k] - turning * x[k];
            const double actual = added[k] - gm * x[k] / (r * r * r);
            CHECK(isfinite(actual));
            CHECK_NEAR(actual, expected, 1e-11 * size);
        }
    }
    /* Inside, nothing pulls, and nothing is invalid. */
    const double x[3] = {0.5 * rs, 0.0, 0.0};
    const double v[3] = {1.0, 2.0, 3.0};
    double added[3];
    hole_correction(gm, rs, x, v, added);
    CHECK_NEAR(added[0], gm / (x[0] * x[0]), 1e-12 * added[0]);
}

/* At 10,000 horizon radii, the first terms in rs / r are all that is left. */
static void test_far_away(void) {
    const double gm = GEO_G;
    const double rs = geo_horizon_radius(1.0);
    const double r = 1e4 * rs;
    const double x[3] = {r, 0.0, 0.0};
    const double rest[3] = {0.0, 0.0, 0.0};
    double added[3];
    hole_correction(gm, rs, x, rest, added);
    CHECK_NEAR(added[0] / (gm / (r * r)), 2e-4, 2e-8);
    /* In a circular orbit, v^2 = G M / r: 2 rs / r - 3/2 rs / r of it stay. */
    const double around[3] = {0.0, sqrt(gm / r), 0.0};
    hole_correction(gm, rs, x, around, added);
    CHECK_NEAR(added[0] / (gm / (r * r)), 0.5e-4, 2e-8);
    CHECK_NEAR(added[1], 0.0, 1e-30);
}

/* Angle that the pericenter advances for each orbit, for an orbit that starts there. */
static double pericenter_advance(double hole, double mass, double a, double e, int32_t orbits) {
    geo_simulation *s = geo_create();
    const int32_t center = add_hole(s, &(geo_body){.mass = hole});
    const double gm = GEO_G * (hole + mass);
    const geo_body body = {
        .x = a * (1.0 - e), .vy = sqrt(gm / a * (1.0 + e) / (1.0 - e)), .mass = mass};
    const int32_t id = geo_add(s, GEO_MASSIVE, &body);
    CHECK(id > 0);
    const double period = geo_orbital_period(a, hole + mass);
    CHECK(geo_advance(s, orbits * period, 0) == GEO_OK);
    const geo_body b = difference(s, id, center);
    /* The vector of Laplace, Runge and Lenz points to the pericenter. */
    const double l = b.x * b.vy - b.y * b.vx;
    const double r = hypot(b.x, b.y);
    const double angle = atan2(-b.vx * l - gm * b.y / r, b.vy * l - gm * b.x / r);
    geo_destroy(s);
    return angle / orbits;
}

static void test_mercury(void) {
    const double a = 0.38709893;
    const double e = 0.20563069;
    const double mercury = 1.6601e-7;
    const double orbits_per_century = 36525.0 / geo_orbital_period(a, 1.0 + mercury);
    const double advance =
        pericenter_advance(1.0, mercury, a, e, 415) * orbits_per_century * ARCSECONDS;
    printf("Mercury: %.4f arcseconds per century, observed 42.98\n", advance);
    CHECK_NEAR(advance, 42.98, 0.01 * 42.98);
    CHECK_NEAR(advance, 42.98, 0.001 * 42.98);

    /* The same formula with a stronger field: 10,000 horizon radii. */
    const double rs = geo_horizon_radius(1.0);
    const double strong = pericenter_advance(1.0, 0.0, 1e4 * rs, 0.5, 20);
    CHECK_NEAR(strong, 3.0 * GEO_PI * 1e-4 / 0.75, 2e-3 * strong);
}

/* A circular orbit stays circular, with the speed of the model, and conserves everything. */
static void test_circular_orbit(void) {
    const double hole = 4e6;
    const double rs = geo_horizon_radius(hole);
    const double r = 6.0 * rs;
    const double speed = circular_speed(hole, r);
    geo_simulation *s = geo_create();
    const int32_t center = add_hole(s, &(geo_body){.mass = hole});
    const int32_t id = geo_add(s, GEO_MASSIVE, &(geo_body){.x = r, .vy = speed, .mass = 1e-9});
    geo_totals before;
    CHECK(geo_calculate_totals(s, GEO_MASSIVE, &before) == GEO_OK);
    const double period = 2.0 * GEO_PI * r / speed;
    for (int32_t i = 1; i <= 50; ++i) {
        CHECK(geo_advance(s, 0.31 * i * period, 0) == GEO_OK);
        const geo_body b = difference(s, id, center);
        CHECK_NEAR(hypot(b.x, b.y), r, 1e-9 * r);
    }
    geo_totals after;
    CHECK(geo_calculate_totals(s, GEO_MASSIVE, &after) == GEO_OK);
    const double energy = before.kinetic_energy + before.potential_energy;
    CHECK_NEAR(after.kinetic_energy + after.potential_energy, energy, 1e-11 * fabs(energy));
    CHECK_NEAR(after.angular_momentum[2], before.angular_momentum[2],
               1e-11 * before.angular_momentum[2]);
    geo_destroy(s);
}

/* An eccentric and inclined orbit conserves the energy and angular momentum of the model, and a
 * star of similar mass does not push the center of mass. */
static void test_conservation(void) {
    const double hole = 1e6;
    const double rs = geo_horizon_radius(hole);
    for (int32_t heavy = 0; heavy < 2; ++heavy) {
        const double mass = heavy ? 0.3 * hole : 1e-6;
        geo_simulation *s = geo_create();
        (void)add_hole(s, &(geo_body){.mass = hole, .vz = 3.0});
        (void)geo_add(s, GEO_MASSIVE,
                      &(geo_body){.x = 40.0 * rs,
                                  .vy = 0.7 * circular_speed(hole, 40.0 * rs),
                                  .vz = 5.0,
                                  .mass = mass});
        geo_totals before;
        geo_totals after;
        CHECK(geo_calculate_totals(s, GEO_MASSIVE, &before) == GEO_OK);
        CHECK(geo_advance(s, 1.5, 0) == GEO_OK);
        CHECK(geo_calculate_totals(s, GEO_MASSIVE, &after) == GEO_OK);
        const double size = mass * GEO_SPEED_OF_LIGHT;
        for (int32_t k = 0; k < 3; ++k) {
            const double scale = fmax(size, fabs(before.momentum[k]));
            CHECK_NEAR(after.momentum[k], before.momentum[k], 1e-12 * scale);
        }
        if (!heavy) {
            CHECK_NEAR(after.kinetic_energy + after.potential_energy,
                       before.kinetic_energy + before.potential_energy,
                       1e-12 * before.kinetic_energy);
        }
        geo_destroy(s);
    }
}

/* A small body moves like a massive one with no mass, also next to another star. */
static void test_small_bodies(void) {
    const double hole = 1e6;
    const double rs = geo_horizon_radius(hole);
    const double r = 50.0 * rs;
    const double speed = 0.9 * circular_speed(hole, r);
    geo_simulation *s = geo_create();
    const int32_t center = add_hole(s, &(geo_body){.mass = hole, .vx = 2.0});
    (void)geo_add(s, GEO_MASSIVE, &(geo_body){.y = -400.0 * rs, .mass = 1e4, .radius = 0.01});
    const geo_body body = {.x = r, .vy = speed, .vx = 2.0};
    const int32_t reference = geo_add(s, GEO_MASSIVE, &body);
    const int32_t small = geo_add(s, GEO_SMALL, &body);
    const double period = 2.0 * GEO_PI * r / speed;
    CHECK(geo_set_small_step(s, period / 4000.0) == GEO_OK);
    CHECK(geo_advance(s, period, 0) == GEO_OK);
    const geo_body a = difference(s, reference, center);
    const geo_body b = difference(s, small, center);
    CHECK_NEAR(b.x, a.x, 1e-4 * r);
    CHECK_NEAR(b.y, a.y, 1e-4 * r);
    geo_destroy(s);
}

/* The same orbit in radii of the horizon needs the same work around a hole of any mass. */
static void test_stellar_hole(void) {
    double steps[2];
    for (int32_t i = 0; i < 2; ++i) {
        const double hole = i == 0 ? 3.0 : 4e6;
        const double r = 10.0 * geo_horizon_radius(hole);
        const double speed = 0.95 * circular_speed(hole, r);
        geo_simulation *s = geo_create();
        (void)add_hole(s, &(geo_body){.mass = hole});
        (void)geo_add(s, GEO_MASSIVE, &(geo_body){.x = r, .vy = speed});
        CHECK(geo_advance(s, 5.0 * 2.0 * GEO_PI * r / speed, 0) == GEO_OK);
        steps[i] = geo_massive_steps(s);
        geo_destroy(s);
    }
    CHECK_NEAR(steps[0], steps[1], 0.02 * steps[1]);
}

/* The radius follows the mass, and what makes no sense is rejected. */
static void test_body(void) {
    geo_simulation *s = geo_create();
    const int32_t id = add_hole(s, &(geo_body){.mass = 10.0, .radius = 3.0});
    geo_body b;
    CHECK(geo_get(s, id, &b) == GEO_OK);
    CHECK(b.radius == geo_horizon_radius(10.0));
    b.mass = 25.0;
    CHECK(geo_set(s, id, &b) == GEO_OK);
    CHECK(geo_get(s, id, &b) == GEO_OK);
    CHECK(b.radius == geo_horizon_radius(25.0));
    CHECK(geo_set_kind(s, id, GEO_SMALL) == GEO_ERROR_INVALID_ARGUMENT);
    const geo_shape shape = {.radius = 1.0, .j2 = 1e-3, .pole = {0.0, 0.0, 1.0}};
    CHECK(geo_set_shape(s, id, &shape) == GEO_ERROR_INVALID_ARGUMENT);
    const int32_t small = geo_add(s, GEO_SMALL, &(geo_body){.x = 1.0});
    const geo_matter matter = {.material = GEO_BLACK_HOLE};
    CHECK(geo_set_matter(s, small, 1, &matter) == GEO_ERROR_INVALID_ARGUMENT);

    /* The field is the pull on a body at rest, and its potential has no jump. */
    const double rs = geo_horizon_radius(25.0);
    const double points[] = {3.0 * rs, 0.0, 0.0, 0.5 * rs, 0.0, 0.0};
    double values[8];
    CHECK(geo_calculate_field(s, 2, points, values) == GEO_OK);
    CHECK_NEAR(values[0], -GEO_G * 25.0 / (9.0 * rs * rs) * 4.0 / 9.0, 1e-12 * fabs(values[0]));
    CHECK_NEAR(values[3], -GEO_G * 25.0 / (3.0 * rs), 1e-12 * fabs(values[3]));
    CHECK(values[4] == 0.0);
    CHECK_NEAR(values[7], -GEO_G * 25.0 / rs, 1e-12 * fabs(values[7]));
    geo_destroy(s);
}

static void test_validity(void) {
    const double rs = geo_horizon_radius(1e6);
    geo_simulation *s = geo_create();
    (void)add_hole(s, &(geo_body){.mass = 1e6});
    CHECK(geo_check_validity(s) == 0);
    const int32_t star = geo_add(s, GEO_MASSIVE, &(geo_body){.x = 50.0 * rs, .mass = 1.0});
    CHECK(geo_check_validity(s) == 0);
    /* A heavy star is only a problem when it is close. */
    CHECK(geo_set(s, star, &(geo_body){.x = 50.0 * rs, .mass = 2e4}) == GEO_OK);
    CHECK(geo_check_validity(s) == GEO_HEAVY_COMPANION);
    CHECK(geo_set(s, star, &(geo_body){.x = 5000.0 * rs, .mass = 2e4}) == GEO_OK);
    CHECK(geo_check_validity(s) == 0);
    /* Another hole of similar mass is one everywhere. */
    const geo_matter matter = {.material = GEO_BLACK_HOLE};
    CHECK(geo_set_matter(s, star, 1, &matter) == GEO_OK);
    CHECK(geo_check_validity(s) == GEO_COMPARABLE_HOLES);
    CHECK(geo_set(s, star, &(geo_body){.x = 5000.0 * rs, .mass = 1e3}) == GEO_OK);
    CHECK(geo_check_validity(s) == 0);
    CHECK(geo_set(s, star, &(geo_body){.x = 5000.0 * rs, .vx = 100.0, .mass = 1e3}) == GEO_OK);
    CHECK(geo_check_validity(s) == GEO_TOO_FAST);
    geo_destroy(s);
}

/* A copy continues exactly the same trajectory. */
static void test_copy(void) {
    const double rs = geo_horizon_radius(1e6);
    geo_simulation *s = geo_create();
    (void)add_hole(s, &(geo_body){.mass = 1e6});
    const int32_t star =
        geo_add(s, GEO_MASSIVE,
                &(geo_body){.x = 20.0 * rs, .vy = circular_speed(1e6, 20.0 * rs), .mass = 1.0});
    CHECK(geo_advance(s, 0.1, 0) == GEO_OK);
    geo_simulation *copy = geo_create();
    CHECK(geo_copy(copy, s) == GEO_OK);
    CHECK(geo_advance(s, 0.3, 0) == GEO_OK);
    CHECK(geo_advance(copy, 0.3, 0) == GEO_OK);
    geo_body a;
    geo_body b;
    CHECK(geo_get(s, star, &a) == GEO_OK);
    CHECK(geo_get(copy, star, &b) == GEO_OK);
    CHECK(memcmp(&a, &b, sizeof a) == 0);
    geo_destroy(s);
    geo_destroy(copy);
}

int main(void) {
    test_formula();
    test_far_away();
    test_mercury();
    test_circular_orbit();
    test_conservation();
    test_small_bodies();
    test_stellar_hole();
    test_body();
    test_validity();
    test_copy();
    return 0;
}
