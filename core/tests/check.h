/* Minimal assertions for native tests. They stay active in release builds. */
#ifndef GEODESIC_TESTS_CHECK_H
#define GEODESIC_TESTS_CHECK_H

#include <math.h>
#include <stdio.h>
#include <stdlib.h>

#define CHECK(condition)                                                                           \
    do {                                                                                           \
        if (!(condition)) {                                                                        \
            fprintf(stderr, "%s:%d: check failed: %s\n", __FILE__, __LINE__, #condition);          \
            exit(1);                                                                               \
        }                                                                                          \
    } while (0)

#define CHECK_NEAR(actual, expected, tolerance)                                                    \
    do {                                                                                           \
        const double check_a = (actual);                                                           \
        const double check_e = (expected);                                                         \
        if (!(fabs(check_a - check_e) <= (tolerance))) {                                           \
            fprintf(stderr, "%s:%d: %s = %.17g, expected %.17g +/- %g\n", __FILE__, __LINE__,      \
                    #actual, check_a, check_e, (double)(tolerance));                               \
            exit(1);                                                                               \
        }                                                                                          \
    } while (0)

#endif
