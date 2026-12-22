/* The only place where the core requests memory. */
#ifndef GEODESIC_SRC_MEMORY_H
#define GEODESIC_SRC_MEMORY_H

#include <stdbool.h>
#include <stdint.h>
#include <stdlib.h>

/* Resizes an array and leaves it unchanged if there is no memory. */
static inline bool resize_array(void **array, size_t count, size_t size) {
    void *moved = realloc(*array, count * size);
    if (moved) {
        *array = moved;
    }
    return moved != NULL;
}

static inline bool resize_doubles(double **array, size_t count) {
    return resize_array((void **)array, count, sizeof(double));
}

static inline int32_t grown_capacity(int32_t capacity, int32_t needed) {
    const int32_t doubled = capacity < 16              ? 16
                            : capacity > INT32_MAX / 2 ? INT32_MAX
                                                       : 2 * capacity;
    return doubled > needed ? doubled : needed;
}

#endif
