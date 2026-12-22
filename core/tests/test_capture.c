/* Bodies that fall into a black hole: what the hole receives, and that nothing becomes invalid. */
#include "../src/hole.h"
#include "check.h"
#include "geodesic/geodesic.h"
#include "random.h"

#define GIANT 4.3e6

static int32_t add_hole(geo_simulation *s, const geo_body *body) {
    const int32_t id = geo_add(s, GEO_MASSIVE, body);
    CHECK(id > 0);
    const geo_matter matter = {.material = GEO_BLACK_HOLE};
    CHECK(geo_set_matter(s, id, 1, &matter) == GEO_OK);
    return id;
}

static geo_simulation *begin(void) {
    geo_simulation *s = geo_create();
    CHECK(s != NULL);
    CHECK(geo_set_collisions(s, GEO_RESOLVE_COLLISIONS) == GEO_OK);
    return s;
}

/* Mass, momentum and angular momentum of everything, with what left the system. */
typedef struct {
    double values[7];
    double momentum; /* sizes to compare the changes with */
    double turning;
} balance;

static balance measure(geo_simulation *s) {
    balance b = {{0.0}, 0.0, 0.0};
    geo_losses lost;
    CHECK(geo_get_losses(s, &lost) == GEO_OK);
    b.values[0] = lost.mass;
    for (int32_t k = 0; k < 3; ++k) {
        b.values[1 + k] = lost.momentum[k];
        b.values[4 + k] = lost.angular_momentum[k];
    }
    for (int32_t kind = 0; kind < GEO_KIND_COUNT; ++kind) {
        geo_totals t;
        CHECK(geo_calculate_totals(s, (geo_kind)kind, &t) == GEO_OK);
        b.values[0] += t.mass;
        for (int32_t k = 0; k < 3; ++k) {
            b.values[1 + k] += t.momentum[k];
            b.values[4 + k] += t.angular_momentum[k];
        }
        const double *f[GEO_FIELD_COUNT];
        for (int32_t c = 0; c < GEO_FIELD_COUNT; ++c) {
            f[c] = geo_field(s, (geo_kind)kind, (geo_field_index)c);
        }
        const geo_matter *matter = geo_all_matter(s, (geo_kind)kind);
        for (int32_t i = 0; i < geo_count(s, (geo_kind)kind); ++i) {
            const double p =
                f[GEO_MASS][i] * hypot(hypot(f[GEO_VX][i], f[GEO_VY][i]), f[GEO_VZ][i]);
            b.momentum += p;
            b.turning += p * hypot(hypot(f[GEO_X][i], f[GEO_Y][i]), f[GEO_Z][i]);
            for (int32_t k = 0; k < 3; ++k) {
                b.values[4 + k] += matter[i].spin[k];
            }
        }
    }
    return b;
}

static double compare(const balance *before, const balance *after, double *turning) {
    double worst = fabs(after->values[0] - before->values[0]) / before->values[0];
    const double momentum = fmax(before->momentum, after->momentum);
    *turning = 0.0;
    for (int32_t k = 0; k < 3; ++k) {
        worst = fmax(worst, fabs(after->values[1 + k] - before->values[1 + k]) / momentum);
        *turning = fmax(*turning, fabs(after->values[4 + k] - before->values[4 + k]) /
                                      fmax(before->turning, after->turning));
    }
    return worst;
}

static void check_state(geo_simulation *s) {
    for (int32_t kind = 0; kind < GEO_KIND_COUNT; ++kind) {
        for (int32_t f = 0; f < GEO_FIELD_COUNT; ++f) {
            const double *values = geo_field(s, (geo_kind)kind, (geo_field_index)f);
            for (int32_t i = 0; i < geo_count(s, (geo_kind)kind); ++i) {
                CHECK(isfinite(values[i]));
                CHECK(f < GEO_VX || f > GEO_VZ || fabs(values[i]) <= 1.01 * GEO_SPEED_OF_LIGHT);
            }
        }
    }
}

/* `mass` includes what the losses remember. */
static void check_hole(geo_simulation *s, int32_t id, double mass) {
    geo_losses lost;
    CHECK(geo_get_losses(s, &lost) == GEO_OK);
    mass -= lost.mass;
    geo_body hole;
    CHECK(geo_get(s, id, &hole) == GEO_OK);
    CHECK_NEAR(hole.mass, mass, 1e-14 * mass);
    CHECK_NEAR(hole.radius, geo_horizon_radius(hole.mass), 1e-15 * hole.radius);
}

/* A star falls into a moving hole, straight or turning, with masses from tiny to similar. */
static void test_massive_capture(void) {
    const double masses[] = {1e-10, 1e-3, 0.4, 1.0, 2.5};
    for (int32_t m = 0; m < 5; ++m) {
        for (int32_t turning = 0; turning < 2; ++turning) {
            geo_simulation *s = begin();
            const double mass = 10.0 * masses[m];
            const double rs = geo_horizon_radius(10.0);
            const double r = 60.0 * rs;
            const int32_t hole =
                add_hole(s, &(geo_body){1.0, 2.0, -0.5, 0.02, -0.01, 0.003, 10.0, 0.0});
            const double speed = turning ? 0.3 * sqrt(GEO_G * 10.0 / r) : 0.0;
            const geo_body star = {1.0 + r, 2.0, -0.5, 0.02, -0.01 + speed, 0.003, mass, 0.1 * rs};
            const int32_t id = geo_add(s, GEO_MASSIVE, &star);
            CHECK(id > 0);
            const geo_matter plasma = {.spin = {0.0, 1e-9 * mass, 0.0}, .material = GEO_PLASMA};
            CHECK(geo_set_matter(s, id, 1, &plasma) == GEO_OK);
            const balance before = measure(s);
            CHECK(geo_advance(s, 400.0 * r / GEO_SPEED_OF_LIGHT, 0) == GEO_OK);
            geo_body gone;
            CHECK(geo_get(s, id, &gone) == GEO_ERROR_NOT_FOUND);
            geo_collision c;
            CHECK(geo_take_collisions(s, &c, 1) == 1);
            CHECK(c.outcome == GEO_CAPTURED);
            CHECK(c.ids[0] == hole && c.ids[1] == id);
            CHECK_NEAR(c.masses[1], mass, 0.0);
            CHECK(c.speed > 0.0 && c.speed < GEO_SPEED_OF_LIGHT);
            check_state(s);
            check_hole(s, hole, 10.0 + mass);
            balance after = measure(s);
            /* Rounding is a part of the momentum that the pair exchanged while it fell. */
            after.momentum += 10.0 * mass / (10.0 + mass) * c.speed;
            double turn;
            const double error = compare(&before, &after, &turn);
            printf("  star of %g holes, %s: mass and momentum %.1e, angular momentum %.1e\n",
                   masses[m], turning ? "turning" : "straight", error, turn);
            CHECK(error < 1e-12);
            /* The force of the model conserves it only around a hole much heavier than the body. */
            CHECK(turn < 1e-12 + 1e-2 * masses[m]);
            geo_destroy(s);
        }
    }
}

/* The capture alone, without the fall, also conserves the angular momentum of the model. */
static void test_balance(void) {
    uint64_t state = 5;
    const double rs = geo_horizon_radius(10.0);
    for (int32_t i = 0; i < 200; ++i) {
        geo_simulation *s = begin();
        const int32_t hole =
            add_hole(s, &(geo_body){1.0, 2.0, -0.5, 0.02, -0.01, 0.003, 10.0, 0.0});
        const double angle = random_between(&state, 0.0, 6.28);
        const double r = rs * random_between(&state, 1.002, 1.0099);
        const geo_body b = {1.0 + r * cos(angle),
                            2.0 + r * sin(angle),
                            -0.5,
                            random_between(&state, -1.0, 1.0),
                            random_between(&state, -1.0, 1.0),
                            random_between(&state, -1.0, 1.0),
                            10.0 * pow(10.0, random_between(&state, -9.0, 0.0)),
                            0.0};
        CHECK(geo_add(s, i % 2 ? GEO_MASSIVE : GEO_SMALL, &b) > 0);
        const balance before = measure(s);
        CHECK(geo_advance(s, 1e-9, 0) == GEO_OK);
        CHECK(geo_count(s, GEO_SMALL) == 0 && geo_count(s, GEO_MASSIVE) == 1);
        check_hole(s, hole, 10.0 + b.mass);
        const balance after = measure(s);
        double turn;
        CHECK(compare(&before, &after, &turn) < 1e-14);
        CHECK(turn < 1e-12);
        geo_destroy(s);
    }
}

/* The distance at which a body disappears, for bodies that cross the hole in part of a step. */
static void test_crossing(void) {
    const double rs = geo_horizon_radius(GIANT);
    uint64_t state = 3;
    for (int32_t massive = 0; massive < 2; ++massive) {
        for (int32_t i = 0; i < 60; ++i) {
            geo_simulation *s = begin();
            /* A step of the grid lasts much longer than the whole fall. */
            CHECK(geo_set_small_step(s, 1.0) == GEO_OK);
            const int32_t hole = add_hole(s, &(geo_body){.mass = GIANT});
            const double r = rs * random_between(&state, 1.5, 400.0);
            const double speed =
                GEO_SPEED_OF_LIGHT * random_between(&state, 0.0, 0.7) * (1.0 - rs / r);
            /* Below 2 rs c the body has too little angular momentum to come back. */
            const double impact = random_between(&state, 0.0, 1.5) * rs;
            const double sine = fmin(impact / r, 0.9);
            const geo_body b = {.x = r,
                                .vx = -speed * sqrt(1.0 - sine * sine),
                                .vy = speed * sine,
                                .mass = massive ? 1e-6 : 1e-12,
                                .radius = 1e-9};
            const int32_t id = geo_add(s, massive ? GEO_MASSIVE : GEO_SMALL, &b);
            CHECK(geo_advance(s, 20.0, 0) == GEO_OK);
            geo_collision c;
            CHECK(geo_take_collisions(s, &c, 1) == 1);
            CHECK(c.outcome == GEO_CAPTURED && c.ids[0] == hole && c.ids[1] == id);
            CHECK(c.time > 0.0 && c.time < 20.0);
            CHECK(c.speed < GEO_SPEED_OF_LIGHT);
            check_state(s);
            check_hole(s, hole, GIANT + b.mass);
            geo_destroy(s);
        }
    }
}

/* A body that is already inside disappears at once, and two holes become one. */
static void test_inside_and_holes(void) {
    const double rs = geo_horizon_radius(10.0);
    geo_simulation *s = begin();
    const int32_t light = add_hole(s, &(geo_body){.x = 3.0 * rs, .mass = 4.0});
    const int32_t heavy = add_hole(s, &(geo_body){.mass = 10.0});
    const geo_body leaving = {.x = -0.5 * rs, .vx = -10.0, .mass = 1e-9};
    const int32_t inside = geo_add(s, GEO_SMALL, &leaving);
    const int32_t large =
        geo_add(s, GEO_MASSIVE, &(geo_body){.y = 1.0, .mass = 1.0, .radius = 0.005});
    const balance before = measure(s);
    CHECK(geo_advance(s, 0.01, 0) == GEO_OK);
    geo_collision c[4];
    CHECK(geo_take_collisions(s, c, 4) == 2);
    CHECK(c[0].ids[0] == heavy && c[0].ids[1] == inside && c[0].time == 0.0);
    CHECK(c[1].ids[0] == heavy && c[1].ids[1] == light && c[1].outcome == GEO_CAPTURED);
    check_state(s);
    check_hole(s, heavy, 14.0 + 1e-9);
    balance after = measure(s);
    after.momentum += 40.0 / 14.0 * c[1].speed;
    double turn;
    CHECK(compare(&before, &after, &turn) < 1e-12);
    geo_body star;
    CHECK(geo_get(s, large, &star) == GEO_OK);
    geo_destroy(s);

    /* A hole lighter than the star that it enters stays all the same. */
    s = begin();
    const int32_t sun = geo_add(s, GEO_MASSIVE, &(geo_body){.mass = 1.0, .radius = 0.00465});
    const int32_t small = add_hole(s, &(geo_body){.x = 0.02, .mass = 0.1});
    CHECK(geo_advance(s, 5.0, 0) == GEO_OK);
    CHECK(geo_get(s, sun, &star) == GEO_ERROR_NOT_FOUND);
    check_hole(s, small, 1.1);
    geo_destroy(s);
}

/* The hole never turns faster than what the theory allows, and the rest is accounted for. */
static void test_spin(void) {
    geo_simulation *s = begin();
    const int32_t hole = add_hole(s, &(geo_body){.mass = 10.0});
    const double most = GEO_G * 100.0 / GEO_SPEED_OF_LIGHT;
    const geo_body star = {.x = 0.02, .mass = 1.0, .radius = 0.005};
    const int32_t id = geo_add(s, GEO_MASSIVE, &star);
    const geo_matter matter = {.spin = {0.0, 0.0, 5.0 * most}, .material = GEO_PLASMA};
    CHECK(geo_set_matter(s, id, 1, &matter) == GEO_OK);
    CHECK(geo_advance(s, 1.0, 0) == GEO_OK);
    geo_matter after;
    CHECK(geo_get_matter(s, hole, &after) == GEO_OK);
    CHECK_NEAR(after.spin[2], 1.21 * most, 1e-12 * most);
    geo_losses lost;
    CHECK(geo_get_losses(s, &lost) == GEO_OK);
    CHECK_NEAR(lost.angular_momentum[2], 3.79 * most, 1e-9 * most);
    geo_destroy(s);
}

#define MANY 3000

/* Thousands of bodies that fall together, more than the contacts that the detector remembers. */
static geo_simulation *make_rain(double mass, double step) {
    geo_simulation *s = begin();
    CHECK(geo_set_small_step(s, step) == GEO_OK);
    const double rs = geo_horizon_radius(GIANT);
    (void)add_hole(s, &(geo_body){.vx = 0.1, .mass = GIANT});
    (void)geo_add(s, GEO_MASSIVE, &(geo_body){.x = 5000.0 * rs, .vx = 0.1, .vy = 1.7, .mass = 1.0});
    uint64_t state = 11;
    static geo_body bodies[MANY];
    for (int32_t i = 0; i < MANY; ++i) {
        const double r = rs * random_between(&state, 4.0, 14.0);
        const double angle = random_between(&state, 0.0, 6.28);
        /* Half of them fall, and half stay in orbit. */
        const double part = i % 2 == 0 ? 0.4 : 1.0;
        const double u = rs / r;
        const double speed = part * sqrt(GEO_G * GIANT / r) * (1.0 - u) / sqrt(1.0 - 1.5 * u);
        bodies[i] = (geo_body){r * cos(angle),
                               r * sin(angle),
                               0.0,
                               0.1 - speed * sin(angle),
                               speed * cos(angle),
                               0.0,
                               mass,
                               1e-9};
    }
    CHECK(geo_add_many(s, GEO_SMALL, MANY, bodies) > 0);
    return s;
}

static void test_rain(void) {
    const double steps[] = {0.002, 0.02};
    for (int32_t k = 0; k < 2; ++k) {
        for (int32_t massless = 0; massless < 2; ++massless) {
            geo_simulation *s = make_rain(massless ? 0.0 : 1e-7, steps[k]);
            const balance before = measure(s);
            CHECK(geo_advance(s, 0.2, 0) == GEO_OK);
            geo_losses lost;
            CHECK(geo_get_losses(s, &lost) == GEO_OK);
            const int32_t left = geo_count(s, GEO_SMALL);
            CHECK((int32_t)lost.collisions == MANY - left);
            CHECK(left <= MANY / 2 && left > MANY / 4);
            check_state(s);
            const int32_t hole = geo_ids(s, GEO_MASSIVE)[0];
            CHECK(fabs(lost.mass) < 1e-12 * GIANT);
            check_hole(s, hole, GIANT + (massless ? 0.0 : 1e-7 * (MANY - left)));
            const balance after = measure(s);
            /* Small bodies do not attract the hole while they fall, so only the mass is constant.
             */
            const double error = fabs(after.values[0] - before.values[0]) / before.values[0];
            printf("  %d captures: mass %.1e\n", MANY - left, error);
            CHECK(error < 1e-12);
            geo_destroy(s);
        }
    }
}

/* A shell that falls all at once: more contacts in one step than the detector can remember. */
static void test_shell(void) {
    geo_simulation *s = begin();
    CHECK(geo_set_small_step(s, 1.0) == GEO_OK);
    const double r = 5.0 * geo_horizon_radius(GIANT);
    const int32_t hole = add_hole(s, &(geo_body){.mass = GIANT});
    static geo_body bodies[MANY];
    for (int32_t i = 0; i < MANY; ++i) {
        const double z = 2.0 * (i + 0.5) / MANY - 1.0;
        const double angle = 2.4 * i;
        const double flat = r * sqrt(1.0 - z * z);
        bodies[i] =
            (geo_body){.x = flat * cos(angle), .y = flat * sin(angle), .z = r * z, .mass = 1e-3};
    }
    CHECK(geo_add_many(s, GEO_SMALL, MANY, bodies) > 0);
    CHECK(geo_advance(s, 0.3, 0) == GEO_OK);
    CHECK(geo_count(s, GEO_SMALL) == 0);
    check_state(s);
    check_hole(s, hole, GIANT + 1e-3 * MANY);
    static geo_collision c[GEO_MAX_REPORTS];
    const int32_t n = geo_take_collisions(s, c, GEO_MAX_REPORTS);
    for (int32_t i = 1; i < n; ++i) {
        CHECK(c[i].time >= c[i - 1].time);
        CHECK_NEAR(c[i].time, c[0].time, 1e-4 * c[0].time);
    }
    geo_destroy(s);
}

/* The bodies that stay follow the same orbits as if nothing had been captured. */
static void test_others_stay(void) {
    geo_simulation *all = make_rain(0.0, 0.01);
    geo_simulation *few = make_rain(0.0, 0.01);
    /* Without the ones that fall, the others never meet anything. */
    for (int32_t i = 0; i < MANY; i += 2) {
        CHECK(geo_remove(few, 3 + i) == GEO_OK);
    }
    CHECK(geo_advance(all, 0.1, 0) == GEO_OK);
    CHECK(geo_advance(few, 0.1, 0) == GEO_OK);
    const double rs = geo_horizon_radius(GIANT);
    double worst = 0.0;
    for (int32_t i = 1; i < MANY; i += 2) {
        geo_body a;
        geo_body b;
        if (geo_get(few, 3 + i, &b) == GEO_OK) {
            CHECK(geo_get(all, 3 + i, &a) == GEO_OK);
            worst = fmax(worst, hypot(a.x - b.x, a.y - b.y) / rs);
        }
    }
    printf("  others moved by %.1e rs\n", worst);
    CHECK(worst < 1e-4);
    geo_destroy(all);
    geo_destroy(few);
}

/* In parts, or from a copy in the middle of many captures, everything is the same. */
static void test_parts(void) {
    geo_simulation *whole = make_rain(1e-7, 0.01);
    geo_simulation *parts = make_rain(1e-7, 0.01);
    CHECK(geo_advance(whole, 0.1, 0) == GEO_OK);
    int32_t calls = 0;
    geo_status status;
    while ((status = geo_advance(parts, 0.1, 3)) == GEO_INCOMPLETE) {
        ++calls;
        if (calls % 100 == 0) {
            geo_simulation *copy = geo_create();
            CHECK(geo_copy(copy, parts) == GEO_OK);
            geo_destroy(parts);
            parts = copy;
        }
    }
    CHECK(status == GEO_OK);
    CHECK(calls > 100);
    for (int32_t kind = 0; kind < GEO_KIND_COUNT; ++kind) {
        const int32_t n = geo_count(whole, (geo_kind)kind);
        CHECK(geo_count(parts, (geo_kind)kind) == n);
        for (int32_t f = 0; f < GEO_FIELD_COUNT; ++f) {
            const double *a = geo_field(whole, (geo_kind)kind, (geo_field_index)f);
            const double *b = geo_field(parts, (geo_kind)kind, (geo_field_index)f);
            for (int32_t i = 0; i < n; ++i) {
                CHECK(a[i] == b[i]);
            }
        }
    }
    geo_destroy(whole);
    geo_destroy(parts);
}

int main(void) {
    test_massive_capture();
    test_balance();
    test_crossing();
    test_inside_and_holes();
    test_spin();
    test_rain();
    test_shell();
    test_others_stay();
    test_parts();
    return 0;
}
