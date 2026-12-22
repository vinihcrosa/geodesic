/*
 * A long session: some years of the solar system with its moons, where asteroids rain on the
 * planets five times a year and large bodies hit some of them. The years are the first argument.
 *
 * Small bodies attract nothing, so gravity alone changes the sum of the momentum when it moves
 * them. What has to stay the same is therefore checked in two parts:
 *
 * - everything together, with the losses, from right before to right after each impact, without
 *   what gravity gives to the small bodies in that time;
 * - the massive bodies, from one impact to the next one.
 *
 * Both changes are added for the whole session, and compared with the sums of the whole system.
 * What is left comes mostly from the reading: the clock cannot tell the moment of an impact better
 * than one part in 1e16 of the time since the start, and heavy fragments fall meanwhile.
 */
#include "random.h"
#include "solar_system.h"

#include <stdlib.h>

#define WAVES_PER_YEAR 5
#define ASTEROIDS 20

typedef struct {
    double mass;
    double momentum[3];
    double angular[3];
} sums;

static void add_kind(geo_simulation *s, geo_kind kind, sums *t) {
    geo_totals part;
    CHECK(geo_calculate_totals(s, kind, &part) == GEO_OK);
    t->mass += part.mass;
    for (int c = 0; c < 3; ++c) {
        t->momentum[c] += part.momentum[c];
        t->angular[c] += part.angular_momentum[c];
        for (int32_t i = 0; i < geo_count(s, kind); ++i) {
            t->angular[c] += geo_all_matter(s, kind)[i].spin[c];
        }
    }
}

static sums massive_bodies(geo_simulation *s) {
    sums t = {0};
    add_kind(s, GEO_MASSIVE, &t);
    return t;
}

static sums everything(geo_simulation *s) {
    geo_losses lost;
    CHECK(geo_get_losses(s, &lost) == GEO_OK);
    sums t = {.mass = lost.mass};
    for (int c = 0; c < 3; ++c) {
        t.momentum[c] = lost.momentum[c];
        t.angular[c] = lost.angular_momentum[c];
    }
    add_kind(s, GEO_MASSIVE, &t);
    add_kind(s, GEO_SMALL, &t);
    return t;
}

/*
 * What gravity gives to the small bodies in some time, as momentum and angular momentum. Even the
 * shortest time that the clock can measure is enough to notice it when the fragments are heavy.
 */
static void add_pull(geo_simulation *s, double time, sums *t) {
    const double *mass = geo_field(s, GEO_MASSIVE, GEO_MASS);
    const double *place[2][3];
    for (int k = 0; k < GEO_KIND_COUNT; ++k) {
        for (int c = 0; c < 3; ++c) {
            place[k][c] = geo_field(s, (geo_kind)k, (geo_field_index)(GEO_X + c));
        }
    }
    for (int32_t i = 0; i < geo_count(s, GEO_SMALL); ++i) {
        const double own = geo_field(s, GEO_SMALL, GEO_MASS)[i];
        const double at[3] = {place[GEO_SMALL][0][i], place[GEO_SMALL][1][i],
                              place[GEO_SMALL][2][i]};
        double pull[3] = {0.0, 0.0, 0.0};
        for (int32_t j = 0; j < geo_count(s, GEO_MASSIVE); ++j) {
            double d[3];
            for (int c = 0; c < 3; ++c) {
                d[c] = place[GEO_MASSIVE][c][j] - at[c];
            }
            const double r = length(d);
            for (int c = 0; c < 3; ++c) {
                pull[c] += time * GEO_G * own * mass[j] * d[c] / (r * r * r);
            }
        }
        for (int c = 0; c < 3; ++c) {
            const int a = (c + 1) % 3;
            const int b = (c + 2) % 3;
            t->momentum[c] += pull[c];
            t->angular[c] += at[a] * pull[b] - at[b] * pull[a];
        }
    }
}

/* What changed without a reason, for the whole session, and the most in one moment. */
typedef struct {
    double momentum[3];
    double angular[3];
    double worst;
} drift;

static void add_change(drift *d, const sums *before, const sums *after) {
    double change[3];
    for (int c = 0; c < 3; ++c) {
        change[c] = after->momentum[c] - before->momentum[c];
        d->momentum[c] += change[c];
        d->angular[c] += after->angular[c] - before->angular[c];
    }
    d->worst = fmax(d->worst, length(change));
}

/* The sums of the sizes of the momentum and of the angular momentum of the massive bodies. */
static void measure_sizes(geo_simulation *s, double size[2]) {
    size[0] = size[1] = 0.0;
    for (int32_t i = 0; i < geo_count(s, GEO_MASSIVE); ++i) {
        geo_body b;
        CHECK(geo_get(s, geo_ids(s, GEO_MASSIVE)[i], &b) == GEO_OK);
        const double momentum[3] = {b.mass * b.vx, b.mass * b.vy, b.mass * b.vz};
        const double angular[3] = {b.y * momentum[2] - b.z * momentum[1],
                                   b.z * momentum[0] - b.x * momentum[2],
                                   b.x * momentum[1] - b.y * momentum[0]};
        size[0] += length(momentum);
        size[1] += length(angular);
    }
}

/* Something that falls on a planet from a distance of some of its radii. */
static geo_body falling(uint64_t *state, const geo_body *target, double mass, double radius,
                        double distance, double speed) {
    const double angle = random_between(state, 0.0, 2.0 * GEO_PI);
    const double side = 0.9 * sqrt(random_unit(state)) * target->radius;
    const double turn = random_between(state, 0.0, 2.0 * GEO_PI);
    const double from[2] = {cos(angle), sin(angle)};
    const double far = distance * target->radius;
    const double start = speed * sqrt(2.0 * GEO_G * (target->mass + mass) / target->radius);
    return (geo_body){.x = target->x + from[0] * far - from[1] * side * cos(turn),
                      .y = target->y + from[1] * far + from[0] * side * cos(turn),
                      .z = target->z + side * sin(turn),
                      .vx = target->vx - from[0] * start,
                      .vy = target->vy - from[1] * start,
                      .vz = target->vz,
                      .mass = mass,
                      .radius = radius};
}

/* Advances to a time and follows every impact until there. Returns how many there were. */
static int32_t follow(geo_simulation *s, geo_simulation *scout, double end, drift *d) {
    CHECK(geo_copy(scout, s) == GEO_OK);
    CHECK(geo_advance(scout, end, 0) == GEO_OK);
    geo_collision found[GEO_MAX_REPORTS];
    const int32_t count = geo_take_collisions(scout, found, GEO_MAX_REPORTS);
    CHECK(count >= 0 && count < GEO_MAX_REPORTS);
    sums massive = massive_bodies(s);
    for (int32_t i = 0; i < count; ++i) {
        /* The closest moments that the clock can tell apart, with some room. */
        const double gap = 4.0 * (nextafter(found[i].time, 1e300) - found[i].time);
        if (found[i].time + gap <= geo_time(s)) {
            continue; /* it happened with the one before */
        }
        CHECK(geo_advance(s, fmax(found[i].time - gap, geo_time(s)), 0) == GEO_OK);
        const sums quiet = massive_bodies(s);
        add_change(d, &massive, &quiet);
        sums before = everything(s);
        const double start = geo_time(s);
        add_pull(s, found[i].time - start, &before);
        CHECK(geo_advance(s, fmin(found[i].time + gap, end), 0) == GEO_OK);
        add_pull(s, geo_time(s) - found[i].time, &before);
        const sums after = everything(s);
        add_change(d, &before, &after);
        massive = massive_bodies(s);
    }
    CHECK(geo_advance(s, end, 0) == GEO_OK);
    const sums quiet = massive_bodies(s);
    add_change(d, &massive, &quiet);
    CHECK(geo_take_collisions(s, found, GEO_MAX_REPORTS) == count);
    return count;
}

int main(int argc, char **argv) {
    const int years = argc > 1 ? atoi(argv[1]) : 1;
    solar_system system;
    load_solar_system(&system, false);
    geo_simulation *s = system.simulation;
    geo_simulation *scout = geo_create();
    CHECK(geo_set_collisions(s, GEO_RESOLVE_COLLISIONS) == GEO_OK);
    CHECK(geo_set_mass_limit(s, 1e-12) == GEO_OK);
    const geo_fragment_limits limits = {.each = 120, .total = 1500, .seed = 1};
    CHECK(geo_set_fragments(s, &limits) == GEO_OK);

    const char *targets[] = {"earth", "mars", "jupiter", "venus", "mercury", "saturn", "moon"};
    double size[2];
    measure_sizes(s, size);

    uint64_t state = 42;
    drift d = {0};
    double mass = everything(s).mass;
    int32_t impacts = 0;
    int32_t most = 0;
    const double wave_time = 365.25 / WAVES_PER_YEAR;
    for (int wave = 0; wave < years * WAVES_PER_YEAR; ++wave) {
        const int32_t id = find_body(&system, targets[wave % 7]);
        geo_body target;
        CHECK(id > 0 && geo_get(s, id, &target) == GEO_OK);
        for (int i = 0; i < ASTEROIDS; ++i) {
            const geo_body b = falling(&state, &target, 3e-9 * target.mass, 2e-3 * target.radius,
                                       random_between(&state, 3.0, 20.0), 1.5);
            CHECK(geo_add(s, GEO_SMALL, &b) > 0);
            mass += b.mass;
        }
        if (wave % 9 == 4) {
            const geo_body b =
                falling(&state, &target, 0.05 * target.mass, 0.4 * target.radius, 30.0, 1.4);
            CHECK(geo_add(s, GEO_MASSIVE, &b) > 0);
            mass += b.mass;
        }
        /* The impacts of the first two days, in short parts, and then the time until the next. */
        const double start = wave * wave_time;
        for (int part = 1; part <= 200; ++part) {
            impacts += follow(s, scout, start + 0.01 * part, &d);
        }
        for (int part = 1; part <= 10; ++part) {
            impacts += follow(s, scout, start + 2.0 + (wave_time - 2.0) * part / 10.0, &d);
        }
        most = geo_count(s, GEO_SMALL) > most ? geo_count(s, GEO_SMALL) : most;
    }

    geo_losses lost;
    CHECK(geo_get_losses(s, &lost) == GEO_OK);
    const double mass_error = fabs(everything(s).mass / mass - 1.0);
    const double momentum_error = length(d.momentum) / size[0];
    const double angular_error = length(d.angular) / size[1];
    printf("session of %d years: %d impacts, up to %d small bodies\n", years, impacts, most);
    printf("relative errors: mass %.1e, momentum %.1e (worst moment %.1e), angular momentum %.1e\n",
           mass_error, momentum_error, d.worst / size[0], angular_error);
    CHECK((int32_t)lost.collisions == impacts);
    CHECK(impacts > 50 * years * WAVES_PER_YEAR);
    CHECK(mass_error < 1e-12);
    CHECK(momentum_error < 1e-12);
    CHECK(angular_error < 1e-12);
    geo_destroy(scout);
    geo_destroy(s);
    return 0;
}
