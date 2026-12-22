#include "tide.h"

#include "vector.h"

#include <math.h>
#include <stdlib.h>

double geo_tidal_distance(double attractor_mass, const geo_body *body, geo_material material) {
    if (!body || material == GEO_BLACK_HOLE || !(body->radius >= TIDE_SOLID) ||
        !(body->mass > 0.0) || !(attractor_mass > 0.0)) {
        return 0.0;
    }
    return body->radius * cbrt(attractor_mass / body->mass);
}

/*
 * Distance from the center that contains a part of the mass, compared with the radius, for a ball
 * of gas whose pressure grows with the square of the density: its density is sin(pi x) / (pi x),
 * between the ones of a planet and of a star.
 */
static double radius_of(double part) {
    double low = 0.0;
    double high = 1.0;
    for (int32_t i = 0; i < 40; ++i) {
        const double x = 0.5 * (low + high);
        const double inside = (sin(GEO_PI * x) - GEO_PI * x * cos(GEO_PI * x)) / GEO_PI;
        low = inside < part ? x : low;
        high = inside < part ? high : x;
    }
    return 0.5 * (low + high);
}

typedef struct {
    double x[3];
    double height; /* along the direction away from the tide */
} place;

static int compare(const void *a, const void *b) {
    const double p = ((const place *)a)->height;
    const double q = ((const place *)b)->height;
    return (p > q) - (p < q);
}

bool divide_body(const impact_body *whole, const double away[3], int32_t count, geo_body *parts) {
    place *places = malloc((size_t)count * sizeof(place));
    if (!places) {
        return false;
    }
    /* Points that fill a volume evenly without a pattern: multiples of the powers of 1 / g, where
     * g^4 = g + 1. */
    const double step[3] = {0.8191725133961645, 0.6710436067037893, 0.5497004779019703};
    double mean[3] = {0.0, 0.0, 0.0};
    for (int32_t i = 0; i < count; ++i) {
        double u[3];
        for (int32_t k = 0; k < 3; ++k) {
            u[k] = fmod(0.5 + (i + 1) * step[k], 1.0);
        }
        const double r = whole->radius * radius_of(u[0]);
        const double z = 2.0 * u[1] - 1.0;
        const double across = sqrt(1.0 - z * z);
        places[i].x[0] = r * across * cos(2.0 * GEO_PI * u[2]);
        places[i].x[1] = r * across * sin(2.0 * GEO_PI * u[2]);
        places[i].x[2] = r * z;
        for (int32_t k = 0; k < 3; ++k) {
            mean[k] += places[i].x[k] / count;
        }
    }
    for (int32_t i = 0; i < count; ++i) {
        for (int32_t k = 0; k < 3; ++k) {
            places[i].x[k] -= mean[k];
        }
        places[i].height = dot(places[i].x, away);
    }
    qsort(places, (size_t)count, sizeof(place), compare);
    const double *x = whole->position;
    const double *v = whole->velocity;
    for (int32_t i = 0; i < count; ++i) {
        const double *p = places[i].x;
        parts[i] = (geo_body){
            x[0] + p[0], x[1] + p[1], x[2] + p[2],         v[0],
            v[1],        v[2],        whole->mass / count, whole->radius / cbrt((double)count)};
    }
    free(places);
    return true;
}
