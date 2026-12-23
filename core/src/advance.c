/* Coordinates the integrators and the time that the public interface shows. */
#include "clock.h"
#include "memory.h"
#include "resolve.h"
#include "simulation.h"
#include "vector.h"

#include <math.h>
#include <string.h>

static attractors attractors_of(const geo_simulation *s) {
    return (attractors){&s->massive, s->sets[GEO_MASSIVE].fields[GEO_RADIUS],
                        s->sets[GEO_SMALL].traits};
}

void update_fields(geo_simulation *s, geo_kind kind) {
    body_set *set = &s->sets[kind];
    if (!set->outdated) {
        return;
    }
    set->outdated = false;
    if (kind == GEO_SMALL) {
        leapfrog_evaluate(&s->small, s->time, set->fields);
        return;
    }
    double *const x = s->massive.trial_x;
    double *const v = s->massive.trial_v;
    const size_t n = (size_t)set->count;
    ias15_evaluate(&s->massive, s->time, x, v);
    for (size_t c = 0; c < 3; ++c) {
        memcpy(set->fields[(size_t)GEO_X + c], x + c * n, n * sizeof(double));
        memcpy(set->fields[(size_t)GEO_VX + c], v + c * n, n * sizeof(double));
    }
}

void update_all_fields(geo_simulation *s) {
    update_fields(s, GEO_SMALL);
    update_fields(s, GEO_MASSIVE);
}

static void set_time(geo_simulation *s, double time) {
    if (time != s->time) {
        s->time = time;
        for (int32_t k = 0; k < GEO_KIND_COUNT; ++k) {
            s->sets[k].outdated = s->sets[k].count > 0;
        }
    }
}

/* Gives the changes made from outside to the integrators. */
static void apply_edits(geo_simulation *s) {
    body_set *massive = &s->sets[GEO_MASSIVE];
    body_set *small = &s->sets[GEO_SMALL];
    if (!massive->edited && !small->edited) {
        return;
    }
    detector_forget(&s->contacts, massive->edited);
    /* Changing only small bodies does not touch the massive ones, whose trajectory stays exactly
     * the same. */
    if (massive->edited) {
        ias15_start(&s->massive, s->time, massive->count, massive->fields, s->shapes,
                    massive->matter);
    }
    const attractors attracting = attractors_of(s);
    leapfrog_start(&s->small, s->time, small->count, small->fields, &attracting);
    massive->edited = small->edited = false;
}

/* Advances the massive bodies by one step and looks for contacts between them. */
static geo_status step_massive(geo_simulation *s) {
    const geo_status status = ias15_step(&s->massive);
    if (status == GEO_OK && s->collisions != GEO_IGNORE_COLLISIONS) {
        detect_massive(s);
    }
    return status;
}

static void remove_contacts(detector *d, int32_t count) {
    memmove(d->found, d->found + count, (size_t)(d->count - count) * sizeof(contact));
    d->count -= count;
}

/* Reports the contacts until the current time, when they do not change the bodies. */
static void report_contacts(geo_simulation *s) {
    detector *d = &s->contacts;
    int32_t done = 0;
    while (s->collisions == GEO_REPORT_COLLISIONS && done < d->count &&
           d->found[done].time <= s->time) {
        const contact *c = &d->found[done];
        ++done;
        const double *a = c->states[0];
        const double *b = c->states[1];
        geo_collision report = {.time = c->time};
        double distance = 0.0;
        double seen[2];
        for (int32_t k = 0; k < 2; ++k) {
            const body_set *set = &s->sets[c->bodies[k].kind];
            const int32_t index = c->bodies[k].index;
            seen[k] = set->contact[index];
            report.ids[k] = set->ids[index];
            report.masses[k] = set->fields[GEO_MASS][index];
            report.radii[k] = set->fields[GEO_RADIUS][index];
            report.materials[k] = (int32_t)set->matter[index].material;
        }
        for (int32_t k = 0; k < 3; ++k) {
            report.normal[k] = b[k] - a[k];
            report.velocity[k] = b[3 + k] - a[3 + k];
            distance = hypot(distance, report.normal[k]);
        }
        for (int32_t k = 0; k < 3; ++k) {
            report.position[k] = a[k] + report.normal[k] * (seen[0] / (seen[0] + seen[1]));
            report.normal[k] /= distance;
        }
        int32_t torn = 0;
        if (tears_apart(s, c->bodies, distance, &torn)) {
            report.outcome = GEO_TORN;
            report.source = torn;
        }
        report_collision(s, &report);
    }
    remove_contacts(d, done);
}

/* The first contact between massive bodies that is waiting to be resolved, or NULL. */
static const contact *massive_contact(const geo_simulation *s) {
    for (int32_t i = 0; i < s->contacts.count && s->collisions == GEO_RESOLVE_COLLISIONS; ++i) {
        const contact *c = &s->contacts.found[i];
        if (c->bodies[0].kind == GEO_MASSIVE && c->bodies[1].kind == GEO_MASSIVE) {
            return c;
        }
    }
    return NULL;
}

/*
 * Takes the small bodies to the moment of an impact between massive ones, whose trajectories are
 * not valid after it.
 */
static geo_status follow_until(geo_simulation *s, double time) {
    leapfrog *small = &s->small;
    const attractors attracting = attractors_of(s);
    double end = time;
    while (!leapfrog_step_to(small, end, &attracting)) {
        end = small->end + 0.5 * (end - small->end);
        if (!(end > small->end)) {
            return GEO_ERROR_STEP_TOO_SMALL;
        }
    }
    detect_small(s);
    return GEO_OK;
}

/* Does one unit of work: a step of the massive bodies or, if they are ahead, of the small ones. */
static geo_status work_once(geo_simulation *s) {
    ias15 *massive = &s->massive;
    leapfrog *small = &s->small;
    if (small->count == 0) {
        ias15_forget(massive, s->time);
        return step_massive(s);
    }
    if (massive->count > 0 && ias15_time(massive) < small->end) {
        ias15_forget(massive, ias15_time(massive));
        return step_massive(s);
    }
    ias15_forget(massive, small->end);
    int32_t divisions = small->extra;
    double end = leapfrog_next_end(small, &divisions);
    if (massive->count > 0 && ias15_time(massive) < end) {
        const contact *waiting = massive_contact(s);
        if (waiting) {
            return follow_until(s, waiting->time);
        }
        if (massive->segment_count < IAS15_HISTORY) {
            return step_massive(s);
        }
        /* The massive bodies need very short steps and their memory is full. The small ones
         * follow as far as it goes. */
        while (ias15_time(massive) < end) {
            ++divisions;
            end = leapfrog_next_end(small, &divisions);
            if (end == 0.0) {
                return GEO_ERROR_STEP_TOO_SMALL;
            }
        }
    }
    const attractors attracting = attractors_of(s);
    while (!leapfrog_step(small, divisions, &attracting)) {
        /* The grid may have asked for more divisions than those. */
        divisions += small->missing;
        if (leapfrog_next_end(small, &divisions) == 0.0) {
            return GEO_ERROR_STEP_TOO_SMALL;
        }
        small->extra = divisions;
    }
    if (small->extra > 0 && leapfrog_has_room(small)) {
        --small->extra;
    }
    if (s->collisions != GEO_IGNORE_COLLISIONS) {
        detect_small(s);
    }
    return GEO_OK;
}

/* Last moment for which the state of every body is known. */
static double reached_time(const geo_simulation *s) {
    const double massive = ias15_time(&s->massive);
    /* The massive bodies are behind after a capture. */
    return s->small.count == 0                              ? massive
           : s->massive.count > 0 && massive < s->small.end ? massive
                                                            : s->small.end;
}

/* Time until which nothing is missing: the next impact changes everything after it. */
static double valid_time(const geo_simulation *s) {
    const double reached = reached_time(s);
    const detector *d = &s->contacts;
    return s->collisions == GEO_RESOLVE_COLLISIONS && d->count > 0 ? fmin(d->found[0].time, reached)
                                                                   : reached;
}

/* A black hole does not notice a body with less than this part of its mass. */
#define LIGHT 1e-6

/* True if the contact is the end of a light body in a black hole. */
static bool is_quiet(const geo_simulation *s, const contact *c, double distance) {
    int32_t torn;
    if (c->bodies[0].kind != GEO_MASSIVE || c->bodies[1].kind != GEO_SMALL ||
        tears_apart(s, c->bodies, distance, &torn)) {
        return false;
    }
    const body_set *massive = &s->sets[GEO_MASSIVE];
    const int32_t hole = c->bodies[0].index;
    return massive->matter[hole].material == GEO_BLACK_HOLE &&
           s->sets[GEO_SMALL].fields[GEO_MASS][c->bodies[1].index] <=
               LIGHT * massive->fields[GEO_MASS][hole];
}

/*
 * Gives a capture to the integrators, without starting the small bodies again: thousands of them
 * can fall into a hole in a moment. The hole changes so little that the step that they have already
 * made stays valid. The massive bodies start from the new state and reach the small ones again.
 */
static void continue_without(geo_simulation *s, int32_t removed) {
    body_set *massive = &s->sets[GEO_MASSIVE];
    detector_remove_small(&s->contacts, removed, s->small.count - 1);
    leapfrog_remove(&s->small, removed);
    s->sets[GEO_SMALL].edited = false;
    if (massive->edited) {
        detector_forget_massive(&s->contacts);
        ias15_start(&s->massive, s->time, massive->count, massive->fields, s->shapes,
                    massive->matter);
        massive->edited = false;
    }
    if (s->contacts.count == 0 && s->contacts.incomplete) {
        s->sets[GEO_SMALL].edited = true;
        apply_edits(s);
    }
}

/* Resolves the next impact, which is at a moment that every body has reached. */
static void resolve_next(geo_simulation *s) {
    const contact *c = &s->contacts.found[0];
    double apart[3];
    for (int32_t k = 0; k < 3; ++k) {
        apart[k] = c->states[1][k] - c->states[0][k];
    }
    const bool quiet = is_quiet(s, c, length(apart));
    const int32_t fallen = c->bodies[1].index;
    int32_t ids[2];
    for (int32_t k = 0; k < 2; ++k) {
        ids[k] = s->sets[c->bodies[k].kind].ids[c->bodies[k].index];
    }
    follow_clocks(s, fmax(c->time, s->time));
    set_time(s, fmax(c->time, s->time));
    remove_contacts(&s->contacts, 1);
    update_all_fields(s);
    resolve_contact(s, ids);
    if (quiet) {
        continue_without(s, fallen);
    } else {
        apply_edits(s);
    }
}

geo_status geo_advance(geo_simulation *s, double time, int32_t max_work) {
    if (!s || !(fabs(time) <= GEO_MAX_VALUE) || time < s->time || max_work < 0) {
        return GEO_ERROR_INVALID_ARGUMENT;
    }
    apply_edits(s);
    for (int32_t work = 0; s->massive.count > 0 || s->small.count > 0; ++work) {
        const double valid = valid_time(s);
        const bool impact = valid <= time && s->contacts.count > 0 &&
                            s->collisions == GEO_RESOLVE_COLLISIONS &&
                            s->contacts.found[0].time <= valid;
        if (!impact && valid >= time) {
            break;
        }
        geo_status status = GEO_OK;
        if (max_work > 0 && work == max_work) {
            status = GEO_INCOMPLETE;
        } else if (impact) {
            resolve_next(s);
        } else {
            /* The next step replaces the last one, where the clocks read how the bodies moved. */
            follow_clocks(s, valid);
            status = work_once(s);
        }
        if (status != GEO_OK) {
            follow_clocks(s, valid_time(s));
            set_time(s, valid_time(s));
            report_contacts(s);
            return status;
        }
    }
    follow_clocks(s, time);
    set_time(s, time);
    report_contacts(s);
    return GEO_OK;
}

geo_status geo_restart(geo_simulation *s) {
    if (!s) {
        return GEO_ERROR_INVALID_ARGUMENT;
    }
    update_all_fields(s);
    /* What the last steps taught, which an impact keeps because the next one is usually close. */
    s->small.extra = 0;
    settle_disks(s);
    s->sets[GEO_MASSIVE].edited = s->sets[GEO_SMALL].edited = true;
    ++s->revision;
    return GEO_OK;
}

geo_status geo_set_collisions(geo_simulation *s, geo_collision_mode mode) {
    if (!s || (int32_t)mode < 0 || mode > GEO_RESOLVE_COLLISIONS) {
        return GEO_ERROR_INVALID_ARGUMENT;
    }
    s->collisions = mode;
    s->contacts.overlapping = mode == GEO_RESOLVE_COLLISIONS;
    /* Contacts of the steps already calculated are unknown, so both groups start again. */
    return geo_restart(s);
}

geo_status geo_set_mass_limit(geo_simulation *s, double mass) {
    if (!s || !(mass >= 0.0) || !(mass <= GEO_MAX_VALUE)) {
        return GEO_ERROR_INVALID_ARGUMENT;
    }
    s->mass_limit = mass;
    return GEO_OK;
}

geo_status geo_set_fragments(geo_simulation *s, const geo_fragment_limits *limits) {
    if (!s || !limits || limits->each < 0 || limits->each > GEO_MAX_PIECES || limits->total < 0 ||
        limits->total > GEO_MAX_SMALL || limits->stream < 0 || limits->stream > GEO_MAX_STREAM ||
        limits->stream_total < limits->stream || limits->stream_total > GEO_MAX_SMALL) {
        return GEO_ERROR_INVALID_ARGUMENT;
    }
    if (limits->each > s->fragments.each &&
        !resize_array((void **)&s->pieces, (size_t)limits->each, sizeof(piece))) {
        return GEO_ERROR_OUT_OF_MEMORY;
    }
    s->fragments = *limits;
    return GEO_OK;
}

geo_status geo_get_losses(const geo_simulation *s, geo_losses *losses) {
    if (!s || !losses) {
        return GEO_ERROR_INVALID_ARGUMENT;
    }
    *losses = s->losses;
    return GEO_OK;
}

int32_t geo_take_collisions(geo_simulation *s, geo_collision *collisions, int32_t max) {
    if (!s || !collisions || max < 0) {
        return GEO_ERROR_INVALID_ARGUMENT;
    }
    const int32_t taken = s->report_count < max ? s->report_count : max;
    memcpy(collisions, s->reports, (size_t)taken * sizeof(geo_collision));
    s->report_count -= taken;
    memmove(s->reports, s->reports + taken, (size_t)s->report_count * sizeof(geo_collision));
    return taken;
}

geo_status geo_set_minimum_step(geo_simulation *s, double days) {
    if (!s || !(days > 0.0) || !(days <= 1.0)) {
        return GEO_ERROR_INVALID_ARGUMENT;
    }
    s->massive.minimum_step = days;
    return GEO_OK;
}

geo_status geo_set_small_step(geo_simulation *s, double days) {
    if (!s || !(days > 0.0) || !(days <= GEO_MAX_VALUE)) {
        return GEO_ERROR_INVALID_ARGUMENT;
    }
    update_all_fields(s);
    s->small.step = days;
    s->sets[GEO_SMALL].edited = true;
    return GEO_OK;
}

geo_status geo_set_small_precision(geo_simulation *s, double precision) {
    if (!s || !(precision > 0.0) || !(precision <= 0.1)) {
        return GEO_ERROR_INVALID_ARGUMENT;
    }
    update_all_fields(s);
    s->small.precision = precision;
    s->sets[GEO_SMALL].edited = true;
    return GEO_OK;
}

geo_status geo_set_near_tolerance(geo_simulation *s, double tolerance) {
    if (!s || !(tolerance >= 1e-13) || !(tolerance <= 1e-3)) {
        return GEO_ERROR_INVALID_ARGUMENT;
    }
    update_all_fields(s);
    s->small.tolerance = tolerance;
    s->sets[GEO_SMALL].edited = true;
    return GEO_OK;
}

geo_status geo_set_force(geo_simulation *s, geo_force force, void *context) {
    if (!s) {
        return GEO_ERROR_INVALID_ARGUMENT;
    }
    update_all_fields(s);
    s->massive.force = force;
    s->massive.force_context = context;
    s->sets[GEO_MASSIVE].edited = true;
    return GEO_OK;
}

double geo_massive_steps(const geo_simulation *s) { return s ? (double)s->massive.steps : 0.0; }
