#include "breakup.h"
#include "vector.h"

#include <float.h>
#include <math.h>
#include <stdbool.h>
#include <string.h>

/* Moment of inertia of a sphere with uniform density, divided by its mass and squared radius. */
#define INERTIA 0.4

/* Part of the speed that a body keeps along the surface, so that it always moves away. */
#define SMALLEST_REBOUND 1e-3

typedef struct {
    double density;     /* solar masses / AU^3 */
    double restitution; /* speed after a frontal impact, divided by the one before */
    double friction;
    bool fluid; /* the surface cannot push another body away */
} material_values;

/* One gram per cubic centimeter. */
#define WATER 1.6837e6

static const material_values MATERIALS[GEO_MATERIAL_COUNT] = {
    [GEO_ROCK] = {2.7 * WATER, 0.5, 0.5, false},      [GEO_CARBON] = {1.4 * WATER, 0.3, 0.6, false},
    [GEO_METAL] = {5.3 * WATER, 0.6, 0.4, false},     [GEO_ICE] = {1.0 * WATER, 0.4, 0.2, false},
    [GEO_GAS] = {1.0 * WATER, 0.0, 0.0, true},        [GEO_PLASMA] = {1.4 * WATER, 0.0, 0.0, true},
    [GEO_BLACK_HOLE] = {1.4 * WATER, 0.0, 0.0, true},
};

/* A fast body that passes over the side of another one is not pushed away by it. */
#define GRAZING_RESTITUTION 0.05

double estimated_mass(const impact_body *b) {
    if (b->mass > 0.0) {
        return b->mass;
    }
    const double volume = 4.0 / 3.0 * GEO_PI * b->radius * b->radius * b->radius;
    return fmax(volume * MATERIALS[b->material].density, DBL_MIN);
}

void add_losses(geo_losses *sum, const impact_body *b, double sign) {
    double orbital[3];
    cross(b->position, b->velocity, orbital);
    sum->mass += sign * b->mass;
    for (int32_t k = 0; k < 3; ++k) {
        sum->momentum[k] += sign * b->mass * b->velocity[k];
        sum->angular_momentum[k] += sign * (b->mass * orbital[k] + b->spin[k]);
    }
}

/* The geometry and speed of an impact, from the first body to the second one. */
typedef struct {
    double masses[2], total, reduced;
    double normal[3];
    double distance; /* between the centers */
    double solid;    /* the same when the real surfaces touch */
    double velocity[3];
    double speed;  /* now */
    double escape; /* escape speed at the distance `solid`, squared */
    double fall;   /* what the squared speed gains between `distance` and `solid` */
} encounter;

static encounter describe(const impact_body before[2]) {
    encounter e = {.masses = {estimated_mass(&before[0]), estimated_mass(&before[1])}};
    for (int32_t k = 0; k < 3; ++k) {
        e.normal[k] = before[1].position[k] - before[0].position[k];
        e.velocity[k] = before[1].velocity[k] - before[0].velocity[k];
    }
    e.total = e.masses[0] + e.masses[1];
    e.reduced = e.masses[0] * (e.masses[1] / e.total);
    e.distance = length(e.normal);
    e.speed = length(e.velocity);
    for (int32_t k = 0; k < 3; ++k) {
        e.normal[k] = e.distance > 0.0 ? e.normal[k] / e.distance : (k == 0 ? 1.0 : 0.0);
    }
    const double radii = before[0].radius + before[1].radius;
    e.solid = e.distance > radii || e.distance == 0.0 ? radii : e.distance;
    e.escape = 2.0 * GEO_G * e.total / e.solid;
    e.fall = e.distance > 0.0 ? e.escape * (1.0 - e.solid / e.distance) : 0.0;
    return e;
}

/* The bodies become one, with the sum of their volumes. */
static void merge(const impact_body before[2], const encounter *e, double speed, impact *result) {
    const impact_body *a = &before[0];
    const impact_body *b = &before[1];
    impact_body *whole = &result->bodies[0];
    *whole = *a;
    whole->mass = a->mass + b->mass;
    whole->radius = cbrt(a->radius * a->radius * a->radius + b->radius * b->radius * b->radius);
    /* Two bodies without mass have the center of mass of spheres of their materials. */
    const bool real = whole->mass > 0.0;
    const double share = real ? b->mass / whole->mass : e->masses[1] / e->total;
    for (int32_t k = 0; k < 3; ++k) {
        whole->position[k] = a->position[k] + share * (b->position[k] - a->position[k]);
        whole->velocity[k] = a->velocity[k] + share * (b->velocity[k] - a->velocity[k]);
    }
    /*
     * The orbit of one around the other becomes rotation. With visible sizes, the arm is the one of
     * the real bodies, which touch with the same angle.
     */
    double turn[3];
    cross(e->normal, e->velocity, turn);
    const double faster = e->speed > 0.0 ? speed / e->speed : 0.0;
    const double orbital = real ? share * a->mass * e->solid * faster : 0.0;
    for (int32_t k = 0; k < 3; ++k) {
        whole->spin[k] = a->spin[k] + b->spin[k] + orbital * turn[k];
    }
}

/* A body that turns faster than this throws its equator to space. */
static double fastest_spin(const impact_body *b) {
    return INERTIA * b->mass * sqrt(GEO_G * b->mass * b->radius);
}

static void limit_spin(impact_body *b) {
    const double most = fastest_spin(b);
    const double spin = length(b->spin);
    for (int32_t k = 0; k < 3 && spin > most; ++k) {
        b->spin[k] *= most / spin;
    }
}

/* Speed of the surface of a body where it touches the other one, in the direction of `normal`. */
static void surface_velocity(const impact_body *b, double mass, const double arm[3],
                             double velocity[3]) {
    const double inertia = INERTIA * mass * b->radius * b->radius;
    double turning[3] = {0.0, 0.0, 0.0};
    for (int32_t k = 0; k < 3 && inertia > 0.0; ++k) {
        turning[k] = b->spin[k] / inertia;
    }
    cross(turning, arm, velocity);
}

/*
 * The bodies separate after pushing each other, with friction. Returns false if their gravity would
 * bring them together again.
 */
static bool bounce(const impact_body before[2], const encounter *e, double speed, bool grazing,
                   impact *result) {
    const material_values *a = &MATERIALS[before[0].material];
    const material_values *b = &MATERIALS[before[1].material];
    const double restitution = grazing ? GRAZING_RESTITUTION : fmin(a->restitution, b->restitution);
    const double friction = 0.5 * (a->friction + b->friction);

    double velocity[3]; /* of the second body relative to the first one, at the surface */
    double surfaces[2][3];
    double arms[2][3];
    for (int32_t k = 0; k < 3; ++k) {
        velocity[k] = e->velocity[k] * (speed / e->speed);
        arms[0][k] = before[0].radius * e->normal[k];
        arms[1][k] = -before[1].radius * e->normal[k];
    }
    surface_velocity(&before[0], e->masses[0], arms[0], surfaces[0]);
    surface_velocity(&before[1], e->masses[1], arms[1], surfaces[1]);
    const double falling = fmin(dot(velocity, e->normal), 0.0);
    double sliding[3];
    for (int32_t k = 0; k < 3; ++k) {
        sliding[k] = velocity[k] - falling * e->normal[k] + surfaces[1][k] - surfaces[0][k];
    }
    const double push = -(1.0 + restitution) * e->reduced * falling;
    const double slide = length(sliding);
    /* More friction than this would make the surfaces slide backwards. */
    const double stop = e->reduced * slide / (1.0 + 1.0 / INERTIA);
    const double brake = slide > 0.0 ? fmin(friction * push, stop) / slide : 0.0;
    double impulse[3];
    for (int32_t k = 0; k < 3; ++k) {
        impulse[k] = push * e->normal[k] - brake * sliding[k];
        velocity[k] += impulse[k] / e->reduced;
    }
    const double leaving = dot(velocity, e->normal);
    const double least = SMALLEST_REBOUND * length(velocity);
    if (leaving < least) {
        const double before_change = length(velocity);
        for (int32_t k = 0; k < 3; ++k) {
            velocity[k] += (least - leaving) * e->normal[k];
        }
        const double scale = before_change / length(velocity);
        for (int32_t k = 0; k < 3; ++k) {
            velocity[k] *= scale;
        }
    }
    const double final = length(velocity);
    if (!(final * final > e->escape)) {
        return false;
    }
    /* Back to the distance where they are. */
    const double scale = sqrt(final * final - e->fall) / final;
    const double real_total = before[0].mass + before[1].mass;
    for (int32_t i = 0; i < 2; ++i) {
        impact_body *body = &result->bodies[i];
        const impact_body *other = &before[1 - i];
        *body = before[i];
        if (other->mass == 0.0 && body->mass > 0.0) {
            continue; /* nothing without mass can move it */
        }
        const double share =
            (real_total > 0.0 ? other->mass / real_total : e->masses[1 - i] / e->total) *
            (i == 0 ? -1.0 : 1.0);
        double torque[3];
        cross(arms[i], impulse, torque);
        for (int32_t k = 0; k < 3; ++k) {
            /* From the center of mass, which keeps its velocity. */
            const double change = velocity[k] * scale - e->velocity[k];
            body->velocity[k] += share * change;
            if (body->mass > 0.0) {
                body->spin[k] += i == 0 ? -torque[k] : torque[k];
            }
        }
    }
    return true;
}

/* Radius of the largest piece that falls back on a planet, compared with the body that hit it. */
#define SPLASH 0.12

/* How much of a disk can come from a rotation that is too fast, as a part of the mass. */
#define MOST_IN_DISK 0.08
/* Part of the angular momentum that a disk can take. */
#define DISK_TURN 0.6

/* The disk around a body that two others made, when they merged. */
static void prepare_disk(const impact_body *whole, double share, debris *d) {
    memcpy(d->axis, whole->spin, sizeof d->axis);
    const double spin = length(d->axis);
    if (!(spin > 0.0) || !(whole->mass > 0.0)) {
        return;
    }
    for (int32_t k = 0; k < 3; ++k) {
        d->axis[k] /= spin;
    }
    /* Angular momentum of each unit of mass in the disk. */
    const double turn = sqrt(GEO_G * whole->mass * 3.2 * whole->radius);
    const double excess = fmax(spin - fastest_spin(whole), 0.0) / (whole->mass * turn);
    d->disk = fmin(fmin(share + excess, MOST_IN_DISK), DISK_TURN * spin / (whole->mass * turn));
}

/* Throws debris out of one of the bodies of the result. */
static void throw_debris(const impact_body before[2], const encounter *e, const breakup *k,
                         const impact_options *options, impact *result) {
    const bool passes = k->result == STRIKE_PASSES;
    result->source = passes ? 1 : 0;
    impact_body *body = &result->bodies[result->source];
    const bool attracts =
        passes ? options->attracts[1] : options->attracts[0] || options->attracts[1];
    debris d = {.obliquity = result->obliquity,
                .severity = k->severity,
                .loss = k->loss,
                .spread = k->spread,
                .attraction = attracts ? body->mass : 0.0,
                .materials = {before[0].material, before[1].material},
                .passes = passes,
                .share = passes ? 1.0 : fmax(e->masses[1] / e->total, 0.3)};
    const double falling = dot(e->velocity, e->normal);
    for (int32_t c = 0; c < 3; ++c) {
        d.normal[c] = e->normal[c];
        d.forward[c] = e->velocity[c] - falling * e->normal[c];
    }
    const double sliding = length(d.forward);
    for (int32_t c = 0; c < 3 && sliding > 0.0; ++c) {
        d.forward[c] /= sliding;
    }
    if (attracts && !passes) {
        /* When a good part of the body leaves, nothing brings the rest back. */
        d.splash = k->loss < 0.3 ? SPLASH * before[1].radius : 0.0;
        if (k->result == STRIKE_MERGES) {
            prepare_disk(body, k->disk, &d);
        }
    }
    uint64_t random = options->random;
    shed(body, &d, options->room, &random, result);
}

impact calculate_impact(const impact_body before[2], const impact_options *options) {
    const encounter e = describe(before);
    const double speed = sqrt(e.speed * e.speed + e.fall);
    impact result = {.outcome = GEO_MERGED, .pieces = options->pieces};
    result.speed = speed;
    result.escape_speed = sqrt(e.escape);
    result.energy = 0.5 * e.reduced * speed * speed;
    double turn[3];
    cross(e.normal, e.velocity, turn);
    result.obliquity = e.speed > 0.0 ? fmin(length(turn) / e.speed, 1.0) : 0.0;

    const bool fluid = MATERIALS[before[0].material].fluid || MATERIALS[before[1].material].fluid;
    if (fluid || !(e.speed > 0.0) || !(before[1].radius > 0.0)) {
        merge(before, &e, speed, &result);
        limit_spin(&result.bodies[0]);
        return result;
    }
    const strike s = {.masses = {e.masses[0], e.masses[1]},
                      .radii = {before[0].radius, before[1].radius},
                      .material = before[0].material,
                      .speed = speed,
                      .obliquity = result.obliquity};
    breakup k = estimate_breakup(&s);
    if (k.result == STRIKE_PASSES || k.result == STRIKE_REBOUNDS) {
        /* The center of the smaller body passes over the side of the other one. */
        const bool grazing =
            result.obliquity * (before[0].radius + before[1].radius) > before[0].radius;
        if (bounce(before, &e, speed, grazing, &result)) {
            result.outcome = grazing ? GEO_GRAZED : GEO_BOUNCED;
            throw_debris(before, &e, &k, options, &result);
            return result;
        }
        k = (breakup){.result = STRIKE_MERGES};
    }
    merge(before, &e, speed, &result);
    if (k.result == STRIKE_BREAKS && (1.0 - k.loss) * e.total < e.masses[0]) {
        result.outcome = k.loss > 0.5 ? GEO_SHATTERED : GEO_ERODED;
    }
    throw_debris(before, &e, &k, options, &result);
    limit_spin(&result.bodies[0]);
    return result;
}
