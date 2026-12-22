/* Small bodies near a black hole, which use their own integrator. */
#include "../src/simulation.h"
#include "check.h"
#include "geodesic/geodesic.h"
#include "random.h"

#include <string.h>

#define HOLE 4.3e6

static geo_simulation *create_hole(double mass) {
    geo_simulation *s = geo_create();
    const int32_t id = geo_add(s, GEO_MASSIVE, &(geo_body){.mass = mass});
    const geo_matter matter = {.material = GEO_BLACK_HOLE};
    CHECK(geo_set_matter(s, id, 1, &matter) == GEO_OK);
    return s;
}

static double circular_speed(double mass, double r) {
    const double u = horizon_radius(mass) / r;
    return sqrt(GEO_G * mass / r) * (1.0 - u) / sqrt(1.0 - 1.5 * u);
}

/* Energy of the model for a body of mass one around a hole at rest in the origin. */
static double energy_of(double mass, const geo_body *b) {
    const double x[3] = {b->x, b->y, b->z};
    const double v[3] = {b->vx, b->vy, b->vz};
    return 0.5 * (b->vx * b->vx + b->vy * b->vy + b->vz * b->vz) +
           hole_energy(horizon_radius(mass), x, v) -
           GEO_G * mass / sqrt(b->x * b->x + b->y * b->y + b->z * b->z);
}

static geo_body state_of(geo_simulation *s, int32_t id) {
    geo_body b;
    CHECK(geo_get(s, id, &b) == GEO_OK);
    return b;
}

static double distance(const geo_body *a, const geo_body *b) {
    return sqrt((a->x - b->x) * (a->x - b->x) + (a->y - b->y) * (a->y - b->y) +
                (a->z - b->z) * (a->z - b->z));
}

/* Ten turns of an orbit between about 4 and 20 radii of the horizon. */
static geo_body follow(double tolerance) {
    const double rs = horizon_radius(HOLE);
    const double r = 20.0 * rs;
    geo_simulation *s = create_hole(HOLE);
    CHECK(geo_set_near_tolerance(s, tolerance) == GEO_OK);
    const int32_t id =
        geo_add(s, GEO_SMALL, &(geo_body){.x = r, .vy = 0.65 * circular_speed(HOLE, r)});
    CHECK(geo_advance(s, 10.0 * geo_orbital_period(12.0 * rs, HOLE), 0) == GEO_OK);
    const geo_body b = state_of(s, id);
    geo_destroy(s);
    return b;
}

static void test_convergence(void) {
    const double rs = horizon_radius(HOLE);
    const geo_body best = follow(1e-13);
    double previous = 1e300;
    for (int32_t k = 5; k <= 11; k += 2) {
        const double tolerance = pow(10.0, -k);
        const geo_body b = follow(tolerance);
        const double error = distance(&b, &best) / rs;
        printf("tolerance %.0e: error of %.2e horizon radii after 10 turns\n", tolerance, error);
        CHECK(error < 0.2 * previous);
        previous = error;
    }
    CHECK(previous < 1e-7);
}

/* A hundred circular turns at several distances, at the tolerance of the application. */
static void test_circular(void) {
    const double rs = horizon_radius(HOLE);
    const double distances[] = {3.2, 6.0, 30.0, 250.0};
    for (int32_t k = 0; k < 4; ++k) {
        const double r = distances[k] * rs;
        const double speed = circular_speed(HOLE, r);
        geo_simulation *s = create_hole(HOLE);
        const int32_t id = geo_add(s, GEO_SMALL, &(geo_body){.x = r, .vy = speed});
        const double before = energy_of(HOLE, &(geo_body){.x = r, .vy = speed});
        for (int32_t i = 1; i <= 1000; ++i) {
            CHECK(geo_advance(s, 0.1 * i * 2.0 * GEO_PI * r / speed, 0) == GEO_OK);
            const geo_body b = state_of(s, id);
            CHECK_NEAR(hypot(b.x, b.y), r, 1e-5 * r);
        }
        const geo_body b = state_of(s, id);
        /* Between two steps, the curve has less precision than the steps themselves. */
        CHECK_NEAR(energy_of(HOLE, &b), before, 1e-6 * fabs(before));
        double *const *to = s->small.to;
        const geo_body end = {.x = to[0][0], .y = to[1][0], .vx = to[3][0], .vy = to[4][0]};
        CHECK_NEAR(energy_of(HOLE, &end), before, 1e-7 * fabs(before));
        /* Of 628 radians. */
        CHECK_NEAR(atan2(b.y, b.x), 0.0, 2e-4);
        geo_destroy(s);
    }
}

/*
 * Orbits that cross the limit twice in each turn, against a massive body without mass, which IAS15
 * moves. The trajectory has no jump, and the body does not change of integrator again and again.
 */
static void test_boundary(void) {
    const double rs = horizon_radius(HOLE);
    const double far = 7000.0 * rs;
    /* Leapfrog has to divide this step in the whole orbit. */
    const double step = 0.02 * sqrt(far * far * far / (GEO_G * HOLE));
    const double factors[] = {0.2, 0.5, 0.75};
    for (int32_t k = 0; k < 3; ++k) {
        const geo_body start = {.x = far, .vy = factors[k] * circular_speed(HOLE, far)};
        const double e = 1.0 - factors[k] * factors[k];
        const double period = geo_orbital_period(far / (1.0 + e), HOLE);
        geo_simulation *s = create_hole(HOLE);
        CHECK(geo_set_small_step(s, step) == GEO_OK);
        const int32_t id = geo_add(s, GEO_SMALL, &start);
        const int32_t reference = geo_add(s, GEO_MASSIVE, &start);
        const double energy = energy_of(HOLE, &start);
        int32_t changes = 0;
        bool near = false;
        double jump = 0.0;
        geo_body last = start;
        const int32_t samples = 20000;
        const double dt = 5.0 * period / samples;
        for (int32_t i = 1; i <= samples; ++i) {
            CHECK(geo_advance(s, i * dt, 0) == GEO_OK);
            const bool now = s->small.near[0] > 0.0;
            changes += now != near;
            near = now;
            const geo_body b = state_of(s, id);
            /* What the velocities at both ends do not explain, compared with the way. */
            const geo_body expected = {.x = last.x + 0.5 * dt * (last.vx + b.vx),
                                       .y = last.y + 0.5 * dt * (last.vy + b.vy)};
            const double r = hypot(b.x, b.y);
            /* The curvature of the orbit is also there: v'' dt^3 / 12. */
            const double curved = pow(dt, 3.0) * pow(GEO_G * HOLE / (r * r * r), 1.5) * r;
            jump = fmax(jump, (distance(&b, &expected) - curved) / r);
            last = b;
        }
        const geo_body a = state_of(s, id);
        const geo_body b = state_of(s, reference);
        printf("crossing %d: %d changes, jump %.1e, error %.1e, energy %.1e\n", k, changes, jump,
               distance(&a, &b) / far, energy_of(HOLE, &a) / energy - 1.0);
        CHECK(changes >= 10 && changes <= 11);
        CHECK(jump < 1e-5);
        CHECK(distance(&a, &b) < 2e-3 * far);
        CHECK_NEAR(energy_of(HOLE, &a), energy, 1e-4 * fabs(energy));
        geo_destroy(s);
    }
}

/* A fast body that crosses the whole zone within one step of the grid is not missed. It does it
 * three times, and each time the closest distance is one part in 13,000 of the farthest one. */
static void test_flyby(void) {
    const double mass = 10.0;
    /* The pericenter is at about 20 horizon radii. */
    const geo_body start = {.x = -0.05, .y = 0.002, .vx = 0.08};
    geo_simulation *s = create_hole(mass);
    const int32_t id = geo_add(s, GEO_SMALL, &start);
    const int32_t reference = geo_add(s, GEO_MASSIVE, &start);
    CHECK(geo_advance(s, 1.3, 0) == GEO_OK);
    const geo_body a = state_of(s, id);
    const geo_body b = state_of(s, reference);
    printf("flyby: error %.1e AU, energy %.1e\n", distance(&a, &b),
           energy_of(mass, &a) / energy_of(mass, &start) - 1.0);
    CHECK(fabs(a.vy) > 0.001);
    CHECK(distance(&a, &b) < 1e-5);
    CHECK_NEAR(energy_of(mass, &a), energy_of(mass, &start), 1e-4 * fabs(energy_of(mass, &start)));
    geo_destroy(s);
}

/* Bodies between the edge of the horizon and the zone, moving next to another star. */
static void fill(geo_simulation *s, int32_t count, uint64_t seed) {
    const double rs = horizon_radius(HOLE);
    for (int32_t i = 0; i < count; ++i) {
        const double r = rs * random_between(&seed, 3.5, 60.0);
        const double angle = random_between(&seed, 0.0, 6.28);
        const double tilt = random_between(&seed, -0.2, 0.2);
        const double speed = circular_speed(HOLE, r);
        const geo_body b = {.x = r * cos(angle),
                            .y = r * sin(angle),
                            .vx = -speed * sin(angle) * cos(tilt),
                            .vy = speed * cos(angle) * cos(tilt),
                            .vz = speed * sin(tilt)};
        CHECK(geo_add(s, GEO_SMALL, &b) > 0);
    }
}

/* Work is limited in each step of the grid, and how often the function is called changes
 * nothing. */
static void test_work(void) {
    geo_simulation *whole = create_hole(HOLE);
    fill(whole, 1000, 5);
    geo_simulation *parts = geo_create();
    CHECK(geo_copy(parts, whole) == GEO_OK);
    CHECK(geo_advance(whole, 0.4, 0) == GEO_OK);
    int32_t calls = 0;
    while (geo_advance(parts, 0.4, 1) == GEO_INCOMPLETE) {
        CHECK(parts->small.near_nodes <= NEAR_NODES);
        ++calls;
    }
    CHECK(calls > 5);
    for (int32_t f = GEO_X; f <= GEO_VZ; ++f) {
        CHECK(memcmp(geo_field(whole, GEO_SMALL, (geo_field_index)f),
                     geo_field(parts, GEO_SMALL, (geo_field_index)f), 1000 * sizeof(double)) == 0);
    }
    /* A copy in the middle of the way continues in the same way. */
    geo_simulation *copy = geo_create();
    CHECK(geo_copy(copy, parts) == GEO_OK);
    CHECK(geo_advance(copy, 0.7, 0) == GEO_OK);
    CHECK(geo_advance(parts, 0.7, 0) == GEO_OK);
    CHECK(memcmp(geo_field(copy, GEO_SMALL, GEO_X), geo_field(parts, GEO_SMALL, GEO_X),
                 1000 * sizeof(double)) == 0);
    geo_destroy(copy);
    geo_destroy(whole);
    geo_destroy(parts);
}

/* Two bodies that turn in opposite directions meet every half turn, and the hole is not touched. */
static void test_contacts(void) {
    const double rs = horizon_radius(HOLE);
    const double r = 5.0 * rs;
    const double speed = circular_speed(HOLE, r);
    geo_simulation *s = create_hole(HOLE);
    CHECK(geo_set_collisions(s, GEO_REPORT_COLLISIONS) == GEO_OK);
    fill(s, 50, 9);
    const geo_body one = {.x = r, .vy = speed, .radius = 1e-4};
    const geo_body other = {.x = -r, .vy = speed, .radius = 1e-4};
    const int32_t ids[2] = {geo_add(s, GEO_SMALL, &one), geo_add(s, GEO_SMALL, &other)};
    const double period = 2.0 * GEO_PI * r / speed;
    int32_t found = 0;
    for (int32_t i = 0; i < 100; ++i) {
        CHECK(geo_advance(s, 0.05 * (i + 1) * period, 0) == GEO_OK);
        geo_collision reports[8];
        const int32_t count = geo_take_collisions(s, reports, 8);
        for (int32_t k = 0; k < count; ++k) {
            if (reports[k].ids[0] == ids[0] && reports[k].ids[1] == ids[1]) {
                /* A quarter of a turn, less the time to cross one radius, and half turns. */
                const double expected = (0.25 + 0.5 * found) * period - 1e-4 / speed;
                CHECK_NEAR(reports[k].time, expected, 1e-5 * period);
                ++found;
            }
        }
    }
    CHECK(found == 10);
    geo_destroy(s);
}

/* More bodies than the memory for their steps can still advance. */
static void test_many(void) {
    geo_simulation *s = create_hole(HOLE);
    fill(s, 40000, 6);
    CHECK(geo_advance(s, 0.002, 0) == GEO_OK);
    geo_destroy(s);
}

static void test_limits(void) {
    geo_simulation *s = geo_create();
    CHECK(geo_set_near_tolerance(s, 1e-14) == GEO_ERROR_INVALID_ARGUMENT);
    CHECK(geo_set_near_tolerance(s, 0.1) == GEO_ERROR_INVALID_ARGUMENT);
    CHECK(geo_set_near_tolerance(NULL, 1e-9) == GEO_ERROR_INVALID_ARGUMENT);
    geo_destroy(s);
}

int main(void) {
    test_convergence();
    test_circular();
    test_boundary();
    test_flyby();
    test_work();
    test_contacts();
    test_many();
    test_limits();
    return 0;
}
