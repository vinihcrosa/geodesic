#include "ias15.h"

#include "memory.h"
#include "radau.h"

#include <float.h>
#include <math.h>
#include <string.h>

#define TERMS IAS15_TERMS

/* Values stored for each coordinate of a step: position, velocity, acceleration and series. */
#define SEGMENT_VALUES (3 + TERMS)

/* The precision parameter of the paper, 1e-9, as the seventh root of 5040 * 1e-9. */
static const double PRECISION = 0.1750670293219;

/* A step can be at most four times longer or shorter than the previous one. */
static const double MAX_CHANGE = 4.0;

/* Limits of the loop that solves the implicit equations. */
static const int32_t MAX_ITERATIONS = 12;
static const double CONVERGED = 1e-16;
static const double NOT_CONVERGED = 1e-4;

/* First step when nothing suggests a better one, in days. */
static const double DEFAULT_STEP = 1e-3;
static const double LONGEST_STEP = 1e5;

/* Factors that appear when the acceleration series is integrated once and twice. */
static const double TO_VELOCITY[TERMS] = {1.0 / 2, 1.0 / 3, 1.0 / 4, 1.0 / 5,
                                          1.0 / 6, 1.0 / 7, 1.0 / 8};
static const double TO_POSITION[TERMS] = {1.0 / 6,  1.0 / 12, 1.0 / 20, 1.0 / 30,
                                          1.0 / 42, 1.0 / 56, 1.0 / 72};

/* ----------------------------------------------------------------- memory */

/* Gives each vector a part of one block of memory. Returns the number of values used. */
static size_t assign(ias15 *s, double *storage, size_t capacity) {
    double **const vectors[] = {&s->x,       &s->x_low,   &s->v,       &s->v_low, &s->a,
                                &s->trial_x, &s->trial_v, &s->trial_a, &s->pull};
    double **const scalars[] = {&s->mass, &s->strength, &s->trial_strength};
    double **const series[] = {s->b, s->predicted, s->trial_b, s->trial_predicted, s->g};
    size_t used = 0;
    for (size_t i = 0; i < sizeof vectors / sizeof *vectors; ++i, used += 3 * capacity) {
        *vectors[i] = storage ? storage + used : NULL;
    }
    for (size_t i = 0; i < sizeof scalars / sizeof *scalars; ++i, used += capacity) {
        *scalars[i] = storage ? storage + used : NULL;
    }
    for (size_t i = 0; i < sizeof series / sizeof *series; ++i) {
        for (size_t k = 0; k < TERMS; ++k, used += 3 * capacity) {
            series[i][k] = storage ? storage + used : NULL;
        }
    }
    s->history = storage ? storage + used : NULL;
    return used + (size_t)IAS15_HISTORY * SEGMENT_VALUES * 3 * capacity;
}

bool ias15_reserve(ias15 *s, int32_t bodies) {
    if (bodies <= s->capacity) {
        return true;
    }
    /* The values are not moved: a change in the list of bodies always starts again. */
    const int32_t capacity = grown_capacity(s->capacity, bodies);
    ias15 layout = {0};
    double *storage = malloc(assign(&layout, NULL, (size_t)capacity) * sizeof(double));
    if (!storage) {
        return false;
    }
    if (!resize_array((void **)&s->flattened, (size_t)capacity, sizeof(flattened_body)) ||
        !resize_array((void **)&s->holes, (size_t)capacity, sizeof(hole_body))) {
        free(storage);
        return false;
    }
    free(s->storage);
    s->storage = storage;
    s->capacity = capacity;
    (void)assign(s, storage, (size_t)capacity);
    return true;
}

void ias15_free(ias15 *s) {
    free(s->storage);
    free(s->flattened);
    free(s->holes);
}

static double *segment_values(const ias15 *s, int32_t slot) {
    return s->history + (size_t)slot * SEGMENT_VALUES * 3 * (size_t)s->capacity;
}

void ias15_copy(ias15 *target, const ias15 *source) {
    const size_t n = (size_t)source->count;
    double *const targets[] = {target->x, target->x_low, target->v, target->v_low, target->a};
    double *const sources[] = {source->x, source->x_low, source->v, source->v_low, source->a};

    target->count = source->count;
    target->flattened_count = source->flattened_count;
    target->hole_count = source->hole_count;
    target->minimum_step = source->minimum_step;
    target->force = source->force;
    target->force_context = source->force_context;
    target->time = source->time;
    target->closest_rate = source->closest_rate;
    target->next_step = source->next_step;
    target->last_step = source->last_step;
    target->steps = source->steps;
    target->first_segment = 0;
    target->segment_count = source->segment_count;
    if (n == 0) {
        return;
    }
    memcpy(target->mass, source->mass, n * sizeof(double));
    memcpy(target->flattened, source->flattened,
           (size_t)source->flattened_count * sizeof(flattened_body));
    memcpy(target->holes, source->holes, (size_t)source->hole_count * sizeof(hole_body));
    memcpy(target->strength, source->strength, n * sizeof(double));
    for (size_t i = 0; i < sizeof targets / sizeof *targets; ++i) {
        memcpy(targets[i], sources[i], 3 * n * sizeof(double));
    }
    if (source->last_step > 0.0) { /* there is no series before the first step */
        for (int32_t k = 0; k < TERMS; ++k) {
            memcpy(target->b[k], source->b[k], 3 * n * sizeof(double));
            memcpy(target->predicted[k], source->predicted[k], 3 * n * sizeof(double));
        }
    }
    for (int32_t i = 0; i < source->segment_count; ++i) {
        const int32_t slot = (source->first_segment + i) % IAS15_HISTORY;
        target->segments[i] = source->segments[slot];
        memcpy(segment_values(target, i), segment_values(source, slot),
               3 * SEGMENT_VALUES * n * sizeof(double));
    }
}

/* ----------------------------------------------------------------- forces */

/* Newtonian attraction between every pair of bodies. */
static void attract(int32_t n, const double *restrict mass, const double *restrict position,
                    double *restrict acceleration) {
    const double *restrict x = position;
    const double *restrict y = position + n;
    const double *restrict z = position + 2 * n;
    double *restrict ax = acceleration;
    double *restrict ay = acceleration + n;
    double *restrict az = acceleration + 2 * n;
    for (int32_t i = 0; i < 3 * n; ++i) {
        acceleration[i] = 0.0;
    }
    for (int32_t i = 0; i < n; ++i) {
        const double gm = GEO_G * mass[i];
        double sum_x = 0.0;
        double sum_y = 0.0;
        double sum_z = 0.0;
        for (int32_t j = i + 1; j < n; ++j) {
            const double dx = x[j] - x[i];
            const double dy = y[j] - y[i];
            const double dz = z[j] - z[i];
            const double r2 = dx * dx + dy * dy + dz * dz;
            const double inverse = 1.0 / (r2 * sqrt(r2));
            const double to_i = GEO_G * mass[j] * inverse;
            const double to_j = gm * inverse;
            sum_x += to_i * dx;
            sum_y += to_i * dy;
            sum_z += to_i * dz;
            ax[j] -= to_j * dx;
            ay[j] -= to_j * dy;
            az[j] -= to_j * dz;
        }
        ax[i] += sum_x;
        ay[i] += sum_y;
        az[i] += sum_z;
    }
}

flattened_body describe_flattening(const geo_shape *shape, double mass, int32_t index) {
    const double r2 = shape->radius * shape->radius;
    const double gm = GEO_G * mass;
    return (flattened_body){index,
                            gm * shape->j2 * r2,
                            gm * shape->j4 * r2 * r2,
                            {shape->pole[0], shape->pole[1], shape->pole[2]}};
}

/*
 * The field of a body with symmetry around its pole is a series of Legendre polynomials P:
 *
 *   U = -G M / r * (1 - J2 (R / r)^2 P2(s) - J4 (R / r)^4 P4(s))
 *
 * where s is the sine of the latitude. Only the part added by J2 and J4 is calculated here.
 */
double flattening_potential(const flattened_body *body, double dx, double dy, double dz) {
    const double r2 = dx * dx + dy * dy + dz * dz;
    const double r = sqrt(r2);
    const double s = (body->pole[0] * dx + body->pole[1] * dy + body->pole[2] * dz) / r;
    const double s2 = s * s;
    const double p2 = 0.5 * (3.0 * s2 - 1.0);
    const double p4 = 0.125 * ((35.0 * s2 - 30.0) * s2 + 3.0);
    return (body->second * p2 + body->fourth * p4 / r2) / (r2 * r);
}

/*
 * Adds what the flattening changes in the attraction between a body and all the others: the
 * gradient of the potential above. The reaction acts on the flattened body, so the total momentum
 * does not change.
 */
static void attract_flattened(const flattened_body *body, int32_t n, const double *restrict mass,
                              const double *restrict position, double *restrict pull,
                              double *restrict acceleration) {
    const double *restrict x = position;
    const double *restrict y = position + n;
    const double *restrict z = position + 2 * n;
    const int32_t i = body->index;
    const double px = body->pole[0];
    const double py = body->pole[1];
    const double pz = body->pole[2];
    /* Without branches or sums, so that the compiler can use vectors. */
    for (int32_t j = 0; j < n; ++j) {
        const double dx = x[j] - x[i];
        const double dy = y[j] - y[i];
        const double dz = z[j] - z[i];
        const double inverse2 = 1.0 / (dx * dx + dy * dy + dz * dz);
        const double inverse = sqrt(inverse2);
        const double s = (px * dx + py * dy + pz * dz) * inverse;
        const double s2 = s * s;
        const double second = body->second * inverse2 * inverse2;
        const double fourth = body->fourth * inverse2 * inverse2 * inverse2;
        /* Derivatives of P2 and P4 along the pole, and of P3 and P5 away from the body. */
        const double along = (second * 3.0 + fourth * (17.5 * s2 - 7.5)) * s;
        const double away =
            (second * (7.5 * s2 - 1.5) + fourth * ((39.375 * s2 - 26.25) * s2 + 1.875)) * inverse;
        pull[j] = away * dx - along * px;
        pull[n + j] = away * dy - along * py;
        pull[2 * n + j] = away * dz - along * pz;
    }
    for (int32_t c = 0; c < 3; ++c) {
        double *restrict axis = pull + c * n;
        double reaction = 0.0;
        axis[i] = 0.0; /* the distance from the body to itself is zero */
        for (int32_t j = 0; j < n; ++j) {
            acceleration[c * n + j] += axis[j];
            reaction += mass[j] * axis[j];
        }
        acceleration[c * n + i] -= reaction / mass[i];
    }
}

/* Acceleration at a moment inside a step. */
static void accelerate(const ias15 *s, double time, const double *x, const double *v, double *a) {
    attract(s->count, s->mass, x, a);
    for (int32_t k = 0; k < s->flattened_count; ++k) {
        attract_flattened(&s->flattened[k], s->count, s->mass, x, s->pull, a);
    }
    attract_to_holes(s->hole_count, s->holes, s->count, s->mass, x, v, a);
    if (s->force) {
        s->force(s->force_context, time, s->count, s->mass, x, v, a);
    }
}

/* True if the velocities change the acceleration. */
static bool needs_velocity(const ias15 *s) { return s->force || s->hole_count > 0; }

/*
 * Acceleration at the end of a step, with two measures used to choose the next one: how strongly
 * each body is attracted, and how fast the closest pair changes. For a pair in a circular orbit
 * the second one is sqrt(2) times its angular speed.
 */
static void accelerate_and_measure(const ias15 *s, double time, const double *x, const double *v,
                                   double *a, double *strength, double *closest_rate) {
    const int32_t n = s->count;
    accelerate(s, time, x, v, a);
    for (int32_t i = 0; i < n; ++i) {
        strength[i] = 0.0;
    }
    double fastest = 0.0;
    for (int32_t i = 0; i < n; ++i) {
        for (int32_t j = i + 1; j < n; ++j) {
            double r2 = 0.0;
            double v2 = 0.0;
            for (int32_t c = 0; c < 3; ++c) {
                const double dx = x[c * n + j] - x[c * n + i];
                const double dv = v[c * n + j] - v[c * n + i];
                r2 += dx * dx;
                v2 += dv * dv;
            }
            const double per_mass = GEO_G / r2;
            strength[i] += per_mass * s->mass[j];
            strength[j] += per_mass * s->mass[i];
            /* Bodies without mass do not disturb each other when they pass close by. */
            if (s->mass[i] + s->mass[j] > 0.0) {
                const double rate = (v2 + GEO_G * (s->mass[i] + s->mass[j]) / sqrt(r2)) / r2;
                fastest = rate > fastest ? rate : fastest;
            }
        }
    }
    if (needs_velocity(s)) {
        /* These forces are only known through the total. */
        for (int32_t i = 0; i < n; ++i) {
            const double total =
                sqrt(a[i] * a[i] + a[n + i] * a[n + i] + a[2 * n + i] * a[2 * n + i]);
            strength[i] = total > strength[i] ? total : strength[i];
        }
    }
    *closest_rate = sqrt(fastest);
}

/* ----------------------------------------------------------------- series */

/* Displacement at the fraction h of a step of dt days, starting from velocity v. */
static inline double displacement(double *const b[TERMS], int32_t i, double v, double a, double h,
                                  double dt) {
    double sum = 0.0;
    for (int32_t k = TERMS - 1; k >= 0; --k) {
        sum = (sum + TO_POSITION[k] * b[k][i]) * h;
    }
    return h * dt * (v + h * dt * (0.5 * a + sum));
}

static inline double velocity_change(double *const b[TERMS], int32_t i, double a, double h,
                                     double dt) {
    double sum = 0.0;
    for (int32_t k = TERMS - 1; k >= 0; --k) {
        sum = (sum + TO_VELOCITY[k] * b[k][i]) * h;
    }
    return h * dt * (a + sum);
}

/* Adds a small change to a number stored in two parts, without losing its last digits. */
static inline void add_split(double *high, double *low, double change) {
    const double added = change + *low;
    const double sum = *high + added;
    const double kept = sum - *high;
    *low = (*high - (sum - kept)) + (added - kept);
    *high = sum;
}

static void add_time(split_time *time, double days) { add_split(&time->high, &time->low, days); }

/* Continues the series of the last step after its end, for a new step of dt days. */
static void predict(ias15 *s, double dt) {
    static const double BINOMIAL[TERMS][TERMS] = {
        /* row j, column k: ways to choose j + 1 elements out of k + 1 */
        {1, 2, 3, 4, 5, 6, 7},   {0, 1, 3, 6, 10, 15, 21}, {0, 0, 1, 4, 10, 20, 35},
        {0, 0, 0, 1, 5, 15, 35}, {0, 0, 0, 0, 1, 6, 21},   {0, 0, 0, 0, 0, 1, 7},
        {0, 0, 0, 0, 0, 0, 1},
    };
    const double ratio = s->last_step > 0.0 ? dt / s->last_step : 0.0;
    double scale = 1.0;
    for (int32_t j = 0; j < TERMS; ++j) {
        scale *= ratio;
        for (int32_t i = 0; i < 3 * s->count; ++i) {
            double sum = 0.0;
            for (int32_t k = j; k < TERMS; ++k) {
                sum += BINOMIAL[j][k] * s->b[k][i];
            }
            s->trial_predicted[j][i] = scale * sum;
            /* The next prediction probably fails by as much as the last one did. */
            s->trial_b[j][i] = ratio > 0.0 ? scale * sum + (s->b[j][i] - s->predicted[j][i]) : 0.0;
        }
    }
    for (int32_t j = TERMS - 1; j >= 0; --j) {
        for (int32_t i = 0; i < 3 * s->count; ++i) {
            double sum = s->trial_b[j][i];
            for (int32_t k = j + 1; k < TERMS; ++k) {
                sum -= RADAU_TO_POWER[k][j] * s->g[k][i];
            }
            s->g[j][i] = sum;
        }
    }
}

/* Updates the series with the acceleration at one node. Returns the largest change of a term. */
static double correct(ias15 *s, int32_t node) {
    const int32_t term = node - 1;
    const double h = RADAU_NODES[node];
    double largest = 0.0;
    for (int32_t i = 0; i < 3 * s->count; ++i) {
        double value = (s->trial_a[i] - s->a[i]) / h;
        for (int32_t k = 0; k < term; ++k) {
            value = (value - s->g[k][i]) / (h - RADAU_NODES[k + 1]);
        }
        const double change = value - s->g[term][i];
        s->g[term][i] = value;
        for (int32_t k = 0; k <= term; ++k) {
            s->trial_b[k][i] += change * RADAU_TO_POWER[term][k];
        }
        largest = fmax(largest, fabs(change));
    }
    return largest;
}

/*
 * Finds the series of a step of dt days. Returns false if the step is too long to converge.
 *
 * The paper measures the last term of the series only. That term can grow in the first
 * iterations of a step without prediction, which looks like the end of the convergence, so all
 * the terms are measured here.
 */
static bool solve_series(ias15 *s, double dt) {
    double previous = (double)INFINITY;
    for (int32_t iteration = 0; iteration < MAX_ITERATIONS; ++iteration) {
        double error = 0.0;
        for (int32_t node = 1; node <= TERMS; ++node) {
            const double h = RADAU_NODES[node];
            for (int32_t i = 0; i < 3 * s->count; ++i) {
                s->trial_x[i] =
                    s->x[i] + (s->x_low[i] + displacement(s->trial_b, i, s->v[i], s->a[i], h, dt));
            }
            if (needs_velocity(s)) {
                for (int32_t i = 0; i < 3 * s->count; ++i) {
                    s->trial_v[i] =
                        s->v[i] + (s->v_low[i] + velocity_change(s->trial_b, i, s->a[i], h, dt));
                }
            }
            accelerate(s, s->time.high + h * dt, s->trial_x, s->trial_v, s->trial_a);
            error = fmax(error, correct(s, node));
        }
        double largest = 0.0;
        for (int32_t i = 0; i < 3 * s->count; ++i) {
            largest = fmax(largest, fabs(s->trial_a[i]));
        }
        error = largest > 0.0 ? error / largest : 0.0;
        if (error <= CONVERGED || (iteration > 0 && error >= previous)) {
            return fmin(error, previous) < NOT_CONVERGED;
        }
        previous = error;
    }
    return previous < NOT_CONVERGED;
}

/* ------------------------------------------------------------------- step */

/*
 * Step suggested by equation 17 of Pham, Rein and Spiegel, from the second, third and fourth
 * derivatives of the position at the end of the step that was just calculated.
 *
 * There are two differences. The acceleration is replaced by the sum of the sizes of the
 * attractions, because the total can be zero between two bodies, where the original formula asks
 * for an infinitely short step. And no step is longer than what the fastest pair of bodies needs
 * by itself: the paper explains that the attraction of a star otherwise hides that of a planet
 * over its moon.
 */
static double suggest_step(const ias15 *s, double dt, double closest_rate) {
    const int32_t n = s->count;
    double smallest = (double)INFINITY; /* squared */
    for (int32_t i = 0; i < n; ++i) {
        double third = 0.0;
        double fourth = 0.0;
        for (int32_t c = 0; c < 3; ++c) {
            double first_order = 0.0;
            double second_order = 0.0;
            for (int32_t k = 0; k < TERMS; ++k) {
                const double b = s->trial_b[k][c * n + i];
                first_order += (k + 1) * b;
                second_order += (k + 1) * k * b;
            }
            third += first_order * first_order;
            fourth += second_order * second_order;
        }
        const double second = s->trial_strength[i];
        const double change = third + second * sqrt(fourth);
        if (change > 0.0) {
            smallest = fmin(smallest, 2.0 * second * second / change);
        }
    }
    double step = PRECISION * sqrt(smallest) * dt;
    if (closest_rate > 0.0) {
        step = fmin(step, PRECISION * 1.4142135623730951 / closest_rate);
    }
    return step;
}

static void remember_step(ias15 *s, double dt) {
    if (s->segment_count == IAS15_HISTORY) {
        s->first_segment = (s->first_segment + 1) % IAS15_HISTORY;
        --s->segment_count;
    }
    const int32_t slot = (s->first_segment + s->segment_count) % IAS15_HISTORY;
    ++s->segment_count;
    s->segments[slot] = (ias15_segment){s->time, dt};
    const size_t length = 3 * (size_t)s->count;
    double *target = segment_values(s, slot);
    const double *const sources[SEGMENT_VALUES] = {
        s->x,          s->v,          s->a,          s->trial_b[0], s->trial_b[1],
        s->trial_b[2], s->trial_b[3], s->trial_b[4], s->trial_b[5], s->trial_b[6]};
    for (size_t k = 0; k < SEGMENT_VALUES; ++k) {
        memcpy(target + k * length, sources[k], length * sizeof(double));
    }
}

static void swap(double **a, double **b) {
    double *const previous = *a;
    *a = *b;
    *b = previous;
}

/* True if the state after the step is finite and the step was short enough. */
static bool try_step(ias15 *s, double dt, double *next_step, double *closest_rate) {
    predict(s, dt);
    if (!solve_series(s, dt)) {
        *next_step = dt / MAX_CHANGE;
        return false;
    }
    for (int32_t i = 0; i < 3 * s->count; ++i) {
        s->trial_x[i] =
            s->x[i] + (s->x_low[i] + displacement(s->trial_b, i, s->v[i], s->a[i], 1.0, dt));
        s->trial_v[i] = s->v[i] + (s->v_low[i] + velocity_change(s->trial_b, i, s->a[i], 1.0, dt));
    }
    accelerate_and_measure(s, s->time.high + dt, s->trial_x, s->trial_v, s->trial_a,
                           s->trial_strength, closest_rate);
    *next_step = suggest_step(s, dt, *closest_rate);
    if (!(*next_step * MAX_CHANGE >= dt)) { /* also when it is not a number */
        *next_step = fmax(*next_step, dt / (MAX_CHANGE * MAX_CHANGE));
        return false;
    }
    *next_step = fmin(fmin(*next_step, MAX_CHANGE * dt), LONGEST_STEP);
    return true;
}

/*
 * Next to a black hole, light crosses its horizon in 2 G M / c^3: 10 microseconds for each solar
 * mass. The shortest step has to allow a fast orbit there.
 */
#define HOLE_STEP 1e-4

static double shortest_step(const ias15 *s) {
    double shortest = s->minimum_step;
    for (int32_t h = 0; h < s->hole_count; ++h) {
        shortest = fmin(shortest, HOLE_STEP * s->holes[h].horizon / GEO_SPEED_OF_LIGHT);
    }
    return shortest;
}

geo_status ias15_step(ias15 *s) {
    const double shortest = shortest_step(s);
    double dt = s->next_step;
    double next_step = dt;
    double closest_rate = 0.0;
    for (;;) {
        if (!(dt >= shortest) || s->time.high + dt == s->time.high) {
            return GEO_ERROR_STEP_TOO_SMALL;
        }
        if (try_step(s, dt, &next_step, &closest_rate)) {
            break;
        }
        dt = next_step;
    }

    remember_step(s, dt);
    for (int32_t i = 0; i < 3 * s->count; ++i) {
        const double moved = displacement(s->trial_b, i, s->v[i], s->a[i], 1.0, dt);
        add_split(&s->x[i], &s->x_low[i], moved);
        add_split(&s->v[i], &s->v_low[i], velocity_change(s->trial_b, i, s->a[i], 1.0, dt));
    }
    swap(&s->a, &s->trial_a);
    swap(&s->strength, &s->trial_strength);
    for (int32_t k = 0; k < TERMS; ++k) {
        swap(&s->b[k], &s->trial_b[k]);
        swap(&s->predicted[k], &s->trial_predicted[k]);
    }
    s->closest_rate = closest_rate;
    add_time(&s->time, dt);
    s->last_step = dt;
    s->next_step = next_step;
    ++s->steps;
    return GEO_OK;
}

void ias15_start(ias15 *s, double time, int32_t count, double *const fields[GEO_FIELD_COUNT],
                 const geo_shape *shapes, const geo_matter *matter) {
    s->count = count;
    s->flattened_count = 0;
    s->hole_count = 0;
    s->time = (split_time){time, 0.0};
    s->segment_count = 0;
    s->last_step = 0.0;
    if (count == 0) {
        s->next_step = LONGEST_STEP;
        return;
    }
    const size_t bytes = (size_t)count * sizeof(double);
    for (int32_t c = 0; c < 3; ++c) {
        memcpy(s->x + c * count, fields[GEO_X + c], bytes);
        memcpy(s->v + c * count, fields[GEO_VX + c], bytes);
    }
    memcpy(s->mass, fields[GEO_MASS], bytes);
    for (int32_t i = 0; i < count; ++i) {
        if (shapes[i].radius > 0.0 && s->mass[i] > 0.0) {
            s->flattened[s->flattened_count++] = describe_flattening(&shapes[i], s->mass[i], i);
        }
        if (matter[i].material == GEO_BLACK_HOLE && s->mass[i] > 0.0) {
            s->holes[s->hole_count++] =
                (hole_body){i, GEO_G * s->mass[i], horizon_radius(s->mass[i])};
        }
    }
    memset(s->x_low, 0, 3 * bytes);
    memset(s->v_low, 0, 3 * bytes);
    memset(s->trial_v, 0, 3 * bytes);
    accelerate_and_measure(s, time, s->x, s->v, s->a, s->strength, &s->closest_rate);
    /* Half of the usual limit: the derivatives that refine it are only known after a step. */
    s->next_step = s->closest_rate > 0.0
                       ? fmin(PRECISION / (1.4142135623730951 * s->closest_rate), LONGEST_STEP)
                       : DEFAULT_STEP;
}

/* ------------------------------------------------------------- trajectory */

double ias15_time(const ias15 *s) { return s->time.high; }

static double segment_end(const ias15_segment *segment) {
    split_time end = segment->start;
    add_time(&end, segment->duration);
    return end.high;
}

void ias15_forget(ias15 *s, double time) {
    while (s->segment_count > 1 && segment_end(&s->segments[s->first_segment]) <= time) {
        s->first_segment = (s->first_segment + 1) % IAS15_HISTORY;
        --s->segment_count;
    }
}

int32_t ias15_find_step(const ias15 *s, double time) {
    int32_t low = 0;
    int32_t high = s->segment_count - 1;
    while (low < high) {
        const int32_t middle = (low + high + 1) / 2;
        if (s->segments[(s->first_segment + middle) % IAS15_HISTORY].start.high <= time) {
            low = middle;
        } else {
            high = middle - 1;
        }
    }
    return low;
}

double ias15_step_end(const ias15 *s, int32_t step) {
    return step >= s->segment_count - 1
               ? s->time.high
               : s->segments[(s->first_segment + step + 1) % IAS15_HISTORY].start.high;
}

const double *ias15_step_start(const ias15 *s, int32_t step) {
    return segment_values(s, (s->first_segment + step) % IAS15_HISTORY);
}

void ias15_locate(const ias15 *s, int32_t step, int32_t body, double time, double state[6]) {
    const size_t n = (size_t)s->count;
    if (s->segment_count == 0 || time >= s->time.high) {
        for (size_t c = 0; c < 3; ++c) {
            state[c] = s->x[c * n + (size_t)body];
            state[3 + c] = s->v[c * n + (size_t)body];
        }
        return;
    }
    const int32_t slot = (s->first_segment + step) % IAS15_HISTORY;
    const ias15_segment *segment = &s->segments[slot];
    const double dt = segment->duration;
    const double h = ((time - segment->start.high) - segment->start.low) / dt;
    double *const values = segment_values(s, slot) + body;
    double *b[TERMS];
    for (size_t k = 0; k < TERMS; ++k) {
        b[k] = values + (3 + k) * 3 * n;
    }
    for (int32_t c = 0; c < 3; ++c) {
        const int32_t i = c * s->count;
        const double v = values[3 * n + (size_t)i];
        const double a = values[6 * n + (size_t)i];
        state[c] = values[i] + displacement(b, i, v, a, h, dt);
        state[3 + c] = v + velocity_change(b, i, a, h, dt);
    }
}

void ias15_evaluate(const ias15 *s, double time, double *restrict x, double *restrict v) {
    const size_t length = 3 * (size_t)s->count;
    if (s->segment_count == 0 || time >= s->time.high) {
        memcpy(x, s->x, length * sizeof(double));
        if (v) {
            memcpy(v, s->v, length * sizeof(double));
        }
        return;
    }
    const int32_t slot = (s->first_segment + ias15_find_step(s, time)) % IAS15_HISTORY;
    const ias15_segment *segment = &s->segments[slot];
    const double dt = segment->duration;
    const double h = ((time - segment->start.high) - segment->start.low) / dt;

    double *const values = segment_values(s, slot);
    const double *x0 = values;
    const double *v0 = values + length;
    const double *a0 = values + 2 * length;
    double *b[TERMS];
    for (size_t k = 0; k < TERMS; ++k) {
        b[k] = values + (3 + k) * length;
    }
    for (int32_t i = 0; i < (int32_t)length; ++i) {
        x[i] = x0[i] + displacement(b, i, v0[i], a0[i], h, dt);
    }
    if (v) {
        for (int32_t i = 0; i < (int32_t)length; ++i) {
            v[i] = v0[i] + velocity_change(b, i, a0[i], h, dt);
        }
    }
}
