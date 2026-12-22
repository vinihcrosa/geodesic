#include "random.h"
#include "systems.h"

#include <stdbool.h>
#include <string.h>

/* One Earth mass and radius. */
#define EARTH_MASS 3.003e-6
#define EARTH_RADIUS 4.2587e-5
#define KM (1.0 / GEO_KILOMETERS_PER_AU)
#define KM_S (GEO_SECONDS_PER_DAY / GEO_KILOMETERS_PER_AU)

/* Mass, momentum and angular momentum of everything, with rotations and losses. */
typedef struct {
    double mass;
    double momentum[3];
    double angular_momentum[3];
    double moving;   /* kinetic energy of the centers */
    double rotating; /* kinetic energy of the rotations */
} sums;

static double norm(const double v[3]) { return sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2]); }

static sums add_everything(geo_simulation *s) {
    geo_losses lost;
    CHECK(geo_get_losses(s, &lost) == GEO_OK);
    sums t = {.mass = lost.mass};
    for (int c = 0; c < 3; ++c) {
        t.momentum[c] = lost.momentum[c];
        t.angular_momentum[c] = lost.angular_momentum[c];
    }
    for (int k = 0; k < GEO_KIND_COUNT; ++k) {
        geo_totals part;
        CHECK(geo_calculate_totals(s, (geo_kind)k, &part) == GEO_OK);
        t.mass += part.mass;
        t.moving += part.kinetic_energy;
        for (int c = 0; c < 3; ++c) {
            t.momentum[c] += part.momentum[c];
            t.angular_momentum[c] += part.angular_momentum[c];
        }
        const geo_matter *matter = geo_all_matter(s, (geo_kind)k);
        for (int32_t i = 0; i < geo_count(s, (geo_kind)k); ++i) {
            const double mass = geo_field(s, (geo_kind)k, GEO_MASS)[i];
            const double radius = geo_field(s, (geo_kind)k, GEO_RADIUS)[i];
            const double spin = norm(matter[i].spin);
            t.rotating += mass > 0.0 ? 0.5 * spin * spin / (0.4 * mass * radius * radius) : 0.0;
            for (int c = 0; c < 3; ++c) {
                t.angular_momentum[c] += matter[i].spin[c];
            }
        }
    }
    return t;
}

static double difference(const double a[3], const double b[3]) {
    const double d[3] = {a[0] - b[0], a[1] - b[1], a[2] - b[2]};
    return norm(d);
}

static void random_direction(uint64_t *state, double size, double v[3]) {
    double length;
    do {
        for (int c = 0; c < 3; ++c) {
            v[c] = random_between(state, -1.0, 1.0);
        }
        length = norm(v);
    } while (length > 1.0 || length < 0.1);
    for (int c = 0; c < 3; ++c) {
        v[c] *= size / length;
    }
}

/* A body of any size, from a rock to a giant planet. */
static geo_body random_body(uint64_t *state) {
    const double radius = KM * pow(10.0, random_between(state, 0.0, 4.5));
    const double density = 1.6837e6 * random_between(state, 0.5, 8.0);
    return (geo_body){.radius = radius,
                      .mass = 4.0 / 3.0 * GEO_PI * radius * radius * radius * density};
}

static double escape_speed(const geo_body *a, const geo_body *b) {
    return sqrt(2.0 * GEO_G * (a->mass + b->mass) / (a->radius + b->radius));
}

/* Two bodies that touch, of any kind, size, material and rotation. */
static void test_random_impacts(void) {
    enum { CASES = 10000 };
    uint64_t state = 11;
    int outcomes[8] = {0};
    double worst[3] = {0.0, 0.0, 0.0};
    for (int test = 0; test < CASES; ++test) {
        geo_simulation *s = geo_create();
        geo_body b[2] = {random_body(&state), random_body(&state)};
        if (random_unit(&state) < 0.4) {
            const double size = random_between(&state, 0.3, 1.0);
            b[1] = b[0];
            b[1].radius *= size;
            b[1].mass *= size * size * size;
        }
        const double seen = random_unit(&state) < 0.5 ? 1.0 : random_between(&state, 1.0, 400.0);
        const double distance = seen * (b[0].radius + b[1].radius);
        double normal[3];
        double velocity[3];
        random_direction(&state, 1.0, normal);
        const double escape = escape_speed(&b[0], &b[1]);
        random_direction(&state, escape * pow(10.0, random_between(&state, -1.0, 2.0)), velocity);
        double approach = 0.0;
        for (int c = 0; c < 3; ++c) {
            approach += normal[c] * velocity[c];
        }
        const double sign = approach < 0.0 ? 1.0 : -1.0;
        const double drift = 5.0 * KM_S;
        /* A tiny part inside, so that they already touch. More would be another case with visible
         * sizes: bodies that overlapped before, which do not collide. */
        const double place = distance * (1.0 - (seen > 1.0 ? 1e-9 : 1e-5));
        b[0].x = 1.0;
        b[0].vy = drift;
        b[1].x = 1.0 + sign * normal[0] * place;
        b[1].y = sign * normal[1] * place;
        b[1].z = sign * normal[2] * place;
        b[1].vx = velocity[0];
        b[1].vy = drift + velocity[1];
        b[1].vz = velocity[2];
        for (int i = 0; i < 2; ++i) {
            const geo_kind kind = random_unit(&state) < 0.5 ? GEO_MASSIVE : GEO_SMALL;
            CHECK(geo_add(s, kind, &b[i]) == i + 1);
            const geo_traits traits = {.seen_scale = seen, .seen_power = 1.0};
            CHECK(geo_set_traits(s, i + 1, 1, &traits) == GEO_OK);
            geo_matter matter = {.material = (geo_material)(random_unit(&state) * 6.0)};
            const double most =
                0.4 * b[i].mass * sqrt(GEO_G * b[i].mass * b[i].radius) * random_unit(&state);
            random_direction(&state, most, matter.spin);
            CHECK(geo_set_matter(s, i + 1, 1, &matter) == GEO_OK);
        }
        const sums before = add_everything(s);
        CHECK(geo_set_collisions(s, GEO_RESOLVE_COLLISIONS) == GEO_OK);
        CHECK(geo_advance(s, 0.0, 0) == GEO_OK);
        geo_collision c[2];
        /* At zero time the integrators did not look for contacts: any step does. */
        const double moment = 1e-14 * distance / norm(velocity);
        CHECK(geo_advance(s, moment, 0) == GEO_OK);
        const int32_t taken = geo_take_collisions(s, c, 2);
        CHECK(taken == 1);
        CHECK(c[0].outcome > GEO_PASSED && c[0].outcome < 8);
        ++outcomes[c[0].outcome];
        const int32_t left = geo_count(s, GEO_MASSIVE) + geo_count(s, GEO_SMALL);
        CHECK(left == (c[0].outcome == GEO_BOUNCED || c[0].outcome == GEO_GRAZED ? 2 : 1));

        const sums after = add_everything(s);
        const double mass_error = fabs(after.mass / before.mass - 1.0);
        const double momentum_error =
            difference(after.momentum, before.momentum) / norm(before.momentum);
        /* Compared with the rotation and orbit of both, and with the one around the origin. */
        const double turning = difference(after.angular_momentum, before.angular_momentum) /
                               norm(before.angular_momentum);
        worst[0] = fmax(worst[0], mass_error);
        worst[1] = fmax(worst[1], momentum_error);
        worst[2] = fmax(worst[2], turning);
        /* What their attraction can add during the rest of this short time. */
        const double fall = 2e-14 * GEO_G * b[0].mass * b[1].mass / distance;
        CHECK(after.moving <= before.moving * (1.0 + 1e-12) + fall);
        if (c[0].outcome == GEO_BOUNCED) {
            CHECK(after.moving + after.rotating <=
                  (before.moving + before.rotating) * (1.0 + 1e-12) + fall);
        }
        /* They do not touch again at once. */
        CHECK(geo_advance(s, 1e12 * moment, 0) == GEO_OK);
        CHECK(geo_take_collisions(s, c, 2) == 0);
        geo_destroy(s);
    }
    printf("%d impacts: %d merges, %d bounces, %d grazes, %d erosions, %d destructions\n", CASES,
           outcomes[GEO_MERGED], outcomes[GEO_BOUNCED], outcomes[GEO_GRAZED], outcomes[GEO_ERODED],
           outcomes[GEO_SHATTERED]);
    printf("  largest relative errors: mass %.1e, momentum %.1e, angular momentum %.1e\n", worst[0],
           worst[1], worst[2]);
    CHECK(worst[0] < 1e-12 && worst[1] < 1e-12 && worst[2] < 1e-12);
    CHECK(outcomes[GEO_MERGED] > 500 && outcomes[GEO_BOUNCED] > 30 && outcomes[GEO_GRAZED] > 100 &&
          outcomes[GEO_ERODED] > 100 && outcomes[GEO_SHATTERED] > 100);
}

/* With real sizes nothing goes to the losses: the orbit becomes rotation. */
static void test_merge(void) {
    geo_simulation *s = geo_create();
    const double speed = 0.5 * sqrt(2.0 * GEO_G * 2.0 * EARTH_MASS / (2.0 * EARTH_RADIUS));
    const geo_body a = {.mass = EARTH_MASS, .radius = EARTH_RADIUS, .x = 0.1};
    geo_body b = a;
    b.x += 2.5 * EARTH_RADIUS;
    b.y = EARTH_RADIUS;
    b.vx = -speed;
    CHECK(geo_add(s, GEO_MASSIVE, &a) == 1 && geo_add(s, GEO_MASSIVE, &b) == 2);
    const geo_matter matter = {.spin = {0.0, 0.0, 1e-18}, .material = GEO_ROCK};
    CHECK(geo_set_matter(s, 1, 1, &matter) == GEO_OK);
    CHECK(geo_set_collisions(s, GEO_RESOLVE_COLLISIONS) == GEO_OK);
    const sums before = add_everything(s);
    CHECK(geo_advance(s, 0.1, 0) == GEO_OK);
    geo_collision c;
    CHECK(geo_take_collisions(s, &c, 1) == 1 && c.outcome == GEO_MERGED);
    CHECK(c.speed < 1.0001 * c.escape_speed && c.speed > 0.6 * c.escape_speed);
    geo_losses lost;
    CHECK(geo_get_losses(s, &lost) == GEO_OK && lost.collisions == 1.0);
    CHECK(norm(lost.angular_momentum) < 1e-12 * norm(before.angular_momentum));
    geo_body whole;
    CHECK(geo_get(s, 1, &whole) == GEO_OK && geo_get(s, 2, &whole) == GEO_ERROR_NOT_FOUND);
    CHECK(geo_get(s, 1, &whole) == GEO_OK);
    CHECK_NEAR(whole.mass, 2.0 * EARTH_MASS, 1e-20);
    CHECK_NEAR(whole.radius, EARTH_RADIUS * cbrt(2.0), 1e-18);
    CHECK_NEAR(whole.vx, -0.5 * speed, 1e-15);
    const sums after = add_everything(s);
    CHECK(difference(after.momentum, before.momentum) < 1e-12 * norm(before.momentum));
    CHECK(difference(after.angular_momentum, before.angular_momentum) <
          1e-12 * norm(before.angular_momentum));
    geo_destroy(s);
}

/* Groups of bodies that touch, at rest or not, end in a limited number of impacts. */
static void test_touching_groups(void) {
    uint64_t state = 5;
    int most = 0;
    for (int test = 0; test < 300; ++test) {
        geo_simulation *s = geo_create();
        const int count = 2 + (int)(random_unit(&state) * 9.0);
        const bool massive = test % 3 == 0;
        const double radius = massive ? EARTH_RADIUS : 10.0 * KM;
        const double mass = massive ? EARTH_MASS : EARTH_MASS * pow(radius / EARTH_RADIUS, 3.0);
        const double speed = test % 2 ? 0.0 : 30.0 * sqrt(GEO_G * mass / radius);
        if (!massive) {
            const geo_body sun = {.x = -1.0, .mass = 1.0};
            CHECK(geo_add(s, GEO_MASSIVE, &sun) == 1);
        }
        for (int i = 0; i < count; ++i) {
            const double angle = 2.0 * GEO_PI * i / count;
            const double ring = i % 2 ? radius : 2.1 * radius;
            const geo_body b = {.x = ring * cos(angle),
                                .y = ring * sin(angle),
                                .z = random_between(&state, -0.3, 0.3) * radius,
                                .vx = random_between(&state, -speed, speed),
                                .vy = random_between(&state, -speed, speed),
                                .vz = random_between(&state, -speed, speed),
                                .mass = mass,
                                .radius = radius};
            CHECK(geo_add(s, massive ? GEO_MASSIVE : GEO_SMALL, &b) > 0);
        }
        CHECK(geo_set_collisions(s, GEO_RESOLVE_COLLISIONS) == GEO_OK);
        const sums before = add_everything(s);
        CHECK(geo_advance(s, 3.0, 20000) == GEO_OK);
        geo_losses lost;
        CHECK(geo_get_losses(s, &lost) == GEO_OK);
        most = lost.collisions > most ? (int)lost.collisions : most;
        const sums after = add_everything(s);
        CHECK(fabs(after.mass / before.mass - 1.0) < 1e-12);
        geo_destroy(s);
    }
    printf("groups of up to 10 bodies that touch: at most %d impacts in three days\n", most);
    CHECK(most < 200);
}

/* An asteroid that grows over the limit starts to attract, with the same identifier. */
static void test_growth(void) {
    geo_simulation *s = geo_create();
    const double mass = 1e-9;
    const double radius = 500.0 * KM;
    const geo_body sun = {.mass = 1.0, .radius = 4.65e-3};
    CHECK(geo_add(s, GEO_MASSIVE, &sun) == 1);
    for (int i = 0; i < 3; ++i) {
        const geo_body b = {.x = 2.0 + 2.5 * radius * i,
                            .vy = sqrt(GEO_G / 2.0),
                            .vx = i == 1 ? -0.1 * KM_S : 0.0,
                            .mass = i == 2 ? 1e-15 : mass,
                            .radius = i == 2 ? KM : radius};
        CHECK(geo_add(s, GEO_SMALL, &b) == i + 2);
    }
    CHECK(geo_set_mass_limit(s, -1.0) == GEO_ERROR_INVALID_ARGUMENT);
    CHECK(geo_set_mass_limit(s, 1.5 * mass) == GEO_OK);
    CHECK(geo_set_collisions(s, GEO_RESOLVE_COLLISIONS) == GEO_OK);
    CHECK(geo_advance(s, 0.05, 0) == GEO_OK);
    geo_collision c;
    CHECK(geo_take_collisions(s, &c, 1) == 1 && c.outcome == GEO_MERGED);
    CHECK(geo_count(s, GEO_MASSIVE) == 2 && geo_ids(s, GEO_MASSIVE)[1] == c.ids[0]);
    geo_body b;
    CHECK(geo_get(s, c.ids[0], &b) == GEO_OK);
    CHECK_NEAR(b.mass, 2.0 * mass, 1e-20);
    CHECK(geo_get(s, c.ids[1], &b) == GEO_ERROR_NOT_FOUND);
    /* The grain next to it now falls towards it. */
    CHECK(geo_get(s, 4, &b) == GEO_OK && b.vx < 0.0);
    geo_destroy(s);
}

/*
 * Two planets on the same orbit meet, with asteroids around them. The state does not depend on how
 * often it is read, and copies continue in the same way.
 */
static void test_solar_system(void) {
    geo_simulation *s[3];
    uint64_t state = 3;
    s[0] = create_solar_system();
    for (int i = 0; i < 9; ++i) {
        geo_body b;
        CHECK(geo_get(s[0], i + 1, &b) == GEO_OK);
        b.radius = i == 0 ? 4.65e-3 : EARTH_RADIUS;
        CHECK(geo_set(s[0], i + 1, &b) == GEO_OK);
    }
    geo_body earth;
    CHECK(geo_get(s[0], 4, &earth) == GEO_OK);
    /* It falls on the Earth from a tenth of an astronomical unit. */
    const geo_body thrown = {.x = earth.x * 1.1,
                             .y = earth.y * 1.1,
                             .z = 1e-5,
                             .vx = earth.vx - earth.x * 0.01,
                             .vy = earth.vy - earth.y * 0.01,
                             .mass = 0.1 * EARTH_MASS,
                             .radius = 0.5 * EARTH_RADIUS};
    const int32_t planet = geo_add(s[0], GEO_MASSIVE, &thrown);
    const geo_traits seen = {.seen_scale = 100.0, .seen_power = 1.0};
    CHECK(geo_set_traits(s[0], planet, 1, &seen) == GEO_OK);
    for (int i = 0; i < 400; ++i) {
        const geo_orbit orbit = {.semi_major_axis = random_between(&state, 0.95, 1.05),
                                 .eccentricity = random_between(&state, 0.0, 0.1),
                                 .inclination = random_between(&state, 0.0, 0.01),
                                 .mean_anomaly = random_between(&state, 0.0, 6.28)};
        const int32_t id = add_in_orbit(s[0], GEO_SMALL, 1, &orbit, 1e-15);
        geo_body b;
        CHECK(geo_get(s[0], id, &b) == GEO_OK);
        b.radius = 2e-3;
        CHECK(geo_set(s[0], id, &b) == GEO_OK);
    }
    CHECK(geo_set_collisions(s[0], GEO_RESOLVE_COLLISIONS) == GEO_OK);
    const sums before = add_everything(s[0]);
    for (int i = 1; i < 3; ++i) {
        s[i] = geo_create();
        CHECK(geo_copy(s[i], s[0]) == GEO_OK);
    }
    CHECK(geo_advance(s[0], 60.0, 0) == GEO_OK);
    for (int part = 1; part <= 1000; ++part) {
        CHECK(geo_advance(s[1], 0.06 * part, 0) == GEO_OK);
    }
    CHECK(geo_advance(s[1], 60.0, 0) == GEO_OK);
    while (geo_advance(s[2], 60.0, 1) == GEO_INCOMPLETE) {
    }
    geo_losses lost;
    CHECK(geo_get_losses(s[0], &lost) == GEO_OK);
    const sums after = add_everything(s[0]);
    printf("solar system: %.0f impacts in 60 days, mass error %.1e, momentum change %.1e of the "
           "one of the Earth\n",
           lost.collisions, fabs(after.mass / before.mass - 1.0),
           difference(after.momentum, before.momentum) / (EARTH_MASS * 0.0172));
    CHECK(lost.collisions > 5.0);
    CHECK(geo_get(s[0], planet, &earth) == GEO_ERROR_NOT_FOUND);
    CHECK(fabs(after.mass / before.mass - 1.0) < 1e-12);
    for (int i = 1; i < 3; ++i) {
        for (int k = 0; k < GEO_KIND_COUNT; ++k) {
            const int32_t count = geo_count(s[0], (geo_kind)k);
            CHECK(geo_count(s[i], (geo_kind)k) == count);
            for (int f = 0; f < GEO_FIELD_COUNT; ++f) {
                CHECK(memcmp(geo_field(s[0], (geo_kind)k, (geo_field_index)f),
                             geo_field(s[i], (geo_kind)k, (geo_field_index)f),
                             (size_t)count * sizeof(double)) == 0);
            }
        }
        geo_destroy(s[i]);
    }
    geo_destroy(s[0]);
}

int main(void) {
    test_random_impacts();
    test_merge();
    test_touching_groups();
    test_growth();
    test_solar_system();
    return 0;
}
