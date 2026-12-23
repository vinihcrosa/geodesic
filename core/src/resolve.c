#include "resolve.h"

#include "disk.h"
#include "hole.h"
#include "impact.h"
#include "simulation.h"
#include "tide.h"
#include "vector.h"

#include <stdlib.h>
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
            if (t->center == from && t->origin >= GEO_FRAGMENT) {
                t->center = to;
            }
        }
    }
}

static int compare_ids(const void *a, const void *b) {
    const int32_t p = *(const int32_t *)a;
    const int32_t q = *(const int32_t *)b;
    return (p > q) - (p < q);
}

/*
 * Turns the oldest pieces of some origin into dust until there is room for some others, with at
 * most `total` of them. Returns false without memory.
 */
static bool make_room(geo_simulation *s, geo_origin origin, int32_t total, int32_t needed) {
    const body_set *small = &s->sets[GEO_SMALL];
    int32_t count = 0;
    for (int32_t i = 0; i < small->count; ++i) {
        count += small->traits[i].origin == (int32_t)origin;
    }
    const int32_t excess = count + needed - total;
    if (excess <= 0) {
        return true;
    }
    int32_t *ids = malloc((size_t)count * sizeof(int32_t));
    if (!ids) {
        return false;
    }
    int32_t found = 0;
    for (int32_t i = 0; i < small->count; ++i) {
        if (small->traits[i].origin == (int32_t)origin) {
            ids[found++] = small->ids[i];
        }
    }
    qsort(ids, (size_t)count, sizeof(int32_t), compare_ids);
    for (int32_t i = 0; i < excess && i < count; ++i) {
        const impact_body gone = read_impact_body(s, ids[i]);
        add_losses(&s->losses, &gone, 1.0);
        (void)geo_remove(s, ids[i]);
    }
    free(ids);
    return true;
}

/*
 * Adds the pieces of an impact to the simulation. `seen` is the scale of their size on screen.
 * Returns the identifier of the first one, or zero if there is no room, and then they are dust.
 */
static int32_t add_pieces(geo_simulation *s, const impact *result, int32_t center, double seen) {
    int32_t first = 0;
    const bool room = make_room(s, GEO_FRAGMENT, s->fragments.total, result->piece_count);
    for (int32_t i = 0; i < result->piece_count && room; ++i) {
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
    return locate_body(s, id, &kind, &index) && s->sets[kind].traits[index].origin >= GEO_FRAGMENT;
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

/*
 * Reports that a hole or its disk took a part of a stream. Hundreds of them can fall in a moment,
 * so the ones that follow each other are together in one report, and the sum of its mass is exact.
 */
static void report_gas(geo_simulation *s, geo_collision *report) {
    report->piece_count = 1;
    /* What falls into the hole and into its disk can take turns. */
    geo_collision *last = NULL;
    for (int32_t i = s->report_count - 1; i >= 0 && i >= s->report_count - 2 && !last; --i) {
        geo_collision *other = &s->reports[i];
        last = other->outcome == report->outcome && other->piece_count > 0 &&
                       other->ids[0] == report->ids[0]
                   ? other
                   : NULL;
    }
    if (last) {
        report->masses[1] += last->masses[1];
        report->energy += last->energy;
        report->piece_count += last->piece_count;
        *last = *report;
    } else {
        report_collision(s, report);
    }
}

/*
 * The body disappears in the hole, which receives its mass, its momentum and all the angular
 * momentum that the pair had, with the term of the model. See "Capture" in docs/physics.md. Gas
 * that settles gives the angular momentum to the disk around the hole.
 */
static void capture(geo_simulation *s, const int32_t ids[2], const impact_body before[2],
                    bool settles) {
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
    /* Two holes can meet, and then the disk of the lighter one falls with it. */
    double fallen[3];
    double orbit[3];
    end_disk(s, ids[1], fallen);
    for (int32_t k = 0; k < 3; ++k) {
        whole.position[k] += share * x[k];
        whole.velocity[k] += share * v[k];
        orbit[k] = (share * hole->mass + extra) * turn[k];
        fallen[k] += body->spin[k] + (settles ? 0.0 : orbit[k]);
    }

    const double speed = length(v);
    const impact result = {.outcome = settles ? GEO_SETTLED : GEO_CAPTURED,
                           .speed = speed,
                           .escape_speed = GEO_SPEED_OF_LIGHT,
                           .energy = 0.5 * share * hole->mass * speed * speed};
    geo_collision report = describe_collision(s, ids, before, &result);
    for (int32_t k = 0; k < 3; ++k) {
        report.position[k] =
            settles ? body->position[k] : hole->position[k] + hole->radius * report.normal[k];
    }
    geo_traits traits;
    const bool gas = geo_get_traits(s, ids[1], &traits) == GEO_OK && traits.origin == GEO_STREAM;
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
    geo_kind kind;
    int32_t index;
    if (locate_body(s, ids[0], &kind, &index)) {
        /* This did not leave the system: the hole or its disk turn with it. */
        for (int32_t k = 0; k < 3; ++k) {
            s->losses.angular_momentum[k] -= body->spin[k] + orbit[k];
        }
        turn_hole(s, index, fallen);
        if (settles) {
            feed_disk(s, ids[0], body->mass, orbit);
        }
    }
    if (gas) {
        report_gas(s, &report);
    } else {
        report_collision(s, &report);
    }
}

/* Adds the parts of a torn body. Returns the first identifier, or zero without memory. */
static int32_t add_stream(geo_simulation *s, const impact_body *body, const double away[3],
                          int32_t center) {
    const int32_t count = s->fragments.stream;
    geo_body *parts = malloc((size_t)count * sizeof(geo_body));
    geo_traits *traits = malloc((size_t)count * sizeof(geo_traits));
    geo_matter *matter = malloc((size_t)count * sizeof(geo_matter));
    int32_t first = 0;
    if (parts && traits && matter &&
        make_room(s, GEO_STREAM, s->fragments.stream_total, s->fragments.stream) &&
        divide_body(body, away, count, parts)) {
        for (int32_t i = 0; i < count; ++i) {
            traits[i] = (geo_traits){.center = center, .origin = GEO_STREAM};
            matter[i] = (geo_matter){.material = body->material};
        }
        first = geo_add_many(s, GEO_SMALL, count, parts);
        if (first > 0) {
            (void)geo_set_traits(s, first, count, traits);
            (void)geo_set_matter(s, first, count, matter);
        }
    }
    free(parts);
    free(traits);
    free(matter);
    return first > 0 ? first : 0;
}

/*
 * The tide of the first body tears the second one apart. Every part keeps the velocity of the
 * whole. Because they are at different distances, they have different energies, and that is all
 * that the stream needs to stretch.
 */
static void disrupt(geo_simulation *s, const int32_t ids[2], const impact_body before[2]) {
    const impact_body *body = &before[1];
    double x[3];
    double v[3];
    for (int32_t k = 0; k < 3; ++k) {
        x[k] = body->position[k] - before[0].position[k];
        v[k] = body->velocity[k] - before[0].velocity[k];
    }
    const double distance = length(x);
    const double both = before[0].mass + body->mass;
    const double speed = length(v);
    const impact result = {.outcome = GEO_TORN,
                           .speed = speed,
                           .escape_speed = sqrt(2.0 * GEO_G * both / distance),
                           .energy = 0.5 * before[0].mass * body->mass / both * speed * speed};
    geo_collision report = describe_collision(s, ids, before, &result);
    memcpy(report.position, body->position, sizeof report.position);
    add_losses(&s->losses, body, 1.0);
    s->losses.collisions += 1.0;
    /* What turned around it belongs to the stronger one now. */
    pass_fragments(s, ids[1], ids[0]);
    (void)geo_remove(s, ids[1]);
    /* Without memory for the parts, all of it is dust. */
    const double *away = report.normal;
    report.first_piece = add_stream(s, body, away, ids[0]);
    if (report.first_piece > 0) {
        report.piece_count = s->fragments.stream;
        report.piece_mass = body->mass;
        report.source = 1;
        for (int32_t i = 0; i < report.piece_count; ++i) {
            const impact_body part = read_impact_body(s, report.first_piece + i);
            add_losses(&s->losses, &part, -1.0);
        }
    }
    report_collision(s, &report);
}

static bool is_hole(const impact_body *b) { return b->material == GEO_BLACK_HOLE && b->mass > 0.0; }

/* Gas that a contact finds outside of the hole itself goes to the disk. */
static bool settles_there(const geo_simulation *s, int32_t id, const impact_body *hole,
                          double distance) {
    geo_traits traits;
    return geo_get_traits(s, id, &traits) == GEO_OK && traits.origin == GEO_STREAM &&
           distance > HOLE_CAPTURE * hole->radius * (1.0 + 1e-6);
}

void resolve_contact(geo_simulation *s, const int32_t ids[2]) {
    settle_disk(s, ids[0]);
    settle_disk(s, ids[1]);
    impact_body before[2] = {read_impact_body(s, ids[0]), read_impact_body(s, ids[1])};
    int32_t order[2] = {ids[0], ids[1]};
    body_place places[2];
    double apart[3];
    for (int32_t i = 0; i < 2; ++i) {
        (void)locate_body(s, ids[i], &places[i].kind, &places[i].index);
    }
    for (int32_t k = 0; k < 3; ++k) {
        apart[k] = before[1].position[k] - before[0].position[k];
    }
    int32_t torn;
    if (tears_apart(s, places, length(apart), &torn)) {
        const int32_t pair[2] = {ids[1 - torn], ids[torn]};
        const impact_body both[2] = {before[1 - torn], before[torn]};
        disrupt(s, pair, both);
        return;
    }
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
        capture(s, order, before, settles_there(s, order[1], &before[0], length(apart)));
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
