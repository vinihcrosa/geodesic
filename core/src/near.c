#include "near.h"

#include <math.h>
#include <stdlib.h>
#include <string.h>

#define STAGES 12

/*
 * Coefficients of the method: Hairer, Norsett and Wanner, Solving Ordinary Differential Equations
 * I, second edition (1993), section II.5. The last row gives the new state, and is also where the
 * next step starts. THIRD and FIFTH give two estimates of the error, of those orders.
 */
/* clang-format off */
static const double NODES[STAGES + 1] = {0.0, 0.05260015195876773, 0.0789002279381516, 0.1183503419072274, 0.2816496580927726, 0.3333333333333333, 0.25, 0.3076923076923077, 0.6512820512820513, 0.6, 0.8571428571428571, 1.0, 1.0};
static const double WEIGHTS[STAGES + 1][STAGES] = {
{0.0},
{0.05260015195876773},
{0.0197250569845379, 0.0591751709536137},
{0.02958758547680685, 0.0, 0.08876275643042054},
{0.2413651341592667, 0.0, -0.8845494793282861, 0.924834003261792},
{0.037037037037037035, 0.0, 0.0, 0.17082860872947386, 0.12546768756682242},
{0.037109375, 0.0, 0.0, 0.17025221101954405, 0.06021653898045596, -0.017578125},
{0.03709200011850479, 0.0, 0.0, 0.17038392571223998, 0.10726203044637328, -0.015319437748624402, 0.008273789163814023},
{0.6241109587160757, 0.0, 0.0, -3.3608926294469414, -0.868219346841726, 27.59209969944671, 20.154067550477894, -43.48988418106996},
{0.47766253643826434, 0.0, 0.0, -2.4881146199716677, -0.590290826836843, 21.230051448181193, 15.279233632882423, -33.28821096898486, -0.020331201708508627},
{-0.9371424300859873, 0.0, 0.0, 5.186372428844064, 1.0914373489967295, -8.149787010746927, -18.52006565999696, 22.739487099350505, 2.4936055526796523, -3.0467644718982196},
{2.273310147516538, 0.0, 0.0, -10.53449546673725, -2.0008720582248625, -17.9589318631188, 27.94888452941996, -2.8589982771350235, -8.87285693353063, 12.360567175794303, 0.6433927460157636},
{0.054293734116568765, 0.0, 0.0, 0.0, 0.0, 4.450312892752409, 1.8915178993145003, -5.801203960010585, 0.3111643669578199, -0.1521609496625161, 0.20136540080403034, 0.04471061572777259},
};
static const double THIRD[STAGES] = {-0.18980075407240762, 0.0, 0.0, 0.0, 0.0, 4.450312892752409, 1.8915178993145003, -5.801203960010585, -0.4226823213237919, -0.1521609496625161, 0.20136540080403034, 0.02265179219836082};
static const double FIFTH[STAGES] = {0.01312004499419488, 0.0, 0.0, 0.0, 0.0, -1.2251564463762044, -0.4957589496572502, 1.6643771824549864, -0.35032884874997366, 0.3341791187130175, 0.08192320648511571, -0.022355307863886294};
/* clang-format on */

/*
 * A body enters at this distance from a hole and leaves at the other one, in horizon radii. Further
 * away, the error of leapfrog in each turn is small compared with what relativity changes.
 */
#define ENTER 3000.0
#define LEAVE 4000.0

/*
 * Longest step, compared with the time in which the situation of the body changes, for a tolerance
 * of 1e-9. It gives 18 steps to a circular orbit. The curves of fifth degree between two steps are
 * then wrong by 4e-8 of the distance. It changes with the tolerance as the error of those curves.
 */
#define LONGEST 0.5

/* Shortest step, in the time that light needs to cross the radius of the horizon. */
#define SHORTEST 1e-4

/*
 * Closer than this to the center, in horizon radii, a body stays next to the hole. It was captured
 * before, at HOLE_CAPTURE, and following how it approaches the horizon forever would be useless.
 */
#define LOST 1.005

/* Bodies without a radius attract as if they had this one, the same as in leapfrog. */
#define SMALLEST_RADIUS 1e-10

/* Values that the kept moments can use, unless a single one needs more. */
#define MOMENTS_ROOM (NEAR_MOMENTS * 6 * 32)

bool near_reserve(near_moments *moments, int32_t bodies) {
    if (moments->states && bodies <= moments->bodies) {
        return true;
    }
    const size_t needed = 6 * (size_t)bodies;
    const size_t room = needed > MOMENTS_ROOM ? needed : MOMENTS_ROOM;
    double *states = realloc(moments->states, room * sizeof *states);
    if (!states) {
        return false;
    }
    moments->states = states;
    moments->bodies = (int32_t)(room / 6);
    return true;
}

void near_forget(near_moments *moments, int32_t bodies) {
    moments->count = NEAR_MOMENTS;
    while (moments->count > 1 && (int64_t)moments->count * bodies > moments->bodies) {
        moments->count /= 2;
    }
    for (int32_t i = 0; i < moments->count; ++i) {
        moments->times[i] = (double)NAN;
    }
}

/* State of the massive bodies at a time. It is valid until the next call. */
static const double *locate(const attractors *massive, double time, near_moments *moments) {
    uint64_t bits;
    memcpy(&bits, &time, sizeof bits);
    /* Multiplying by the golden ratio spreads times that differ in a few digits. */
    const int32_t slot =
        (int32_t)((bits * UINT64_C(0x9E3779B97F4A7C15)) >> 40) & (moments->count - 1);
    const int32_t n = massive->trajectory->count;
    double *state = moments->states + 6 * (size_t)n * (size_t)slot;
    if (moments->times[slot] != time) {
        ias15_evaluate(massive->trajectory, time, state, state + 3 * n);
        moments->times[slot] = time;
    }
    return state;
}

/* Acceleration of a body, and the square of its rate of change if `change` is not NULL. */
static void pull(const double state[6], const attractors *massive, const double *massive_state,
                 double acceleration[3], double *change) {
    const ias15 *trajectory = massive->trajectory;
    const int32_t n = trajectory->count;
    double sum[3] = {0.0, 0.0, 0.0};
    double strength = 0.0;
    double weighted = 0.0;
    for (int32_t j = 0; j < n; ++j) {
        const double dx = massive_state[j] - state[0];
        const double dy = massive_state[n + j] - state[1];
        const double dz = massive_state[2 * n + j] - state[2];
        const double radius = fmax(massive->radius[j], SMALLEST_RADIUS);
        const double r2 = fmax(dx * dx + dy * dy + dz * dz, radius * radius);
        const double inverse = 1.0 / r2;
        const double attraction = GEO_G * trajectory->mass[j] * inverse;
        const double f = attraction * sqrt(inverse);
        sum[0] += f * dx;
        sum[1] += f * dy;
        sum[2] += f * dz;
        if (change) {
            const double vx = massive_state[3 * n + j] - state[3];
            const double vy = massive_state[4 * n + j] - state[4];
            const double vz = massive_state[5 * n + j] - state[5];
            weighted += attraction * ((vx * vx + vy * vy + vz * vz) * inverse + f);
            strength += attraction;
        }
    }
    for (int32_t k = 0; k < trajectory->hole_count; ++k) {
        const hole_body *hole = &trajectory->holes[k];
        double x[3];
        double v[3];
        double added[3];
        for (int32_t c = 0; c < 3; ++c) {
            x[c] = state[c] - massive_state[c * n + hole->index];
            v[c] = state[3 + c] - massive_state[(3 + c) * n + hole->index];
        }
        hole_correction(hole->gm, hole->horizon, x, v, added);
        for (int32_t c = 0; c < 3; ++c) {
            sum[c] += added[c];
        }
    }
    memcpy(acceleration, sum, sizeof sum);
    if (change) {
        *change = strength > 0.0 ? weighted / strength : 0.0;
    }
}

/* Distance and speed of a body relative to a hole. */
static void compare(const hole_body *hole, int32_t n, const double *massive_state,
                    const double state[6], double *distance, double *speed) {
    double squares[2] = {0.0, 0.0};
    for (int32_t f = 0; f < 6; ++f) {
        const double d = state[f] - massive_state[f * n + hole->index];
        squares[f / 3] += d * d;
    }
    *distance = sqrt(squares[0]);
    *speed = sqrt(squares[1]);
}

bool near_hole(const attractors *massive, const double *massive_state, const double state[6],
               double step, bool already) {
    const ias15 *trajectory = massive->trajectory;
    for (int32_t k = 0; k < trajectory->hole_count; ++k) {
        const hole_body *hole = &trajectory->holes[k];
        if (!(hole->gm > 0.0)) {
            continue;
        }
        double r;
        double speed;
        compare(hole, trajectory->count, massive_state, state, &r, &speed);
        /* A body that falls from rest, or on a parabola, never comes closer than this. */
        const double reach = 1.5 * step * (speed + step * hole->gm / (r * r));
        if (r - reach < (already ? LEAVE : ENTER) * hole->horizon) {
            return true;
        }
    }
    return false;
}

/* The hole that attracts a body the most. There is always one. */
static const hole_body *strongest(const ias15 *trajectory, const double *massive_state,
                                  const double state[6], double *distance, double *speed) {
    const hole_body *best = NULL;
    double most = -1.0;
    for (int32_t k = 0; k < trajectory->hole_count; ++k) {
        const hole_body *hole = &trajectory->holes[k];
        double r;
        double v;
        compare(hole, trajectory->count, massive_state, state, &r, &v);
        if (hole->gm / (r * r) > most) {
            most = hole->gm / (r * r);
            best = hole;
            *distance = r;
            *speed = v;
        }
    }
    return best;
}

/* The state after a part of a step, from the accelerations of the stages before it. */
static void combine(const near_body *body, double h, const double slopes[STAGES + 1][6],
                    const double *weights, int32_t stages, double state[6]) {
    double sum[6] = {0.0, 0.0, 0.0, 0.0, 0.0, 0.0};
    for (int32_t j = 0; j < stages; ++j) {
        const double w = weights[j];
        for (int32_t f = 0; f < 6; ++f) {
            sum[f] += w * slopes[j][f];
        }
    }
    for (int32_t f = 0; f < 6; ++f) {
        state[f] = body->state[f] + h * sum[f];
    }
}

/* Error of a step compared with the tolerance. A step is good up to one. */
static double measure_error(double h, const double slopes[STAGES + 1][6], const double scale[2]) {
    double third = 0.0;
    double fifth = 0.0;
    for (int32_t f = 0; f < 6; ++f) {
        double a = 0.0;
        double b = 0.0;
        for (int32_t j = 0; j < STAGES; ++j) {
            a += THIRD[j] * slopes[j][f];
            b += FIFTH[j] * slopes[j][f];
        }
        a /= scale[f / 3];
        b /= scale[f / 3];
        third += a * a;
        fifth += b * b;
    }
    const double divisor = fifth + 0.01 * third;
    return divisor > 0.0 ? h * fifth / sqrt(6.0 * divisor) : 0.0;
}

/* The body stops next to the hole in a very short step, and then goes wherever the hole goes. */
static void stay(near_body *body, const hole_body *hole, double end, double shortest,
                 const attractors *massive, near_moments *moments) {
    const int32_t n = massive->trajectory->count;
    const double *a = body->acceleration;
    const bool stopped = a[0] == 0.0 && a[1] == 0.0 && a[2] == 0.0;
    const double *room = locate(massive, body->time, moments);
    double offset[3];
    for (int32_t c = 0; c < 3; ++c) {
        offset[c] = body->state[c] - room[c * n + hole->index];
    }
    body->time = stopped ? end : fmin(end, body->time + shortest);
    room = locate(massive, body->time, moments);
    double unused[3];
    pull(body->state, massive, room, unused, &body->change);
    for (int32_t c = 0; c < 3; ++c) {
        body->state[c] = room[c * n + hole->index] + offset[c];
        body->state[3 + c] = room[(3 + c) * n + hole->index];
        body->acceleration[c] = 0.0;
    }
}

void near_step(near_body *body, double end, double tolerance, const attractors *massive,
               near_moments *moments, double *step) {
    const ias15 *trajectory = massive->trajectory;
    const double *room = locate(massive, body->time, moments);
    double r = 0.0;
    double speed = 0.0;
    const hole_body *hole = strongest(trajectory, room, body->state, &r, &speed);
    const double shortest = SHORTEST * hole->horizon / GEO_SPEED_OF_LIGHT;
    if (r < LOST * hole->horizon) {
        stay(body, hole, end, shortest, massive, moments);
        return;
    }
    const double longest =
        LONGEST * pow(tolerance / 1e-9, 1.0 / 6.0) / sqrt(fmax(body->change, 1e-300));
    const double scale[2] = {tolerance * fmax(r, hole->horizon),
                             tolerance * fmax(speed, sqrt(hole->gm / fmax(r, hole->horizon)))};
    const double left = end - body->time;
    double wanted = *step > 0.0 ? fmin(*step, longest) : longest;
    bool rejected = false;

    double slopes[STAGES + 1][6];
    memcpy(slopes[0], body->state + 3, 3 * sizeof(double));
    memcpy(slopes[0] + 3, body->acceleration, 3 * sizeof(double));
    for (;;) {
        /* Equal steps until the end, instead of a last one that is much shorter. */
        const double parts = ceil(left / fmax(wanted, shortest) - 1e-9);
        const bool last = !(parts > 1.0);
        const double h = last ? left : left / parts;
        near_body next = {.time = last ? end : body->time + h};
        for (int32_t stage = 1; stage <= STAGES; ++stage) {
            combine(body, h, slopes, WEIGHTS[stage], stage, next.state);
            /* The two last stages are at the same moment. */
            if (stage < STAGES) {
                room =
                    locate(massive, stage == STAGES - 1 ? next.time : body->time + NODES[stage] * h,
                           moments);
                memcpy(slopes[stage], next.state + 3, 3 * sizeof(double));
                pull(next.state, massive, room, slopes[stage] + 3, NULL);
            }
        }
        const double error = measure_error(h, slopes, scale);
        const bool minimum = h <= 1.001 * shortest;
        /* Also rejects an error that is not a number. */
        if (error <= 1.0 || minimum) {
            const double growth = error > 0.0 ? 0.9 * pow(error, -1.0 / 8.0) : 5.0;
            const double factor = fmin(fmax(growth, 0.33), rejected ? 1.0 : 5.0);
            /* A step that the end made shorter says nothing against the previous length. */
            *step = fmax(h * factor, rejected ? 0.0 : fmin(wanted, h * growth));
            pull(next.state, massive, room, next.acceleration, &next.change);
            *body = next;
            return;
        }
        rejected = true;
        wanted = h * (error < 1e300 ? fmin(fmax(0.9 * pow(error, -1.0 / 8.0), 0.2), 0.9) : 0.2);
    }
}
