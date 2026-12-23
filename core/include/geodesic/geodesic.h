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
#define GEO_INTERFACE_VERSION 18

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

#define GEO_PI 3.14159265358979323846

/* ----------------------------------------------------------------- types */

typedef enum {
    /* The time limit of geo_advance was not reached, because of its limit of work. */
    GEO_INCOMPLETE = 1,
    GEO_OK = 0,
    /* A value is not finite, is out of range or makes no sense. */
    GEO_ERROR_INVALID_ARGUMENT = -1,
    GEO_ERROR_OUT_OF_MEMORY = -2,
    /* No body has this identifier. */
    GEO_ERROR_NOT_FOUND = -3,
    /* The simulation already has the maximum number of bodies. */
    GEO_ERROR_TOO_MANY_BODIES = -4,
    /* The motion needs steps below the minimum, usually because two massive bodies collided. */
    GEO_ERROR_STEP_TOO_SMALL = -5,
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

/*
 * What only matters for collisions. The application can draw bodies larger than they are, and
 * they should collide when they are seen to touch: the radius used for that is
 * seen_scale * radius ^ seen_power, or the real one when seen_scale is zero.
 *
 * Some pairs always collide with their real radii, because they are drawn at other distances or
 * thousands of times larger:
 *
 * - a body and its center, and two bodies with the same center;
 * - two native bodies, if one of them is small;
 * - two small bodies, if the user added none of them.
 *
 * Two fragments never touch. The gas of a torn body only touches massive ones.
 */
typedef struct {
    double seen_scale;
    double seen_power;
    int32_t center; /* identifier of the planet that a moon or a fragment belongs to, or zero */
    int32_t origin; /* a geo_origin */
} geo_traits;

/* Where a body comes from. */
typedef enum {
    GEO_ADDED = 0,    /* the user added or changed it */
    GEO_NATIVE = 1,   /* it belongs to the original system */
    GEO_FRAGMENT = 2, /* an impact threw it. The oldest ones disappear when there are too many. */
    GEO_STREAM = 3,   /* a part of a body that the tide of another one tore apart. The same. */
} geo_origin;

/* What a body is made of. It decides how it breaks, bounces or absorbs another one. */
typedef enum {
    GEO_ROCK = 0,
    GEO_CARBON = 1, /* dark rock with many holes, as in most asteroids */
    GEO_METAL = 2,
    GEO_ICE = 3,
    GEO_GAS = 4,
    GEO_PLASMA = 5, /* stars */
    /*
     * A black hole that does not rotate. Only massive bodies can be one. Its radius is always the
     * one of its horizon, from its mass, and it is never flattened. Other bodies move around it
     * with the force of Tejeda and Rosswog, see "Black hole" in docs/physics.md.
     */
    GEO_BLACK_HOLE = 6,
} geo_material;

#define GEO_MATERIAL_COUNT 7

/* What matters in an impact, besides mass and radius. It does not change the trajectories. */
typedef struct {
    /* Angular momentum of the rotation, in solar mass * AU^2 / day. */
    double spin[3];
    geo_material material;
} geo_matter;

/*
 * Flattening of a massive body that rotates. It changes the attraction between that body and the
 * other massive ones: the terms J2 and J4 of its gravity field, with the usual sign, so J2 is
 * positive for a flattened body. The pole keeps its direction for ever. Its length is ignored.
 */
typedef struct {
    double radius; /* AU, the one that the values of j2 and j4 refer to */
    double j2;
    double j4;
    double pole[3];
} geo_shape;

typedef struct {
    double mass;
    double momentum[3];         /* solar mass * AU / day */
    double angular_momentum[3]; /* solar mass * AU^2 / day, around the origin */
    double kinetic_energy;      /* solar mass * AU^2 / day^2 */
    double potential_energy;
} geo_totals;

/*
 * Extra acceleration of the massive bodies, which can depend on time and velocity. It must be
 * added to the values already present. Vectors hold every x, then every y, then every z.
 */
typedef void (*geo_force)(void *context, double time, int32_t count, const double *mass,
                          const double *position, const double *velocity, double *acceleration);

typedef struct geo_simulation geo_simulation;

typedef enum {
    /* Bodies pass through each other. */
    GEO_IGNORE_COLLISIONS = 0,
    /* The same, but every contact is reported. */
    GEO_REPORT_COLLISIONS = 1,
    /* Bodies merge or bounce, and the result is reported. */
    GEO_RESOLVE_COLLISIONS = 2,
} geo_collision_mode;

typedef enum {
    /* They pass through each other, see GEO_REPORT_COLLISIONS. */
    GEO_PASSED = 0,
    /* One body stays. */
    GEO_MERGED = 1,
    /* Both separate, with less energy. */
    GEO_BOUNCED = 2,
    /* The same, when one passes over the side of the other one. The smaller one can lose mass. */
    GEO_GRAZED = 3,
    /* One body stays, with less mass than the heavier one had. */
    GEO_ERODED = 4,
    /* The same, with less than half of the mass of both. */
    GEO_SHATTERED = 5,
    /* The second body fell into a black hole, which receives its mass, momentum and rotation. */
    GEO_CAPTURED = 6,
    /*
     * The bodies did not touch: the tide of the first one tore the second one apart, and all of it
     * is now in the pieces. A simulation that only reports says that it would happen, and `source`
     * is the body that it would happen to.
     */
    GEO_TORN = 7,
    /*
     * The second body was gas of a stream that came back, and is now in the disk of the first one,
     * a black hole. Its mass belongs to the body of the hole from here on, see geo_disk.
     */
    GEO_SETTLED = 8,
} geo_outcome;

/*
 * Two bodies that started to touch. The first one is massive if one of them is or, if the outcome
 * is known, it is the heavier one, which always stays. A black hole goes before any other body.
 * Every value is from the moment before.
 */
typedef struct {
    double time;
    double position[3]; /* where the surfaces meet */
    double normal[3];   /* from the first body to the second one, with length one */
    double velocity[3]; /* of the second body relative to the first one, AU / day */
    double masses[2];
    double radii[2];
    /*
     * With visible sizes, bodies touch far from each other. These values belong to the moment when
     * the real surfaces would touch.
     */
    double speed;        /* AU / day */
    double escape_speed; /* of both bodies together */
    double energy;       /* solar mass * AU^2 / day^2, relative to the center of mass */
    /* The result: mass of the pieces, mass of the dust, and mean velocity of the dust. */
    double piece_mass;
    double dust_mass;
    double dust_velocity[3];
    int32_t ids[2];
    int32_t materials[2];
    int32_t outcome; /* a geo_outcome */
    /*
     * The pieces have consecutive identifiers. They belong to one of both bodies. When a hole
     * takes parts of a stream, `piece_count` is how many of them are together in this report.
     */
    int32_t piece_count;
    int32_t first_piece;
    int32_t source; /* 0 or 1 */
} geo_collision;

/*
 * What collisions took from the bodies of a simulation, so that nothing disappears without a trace:
 * mostly dust, which is too small to be a body. The bodies plus these values are conserved.
 */
typedef struct {
    double mass;
    double momentum[3];
    double angular_momentum[3];
    double collisions; /* how many were resolved */
} geo_losses;

/* Collisions that wait to be read. Later ones are not reported. */
#define GEO_MAX_REPORTS 256

/* ------------------------------------------------------------ simulations */

GEO_API int32_t geo_interface_version(void);

/* Creates an empty simulation at time zero. Returns NULL without memory. */
GEO_API geo_simulation *geo_create(void);
GEO_API void geo_destroy(geo_simulation *simulation);

/*
 * Makes the target exactly equal to the source, including its trajectory between steps, so both
 * continue in the same way. It only requests memory when the target has less room. If there is
 * not enough, the target keeps its bodies.
 */
GEO_API geo_status geo_copy(geo_simulation *target, const geo_simulation *source);

/* Memory for callers that cannot request it by themselves, such as JavaScript. */
GEO_API void *geo_allocate(int32_t bytes);
GEO_API void geo_release(void *memory);

/* Simulated time, in days. */
GEO_API double geo_time(const geo_simulation *simulation);

/*
 * Advances the simulation to the given time, which cannot be in the past.
 *
 * The integrators choose their own steps and may calculate a little ahead. The state at the
 * requested time is read from inside their steps, so trajectories do not depend on how many
 * times, or how often, this function is called. It only allocates memory for fragments.
 *
 * With max_work above zero, it stops after that many integration steps and returns
 * GEO_INCOMPLETE. The state is then valid at geo_time, before the requested time. Calling again
 * continues the work.
 *
 * After an error the state is valid at geo_time, the last moment that could be calculated.
 */
GEO_API geo_status geo_advance(geo_simulation *simulation, double time, int32_t max_work);

/*
 * Shortest step allowed for massive bodies, in days. The default is 1e-9, about 0.1 ms. With a
 * small black hole the limit is lower, as its orbits need.
 */
GEO_API geo_status geo_set_minimum_step(geo_simulation *simulation, double days);

/*
 * Longest step of the small bodies, in days. The default is 1. Bodies divide it by powers of two
 * when they need more precision, so this only limits those that do not.
 */
GEO_API geo_status geo_set_small_step(geo_simulation *simulation, double days);

/*
 * How short the steps of small bodies are compared with the time in which their situation
 * changes, up to 0.1. The default is 0.01, which gives at least 888 steps to a circular orbit.
 * The error falls with the square of this value and of the longest step.
 */
GEO_API geo_status geo_set_small_precision(geo_simulation *simulation, double precision);

/*
 * Largest error of each step of the small bodies near a black hole, compared with their distance
 * from it and their speed, from 1e-13 to 1e-3. The default is 1e-9.
 */
GEO_API geo_status geo_set_near_tolerance(geo_simulation *simulation, double tolerance);

/*
 * What happens when bodies touch. The default is to ignore it. Contacts are found along the whole
 * trajectory, also between two steps, and in the order of time. Bodies that already overlap at the
 * start, for example because of a change in how large they look, only touch after they separate, or
 * when their real sizes touch.
 */
GEO_API geo_status geo_set_collisions(geo_simulation *simulation, geo_collision_mode mode);

/*
 * A small body that grows over this mass in a collision becomes a massive one, with the same
 * identifier. The default is zero: it never happens.
 */
GEO_API geo_status geo_set_mass_limit(geo_simulation *simulation, double mass);

typedef struct {
    int32_t each;  /* most fragments of an impact, up to GEO_MAX_PIECES */
    int32_t total; /* most fragments at the same time. The oldest ones become dust. */
    int32_t seed;  /* another value gives other fragments, but the same masses */
    /*
     * Pieces of a body that a tide tears apart, up to GEO_MAX_STREAM, and most of them at the same
     * time. With zero, tides do nothing.
     */
    int32_t stream;
    int32_t stream_total;
} geo_fragment_limits;

#define GEO_MAX_PIECES 1000
#define GEO_MAX_STREAM 20000

/*
 * Distance at which the tide of a body with some mass tears another one apart, in AU: its radius
 * multiplied by the cube root of the proportion of the masses. Zero for what its own strength holds
 * together, for a black hole and for a body without mass. See "Tides" in docs/physics.md.
 */
GEO_API double geo_tidal_distance(double attractor_mass, const geo_body *body,
                                  geo_material material);

/*
 * How many pieces of an impact or of a torn body become small bodies. The default is zero:
 * everything that leaves is dust. The same state and seed always give the same fragments.
 */
GEO_API geo_status geo_set_fragments(geo_simulation *simulation, const geo_fragment_limits *limits);

GEO_API geo_status geo_get_losses(const geo_simulation *simulation, geo_losses *losses);

/*
 * Moves the oldest collisions until the current time to `collisions`, up to a maximum. Returns
 * their number, or an error.
 */
GEO_API int32_t geo_take_collisions(geo_simulation *simulation, geo_collision *collisions,
                                    int32_t max);

/*
 * Saving and loading. Every value of the bodies is public, but the integrators remember more: the
 * steps they are in and how long the next ones should be. geo_restart forgets that, as every change
 * from outside does. A simulation that is restarted and then saved continues exactly as the one
 * that is built again from the saved values, bit by bit:
 *
 * - geo_restart in the original one, and then read everything;
 * - geo_create, the settings, geo_begin, geo_add_known for each kind in the order of geo_ids, then
 *   shapes, traits and matter, and geo_set_collisions at the end.
 */
GEO_API geo_status geo_restart(geo_simulation *simulation);

/* The identifier that the next body will receive. */
GEO_API int32_t geo_next_id(const geo_simulation *simulation);

/*
 * Makes a simulation that never had bodies start at another time, with some identifiers already
 * used and some losses.
 */
GEO_API geo_status geo_begin(geo_simulation *simulation, double time, int32_t next_id,
                             const geo_losses *losses);

/*
 * Adds all the given bodies, or none if there is an error, with identifiers from before the next
 * one that no body has or had since geo_begin.
 */
GEO_API geo_status geo_add_known(geo_simulation *simulation, geo_kind kind, int32_t count,
                                 const int32_t *ids, const geo_body *bodies);

/* Number of steps completed by the massive bodies. */
GEO_API double geo_massive_steps(const geo_simulation *simulation);

/* Adds a force to the massive bodies, or removes it when it is NULL. Only for native code. */
geo_status geo_set_force(geo_simulation *simulation, geo_force force, void *context);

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
/* Bodies that belonged to the removed one, see `geo_traits`, belong to nobody after it. */
GEO_API geo_status geo_remove(geo_simulation *simulation, int32_t id);

/*
 * Turns a small body into a massive one or the opposite. It keeps its identifier and values, except
 * the shape. A place that another massive body occupies is not valid.
 */
GEO_API geo_status geo_set_kind(geo_simulation *simulation, int32_t id, geo_kind kind);

/*
 * Gives a flattened shape to a massive body, or makes it a sphere again when the shape is NULL.
 * New bodies are spheres. The shape stays when geo_set changes the other values.
 */
GEO_API geo_status geo_set_shape(geo_simulation *simulation, int32_t id, const geo_shape *shape);

/* The shape of a massive body. Every value is zero for a sphere. */
GEO_API geo_status geo_get_shape(const geo_simulation *simulation, int32_t id, geo_shape *shape);

/*
 * Sets the traits of `count` bodies with consecutive identifiers. New bodies have every value at
 * zero. Either all of them change or none does.
 */
GEO_API geo_status geo_set_traits(geo_simulation *simulation, int32_t first_id, int32_t count,
                                  const geo_traits *traits);
GEO_API geo_status geo_get_traits(const geo_simulation *simulation, int32_t id, geo_traits *traits);

/*
 * The same for the matter. New bodies are made of rock and do not rotate. When it turns a body into
 * a black hole, its radius and shape change. A black hole keeps the radius of its horizon when it
 * becomes something else.
 */
GEO_API geo_status geo_set_matter(geo_simulation *simulation, int32_t first_id, int32_t count,
                                  const geo_matter *matter);
GEO_API geo_status geo_get_matter(const geo_simulation *simulation, int32_t id, geo_matter *matter);

/* Radius of the horizon of a black hole with this mass: 2 G M / c^2. */
GEO_API double geo_horizon_radius(double mass);

/*
 * The model of a black hole is exact for one hole and bodies that are light next to it. These are
 * the reasons why the current state is outside of that, as the sum of some of the values.
 */
typedef enum {
    /* Two black holes, where the lighter one has more than a hundredth of the mass. */
    GEO_COMPARABLE_HOLES = 1,
    /* Another body with more than a hundredth of the mass, closer than 1,000 horizon radii. */
    GEO_HEAVY_COMPANION = 2,
    /*
     * A massive body so fast that its motion before the encounter is not the one of the model: its
     * energy is more than a tenth of its mass times c^2.
     */
    GEO_TOO_FAST = 4,
} geo_warning;

/* The warnings of the current state, or an error. */
GEO_API int32_t geo_check_validity(geo_simulation *simulation);

/* Disks that can exist at the same time. The gas of other holes falls straight into them. */
#define GEO_MAX_DISKS 8

/*
 * A simplified disk of gas around a black hole. Its mass is a part of the one of the body of the
 * hole, so mass - disk.mass is inside the horizon. It falls into the hole slowly, and faster if
 * there is more of it closer. See "Disk" in docs/physics.md.
 */
typedef struct {
    double mass;        /* solar masses */
    double momentum[3]; /* angular, around the hole, in solar mass * AU^2 / day */
    /* Only results, which geo_set_disk ignores: the radius of a circular orbit with the mean
     * angular momentum of the gas, in AU, and what falls into the hole, in solar masses per day. */
    double radius;
    double rate;
    /* Not zero when as much gas arrives from outside as falls into the hole, so the disk stays the
     * same. That gas is not a part of the simulation, and it changes no mass or rotation. */
    double fed;
} geo_disk;

/*
 * Gives a disk to a black hole, or takes it away when its mass is zero. The mass of the body does
 * not change, and cannot be less than the one of the disk.
 */
GEO_API geo_status geo_set_disk(geo_simulation *simulation, int32_t id, const geo_disk *disk);

/* The current disk of a black hole. Every value is zero without one. */
GEO_API geo_status geo_get_disk(const geo_simulation *simulation, int32_t id, geo_disk *disk);

/* Angular momentum of each unit of mass in a circular orbit around a black hole, in AU^2 / day. */
GEO_API double geo_disk_momentum(double hole_mass, double radius);

/* Clocks that a simulation can follow at the same time. */
#define GEO_MAX_CLOCKS 4

/*
 * A clock that travels with a body. The time of the simulation is the one of a distant observer at
 * rest, and this clock is `delay` days behind it since the moment `since`. It has no effect on the
 * bodies.
 */
typedef struct {
    double since;
    /* The current time or, if the body does not exist anymore, when it disappeared. The clock has
     * measured until - since - delay. */
    double until;
    double delay;
    /* How fast it goes now, compared with the distant one. Zero if the body does not exist. */
    double rate;
    int32_t id;      /* of the body, or zero without a clock */
    int32_t running; /* zero after the body disappears, for example in a black hole */
} geo_clock;

/*
 * Follows a body with the clock at a place from 0 to GEO_MAX_CLOCKS - 1, or stops with the
 * identifier 0. A new clock has the current time in `since` and no delay. `until` only counts if
 * the body does not exist, and `rate` and `running` never do.
 */
GEO_API geo_status geo_set_clock(geo_simulation *simulation, int32_t slot, const geo_clock *clock);
GEO_API geo_status geo_get_clock(geo_simulation *simulation, int32_t slot, geo_clock *clock);

/* Every value of a kind, in the order of geo_field and valid for the same time as geo_ids. */
GEO_API const geo_traits *geo_all_traits(const geo_simulation *simulation, geo_kind kind);
GEO_API const geo_matter *geo_all_matter(const geo_simulation *simulation, geo_kind kind);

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
 * Without external forces, every total of the massive bodies is constant, with one exception: a
 * flattened body exchanges angular momentum with its own rotation, which is not included. Around a
 * black hole, energy and angular momentum have the terms of its model, and are constant for bodies
 * that are light next to it.
 */
GEO_API geo_status geo_calculate_totals(geo_simulation *simulation, geo_kind kind,
                                        geo_totals *totals);

/*
 * Gravity of the massive bodies at any place, for drawing and for comparisons. `points` has x, y
 * and z of each of the `count` places. `values` receives four numbers for each one: the three
 * components of the acceleration of a small body there, and the potential, which is negative.
 * Around a black hole it is the one of a body at rest, which falls to zero at the horizon for a
 * distant observer.
 * Inside the radius of a body both are the ones of a sphere of uniform density, so they have a
 * limit. Flattening is not included, as for small bodies. The simulation does not change.
 */
GEO_API geo_status geo_calculate_field(geo_simulation *simulation, int32_t count,
                                       const double *points, double *values);

/* ----------------------------------------------------------------- orbits */

/*
 * Period, in days, of an elliptical orbit with the given semi-major axis (AU)
 * around the given total mass (solar masses), from Kepler's third law.
 * Returns NaN unless both arguments are positive and finite.
 */
GEO_API double geo_orbital_period(double semi_major_axis, double mass);

/* Elliptical orbit around a central body. Angles are in radians. */
typedef struct {
    double semi_major_axis; /* AU */
    double eccentricity;    /* from 0 to less than 1 */
    double inclination;
    double ascending_node;         /* longitude */
    double argument_of_pericenter; /* angle from the ascending node */
    double mean_anomaly;
} geo_orbit;

/*
 * Position and velocity, relative to the central body, of a body in the given orbit. The mass is
 * the sum of both bodies. Only the position and velocity of the result are changed.
 */
GEO_API geo_status geo_state_from_orbit(const geo_orbit *orbit, double mass, geo_body *body);

#ifdef __cplusplus
}
#endif

#endif
