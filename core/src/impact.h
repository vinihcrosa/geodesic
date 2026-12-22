/*
 * What happens to two bodies that touch. These functions only know the two bodies, and not the
 * simulation. See "Outcomes" in docs/physics.md.
 */
#ifndef GEODESIC_SRC_IMPACT_H
#define GEODESIC_SRC_IMPACT_H

#include "geodesic/geodesic.h"

#include <stdbool.h>

typedef struct {
    double mass;
    double radius; /* the real one */
    double position[3];
    double velocity[3];
    double spin[3];
    geo_material material;
} impact_body;

/* Something that an impact threw away from a body. */
typedef struct {
    double mass;
    double radius;
    double position[3];
    double velocity[3];
    geo_material material;
} piece;

typedef struct {
    geo_outcome outcome;
    /* The bodies later, in the same order. Only the first one exists after a merge. */
    impact_body bodies[2];
    double speed;        /* at the moment when the real surfaces touch */
    double escape_speed; /* of both bodies together, at the same moment */
    double obliquity;    /* sine of the angle of impact: 0 if frontal, 1 if they only graze */
    double energy;       /* kinetic, before the impact and relative to the center of mass */
    /* Every value of the bodies is already without the pieces and the dust. */
    piece *pieces;
    int32_t piece_count;
    int32_t source; /* the body that the pieces come from: 0 or 1 */
    bool moon;      /* the first piece is the largest one of a disk around the body */
    struct {
        double mass;
        double velocity[3]; /* mean */
    } dust;
} impact;

typedef struct {
    /* If gravity is the one of a massive body, for each one. */
    bool attracts[2];
    uint64_t random; /* start of the random numbers */
    piece *pieces;   /* where to write them */
    int32_t room;    /* how many at most */
} impact_options;

/*
 * Calculates an impact. The first body has to be the heavier one. The distance between them can be
 * larger than both real radii, when they collide with their visible sizes: the speed is then the
 * one that they would have when the real surfaces touch, with the same angle.
 */
impact calculate_impact(const impact_body before[2], const impact_options *options);

/* Mass of a body, or the one of a sphere of its material if nobody said it. */
double estimated_mass(const impact_body *b);

/* Mass, momentum and angular momentum around the origin, with the rotation. Adds them, `sign`
 * times. */
void add_losses(geo_losses *sum, const impact_body *b, double sign);

#endif
