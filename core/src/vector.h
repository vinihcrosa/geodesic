/* Operations with vectors of three values. */
#ifndef GEODESIC_SRC_VECTOR_H
#define GEODESIC_SRC_VECTOR_H

#include <math.h>

static inline double dot(const double a[3], const double b[3]) {
    return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

static inline double length(const double a[3]) { return sqrt(dot(a, a)); }

static inline void cross(const double a[3], const double b[3], double result[3]) {
    result[0] = a[1] * b[2] - a[2] * b[1];
    result[1] = a[2] * b[0] - a[0] * b[2];
    result[2] = a[0] * b[1] - a[1] * b[0];
}

#endif
