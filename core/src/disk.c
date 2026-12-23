#include "disk.h"

#include "hole.h"
#include "simulation.h"
#include "vector.h"

#include <math.h>
#include <string.h>

/*
 * How fast friction moves the gas inwards, compared with its turns: alpha (H / R)^2, with the usual
 * alpha of 0.1 (Shakura and Sunyaev, 1973) and a disk that is thick because so much falls into it.
 */
#define FRICTION 0.01

/* Specific angular momentum below which what comes from far away falls straight into the hole. */
static double capture_momentum(double hole_mass) {
    return 2.0 * horizon_radius(hole_mass) * GEO_SPEED_OF_LIGHT;
}

double last_momentum(double hole_mass) {
    return sqrt(3.0) * horizon_radius(hole_mass) * GEO_SPEED_OF_LIGHT;
}

double geo_disk_momentum(double hole_mass, double radius) {
    const double horizon = horizon_radius(hole_mass);
    const double r = fmax(radius, 3.0 * horizon);
    return hole_mass > 0.0 ? sqrt(GEO_G * hole_mass / (r - 1.5 * horizon)) * r : 0.0;
}

/* The circular orbit with a specific angular momentum, which is never inside the last stable one.
 */
static double radius_of(double hole_mass, double momentum) {
    const double horizon = horizon_radius(hole_mass);
    const double half = 0.5 * momentum * momentum / (GEO_G * hole_mass);
    const double root = half * half - 3.0 * half * horizon;
    return fmax(half + sqrt(fmax(root, 0.0)), 3.0 * horizon);
}

/*
 * How a disk drains. Its matter goes around with the mean specific momentum l, and falls in a time
 * l^3 / (FRICTION (GM)^2), as friction in orbits of that size. What falls takes only the momentum
 * of the last stable orbit, l0, so the rest moves outwards: l = l0 + a / x, where x is the part of
 * the mass that remains. Then
 *
 *   dx/dt = -k x / (l0 + a / x)^3    with k = FRICTION (GM)^2
 *
 * has an exact solution, which does not depend on how the time is divided.
 */
typedef struct {
    double k;
    double last;   /* l0 */
    double excess; /* a */
} drain;

static drain drain_of(double hole_mass, double mass, const double momentum[3]) {
    const double gm = GEO_G * hole_mass;
    const double last = last_momentum(hole_mass);
    /* Streams that turn in opposite directions cancel each other. */
    const double excess = mass > 0.0 ? fmax(length(momentum) / mass - last, 0.0) : 0.0;
    return (drain){FRICTION * gm * gm, last, excess};
}

/* The part of the mass that remains after some time. */
static double remaining(const drain *d, double time) {
    if (!(time > 0.0)) {
        return 1.0;
    }
    const double l = d->last;
    const double a = d->excess;
    const double spent = d->k * time;
    const double first = l + a;
    /* Two limits that x cannot go below. From there, the method of Newton never passes the root. */
    double y = -spent / (first * first * first);
    if (a > 0.0) {
        y = fmax(y, -log1p(3.0 * spent / (a * a * a)) / 3.0);
    }
    for (int32_t i = 0; i < 100 && a > 0.0; ++i) {
        const double inverse = exp(-y);
        const double b = a * inverse;
        const double full = l + b;
        /* The integral of (l + a / x)^3 / x from 1 to x, with x = exp(y). */
        const double grown = a * expm1(-y);
        const double value = l * l * l * y - 3.0 * l * l * grown - 1.5 * l * grown * (a + b) -
                             grown * (a * a + a * b + b * b) / 3.0;
        const double change = -(value + spent) / (full * full * full);
        y += change;
        if (fabs(change) <= 1e-16 * (1.0 + fabs(y))) {
            break;
        }
    }
    return exp(y);
}

/* ------------------------------------------------------------- the places */

static bool find_hole(const geo_simulation *s, int32_t id, int32_t *index) {
    geo_kind kind;
    return id > 0 && locate_body(s, id, &kind, index) && kind == GEO_MASSIVE &&
           s->sets[kind].matter[*index].material == GEO_BLACK_HOLE &&
           s->sets[kind].fields[GEO_MASS][*index] > 0.0;
}

/* The place of a disk, or of a free one for `hole` zero. A disk without its hole is free too. */
static int32_t find_place(const geo_simulation *s, int32_t hole) {
    for (int32_t k = 0; k < GEO_MAX_DISKS; ++k) {
        int32_t index;
        const bool used = find_hole(s, s->disks[k].id, &index);
        if (hole == 0 ? !used : used && s->disks[k].id == hole) {
            return k;
        }
    }
    return -1;
}

bool has_disk_room(const geo_simulation *s, int32_t hole) {
    return find_place(s, hole) >= 0 || find_place(s, 0) >= 0;
}

/* The mass and the momentum of a disk now. */
static hole_disk current(const geo_simulation *s, const hole_disk *disk, double hole_mass) {
    hole_disk now = *disk;
    now.mass = fmin(disk->mass, hole_mass);
    if (disk->fed) {
        now.time = s->time;
        return now;
    }
    const drain d = drain_of(hole_mass, now.mass, disk->momentum);
    const double part = remaining(&d, s->time - disk->time);
    const double size = length(disk->momentum);
    const double fallen = now.mass * (1.0 - part);
    const double left = size > 0.0 ? fmax(1.0 - fallen * d.last / size, 0.0) : 0.0;
    now.time = s->time;
    now.mass *= part;
    for (int32_t k = 0; k < 3; ++k) {
        now.momentum[k] *= left;
    }
    return now;
}

void turn_hole(geo_simulation *s, int32_t index, const double momentum[3]) {
    body_set *massive = &s->sets[GEO_MASSIVE];
    const double mass = massive->fields[GEO_MASS][index];
    /* A hole that rotates faster than this would have no horizon. */
    const double most = GEO_G * mass * mass / GEO_SPEED_OF_LIGHT;
    double *spin = massive->matter[index].spin;
    double whole[3];
    for (int32_t k = 0; k < 3; ++k) {
        whole[k] = spin[k] + momentum[k];
    }
    const double size = length(whole);
    const double kept = size > most ? most / size : 1.0;
    for (int32_t k = 0; k < 3; ++k) {
        spin[k] = whole[k] * kept;
        s->losses.angular_momentum[k] += whole[k] * (1.0 - kept);
    }
}

void settle_disk(geo_simulation *s, int32_t hole) {
    const int32_t place = find_place(s, hole);
    int32_t index;
    if (place < 0 || !find_hole(s, hole, &index)) {
        return;
    }
    hole_disk *disk = &s->disks[place];
    const hole_disk now = current(s, disk, s->sets[GEO_MASSIVE].fields[GEO_MASS][index]);
    double fallen[3];
    for (int32_t k = 0; k < 3; ++k) {
        fallen[k] = disk->momentum[k] - now.momentum[k];
    }
    turn_hole(s, index, fallen);
    *disk = now;
}

void settle_disks(geo_simulation *s) {
    for (int32_t k = 0; k < GEO_MAX_DISKS; ++k) {
        if (s->disks[k].id > 0) {
            settle_disk(s, s->disks[k].id);
        }
    }
}

void feed_disk(geo_simulation *s, int32_t hole, double mass, const double momentum[3]) {
    int32_t place = find_place(s, hole);
    if (place < 0) {
        place = find_place(s, 0);
        if (place < 0) {
            return;
        }
        s->disks[place] = (hole_disk){.id = hole, .time = s->time};
    }
    hole_disk *disk = &s->disks[place];
    disk->mass += mass;
    for (int32_t k = 0; k < 3; ++k) {
        disk->momentum[k] += momentum[k];
    }
}

void end_disk(geo_simulation *s, int32_t hole, double momentum[3]) {
    const int32_t place = find_place(s, hole);
    memset(momentum, 0, 3 * sizeof(double));
    if (place >= 0) {
        memcpy(momentum, s->disks[place].momentum, 3 * sizeof(double));
        s->disks[place] = (hole_disk){.id = 0};
    }
}

bool can_settle(double hole_mass, const double x[3], const double v[3]) {
    const double horizon = horizon_radius(hole_mass);
    double turn[3];
    cross(x, v, turn);
    const double momentum = length(turn) * (1.0 + hole_momentum_factor(horizon, x));
    const double energy =
        0.5 * dot(v, v) + hole_energy(horizon, x, v) - GEO_G * hole_mass / length(x);
    return energy < 0.0 && momentum > capture_momentum(hole_mass);
}

/* -------------------------------------------------------------- interface */

geo_status geo_set_disk(geo_simulation *s, int32_t id, const geo_disk *disk) {
    int32_t index;
    if (!s || !disk || !(disk->mass >= 0.0)) {
        return GEO_ERROR_INVALID_ARGUMENT;
    }
    for (int32_t k = 0; k < 3; ++k) {
        if (!(fabs(disk->momentum[k]) <= GEO_MAX_VALUE)) {
            return GEO_ERROR_INVALID_ARGUMENT;
        }
    }
    if (!find_hole(s, id, &index)) {
        return GEO_ERROR_NOT_FOUND;
    }
    if (!(disk->mass <= s->sets[GEO_MASSIVE].fields[GEO_MASS][index])) {
        return GEO_ERROR_INVALID_ARGUMENT;
    }
    if (disk->mass > 0.0 && !has_disk_room(s, id)) {
        return GEO_ERROR_TOO_MANY_BODIES;
    }
    double before[3];
    end_disk(s, id, before);
    if (disk->mass > 0.0) {
        feed_disk(s, id, disk->mass, disk->momentum);
        s->disks[find_place(s, id)].fed = disk->fed != 0.0;
    }
    ++s->revision;
    return GEO_OK;
}

geo_status geo_get_disk(const geo_simulation *s, int32_t id, geo_disk *disk) {
    int32_t index;
    if (!s || !disk) {
        return GEO_ERROR_INVALID_ARGUMENT;
    }
    *disk = (geo_disk){.mass = 0.0};
    if (!find_hole(s, id, &index)) {
        return GEO_ERROR_NOT_FOUND;
    }
    const int32_t place = find_place(s, id);
    if (place < 0) {
        return GEO_OK;
    }
    const double hole_mass = s->sets[GEO_MASSIVE].fields[GEO_MASS][index];
    const hole_disk now = current(s, &s->disks[place], hole_mass);
    const drain d = drain_of(hole_mass, now.mass, now.momentum);
    const double mean = d.last + d.excess;
    disk->mass = now.mass;
    memcpy(disk->momentum, now.momentum, sizeof disk->momentum);
    disk->radius = radius_of(hole_mass, mean);
    disk->rate = now.mass * d.k / (mean * mean * mean);
    disk->fed = now.fed ? 1.0 : 0.0;
    return GEO_OK;
}
