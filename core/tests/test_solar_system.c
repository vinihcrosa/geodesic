#include "solar_system.h"

#define DEGREE (3.141592653589793 / 180.0)

static void test_imported_state(void) {
    solar_system system;
    load_solar_system(&system, true);
    CHECK(system.count == 29);
    for (int32_t i = 1; i < system.count; ++i) {
        CHECK(system.parents[i] > 0);
    }

    /* The system as a whole must not drift. */
    geo_totals t;
    CHECK(geo_calculate_totals(system.simulation, GEO_MASSIVE, &t) == GEO_OK);
    printf("total momentum: %.1e %.1e %.1e\n", t.momentum[0], t.momentum[1], t.momentum[2]);
    CHECK(length(t.momentum) < 1e-18);

    /* The eight planets add 0.134% to the mass of the Sun (1/1047.3 of it is Jupiter). */
    geo_body body;
    CHECK(geo_get(system.simulation, find_body(&system, "jupiter"), &body) == GEO_OK);
    CHECK_NEAR(1.0 / body.mass, 1047.57, 0.1); /* 1047.35 with its moons */
    CHECK_NEAR(t.mass, 1.00134, 1e-5);
    CHECK_NEAR(body.radius * GEO_KILOMETERS_PER_AU, 69911.0, 30.0);
    geo_destroy(system.simulation);
}

/*
 * Known positions of the Earth that do not come from Horizons, to check units, axes and time:
 *
 * - Equinox of 2026-03-20, 14:46 UTC (US Naval Observatory). The Sun appears at longitude zero,
 *   so the Earth is at 180 degrees as seen from the Sun. Towards the axes of J2000, subtract the
 *   precession since then, 0.366 degrees. The aberration of light adds 0.006 degrees.
 * - Perihelion of 2026-01-03, 17:16 UTC, at 0.983302 AU.
 */
static void test_known_positions(void) {
    solar_system system;
    load_solar_system(&system, true);
    const int32_t earth = find_body(&system, "earth");
    double p[3];

    const double minute = 1.0 / 1440.0;
    const double utc_to_tdb = 69.184 / GEO_SECONDS_PER_DAY;
    CHECK(geo_advance(system.simulation, 2.0 + (17 * 60 + 16) * minute + utc_to_tdb, 0) == GEO_OK);
    relative_position(&system, earth, 1, p);
    printf("perihelion: %.6f AU\n", length(p));
    CHECK_NEAR(length(p), 0.983302, 1e-6);

    CHECK(geo_advance(system.simulation, 78.0 + (14 * 60 + 46) * minute + utc_to_tdb, 0) == GEO_OK);
    relative_position(&system, earth, 1, p);
    const double longitude = atan2(p[1], p[0]) / DEGREE;
    printf("equinox: longitude %.4f degrees, height %.1e AU\n", longitude, p[2]);
    CHECK_NEAR(longitude, 180.0 - 0.366 + 0.006, 0.01);
    CHECK_NEAR(p[2], 0.0, 1e-4);
    geo_destroy(system.simulation);
}

int main(void) {
    test_imported_state();
    test_known_positions();
    return 0;
}
