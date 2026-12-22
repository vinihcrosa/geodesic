/*
 * Orbits around a black hole against general relativity. The expected values come from
 * tools/reference/geodesic_reference.py, which integrates geodesics and shares nothing with the
 * core. The output has the numbers of docs/physics.md.
 */
#include <string.h>

#include "../src/hole.h"
#include "check.h"
#include "geodesic/geodesic.h"

#define MASS 4.3e6
#define C GEO_SPEED_OF_LIGHT

static double rs; /* radius of the horizon, the unit of length of the reference */

static geo_simulation *create_hole(void) {
    geo_simulation *s = geo_create();
    const int32_t id = geo_add(s, GEO_MASSIVE, &(geo_body){.mass = MASS});
    const geo_matter matter = {.material = GEO_BLACK_HOLE};
    CHECK(geo_set_matter(s, id, 1, &matter) == GEO_OK);
    return s;
}

/*
 * Adds a body with the energy and the angular momentum of a geodesic, in units of m c^2 and
 * m c rs. The clock of the model is not the one of general relativity: for a body with energy E,
 * every speed is E times the real one.
 */
static int32_t add_body(geo_simulation *s, geo_kind kind, double energy, double momentum, double r,
                        bool inward) {
    const double gap = 1.0 - 1.0 / r;
    const double square = energy * energy - gap * (1.0 + momentum * momentum / (r * r));
    const double falling = gap * sqrt(fmax(square, 0.0));
    const geo_body body = {
        .x = r * rs, .vx = (inward ? -falling : falling) * C, .vy = gap * momentum / r * C};
    const int32_t id = geo_add(s, kind, &body);
    CHECK(id > 0);
    return id;
}

/* Distance to the hole and angle from the start, in the plane of the orbit. */
static void read_place(geo_simulation *s, int32_t id, double *r, double *angle, double *approach) {
    geo_body b;
    CHECK(geo_get(s, id, &b) == GEO_OK);
    *r = hypot(b.x, b.y) / rs;
    *angle = atan2(b.y, b.x);
    *approach = b.x * b.vx + b.y * b.vy;
}

static FILE *open_reference(void) {
    FILE *file = fopen(REFERENCE_DIRECTORY "/schwarzschild.txt", "r");
    CHECK(file);
    return file;
}

/* ------------------------------------------------------------- pericenter */

/* Goes back to the moment when the body stopped falling, between `low` and `high`. */
static double find_turn(geo_simulation *low, double high, int32_t id) {
    geo_simulation *trial = geo_create();
    double r;
    double angle;
    double approach;
    while (high - geo_time(low) > 1e-13 * high) {
        const double middle = 0.5 * (geo_time(low) + high);
        if (middle <= geo_time(low) || middle >= high) {
            break;
        }
        CHECK(geo_copy(trial, low) == GEO_OK);
        CHECK(geo_advance(trial, middle, 0) == GEO_OK);
        read_place(trial, id, &r, &angle, &approach);
        if (approach < 0.0) {
            CHECK(geo_copy(low, trial) == GEO_OK);
        } else {
            high = middle;
        }
    }
    geo_destroy(trial);
    return high;
}

/* The advance of the pericenter and the time between two of them, for four turns. */
static void test_pericenter(void) {
    FILE *file = open_reference();
    char line[512];
    int32_t orbits = 0;
    printf("closest, farthest, advance in degrees, relative errors of the advance and of the time "
           "(small body, massive body), time between pericenters compared with the real one\n");
    while (fgets(line, sizeof line, file)) {
        double near;
        double far;
        double energy;
        double momentum;
        double advance;
        double time;
        if (sscanf(line, "orbit %lf %lf %lf %lf %lf %lf", &near, &far, &energy, &momentum, &advance,
                   &time) != 6) {
            continue;
        }
        ++orbits;
        /* The clock of the model is slower in the same proportion for the whole orbit. */
        const double period = time / energy * rs / C;
        double errors[2][2] = {{0.0, 0.0}, {0.0, 0.0}};
        for (int32_t kind = 0; kind < GEO_KIND_COUNT; ++kind) {
            geo_simulation *s = create_hole();
            geo_simulation *before = geo_create();
            const int32_t id = add_body(s, (geo_kind)kind, energy, momentum, far, true);
            const double step = period / 4000.0;
            double r;
            double angle;
            double approach;
            double turned = 0.0;
            double last_angle = 0.0;
            double previous[2] = {0.0, 0.0};
            int32_t found = 0;
            bool falling = false;
            for (int32_t i = 1; found < 5; ++i) {
                CHECK(i < 24000);
                CHECK(geo_copy(before, s) == GEO_OK);
                CHECK(geo_advance(s, i * step, 0) == GEO_OK);
                read_place(s, id, &r, &angle, &approach);
                if (falling && approach >= 0.0) {
                    const double moment = find_turn(before, i * step, id);
                    double place;
                    double rest;
                    read_place(before, id, &r, &place, &rest);
                    CHECK_NEAR(r, near, 1e-5 * near);
                    const double total = turned + remainder(place - last_angle, 2.0 * GEO_PI);
                    if (found > 0) {
                        const double moved = total - previous[0] - 2.0 * GEO_PI;
                        errors[kind][0] = fmax(errors[kind][0], fabs(moved / advance - 1.0));
                        errors[kind][1] =
                            fmax(errors[kind][1], fabs((moment - previous[1]) / period - 1.0));
                    }
                    previous[0] = total;
                    previous[1] = moment;
                    ++found;
                }
                falling = approach < 0.0;
                turned += remainder(angle - last_angle, 2.0 * GEO_PI);
                last_angle = angle;
            }
            geo_destroy(before);
            geo_destroy(s);
        }
        printf("%6g %6g %10.4f   %.1e %.1e   %.1e %.1e   %+.3f%%\n", near, far,
               advance * 180.0 / GEO_PI, errors[GEO_SMALL][0], errors[GEO_MASSIVE][0],
               errors[GEO_SMALL][1], errors[GEO_MASSIVE][1], 100.0 * (1.0 / energy - 1.0));
        for (int32_t kind = 0; kind < GEO_KIND_COUNT; ++kind) {
            CHECK(errors[kind][0] < 1e-3); /* the criterion of the project */
            CHECK(errors[kind][0] < 1e-4);
            CHECK(errors[kind][1] < 1e-5);
        }
    }
    CHECK(orbits == 6);
    CHECK(fclose(file) == 0);
}

/* ------------------------------------------------------------------ paths */

/* Whole paths, at the times that the model gives to the points of the geodesic. */
static void test_paths(void) {
    FILE *file = open_reference();
    char line[512];
    char name[32] = "";
    geo_simulation *s[GEO_KIND_COUNT] = {NULL, NULL};
    int32_t ids[GEO_KIND_COUNT] = {0, 0};
    double energy = 0.0;
    double largest[GEO_KIND_COUNT] = {0.0, 0.0};
    double closest = 0.0;
    int32_t paths = 0;
    for (;;) {
        const bool more = fgets(line, sizeof line, file) != NULL;
        double momentum;
        double start;
        double angle;
        double distance;
        double time;
        int inward;
        char next[32];
        const bool path = more && sscanf(line, "path %31s %lf %lf %lf %d", next, &energy, &momentum,
                                         &start, &inward) == 5;
        if ((path || !more) && s[0]) {
            printf("%-14s closest %.3f, largest difference %.1e (small body), %.1e (massive)\n",
                   name, closest, largest[GEO_SMALL], largest[GEO_MASSIVE]);
            for (int32_t kind = 0; kind < GEO_KIND_COUNT; ++kind) {
                geo_destroy(s[kind]);
                s[kind] = NULL;
            }
        }
        if (!more) {
            break;
        }
        if (path) {
            ++paths;
            memcpy(name, next, sizeof name);
            /* The massive body has no mass either: it only tests the other integrator. */
            for (int32_t kind = 0; kind < GEO_KIND_COUNT; ++kind) {
                s[kind] = create_hole();
                ids[kind] = add_body(s[kind], (geo_kind)kind, energy, momentum, start, inward != 0);
                largest[kind] = 0.0;
            }
            closest = start;
        } else if (sscanf(line, "point %lf %lf %lf", &angle, &distance, &time) == 3) {
            CHECK(s[0]);
            closest = fmin(closest, distance);
            for (int32_t kind = 0; kind < GEO_KIND_COUNT; ++kind) {
                geo_body b;
                CHECK(geo_advance(s[kind], time / energy * rs / C, 0) == GEO_OK);
                CHECK(geo_get(s[kind], ids[kind], &b) == GEO_OK);
                const double difference =
                    hypot(b.x / rs - distance * cos(angle), b.y / rs - distance * sin(angle)) /
                    distance;
                largest[kind] = fmax(largest[kind], difference);
                CHECK(difference < 1e-3);
            }
        }
    }
    CHECK(paths == 7);
    CHECK(fclose(file) == 0);
}

/* --------------------------------------------------------- special orbits */

/* True if a body falls into the hole within some time, in turns of the last stable orbit. */
static bool falls(double r, double falling, double across, double turns) {
    geo_simulation *s = create_hole();
    const int32_t id =
        geo_add(s, GEO_SMALL, &(geo_body){.x = r * rs, .vx = -falling * C, .vy = across * C});
    const double turn = 2.0 * GEO_PI * sqrt(54.0) / 0.9428 * rs / C;
    bool fell = false;
    double distance;
    double angle;
    double approach;
    for (double t = 0.25; t < turns && !fell; t += 0.25) {
        CHECK(geo_advance(s, t * turn, 0) == GEO_OK);
        read_place(s, id, &distance, &angle, &approach);
        fell = distance < 1.5;
        if (distance > 2.0 * r) {
            break;
        }
    }
    geo_destroy(s);
    return fell;
}

/* The speed that keeps a body at the same distance, found by trying and not from a formula. */
static double find_circular_speed(double r) {
    double low = 0.0;
    double high = 1.0;
    for (int32_t i = 0; i < 48; ++i) {
        const double middle = 0.5 * (low + high);
        geo_simulation *s = create_hole();
        CHECK(geo_set_near_tolerance(s, 1e-13) == GEO_OK);
        const int32_t id = geo_add(s, GEO_SMALL, &(geo_body){.x = r * rs, .vy = middle * C});
        CHECK(geo_advance(s, 0.05 * r * rs / C, 0) == GEO_OK);
        double distance;
        double angle;
        double approach;
        read_place(s, id, &distance, &angle, &approach);
        if (approach < 0.0) {
            low = middle;
        } else {
            high = middle;
        }
        geo_destroy(s);
    }
    return 0.5 * (low + high);
}

/*
 * The innermost stable orbit: closer than it, a circular orbit that is touched very slightly falls
 * into the hole.
 */
static void test_stable_orbit(void) {
    double low = 2.5;
    double high = 3.5;
    while (high - low > 1e-4) {
        const double middle = 0.5 * (low + high);
        if (falls(middle, 1e-6, find_circular_speed(middle), 300.0)) {
            low = middle;
        } else {
            high = middle;
        }
    }
    const double found = 0.5 * (low + high);
    printf("innermost stable orbit: %.5f horizon radii, expected 3\n", found);
    CHECK_NEAR(found, 3.0, 3e-3);
}

/*
 * The marginally bound orbit: a body that comes almost from rest, from very far away, either
 * returns or falls. The closest distance from which one can return is this orbit.
 */
static void test_bound_orbit(void) {
    const double start = 30.0;
    double low = 1.5;
    double high = 2.5;
    double closest = 0.0;
    const double gap = 1.0 - 1.0 / start;
    for (int32_t i = 0; i < 40; ++i) {
        const double momentum = 0.5 * (low + high);
        const double square = 1.0 - gap * (1.0 + momentum * momentum / (start * start));
        geo_simulation *s = create_hole();
        const int32_t id = geo_add(s, GEO_SMALL,
                                   &(geo_body){.x = start * rs,
                                               .vx = -gap * sqrt(square) * C,
                                               .vy = gap * momentum / start * C});
        double distance = start;
        double least = start;
        double angle;
        double approach;
        for (double t = 1.0; distance > 1.5 && distance < 1.01 * start; t += 0.5) {
            CHECK(geo_advance(s, t * rs / C, 0) == GEO_OK);
            read_place(s, id, &distance, &angle, &approach);
            least = fmin(least, distance);
        }
        if (distance <= 1.5) {
            low = momentum;
        } else {
            high = momentum;
            closest = least;
        }
        geo_destroy(s);
    }
    printf("marginally bound orbit: %.5f horizon radii, expected 2; momentum %.6f, expected 2\n",
           closest, high);
    CHECK_NEAR(closest, 2.0, 2e-3);
    CHECK_NEAR(high, 2.0, 2e-3);
}

/* -------------------------------------------------------------- frequency */

/* What the model does not reproduce: how long a turn takes. The error is known and exact. */
static void test_frequency(void) {
    const double distances[] = {3.0, 4.0, 6.0, 10.0, 20.0, 50.0, 100.0, 1000.0};
    printf("distance, frequency of circular orbits compared with the real one, expected\n");
    for (int32_t k = 0; k < 8; ++k) {
        const double r = distances[k];
        const double momentum = r / sqrt(2.0 * r - 3.0);
        const double energy = (1.0 - 1.0 / r) / sqrt(1.0 - 1.5 / r);
        geo_simulation *s = create_hole();
        const int32_t id = add_body(s, GEO_SMALL, 0.0, momentum, r, false);
        /* A quarter of a turn of the model, then the angle that is missing. */
        const double real = sqrt(1.0 / (2.0 * r * r * r)); /* Kepler, also in general relativity */
        const double moment = 0.5 * GEO_PI / (real * energy);
        CHECK(geo_advance(s, moment * rs / C, 0) == GEO_OK);
        double distance;
        double angle;
        double approach;
        read_place(s, id, &distance, &angle, &approach);
        const double ratio = angle / moment / real;
        printf("%5g  %+.4f%%  %+.4f%%\n", r, 100.0 * (ratio - 1.0), 100.0 * (energy - 1.0));
        CHECK_NEAR(ratio, energy, 1e-7);
        geo_destroy(s);
    }
}

int main(void) {
    rs = horizon_radius(MASS);
    test_pericenter();
    test_paths();
    test_stable_orbit();
    test_bound_orbit();
    test_frequency();
    return 0;
}
