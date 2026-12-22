#include "random.h"
#include "systems.h"

#include "breakup.h"

#include <stdbool.h>
#include <string.h>

#define EARTH_MASS 3.003e-6
#define EARTH_RADIUS 4.2587e-5
#define KM (1.0 / GEO_KILOMETERS_PER_AU)
#define KM_S (GEO_SECONDS_PER_DAY / GEO_KILOMETERS_PER_AU)

static double norm(const double v[3]) { return sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2]); }

static geo_body planet(double mass, double x) {
    return (geo_body){.x = x, .mass = mass * EARTH_MASS, .radius = EARTH_RADIUS * cbrt(mass)};
}

/* An impact of two planets, with masses in Earths and speed in escape speeds. */
static breakup strike_planets(double a, double b, double speed, double obliquity) {
    strike s = {.masses = {a * EARTH_MASS, b * EARTH_MASS},
                .radii = {EARTH_RADIUS * cbrt(a), EARTH_RADIUS * cbrt(b)},
                .material = GEO_ROCK,
                .obliquity = obliquity};
    s.speed = speed * sqrt(2.0 * GEO_G * (s.masses[0] + s.masses[1]) / (s.radii[0] + s.radii[1]));
    return estimate_breakup(&s);
}

/* What the published laws say about some known impacts. */
static void test_laws(void) {
    /* The impact that is thought to have made the Moon: a merge, with one or two moons in orbit. */
    const breakup moon = strike_planets(0.9, 0.13, 1.05, 0.7);
    CHECK(moon.result == STRIKE_MERGES && moon.loss == 0.0);
    printf("impact of the Moon: %.2f lunar masses in orbit\n", moon.disk * 1.03 / 0.0123);
    CHECK(moon.disk * 1.03 > 0.0123 * 0.8 && moon.disk * 1.03 < 0.0123 * 2.5);
    /* The same impact, faster: the smaller planet continues. */
    CHECK(strike_planets(0.9, 0.13, 1.6, 0.7).result == STRIKE_PASSES);
    CHECK(strike_planets(1.0, 1.0, 1.0, 0.0).result == STRIKE_MERGES);
    /* More speed always leaves less mass, without a jump. */
    double before = strike_planets(1.0, 1.0, 1.29, 0.0).loss;
    double critical = 0.0;
    for (double speed = 1.3; speed < 12.0; speed *= 1.01) {
        const breakup k = strike_planets(1.0, 1.0, speed, 0.0);
        CHECK(k.result == STRIKE_BREAKS && k.loss > before && k.loss - before < 0.02);
        critical = k.loss < 0.5 ? speed : critical;
        before = k.loss;
    }
    /* Half of two equal planets stays at about two times their escape speed. */
    printf("two equal planets lose half of their mass at %.2f escape speeds\n", critical);
    CHECK(critical > 1.8 && critical < 3.0);
    CHECK(before > 0.99 && before < 1.0);

    /* Two rocks of 10 km bounce when they are slow and end as dust at the speed of the belt. */
    strike rocks = {.masses = {7e-16, 7e-16}, .radii = {5.0 * KM, 5.0 * KM}};
    rocks.speed = 0.012 * KM_S;
    CHECK(estimate_breakup(&rocks).result == STRIKE_REBOUNDS);
    rocks.speed = 5.0 * KM_S;
    CHECK(estimate_breakup(&rocks).loss > 0.95);
}

typedef struct {
    double mass;
    double momentum[3];
    double angular[3];
} sums;

/* Everything that exists, without what the simulation says that it lost. */
static sums add_bodies(geo_simulation *s) {
    sums t = {0};
    for (int k = 0; k < GEO_KIND_COUNT; ++k) {
        geo_totals part;
        CHECK(geo_calculate_totals(s, (geo_kind)k, &part) == GEO_OK);
        t.mass += part.mass;
        for (int c = 0; c < 3; ++c) {
            t.momentum[c] += part.momentum[c];
            t.angular[c] += part.angular_momentum[c];
        }
        for (int32_t i = 0; i < geo_count(s, (geo_kind)k); ++i) {
            for (int c = 0; c < 3; ++c) {
                t.angular[c] += geo_all_matter(s, (geo_kind)k)[i].spin[c];
            }
        }
    }
    return t;
}

static const geo_fragment_limits LIMITS = {.each = 120, .total = 300, .seed = 4};

/* Two bodies that touch in the next moment, with their real sizes. */
static geo_simulation *meet(geo_body a, geo_body b, double speed, double obliquity,
                            const geo_fragment_limits *limits) {
    geo_simulation *s = geo_create();
    const double reach = a.radius + b.radius;
    const double escape = sqrt(2.0 * GEO_G * (a.mass + b.mass) / reach);
    a.x = 1.0;
    a.vy = 0.017;
    b.x = 1.0 + reach * sqrt(1.0 - obliquity * obliquity) * (1.0 - 1e-6);
    b.y = reach * obliquity * (1.0 - 1e-6);
    b.vx = -speed * escape;
    b.vy = a.vy;
    CHECK(geo_add(s, GEO_MASSIVE, &a) == 1 && geo_add(s, GEO_MASSIVE, &b) == 2);
    CHECK(geo_set_collisions(s, GEO_RESOLVE_COLLISIONS) == GEO_OK);
    CHECK(geo_set_mass_limit(s, 1e-9) == GEO_OK);
    CHECK(geo_set_fragments(s, limits) == GEO_OK);
    return s;
}

static int32_t count_fragments(const geo_simulation *s) {
    int32_t count = 0;
    for (int32_t i = 0; i < geo_count(s, GEO_SMALL); ++i) {
        count += geo_all_traits(s, GEO_SMALL)[i].origin == GEO_FRAGMENT;
    }
    return count;
}

/*
 * Pieces and dust have, with the bodies that stay, the same mass and momentum as before. The dust
 * is the one of the report, and not what is missing.
 */
static void test_conservation(void) {
    uint64_t state = 21;
    double worst[2] = {0.0, 0.0};
    int most = 0;
    int kinds[8] = {0};
    for (int test = 0; test < 600; ++test) {
        const geo_body a = planet(pow(10.0, random_between(&state, -6.0, 0.7)), 0.0);
        const geo_body b = planet(a.mass / EARTH_MASS * random_between(&state, 0.02, 1.0), 0.0);
        const double speed = pow(10.0, random_between(&state, 0.0, 1.0));
        geo_simulation *s = meet(a, b, speed, random_between(&state, 0.0, 0.98), &LIMITS);
        const sums before = add_bodies(s);
        CHECK(geo_advance(s, 1e-12, 0) == GEO_OK);
        geo_collision c;
        CHECK(geo_take_collisions(s, &c, 1) == 1);
        ++kinds[c.outcome];
        const sums after = add_bodies(s);
        double mass = after.mass + c.dust_mass - before.mass;
        double momentum[3];
        for (int k = 0; k < 3; ++k) {
            momentum[k] = after.momentum[k] + c.dust_mass * c.dust_velocity[k] - before.momentum[k];
        }
        worst[0] = fmax(worst[0], fabs(mass) / before.mass);
        worst[1] = fmax(worst[1], norm(momentum) / norm(before.momentum));
        CHECK(c.piece_count <= LIMITS.each && c.dust_mass >= 0.0);
        most = c.piece_count > most ? c.piece_count : most;
        double pieces = 0.0;
        for (int32_t i = 0; i < c.piece_count; ++i) {
            geo_body p;
            CHECK(geo_get(s, c.first_piece + i, &p) == GEO_OK);
            CHECK(p.mass > 0.0 && p.radius > 0.0);
            pieces += p.mass;
        }
        CHECK_NEAR(pieces, c.piece_mass, 1e-12 * before.mass);
        geo_destroy(s);
    }
    printf("600 impacts of planets: %d merges, %d grazes, %d erosions, %d destructions, up to %d "
           "pieces\n",
           kinds[GEO_MERGED], kinds[GEO_GRAZED], kinds[GEO_ERODED], kinds[GEO_SHATTERED], most);
    printf("  largest relative errors with pieces and dust: mass %.1e, momentum %.1e\n", worst[0],
           worst[1]);
    CHECK(worst[0] < 1e-12 && worst[1] < 1e-12);
    CHECK(kinds[GEO_MERGED] > 50 && kinds[GEO_GRAZED] > 50 && kinds[GEO_ERODED] > 20 &&
          kinds[GEO_SHATTERED] > 100);
}

/* The sizes of the pieces follow the power law that the documentation says. */
static void test_sizes(void) {
    geo_simulation *s = meet(planet(1.0, 0.0), planet(0.5, 0.0), 2.5, 0.1, &LIMITS);
    CHECK(geo_advance(s, 1e-12, 0) == GEO_OK);
    geo_collision c;
    CHECK(geo_take_collisions(s, &c, 1) == 1 && c.piece_count > 60);
    geo_body first;
    CHECK(geo_get(s, c.first_piece, &first) == GEO_OK);
    int escaping = 0;
    for (int32_t i = 1; i < c.piece_count && i < 60; ++i) {
        geo_body p;
        CHECK(geo_get(s, c.first_piece + i, &p) == GEO_OK);
        CHECK_NEAR(first.radius / p.radius, pow(i + 1, 1.0 / 2.85), 1e-9);
        escaping += p.radius > 0.0;
    }
    CHECK(escaping > 50);
    geo_destroy(s);
}

/* The largest piece of the disk is a moon, which stays, and the pieces around it make a ring. */
static void test_disk(void) {
    geo_simulation *s = meet(planet(0.9, 0.0), planet(0.13, 0.0), 1.02, 0.7, &LIMITS);
    CHECK(geo_advance(s, 1e-12, 0) == GEO_OK);
    geo_collision c;
    CHECK(geo_take_collisions(s, &c, 1) == 1 && c.outcome == GEO_MERGED);
    CHECK(geo_count(s, GEO_MASSIVE) == 2 && geo_ids(s, GEO_MASSIVE)[1] == c.first_piece);
    CHECK(geo_advance(s, 30.0, 0) == GEO_OK);
    geo_body earth;
    geo_body moon;
    CHECK(geo_get(s, 1, &earth) == GEO_OK && geo_get(s, c.first_piece, &moon) == GEO_OK);
    const double d[3] = {moon.x - earth.x, moon.y - earth.y, moon.z - earth.z};
    printf("after 30 days, a moon of %.2f lunar masses at %.1f radii and %d pieces of the ring\n",
           moon.mass / EARTH_MASS / 0.0123, norm(d) / earth.radius, count_fragments(s));
    CHECK(norm(d) > 4.0 * earth.radius && norm(d) < 7.0 * earth.radius);
    CHECK(count_fragments(s) > 15);
    geo_destroy(s);
}

/* The same state and seed give the same result, also in a copy. Another seed does not. */
static void test_seed(void) {
    geo_fragment_limits other = LIMITS;
    other.seed = 5;
    geo_simulation *s[3];
    s[0] = meet(planet(1.0, 0.0), planet(0.3, 0.0), 2.0, 0.4, &LIMITS);
    s[1] = geo_create();
    CHECK(geo_copy(s[1], s[0]) == GEO_OK);
    s[2] = meet(planet(1.0, 0.0), planet(0.3, 0.0), 2.0, 0.4, &other);
    const int32_t count = geo_count(s[0], GEO_SMALL);
    CHECK(count == 0);
    for (int i = 0; i < 3; ++i) {
        CHECK(geo_advance(s[i], 0.3, 0) == GEO_OK);
    }
    const size_t bytes = (size_t)geo_count(s[0], GEO_SMALL) * sizeof(double);
    CHECK(bytes > 0 && geo_count(s[1], GEO_SMALL) == geo_count(s[0], GEO_SMALL));
    for (int f = 0; f < GEO_FIELD_COUNT; ++f) {
        const geo_field_index field = (geo_field_index)f;
        CHECK(memcmp(geo_field(s[0], GEO_SMALL, field), geo_field(s[1], GEO_SMALL, field), bytes) ==
              0);
    }
    CHECK(geo_field(s[0], GEO_SMALL, GEO_X)[0] != geo_field(s[2], GEO_SMALL, GEO_X)[0]);
    for (int i = 0; i < 3; ++i) {
        geo_destroy(s[i]);
    }
}

/* A rain of a hundred asteroids over a planet, all in one second: the limit always holds. */
static void test_limits(void) {
    geo_simulation *s = geo_create();
    const geo_body sun = {.mass = 1.0, .radius = 4.65e-3};
    geo_body earth = planet(1.0, 1.0);
    earth.vy = sqrt(GEO_G);
    CHECK(geo_add(s, GEO_MASSIVE, &sun) == 1 && geo_add(s, GEO_MASSIVE, &earth) == 2);
    uint64_t state = 9;
    for (int i = 0; i < 100; ++i) {
        const double angle = 0.0628 * i;
        const double distance = EARTH_RADIUS * (1.5 + 0.0005 * i);
        const double speed = 15.0 * KM_S;
        const double size = random_between(&state, 50.0, 600.0) * KM;
        const geo_body b = {.x = 1.0 + distance * cos(angle),
                            .y = distance * sin(angle),
                            .z = random_between(&state, -0.3, 0.3) * EARTH_RADIUS,
                            .vx = -speed * cos(angle),
                            .vy = earth.vy - speed * sin(angle),
                            .mass = 1.6837e6 * 3.0 * 4.0 / 3.0 * GEO_PI * size * size * size,
                            .radius = size};
        CHECK(geo_add(s, GEO_SMALL, &b) > 0);
        const geo_traits traits = {.center = 2};
        CHECK(geo_set_traits(s, 3 + i, 1, &traits) == GEO_OK);
    }
    CHECK(geo_set_collisions(s, GEO_RESOLVE_COLLISIONS) == GEO_OK);
    const geo_fragment_limits bad = {.each = GEO_MAX_PIECES + 1, .total = 10};
    CHECK(geo_set_fragments(s, &bad) == GEO_ERROR_INVALID_ARGUMENT);
    CHECK(geo_set_fragments(s, &LIMITS) == GEO_OK);
    const sums before = add_bodies(s);
    int32_t largest = 0;
    for (int part = 1; part <= 400; ++part) {
        CHECK(geo_advance(s, 0.0025 * part, 0) == GEO_OK);
        const int32_t count = count_fragments(s);
        CHECK(count <= LIMITS.total);
        largest = count > largest ? count : largest;
    }
    geo_losses lost;
    CHECK(geo_get_losses(s, &lost) == GEO_OK);
    const sums after = add_bodies(s);
    printf("rain of asteroids: %.0f impacts, up to %d fragments\n", lost.collisions, largest);
    CHECK(lost.collisions >= 100.0 && largest > LIMITS.total / 2);
    CHECK(fabs((after.mass + lost.mass) / before.mass - 1.0) < 1e-12);
    geo_destroy(s);
}

int main(void) {
    test_laws();
    test_conservation();
    test_sizes();
    test_disk();
    test_seed();
    test_limits();
    return 0;
}
