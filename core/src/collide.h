/*
 * Finds the moments when bodies start to touch, along the trajectories that both integrators have
 * already calculated. It never changes them. See "Collisions" in docs/physics.md.
 */
#ifndef GEODESIC_SRC_COLLIDE_H
#define GEODESIC_SRC_COLLIDE_H

#include "geodesic/geodesic.h"

#include <stdbool.h>

/* Contacts found ahead of the time on screen. With more, only the first ones are kept. */
#define CONTACTS 512

/* Place of a body in the arrays of its kind. */
typedef struct {
    geo_kind kind;
    int32_t index;
} body_place;

/* Two bodies that touch. The first one is massive if one of them is. */
typedef struct {
    double time;
    body_place bodies[2];
    double states[2][6]; /* position and velocity of each one at that time */
} contact;

typedef struct {
    contact found[CONTACTS]; /* in the order of time */
    int32_t count;
    /* There were more than fit, and the last ones are missing. */
    bool incomplete;
    /* Includes bodies that already overlap and approach. Without it, only bodies that come from
     * outside count. */
    bool overlapping;

    /* Work space for the small bodies, reserved in advance. */
    int32_t capacity;
    double *low[3], *high[3]; /* box that contains the movement of a step */
    /* The boxes of some bodies, with their radii, in the order of an axis: see sort_boxes. */
    float *box[6];
    uint32_t *keys;
    int32_t *order, *swap;
    int32_t *list, *guests, *listed, *gas;
    double *storage;
} detector;

bool detector_reserve(detector *d, int32_t small_bodies);
void detector_free(detector *d);
void detector_copy(detector *target, const detector *source);

/* Forgets the contacts of the small bodies, or all of them. */
void detector_forget(detector *d, bool massive_too);

/* Takes out a small body, whose place the last one fills. */
void detector_remove_small(detector *d, int32_t removed, int32_t last);

/* Forgets the contacts between massive bodies, and keeps those of the small ones. */
void detector_forget_massive(detector *d);

/*
 * True if two bodies do not touch at some distance, but the tide of one of them tears the other one
 * apart there. `torn` receives which one: 0 or 1.
 */
bool tears_apart(const geo_simulation *s, const body_place places[2], double distance,
                 int32_t *torn);

/* Adds the contacts between massive bodies in their last step. */
void detect_massive(geo_simulation *s);

/* Adds the contacts of the small bodies, also with the massive ones, in their last step. */
void detect_small(geo_simulation *s);

#endif
