#include "geodesic/geodesic.h"

#include <math.h>

static const double TWO_PI = 6.283185307179586;

int32_t geo_interface_version(void) { return GEO_INTERFACE_VERSION; }

double geo_orbital_period(double semi_major_axis, double mass) {
    if (!(semi_major_axis > 0.0) || !(mass > 0.0) || isinf(semi_major_axis) || isinf(mass)) {
        return (double)NAN;
    }
    const double a = semi_major_axis;
    return TWO_PI * sqrt(a * a * a / (GEO_G * mass));
}
