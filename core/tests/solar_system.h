/* Reads the solar system imported from JPL by tools/data/solar_system.py. */
#ifndef GEODESIC_TESTS_SOLAR_SYSTEM_H
#define GEODESIC_TESTS_SOLAR_SYSTEM_H

#include "check.h"
#include "geodesic/geodesic.h"

#include <stdbool.h>
#include <string.h>

#define MAX_BODIES 64
#define NAME_LENGTH 32

/* The identifier of each body is its position in this list plus one. The Sun is the first. */
typedef struct {
    geo_simulation *simulation;
    int32_t count;
    char names[MAX_BODIES][NAME_LENGTH];
    int32_t parents[MAX_BODIES]; /* identifier of the body that it orbits, or zero */
} solar_system;

static inline FILE *open_reference(const char *name) {
    char path[512];
    CHECK(snprintf(path, sizeof path, "%s/%s", REFERENCE_DIRECTORY, name) < (int)sizeof path);
    FILE *file = fopen(path, "r");
    CHECK(file != NULL);
    return file;
}

/* Reads the next line that is not a comment. */
static inline int read_line(FILE *file, char *line, int size) {
    while (fgets(line, size, file)) {
        if (line[0] != '#') {
            return 1;
        }
    }
    return 0;
}

static inline int32_t find_body(const solar_system *system, const char *name) {
    for (int32_t i = 0; i < system->count; ++i) {
        if (strcmp(system->names[i], name) == 0) {
            return i + 1;
        }
    }
    return 0;
}

/* Loads the initial state, with the flattening of the planets or with spheres only. */
static inline void load_solar_system(solar_system *system, bool flattened) {
    char line[1024];
    FILE *file = open_reference("solar-system.txt");
    system->simulation = geo_create();
    system->count = 0;
    while (read_line(file, line, sizeof line)) {
        geo_body b;
        geo_shape shape;
        double *pole = shape.pole;
        char parent[NAME_LENGTH];
        CHECK(system->count < MAX_BODIES);
        CHECK(sscanf(line, "%31s %31s %lf %lf %lf %lf %lf %lf %lf %lf %lf %lf %lf %lf %lf %lf",
                     system->names[system->count], parent, &b.mass, &b.radius, &b.x, &b.y, &b.z,
                     &b.vx, &b.vy, &b.vz, &shape.radius, &shape.j2, &shape.j4, &pole[0], &pole[1],
                     &pole[2]) == 16);
        system->parents[system->count] = find_body(system, parent);
        ++system->count;
        CHECK(geo_add(system->simulation, GEO_MASSIVE, &b) == system->count);
        if (flattened && shape.radius > 0.0) {
            CHECK(geo_set_shape(system->simulation, system->count, &shape) == GEO_OK);
        }
    }
    CHECK(fclose(file) == 0);
}

/* Position of a body relative to another one. */
static inline void relative_position(const solar_system *system, int32_t id, int32_t center,
                                     double position[3]) {
    geo_body b;
    geo_body c;
    CHECK(geo_get(system->simulation, id, &b) == GEO_OK);
    CHECK(geo_get(system->simulation, center, &c) == GEO_OK);
    position[0] = b.x - c.x;
    position[1] = b.y - c.y;
    position[2] = b.z - c.z;
}

static inline double length(const double v[3]) {
    return sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2]);
}

#endif
