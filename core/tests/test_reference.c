/*
 * Compares the core with results produced outside this project. Each case is a separate test, so
 * that they can run at the same time. The files say how they were generated.
 *
 *   test_reference <case>
 */
#include "simulation.h"
#include "solar_system.h"

#define CENTURY 36525.0

/* Keeps the Sun, the planets and Pluto, which orbit the Sun. */
static void remove_moons(solar_system *system) {
    for (int32_t i = 0; i < system->count; ++i) {
        if (system->parents[i] > 1) {
            CHECK(geo_remove(system->simulation, i + 1) == GEO_OK);
        }
    }
}

/* ------------------------------------------------------- JPL Horizons */

/*
 * Planets must be within 1e-5 AU after one year. After 30 days, each moon must be closer to its
 * published place than 1% of the size of its orbit.
 */
static void compare_with_horizons(double last_day) {
    solar_system system;
    load_solar_system(&system, true);
    double published[MAX_BODIES][3] = {{0}}; /* on the last day that was read */
    double difference[MAX_BODIES][3] = {{0}};
    FILE *file = open_reference("horizons.txt");
    char line[512];
    double largest = 0.0;
    double largest_moon = 0.0;
    int planets = 0;
    int moons = 0;
    printf("largest differences with JPL Horizons, in AU:\n");
    while (read_line(file, line, sizeof line)) {
        double day;
        double expected[3];
        double found[3];
        char name[NAME_LENGTH];
        CHECK(sscanf(line, "%lf %31s %lf %lf %lf", &day, name, &expected[0], &expected[1],
                     &expected[2]) == 5);
        if (day > last_day) {
            continue;
        }
        CHECK(geo_advance(system.simulation, day, 0) == GEO_OK);
        const int32_t id = find_body(&system, name);
        CHECK(id > 0);
        relative_position(&system, id, 1, found);
        const int32_t parent = system.parents[id - 1];
        double moved[3];
        double distance[3];
        for (int c = 0; c < 3; ++c) {
            published[id - 1][c] = expected[c];
            difference[id - 1][c] = found[c] - expected[c];
            /* Relative to the planet that a moon orbits. The Sun is always at zero. */
            moved[c] = difference[id - 1][c] - difference[parent - 1][c];
            distance[c] = expected[c] - published[parent - 1][c];
        }
        const double error = length(difference[id - 1]);
        const double relative = length(moved) / length(distance);
        printf("  day %4.0f %-10s %.1e AU, %.4f%% of its orbit\n", day, name, error,
               100.0 * relative);
        if (parent != 1 && day == 30.0) {
            largest_moon = fmax(largest_moon, relative);
            ++moons;
        }
        if (parent == 1 && day == 365.0) {
            largest = fmax(largest, error);
            ++planets;
        }
    }
    CHECK(fclose(file) == 0);
    printf("Horizons, planets after one year: largest difference %.1e AU\n", largest);
    printf("Horizons, moons after 30 days: largest difference %.3f%% of the orbit\n",
           100.0 * largest_moon);
    CHECK(planets == 9);
    CHECK(moons == 19);
    CHECK(largest_moon < 0.01);
    CHECK(largest < 1e-5);
    geo_destroy(system.simulation);
}

/* ------------------------------------------------------------ REBOUND */

/* REBOUND treats every body as a point, so planets are not flattened in these comparisons. */
static void compare_with_rebound(const char *wanted_case, double last_day, const double limits[2]) {
    solar_system system;
    load_solar_system(&system, false);
    if (strcmp(wanted_case, "planets") == 0) {
        remove_moons(&system);
    }
    FILE *file = open_reference("rebound.txt");
    char line[512];
    char worst_name[NAME_LENGTH] = "";
    double previous_day = 0.0;
    double largest = 0.0;
    int moment = -1;
    int compared = 0;
    while (read_line(file, line, sizeof line)) {
        double day;
        geo_body expected;
        geo_body found;
        char name[NAME_LENGTH];
        char found_case[NAME_LENGTH];
        CHECK(sscanf(line, "%31s %lf %31s %lf %lf %lf", found_case, &day, name, &expected.x,
                     &expected.y, &expected.z) == 6);
        if (strcmp(found_case, wanted_case) != 0 || day > last_day) {
            continue;
        }
        if (day != previous_day) {
            previous_day = day;
            largest = 0.0;
            ++moment;
            CHECK(geo_advance(system.simulation, day, 0) == GEO_OK);
        }
        CHECK(geo_get(system.simulation, find_body(&system, name), &found) == GEO_OK);
        const double difference[3] = {found.x - expected.x, found.y - expected.y,
                                      found.z - expected.z};
        if (length(difference) > largest) {
            largest = length(difference);
            memcpy(worst_name, name, sizeof name);
        }
        CHECK(moment >= 0 && moment < 2 && largest < limits[moment]);
        ++compared;
        if (compared % geo_count(system.simulation, GEO_MASSIVE) == 0) {
            printf("REBOUND, %s, %.0f days: largest difference %.1e AU (%s)\n", wanted_case, day,
                   largest, worst_name);
        }
    }
    CHECK(fclose(file) == 0);
    CHECK(moment >= 0);
    geo_destroy(system.simulation);
}

/* Small bodies use leapfrog here and IAS15 in REBOUND, so the comparison measures leapfrog. */
static void compare_asteroids(void) {
    solar_system system;
    load_solar_system(&system, false);
    remove_moons(&system);
    FILE *file = open_reference("rebound-asteroids.txt");
    char line[512];
    char names[MAX_BODIES][NAME_LENGTH];
    int32_t ids[MAX_BODIES];
    int count = 0;
    double belt = 0.0;
    int compared = 0;
    while (read_line(file, line, sizeof line)) {
        double day;
        char name[NAME_LENGTH];
        geo_body b = {0};
        CHECK(sscanf(line, "%lf %31s %lf %lf %lf %lf %lf %lf", &day, name, &b.x, &b.y, &b.z, &b.vx,
                     &b.vy, &b.vz) == 8);
        if (day == 0.0) {
            memcpy(names[count], name, sizeof name);
            ids[count] = geo_add(system.simulation, GEO_SMALL, &b);
            CHECK(ids[count] > 0);
            ++count;
            continue;
        }
        CHECK(count > 0);
        CHECK(geo_advance(system.simulation, day, 0) == GEO_OK);
        const int index = compared % count;
        CHECK(strcmp(names[index], name) == 0);
        geo_body found;
        CHECK(geo_get(system.simulation, ids[index], &found) == GEO_OK);
        const double difference[3] = {found.x - b.x, found.y - b.y, found.z - b.z};
        const double error = length(difference);
        if (strncmp(name, "belt", 4) == 0) {
            belt = fmax(belt, error);
            if (strcmp(names[index + 1], "jupiter-0.01") == 0) {
                printf("REBOUND, %.0f days, asteroids: largest difference %.1e AU\n", day, belt);
                CHECK(belt < (day < 1000.0 ? 5e-5 : 1e-3));
            }
        } else {
            printf("REBOUND, %.0f days, %s: difference %.1e AU\n", day, name, error);
            /* Shortly after the encounter. Later, it multiplies every small difference. */
            CHECK(day > 1000.0 || error < 1e-3);
        }
        ++compared;
    }
    CHECK(fclose(file) == 0);
    CHECK(compared == 2 * count);
    geo_destroy(system.simulation);
}

/* -------------------------------------------------------------- energy */

static void conserve_energy(void) {
    solar_system system;
    load_solar_system(&system, true);
    geo_totals t;
    CHECK(geo_calculate_totals(system.simulation, GEO_MASSIVE, &t) == GEO_OK);
    const double start = t.kinetic_energy + t.potential_energy;
    const double turning = length(t.angular_momentum);
    double largest = 0.0;
    for (int i = 1; i <= 100; ++i) {
        CHECK(geo_advance(system.simulation, 0.01 * i * CENTURY, 0) == GEO_OK);
        CHECK(geo_calculate_totals(system.simulation, GEO_MASSIVE, &t) == GEO_OK);
        largest = fmax(largest, fabs((t.kinetic_energy + t.potential_energy) / start - 1.0));
    }
    printf("Sun, flattened planets, Pluto and 19 moons, 100 years: energy error %.1e, %.0f steps\n",
           largest, geo_massive_steps(system.simulation));
    /* Planets have a fixed axis, so they do not return what they take from the orbits. */
    printf("angular momentum of the orbits: changed by %.1e\n",
           fabs(length(t.angular_momentum) / turning - 1.0));
    CHECK(largest < 1e-10);
    CHECK(length(t.momentum) < 1e-15);
    geo_destroy(system.simulation);
}

int main(int argc, char **argv) {
    CHECK(argc == 2);
    const char *name = argv[1];
    if (strcmp(name, "horizons") == 0) {
        compare_with_horizons(365.0);
    } else if (strcmp(name, "planets") == 0) {
        compare_with_rebound("planets", 10 * CENTURY, (double[]){1e-10, 1e-8});
    } else if (strcmp(name, "complete") == 0) {
        compare_with_rebound("complete", 365.0, (double[]){1e-10, 1e-8});
    } else if (strcmp(name, "asteroids") == 0) {
        compare_asteroids();
    } else if (strcmp(name, "horizons-decade") == 0) {
        compare_with_horizons(3652.0);
    } else if (strcmp(name, "complete-decade") == 0) {
        compare_with_rebound("complete", 3652.0, (double[]){1e-10, 1e-8});
    } else if (strcmp(name, "complete-energy") == 0) {
        conserve_energy();
    } else {
        fprintf(stderr, "unknown case: %s\n", name);
        return 2;
    }
    return 0;
}
