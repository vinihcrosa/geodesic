/*
 * What happens to two bodies that touch. These functions only know the two bodies, and not the
 * simulation. See "Outcomes" in docs/physics.md.
 */
#ifndef GEODESIC_SRC_IMPACT_H
#define GEODESIC_SRC_IMPACT_H

#include "geodesic/geodesic.h"

typedef struct {
    double mass;
    double radius; /* the real one */
    double position[3];
    double velocity[3];
    double spin[3];
    geo_material material;
} impact_body;

typedef struct {
    geo_outcome outcome;
    /* The bodies later, in the same order. Only the first one exists after a merge. */
    impact_body bodies[2];
    double speed;        /* at the moment when the real surfaces touch */
    double escape_speed; /* of both bodies together, at the same moment */
    double obliquity;    /* sine of the angle of impact: 0 if frontal, 1 if they only graze */
    double energy;       /* kinetic, before the impact and relative to the center of mass */
} impact;

/*
 * Calculates an impact. The first body has to be the heavier one. The distance between them can be
 * larger than both real radii, when they collide with their visible sizes: the speed is then the
 * one that they would have when the real surfaces touch, with the same angle.
 */
impact calculate_impact(const impact_body before[2]);

/* Mass of a body, or the one of a sphere of its material if nobody said it. */
double estimated_mass(const impact_body *b);

/* Mass, momentum and angular momentum around the origin, with the rotation. Adds them, `sign`
 * times. */
void add_losses(geo_losses *sum, const impact_body *b, double sign);

#endif
