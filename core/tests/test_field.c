/* The gravity at any place: compared with the motion of small bodies, and with its own potential.
 */
#include <string.h>

#include "check.h"
#include "geodesic/geodesic.h"

#define COUNT 60

static geo_simulation *create_system(void) {
    geo_simulation *s = geo_create();
    const geo_body bodies[] = {
        {.mass = 1.0, .radius = 0.00465},
        {.x = 5.2, .vy = 0.0076, .mass = 9.5e-4, .radius = 4.8e-4},
        {.x = -0.6, .y = 0.8, .vx = -0.0138, .vy = -0.0103, .mass = 3e-6, .radius = 4.3e-5},
    };
    for (int32_t i = 0; i < 3; ++i) {
        CHECK(geo_add(s, GEO_MASSIVE, &bodies[i]) == i + 1);
    }
    return s;
}

/* A small body that starts at rest gains the speed that the field says. */
static void test_motion(void) {
    geo_simulation *s = create_system();
    double points[3 * COUNT];
    double values[4 * COUNT];
    for (int32_t i = 0; i < COUNT; ++i) {
        const double r = 0.3 * pow(100.0, (double)i / COUNT);
        points[3 * i] = r * cos(2.4 * i);
        points[3 * i + 1] = r * sin(2.4 * i);
        points[3 * i + 2] = 0.3 * r * cos(0.7 * i);
        const geo_body small = {.x = points[3 * i], .y = points[3 * i + 1], .z = points[3 * i + 2]};
        CHECK(geo_add(s, GEO_SMALL, &small) > 0);
    }
    CHECK(geo_calculate_field(s, COUNT, points, values) == GEO_OK);
    const double days = 1e-3;
    CHECK(geo_set_small_step(s, days) == GEO_OK);
    CHECK(geo_advance(s, days, 0) == GEO_OK);
    for (int32_t i = 0; i < COUNT; ++i) {
        for (int32_t k = 0; k < 3; ++k) {
            const double gained = geo_field(s, GEO_SMALL, (geo_field_index)(GEO_VX + k))[i];
            const double size = fabs(values[4 * i]) + fabs(values[4 * i + 1]);
            CHECK_NEAR(gained / days, values[4 * i + k], 1e-4 * size);
        }
    }
    geo_destroy(s);
}

/* The acceleration is the slope of the potential, outside and inside a body, without a jump. */
static void test_slope(void) {
    geo_simulation *s = create_system();
    const double radius = 4.8e-4;
    const double distances[] = {0.2, 0.9, 1.1, 5.0, 300.0};
    for (int32_t i = 0; i < 5; ++i) {
        const double r = distances[i] * radius;
        const double h = 1e-4 * r;
        const double points[] = {5.2 + r - h, 0, 0, 5.2 + r, 0, 0, 5.2 + r + h, 0, 0};
        double values[12];
        CHECK(geo_calculate_field(s, 3, points, values) == GEO_OK);
        CHECK_NEAR(-(values[11] - values[3]) / (2.0 * h) / values[4], 1.0, 1e-5);
    }
    const double edge[] = {5.2 + radius * (1 - 1e-12), 0, 0, 5.2 + radius * (1 + 1e-12), 0, 0};
    double values[8];
    CHECK(geo_calculate_field(s, 2, edge, values) == GEO_OK);
    CHECK_NEAR(values[0] / values[4], 1.0, 1e-9);
    CHECK_NEAR(values[3] / values[7], 1.0, 1e-9);
    /* In the center of a body, only the others attract. */
    const double center[] = {0, 0, 0};
    CHECK(geo_calculate_field(s, 1, center, values) == GEO_OK);
    CHECK_NEAR(values[3] / (-1.5 * GEO_G / 0.00465), 1.0, 1e-3);
    CHECK(fabs(values[0]) < 1e-4 * GEO_G);
    geo_destroy(s);
}

/* Reading the field between two steps does not change a single bit of what follows. */
static void test_untouched(void) {
    geo_simulation *watched = create_system();
    geo_simulation *alone = create_system();
    const double point[] = {1.0, 0.3, 0.1};
    double values[4];
    for (int32_t i = 1; i <= 200; ++i) {
        CHECK(geo_advance(watched, 0.37 * i, 0) == GEO_OK);
        CHECK(geo_advance(alone, 0.37 * i, 0) == GEO_OK);
        CHECK(geo_calculate_field(watched, 1, point, values) == GEO_OK);
    }
    for (int32_t f = 0; f < 6; ++f) {
        const double *a = geo_field(watched, GEO_MASSIVE, (geo_field_index)f);
        const double *b = geo_field(alone, GEO_MASSIVE, (geo_field_index)f);
        CHECK(memcmp(a, b, 3 * sizeof(double)) == 0);
    }
    geo_destroy(watched);
    geo_destroy(alone);
}

static void test_arguments(void) {
    geo_simulation *s = create_system();
    double values[4];
    const double bad[] = {(double)NAN, 0, 0};
    CHECK(geo_calculate_field(NULL, 1, bad, values) == GEO_ERROR_INVALID_ARGUMENT);
    CHECK(geo_calculate_field(s, 1, bad, values) == GEO_ERROR_INVALID_ARGUMENT);
    CHECK(geo_calculate_field(s, 1, NULL, values) == GEO_ERROR_INVALID_ARGUMENT);
    CHECK(geo_calculate_field(s, -1, bad, values) == GEO_ERROR_INVALID_ARGUMENT);
    CHECK(geo_calculate_field(s, 0, NULL, NULL) == GEO_OK);
    geo_destroy(s);
}

int main(void) {
    test_motion();
    test_slope();
    test_untouched();
    test_arguments();
    return 0;
}
