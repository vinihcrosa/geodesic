#include "leapfrog.h"

#include "memory.h"

#include <math.h>
#include <string.h>

/* Names of the arrays of a state. */
enum { X, Y, Z, VX, VY, VZ, AX, AY, AZ, CHANGE };

/* Bodies processed together, so that their state stays in the fastest cache of the processor. */
#define BLOCK 512

/* The grid step can be divided this many times without losing the grid. */
#define GRID_DIVISIONS 20
#define TICKS_PER_STEP (INT64_C(1) << GRID_DIVISIONS)

/*
 * Bodies without a radius attract as if they had this one, about 15 m, to avoid a division by
 * zero.
 */
static const double SMALLEST_RADIUS = 1e-10;

/* ----------------------------------------------------------------- memory */

bool leapfrog_reserve(leapfrog *s, int32_t bodies) {
    if (!s->groups) {
        const size_t groups = 2 * (LEAPFROG_MAX_DEPTH + 1) + 1;
        s->groups = malloc(groups * sizeof *s->groups);
        if (!s->groups) {
            return false;
        }
    }
    if (bodies <= s->capacity) {
        return true;
    }
    if (!s->nodes) {
        s->nodes = malloc(LEAPFROG_NODES * sizeof *s->nodes);
        s->owner = malloc(LEAPFROG_NODES * sizeof *s->owner);
        s->order = malloc(LEAPFROG_NODES * sizeof *s->order);
        if (!s->nodes || !s->owner || !s->order) {
            free(s->nodes);
            free(s->owner);
            free(s->order);
            s->nodes = NULL;
            s->owner = s->order = NULL;
            return false;
        }
    }
    const int32_t capacity = grown_capacity(s->capacity, bodies);
    bool ok = resize_array((void **)&s->refined, (size_t)capacity, sizeof(int32_t)) &&
              resize_array((void **)&s->place, (size_t)capacity, sizeof(int32_t)) &&
              resize_array((void **)&s->first, (size_t)capacity + 1, sizeof(int32_t));
    for (int32_t f = 0; ok && f < LEAPFROG_VALUES; ++f) {
        ok = resize_doubles(&s->from[f], (size_t)capacity) &&
             resize_doubles(&s->to[f], (size_t)capacity);
    }
    if (ok) {
        s->capacity = capacity;
    }
    return ok;
}

bool leapfrog_reserve_massive(leapfrog *s, int32_t bodies) {
    if (bodies <= s->massive_capacity) {
        return true;
    }
    const int32_t capacity = grown_capacity(s->massive_capacity, bodies);
    if (!resize_doubles(&s->massive_state, 6 * (size_t)capacity)) {
        return false;
    }
    s->massive_capacity = capacity;
    return true;
}

void leapfrog_free(leapfrog *s) {
    for (int32_t f = 0; f < LEAPFROG_VALUES; ++f) {
        free(s->from[f]);
        free(s->to[f]);
    }
    free(s->refined);
    free(s->place);
    free(s->first);
    free(s->nodes);
    free(s->owner);
    free(s->order);
    free(s->groups);
    free(s->massive_state);
}

void leapfrog_copy(leapfrog *target, const leapfrog *source) {
    target->count = source->count;
    target->step = source->step;
    target->precision = source->precision;
    target->origin = source->origin;
    target->tick = source->tick;
    target->start = source->start;
    target->end = source->end;
    target->refined_count = source->refined_count;
    target->node_count = source->node_count;
    target->extra = source->extra;
    if (source->count == 0) {
        return;
    }
    const size_t bytes = (size_t)source->count * sizeof(double);
    for (int32_t f = 0; f < LEAPFROG_VALUES; ++f) {
        memcpy(target->to[f], source->to[f], bytes);
        if (source->end > source->start) { /* there is no beginning before the first step */
            memcpy(target->from[f], source->from[f], bytes);
        }
    }
    const size_t refined = (size_t)source->refined_count;
    const size_t nodes = (size_t)source->node_count;
    memcpy(target->place, source->place, (size_t)source->count * sizeof(int32_t));
    memcpy(target->refined, source->refined, refined * sizeof(int32_t));
    if (nodes > 0) {
        memcpy(target->first, source->first, (refined + 1) * sizeof(int32_t));
        memcpy(target->order, source->order, nodes * sizeof(int32_t));
        memcpy(target->nodes, source->nodes, nodes * sizeof(leapfrog_node));
    }
}

/* ----------------------------------------------------------------- forces */

/*
 * Adds the attraction of one massive body to n small ones. Written so that compilers can use
 * SIMD. Inside its radius, the body attracts like a sphere of uniform density, so the force falls
 * to zero at the center instead of growing without limit.
 *
 * It also adds the terms of the rate of change, see measure.
 */
static void add_attraction(int32_t n, const double position[3], const double velocity[3], double gm,
                           double radius_squared, const double *restrict x,
                           const double *restrict y, const double *restrict z,
                           const double *restrict vx, const double *restrict vy,
                           const double *restrict vz, double *restrict ax, double *restrict ay,
                           double *restrict az, double *restrict change,
                           double *restrict strength) {
    const double px = position[0];
    const double py = position[1];
    const double pz = position[2];
    const double pvx = velocity[0];
    const double pvy = velocity[1];
    const double pvz = velocity[2];
    for (int32_t i = 0; i < n; ++i) {
        const double dx = px - x[i];
        const double dy = py - y[i];
        const double dz = pz - z[i];
        const double dvx = pvx - vx[i];
        const double dvy = pvy - vy[i];
        const double dvz = pvz - vz[i];
        const double distance = dx * dx + dy * dy + dz * dz;
        const double r2 = distance > radius_squared ? distance : radius_squared;
        const double v2 = dvx * dvx + dvy * dvy + dvz * dvz;
        const double inverse = 1.0 / r2;
        const double pull = gm * inverse;
        const double f = pull * sqrt(inverse);
        ax[i] += f * dx;
        ay[i] += f * dy;
        az[i] += f * dz;
        change[i] += pull * (v2 * inverse + f);
        strength[i] += pull;
    }
}

/*
 * Calculates the acceleration of n small bodies, and the square of their rate of change: the mean
 * of v^2 / r^2 + GM / r^3 over the massive bodies, in which each one counts as much as it
 * attracts. A distant planet does not matter, however fast it moves. One that passes close by
 * matters more and more.
 */
static void measure(double *const state[LEAPFROG_VALUES], int32_t start, int32_t n,
                    const attractors *massive, const double *massive_state) {
    double strength[BLOCK] = {0.0};
    for (int32_t f = AX; f <= CHANGE; ++f) {
        memset(state[f] + start, 0, (size_t)n * sizeof(double));
    }
    const int32_t count = massive->trajectory->count;
    for (int32_t j = 0; j < count; ++j) {
        double position[3];
        double velocity[3];
        for (int32_t c = 0; c < 3; ++c) {
            position[c] = massive_state[c * count + j];
            velocity[c] = massive_state[(3 + c) * count + j];
        }
        const double radius = fmax(massive->radius[j], SMALLEST_RADIUS);
        add_attraction(n, position, velocity, GEO_G * massive->trajectory->mass[j], radius * radius,
                       state[X] + start, state[Y] + start, state[Z] + start, state[VX] + start,
                       state[VY] + start, state[VZ] + start, state[AX] + start, state[AY] + start,
                       state[AZ] + start, state[CHANGE] + start, strength);
    }
    double *change = state[CHANGE] + start;
    for (int32_t i = 0; i < n; ++i) {
        change[i] = strength[i] > 0.0 ? change[i] / strength[i] : 0.0;
    }
}

/*
 * Adds what black holes change in the acceleration. It depends on the velocity, which the bodies
 * had `half` days before the moment of their positions. Without holes it does nothing.
 */
static void bend(double *const state[LEAPFROG_VALUES], int32_t start, int32_t n, double half,
                 const attractors *massive, const double *massive_state) {
    const ias15 *trajectory = massive->trajectory;
    for (int32_t k = 0; k < trajectory->hole_count; ++k) {
        const hole_body *hole = &trajectory->holes[k];
        double position[3];
        double velocity[3];
        double *x[3];
        double *v[3];
        double *a[3];
        for (int32_t c = 0; c < 3; ++c) {
            position[c] = massive_state[c * trajectory->count + hole->index];
            velocity[c] = massive_state[(3 + c) * trajectory->count + hole->index];
            x[c] = state[X + c] + start;
            v[c] = state[VX + c] + start;
            a[c] = state[AX + c] + start;
        }
        bend_small(hole, position, velocity, half, n, x, v, a);
    }
}

static const double *locate_massive(leapfrog *s, const attractors *massive, double time) {
    double *const state = s->massive_state;
    if (massive->trajectory->count > 0) {
        ias15_evaluate(massive->trajectory, time, state, state + 3 * massive->trajectory->count);
    }
    return state;
}

/* ------------------------------------------------------------------- step */

static void kick_and_drift(int32_t n, double h, const double *restrict x, const double *restrict v,
                           const double *restrict a, double *restrict new_x,
                           double *restrict new_v) {
    for (int32_t i = 0; i < n; ++i) {
        new_v[i] = v[i] + 0.5 * h * a[i];
        new_x[i] = x[i] + h * new_v[i];
    }
}

static void kick(int32_t n, double h, double *restrict v, const double *restrict a) {
    for (int32_t i = 0; i < n; ++i) {
        v[i] += 0.5 * h * a[i];
    }
}

/* One kick-drift-kick step of h days, for the bodies from `start` to `start + n`. */
static void step_bodies(double *const from[LEAPFROG_VALUES], double *const to[LEAPFROG_VALUES],
                        int32_t start, int32_t n, double h, const attractors *massive,
                        const double *massive_state) {
    for (int32_t c = 0; c < 3; ++c) {
        kick_and_drift(n, h, from[X + c] + start, from[VX + c] + start, from[AX + c] + start,
                       to[X + c] + start, to[VX + c] + start);
    }
    measure(to, start, n, massive, massive_state);
    bend(to, start, n, 0.5 * h, massive, massive_state);
    for (int32_t c = 0; c < 3; ++c) {
        kick(n, h, to[VX + c] + start, to[AX + c] + start);
    }
}

/* Steps of a fragment, compared with the ones of other bodies. Nobody asks where each one is after
 * a year, but hundreds of them can turn around a planet every few hours. */
#define FRAGMENT_STEP 8.0

/* True if a step is too long for a body, from how fast its situation changes at both ends. Looking
 * at both means that going back in time would divide it in the same way. */
static bool is_too_long(const leapfrog *s, const attractors *massive, int32_t body,
                        const double change[2], double h) {
    const bool fragment = massive->traits[body].origin == GEO_FRAGMENT;
    const double precision = s->precision * (fragment ? FRAGMENT_STEP : 1.0);
    return h * h * fmax(change[0], change[1]) > precision * precision;
}

static void group_arrays(leapfrog_group *group, double *arrays[LEAPFROG_VALUES]) {
    for (int32_t f = 0; f < LEAPFROG_VALUES; ++f) {
        arrays[f] = group->values[f];
    }
}

/* Remembers the state of a body at the end of a step. Returns false without room. */
static bool remember(leapfrog *s, int32_t body, double time, const leapfrog_group *group,
                     int32_t index) {
    if (s->node_count == LEAPFROG_NODES) {
        return false;
    }
    leapfrog_node *node = &s->nodes[s->node_count];
    node->time = time;
    for (int32_t f = X; f <= AZ; ++f) {
        node->values[f] = group->values[f][index];
    }
    s->owner[s->node_count] = body;
    ++s->node_count;
    return true;
}

static void copy_body(leapfrog_group *to, int32_t to_index, const leapfrog_group *from,
                      int32_t from_index) {
    for (int32_t f = 0; f < LEAPFROG_VALUES; ++f) {
        to->values[f][to_index] = from->values[f][from_index];
    }
}

/*
 * Advances a group of bodies by h days, dividing the step of each one as many times as it needs.
 * `bodies` are their places in the list of refined ones. The recursion has a limited depth and uses
 * memory reserved in advance. Returns false if the steps do not fit in the memory.
 */
static bool refine(leapfrog *s, leapfrog_group *group, const int32_t *bodies, int32_t n,
                   double time, double h, int32_t depth, const attractors *massive) {
    leapfrog_group *result = &s->groups[2 * depth];
    leapfrog_group *rest = &s->groups[2 * depth + 1];
    double *from[LEAPFROG_VALUES];
    double *to[LEAPFROG_VALUES];
    group_arrays(group, from);
    group_arrays(result, to);
    step_bodies(from, to, 0, n, h, massive, locate_massive(s, massive, time + h));

    int32_t origin[LEAPFROG_GROUP];
    int32_t rest_bodies[LEAPFROG_GROUP];
    int32_t rest_count = 0;
    for (int32_t i = 0; i < n; ++i) {
        const double change[2] = {from[CHANGE][i], to[CHANGE][i]};
        if (depth < LEAPFROG_MAX_DEPTH && is_too_long(s, massive, bodies[i], change, h)) {
            copy_body(rest, rest_count, group, i);
            origin[rest_count] = i;
            rest_bodies[rest_count] = bodies[i];
            ++rest_count;
        } else {
            copy_body(group, i, result, i);
            if (!remember(s, bodies[i], time + h, result, i)) {
                return false;
            }
        }
    }
    if (rest_count > 0) {
        if (!refine(s, rest, rest_bodies, rest_count, time, 0.5 * h, depth + 1, massive) ||
            !refine(s, rest, rest_bodies, rest_count, time + 0.5 * h, 0.5 * h, depth + 1,
                    massive)) {
            return false;
        }
        for (int32_t i = 0; i < rest_count; ++i) {
            copy_body(group, origin[i], rest, i);
        }
    }
    return true;
}

/* Puts the steps of each refined body together, in the order of time. */
static void order_nodes(leapfrog *s) {
    memset(s->first, 0, ((size_t)s->refined_count + 1) * sizeof(int32_t));
    for (int32_t i = 0; i < s->node_count; ++i) {
        ++s->first[s->owner[i] + 1];
    }
    for (int32_t k = 0; k < s->refined_count; ++k) {
        s->first[k + 1] += s->first[k];
    }
    for (int32_t i = 0; i < s->node_count; ++i) {
        s->order[s->first[s->owner[i]]++] = i;
    }
    /* Each start is now the start of the next body. */
    for (int32_t k = s->refined_count; k > 0; --k) {
        s->first[k] = s->first[k - 1];
    }
    s->first[0] = 0;
}

/* Repeats the last step, of h days, only for the bodies that need shorter steps. */
static bool refine_listed(leapfrog *s, double h, const attractors *massive) {
    leapfrog_group *group = &s->groups[2 * (LEAPFROG_MAX_DEPTH + 1)];
    s->node_count = 0;
    for (int32_t start = 0; start < s->refined_count; start += LEAPFROG_GROUP) {
        const int32_t left = s->refined_count - start;
        const int32_t n = left < LEAPFROG_GROUP ? left : LEAPFROG_GROUP;
        int32_t bodies[LEAPFROG_GROUP];
        for (int32_t i = 0; i < n; ++i) {
            bodies[i] = start + i;
        }
        for (int32_t f = 0; f < LEAPFROG_VALUES; ++f) {
            for (int32_t i = 0; i < n; ++i) {
                group->values[f][i] = s->from[f][s->refined[start + i]];
            }
        }
        if (!refine(s, group, bodies, n, s->start, h, 0, massive)) {
            return false;
        }
        for (int32_t f = 0; f < LEAPFROG_VALUES; ++f) {
            for (int32_t i = 0; i < n; ++i) {
                s->to[f][s->refined[start + i]] = group->values[f][i];
            }
        }
    }
    order_nodes(s);
    return true;
}

double leapfrog_next_end(const leapfrog *s, int32_t *divisions) {
    /* A longer step can only start where the grid of that length has a point. */
    int32_t needed = 0;
    while (s->tick % (TICKS_PER_STEP >> needed) != 0) {
        ++needed;
    }
    *divisions = *divisions > needed ? *divisions : needed;
    if (*divisions > GRID_DIVISIONS) {
        return 0.0;
    }
    const int64_t end = s->tick + (TICKS_PER_STEP >> *divisions);
    return s->origin + (double)end * (s->step / (double)TICKS_PER_STEP);
}

static void exchange_ends(leapfrog *s) {
    for (int32_t f = 0; f < LEAPFROG_VALUES; ++f) {
        double *const previous = s->from[f];
        s->from[f] = s->to[f];
        s->to[f] = previous;
    }
}

static bool step_until(leapfrog *s, double end, double h, const attractors *massive) {
    /* A step that fails is repeated from its start, so what was known before it is lost. */
    exchange_ends(s);
    const double previous = s->start;
    s->start = s->end;
    s->end = end;
    s->refined_count = 0;

    const double *massive_state = locate_massive(s, massive, end);
    for (int32_t start = 0; start < s->count; start += BLOCK) {
        const int32_t left = s->count - start;
        const int32_t n = left < BLOCK ? left : BLOCK;
        step_bodies(s->from, s->to, start, n, h, massive, massive_state);
        for (int32_t i = start; i < start + n; ++i) {
            const double change[2] = {s->from[CHANGE][i], s->to[CHANGE][i]};
            const bool short_steps = is_too_long(s, massive, i, change, h);
            s->place[i] = short_steps ? s->refined_count : -1;
            if (short_steps) {
                s->refined[s->refined_count] = i;
                ++s->refined_count;
            }
        }
    }
    if (refine_listed(s, h, massive)) {
        return true;
    }
    exchange_ends(s);
    s->end = s->start;
    s->start = previous;
    s->refined_count = s->node_count = 0;
    return false;
}

bool leapfrog_step(leapfrog *s, int32_t divisions, const attractors *massive) {
    const double end = leapfrog_next_end(s, &divisions);
    if (!step_until(s, end, s->step / (double)(INT64_C(1) << divisions), massive)) {
        return false;
    }
    s->tick += TICKS_PER_STEP >> divisions;
    return true;
}

bool leapfrog_step_to(leapfrog *s, double end, const attractors *massive) {
    return step_until(s, end, end - s->end, massive);
}

void leapfrog_start(leapfrog *s, double time, int32_t count, double *const fields[GEO_FIELD_COUNT],
                    const attractors *massive) {
    s->count = count;
    s->origin = s->start = s->end = time;
    s->tick = 0;
    s->refined_count = 0;
    s->node_count = 0;
    for (int32_t i = 0; i < count; ++i) {
        s->place[i] = -1;
    }
    for (int32_t f = X; f <= VZ; ++f) {
        if (count > 0) {
            memcpy(s->to[f], fields[GEO_X + f], (size_t)count * sizeof(double));
        }
    }
    const double *massive_state = locate_massive(s, massive, time);
    for (int32_t start = 0; start < count; start += BLOCK) {
        const int32_t left = count - start;
        const int32_t n = left < BLOCK ? left : BLOCK;
        measure(s->to, start, n, massive, massive_state);
        bend(s->to, start, n, 0.0, massive, massive_state);
    }
}

/* ------------------------------------------------------------- trajectory */

/* Curve of fifth degree with the position, velocity and acceleration of both ends of a step. */
static void interpolate(int32_t n, double h, double u, const double *restrict x0,
                        const double *restrict v0, const double *restrict a0,
                        const double *restrict x1, const double *restrict v1,
                        const double *restrict a1, double *restrict x, double *restrict v) {
    const double inverse = 1.0 / h;
    for (int32_t i = 0; i < n; ++i) {
        const double moved = x1[i] - x0[i];
        const double p0 = h * v0[i];
        const double p1 = h * v1[i];
        const double q0 = 0.5 * h * h * a0[i];
        const double q1 = 0.5 * h * h * a1[i];
        const double c3 = 10.0 * moved - 6.0 * p0 - 4.0 * p1 - 3.0 * q0 + q1;
        const double c4 = -15.0 * moved + 8.0 * p0 + 7.0 * p1 + 3.0 * q0 - 2.0 * q1;
        const double c5 = 6.0 * moved - 3.0 * (p0 + p1) - q0 + q1;
        x[i] = x0[i] + u * (p0 + u * (q0 + u * (c3 + u * (c4 + u * c5))));
        v[i] = inverse * (p0 + u * (2.0 * q0 + u * (3.0 * c3 + u * (4.0 * c4 + u * 5.0 * c5))));
    }
}

int32_t leapfrog_curves(const leapfrog *s, int32_t body) {
    const int32_t k = s->place[body];
    return k < 0 ? 1 : s->first[k + 1] - s->first[k];
}

double leapfrog_curve_end(const leapfrog *s, int32_t body, int32_t curve) {
    const int32_t k = s->place[body];
    if (k < 0 || s->first[k] + curve + 1 == s->first[k + 1]) {
        return s->end;
    }
    return s->nodes[s->order[s->first[k] + curve]].time;
}

/* State of a body at the start (curve - 1) or at the end of a curve. */
static double read_end(const leapfrog *s, int32_t body, int32_t curve, double values[9]) {
    const int32_t k = s->place[body];
    double *const *state = curve < 0 ? s->from : s->to;
    if (curve < 0 || k < 0) {
        for (int32_t f = X; f <= AZ; ++f) {
            values[f] = state[f][body];
        }
        return curve < 0 ? s->start : s->end;
    }
    const leapfrog_node *node = &s->nodes[s->order[s->first[k] + curve]];
    memcpy(values, node->values, sizeof node->values);
    return leapfrog_curve_end(s, body, curve);
}

void leapfrog_locate(const leapfrog *s, int32_t body, int32_t curve, double time, double state[6]) {
    double a[9];
    double b[9];
    const double start = read_end(s, body, curve - 1, a);
    const double end = read_end(s, body, curve, b);
    const double h = end - start;
    for (int32_t c = 0; c < 3; ++c) {
        interpolate(1, h, (time - start) / h, &a[X + c], &a[VX + c], &a[AX + c], &b[X + c],
                    &b[VX + c], &b[AX + c], &state[c], &state[3 + c]);
    }
}

void leapfrog_evaluate(const leapfrog *s, double time, double *const fields[GEO_FIELD_COUNT]) {
    if (time >= s->end) {
        for (int32_t f = X; f <= VZ; ++f) {
            memcpy(fields[GEO_X + f], s->to[f], (size_t)s->count * sizeof(double));
        }
        return;
    }
    const double h = s->end - s->start;
    const double u = (time - s->start) / h;
    for (int32_t start = 0; start < s->count; start += BLOCK) {
        const int32_t left = s->count - start;
        const int32_t n = left < BLOCK ? left : BLOCK;
        for (int32_t c = 0; c < 3; ++c) {
            interpolate(n, h, u, s->from[X + c] + start, s->from[VX + c] + start,
                        s->from[AX + c] + start, s->to[X + c] + start, s->to[VX + c] + start,
                        s->to[AX + c] + start, fields[GEO_X + c] + start,
                        fields[GEO_VX + c] + start);
        }
    }
    /* A single curve would miss what happened during a close encounter. */
    for (int32_t k = 0; k < s->refined_count; ++k) {
        const int32_t body = s->refined[k];
        int32_t low = 0;
        int32_t high = s->first[k + 1] - s->first[k] - 1;
        while (low < high) {
            const int32_t middle = (low + high) / 2;
            if (leapfrog_curve_end(s, body, middle) < time) {
                low = middle + 1;
            } else {
                high = middle;
            }
        }
        double state[6];
        leapfrog_locate(s, body, low, time, state);
        for (int32_t f = 0; f < 6; ++f) {
            fields[GEO_X + f][body] = state[f];
        }
    }
}
