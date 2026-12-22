#include "check.h"
#include "geodesic/belt.h"

#include <string.h>

#define SMALL 1000
#define VALUES (3 * (GEO_BELT_MASSIVE_COUNT + SMALL))

static double distance(const double *a, const double *b) {
    return sqrt((a[0] - b[0]) * (a[0] - b[0]) + (a[1] - b[1]) * (a[1] - b[1]) +
                (a[2] - b[2]) * (a[2] - b[2]));
}

static void test_arguments(void) {
    CHECK(geo_belt_create(-1, 1) == NULL);
    CHECK(geo_belt_step(NULL, 1.0, 1) == GEO_ERROR_INVALID_ARGUMENT);
    geo_belt *belt = geo_belt_create(0, 1);
    CHECK(belt != NULL);
    CHECK(geo_belt_step(belt, 1.0, -1) == GEO_ERROR_INVALID_ARGUMENT);
    CHECK(geo_belt_step(belt, (double)NAN, 1) == GEO_ERROR_INVALID_ARGUMENT);
    CHECK(geo_belt_step(belt, 1.0, 1) == GEO_OK);
    geo_belt_destroy(belt);
    geo_belt_destroy(NULL);
}

static void test_same_seed_gives_same_result(void) {
    static double first[VALUES];
    geo_belt *a = geo_belt_create(SMALL, 7);
    geo_belt *b = geo_belt_create(SMALL, 7);
    geo_belt *c = geo_belt_create(SMALL, 8);
    CHECK(geo_belt_step(a, 0.5, 40) == GEO_OK);
    CHECK(geo_belt_step(b, 0.5, 15) == GEO_OK);
    CHECK(geo_belt_step(b, 0.5, 25) == GEO_OK);
    CHECK(geo_belt_step(c, 0.5, 40) == GEO_OK);
    memcpy(first, geo_belt_positions(a), sizeof first);
    CHECK(memcmp(first, geo_belt_positions(b), sizeof first) == 0);
    CHECK(memcmp(first, geo_belt_positions(c), sizeof first) != 0);
    CHECK_NEAR(geo_belt_time(a), 20.0, 1e-12);
    geo_belt_destroy(a);
    geo_belt_destroy(b);
    geo_belt_destroy(c);
}

static void test_century(void) {
    geo_belt *belt = geo_belt_create(SMALL, 1);
    const double energy = geo_belt_massive_energy(belt);
    double drift = 0.0;
    for (int year = 0; year < 100; ++year) {
        CHECK(geo_belt_step(belt, 0.5, 730) == GEO_OK);
        drift = fmax(drift, fabs(geo_belt_massive_energy(belt) / energy - 1.0));
    }
    printf("largest relative energy error in 100 years: %.2e\n", drift);
    CHECK(drift < 1e-6);

    /* The belt must still be a belt: almost every body stays near its original region. */
    const double *position = geo_belt_positions(belt);
    int inside = 0;
    for (int i = 0; i < SMALL; ++i) {
        const double r = distance(position + 3 * (GEO_BELT_MASSIVE_COUNT + i), position);
        inside += r > 1.4 && r < 4.6;
    }
    CHECK(inside > 990);
    geo_belt_destroy(belt);
}

/* Leapfrog has second order: half the step gives a quarter of the error. */
static void test_order(void) {
    double error[2];
    geo_belt *reference = geo_belt_create(0, 1);
    CHECK(geo_belt_step(reference, 0.01, 8800) == GEO_OK);
    const double *exact = geo_belt_positions(reference);
    for (int k = 0; k < 2; ++k) {
        geo_belt *belt = geo_belt_create(0, 1);
        const int steps = 176 << k;
        CHECK(geo_belt_step(belt, 88.0 / steps, steps) == GEO_OK);
        error[k] = distance(geo_belt_positions(belt) + 3, exact + 3);
        geo_belt_destroy(belt);
    }
    geo_belt_destroy(reference);
    printf("error ratio after halving the step: %.3f\n", error[0] / error[1]);
    CHECK_NEAR(error[0] / error[1], 4.0, 0.1);
}

int main(void) {
    test_arguments();
    test_same_seed_gives_same_result();
    test_century();
    test_order();
    return 0;
}
