/* Coordinates the integrators and the time that the public interface shows. */
#include "simulation.h"

#include <math.h>
#include <string.h>

void update_fields(geo_simulation *s, geo_kind kind) {
    body_set *set = &s->sets[kind];
    if (!set->outdated) {
        return;
    }
    set->outdated = false;
    if (kind == GEO_MASSIVE) {
        double *const x = s->massive.trial_x;
        double *const v = s->massive.trial_v;
        const size_t n = (size_t)set->count;
        ias15_evaluate(&s->massive, s->time, x, v);
        for (size_t c = 0; c < 3; ++c) {
            memcpy(set->fields[(size_t)GEO_X + c], x + c * n, n * sizeof(double));
            memcpy(set->fields[(size_t)GEO_VX + c], v + c * n, n * sizeof(double));
        }
    }
}

static void set_time(geo_simulation *s, double time) {
    if (time != s->time) {
        s->time = time;
        s->sets[GEO_MASSIVE].outdated = s->sets[GEO_MASSIVE].count > 0;
    }
}

geo_status geo_advance(geo_simulation *s, double time, int32_t max_work) {
    if (!s || !(fabs(time) <= GEO_MAX_VALUE) || time < s->time || max_work < 0) {
        return GEO_ERROR_INVALID_ARGUMENT;
    }
    ias15 *massive = &s->massive;
    body_set *set = &s->sets[GEO_MASSIVE];
    if (set->edited) {
        update_fields(s, GEO_MASSIVE);
        ias15_start(massive, s->time, set->count, set->fields);
        set->edited = false;
    }
    ias15_forget(massive, s->time);
    int32_t work = 0;
    while (set->count > 0 && ias15_time(massive) < time) {
        const geo_status status =
            max_work > 0 && work == max_work ? GEO_INCOMPLETE : ias15_step(massive);
        if (status != GEO_OK) {
            set_time(s, ias15_time(massive));
            return status;
        }
        ++work;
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

geo_status geo_set_force(geo_simulation *s, geo_force force, void *context) {
    if (!s) {
        return GEO_ERROR_INVALID_ARGUMENT;
    }
    update_fields(s, GEO_MASSIVE);
    s->massive.force = force;
    s->massive.force_context = context;
    s->sets[GEO_MASSIVE].edited = true;
    return GEO_OK;
}

double geo_massive_steps(const geo_simulation *s) { return s ? (double)s->massive.steps : 0.0; }
