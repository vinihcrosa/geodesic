/*
 * Leapfrog in its kick-drift-kick form, for the small bodies.
 *
 * All small bodies share a regular grid of steps. Inside each step, a body close to something
 * that attracts it strongly divides its own step by powers of two. Positions of the massive
 * bodies come from the IAS15 series, so both groups see the same trajectory. Bodies near a black
 * hole use another method inside the same grid, see near.h.
 */
#ifndef GEODESIC_SRC_LEAPFROG_H
#define GEODESIC_SRC_LEAPFROG_H

#include "near.h"

/* Position, velocity, acceleration and how fast the situation changes, see measure in the code. */
#define LEAPFROG_VALUES 10

/* Bodies processed together when they need shorter steps. */
#define LEAPFROG_GROUP 64

/* A step can be divided this many times by two. */
#define LEAPFROG_MAX_DEPTH 24

/* Shorter steps remembered inside one step of the grid, for all the bodies together. */
#define LEAPFROG_NODES 32768

/*
 * The same for the bodies near a black hole, whose steps take much longer, so that no step of the
 * grid keeps the computer busy for long. Each body can always make some.
 */
#define NEAR_NODES 4096
#define NEAR_NODES_EACH 2

typedef struct {
    double values[LEAPFROG_VALUES][LEAPFROG_GROUP];
} leapfrog_group;

/* State of one body at the end of one of its shorter steps. */
typedef struct {
    double time;
    double values[9]; /* position, velocity and acceleration */
} leapfrog_node;

typedef struct {
    int32_t count;
    int32_t capacity;

    double step; /* of the grid, in days */
    /* Largest product of a step and the rate of change of a body. */
    double precision;
    /* Largest error of each step near a black hole, compared with the distance and the speed. */
    double tolerance;
    double origin;
    int64_t tick; /* end of the last step, in parts of the grid step from the origin */

    /* The last step: when it started, when it ended and the state at both ends. */
    double start, end;
    double *from[LEAPFROG_VALUES];
    double *to[LEAPFROG_VALUES];
    /*
     * Bodies that needed shorter steps in it, or -1 for those that disappeared since then, and the
     * place of each body in that list or -1. The steps of the k-th one are nodes[order[i]], with i
     * from first[k] to first[k + 1].
     */
    int32_t *refined;
    int32_t *place;
    int32_t refined_count;
    int32_t *first;
    leapfrog_node *nodes;
    int32_t *owner; /* in the list of refined bodies */
    int32_t *order;
    int32_t node_count;
    /* Length of the next step of each body near a black hole, or zero for the other bodies. */
    double *near;
    int32_t near_count;
    int32_t near_nodes;
    /* Divisions of the grid step that keep the nodes within their room. */
    int32_t extra;
    /* Divisions that the last step would have needed besides its own, if it failed. */
    int32_t missing;

    /* Work space, reserved in advance. */
    leapfrog_group *groups;
    double *massive_state;
    int32_t massive_capacity;
    near_moments moments;
} leapfrog;

bool leapfrog_reserve(leapfrog *s, int32_t bodies);
bool leapfrog_reserve_massive(leapfrog *s, int32_t bodies);
void leapfrog_free(leapfrog *s);

/* Copies the state and the last step. The target must have enough room. */
void leapfrog_copy(leapfrog *target, const leapfrog *source);

/* Starts again from the given state, which must fit in the reserved room. */
void leapfrog_start(leapfrog *s, double time, int32_t count, double *const fields[GEO_FIELD_COUNT],
                    const attractors *massive);

/*
 * End of the next step if it is divided by two at least the given number of times, or zero if
 * that is too many. The grid may require more divisions, which the function writes back.
 */
double leapfrog_next_end(const leapfrog *s, int32_t *divisions);

/*
 * Advances one step. The trajectory of the massive bodies must already cover it. Returns false,
 * without any change, if so many bodies need short steps that the grid step has to be divided more.
 */
bool leapfrog_step(leapfrog *s, int32_t divisions, const attractors *massive);

/* The same until any time, outside of the grid. Only leapfrog_start can follow it. */
bool leapfrog_step_to(leapfrog *s, double end, const attractors *massive);

/* True if the last step was so easy that the next one can be twice as long. */
bool leapfrog_has_room(const leapfrog *s);

/* Takes a body out, where the last one fills its place. The others do not notice. */
void leapfrog_remove(leapfrog *s, int32_t body);

/* Writes the position and velocity of every body at a time inside the last step. */
void leapfrog_evaluate(const leapfrog *s, double time, double *const fields[GEO_FIELD_COUNT]);

/*
 * The movement of a body inside the last step is a chain of curves. Gives the number of curves,
 * and the end of each one.
 */
int32_t leapfrog_curves(const leapfrog *s, int32_t body);
double leapfrog_curve_end(const leapfrog *s, int32_t body, int32_t curve);

/* Position and velocity of a body on one of its curves. */
void leapfrog_locate(const leapfrog *s, int32_t body, int32_t curve, double time, double state[6]);

#endif
