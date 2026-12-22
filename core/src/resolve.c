#include "resolve.h"

#include "impact.h"
#include "simulation.h"
#include "vector.h"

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

static void describe_collision(const geo_simulation *s, const int32_t ids[2],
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
    report_collision((geo_simulation *)s, &c);
}

/* The moons and fragments of a body that disappeared are free. */
static void release_family(geo_simulation *s, int32_t id) {
    for (int32_t k = 0; k < GEO_KIND_COUNT; ++k) {
        for (int32_t i = 0; i < s->sets[k].count; ++i) {
            if (s->sets[k].traits[i].center == id) {
                s->sets[k].traits[i].center = 0;
            }
        }
    }
}

/* A body that received a large mass is another one, and does not have the shape that it had. */
static void lose_identity(geo_simulation *s, int32_t id) {
    geo_kind kind;
    int32_t index;
    if (locate_body(s, id, &kind, &index)) {
        s->sets[kind].traits[index].native = 0;
        if (kind == GEO_MASSIVE) {
            s->shapes[index] = (geo_shape){0};
        }
    }
}

void resolve_contact(geo_simulation *s, const int32_t ids[2]) {
    impact_body before[2] = {read_impact_body(s, ids[0]), read_impact_body(s, ids[1])};
    int32_t order[2] = {ids[0], ids[1]};
    if (estimated_mass(&before[1]) > estimated_mass(&before[0])) {
        const impact_body first = before[0];
        before[0] = before[1];
        before[1] = first;
        order[0] = ids[1];
        order[1] = ids[0];
    }
    const impact result = calculate_impact(before);
    describe_collision(s, order, before, &result);
    add_losses(&s->losses, &before[0], 1.0);
    add_losses(&s->losses, &before[1], 1.0);
    s->losses.collisions += 1.0;

    if (result.outcome == GEO_MERGED) {
        geo_kind kind;
        int32_t index;
        (void)locate_body(s, order[1], &kind, &index);
        const bool massive = kind == GEO_MASSIVE;
        (void)geo_remove(s, order[1]);
        release_family(s, order[1]);
        if (before[1].mass > 0.0 || before[0].mass == 0.0) {
            write_impact_body(s, order[0], &result.bodies[0]);
        }
        if (before[1].mass > LARGE_CHANGE * before[0].mass) {
            lose_identity(s, order[0]);
        }
        if (massive || (s->mass_limit > 0.0 && result.bodies[0].mass > s->mass_limit)) {
            (void)make_massive(s, order[0]);
        }
    } else {
        for (int32_t i = 0; i < 2; ++i) {
            if (before[1 - i].mass > 0.0 || before[i].mass == 0.0) {
                write_impact_body(s, order[i], &result.bodies[i]);
            }
        }
    }
    for (int32_t i = 0; i < 2; ++i) {
        geo_kind kind;
        int32_t index;
        if (locate_body(s, order[i], &kind, &index)) {
            const impact_body after = read_impact_body(s, order[i]);
            add_losses(&s->losses, &after, -1.0);
        }
    }
}
