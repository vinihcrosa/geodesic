/* Coordinates the integrators and the time that the public interface shows. */
#include "simulation.h"

#include <math.h>
#include <string.h>

static attractors attractors_of(const geo_simulation *s) {
    return (attractors){&s->massive, s->sets[GEO_MASSIVE].fields[GEO_RADIUS]};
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
        ias15_start(&s->massive, s->time, massive->count, massive->fields, s->shapes);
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

/* Reports the contacts until the current time. */
static void report_contacts(geo_simulation *s) {
    detector *d = &s->contacts;
    int32_t done = 0;
    while (done < d->count && d->found[done].time <= s->time) {
        const contact *c = &d->found[done];
        ++done;
        if (s->report_count == GEO_MAX_REPORTS) {
            continue;
        }
        const double *a = c->states[0];
        const double *b = c->states[1];
        geo_collision *report = &s->reports[s->report_count];
        ++s->report_count;
        *report = (geo_collision){.time = c->time};
        double distance = 0.0;
        for (int32_t k = 0; k < 3; ++k) {
            report->normal[k] = b[k] - a[k];
            report->velocity[k] = b[3 + k] - a[3 + k];
            distance = hypot(distance, report->normal[k]);
        }
        const body_set *first = &s->sets[c->bodies[0].kind];
        const body_set *second = &s->sets[c->bodies[1].kind];
        const double r1 = first->contact[c->bodies[0].index];
        const double r2 = second->contact[c->bodies[1].index];
        for (int32_t k = 0; k < 3; ++k) {
            report->position[k] = a[k] + report->normal[k] * (r1 / (r1 + r2));
            report->normal[k] /= distance;
        }
        report->ids[0] = first->ids[c->bodies[0].index];
        report->ids[1] = second->ids[c->bodies[1].index];
    }
    memmove(d->found, d->found + done, (size_t)(d->count - done) * sizeof(contact));
    d->count -= done;
}

/* Does one unit of work: a step of the massive bodies or, if they are ahead, of the small ones. */
static geo_status work_once(geo_simulation *s) {
    ias15 *massive = &s->massive;
    leapfrog *small = &s->small;
    if (small->count == 0) {
        ias15_forget(massive, s->time);
        return step_massive(s);
    }
    ias15_forget(massive, small->end);
    int32_t divisions = small->extra;
    double end = leapfrog_next_end(small, &divisions);
    if (massive->count > 0 && ias15_time(massive) < end) {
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
        divisions = ++small->extra;
        if (leapfrog_next_end(small, &divisions) == 0.0) {
            return GEO_ERROR_STEP_TOO_SMALL;
        }
    }
    if (small->extra > 0 && small->node_count < LEAPFROG_NODES / 4) {
        --small->extra;
    }
    if (s->collisions != GEO_IGNORE_COLLISIONS) {
        detect_small(s);
    }
    return GEO_OK;
}

/* Last moment for which the state of every body is known. */
static double reached_time(const geo_simulation *s) {
    return s->small.count > 0 ? s->small.end : ias15_time(&s->massive);
}

geo_status geo_advance(geo_simulation *s, double time, int32_t max_work) {
    if (!s || !(fabs(time) <= GEO_MAX_VALUE) || time < s->time || max_work < 0) {
        return GEO_ERROR_INVALID_ARGUMENT;
    }
    apply_edits(s);
    if (s->massive.count > 0 || s->small.count > 0) {
        for (int32_t work = 0; reached_time(s) < time; ++work) {
            const geo_status status =
                max_work > 0 && work == max_work ? GEO_INCOMPLETE : work_once(s);
            if (status != GEO_OK) {
                set_time(s, reached_time(s));
                report_contacts(s);
                return status;
            }
        }
    }
    set_time(s, time);
    report_contacts(s);
    return GEO_OK;
}

geo_status geo_set_collisions(geo_simulation *s, geo_collision_mode mode) {
    if (!s || (mode != GEO_IGNORE_COLLISIONS && mode != GEO_REPORT_COLLISIONS)) {
        return GEO_ERROR_INVALID_ARGUMENT;
    }
    /* Contacts of the steps already calculated are unknown, so both groups start again. */
    update_all_fields(s);
    s->collisions = mode;
    s->sets[GEO_MASSIVE].edited = s->sets[GEO_SMALL].edited = true;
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
