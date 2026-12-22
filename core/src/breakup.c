#include "breakup.h"

#include "vector.h"

#include <math.h>
#include <string.h>

#define KILOMETER (1.0 / GEO_KILOMETERS_PER_AU)
#define CENTIMETER (1e-5 * KILOMETER)
/* One gram per cubic centimeter, in solar masses / AU^3. */
#define WATER 1.6837e6
/* One erg per gram, in AU^2 / day^2. */
#define ERG_PER_GRAM 3.3356e-17

/* ------------------------------------------------------------------- laws */

/* Bodies smaller than this can rebound. In larger ones gravity is much stronger than the rock. */
#define REBOUND_SIZE (100.0 * KILOMETER)
#define REBOUND_SEVERITY 0.25

/* From this severity the largest piece follows a power law. */
#define SHATTERED 1.8

/* Part of the mass that passes over the side of a planet and stays in orbit, if they merge. */
#define DISK_SHARE 0.2
#define SMALLEST_DISK_RATIO 0.01

/* Kinetic energy that leaves with the debris, compared with the energy of the impact. */
#define EJECTED_ENERGY 0.1

/* Energy that breaks the material itself, which matters below some hundred meters. */
static double strength(geo_material material, double radius) {
    static const double VALUES[GEO_MATERIAL_COUNT] = {
        [GEO_ROCK] = 3.5e7, [GEO_CARBON] = 1.6e7, [GEO_METAL] = 3.5e8,    [GEO_ICE] = 1.6e7,
        [GEO_GAS] = 0.0,    [GEO_PLASMA] = 0.0,   [GEO_BLACK_HOLE] = 0.0,
    };
    return VALUES[material] * ERG_PER_GRAM * pow(radius / CENTIMETER, -0.38);
}

/* Energy per mass that disperses half of the mass in a frontal impact. */
static double critical_energy(geo_material material, double a, double b) {
    const double radius = cbrt(3.0 * (a + b) / (4.0 * GEO_PI * WATER));
    /* Between the published values for small bodies and for planets. */
    const double planet = fmin(fmax(log(radius / (500.0 * KILOMETER)) / log(4.0), 0.0), 1.0);
    const double dissipation = 5.0 + (1.9 - 5.0) * planet;
    const double equal =
        dissipation * 0.8 * GEO_PI * WATER * GEO_G * radius * radius + strength(material, radius);
    const double ratio = a / b;
    return equal * pow((ratio + 1.0) * (ratio + 1.0) / (4.0 * ratio), 2.0 / (3.0 * 0.36) - 1.0);
}

/* Part of the mass in the largest piece. */
static double largest_piece(double severity) {
    return severity < SHATTERED ? 1.0 - 0.5 * severity : 0.1 * pow(severity / SHATTERED, -1.5);
}

static double reduced(double a, double b) { return a * (b / (a + b)); }

/* Escape speeds at which a grazing impact stops being a merge (Genda and others, 2012). */
static double merging_limit(double mass_ratio, double obliquity) {
    const double g = (1.0 - mass_ratio) / (1.0 + mass_ratio);
    const double t = pow(1.0 - obliquity, 2.5);
    return 2.43 * g * t - 0.0408 * g + 1.86 * t + 1.08;
}

/*
 * How much of the smaller body leaves when it passes over the side of the other one: as if the part
 * of the larger one in its way were the one that hits it.
 */
static breakup graze(const strike *s, double depth) {
    const double R = s->radii[0];
    const double r = s->radii[1];
    const double angle = 2.0 * acos(fmin(fmax((depth - r) / r, -1.0), 1.0));
    const double area = r * r * (GEO_PI - 0.5 * (angle - sin(angle)));
    const double chord = 2.0 * sqrt(fmax(R * R - (R - 0.5 * depth) * (R - 0.5 * depth), 0.0));
    const double density = s->masses[0] / (4.0 / 3.0 * GEO_PI * R * R * R);
    const double hitting = fmin(fmax(area * chord * density, 1e-6 * s->masses[1]), s->masses[0]);
    const double total = hitting + s->masses[1];
    const double energy = 0.5 * reduced(hitting, s->masses[1]) * s->speed * s->speed / total;
    const double critical = critical_energy(s->material, hitting, s->masses[1]);
    const double severity = energy / critical;
    const double left = fmin(largest_piece(severity) * total / s->masses[1], 1.0);
    return (breakup){.result = STRIKE_PASSES,
                     .severity = severity,
                     .loss = 1.0 - left,
                     .spread = sqrt(2.0 * EJECTED_ENERGY * 2.0 * critical)};
}

breakup estimate_breakup(const strike *s) {
    const double mt = s->masses[0];
    const double mp = s->masses[1];
    const double R = s->radii[0];
    const double r = s->radii[1];
    const double total = mt + mp;
    const double b = s->obliquity;
    /* How deep the smaller body enters in the shadow of the other one, and how much of it. */
    const double depth = (R + r) * (1.0 - b);
    const bool whole = r <= 0.0 || R > b * (R + r) + r;
    const double part =
        whole ? 1.0 : (3.0 * r * depth * depth - depth * depth * depth) / (4.0 * r * r * r);
    const double overlap = fmin(fmax(part, 1e-4), 1.0);

    const double mu = reduced(mt, mp);
    const double energy = 0.5 * mu * s->speed * s->speed / total;
    const double critical = critical_energy(s->material, mt, mp) *
                            pow(mu / reduced(mt, overlap * mp), 2.0 - 1.5 * 0.36);
    breakup k = {.severity = energy / critical, .overlap = overlap};
    k.loss = 1.0 - largest_piece(k.severity);
    k.spread = fmin(sqrt(2.0 * EJECTED_ENERGY * energy / k.loss), 0.5 * s->speed);

    const double joined = mt + overlap * mp;
    const double size = cbrt((R * R * R + r * r * r) * joined / total);
    const double escape = sqrt(2.0 * GEO_G * joined / size);
    const double contact = sqrt(2.0 * GEO_G * total / (R + r));
    const double ratio = mp / mt;
    const double water_size = cbrt(3.0 * total / (4.0 * GEO_PI * WATER));
    const bool grazing = b * (R + r) > R;
    if (s->speed <= escape || (grazing && s->speed < contact * merging_limit(ratio, b))) {
        k.result = STRIKE_MERGES;
        k.loss = 0.0;
        k.disk = ratio > SMALLEST_DISK_RATIO ? DISK_SHARE * (1.0 - overlap) * mp / total : 0.0;
        return k;
    }
    if (water_size < REBOUND_SIZE && k.severity < REBOUND_SEVERITY) {
        k.result = STRIKE_REBOUNDS;
        k.loss = 0.0;
        return k;
    }
    if (grazing && (1.0 - k.loss) * total >= mt) {
        breakup passing = graze(s, depth);
        passing.overlap = overlap;
        passing.spread = fmin(passing.spread, 0.5 * s->speed);
        return passing;
    }
    k.result = STRIKE_BREAKS;
    return k;
}

/* ----------------------------------------------------------------- debris */

/* Number of pieces with more than some size: proportional to size ^ -SIZES. */
#define SIZES 2.85
/* Largest piece that leaves, compared with everything that leaves. */
#define SECOND_PIECE ((3.0 - SIZES) / (2.0 * SIZES))
/* The pieces never have more than this part of what leaves. */
#define MOST_IN_PIECES 0.85

/* Splitmix64: the same numbers on every computer. */
static double random_unit(uint64_t *state) {
    *state += UINT64_C(0x9E3779B97F4A7C15);
    uint64_t z = *state;
    z = (z ^ (z >> 30)) * UINT64_C(0xBF58476D1CE4E5B9);
    z = (z ^ (z >> 27)) * UINT64_C(0x94D049BB133111EB);
    return (double)((z ^ (z >> 31)) >> 11) / 9007199254740992.0;
}

static void random_direction(uint64_t *random, double v[3]) {
    const double z = 2.0 * random_unit(random) - 1.0;
    const double angle = 2.0 * GEO_PI * random_unit(random);
    const double flat = sqrt(1.0 - z * z);
    v[0] = flat * cos(angle);
    v[1] = flat * sin(angle);
    v[2] = z;
}

static bool normalize(double v[3]) {
    const double size = length(v);
    for (int32_t k = 0; k < 3 && size > 0.0; ++k) {
        v[k] /= size;
    }
    return size > 0.0;
}

/* What was taken out of a body, seen from its center. */
typedef struct {
    double mass;
    double moment[3]; /* mass * place */
    double momentum[3];
    double angular[3];
} taken;

static void take(taken *t, double mass, const double place[3], const double velocity[3]) {
    double turn[3];
    cross(place, velocity, turn);
    t->mass += mass;
    for (int32_t k = 0; k < 3; ++k) {
        t->moment[k] += mass * place[k];
        t->momentum[k] += mass * velocity[k];
        t->angular[k] += mass * turn[k];
    }
}

/* Adds a piece at some place and with some velocity relative to the center of the body. */
static void add_piece(impact *result, const impact_body *body, const debris *d, double mass,
                      double radius, const double place[3], const double velocity[3],
                      uint64_t *random, taken *t) {
    piece *p = &result->pieces[result->piece_count];
    ++result->piece_count;
    p->mass = mass;
    p->radius = radius;
    p->material = d->materials[random_unit(random) < d->share ? 1 : 0];
    for (int32_t k = 0; k < 3; ++k) {
        p->position[k] = body->position[k] + place[k];
        p->velocity[k] = body->velocity[k] + velocity[k];
    }
    take(t, mass, place, velocity);
}

/*
 * Where a piece starts and its direction. A weak impact throws a cone around the place that was
 * hit. In a strong one the whole body flies apart.
 */
static void choose_direction(const debris *d, uint64_t *random, double start[3], double way[3]) {
    const double all = fmin(d->severity, 1.0);
    double any[3];
    random_direction(random, any);
    const double along = dot(any, d->normal);
    for (int32_t k = 0; k < 3; ++k) {
        start[k] = any[k] - along * d->normal[k];
    }
    if (!normalize(start)) {
        memcpy(start, any, 3 * sizeof(double));
    }
    for (int32_t k = 0; k < 3; ++k) {
        const double cone = d->normal[k] + 0.9 * start[k];
        way[k] =
            (1.0 - all) * cone + 1.2 * all * any[k] + (0.4 + 0.8 * d->obliquity) * d->forward[k];
        start[k] = d->normal[k] * (1.0 - 0.8 * all) + (0.35 + 0.65 * all) * any[k];
    }
    if (!normalize(start)) {
        memcpy(start, d->normal, 3 * sizeof(double));
    }
    if (!normalize(way)) {
        memcpy(way, start, 3 * sizeof(double));
    }
    /* The other body is still behind this one, so nothing can go there. */
    for (int32_t i = 0; i < 2 && d->passes; ++i) {
        double *v = i == 0 ? start : way;
        const double away = dot(v, d->normal);
        for (int32_t k = 0; k < 3; ++k) {
            v[k] += (fabs(away) + 0.1 - away) * d->normal[k];
        }
        (void)normalize(v);
    }
    const double outwards = dot(way, start);
    if (outwards < 0.3) {
        for (int32_t k = 0; k < 3; ++k) {
            way[k] += (0.3 - outwards) * start[k];
        }
        (void)normalize(way);
    }
}

/* Pieces that leave for ever, and the dust with them. */
static void shed_escaping(const impact_body *body, const debris *d, int32_t count, uint64_t *random,
                          impact *result, taken *t) {
    double sum = 0.0;
    for (int32_t i = 1; i <= count; ++i) {
        sum += pow(i, -3.0 / SIZES);
    }
    const double largest =
        fmin(fmin(SECOND_PIECE, MOST_IN_PIECES / fmax(sum, 1.0)) * d->loss, 0.5 * (1.0 - d->loss));
    double mean[3] = {0.0, 0.0, 0.0};
    const double before = t->mass;
    const double momentum[3] = {t->momentum[0], t->momentum[1], t->momentum[2]};
    const double moment[3] = {t->moment[0], t->moment[1], t->moment[2]};
    for (int32_t i = 1; i <= count; ++i) {
        const double part = largest * pow(i, -3.0 / SIZES);
        const double radius = body->radius * cbrt(part);
        double start[3];
        double way[3];
        choose_direction(d, random, start, way);
        /* The small ones are faster, as in the experiments. */
        const double far =
            d->spread * fmin(0.35 - 0.6 * log(1.0 - random_unit(random)), 2.2) * pow(i, 0.1);
        const double distance = (1.02 + 0.3 * random_unit(random)) * body->radius + radius;
        const double speed = sqrt(far * far + 2.0 * GEO_G * d->attraction / distance);
        double velocity[3];
        for (int32_t k = 0; k < 3; ++k) {
            start[k] *= distance;
            velocity[k] = way[k] * speed;
            mean[k] += way[k] / count;
        }
        add_piece(result, body, d, part * body->mass, radius, start, velocity, random, t);
    }
    const double pieces = t->mass - before;
    const double dust = d->loss * body->mass - pieces;
    if (!(dust > 0.0)) {
        return;
    }
    /*
     * The dust balances the pieces, so that the body keeps its place. After a weak impact it still
     * recoils from what leaves. The more it loses, the closer it stays to the center of mass.
     */
    double place[3];
    double velocity[3];
    for (int32_t k = 0; k < 3; ++k) {
        const double flow = d->passes ? 0.0 : d->spread * mean[k] * (1.0 - d->loss);
        place[k] = -(t->moment[k] - moment[k]) / dust;
        velocity[k] = (flow * d->loss * body->mass - (t->momentum[k] - momentum[k])) / dust;
        result->dust.velocity[k] = body->velocity[k] + velocity[k];
    }
    result->dust.mass += dust;
    take(t, dust, place, velocity);
}

/* A disk of pieces around the body. The first one is a moon with a good part of the mass. */
static void shed_disk(const impact_body *body, const debris *d, int32_t count, uint64_t *random,
                      impact *result, taken *t) {
    double east[3] = {d->axis[1], -d->axis[0], 0.0};
    if (!normalize(east)) {
        east[0] = 1.0;
    }
    double north[3];
    cross(d->axis, east, north);
    double sum = 0.0;
    for (int32_t i = 1; i < count; ++i) {
        sum += pow(i, -3.0 / SIZES);
    }
    const double moon = count > 1 ? 0.4 : 1.0;
    for (int32_t i = 0; i < count; ++i) {
        const double part = d->disk * (i == 0 ? moon : (1.0 - moon) * pow(i, -3.0 / SIZES) / sum);
        const double distance =
            body->radius * (i == 0 ? 5.6 : 1.8 + 1.2 * sqrt(random_unit(random)));
        const double angle = 2.0 * GEO_PI * random_unit(random);
        const double tilt = i == 0 ? 0.0 : 0.06 * (random_unit(random) - 0.5);
        const double speed = sqrt(GEO_G * d->attraction / distance);
        double place[3];
        double velocity[3];
        for (int32_t k = 0; k < 3; ++k) {
            place[k] = distance * (cos(angle) * east[k] + sin(angle) * north[k]);
            velocity[k] =
                speed * (cos(angle) * north[k] - sin(angle) * east[k] + tilt * d->axis[k]);
        }
        add_piece(result, body, d, part * body->mass, body->radius * cbrt(part), place, velocity,
                  random, t);
    }
}

/* Pieces that are too slow to leave: they rain on the body in the next hours. */
static void shed_splash(const impact_body *body, const debris *d, int32_t count, uint64_t *random,
                        impact *result, taken *t) {
    const double density = 1.0 / (body->radius * body->radius * body->radius);
    for (int32_t i = 1; i <= count; ++i) {
        const double radius = d->splash * pow(i, -1.0 / SIZES);
        double start[3];
        double way[3];
        choose_direction(d, random, start, way);
        const double distance = 1.05 * body->radius + radius;
        const double speed = sqrt(2.0 * GEO_G * d->attraction / distance) *
                             (0.55 + 0.38 * sqrt(random_unit(random)));
        for (int32_t k = 0; k < 3; ++k) {
            start[k] *= distance;
            way[k] *= speed;
        }
        add_piece(result, body, d, radius * radius * radius * density * body->mass, radius, start,
                  way, random, t);
    }
}

void shed(impact_body *body, const debris *d, int32_t room, uint64_t *random, impact *result) {
    taken t = {0};
    const bool planet = d->attraction > 0.0;
    /* A tiny loss needs fewer pieces: with some hundred meters they would not be seen. */
    const double amount = fmin(cbrt(d->loss / 0.05), 1.0);
    const int32_t disk = planet && d->disk > 0.0 ? room / 3 : 0;
    const int32_t splash = planet && d->splash > 0.0 ? room / 5 : 0;
    const int32_t escaping = (int32_t)((room - disk - splash) * amount);
    result->moon = disk > 0;
    if (disk > 0) {
        shed_disk(body, d, disk, random, result, &t);
    }
    if (d->loss > 0.0) {
        shed_escaping(body, d, escaping, random, result, &t);
    }
    if (splash > 0) {
        shed_splash(body, d, splash, random, result, &t);
    }
    if (body->mass <= 0.0 || t.mass <= 0.0) {
        return;
    }
    const double left = body->mass - t.mass;
    double shift[3];
    double recoil[3];
    double turn[3];
    for (int32_t k = 0; k < 3; ++k) {
        shift[k] = -t.moment[k] / left;
        recoil[k] = -t.momentum[k] / left;
    }
    cross(shift, recoil, turn);
    body->radius *= cbrt(left / body->mass);
    body->mass = left;
    for (int32_t k = 0; k < 3; ++k) {
        body->position[k] += shift[k];
        body->velocity[k] += recoil[k];
        body->spin[k] -= t.angular[k] + left * turn[k];
    }
}
