#include "clock.h"

#include "simulation.h"

#include <math.h>

#define C2 (GEO_SPEED_OF_LIGHT * GEO_SPEED_OF_LIGHT)

/* Nodes and weights of Gauss and Legendre with four points, from 0 to 1. */
static const double PLACES[4] = {0.06943184420297371, 0.33000947820757187, 0.6699905217924281,
                                 0.9305681557970263};
static const double WEIGHTS[4] = {0.17392742256872693, 0.32607257743127307, 0.32607257743127307,
                                  0.17392742256872693};

/* Position and velocity of all the massive bodies at one moment. */
typedef struct {
    const double *fields[6];
} massive_view;

/*
 * How fast a clock goes, compared with the one of a distant observer at rest. Next to a black hole,
 * the time of a body with energy E m c^2 is dt (1 - rs / r) / E, and the energy of the model gives
 * E. The other bodies count with their first terms: their potential, and the speed of the hole. The
 * attraction of the body itself does not count.
 */
static double rate_of(const geo_simulation *s, const body_place *place, const double state[6],
                      const massive_view *view) {
    const body_set *massive = &s->sets[GEO_MASSIVE];
    const double *radius = massive->fields[GEO_RADIUS];
    double weak = 0.0;
    double strongest = 0.0;
    double rate = 1.0;
    double speed2 = state[3] * state[3] + state[4] * state[4] + state[5] * state[5];
    for (int32_t j = 0; j < massive->count; ++j) {
        if (place->kind == GEO_MASSIVE && place->index == j) {
            continue;
        }
        double other[6];
        for (int32_t f = 0; f < 6; ++f) {
            other[f] = view->fields[f][j];
        }
        double r2 = 0.0;
        for (int32_t c = 0; c < 3; ++c) {
            r2 += (state[c] - other[c]) * (state[c] - other[c]);
        }
        const double r = fmax(sqrt(r2), radius[j]);
        const double potential = r > 0.0 ? GEO_G * massive->fields[GEO_MASS][j] / (r * C2) : 0.0;
        weak += potential;
        if (massive->matter[j].material == GEO_BLACK_HOLE && 2.0 * potential > strongest) {
            /* Only the strongest hole has the complete formula. */
            weak += 0.5 * strongest - potential;
            strongest = 2.0 * potential;
            const double gap = fmax(1.0 - strongest, HOLE_EDGE);
            double falling = 0.0;
            double v2 = 0.0;
            speed2 = 0.0;
            for (int32_t c = 0; c < 3; ++c) {
                const double v = state[3 + c] - other[3 + c];
                falling += v * (state[c] - other[c]) / r;
                v2 += v * v;
                speed2 += other[3 + c] * other[3 + c];
            }
            const double radial2 = falling * falling;
            const double across2 = fmax(v2 - radial2, 0.0);
            rate = gap / sqrt(gap + (radial2 / (gap * gap) + across2 / gap) / C2);
        }
    }
    return rate * fmax(1.0 - weak - 0.5 * speed2 / C2, 0.0);
}

/* What a clock loses between two moments, along the curves of the integrator of its body. */
static double delay_between(geo_simulation *s, const body_place *place, double from, double until) {
    const bool massive = place->kind == GEO_MASSIVE;
    const int32_t n = s->massive.count;
    massive_view view;
    for (int32_t c = 0; c < 3; ++c) {
        view.fields[c] = s->massive.trial_x + c * n;
        view.fields[3 + c] = s->massive.trial_v + c * n;
    }
    const int32_t curves =
        massive ? s->massive.segment_count : leapfrog_curves(&s->small, place->index);
    double sum = 0.0;
    double start = from;
    for (int32_t k = 0; k < curves && start < until; ++k) {
        const double last = massive ? ias15_step_end(&s->massive, k)
                                    : leapfrog_curve_end(&s->small, place->index, k);
        const double end = k + 1 == curves ? until : fmin(last, until);
        if (!(end > start)) {
            continue;
        }
        const double h = end - start;
        for (int32_t i = 0; i < 4; ++i) {
            const double time = start + PLACES[i] * h;
            double state[6];
            if (massive) {
                ias15_locate(&s->massive, k, place->index, time, state);
            } else {
                leapfrog_locate(&s->small, place->index, k, time, state);
            }
            ias15_evaluate(&s->massive, time, s->massive.trial_x, s->massive.trial_v);
            sum += WEIGHTS[i] * h * (1.0 - rate_of(s, place, state, &view));
        }
        start = end;
    }
    return sum;
}

void follow_clocks(geo_simulation *s, double time) {
    for (int32_t k = 0; k < GEO_MAX_CLOCKS; ++k) {
        geo_clock *clock = &s->clocks[k];
        body_place place;
        if (clock->id == 0 || !clock->running) {
            continue;
        }
        if (!locate_body(s, clock->id, &place.kind, &place.index)) {
            clock->running = 0;
            continue;
        }
        if (time > s->clock_time) {
            clock->delay += delay_between(s, &place, s->clock_time, time);
        }
        clock->until = time;
    }
    s->clock_time = time;
}

geo_status geo_set_clock(geo_simulation *s, int32_t slot, const geo_clock *clock) {
    if (!s || !clock || slot < 0 || slot >= GEO_MAX_CLOCKS || clock->id < 0 ||
        clock->id >= s->next_id || !(clock->since <= s->time) || !isfinite(clock->since) ||
        !isfinite(clock->delay)) {
        return GEO_ERROR_INVALID_ARGUMENT;
    }
    geo_kind kind;
    int32_t index;
    const bool running = locate_body(s, clock->id, &kind, &index);
    const double until = running ? s->time : clock->until;
    if (!(until >= clock->since && until <= s->time)) {
        return GEO_ERROR_INVALID_ARGUMENT;
    }
    s->clocks[slot] = *clock;
    s->clocks[slot].until = until;
    s->clocks[slot].running = running;
    ++s->revision;
    return GEO_OK;
}

geo_status geo_get_clock(geo_simulation *s, int32_t slot, geo_clock *clock) {
    if (!s || !clock || slot < 0 || slot >= GEO_MAX_CLOCKS) {
        return GEO_ERROR_INVALID_ARGUMENT;
    }
    *clock = s->clocks[slot];
    body_place place;
    clock->running = clock->running && locate_body(s, clock->id, &place.kind, &place.index);
    clock->rate = 0.0;
    if (clock->running) {
        update_all_fields(s);
        massive_view view;
        double state[6];
        for (int32_t f = 0; f < 6; ++f) {
            view.fields[f] = s->sets[GEO_MASSIVE].fields[f];
            state[f] = s->sets[place.kind].fields[f][place.index];
        }
        clock->rate = rate_of(s, &place, state, &view);
    }
    return GEO_OK;
}
