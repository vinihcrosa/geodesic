/*
 * Simplified disks of gas around black holes. See "Disk" in docs/physics.md.
 *
 * The matter of a disk belongs to the mass of the body of its hole, so its slow fall changes no
 * trajectory. What changes is only how much of that mass is still outside of the horizon.
 */
#ifndef GEODESIC_SRC_DISK_H
#define GEODESIC_SRC_DISK_H

#include "geodesic/geodesic.h"

#include <stdbool.h>

/* A disk at the moment of the last event that changed it. */
typedef struct {
    double time;
    double mass;
    double momentum[3]; /* angular, around the hole */
    int32_t id;         /* of the hole, or zero for a free place */
    bool fed;           /* what falls is replaced, see geo_disk */
} hole_disk;

/* Specific angular momentum of the last stable orbit of a hole. */
double last_momentum(double hole_mass);

/*
 * True if a part of a stream can become a part of the disk of a hole, from its position and
 * velocity relative to it: it is bound, and turns too much to fall inside directly.
 */
bool can_settle(double hole_mass, const double x[3], const double v[3]);

/* True if a hole has a disk, or there is room for one more. */
bool has_disk_room(const geo_simulation *s, int32_t hole);

/* Writes in the disk and in the rotation of its hole what happened until the current time. */
void settle_disk(geo_simulation *s, int32_t hole);
void settle_disks(geo_simulation *s);

/* Adds angular momentum to the rotation of a massive body that is a hole. What exceeds the fastest
 * rotation of a hole of its mass is lost. */
void turn_hole(geo_simulation *s, int32_t index, const double momentum[3]);

/* Adds matter that has already been added to the body of the hole. */
void feed_disk(geo_simulation *s, int32_t hole, double mass, const double momentum[3]);

/* Forgets the disk of a body, all of which is inside its horizon now. Gives the momentum. */
void end_disk(geo_simulation *s, int32_t hole, double momentum[3]);

#endif
