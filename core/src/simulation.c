#include "simulation.h"

#include "hole.h"
#include "memory.h"

#include <math.h>
#include <string.h>

#define REMOVED (-1)

static const int32_t MAX_COUNT[GEO_KIND_COUNT] = {GEO_MAX_MASSIVE, GEO_MAX_SMALL};

/* ------------------------------------------------------------- validation */

static bool is_kind(geo_kind kind) { return kind == GEO_MASSIVE || kind == GEO_SMALL; }

/* False for NaN too. */
static bool in_range(double value) { return fabs(value) <= GEO_MAX_VALUE; }

static bool is_valid(const geo_body *b) {
    return in_range(b->x) && in_range(b->y) && in_range(b->z) && in_range(b->vx) &&
           in_range(b->vy) && in_range(b->vz) && in_range(b->mass) && in_range(b->radius) &&
           b->mass >= 0.0 && b->radius >= 0.0;
}

static bool same_position(const geo_body *a, const geo_body *b) {
    return a->x == b->x && a->y == b->y && a->z == b->z;
}

/* ---------------------------------------------------------------- storage */

static bool reserve_bodies(body_set *set, int32_t needed) {
    if (needed <= set->capacity) {
        return true;
    }
    const int32_t capacity = grown_capacity(set->capacity, needed);
    bool ok = resize_array((void **)&set->ids, (size_t)capacity, sizeof(int32_t)) &&
              resize_array((void **)&set->traits, (size_t)capacity, sizeof(geo_traits)) &&
              resize_array((void **)&set->matter, (size_t)capacity, sizeof(geo_matter)) &&
              resize_doubles(&set->contact, (size_t)capacity);
    for (int32_t f = 0; ok && f < GEO_FIELD_COUNT; ++f) {
        ok = resize_doubles(&set->fields[f], (size_t)capacity);
    }
    if (ok) {
        set->capacity = capacity;
    }
    return ok;
}

static bool reserve_shapes(geo_simulation *s, int32_t needed) {
    if (needed <= s->shape_capacity) {
        return true;
    }
    const int32_t capacity = grown_capacity(s->shape_capacity, needed);
    if (!resize_array((void **)&s->shapes, (size_t)capacity, sizeof(geo_shape))) {
        return false;
    }
    s->shape_capacity = capacity;
    return true;
}

static bool reserve_slots(geo_simulation *s, int32_t needed) {
    if (needed <= s->slot_capacity) {
        return true;
    }
    const int32_t capacity = grown_capacity(s->slot_capacity, needed);
    if (!resize_array((void **)&s->slots, (size_t)capacity, sizeof(int32_t))) {
        return false;
    }
    s->slot_capacity = capacity;
    return true;
}

/* Radius used for collisions. */
static double seen_radius(const geo_traits *traits, double radius) {
    return traits->seen_scale > 0.0 ? traits->seen_scale * pow(radius, traits->seen_power) : radius;
}

/* A black hole has its real size there, whatever its traits say. */
static double contact_radius(const body_set *set, int32_t index) {
    const double radius = set->fields[GEO_RADIUS][index];
    return set->matter[index].material == GEO_BLACK_HOLE ? HOLE_CAPTURE * radius
                                                         : seen_radius(&set->traits[index], radius);
}

/* Writes the values of a body. Its traits and matter must be there already. */
static void write_body(body_set *set, int32_t index, const geo_body *b) {
    const double radius =
        set->matter[index].material == GEO_BLACK_HOLE ? horizon_radius(b->mass) : b->radius;
    const double values[GEO_FIELD_COUNT] = {b->x, b->y, b->z, b->vx, b->vy, b->vz, b->mass, radius};
    for (int32_t f = 0; f < GEO_FIELD_COUNT; ++f) {
        set->fields[f][index] = values[f];
    }
    set->contact[index] = contact_radius(set, index);
}

static geo_body read_body(const body_set *set, int32_t index) {
    double *const *f = set->fields;
    return (geo_body){f[GEO_X][index],  f[GEO_Y][index],  f[GEO_Z][index],    f[GEO_VX][index],
                      f[GEO_VY][index], f[GEO_VZ][index], f[GEO_MASS][index], f[GEO_RADIUS][index]};
}

/* Finds a body. Returns false if the identifier does not exist or was removed. */
bool locate_body(const geo_simulation *s, int32_t id, geo_kind *kind, int32_t *index) {
    if (id < 1 || id >= s->next_id || s->slots[id] == REMOVED) {
        return false;
    }
    *kind = (geo_kind)(s->slots[id] % 2);
    *index = s->slots[id] / 2;
    return true;
}

/* Marks the bodies of a kind as changed. Their fields must be valid, see update_all_fields. */
static void mark_edited(geo_simulation *s, geo_kind kind) {
    s->sets[kind].edited = true;
    ++s->revision;
}

static int32_t larger(int32_t a, int32_t b) { return a > b ? a : b; }

/* Makes room in every part for this many bodies of a kind. */
static bool reserve(geo_simulation *s, geo_kind kind, int32_t bodies) {
    if (!reserve_bodies(&s->sets[kind], bodies)) {
        return false;
    }
    if (kind == GEO_SMALL) {
        return leapfrog_reserve(&s->small, bodies) && detector_reserve(&s->contacts, bodies);
    }
    /* IAS15 is the last one, because it forgets the trajectory. */
    return reserve_shapes(s, bodies) && leapfrog_reserve_massive(&s->small, bodies) &&
           ias15_reserve(&s->massive, bodies);
}

/* ------------------------------------------------------------ simulations */

geo_simulation *geo_create(void) {
    geo_simulation *s = calloc(1, sizeof *s);
    if (s) {
        s->next_id = 1;
        s->massive.minimum_step = 1e-9;
        s->small.step = 1.0;
        s->small.precision = 0.01;
        s->small.tolerance = 1e-9;
    }
    return s;
}

void geo_destroy(geo_simulation *s) {
    if (!s) {
        return;
    }
    for (int32_t k = 0; k < GEO_KIND_COUNT; ++k) {
        free(s->sets[k].ids);
        free(s->sets[k].traits);
        free(s->sets[k].matter);
        free(s->sets[k].contact);
        for (int32_t f = 0; f < GEO_FIELD_COUNT; ++f) {
            free(s->sets[k].fields[f]);
        }
    }
    ias15_free(&s->massive);
    leapfrog_free(&s->small);
    detector_free(&s->contacts);
    free(s->pieces);
    free(s->shapes);
    free(s->slots);
    free(s);
}

geo_status geo_copy(geo_simulation *target, const geo_simulation *source) {
    if (!target || !source) {
        return GEO_ERROR_INVALID_ARGUMENT;
    }
    if (target == source) {
        return GEO_OK;
    }
    update_all_fields(target);
    for (int32_t k = 0; k < GEO_KIND_COUNT; ++k) {
        /* In case there is no memory and the target has to start again from its fields. */
        target->sets[k].edited = true;
    }
    /* After a removal, an integrator still has the previous bodies until the next step. */
    const int32_t small = larger(larger(source->sets[GEO_SMALL].count, source->small.count),
                                 source->small.refined_count);
    const int32_t massive = larger(source->sets[GEO_MASSIVE].count, source->massive.count);
    if (geo_set_fragments(target, &source->fragments) != GEO_OK ||
        !reserve_slots(target, source->next_id) || !reserve(target, GEO_SMALL, small) ||
        !reserve(target, GEO_MASSIVE, massive)) {
        return GEO_ERROR_OUT_OF_MEMORY;
    }
    target->time = source->time;
    target->revision = source->revision;
    target->next_id = source->next_id;
    if (source->slots) {
        memcpy(target->slots, source->slots, (size_t)source->next_id * sizeof(int32_t));
    }
    for (int32_t k = 0; k < GEO_KIND_COUNT; ++k) {
        body_set *to = &target->sets[k];
        const body_set *from = &source->sets[k];
        const size_t count = (size_t)from->count;
        to->count = from->count;
        to->outdated = from->outdated;
        to->edited = from->edited;
        if (count > 0) {
            memcpy(to->ids, from->ids, count * sizeof(int32_t));
            memcpy(to->traits, from->traits, count * sizeof(geo_traits));
            memcpy(to->matter, from->matter, count * sizeof(geo_matter));
            memcpy(to->contact, from->contact, count * sizeof(double));
            for (int32_t f = 0; f < GEO_FIELD_COUNT; ++f) {
                memcpy(to->fields[f], from->fields[f], count * sizeof(double));
            }
        }
    }
    if (source->sets[GEO_MASSIVE].count > 0) {
        memcpy(target->shapes, source->shapes,
               (size_t)source->sets[GEO_MASSIVE].count * sizeof(geo_shape));
    }
    ias15_copy(&target->massive, &source->massive);
    leapfrog_copy(&target->small, &source->small);
    target->collisions = source->collisions;
    detector_copy(&target->contacts, &source->contacts);
    target->mass_limit = source->mass_limit;
    target->losses = source->losses;
    memcpy(target->disks, source->disks, sizeof target->disks);
    memcpy(target->clocks, source->clocks, sizeof target->clocks);
    target->clock_time = source->clock_time;
    target->report_count = source->report_count;
    memcpy(target->reports, source->reports, (size_t)source->report_count * sizeof(geo_collision));
    return GEO_OK;
}

void *geo_allocate(int32_t bytes) { return bytes > 0 ? malloc((size_t)bytes) : NULL; }

void geo_release(void *memory) { free(memory); }

double geo_time(const geo_simulation *s) { return s ? s->time : (double)NAN; }

uint32_t geo_revision(const geo_simulation *s) { return s ? s->revision : 0; }

/* ----------------------------------------------------------------- bodies */

/* True if a massive body, other than the one at `except`, is exactly at this position. */
static bool is_occupied(const body_set *massive, const geo_body *b, int32_t except) {
    for (int32_t i = 0; i < massive->count; ++i) {
        const geo_body other = read_body(massive, i);
        if (i != except && same_position(b, &other)) {
            return true;
        }
    }
    return false;
}

/* Checks new bodies and makes room for them. */
static geo_status prepare_bodies(geo_simulation *s, geo_kind kind, int32_t count,
                                 const geo_body *bodies) {
    const body_set *set = &s->sets[kind];
    if (count > MAX_COUNT[kind] - set->count) {
        return GEO_ERROR_TOO_MANY_BODIES;
    }
    update_all_fields(s);
    for (int32_t i = 0; i < count; ++i) {
        if (!is_valid(&bodies[i])) {
            return GEO_ERROR_INVALID_ARGUMENT;
        }
        if (kind == GEO_MASSIVE) {
            if (is_occupied(set, &bodies[i], -1)) {
                return GEO_ERROR_INVALID_ARGUMENT;
            }
            for (int32_t j = 0; j < i; ++j) {
                if (same_position(&bodies[i], &bodies[j])) {
                    return GEO_ERROR_INVALID_ARGUMENT;
                }
            }
        }
    }
    return reserve(s, kind, set->count + count) ? GEO_OK : GEO_ERROR_OUT_OF_MEMORY;
}

/* Puts a body after the others of its kind, where there is room. */
static void append_body(geo_simulation *s, geo_kind kind, int32_t id, const geo_body *body) {
    body_set *set = &s->sets[kind];
    const int32_t index = set->count++;
    set->traits[index] = (geo_traits){0};
    set->matter[index] = (geo_matter){0};
    write_body(set, index, body);
    set->ids[index] = id;
    if (kind == GEO_MASSIVE) {
        s->shapes[index] = (geo_shape){0};
    }
    s->slots[id] = 2 * index + (int32_t)kind;
}

int32_t geo_add_many(geo_simulation *s, geo_kind kind, int32_t count, const geo_body *bodies) {
    if (!s || !is_kind(kind) || count < 1 || !bodies) {
        return GEO_ERROR_INVALID_ARGUMENT;
    }
    if (count > INT32_MAX - s->next_id) {
        return GEO_ERROR_TOO_MANY_BODIES;
    }
    const geo_status status = prepare_bodies(s, kind, count, bodies);
    if (status != GEO_OK) {
        return status;
    }
    const int32_t first = s->next_id;
    if (!reserve_slots(s, first + count)) {
        return GEO_ERROR_OUT_OF_MEMORY;
    }
    mark_edited(s, kind);
    for (int32_t i = 0; i < count; ++i) {
        append_body(s, kind, first + i, &bodies[i]);
    }
    s->next_id += count;
    return first;
}

int32_t geo_next_id(const geo_simulation *s) { return s ? s->next_id : GEO_ERROR_INVALID_ARGUMENT; }

geo_status geo_begin(geo_simulation *s, double time, int32_t next_id, const geo_losses *losses) {
    if (!s || s->next_id != 1 || !in_range(time) || next_id < 1 || !losses) {
        return GEO_ERROR_INVALID_ARGUMENT;
    }
    bool valid =
        in_range(losses->mass) && in_range(losses->collisions) && losses->collisions >= 0.0;
    for (int32_t k = 0; k < 3; ++k) {
        valid = valid && in_range(losses->momentum[k]) && in_range(losses->angular_momentum[k]);
    }
    if (!valid) {
        return GEO_ERROR_INVALID_ARGUMENT;
    }
    if (!reserve_slots(s, next_id)) {
        return GEO_ERROR_OUT_OF_MEMORY;
    }
    for (int32_t id = 0; id < next_id; ++id) {
        s->slots[id] = REMOVED;
    }
    s->next_id = next_id;
    s->time = s->clock_time = time;
    s->losses = *losses;
    /* The integrators have to start at this time, also without bodies. */
    s->sets[GEO_SMALL].edited = true;
    mark_edited(s, GEO_MASSIVE);
    return GEO_OK;
}

geo_status geo_add_known(geo_simulation *s, geo_kind kind, int32_t count, const int32_t *ids,
                         const geo_body *bodies) {
    if (!s || !is_kind(kind) || count < 1 || !ids || !bodies) {
        return GEO_ERROR_INVALID_ARGUMENT;
    }
    const geo_status status = prepare_bodies(s, kind, count, bodies);
    if (status != GEO_OK) {
        return status;
    }
    /* The slots also find identifiers that appear twice. */
    int32_t valid = 0;
    while (valid < count && ids[valid] >= 1 && ids[valid] < s->next_id &&
           s->slots[ids[valid]] == REMOVED) {
        s->slots[ids[valid]] = 0;
        ++valid;
    }
    if (valid < count) {
        for (int32_t i = 0; i < valid; ++i) {
            s->slots[ids[i]] = REMOVED;
        }
        return GEO_ERROR_INVALID_ARGUMENT;
    }
    mark_edited(s, kind);
    for (int32_t i = 0; i < count; ++i) {
        append_body(s, kind, ids[i], &bodies[i]);
    }
    return GEO_OK;
}

int32_t geo_add(geo_simulation *s, geo_kind kind, const geo_body *body) {
    return geo_add_many(s, kind, 1, body);
}

geo_status geo_set(geo_simulation *s, int32_t id, const geo_body *body) {
    if (!s || !body || !is_valid(body)) {
        return GEO_ERROR_INVALID_ARGUMENT;
    }
    geo_kind kind;
    int32_t index;
    if (!locate_body(s, id, &kind, &index)) {
        return GEO_ERROR_NOT_FOUND;
    }
    body_set *set = &s->sets[kind];
    update_all_fields(s);
    if (kind == GEO_MASSIVE && is_occupied(set, body, index)) {
        return GEO_ERROR_INVALID_ARGUMENT;
    }
    mark_edited(s, kind);
    write_body(set, index, body);
    return GEO_OK;
}

geo_status geo_get(geo_simulation *s, int32_t id, geo_body *body) {
    if (!s || !body) {
        return GEO_ERROR_INVALID_ARGUMENT;
    }
    geo_kind kind;
    int32_t index;
    if (!locate_body(s, id, &kind, &index)) {
        return GEO_ERROR_NOT_FOUND;
    }
    update_fields(s, kind);
    *body = read_body(&s->sets[kind], index);
    return GEO_OK;
}

/* Takes a body out of its arrays, where the last one fills its place. */
static void take_out(geo_simulation *s, int32_t id, geo_kind kind, int32_t index) {
    update_all_fields(s);
    mark_edited(s, kind);
    body_set *set = &s->sets[kind];
    const int32_t last = set->count - 1;
    if (index != last) {
        const geo_body moved = read_body(set, last);
        set->traits[index] = set->traits[last];
        set->matter[index] = set->matter[last];
        write_body(set, index, &moved);
        set->ids[index] = set->ids[last];
        if (kind == GEO_MASSIVE) {
            s->shapes[index] = s->shapes[last];
        }
        s->slots[set->ids[index]] = 2 * index + (int32_t)kind;
    }
    s->slots[id] = REMOVED;
    set->count = last;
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

geo_status geo_remove(geo_simulation *s, int32_t id) {
    if (!s) {
        return GEO_ERROR_INVALID_ARGUMENT;
    }
    geo_kind kind;
    int32_t index;
    if (!locate_body(s, id, &kind, &index)) {
        return GEO_ERROR_NOT_FOUND;
    }
    take_out(s, id, kind, index);
    release_family(s, id);
    return GEO_OK;
}

geo_status geo_set_kind(geo_simulation *s, int32_t id, geo_kind kind) {
    if (!s || !is_kind(kind)) {
        return GEO_ERROR_INVALID_ARGUMENT;
    }
    geo_kind old;
    int32_t index;
    if (!locate_body(s, id, &old, &index)) {
        return GEO_ERROR_NOT_FOUND;
    }
    if (old == kind) {
        return GEO_OK;
    }
    const body_set *from = &s->sets[old];
    body_set *to = &s->sets[kind];
    if (from->matter[index].material == GEO_BLACK_HOLE) {
        return GEO_ERROR_INVALID_ARGUMENT; /* it always attracts */
    }
    if (to->count == MAX_COUNT[kind]) {
        return GEO_ERROR_TOO_MANY_BODIES;
    }
    update_all_fields(s);
    const geo_body body = read_body(from, index);
    if (kind == GEO_MASSIVE && is_occupied(to, &body, -1)) {
        return GEO_ERROR_INVALID_ARGUMENT;
    }
    if (!reserve(s, kind, to->count + 1)) {
        return GEO_ERROR_OUT_OF_MEMORY;
    }
    const int32_t place = to->count;
    to->traits[place] = from->traits[index];
    to->matter[place] = from->matter[index];
    write_body(to, place, &body);
    if (kind == GEO_MASSIVE) {
        s->shapes[place] = (geo_shape){0};
    }
    take_out(s, id, old, index);
    to->ids[place] = id;
    ++to->count;
    s->slots[id] = 2 * place + (int32_t)kind;
    mark_edited(s, kind);
    return GEO_OK;
}

geo_status geo_set_shape(geo_simulation *s, int32_t id, const geo_shape *shape) {
    if (!s) {
        return GEO_ERROR_INVALID_ARGUMENT;
    }
    geo_shape unit = {0};
    if (shape) {
        const double *p = shape->pole;
        double length = sqrt(p[0] * p[0] + p[1] * p[1] + p[2] * p[2]);
        if (!(shape->radius > 0.0) || !in_range(shape->radius) || !(fabs(shape->j2) <= 1.0) ||
            !(fabs(shape->j4) <= 1.0) || !(length > 0.0) || !in_range(length)) {
            return GEO_ERROR_INVALID_ARGUMENT;
        }
        /* A pole that already has this length stays the same in every bit. */
        length = fabs(length - 1.0) < 1e-15 ? 1.0 : length;
        unit = (geo_shape){
            shape->radius, shape->j2, shape->j4, {p[0] / length, p[1] / length, p[2] / length}};
    }
    geo_kind kind;
    int32_t index;
    if (!locate_body(s, id, &kind, &index)) {
        return GEO_ERROR_NOT_FOUND;
    }
    if (kind != GEO_MASSIVE) {
        return GEO_ERROR_INVALID_ARGUMENT;
    }
    if (shape && s->sets[kind].matter[index].material == GEO_BLACK_HOLE) {
        return GEO_ERROR_INVALID_ARGUMENT;
    }
    update_all_fields(s);
    mark_edited(s, kind);
    s->shapes[index] = unit;
    return GEO_OK;
}

geo_status geo_get_shape(const geo_simulation *s, int32_t id, geo_shape *shape) {
    if (!s || !shape) {
        return GEO_ERROR_INVALID_ARGUMENT;
    }
    geo_kind kind;
    int32_t index;
    if (!locate_body(s, id, &kind, &index)) {
        return GEO_ERROR_NOT_FOUND;
    }
    if (kind != GEO_MASSIVE) {
        return GEO_ERROR_INVALID_ARGUMENT;
    }
    *shape = s->shapes[index];
    return GEO_OK;
}

geo_status geo_set_traits(geo_simulation *s, int32_t first_id, int32_t count,
                          const geo_traits *traits) {
    if (!s || count < 1 || !traits) {
        return GEO_ERROR_INVALID_ARGUMENT;
    }
    geo_kind kind;
    int32_t index;
    for (int32_t i = 0; i < count; ++i) {
        const geo_traits *t = &traits[i];
        if (i > INT32_MAX - first_id || !locate_body(s, first_id + i, &kind, &index)) {
            return GEO_ERROR_NOT_FOUND;
        }
        const double seen = seen_radius(t, s->sets[kind].fields[GEO_RADIUS][index]);
        if (!(t->seen_scale >= 0.0) || !in_range(seen) || t->center < 0 ||
            t->center == first_id + i || t->origin < GEO_ADDED || t->origin > GEO_STREAM) {
            return GEO_ERROR_INVALID_ARGUMENT;
        }
    }
    update_all_fields(s);
    for (int32_t i = 0; i < count; ++i) {
        (void)locate_body(s, first_id + i, &kind, &index);
        body_set *set = &s->sets[kind];
        mark_edited(s, kind);
        set->traits[index] = traits[i];
        set->contact[index] = contact_radius(set, index);
    }
    return GEO_OK;
}

geo_status geo_get_traits(const geo_simulation *s, int32_t id, geo_traits *traits) {
    if (!s || !traits) {
        return GEO_ERROR_INVALID_ARGUMENT;
    }
    geo_kind kind;
    int32_t index;
    if (!locate_body(s, id, &kind, &index)) {
        return GEO_ERROR_NOT_FOUND;
    }
    *traits = s->sets[kind].traits[index];
    return GEO_OK;
}

geo_status geo_set_matter(geo_simulation *s, int32_t first_id, int32_t count,
                          const geo_matter *matter) {
    if (!s || count < 1 || !matter) {
        return GEO_ERROR_INVALID_ARGUMENT;
    }
    geo_kind kind;
    int32_t index;
    for (int32_t i = 0; i < count; ++i) {
        if (i > INT32_MAX - first_id || !locate_body(s, first_id + i, &kind, &index)) {
            return GEO_ERROR_NOT_FOUND;
        }
        const double *spin = matter[i].spin;
        const int32_t material = (int32_t)matter[i].material;
        if (!in_range(spin[0]) || !in_range(spin[1]) || !in_range(spin[2]) || material < 0 ||
            material >= GEO_MATERIAL_COUNT || (material == GEO_BLACK_HOLE && kind != GEO_MASSIVE)) {
            return GEO_ERROR_INVALID_ARGUMENT;
        }
    }
    for (int32_t i = 0; i < count; ++i) {
        (void)locate_body(s, first_id + i, &kind, &index);
        body_set *set = &s->sets[kind];
        const bool was_hole = set->matter[index].material == GEO_BLACK_HOLE;
        const bool is_hole = matter[i].material == GEO_BLACK_HOLE;
        if (was_hole != is_hole) { /* its attraction changes */
            update_all_fields(s);
            mark_edited(s, kind);
        }
        set->matter[index] = matter[i];
        if (is_hole && !was_hole) {
            const geo_body body = read_body(set, index);
            write_body(set, index, &body);
            s->shapes[index] = (geo_shape){0};
        }
    }
    ++s->revision;
    return GEO_OK;
}

geo_status geo_get_matter(const geo_simulation *s, int32_t id, geo_matter *matter) {
    if (!s || !matter) {
        return GEO_ERROR_INVALID_ARGUMENT;
    }
    geo_kind kind;
    int32_t index;
    if (!locate_body(s, id, &kind, &index)) {
        return GEO_ERROR_NOT_FOUND;
    }
    *matter = s->sets[kind].matter[index];
    return GEO_OK;
}

const geo_traits *geo_all_traits(const geo_simulation *s, geo_kind kind) {
    return s && is_kind(kind) ? s->sets[kind].traits : NULL;
}

const geo_matter *geo_all_matter(const geo_simulation *s, geo_kind kind) {
    return s && is_kind(kind) ? s->sets[kind].matter : NULL;
}

int32_t geo_count(const geo_simulation *s, geo_kind kind) {
    return s && is_kind(kind) ? s->sets[kind].count : GEO_ERROR_INVALID_ARGUMENT;
}

const double *geo_field(geo_simulation *s, geo_kind kind, geo_field_index field) {
    if (!s || !is_kind(kind) || (int32_t)field < 0 || (int32_t)field >= GEO_FIELD_COUNT) {
        return NULL;
    }
    update_fields(s, kind);
    return s->sets[kind].fields[field];
}

const int32_t *geo_ids(const geo_simulation *s, geo_kind kind) {
    return s && is_kind(kind) ? s->sets[kind].ids : NULL;
}

/* ------------------------------------------------------------ black holes */

double geo_horizon_radius(double mass) { return horizon_radius(mass); }

static bool is_hole(const body_set *set, int32_t index) {
    return set->matter[index].material == GEO_BLACK_HOLE && set->fields[GEO_MASS][index] > 0.0;
}

/* True if the body `j` moves around the hole `h` in the model, and not the opposite. */
static bool moves_around(const body_set *massive, int32_t h, int32_t j) {
    const double *mass = massive->fields[GEO_MASS];
    return j != h && (!is_hole(massive, j) || mass[j] < mass[h] || (mass[j] == mass[h] && h < j));
}

/* From the first body to the second one. */
static void relative(const geo_body *from, const geo_body *to, double x[3], double v[3]) {
    x[0] = to->x - from->x;
    x[1] = to->y - from->y;
    x[2] = to->z - from->z;
    v[0] = to->vx - from->vx;
    v[1] = to->vy - from->vy;
    v[2] = to->vz - from->vz;
}

#define HEAVY 0.01       /* compared with the hole */
#define NEAR_HOLE 1000.0 /* in horizon radii */
#define FAST 0.1         /* energy, compared with the mass times c^2 */

int32_t geo_check_validity(geo_simulation *s) {
    if (!s) {
        return GEO_ERROR_INVALID_ARGUMENT;
    }
    update_fields(s, GEO_MASSIVE);
    const body_set *massive = &s->sets[GEO_MASSIVE];
    int32_t warnings = 0;
    for (int32_t h = 0; h < massive->count; ++h) {
        if (!is_hole(massive, h)) {
            continue;
        }
        const geo_body hole = read_body(massive, h);
        for (int32_t j = 0; j < massive->count; ++j) {
            if (!moves_around(massive, h, j)) {
                continue;
            }
            const geo_body b = read_body(massive, j);
            double x[3];
            double v[3];
            relative(&hole, &b, x, v);
            const double r = sqrt(x[0] * x[0] + x[1] * x[1] + x[2] * x[2]);
            const bool heavy = b.mass > HEAVY * hole.mass;
            if (heavy && is_hole(massive, j)) {
                warnings |= GEO_COMPARABLE_HOLES;
            } else if (heavy && r < NEAR_HOLE * hole.radius) {
                warnings |= GEO_HEAVY_COMPANION;
            }
            const double energy = 0.5 * (v[0] * v[0] + v[1] * v[1] + v[2] * v[2]) +
                                  hole_energy(hole.radius, x, v) - GEO_G * hole.mass / r;
            if (energy > FAST * GEO_SPEED_OF_LIGHT * GEO_SPEED_OF_LIGHT) {
                warnings |= GEO_TOO_FAST;
            }
        }
    }
    return warnings;
}

/* ----------------------------------------------------------------- totals */

/* Adds the terms of the model of a black hole, for a body that moves around it. */
static void add_hole_terms(const geo_body *hole, const geo_body *b, geo_totals *t) {
    double x[3];
    double v[3];
    relative(hole, b, x, v);
    t->kinetic_energy += b->mass * hole_energy(hole->radius, x, v);
    const double extra = b->mass * hole_momentum_factor(hole->radius, x);
    t->angular_momentum[0] += extra * (x[1] * v[2] - x[2] * v[1]);
    t->angular_momentum[1] += extra * (x[2] * v[0] - x[0] * v[2]);
    t->angular_momentum[2] += extra * (x[0] * v[1] - x[1] * v[0]);
}

/* Potential of the massive bodies from index `first` at the position of b. */
static double potential_at(const body_set *massive, int32_t first, const geo_body *b) {
    double sum = 0.0;
    for (int32_t j = first; j < massive->count; ++j) {
        const geo_body m = read_body(massive, j);
        const double dx = m.x - b->x;
        const double dy = m.y - b->y;
        const double dz = m.z - b->z;
        sum -= GEO_G * m.mass / sqrt(dx * dx + dy * dy + dz * dz);
    }
    return sum;
}

/* Potential energy that the flattening of a massive body adds, with all the other ones. */
static double flattening_energy(const geo_simulation *s, int32_t index) {
    const body_set *massive = &s->sets[GEO_MASSIVE];
    const geo_body center = read_body(massive, index);
    const flattened_body flattened = describe_flattening(&s->shapes[index], center.mass, index);
    double sum = 0.0;
    for (int32_t j = 0; j < massive->count; ++j) {
        if (j != index) {
            const geo_body b = read_body(massive, j);
            sum += b.mass *
                   flattening_potential(&flattened, b.x - center.x, b.y - center.y, b.z - center.z);
        }
    }
    return sum;
}

geo_status geo_calculate_totals(geo_simulation *s, geo_kind kind, geo_totals *totals) {
    if (!s || !is_kind(kind) || !totals) {
        return GEO_ERROR_INVALID_ARGUMENT;
    }
    update_fields(s, GEO_MASSIVE);
    update_fields(s, kind);
    const body_set *set = &s->sets[kind];
    geo_totals t = {0};
    for (int32_t i = 0; i < set->count; ++i) {
        const geo_body b = read_body(set, i);
        if (b.mass == 0.0) {
            continue;
        }
        t.mass += b.mass;
        t.momentum[0] += b.mass * b.vx;
        t.momentum[1] += b.mass * b.vy;
        t.momentum[2] += b.mass * b.vz;
        t.angular_momentum[0] += b.mass * (b.y * b.vz - b.z * b.vy);
        t.angular_momentum[1] += b.mass * (b.z * b.vx - b.x * b.vz);
        t.angular_momentum[2] += b.mass * (b.x * b.vy - b.y * b.vx);
        t.kinetic_energy += 0.5 * b.mass * (b.vx * b.vx + b.vy * b.vy + b.vz * b.vz);
        t.potential_energy +=
            b.mass * potential_at(&s->sets[GEO_MASSIVE], kind == GEO_MASSIVE ? i + 1 : 0, &b);
        if (kind == GEO_MASSIVE && s->shapes[i].radius > 0.0) {
            t.potential_energy += flattening_energy(s, i);
        }
        const body_set *massive = &s->sets[GEO_MASSIVE];
        for (int32_t h = 0; h < massive->count; ++h) {
            if (is_hole(massive, h) && (kind == GEO_SMALL || moves_around(massive, h, i))) {
                const geo_body hole = read_body(massive, h);
                add_hole_terms(&hole, &b, &t);
            }
        }
    }
    *totals = t;
    return GEO_OK;
}

geo_status geo_calculate_field(geo_simulation *s, int32_t count, const double *points,
                               double *values) {
    if (!s || count < 0 || (count > 0 && (!points || !values))) {
        return GEO_ERROR_INVALID_ARGUMENT;
    }
    for (int32_t i = 0; i < 3 * count; ++i) {
        if (!isfinite(points[i])) {
            return GEO_ERROR_INVALID_ARGUMENT;
        }
    }
    update_fields(s, GEO_MASSIVE);
    const body_set *massive = &s->sets[GEO_MASSIVE];
    for (int32_t i = 0; i < count; ++i) {
        const double *p = points + 3 * i;
        double sum[4] = {0.0};
        for (int32_t j = 0; j < massive->count; ++j) {
            const geo_body m = read_body(massive, j);
            const double dx = m.x - p[0];
            const double dy = m.y - p[1];
            const double dz = m.z - p[2];
            const double r = sqrt(dx * dx + dy * dy + dz * dz);
            const double gm = GEO_G * m.mass;
            if (r > m.radius) {
                const double gap = is_hole(massive, j) ? 1.0 - m.radius / r : 1.0;
                const double f = gm / (r * r * r) * gap * gap;
                sum[0] += f * dx;
                sum[1] += f * dy;
                sum[2] += f * dz;
                sum[3] -= gm / r;
            } else if (is_hole(massive, j)) {
                sum[3] -= gm / m.radius;
            } else if (m.radius > 0.0) {
                const double f = gm / (m.radius * m.radius * m.radius);
                sum[0] += f * dx;
                sum[1] += f * dy;
                sum[2] += f * dz;
                sum[3] -= 0.5 * f * (3.0 * m.radius * m.radius - r * r);
            }
        }
        for (int32_t k = 0; k < 4; ++k) {
            values[4 * i + k] = sum[k];
        }
    }
    return GEO_OK;
}
