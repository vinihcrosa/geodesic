#include "simulation.h"
#include "systems.h"

#include <string.h>

/* Largest relative energy error, checked at regular intervals. */
static double energy_error(geo_simulation *s, double duration, int checks) {
    const double start = total_energy(s);
    double largest = 0.0;
    for (int i = 1; i <= checks; ++i) {
        CHECK(geo_advance(s, duration * i / checks, 0) == GEO_OK);
        largest = fmax(largest, fabs(total_energy(s) / start - 1.0));
    }
    return largest;
}

static void test_solar_system_energy(void) {
    geo_simulation *s = create_solar_system();
    geo_totals before;
    geo_totals after;
    CHECK(geo_calculate_totals(s, GEO_MASSIVE, &before) == GEO_OK);
    const double error = energy_error(s, 1000 * YEAR, 1000);
    CHECK(geo_calculate_totals(s, GEO_MASSIVE, &after) == GEO_OK);
    const double spin = fabs(after.angular_momentum[2] / before.angular_momentum[2] - 1.0);
    printf("Sun and planets, 1000 years: energy error %.1e, angular momentum error %.1e, "
           "%.0f steps\n",
           error, spin, geo_massive_steps(s));
    CHECK(error < 1e-10);
    CHECK(spin < 1e-10);
    geo_destroy(s);
}

/* Two bodies in an eccentric orbit. Returns the period. */
static double create_binary(geo_simulation **s, double e, double mean_anomaly) {
    *s = geo_create();
    const geo_body star = {.mass = 1.0};
    const int32_t id = geo_add(*s, GEO_MASSIVE, &star);
    const geo_orbit orbit = {.semi_major_axis = 1.0,
                             .eccentricity = e,
                             .inclination = 0.5,
                             .mean_anomaly = mean_anomaly};
    (void)add_in_orbit(*s, GEO_MASSIVE, id, &orbit, 1e-3);
    /* Far from the origin there are fewer digits left for the distance between the bodies. */
    center(*s);
    return geo_orbital_period(1.0, 1.001);
}

static void test_eccentric_orbit(void) {
    for (int from_apocenter = 0; from_apocenter < 2; ++from_apocenter) {
        geo_simulation *s;
        const double period = create_binary(&s, 0.99, from_apocenter ? 180.0 * DEGREE : 0.0);
        const double start_energy = total_energy(s);
        const double error = energy_error(s, 100 * period, 777);
        /* States between two steps are read from the series, which is a little less precise. */
        CHECK(geo_advance(s, ias15_time(&s->massive), 0) == GEO_OK);
        const double at_step = fabs(total_energy(s) / start_energy - 1.0);
        printf("eccentricity 0.99, 100 revolutions: energy error %.1e, or %.1e at the end of a "
               "step, %.0f steps\n",
               error, at_step, geo_massive_steps(s));
        CHECK(error < 1e-10);
        CHECK(at_step < 1e-12);
        geo_destroy(s);
    }
}

/* The position must match Kepler's solution, not only conserve energy. */
static void test_analytic_orbit(void) {
    for (double e = 0.0; e < 0.95; e += 0.3) {
        geo_simulation *s;
        const double period = create_binary(&s, e, 0.3);
        double largest = 0.0;
        for (int i = 1; i <= 50; ++i) {
            const double time = 10.0 * period * i / 50;
            CHECK(geo_advance(s, time, 0) == GEO_OK);
            geo_body star;
            geo_body planet;
            geo_body expected = {0};
            CHECK(geo_get(s, 1, &star) == GEO_OK && geo_get(s, 2, &planet) == GEO_OK);
            const geo_orbit orbit = {.semi_major_axis = 1.0,
                                     .eccentricity = e,
                                     .inclination = 0.5,
                                     .mean_anomaly = 0.3 + 2.0 * 180.0 * DEGREE * time / period};
            CHECK(geo_state_from_orbit(&orbit, 1.001, &expected) == GEO_OK);
            largest =
                fmax(largest,
                     hypot(hypot(planet.x - star.x - expected.x, planet.y - star.y - expected.y),
                           planet.z - star.z - expected.z));
        }
        printf("eccentricity %.1f, 10 revolutions: position error %.1e AU\n", e, largest);
        CHECK(largest < 1e-11);
        geo_destroy(s);
    }
}

/* Reads both sides of every boundary between steps, and the middle against a direct step. */
static void test_continuity(void) {
    geo_simulation *s = create_solar_system();
    CHECK(geo_advance(s, 100.0, 0) == GEO_OK);
    ias15 *m = &s->massive;
    double before[27];
    double after[27];
    double v_before[27];
    double v_after[27];
    double jump = 0.0;
    double v_jump = 0.0;
    int boundaries = 0;
    for (int step = 0; step < 500; ++step) {
        ias15_forget(m, 1e9);
        CHECK(ias15_step(m) == GEO_OK);
        CHECK(ias15_step(m) == GEO_OK);
        const double boundary =
            m->segments[(m->first_segment + m->segment_count - 1) % IAS15_HISTORY].start.high;
        ias15_evaluate(m, nextafter(boundary, 0.0), before, v_before);
        ias15_evaluate(m, boundary, after, v_after);
        for (int i = 0; i < 27; ++i) {
            jump = fmax(jump, fabs(after[i] - before[i]));
            v_jump = fmax(v_jump, fabs(v_after[i] - v_before[i]));
        }
        ++boundaries;
    }
    printf("%d step boundaries: largest jump %.1e AU, %.1e AU/day\n", boundaries, jump, v_jump);
    /* Two consecutive times differ by 2e-12 days here, in which bodies already move 4e-14 AU. */
    CHECK(jump < 5e-14);
    CHECK(v_jump < 5e-15);
    geo_destroy(s);
}

/* Reading the state more often, or stopping in the middle, must not change the trajectory. */
static void test_results_do_not_depend_on_calls(void) {
    geo_simulation *a = create_solar_system();
    geo_simulation *b = create_solar_system();
    CHECK(geo_advance(a, 5000.0, 0) == GEO_OK);
    for (int i = 1; i <= 7000; ++i) {
        geo_status status;
        do {
            const double before = geo_time(b);
            status = geo_advance(b, 5000.0 * i / 7000, 1);
            CHECK(status >= 0 && geo_time(b) >= before);
        } while (status == GEO_INCOMPLETE);
        (void)geo_field(b, GEO_MASSIVE, GEO_X);
    }
    CHECK(geo_time(a) == geo_time(b));
    for (int32_t f = 0; f < GEO_FIELD_COUNT; ++f) {
        CHECK(memcmp(geo_field(a, GEO_MASSIVE, (geo_field_index)f),
                     geo_field(b, GEO_MASSIVE, (geo_field_index)f), 9 * sizeof(double)) == 0);
    }
    geo_destroy(a);
    geo_destroy(b);
}

/*
 * A force that depends on velocity: a uniform magnetic field turns the velocity of a free
 * particle without changing its size, at an angular speed of `strength`.
 */
static void magnetic_force(void *context, double time, int32_t n, const double *mass,
                           const double *x, const double *v, double *a) {
    (void)time;
    (void)mass;
    (void)x;
    const double strength = *(const double *)context;
    for (int32_t i = 0; i < n; ++i) {
        a[i] += strength * v[n + i];
        a[n + i] -= strength * v[i];
    }
}

static void test_velocity_dependent_force(void) {
    double strength = 0.2;
    geo_simulation *s = geo_create();
    const geo_body particle = {.vx = 0.01};
    CHECK(geo_add(s, GEO_MASSIVE, &particle) == 1);
    CHECK(geo_set_force(s, magnetic_force, &strength) == GEO_OK);
    CHECK(geo_advance(s, 1000.0, 0) == GEO_OK);
    geo_body b;
    CHECK(geo_get(s, 1, &b) == GEO_OK);
    const double angle = strength * 1000.0;
    printf("magnetic field, %.0f turns in %.0f steps: position error %.1e AU\n",
           angle / (360 * DEGREE), geo_massive_steps(s),
           hypot(b.x - 0.05 * sin(angle), b.y - 0.05 * (cos(angle) - 1.0)));
    CHECK_NEAR(b.x, 0.05 * sin(angle), 1e-13);
    CHECK_NEAR(b.y, 0.05 * (cos(angle) - 1.0), 1e-13);
    CHECK_NEAR(b.vx, 0.01 * cos(angle), 1e-14);
    geo_destroy(s);
}

/* The attraction of the Sun on the Moon is twice that of the Earth, and must not hide it. */
static void test_moon(void) {
    geo_simulation *s = geo_create();
    const geo_body sun = {.mass = 1.0};
    CHECK(geo_add(s, GEO_MASSIVE, &sun) == 1);
    const geo_orbit earth = {.semi_major_axis = 1.0};
    const geo_orbit moon = {.semi_major_axis = 0.00257, .eccentricity = 0.055};
    const int32_t earth_id = add_in_orbit(s, GEO_MASSIVE, 1, &earth, 3.0e-6);
    (void)add_in_orbit(s, GEO_MASSIVE, earth_id, &moon, 3.7e-8);
    const double error = energy_error(s, 100 * YEAR, 100);
    const double steps = geo_massive_steps(s) / (100 * YEAR / 27.3);
    printf("Sun, Earth and Moon, 100 years: energy error %.1e, %.0f steps per month\n", error,
           steps);
    CHECK(error < 1e-13);
    CHECK(steps > 30.0 && steps < 45.0);
    geo_destroy(s);
}

/* Opposite attractions cancel for the body in the middle, which must not stop the simulation. */
static void test_balanced_attractions(void) {
    geo_simulation *s = geo_create();
    const double speed = sqrt(GEO_G * (1.0 / 4.0 + 1e-3));
    const geo_body left = {.x = -1.0, .vy = -speed, .mass = 1.0};
    const geo_body right = {.x = 1.0, .vy = speed, .mass = 1.0};
    const geo_body middle = {.mass = 1e-3};
    CHECK(geo_add(s, GEO_MASSIVE, &left) > 0);
    CHECK(geo_add(s, GEO_MASSIVE, &right) > 0);
    CHECK(geo_add(s, GEO_MASSIVE, &middle) > 0);
    CHECK(geo_advance(s, 1000.0, 0) == GEO_OK);
    printf("balanced attractions: %.0f steps in 1000 days\n", geo_massive_steps(s));
    CHECK(geo_massive_steps(s) < 200.0);
    geo_destroy(s);
}

static void test_minimum_step(void) {
    geo_simulation *s = geo_create();
    const geo_body a = {.mass = 1.0};
    const geo_body b = {.x = 1.0, .mass = 1.0}; /* falls directly on the other one */
    CHECK(geo_add(s, GEO_MASSIVE, &a) == 1);
    CHECK(geo_add(s, GEO_MASSIVE, &b) == 2);
    CHECK(geo_set_minimum_step(s, 0.0) == GEO_ERROR_INVALID_ARGUMENT);
    CHECK(geo_set_minimum_step(s, 1e-6) == GEO_OK);
    CHECK(geo_advance(s, 100.0, 0) == GEO_ERROR_STEP_TOO_SMALL);
    const double reached = geo_time(s);
    /* The exact time of the fall is pi / (2 sqrt(2)) sqrt(d^3 / (G M)). */
    const double fall = 180.0 * DEGREE / (2.0 * sqrt(2.0)) * sqrt(1.0 / (GEO_G * 2.0));
    printf("free fall: stopped %.1e days before the collision\n", fall - reached);
    CHECK(reached < fall && fall - reached < 1e-4);
    geo_body body;
    CHECK(geo_get(s, 1, &body) == GEO_OK && isfinite(body.x) && isfinite(body.vx));
    CHECK(geo_advance(s, 100.0, 0) == GEO_ERROR_STEP_TOO_SMALL);
    CHECK(geo_time(s) == reached);

    /* The simulation can continue after the cause is removed. */
    CHECK(geo_remove(s, 2) == GEO_OK);
    CHECK(geo_advance(s, 100.0, 0) == GEO_OK);
    CHECK(geo_time(s) == 100.0);
    CHECK(geo_advance(s, 99.0, 0) == GEO_ERROR_INVALID_ARGUMENT);
    CHECK(geo_advance(s, (double)NAN, 0) == GEO_ERROR_INVALID_ARGUMENT);
    geo_destroy(s);
}

/* Edits happen at the time shown, although the integrator is already ahead. */
static void test_edits_between_steps(void) {
    geo_simulation *s = create_solar_system();
    CHECK(geo_advance(s, 1234.5, 0) == GEO_OK);
    geo_body before;
    geo_body after;
    CHECK(geo_get(s, 4, &before) == GEO_OK);
    const geo_body star = {.x = 200.0, .vx = -0.01, .mass = 0.5};
    const int32_t id = geo_add(s, GEO_MASSIVE, &star);
    CHECK(geo_get(s, 4, &after) == GEO_OK);
    CHECK(memcmp(&before, &after, sizeof before) == 0);
    CHECK(geo_advance(s, 1234.5 + 1e-6, 0) == GEO_OK);
    CHECK(geo_get(s, 4, &after) == GEO_OK);
    CHECK_NEAR(after.x, before.x + 1e-6 * before.vx, 1e-14);
    CHECK(geo_remove(s, id) == GEO_OK);
    CHECK(geo_advance(s, 1500.0, 0) == GEO_OK);
    geo_simulation *untouched = create_solar_system();
    CHECK(geo_advance(untouched, 1500.0, 0) == GEO_OK);
    CHECK(geo_get(untouched, 4, &before) == GEO_OK && geo_get(s, 4, &after) == GEO_OK);
    CHECK_NEAR(after.x, before.x, 1e-12);
    geo_destroy(untouched);
    geo_destroy(s);
}

#if defined(__SANITIZE_ADDRESS__)
#define COUNT_ALLOCATIONS
#elif defined(__has_feature)
#if __has_feature(address_sanitizer)
#define COUNT_ALLOCATIONS
#endif
#endif

#ifdef COUNT_ALLOCATIONS
/* From <sanitizer/allocator_interface.h>. */
int __sanitizer_install_malloc_and_free_hooks(void (*malloc_hook)(const volatile void *, size_t),
                                              void (*free_hook)(const volatile void *));
static int allocations;
static void count_allocation(const volatile void *address, size_t size) {
    (void)address;
    (void)size;
    ++allocations;
}
static void ignore_free(const volatile void *address) { (void)address; }

static void test_no_allocation(void) {
    CHECK(__sanitizer_install_malloc_and_free_hooks(count_allocation, ignore_free) != 0);
    geo_simulation *s = create_solar_system();
    const geo_orbit satellite = {.semi_major_axis = 0.001}; /* divides its steps */
    (void)add_in_orbit(s, GEO_SMALL, 4, &satellite, 0.0);
    CHECK(allocations > 0);
    allocations = 0;
    CHECK(geo_advance(s, 2000.5, 0) == GEO_OK);
    CHECK(geo_field(s, GEO_MASSIVE, GEO_X) != NULL);
    CHECK(geo_field(s, GEO_SMALL, GEO_X) != NULL);
    CHECK(allocations == 0);
    geo_destroy(s);
}
#else
static void test_no_allocation(void) {}
#endif

int main(void) {
    test_analytic_orbit();
    test_eccentric_orbit();
    test_solar_system_energy();
    test_continuity();
    test_results_do_not_depend_on_calls();
    test_velocity_dependent_force();
    test_moon();
    test_balanced_attractions();
    test_minimum_step();
    test_edits_between_steps();
    test_no_allocation();
    return 0;
}
