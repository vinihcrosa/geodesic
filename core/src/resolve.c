#include "resolve.h"

#include "hole.h"
#include "impact.h"
#include "simulation.h"
#include "vector.h"

#include <string.h>

/* A body that receives more than this part of its mass is not the original one anymore. */
#define LARGE_CHANGE 0.01

void report_collision(geo_simulation *s, const geo_collision *collision) {
    if (s->report_count < GEO_MAX_REPORTS) {
        s->reports[s->report_count] = *collision;
        ++s->report_count;
    }
}

static impact_body read_impact_body(geo_simulation *s, int32_t id) {
    geo_body b;
    geo_matter m;
    (void)geo_get(s, id, &b);
    (void)geo_get_matter(s, id, &m);
    return (impact_body){.mass = b.mass,
                         .radius = b.radius,
                         .position = {b.x, b.y, b.z},
                         .velocity = {b.vx, b.vy, b.vz},
                         .spin = {m.spin[0], m.spin[1], m.spin[2]},
                         .material = m.material};
}

static void write_impact_body(geo_simulation *s, int32_t id, const impact_body *b) {
    const double *x = b->position;
    const double *v = b->velocity;
    const geo_body body = {x[0], x[1], x[2], v[0], v[1], v[2], b->mass, b->radius};
    const geo_matter matter = {{b->spin[0], b->spin[1], b->spin[2]}, b->material};
    /* Only values out of range fail, and then the body stays as it was. */
    if (geo_set(s, id, &body) == GEO_OK) {
        (void)geo_set_matter(s, id, 1, &matter);
    }
}

static geo_collision describe_collision(const geo_simulation *s, const int32_t ids[2],
                                        const impact_body before[2], const impact *result) {
    geo_collision c = {.time = s->time,
                       .masses = {before[0].mass, before[1].mass},
                       .radii = {before[0].radius, before[1].radius},
                       .speed = result->speed,
                       .escape_speed = result->escape_speed,
                       .energy = result->energy,
                       .ids = {ids[0], ids[1]},
                       .materials = {(int32_t)before[0].material, (int32_t)before[1].material},
                       .outcome = (int32_t)result->outcome};
    double seen[2];
    for (int32_t i = 0; i < 2; ++i) {
        geo_kind kind;
        int32_t index;
        (void)locate_body(s, ids[i], &kind, &index);
        seen[i] = s->sets[kind].contact[index];
    }
    for (int32_t k = 0; k < 3; ++k) {
        c.normal[k] = before[1].position[k] - before[0].position[k];
        c.velocity[k] = before[1].velocity[k] - before[0].velocity[k];
        c.position[k] = before[0].position[k] + c.normal[k] * (seen[0] / (seen[0] + seen[1]));
    }
    const double distance = length(c.normal);
    for (int32_t k = 0; k < 3 && distance > 0.0; ++k) {
        c.normal[k] /= distance;
    }
    c.dust_mass = result->dust.mass;
    for (int32_t i = 0; i < result->piece_count; ++i) {
        c.piece_mass += result->pieces[i].mass;
    }
    memcpy(c.dust_velocity, result->dust.velocity, sizeof c.dust_velocity);
    c.source = result->source;
    return c;
}

/* A body that received a large mass is another one, and does not have the shape that it had. */
static void lose_identity(geo_simulation *s, int32_t id) {
    geo_kind kind;
    int32_t index;
    if (locate_body(s, id, &kind, &index)) {
        s->sets[kind].traits[index].origin = GEO_ADDED;
        if (kind == GEO_MASSIVE) {
            s->shapes[index] = (geo_shape){0};
        }
    }
}

/* The size on screen of the pieces of a body, compared with the one of the body: as a moon. */
#define PIECE_POWER 0.85

/* Fragments of this body belong to another one now. */
static void pass_fragments(geo_simulation *s, int32_t from, int32_t to) {
    for (int32_t k = 0; k < GEO_KIND_COUNT; ++k) {
        for (int32_t i = 0; i < s->sets[k].count; ++i) {
            geo_traits *t = &s->sets[k].traits[i];
            if (t->center == from && t->origin == GEO_FRAGMENT) {
                t->center = to;
            }
        }
    }
}

/* Turns the oldest fragments into dust until there is room for some others. */
static void make_room(geo_simulation *s, int32_t needed) {
    const body_set *small = &s->sets[GEO_SMALL];
    int32_t count = 0;
    for (int32_t i = 0; i < small->count; ++i) {
        count += small->traits[i].origin == GEO_FRAGMENT;
    }
    for (; count > 0 && count + needed > s->fragments.total; --count) {
        int32_t oldest = 0;
        for (int32_t i = 0; i < small->count; ++i) {
            if (small->traits[i].origin == GEO_FRAGMENT &&
                (oldest == 0 || small->ids[i] < oldest)) {
                oldest = small->ids[i];
            }
        }
        const impact_body gone = read_impact_body(s, oldest);
        add_losses(&s->losses, &gone, 1.0);
        (void)geo_remove(s, oldest);
    }
}

/*
 * Adds the pieces of an impact to the simulation. `seen` is the scale of their size on screen.
 * Returns the identifier of the first one, or zero if there is no room, and then they are dust.
 */
static int32_t add_pieces(geo_simulation *s, const impact *result, int32_t center, double seen) {
    int32_t first = 0;
    make_room(s, result->piece_count);
    for (int32_t i = 0; i < result->piece_count; ++i) {
        const piece *p = &result->pieces[i];
        const double *x = p->position;
        const double *v = p->velocity;
        const geo_body body = {x[0], x[1], x[2], v[0], v[1], v[2], p->mass, p->radius};
        const int32_t id = geo_add(s, GEO_SMALL, &body);
        if (id < 0) {
            break;
        }
        first = first == 0 ? id : first;
        const bool moon = i == 0 && result->moon && s->mass_limit > 0.0 && p->mass > s->mass_limit;
        const geo_traits traits = {.seen_scale = seen,
                                   .seen_power = seen > 0.0 ? PIECE_POWER : 0.0,
                                   .center = center,
                                   .origin = moon ? GEO_ADDED : GEO_FRAGMENT};
        const geo_matter matter = {.material = p->material};
        (void)geo_set_traits(s, id, 1, &traits);
        (void)geo_set_matter(s, id, 1, &matter);
        if (moon) {
            (void)geo_set_kind(s, id, GEO_MASSIVE);
        }
        const impact_body added = read_impact_body(s, id);
        add_losses(&s->losses, &added, -1.0);
    }
    return first;
}

static bool is_fragment(const geo_simulation *s, int32_t id) {
    geo_kind kind;
    int32_t index;
    return locate_body(s, id, &kind, &index) && s->sets[kind].traits[index].origin == GEO_FRAGMENT;
}

/* A number that depends on everything that makes this impact different from the others. */
static uint64_t seed_of(const geo_simulation *s, const int32_t ids[2]) {
    uint64_t seed = (uint32_t)s->fragments.seed;
    const uint64_t parts[3] = {(uint64_t)s->losses.collisions, (uint32_t)ids[0], (uint32_t)ids[1]};
    for (int32_t i = 0; i < 3; ++i) {
        seed = (seed ^ parts[i]) * UINT64_C(0x100000001B3) + UINT64_C(0x9E3779B97F4A7C15);
    }
    return seed;
}

/* Puts one body in the place of two. */
static void join_bodies(geo_simulation *s, const int32_t ids[2], const impact_body before[2],
                        const impact_body *whole, bool massive) {
    pass_fragments(s, ids[1], ids[0]);
    (void)geo_remove(s, ids[1]);
    if (before[1].mass > 0.0 || before[0].mass == 0.0) {
        write_impact_body(s, ids[0], whole);
    }
    if (fmax(before[1].mass, before[0].mass - whole->mass) > LARGE_CHANGE * before[0].mass) {
        lose_identity(s, ids[0]);
    }
    if (massive || (s->mass_limit > 0.0 && whole->mass > s->mass_limit)) {
        /* Without room for it, it stays as it was. */
        (void)geo_set_kind(s, ids[0], GEO_MASSIVE);
    }
}

/* A hole that rotates faster than this would have no horizon. */
static double fastest_hole(double mass) { return GEO_G * mass * mass / GEO_SPEED_OF_LIGHT; }

/*
 * The body disappears in the hole, which receives its mass, its momentum and all the angular
 * momentum that the pair had, with the term of the model. See "Capture" in docs/physics.md.
 */
static void capture(geo_simulation *s, const int32_t ids[2], const impact_body before[2]) {
    const impact_body *hole = &before[0];
    const impact_body *body = &before[1];
    double x[3];
    double v[3];
    for (int32_t k = 0; k < 3; ++k) {
        x[k] = body->position[k] - hole->position[k];
        v[k] = body->velocity[k] - hole->velocity[k];
    }
    double turn[3];
    cross(x, v, turn);
    const double distance = length(x);
    impact_body whole = *hole;
    whole.mass = hole->mass + body->mass;
    whole.radius = horizon_radius(whole.mass);
    const double share = body->mass / whole.mass;
    const double extra = distance > 0.0 ? body->mass * hole_momentum_factor(hole->radius, x) : 0.0;
    for (int32_t k = 0; k < 3; ++k) {
        whole.position[k] += share * x[k];
        whole.velocity[k] += share * v[k];
        whole.spin[k] += body->spin[k] + (share * hole->mass + extra) * turn[k];
    }
    const double spin = length(whole.spin);
    const double most = fastest_hole(whole.mass);
    for (int32_t k = 0; k < 3 && spin > most; ++k) {
        whole.spin[k] *= most / spin;
    }

    const double speed = length(v);
    const impact result = {.outcome = GEO_CAPTURED,
                           .speed = speed,
                           .escape_speed = GEO_SPEED_OF_LIGHT,
                           .energy = 0.5 * share * hole->mass * speed * speed};
    geo_collision report = describe_collision(s, ids, before, &result);
    for (int32_t k = 0; k < 3; ++k) {
        report.position[k] = hole->position[k] + hole->radius * report.normal[k];
    }
    const double lost = s->losses.mass;
    add_losses(&s->losses, hole, 1.0);
    add_losses(&s->losses, body, 1.0);
    for (int32_t k = 0; k < 3; ++k) {
        s->losses.angular_momentum[k] += extra * turn[k];
    }
    s->losses.collisions += 1.0;
    pass_fragments(s, ids[1], ids[0]);
    (void)geo_remove(s, ids[1]);
    if (body->mass > 0.0) {
        write_impact_body(s, ids[0], &whole);
    }
    const impact_body after = read_impact_body(s, ids[0]);
    add_losses(&s->losses, &after, -1.0);
    /* An asteroid can be lighter than the last digit of the mass of the hole. What the rounding
     * leaves out is here, in an order that is exact. */
    s->losses.mass = lost + ((hole->mass - after.mass) + body->mass);
    report_collision(s, &report);
}

static bool is_hole(const impact_body *b) { return b->material == GEO_BLACK_HOLE && b->mass > 0.0; }

void resolve_contact(geo_simulation *s, const int32_t ids[2]) {
    impact_body before[2] = {read_impact_body(s, ids[0]), read_impact_body(s, ids[1])};
    int32_t order[2] = {ids[0], ids[1]};
    const bool captured = is_hole(&before[0]) || is_hole(&before[1]);
    const bool heavier = estimated_mass(&before[1]) > estimated_mass(&before[0]);
    /* The heavier one is the first, but a black hole always goes before anything else. */
    if (is_hole(&before[0]) == is_hole(&before[1]) ? heavier : is_hole(&before[1])) {
        const impact_body first = before[0];
        before[0] = before[1];
        before[1] = first;
        order[0] = ids[1];
        order[1] = ids[0];
    }
    if (captured) {
        capture(s, order, before);
        return;
    }
    /* Fragments only break into dust, so that an impact cannot start an endless sequence. A body
     * without mass throws nothing, because nothing is known about it. */
    const bool pieces = !is_fragment(s, order[0]) && !is_fragment(s, order[1]) &&
                        (before[1].mass > 0.0 || before[0].mass == 0.0);
    impact_options options = {
        .random = seed_of(s, order), .pieces = s->pieces, .room = pieces ? s->fragments.each : 0};
    if (options.room > s->fragments.total) {
        options.room = s->fragments.total;
    }
    double seen[2];
    for (int32_t i = 0; i < 2; ++i) {
        geo_kind kind;
        int32_t index;
        (void)locate_body(s, order[i], &kind, &index);
        options.attracts[i] = kind == GEO_MASSIVE;
        const body_set *set = &s->sets[kind];
        seen[i] = set->traits[index].seen_scale > 0.0 && before[i].radius > 0.0
                      ? set->contact[index] / pow(before[i].radius, PIECE_POWER)
                      : 0.0;
    }
    const impact result = calculate_impact(before, &options);
    geo_collision report = describe_collision(s, order, before, &result);
    add_losses(&s->losses, &before[0], 1.0);
    add_losses(&s->losses, &before[1], 1.0);
    s->losses.collisions += 1.0;

    if (result.outcome == GEO_BOUNCED || result.outcome == GEO_GRAZED) {
        for (int32_t i = 0; i < 2; ++i) {
            if (before[1 - i].mass > 0.0 || before[i].mass == 0.0) {
                write_impact_body(s, order[i], &result.bodies[i]);
                if (result.bodies[i].mass < (1.0 - LARGE_CHANGE) * before[i].mass) {
                    lose_identity(s, order[i]);
                }
            }
        }
    } else {
        join_bodies(s, order, before, &result.bodies[0],
                    options.attracts[0] || options.attracts[1]);
    }
    for (int32_t i = 0; i < 2; ++i) {
        geo_kind kind;
        int32_t index;
        if (locate_body(s, order[i], &kind, &index)) {
            const impact_body after = read_impact_body(s, order[i]);
            add_losses(&s->losses, &after, -1.0);
        }
    }
    report.first_piece = add_pieces(s, &result, order[result.source], seen[result.source]);
    report.piece_count = report.first_piece > 0 ? result.piece_count : 0;
    report_collision(s, &report);
}
