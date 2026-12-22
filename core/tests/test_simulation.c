#include "check.h"
#include "geodesic/geodesic.h"

#include <string.h>

static const geo_body SUN = {.mass = 1.0, .radius = 0.00465};
static const geo_body PLANET = {
    .x = 1.0, .y = 0.5, .z = -0.25, .vx = 0.001, .vy = 0.017, .vz = 0.002, .mass = 3e-6};

static int same(const geo_body *a, const geo_body *b) { return memcmp(a, b, sizeof *a) == 0; }

/* A simulation with the Sun, a planet and three small bodies. */
static geo_simulation *create_example(int32_t ids[5]) {
    geo_simulation *s = geo_create();
    CHECK(s != NULL);
    ids[0] = geo_add(s, GEO_MASSIVE, &SUN);
    ids[1] = geo_add(s, GEO_MASSIVE, &PLANET);
    for (int32_t i = 0; i < 3; ++i) {
        const geo_body asteroid = {.x = 2.0 + i, .vy = 0.01, .mass = 1e-12};
        ids[2 + i] = geo_add(s, GEO_SMALL, &asteroid);
    }
    return s;
}

static void test_simulations_are_independent(void) {
    int32_t a_ids[5];
    int32_t b_ids[5];
    geo_simulation *a = create_example(a_ids);
    geo_simulation *b = create_example(b_ids);
    const geo_body changed = {.x = 9.0};
    CHECK(geo_set(a, a_ids[2], &changed) == GEO_OK);
    CHECK(geo_remove(a, a_ids[1]) == GEO_OK);
    CHECK(geo_add(a, GEO_SMALL, &changed) > 0);

    geo_body body;
    CHECK(geo_get(b, b_ids[1], &body) == GEO_OK && same(&body, &PLANET));
    CHECK(geo_get(b, b_ids[2], &body) == GEO_OK && body.x == 2.0);
    CHECK(geo_count(b, GEO_MASSIVE) == 2);
    CHECK(geo_count(b, GEO_SMALL) == 3);
    geo_destroy(a);
    CHECK(geo_get(b, b_ids[4], &body) == GEO_OK && body.x == 4.0);
    geo_destroy(b);
    geo_destroy(NULL);
}

static void test_invalid_values_change_nothing(void) {
    int32_t ids[5];
    geo_simulation *s = create_example(ids);
    const uint32_t revision = geo_revision(s);

    const double bad[] = {(double)NAN, (double)INFINITY, -(double)INFINITY, 1e16};
    for (size_t k = 0; k < sizeof bad / sizeof *bad; ++k) {
        for (size_t f = 0; f < GEO_FIELD_COUNT; ++f) {
            geo_body body = PLANET;
            memcpy((char *)&body + f * sizeof(double), &bad[k], sizeof(double));
            CHECK(geo_set(s, ids[1], &body) == GEO_ERROR_INVALID_ARGUMENT);
            CHECK(geo_add(s, GEO_SMALL, &body) == GEO_ERROR_INVALID_ARGUMENT);
        }
    }
    const geo_body negative_mass = {.x = 5.0, .mass = -1.0};
    const geo_body negative_radius = {.x = 5.0, .radius = -1.0};
    CHECK(geo_add(s, GEO_MASSIVE, &negative_mass) == GEO_ERROR_INVALID_ARGUMENT);
    CHECK(geo_add(s, GEO_MASSIVE, &negative_radius) == GEO_ERROR_INVALID_ARGUMENT);
    /* The gravity between two massive bodies at the same point is not defined. */
    CHECK(geo_add(s, GEO_MASSIVE, &PLANET) == GEO_ERROR_INVALID_ARGUMENT);
    CHECK(geo_set(s, ids[0], &PLANET) == GEO_ERROR_INVALID_ARGUMENT);
    CHECK(geo_add(s, (geo_kind)2, &PLANET) == GEO_ERROR_INVALID_ARGUMENT);
    CHECK(geo_add(s, GEO_SMALL, NULL) == GEO_ERROR_INVALID_ARGUMENT);
    CHECK(geo_add(NULL, GEO_SMALL, &PLANET) == GEO_ERROR_INVALID_ARGUMENT);
    CHECK(geo_add_many(s, GEO_SMALL, 0, &PLANET) == GEO_ERROR_INVALID_ARGUMENT);
    CHECK(geo_add_many(s, GEO_SMALL, GEO_MAX_SMALL, &PLANET) == GEO_ERROR_TOO_MANY_BODIES);

    /* One bad body in a group rejects the whole group. */
    const geo_body group[3] = {{.x = 7.0}, {.x = 8.0}, {.x = (double)NAN}};
    CHECK(geo_add_many(s, GEO_SMALL, 3, group) == GEO_ERROR_INVALID_ARGUMENT);
    const geo_body twins[2] = {{.x = 7.0}, {.x = 7.0}};
    CHECK(geo_add_many(s, GEO_MASSIVE, 2, twins) == GEO_ERROR_INVALID_ARGUMENT);

    geo_body body;
    CHECK(geo_get(s, 0, &body) == GEO_ERROR_NOT_FOUND);
    CHECK(geo_get(s, -1, &body) == GEO_ERROR_NOT_FOUND);
    CHECK(geo_get(s, 1000, &body) == GEO_ERROR_NOT_FOUND);
    CHECK(geo_set(s, 1000, &PLANET) == GEO_ERROR_NOT_FOUND);
    CHECK(geo_remove(s, 1000) == GEO_ERROR_NOT_FOUND);
    CHECK(geo_field(s, GEO_SMALL, (geo_field_index)GEO_FIELD_COUNT) == NULL);
    CHECK(geo_count(s, (geo_kind)-1) == GEO_ERROR_INVALID_ARGUMENT);

    CHECK(geo_revision(s) == revision);
    CHECK(geo_count(s, GEO_MASSIVE) == 2);
    CHECK(geo_count(s, GEO_SMALL) == 3);
    CHECK(geo_get(s, ids[0], &body) == GEO_OK && same(&body, &SUN));
    CHECK(geo_get(s, ids[1], &body) == GEO_OK && same(&body, &PLANET));
    geo_destroy(s);
}

static void test_identifiers_are_stable(void) {
    enum { COUNT = 200 };
    geo_simulation *s = geo_create();
    int32_t ids[COUNT];
    for (int32_t i = 0; i < COUNT; ++i) {
        const geo_body body = {.x = i, .mass = 1e-10};
        ids[i] = geo_add(s, i % 5 == 0 ? GEO_MASSIVE : GEO_SMALL, &body);
        CHECK(ids[i] > 0);
    }
    for (int32_t i = 0; i < COUNT; i += 3) {
        CHECK(geo_remove(s, ids[i]) == GEO_OK);
        CHECK(geo_remove(s, ids[i]) == GEO_ERROR_NOT_FOUND);
    }
    for (int32_t i = 0; i < COUNT; ++i) {
        geo_body body;
        const geo_status status = geo_get(s, ids[i], &body);
        CHECK(i % 3 == 0 ? status == GEO_ERROR_NOT_FOUND : status == GEO_OK && body.x == i);
    }
    /* Identifiers and values stay together in the arrays. */
    for (int32_t k = 0; k < GEO_KIND_COUNT; ++k) {
        const int32_t *kind_ids = geo_ids(s, (geo_kind)k);
        const double *x = geo_field(s, (geo_kind)k, GEO_X);
        for (int32_t i = 0; i < geo_count(s, (geo_kind)k); ++i) {
            CHECK(x[i] == kind_ids[i] - ids[0]);
        }
    }
    /* Removed identifiers are never used again. */
    const geo_body body = {.x = -1.0};
    CHECK(geo_add(s, GEO_SMALL, &body) == ids[COUNT - 1] + 1);
    geo_destroy(s);
}

static void test_totals(void) {
    geo_simulation *s = geo_create();
    const geo_body a = {.x = -1.0, .vy = 0.01, .mass = 2.0};
    const geo_body b = {.x = 1.0, .y = 1.5, .vy = -0.02, .vz = 0.03, .mass = 1.0};
    const geo_body c = {.x = -1.0, .y = 2.0, .vx = 0.1, .mass = 0.5};
    CHECK(geo_add(s, GEO_MASSIVE, &a) > 0);
    CHECK(geo_add(s, GEO_MASSIVE, &b) > 0);
    CHECK(geo_add(s, GEO_SMALL, &c) > 0);
    geo_totals t;
    CHECK(geo_calculate_totals(s, GEO_MASSIVE, &t) == GEO_OK);
    CHECK_NEAR(t.mass, 3.0, 0.0);
    CHECK_NEAR(t.momentum[0], 0.0, 0.0);
    CHECK_NEAR(t.momentum[1], 0.0, 1e-17);
    CHECK_NEAR(t.momentum[2], 0.03, 1e-17);
    CHECK_NEAR(t.angular_momentum[0], 0.045, 1e-17);
    CHECK_NEAR(t.angular_momentum[1], -0.03, 1e-17);
    CHECK_NEAR(t.angular_momentum[2], -0.04, 1e-17);
    CHECK_NEAR(t.kinetic_energy, 0.5 * (2.0 * 1e-4 + 1.3e-3), 1e-18);
    CHECK_NEAR(t.potential_energy, -GEO_G * 2.0 / 2.5, 1e-18);

    CHECK(geo_calculate_totals(s, GEO_SMALL, &t) == GEO_OK);
    CHECK_NEAR(t.kinetic_energy, 0.0025, 1e-17);
    CHECK_NEAR(t.potential_energy, -0.5 * GEO_G * (2.0 / 2.0 + 1.0 / sqrt(4.25)), 1e-18);
    CHECK(geo_calculate_totals(s, GEO_SMALL, NULL) == GEO_ERROR_INVALID_ARGUMENT);
    geo_destroy(s);
}

static void test_constants(void) {
    CHECK_NEAR(GEO_SPEED_OF_LIGHT, 299792.458 * GEO_SECONDS_PER_DAY / GEO_KILOMETERS_PER_AU, 1e-12);
    CHECK_NEAR(GEO_G, 0.01720209895 * 0.01720209895, 1e-19);
}

int main(void) {
    test_simulations_are_independent();
    test_invalid_values_change_nothing();
    test_identifiers_are_stable();
    test_totals();
    test_constants();
    return 0;
}
