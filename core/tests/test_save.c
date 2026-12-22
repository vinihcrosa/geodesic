/* A simulation that is built again from its public values continues in the same way. */
#include "random.h"
#include "systems.h"

#include <stdlib.h>
#include <string.h>

#define ASTEROIDS 400

static const geo_fragment_limits LIMITS = {.each = 40, .total = 100, .seed = 4};

/* What geo_begin and geo_add_known need. */
static geo_simulation *rebuild(geo_simulation *s) {
    geo_simulation *copy = geo_create();
    CHECK(geo_set_mass_limit(copy, 1e-9) == GEO_OK);
    CHECK(geo_set_fragments(copy, &LIMITS) == GEO_OK);
    geo_losses losses;
    CHECK(geo_get_losses(s, &losses) == GEO_OK);
    CHECK(geo_begin(copy, geo_time(s), geo_next_id(s), &losses) == GEO_OK);
    for (int32_t k = 0; k < GEO_KIND_COUNT; ++k) {
        const geo_kind kind = (geo_kind)k;
        const int32_t count = geo_count(s, kind);
        geo_body *bodies = malloc((size_t)count * sizeof(geo_body));
        CHECK(bodies);
        for (int32_t i = 0; i < count; ++i) {
            CHECK(geo_get(s, geo_ids(s, kind)[i], &bodies[i]) == GEO_OK);
        }
        CHECK(geo_add_known(copy, kind, count, geo_ids(s, kind), bodies) == GEO_OK);
        free(bodies);
        for (int32_t i = 0; i < count; ++i) {
            const int32_t id = geo_ids(s, kind)[i];
            CHECK(geo_set_traits(copy, id, 1, &geo_all_traits(s, kind)[i]) == GEO_OK);
            CHECK(geo_set_matter(copy, id, 1, &geo_all_matter(s, kind)[i]) == GEO_OK);
            geo_shape shape;
            if (kind == GEO_MASSIVE && geo_get_shape(s, id, &shape) == GEO_OK &&
                shape.radius > 0.0) {
                CHECK(geo_set_shape(copy, id, &shape) == GEO_OK);
            }
        }
    }
    CHECK(geo_set_collisions(copy, GEO_RESOLVE_COLLISIONS) == GEO_OK);
    return copy;
}

static void check_same(geo_simulation *a, geo_simulation *b) {
    CHECK(geo_time(a) == geo_time(b) && geo_next_id(a) == geo_next_id(b));
    for (int32_t k = 0; k < GEO_KIND_COUNT; ++k) {
        const geo_kind kind = (geo_kind)k;
        const size_t count = (size_t)geo_count(a, kind);
        CHECK(geo_count(b, kind) == geo_count(a, kind));
        CHECK(memcmp(geo_ids(a, kind), geo_ids(b, kind), count * sizeof(int32_t)) == 0);
        for (int32_t f = 0; f < GEO_FIELD_COUNT; ++f) {
            const geo_field_index field = (geo_field_index)f;
            CHECK(memcmp(geo_field(a, kind, field), geo_field(b, kind, field),
                         count * sizeof(double)) == 0);
        }
        for (size_t i = 0; i < count; ++i) {
            const geo_matter *m = &geo_all_matter(a, kind)[i];
            const geo_matter *n = &geo_all_matter(b, kind)[i];
            CHECK(memcmp(m->spin, n->spin, sizeof m->spin) == 0 && m->material == n->material);
        }
    }
    geo_losses lost[2];
    CHECK(geo_get_losses(a, &lost[0]) == GEO_OK && geo_get_losses(b, &lost[1]) == GEO_OK);
    CHECK(memcmp(&lost[0], &lost[1], sizeof lost[0]) == 0);
}

/* The solar system with asteroids, some of which fall on the planets one after the other. */
static geo_simulation *create_scene(void) {
    geo_simulation *s = create_solar_system();
    const geo_shape flat = {4.8e-4, 0.0147, -5.9e-4, {0.3, -0.4, 1.7}};
    CHECK(geo_set_shape(s, 6, &flat) == GEO_OK);
    uint64_t random = 11;
    for (int32_t id = 2; id <= 9; ++id) {
        geo_body planet;
        CHECK(geo_get(s, id, &planet) == GEO_OK);
        planet.radius = 4e-5;
        CHECK(geo_set(s, id, &planet) == GEO_OK);
    }
    for (int32_t i = 0; i < ASTEROIDS; ++i) {
        geo_body b;
        if (i % 10 == 0) {
            CHECK(geo_get(s, 2 + (i / 10) % 8, &b) == GEO_OK);
            const double days = random_between(&random, 1.0, 30.0);
            b.x += 0.02 * days;
            b.vx -= 0.02;
        } else {
            const double a = random_between(&random, 2.1, 3.3);
            const double angle = random_between(&random, 0.0, 6.28);
            const double v = sqrt(GEO_G / a);
            b = (geo_body){.x = a * cos(angle), .y = a * sin(angle)};
            b.vx = -v * sin(angle);
            b.vy = v * cos(angle);
        }
        b.mass = 1e-14;
        b.radius = 1e-6;
        const int32_t id = geo_add(s, GEO_SMALL, &b);
        const geo_traits traits = {.seen_scale = 30.0, .seen_power = 0.93, .origin = GEO_ADDED};
        CHECK(id > 0 && geo_set_traits(s, id, 1, &traits) == GEO_OK);
    }
    CHECK(geo_set_mass_limit(s, 1e-9) == GEO_OK);
    CHECK(geo_set_fragments(s, &LIMITS) == GEO_OK);
    CHECK(geo_set_collisions(s, GEO_RESOLVE_COLLISIONS) == GEO_OK);
    return s;
}

static void test_continuation(void) {
    geo_simulation *s = create_scene();
    double more = 0.0;
    for (int32_t save = 0; save < 3; ++save) {
        CHECK(geo_advance(s, geo_time(s) + 5.3, 0) == GEO_OK);
        CHECK(geo_restart(s) == GEO_OK);
        geo_simulation *copy = rebuild(s);
        check_same(s, copy);
        geo_losses before, after;
        CHECK(geo_get_losses(s, &before) == GEO_OK);
        for (int32_t step = 1; step <= 3; ++step) {
            const double time = geo_time(s) + 1.3;
            CHECK(geo_advance(s, time, 0) == GEO_OK && geo_advance(copy, time, 0) == GEO_OK);
            check_same(s, copy);
        }
        CHECK(geo_get_losses(s, &after) == GEO_OK);
        printf("day %.1f: %d bodies, %.0f impacts, and %.0f more in both\n", geo_time(s),
               geo_count(s, GEO_SMALL), before.collisions, after.collisions - before.collisions);
        more += after.collisions - before.collisions;
        /* Leaves the original one, to save a simulation that was loaded. */
        geo_destroy(s);
        s = copy;
    }
    CHECK(more > 20.0);
    geo_destroy(s);
}

/* Restarting is a change of the integration, not of the trajectories. */
static void test_restart_error(void) {
    geo_simulation *s[2] = {create_solar_system(), create_solar_system()};
    for (int32_t i = 0; i < 100; ++i) {
        for (int32_t k = 0; k < 2; ++k) {
            CHECK(geo_advance(s[k], 36.525 * (i + 1), 0) == GEO_OK);
        }
        CHECK(geo_restart(s[1]) == GEO_OK);
    }
    double worst = 0.0;
    for (int32_t f = GEO_X; f <= GEO_Z; ++f) {
        const double *a = geo_field(s[0], GEO_MASSIVE, (geo_field_index)f);
        const double *b = geo_field(s[1], GEO_MASSIVE, (geo_field_index)f);
        for (int32_t i = 0; i < geo_count(s[0], GEO_MASSIVE); ++i) {
            worst = fmax(worst, fabs(a[i] - b[i]));
        }
    }
    printf("100 restarts in 10 years move a planet by %.1e AU\n", worst);
    CHECK(worst < 1e-11);
    geo_destroy(s[0]);
    geo_destroy(s[1]);
}

static void test_wrong_values(void) {
    geo_simulation *s = geo_create();
    const geo_losses none = {0};
    const geo_losses wrong = {.mass = (double)NAN};
    const geo_body b[2] = {{.x = 1.0, .mass = 1.0}, {.x = 2.0, .mass = 1.0}};
    const int32_t twice[2] = {3, 3};
    const int32_t large[2] = {3, 10};
    const int32_t negative[2] = {3, -1};
    const int32_t good[2] = {7, 3};
    CHECK(geo_begin(s, (double)NAN, 10, &none) == GEO_ERROR_INVALID_ARGUMENT);
    CHECK(geo_begin(s, 5.0, 0, &none) == GEO_ERROR_INVALID_ARGUMENT);
    CHECK(geo_begin(s, 5.0, 10, &wrong) == GEO_ERROR_INVALID_ARGUMENT);
    CHECK(geo_begin(s, 5.0, 10, &none) == GEO_OK && geo_next_id(s) == 10);
    CHECK(geo_begin(s, 5.0, 10, &none) == GEO_ERROR_INVALID_ARGUMENT);
    CHECK(geo_add_known(s, GEO_MASSIVE, 2, twice, b) == GEO_ERROR_INVALID_ARGUMENT);
    CHECK(geo_add_known(s, GEO_MASSIVE, 2, large, b) == GEO_ERROR_INVALID_ARGUMENT);
    CHECK(geo_add_known(s, GEO_MASSIVE, 2, negative, b) == GEO_ERROR_INVALID_ARGUMENT);
    CHECK(geo_count(s, GEO_MASSIVE) == 0);
    CHECK(geo_add_known(s, GEO_MASSIVE, 2, good, b) == GEO_OK);
    CHECK(geo_add_known(s, GEO_SMALL, 1, good, b) == GEO_ERROR_INVALID_ARGUMENT);
    geo_body read;
    CHECK(geo_get(s, 3, &read) == GEO_OK && read.x == 2.0);
    CHECK(geo_get(s, 4, &read) == GEO_ERROR_NOT_FOUND);
    CHECK(geo_advance(s, 6.0, 0) == GEO_OK && geo_time(s) == 6.0);
    CHECK(geo_add(s, GEO_SMALL, &b[0]) == 10);
    geo_destroy(s);
}

int main(void) {
    test_wrong_values();
    test_continuation();
    test_restart_error();
    puts("save: ok");
    return 0;
}
