/* Flattening of planets: the terms J2 and J4 of their gravity field. */
#include "check.h"
#include "geodesic/geodesic.h"

#define DEGREE (3.141592653589793 / 180.0)
#define PLANET 1e-3
#define RADIUS 4.8e-4
#define AXIS 2.8e-3

/* A planet with one moon, in an orbit given by its inclination over the equator (plane x, y). */
static geo_simulation *create_pair(double moon_mass, double eccentricity, double inclination) {
    geo_simulation *s = geo_create();
    geo_body planet = {.mass = PLANET, .radius = RADIUS};
    geo_body moon = {.mass = moon_mass};
    const geo_orbit orbit = {.semi_major_axis = AXIS,
                             .eccentricity = eccentricity,
                             .inclination = inclination,
                             .ascending_node = 0.3};
    CHECK(geo_state_from_orbit(&orbit, PLANET + moon_mass, &moon) == GEO_OK);
    CHECK(geo_add(s, GEO_MASSIVE, &planet) == 1);
    CHECK(geo_add(s, GEO_MASSIVE, &moon) == 2);
    return s;
}

static double total_energy(geo_simulation *s) {
    geo_totals t;
    CHECK(geo_calculate_totals(s, GEO_MASSIVE, &t) == GEO_OK);
    return t.kinetic_energy + t.potential_energy;
}

/* Longitude of the ascending node of the moon, in radians. */
static double find_node(geo_simulation *s) {
    geo_body p;
    geo_body m;
    CHECK(geo_get(s, 1, &p) == GEO_OK);
    CHECK(geo_get(s, 2, &m) == GEO_OK);
    const double x = m.x - p.x, y = m.y - p.y, z = m.z - p.z;
    const double vx = m.vx - p.vx, vy = m.vy - p.vy, vz = m.vz - p.vz;
    return atan2(y * vz - z * vy, -(z * vx - x * vz));
}

/*
 * The plane of an orbit turns around the pole. For a circular orbit the first order theory gives
 * a rate of -3/2 n J2 (R / a)^2 cos i, and J4 adds 15/16 n J4 (R / a)^4 cos i (8 - 14 sin^2 i) / 2.
 */
static void test_node(double j2, double j4) {
    const double inclination = 40.0 * DEGREE;
    geo_simulation *s = create_pair(0.0, 0.0, inclination);
    const geo_shape shape = {RADIUS, j2, j4, {0.0, 0.0, 5.0}};
    CHECK(geo_set_shape(s, 1, &shape) == GEO_OK);
    const double period = geo_orbital_period(AXIS, PLANET);
    const double n = 360.0 * DEGREE / period;
    const double ratio = (RADIUS / AXIS) * (RADIUS / AXIS);
    const double sine2 = sin(inclination) * sin(inclination);
    const double expected =
        n * cos(inclination) *
        (-1.5 * j2 * ratio + 15.0 / 16.0 * j4 * ratio * ratio * (4.0 - 7.0 * sine2));
    const double days = 400.0 * period;
    CHECK(geo_advance(s, days, 0) == GEO_OK);
    const double rate = (find_node(s) - 0.3) / days;
    printf("J2 %.0e, J4 %.0e: node moves %.5e rad/day, theory %.5e\n", j2, j4, rate, expected);
    CHECK_NEAR(rate / expected, 1.0, 1e-2);
    geo_destroy(s);
}

/* Energy fails if the force is not the gradient of the potential, and momentum if there is no
 * reaction on the planet. */
static void test_conservation(void) {
    geo_simulation *s = create_pair(0.2 * PLANET, 0.5, 70.0 * DEGREE);
    const geo_shape first = {RADIUS, 0.05, -0.02, {0.3, -0.5, 0.8}};
    const geo_shape second = {RADIUS, 0.03, 0.01, {-0.6, 0.1, 0.2}};
    CHECK(geo_set_shape(s, 1, &first) == GEO_OK);
    CHECK(geo_set_shape(s, 2, &second) == GEO_OK);
    const double start = total_energy(s);
    geo_totals before;
    geo_totals after;
    CHECK(geo_calculate_totals(s, GEO_MASSIVE, &before) == GEO_OK);
    double largest = 0.0;
    for (int day = 1; day <= 1000; ++day) {
        CHECK(geo_advance(s, day, 0) == GEO_OK);
        largest = fmax(largest, fabs(total_energy(s) / start - 1.0));
    }
    CHECK(geo_calculate_totals(s, GEO_MASSIVE, &after) == GEO_OK);
    printf("two flattened bodies, 1,000 days: energy error %.1e\n", largest);
    /* Spheres give the same error: it comes from reading the state between two steps. */
    CHECK(largest < 1e-11);
    for (int c = 0; c < 3; ++c) {
        CHECK_NEAR(after.momentum[c], before.momentum[c], 1e-18);
    }
    geo_destroy(s);
}

/* Shapes follow their bodies when others are removed, and copies continue in the same way. */
static void test_list(void) {
    geo_simulation *s = create_pair(1e-8, 0.1, 0.5);
    geo_shape shape = {RADIUS, 0.01, 0.0, {0.0, 0.0, 2.0}};
    geo_shape read;
    const geo_body far = {.x = 1.0, .mass = PLANET};
    CHECK(geo_add(s, GEO_MASSIVE, &far) == 3);
    CHECK(geo_get_shape(s, 3, &read) == GEO_OK && read.radius == 0.0);
    CHECK(geo_set_shape(s, 3, &shape) == GEO_OK);
    CHECK(geo_remove(s, 1) == GEO_OK); /* the third body takes its place */
    CHECK(geo_get_shape(s, 3, &read) == GEO_OK);
    CHECK(read.radius == RADIUS && read.j2 == 0.01 && read.pole[2] == 1.0);
    CHECK(geo_get_shape(s, 2, &read) == GEO_OK && read.radius == 0.0);

    geo_simulation *copy = geo_create();
    CHECK(geo_copy(copy, s) == GEO_OK);
    CHECK(geo_get_shape(copy, 3, &read) == GEO_OK && read.radius == RADIUS);
    CHECK(geo_advance(copy, 10.0, 0) == GEO_OK);
    CHECK(geo_advance(s, 10.0, 0) == GEO_OK);
    CHECK(total_energy(copy) == total_energy(s));

    /* A new body in the place of a removed one is a sphere. */
    CHECK(geo_remove(s, 3) == GEO_OK);
    CHECK(geo_add(s, GEO_MASSIVE, &far) == 4);
    CHECK(geo_get_shape(s, 4, &read) == GEO_OK && read.radius == 0.0);
    CHECK(geo_set_shape(s, 4, &shape) == GEO_OK);
    CHECK(geo_set_shape(s, 4, NULL) == GEO_OK);
    CHECK(geo_get_shape(s, 4, &read) == GEO_OK && read.radius == 0.0);

    /* Invalid values change nothing. */
    const geo_body small = {.x = 2.0};
    const int32_t asteroid = geo_add(s, GEO_SMALL, &small);
    CHECK(geo_set_shape(s, asteroid, &shape) == GEO_ERROR_INVALID_ARGUMENT);
    CHECK(geo_set_shape(s, 99, &shape) == GEO_ERROR_NOT_FOUND);
    shape.j2 = (double)NAN;
    CHECK(geo_set_shape(s, 4, &shape) == GEO_ERROR_INVALID_ARGUMENT);
    shape = (geo_shape){RADIUS, 0.01, 0.0, {0.0, 0.0, 0.0}};
    CHECK(geo_set_shape(s, 4, &shape) == GEO_ERROR_INVALID_ARGUMENT);
    geo_destroy(copy);
    geo_destroy(s);
}

int main(void) {
    test_node(1e-3, 0.0);
    test_node(0.0, 1e-3);
    test_conservation();
    test_list();
    return 0;
}
