/*
 * Public interface of the Geodesic physics core.
 *
 * Units: astronomical unit (AU), day and solar mass. See docs/physics.md.
 * The core knows nothing about JavaScript, the browser or rendering.
 *
 * There is no global state: simulations are independent and may be used from different threads.
 * Functions that can fail return a geo_status. After an error the bodies are unchanged.
 */
#ifndef GEODESIC_GEODESIC_H
#define GEODESIC_GEODESIC_H

#include <stdint.h>

#if defined(__EMSCRIPTEN__)
#define GEO_API __attribute__((used, visibility("default")))
#else
#define GEO_API
#endif

#ifdef __cplusplus
extern "C" {
#endif

/* Version of this interface. It changes when an exported function changes. */
#define GEO_INTERFACE_VERSION 2

/* ---------------------------------------------------- units and constants */

/*
 * Gravitational constant in AU^3 / (solar mass * day^2): the square of the
 * Gaussian gravitational constant, k = 0.01720209895.
 */
#define GEO_G 2.9591220828559115e-4

/* Speed of light in AU per day: 299792.458 km/s, with 149597870.7 km in one AU. */
#define GEO_SPEED_OF_LIGHT 173.1446326742403

/* Exact by definition (IAU 2012, resolution B2). */
#define GEO_KILOMETERS_PER_AU 149597870.7
#define GEO_SECONDS_PER_DAY 86400.0

/* ----------------------------------------------------------------- types */

typedef enum {
    GEO_OK = 0,
    /* A value is not finite, is out of range or makes no sense. */
    GEO_ERROR_INVALID_ARGUMENT = -1,
    GEO_ERROR_OUT_OF_MEMORY = -2,
    /* No body has this identifier. */
    GEO_ERROR_NOT_FOUND = -3,
    /* The simulation already has the maximum number of bodies. */
    GEO_ERROR_TOO_MANY_BODIES = -4,
} geo_status;

typedef enum {
    /* Attracts every body: stars, planets, moons. */
    GEO_MASSIVE = 0,
    /* Is attracted by massive bodies, but attracts nothing: asteroids, fragments. */
    GEO_SMALL = 1,
} geo_kind;

#define GEO_KIND_COUNT 2
#define GEO_MAX_MASSIVE 1000
#define GEO_MAX_SMALL 1000000

/* Largest accepted size of a position, velocity, mass or radius. */
#define GEO_MAX_VALUE 1e15

/* Values stored for each body. Each one has its own array, see geo_field. */
typedef enum {
    GEO_X = 0,
    GEO_Y,
    GEO_Z,
    GEO_VX,
    GEO_VY,
    GEO_VZ,
    GEO_MASS,
    GEO_RADIUS,
} geo_field_index;

#define GEO_FIELD_COUNT 8

typedef struct {
    double x, y, z;    /* AU */
    double vx, vy, vz; /* AU / day */
    double mass;       /* solar masses */
    double radius;     /* AU */
} geo_body;

typedef struct {
    double mass;
    double momentum[3];         /* solar mass * AU / day */
    double angular_momentum[3]; /* solar mass * AU^2 / day, around the origin */
    double kinetic_energy;      /* solar mass * AU^2 / day^2 */
    double potential_energy;
} geo_totals;

typedef struct geo_simulation geo_simulation;

/* ------------------------------------------------------------ simulations */

GEO_API int32_t geo_interface_version(void);

/* Creates an empty simulation at time zero. Returns NULL without memory. */
GEO_API geo_simulation *geo_create(void);
GEO_API void geo_destroy(geo_simulation *simulation);

/* Simulated time, in days. */
GEO_API double geo_time(const geo_simulation *simulation);

/* ----------------------------------------------------------------- bodies */

/*
 * Adds one body and returns its identifier, which is positive, or an error.
 * Identifiers never change and are never used again in the same simulation.
 * Two massive bodies cannot have exactly the same position.
 */
GEO_API int32_t geo_add(geo_simulation *simulation, geo_kind kind, const geo_body *body);

/*
 * Adds all the given bodies, or none if there is an error. Identifiers are consecutive.
 * Returns the first one.
 */
GEO_API int32_t geo_add_many(geo_simulation *simulation, geo_kind kind, int32_t count,
                             const geo_body *bodies);

/* Replaces every value of a body. */
GEO_API geo_status geo_set(geo_simulation *simulation, int32_t id, const geo_body *body);
GEO_API geo_status geo_get(geo_simulation *simulation, int32_t id, geo_body *body);
GEO_API geo_status geo_remove(geo_simulation *simulation, int32_t id);

/* Number of bodies of one kind, or an error. */
GEO_API int32_t geo_count(const geo_simulation *simulation, geo_kind kind);

/*
 * Arrays with one value for each body of a kind, all in the same order. Removing a body moves
 * the last one to its place. Pointers are valid until the simulation is used again. They return
 * NULL for an invalid argument, and may return NULL when there are no bodies.
 */
GEO_API const double *geo_field(geo_simulation *simulation, geo_kind kind, geo_field_index field);
GEO_API const int32_t *geo_ids(const geo_simulation *simulation, geo_kind kind);

/*
 * Counts every change made to the list or the values of the bodies from outside. While it stays
 * the same, the order of the arrays stays the same too.
 */
GEO_API uint32_t geo_revision(const geo_simulation *simulation);

/*
 * Totals of the bodies of one kind. The potential energy of the massive bodies is that of each
 * pair, counted once. That of small bodies is their energy in the field of the massive ones.
 * Without external forces, every total of the massive bodies is constant.
 */
GEO_API geo_status geo_calculate_totals(geo_simulation *simulation, geo_kind kind,
                                        geo_totals *totals);

/* ----------------------------------------------------------------- orbits */

/*
 * Period, in days, of an elliptical orbit with the given semi-major axis (AU)
 * around the given total mass (solar masses), from Kepler's third law.
 * Returns NaN unless both arguments are positive and finite.
 */
GEO_API double geo_orbital_period(double semi_major_axis, double mass);

#ifdef __cplusplus
}
#endif

#endif
