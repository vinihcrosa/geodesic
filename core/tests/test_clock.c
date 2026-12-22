/*
 * Clocks near a black hole, against the exact expressions of general relativity and the values of
 * tools/reference/geodesic_reference.py.
 */
#include "../src/hole.h"
#include "check.h"
#include "geodesic/geodesic.h"

#define C GEO_SPEED_OF_LIGHT
#define GIANT 4.3e6

static geo_simulation *create_hole(double mass) {
    geo_simulation *s = geo_create();
    CHECK(geo_set_collisions(s, GEO_RESOLVE_COLLISIONS) == GEO_OK);
    const int32_t id = geo_add(s, GEO_MASSIVE, &(geo_body){.mass = mass});
    const geo_matter matter = {.material = GEO_BLACK_HOLE};
    CHECK(id == 1 && geo_set_matter(s, id, 1, &matter) == GEO_OK);
    return s;
}

static void start_clock(geo_simulation *s, int32_t slot, int32_t id) {
    const geo_clock clock = {.id = id, .since = geo_time(s)};
    CHECK(geo_set_clock(s, slot, &clock) == GEO_OK);
}

static geo_clock read_clock(geo_simulation *s, int32_t slot) {
    geo_clock clock;
    CHECK(geo_get_clock(s, slot, &clock) == GEO_OK);
    return clock;
}

/* Part of the distant time that a clock measured since it started. */
static double mean_rate(geo_simulation *s, int32_t slot) {
    const geo_clock clock = read_clock(s, slot);
    return 1.0 - clock.delay / (geo_time(s) - clock.since);
}

static double circular_speed(double mass, double r) {
    const double u = geo_horizon_radius(mass) / r;
    return sqrt(GEO_G * mass / r) * (1.0 - u) / sqrt(1.0 - 1.5 * u);
}

static void test_still(void) {
    double worst = 0.0;
    for (int32_t kind = 0; kind < GEO_KIND_COUNT; ++kind) {
        for (double r = 1.02; r < 1e6; r *= 1.3) {
            geo_simulation *s = create_hole(GIANT);
            const double rs = geo_horizon_radius(GIANT);
            const geo_body still = {.z = r * rs, .mass = 1e-12};
            start_clock(s, 0, geo_add(s, (geo_kind)kind, &still));
            const double expected = sqrt(1.0 - 1.0 / r);
            worst = fmax(worst, fabs(read_clock(s, 0).rate / expected - 1.0));
            geo_destroy(s);
        }
    }
    printf("at rest: %.1e\n", worst);
    CHECK(worst < 1e-12);
}

static void test_circles(void) {
    double worst = 0.0;
    for (int32_t kind = 0; kind < GEO_KIND_COUNT; ++kind) {
        const double places[] = {3.2, 4.0, 6.0, 10.0, 50.0, 1000.0, 1e5};
        for (int32_t i = 0; i < 7; ++i) {
            geo_simulation *s = create_hole(GIANT);
            const double r = places[i] * geo_horizon_radius(GIANT);
            const double speed = circular_speed(GIANT, r);
            const geo_body body = {.x = r, .vy = speed, .mass = 1e-12};
            CHECK(geo_set_small_step(s, 2.0 * GEO_PI * r / speed / 100.0) == GEO_OK);
            start_clock(s, 2, geo_add(s, (geo_kind)kind, &body));
            CHECK(geo_advance(s, 10.0 * 2.0 * GEO_PI * r / speed, 0) == GEO_OK);
            const double expected = sqrt(1.0 - 1.5 / places[i]);
            const double lost = mean_rate(s, 2) - expected;
            printf("circle at %g rs: rate %.6f, error %.1e\n", places[i], expected, lost);
            worst = fmax(worst, fabs(lost));
            CHECK(fabs(lost) < 1e-4 * (1.0 - expected));
            geo_destroy(s);
        }
    }
    CHECK(worst < 1e-5);
}

/* Between two pericenters, the part that the clock of the body measures. */
static void test_orbits(void) {
    FILE *file = fopen(REFERENCE_DIRECTORY "/schwarzschild.txt", "r");
    CHECK(file != NULL);
    char line[512];
    int32_t orbits = 0;
    const double rs = geo_horizon_radius(GIANT);
    while (fgets(line, sizeof line, file)) {
        double near;
        double far;
        double energy;
        double momentum;
        double advance;
        double time;
        double own;
        if (sscanf(line, "orbit %lf %lf %lf %lf %lf %lf %lf", &near, &far, &energy, &momentum,
                   &advance, &time, &own) != 7) {
            continue;
        }
        ++orbits;
        for (int32_t kind = 0; kind < GEO_KIND_COUNT; ++kind) {
            geo_simulation *s = create_hole(GIANT);
            const geo_body body = {
                .x = far * rs, .vy = C * momentum / far * (1.0 - 1.0 / far), .mass = 1e-12};
            const double period = time / energy * rs / C;
            CHECK(geo_set_small_step(s, period / 100.0) == GEO_OK);
            start_clock(s, 0, geo_add(s, (geo_kind)kind, &body));
            CHECK(geo_advance(s, 3.0 * period, 0) == GEO_OK);
            const double error = (1.0 - mean_rate(s, 0)) / (1.0 - own / time) - 1.0;
            printf("%s orbit from %g to %g rs: rate %.6f, error of the delay %.1e\n",
                   kind == GEO_MASSIVE ? "massive" : "small", near, far, own / time, error);
            CHECK(fabs(error) < 1e-3);
            geo_destroy(s);
        }
    }
    (void)fclose(file);
    CHECK(orbits == 6);
}

/* The Earth loses half a second each year, because of the Sun and of its own speed. */
static void test_earth(void) {
    geo_simulation *s = geo_create();
    (void)geo_add(s, GEO_MASSIVE, &(geo_body){.mass = 1.0, .radius = 0.00465});
    const geo_body earth = {.x = 1.0, .vy = sqrt(GEO_G), .mass = 3e-6, .radius = 4e-5};
    start_clock(s, 0, geo_add(s, GEO_MASSIVE, &earth));
    CHECK(geo_advance(s, 365.25, 0) == GEO_OK);
    const double seconds = read_clock(s, 0).delay * 86400.0;
    printf("the Earth loses %.4f s each year\n", seconds);
    CHECK_NEAR(seconds, 1.5 * GEO_G / (C * C) * 365.25 * 86400.0, 1e-4);
    geo_destroy(s);
}

/* The clocks change nothing, and do not depend on how the time is divided. */
static void test_parts(void) {
    geo_simulation *s[3];
    const double rs = geo_horizon_radius(GIANT);
    for (int32_t k = 0; k < 3; ++k) {
        s[k] = create_hole(GIANT);
        const geo_body near = {.x = 4.0 * rs, .vy = circular_speed(GIANT, 4.0 * rs), .mass = 1e-9};
        const geo_body falling = {.y = 20.0 * rs, .mass = 1e-9};
        const int32_t a = geo_add(s[k], GEO_SMALL, &near);
        const int32_t b = geo_add(s[k], GEO_MASSIVE, &falling);
        if (k < 2) {
            start_clock(s[k], 0, a);
            start_clock(s[k], 1, b);
        }
    }
    CHECK(geo_advance(s[0], 0.3, 0) == GEO_OK);
    CHECK(geo_advance(s[2], 0.3, 0) == GEO_OK);
    for (int32_t i = 1; i <= 300; ++i) {
        while (geo_advance(s[1], i * 0.001, 1) == GEO_INCOMPLETE) {
            geo_simulation *copy = geo_create();
            CHECK(geo_copy(copy, s[1]) == GEO_OK);
            geo_destroy(s[1]);
            s[1] = copy;
        }
    }
    const geo_clock turning[2] = {read_clock(s[0], 0), read_clock(s[1], 0)};
    const geo_clock fallen[2] = {read_clock(s[0], 1), read_clock(s[1], 1)};
    CHECK(turning[0].running && turning[0].rate > 0.7 && turning[0].rate < 0.8);
    CHECK_NEAR(turning[1].delay, turning[0].delay, 1e-6 * turning[0].delay);
    /* The clock of what fell stops with its last value. */
    CHECK(!fallen[0].running && fallen[0].rate == 0.0);
    CHECK(fallen[0].delay > 0.0 && fallen[0].delay < 0.3);
    CHECK_NEAR(fallen[1].delay, fallen[0].delay, 1e-6 * fallen[0].delay);
    CHECK(turning[0].until == geo_time(s[0]) && fallen[0].until < geo_time(s[0]));
    CHECK_NEAR(fallen[1].until, fallen[0].until, 1e-9);
    /* It can be stored and given to another simulation. */
    CHECK(geo_set_clock(s[0], 3, &fallen[0]) == GEO_OK);
    CHECK(read_clock(s[0], 3).until == fallen[0].until && !read_clock(s[0], 3).running);
    for (int32_t f = 0; f < 6; ++f) {
        const double a = geo_field(s[0], GEO_SMALL, (geo_field_index)f)[0];
        const double b = geo_field(s[2], GEO_SMALL, (geo_field_index)f)[0];
        CHECK(a == b);
    }
    for (int32_t k = 0; k < 3; ++k) {
        geo_destroy(s[k]);
    }
}

static void test_arguments(void) {
    geo_simulation *s = create_hole(10.0);
    geo_clock clock = {.id = 7};
    CHECK(geo_set_clock(s, 0, &clock) == GEO_ERROR_INVALID_ARGUMENT);
    clock.id = 1;
    CHECK(geo_set_clock(s, GEO_MAX_CLOCKS, &clock) == GEO_ERROR_INVALID_ARGUMENT);
    clock.since = 1.0;
    CHECK(geo_set_clock(s, 0, &clock) == GEO_ERROR_INVALID_ARGUMENT);
    CHECK(read_clock(s, 3).id == 0);
    geo_destroy(s);
}

int main(void) {
    test_still();
    test_circles();
    test_orbits();
    test_earth();
    test_parts();
    test_arguments();
    return 0;
}
