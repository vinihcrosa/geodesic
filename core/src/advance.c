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
        const attractors massive = attractors_of(s);
        leapfrog_evaluate(&s->small, s->time, set->fields, &massive);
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
    /* Changing only small bodies does not touch the massive ones, whose trajectory stays exactly
     * the same. */
    if (massive->edited) {
        ias15_start(&s->massive, s->time, massive->count, massive->fields, s->shapes);
    }
    const attractors attracting = attractors_of(s);
    leapfrog_start(&s->small, s->time, small->count, small->fields, &attracting);
    massive->edited = small->edited = false;
}

/* Does one unit of work: a step of the massive bodies or, if they are ahead, of the small ones. */
static geo_status work_once(geo_simulation *s) {
    ias15 *massive = &s->massive;
    leapfrog *small = &s->small;
    if (small->count == 0) {
        ias15_forget(massive, s->time);
        return ias15_step(massive);
    }
    ias15_forget(massive, small->end);
    int32_t divisions = 0;
    double end = leapfrog_next_end(small, &divisions);
    if (massive->count > 0 && ias15_time(massive) < end) {
        if (massive->segment_count < IAS15_HISTORY) {
            return ias15_step(massive);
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
    leapfrog_step(small, divisions, &attracting);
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
                return status;
            }
        }
    }
    set_time(s, time);
    return GEO_OK;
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
