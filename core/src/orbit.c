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

/* Solves Kepler's equation, E - e sin E = M, with Newton's method. */
static double eccentric_anomaly(double mean_anomaly, double e) {
    const double m = remainder(mean_anomaly, TWO_PI);
    /* From this side of the solution, the method always converges without overshooting. */
    double anomaly = m == 0.0 ? 0.0 : m + copysign(e, m);
    for (int32_t i = 0; i < 100; ++i) {
        const double change = (anomaly - e * sin(anomaly) - m) / (1.0 - e * cos(anomaly));
        anomaly -= change;
        if (fabs(change) < 1e-15) {
            break;
        }
    }
    return anomaly;
}

geo_status geo_state_from_orbit(const geo_orbit *orbit, double mass, geo_body *body) {
    if (!orbit || !body || !(orbit->eccentricity >= 0.0) || !(orbit->eccentricity < 1.0) ||
        isnan(geo_orbital_period(orbit->semi_major_axis, mass)) || !isfinite(orbit->inclination) ||
        !isfinite(orbit->ascending_node) || !isfinite(orbit->argument_of_pericenter) ||
        !isfinite(orbit->mean_anomaly)) {
        return GEO_ERROR_INVALID_ARGUMENT;
    }
    const double a = orbit->semi_major_axis;
    const double e = orbit->eccentricity;
    const double anomaly = eccentric_anomaly(orbit->mean_anomaly, e);
    const double shape = sqrt((1.0 - e) * (1.0 + e));

    /* Position and velocity in the plane of the orbit, with the first axis at the pericenter. */
    const double rate = sqrt(GEO_G * mass / (a * a * a)) / (1.0 - e * cos(anomaly));
    const double p = a * (cos(anomaly) - e);
    const double q = a * shape * sin(anomaly);
    const double vp = -a * sin(anomaly) * rate;
    const double vq = a * shape * cos(anomaly) * rate;

    /* Directions of both axes in space. */
    const double sin_w = sin(orbit->argument_of_pericenter);
    const double cos_w = cos(orbit->argument_of_pericenter);
    const double sin_node = sin(orbit->ascending_node);
    const double cos_node = cos(orbit->ascending_node);
    const double sin_i = sin(orbit->inclination);
    const double cos_i = cos(orbit->inclination);
    const double px = cos_w * cos_node - sin_w * sin_node * cos_i;
    const double py = cos_w * sin_node + sin_w * cos_node * cos_i;
    const double pz = sin_w * sin_i;
    const double qx = -sin_w * cos_node - cos_w * sin_node * cos_i;
    const double qy = -sin_w * sin_node + cos_w * cos_node * cos_i;
    const double qz = cos_w * sin_i;

    body->x = p * px + q * qx;
    body->y = p * py + q * qy;
    body->z = p * pz + q * qz;
    body->vx = vp * px + vq * qx;
    body->vy = vp * py + vq * qy;
    body->vz = vp * pz + vq * qz;
    return GEO_OK;
}
