/* Random numbers for test cases, the same on every computer. */
#ifndef GEODESIC_TESTS_RANDOM_H
#define GEODESIC_TESTS_RANDOM_H

#include <stdint.h>

/* xorshift64* */
static inline double random_unit(uint64_t *state) {
    *state ^= *state >> 12;
    *state ^= *state << 25;
    *state ^= *state >> 27;
    return (double)((*state * UINT64_C(2685821657736338717)) >> 11) / 9007199254740992.0;
}

static inline double random_between(uint64_t *state, double low, double high) {
    return low + (high - low) * random_unit(state);
}

#endif
