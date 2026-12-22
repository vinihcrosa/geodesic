/*
 * How much of two solid bodies survives an impact, and how the rest leaves. The laws come from
 * published simulations of impacts, see "Destruction" in docs/physics.md.
 */
#ifndef GEODESIC_SRC_BREAKUP_H
#define GEODESIC_SRC_BREAKUP_H

#include "impact.h"

/* What the laws need. Masses are never zero, and the first body is the heavier one. */
typedef struct {
    double masses[2];
    double radii[2];
    geo_material material; /* of the heavier one */
    double speed;          /* when the real surfaces touch */
    double obliquity;      /* sine of the angle of impact */
} strike;

typedef enum {
    STRIKE_MERGES,   /* gravity keeps nearly everything together */
    STRIKE_REBOUNDS, /* small bodies that only touch, too slow to break */
    STRIKE_PASSES,   /* the smaller body continues, and only it breaks */
    STRIKE_BREAKS,   /* one large piece stays */
} strike_result;

typedef struct {
    strike_result result;
    /* Energy of the impact compared with the one that leaves half of the mass in one piece. */
    double severity;
    /* Part of the mass that leaves: of both bodies together or, if it passes, of the smaller one.
     */
    double loss;
    double spread; /* typical speed of what leaves, far away */
    /* Part of the total mass that stays in orbit after a merge. */
    double disk;
    /* Part of the smaller body that the other one finds in its way. */
    double overlap;
} breakup;

breakup estimate_breakup(const strike *s);

/* What leaves a body after an impact, and where to. */
typedef struct {
    double normal[3];  /* outwards, where it was hit */
    double forward[3]; /* along the surface, as the other body moved. Its length can be zero. */
    double obliquity;
    double axis[3]; /* direction of the angular momentum of the impact */
    double severity;
    double loss;       /* part of the mass of the body */
    double spread;     /* AU / day */
    double disk;       /* part of the mass of the body */
    double splash;     /* radius of the largest piece that falls back, in AU */
    double attraction; /* mass that attracts the pieces: the one of the body, or zero */
    geo_material materials[2];
    double share; /* of the second material */
    bool passes;  /* it continues next to the other body, which is still behind it */
} debris;

/*
 * Takes pieces and dust out of a body, which keeps exactly the rest of the mass, of the momentum
 * and of the angular momentum. `room` limits how many pieces there are, and the rest is dust.
 */
void shed(impact_body *body, const debris *d, int32_t room, uint64_t *random, impact *result);

#endif
