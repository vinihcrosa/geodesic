#include "check.h"
#include "geodesic/geodesic.h"

int main(void) {
    CHECK(geo_interface_version() == GEO_INTERFACE_VERSION);

    /* The Gaussian year: 2 pi / k days at 1 AU around one solar mass. */
    CHECK_NEAR(geo_orbital_period(1.0, 1.0), 365.2568983263281, 1e-9);

    /* Kepler's third law: the period grows with a^(3/2) and falls with sqrt(mass). */
    const double year = geo_orbital_period(1.0, 1.0);
    CHECK_NEAR(geo_orbital_period(4.0, 1.0) / year, 8.0, 1e-12);
    CHECK_NEAR(geo_orbital_period(1.0, 4.0) / year, 0.5, 1e-12);

    CHECK(isnan(geo_orbital_period(0.0, 1.0)));
    CHECK(isnan(geo_orbital_period(1.0, -1.0)));
    CHECK(isnan(geo_orbital_period((double)INFINITY, 1.0)));
    CHECK(isnan(geo_orbital_period((double)NAN, 1.0)));
    return 0;
}
