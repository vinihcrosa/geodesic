/* Bodies that a tide tears apart: where it happens, what is conserved and where the matter goes. */
#include "../src/hole.h"
#include "check.h"
#include "geodesic/geodesic.h"

#include <stdlib.h>

#define SUN_RADIUS 0.00465047
#define KILOMETER (1.0 / 149597870.7)
#define EARTH_MASS 3.003489615450203e-6
/* A white dwarf: the mass of a small star in the size of a planet. */
#define DWARF_MASS 0.6
#define DWARF_RADIUS (8900.0 * KILOMETER)

static const geo_fragment_limits LIMITS = {
    .each = 100, .total = 1000, .seed = 1, .stream = 2000, .stream_total = 4000};

static geo_simulation *begin(void) {
    geo_simulation *s = geo_create();
    CHECK(geo_set_collisions(s, GEO_RESOLVE_COLLISIONS) == GEO_OK);
    CHECK(geo_set_fragments(s, &LIMITS) == GEO_OK);
    return s;
}

static int32_t add(geo_simulation *s, geo_kind kind, geo_material material, const geo_body *body) {
    const int32_t id = geo_add(s, kind, body);
    const geo_matter matter = {.material = material};
    CHECK(id > 0 && geo_set_matter(s, id, 1, &matter) == GEO_OK);
    return id;
}

/* A body that comes from rest at infinity, now at a distance, whose orbit has a closest point. */
static geo_body arrive(double hole, double distance, double closest, double mass, double radius) {
    const double c = GEO_SPEED_OF_LIGHT;
    const double rs = geo_horizon_radius(hole);
    /* Angular momentum for an energy of exactly m c^2. */
    const double near = rs / closest;
    const double momentum = c * closest * sqrt(near / (1.0 - near));
    const double gap = 1.0 - rs / distance;
    const double across = momentum / distance * gap;
    /* dr/dt of the model, which is the one of general relativity for this energy. */
    const double radial =
        gap *
        sqrt(fmax(rs / distance * c * c - gap * momentum * momentum / (distance * distance), 0.0));
    return (geo_body){.x = distance, .vx = -radial, .vy = across, .mass = mass, .radius = radius};
}

static geo_collision next_event(geo_simulation *s, double step, int32_t most) {
    geo_collision event = {.outcome = -1};
    for (int32_t i = 0; i < most; ++i) {
        CHECK(geo_advance(s, geo_time(s) + step, 0) == GEO_OK);
        if (geo_take_collisions(s, &event, 1) == 1) {
            break;
        }
    }
    return event;
}

static double length3(const double v[3]) { return sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2]); }

static void test_distance(void) {
    const geo_body sun = {.mass = 1.0, .radius = SUN_RADIUS};
    CHECK_NEAR(geo_tidal_distance(1e6, &sun, GEO_PLASMA), 100.0 * SUN_RADIUS, 1e-15);
    /* The same density, the same distance, whatever its size is. */
    const geo_body part = {.mass = 1e-3, .radius = 0.1 * SUN_RADIUS};
    CHECK_NEAR(geo_tidal_distance(1e6, &part, GEO_GAS), 100.0 * SUN_RADIUS, 1e-14);
    const geo_body rock = {.mass = 1e-15, .radius = 5.0 * KILOMETER};
    CHECK(geo_tidal_distance(1e6, &rock, GEO_ROCK) == 0.0);
    CHECK(geo_tidal_distance(1e6, &(geo_body){.radius = 0.01}, GEO_GAS) == 0.0);
    CHECK(geo_tidal_distance(1e6, &sun, GEO_BLACK_HOLE) == 0.0);
}

/* Stars and planets are torn exactly at the estimated distance, whatever attracts them. */
static void test_place(void) {
    const struct {
        const char *name;
        double attractor;
        double radius; /* zero for a black hole */
        double mass;
        double size;
    } cases[] = {
        {"the Sun near a million Suns", 1e6, 0.0, 1.0, SUN_RADIUS},
        {"the Sun near the center of the galaxy", 4.3e6, 0.0, 1.0, SUN_RADIUS},
        {"a white dwarf near 5,000 Suns", 5e3, 0.0, DWARF_MASS, DWARF_RADIUS},
        {"the Earth near 10 Suns", 10.0, 0.0, EARTH_MASS, 6371.0 * KILOMETER},
        {"Jupiter near 10 Suns", 10.0, 0.0, 9.5e-4, 69911.0 * KILOMETER},
        {"Saturn near the Sun", 1.0, SUN_RADIUS, 2.86e-4, 58232.0 * KILOMETER},
        {"Ceres near 10 Suns", 10.0, 0.0, 4.7e-10, 470.0 * KILOMETER},
    };
    for (int32_t i = 0; i < 7; ++i) {
        for (int32_t kind = 0; kind < GEO_KIND_COUNT; ++kind) {
            geo_simulation *s = begin();
            const double m = cases[i].attractor;
            const int32_t hole = add(s, GEO_MASSIVE, cases[i].radius > 0.0 ? GEO_PLASMA : 6,
                                     &(geo_body){.mass = m, .radius = cases[i].radius});
            const geo_body probe = {.mass = cases[i].mass, .radius = cases[i].size};
            const double tide = geo_tidal_distance(m, &probe, GEO_GAS);
            const geo_body body = arrive(m, 5.0 * tide, 0.7 * tide, cases[i].mass, cases[i].size);
            const int32_t id = add(s, (geo_kind)kind, GEO_GAS, &body);
            const double pace = tide / sqrt(GEO_G * m / tide);
            CHECK(geo_set_small_step(s, pace) == GEO_OK);
            const geo_collision event = next_event(s, 0.05 * pace, 1000);
            CHECK(event.outcome == GEO_TORN && event.ids[0] == hole && event.ids[1] == id);
            CHECK(event.piece_count == LIMITS.stream && event.first_piece == id + 1);
            /* The hole moves a little too. */
            geo_body now;
            CHECK(geo_get(s, hole, &now) == GEO_OK);
            const double from[3] = {event.position[0] - now.x, event.position[1] - now.y,
                                    event.position[2] - now.z};
            const double error = length3(from) / tide - 1.0;
            if (kind == 0) {
                printf("%s: torn at %.4g AU, %.1e from the estimate\n", cases[i].name, tide, error);
            }
            CHECK(fabs(error) < 1e-3);
            CHECK(geo_get(s, id, &now) == GEO_ERROR_NOT_FOUND);
            geo_destroy(s);
        }
    }
}

/* What is dense or small enough reaches the horizon in one piece. */
static void test_intact(void) {
    const struct {
        double hole, mass, radius;
    } cases[] = {
        {4.3e6, DWARF_MASS, DWARF_RADIUS}, /* a white dwarf */
        {1e9, 1.0, SUN_RADIUS},            /* the Sun, near the hole of a large galaxy */
        {4.3e6, 7e-16, 5.0 * KILOMETER},   /* a rock */
        {1e4, 1.4, 12.0 * KILOMETER},      /* a neutron star */
    };
    for (int32_t i = 0; i < 4; ++i) {
        geo_simulation *s = begin();
        const double rs = geo_horizon_radius(cases[i].hole);
        const int32_t hole =
            add(s, GEO_MASSIVE, GEO_BLACK_HOLE, &(geo_body){.mass = cases[i].hole});
        geo_body body = arrive(cases[i].hole, 30.0 * rs, 3.0 * rs, cases[i].mass, cases[i].radius);
        body.vy *= 0.8;
        const int32_t id = add(s, GEO_MASSIVE, GEO_PLASMA, &body);
        const geo_collision event = next_event(s, rs / GEO_SPEED_OF_LIGHT, 1000);
        CHECK(event.outcome == GEO_CAPTURED && event.ids[0] == hole && event.ids[1] == id);
        CHECK(geo_count(s, GEO_SMALL) == 0);
        geo_destroy(s);
    }
}

typedef struct {
    double mass;
    double momentum[3];
    double turn[3];
    double size; /* of the momentum, to compare */
} balance;

static balance measure(geo_simulation *s) {
    balance b = {0};
    geo_losses lost;
    CHECK(geo_get_losses(s, &lost) == GEO_OK);
    b.mass = lost.mass;
    for (int32_t k = 0; k < 3; ++k) {
        b.momentum[k] = lost.momentum[k];
        b.turn[k] = lost.angular_momentum[k];
    }
    for (int32_t kind = 0; kind < GEO_KIND_COUNT; ++kind) {
        const double *f[GEO_FIELD_COUNT];
        for (int32_t c = 0; c < GEO_FIELD_COUNT; ++c) {
            f[c] = geo_field(s, (geo_kind)kind, (geo_field_index)c);
        }
        const geo_matter *matter = geo_all_matter(s, (geo_kind)kind);
        for (int32_t i = 0; i < geo_count(s, (geo_kind)kind); ++i) {
            const double m = f[GEO_MASS][i];
            const double x[3] = {f[0][i], f[1][i], f[2][i]};
            const double v[3] = {f[3][i], f[4][i], f[5][i]};
            b.mass += m;
            b.size += m * length3(v);
            for (int32_t k = 0; k < 3; ++k) {
                const int32_t p = (k + 1) % 3;
                const int32_t q = (k + 2) % 3;
                b.momentum[k] += m * v[k];
                b.turn[k] += m * (x[p] * v[q] - x[q] * v[p]) + matter[i].spin[k];
            }
        }
    }
    return b;
}

/* The moment itself loses nothing. */
static void test_balance(void) {
    double worst = 0.0;
    double worst_turn = 0.0;
    for (int32_t i = 0; i < 40; ++i) {
        geo_simulation *s = begin();
        const double hole = pow(10.0, 1.0 + 0.15 * i);
        (void)add(s, GEO_MASSIVE, GEO_BLACK_HOLE,
                  &(geo_body){.x = 2.0, .y = -1.0, .vx = 0.01, .vz = 0.02, .mass = hole});
        const geo_body probe = {.mass = 1.0, .radius = SUN_RADIUS};
        const double tide = geo_tidal_distance(hole, &probe, GEO_PLASMA);
        const double angle = 0.7 * i;
        const double speed = sqrt(GEO_G * hole / tide);
        /* It starts inside, so it is torn at once. */
        const geo_body star = {.x = 2.0 + 0.9 * tide * cos(angle),
                               .y = -1.0 + 0.9 * tide * sin(angle),
                               .z = 0.1 * tide,
                               .vx = -speed * sin(angle) * 0.3,
                               .vy = speed * 0.3,
                               .vz = 0.1 * speed,
                               .mass = 1.0,
                               .radius = SUN_RADIUS};
        const int32_t id = add(s, GEO_MASSIVE, GEO_PLASMA, &star);
        const geo_matter matter = {.spin = {1e-9, 2e-9, -4e-9}, .material = GEO_PLASMA};
        CHECK(geo_set_matter(s, id, 1, &matter) == GEO_OK);
        const balance before = measure(s);
        CHECK(geo_advance(s, 1e-19, 0) == GEO_OK);
        CHECK(geo_count(s, GEO_SMALL) == LIMITS.stream && geo_count(s, GEO_MASSIVE) == 1);
        const balance after = measure(s);
        worst = fmax(worst, fabs(after.mass / before.mass - 1.0));
        for (int32_t k = 0; k < 3; ++k) {
            worst = fmax(worst, fabs(after.momentum[k] - before.momentum[k]) / before.size);
            worst_turn = fmax(worst_turn,
                              fabs(after.turn[k] - before.turn[k]) / (before.size * (3.0 + tide)));
        }
        geo_destroy(s);
    }
    printf("40 torn stars: mass and momentum %.1e, angular momentum %.1e\n", worst, worst_turn);
    CHECK(worst < 1e-12);
    CHECK(worst_turn < 1e-12);
}

/* Energy of each part for its mass, compared with a body at rest far away. */
static double energy_of(geo_simulation *s, int32_t i, double hole) {
    double x[3];
    double v[3];
    for (int32_t c = 0; c < 3; ++c) {
        x[c] = geo_field(s, GEO_SMALL, (geo_field_index)c)[i] -
               geo_field(s, GEO_MASSIVE, (geo_field_index)c)[0];
        v[c] = geo_field(s, GEO_SMALL, (geo_field_index)(3 + c))[i] -
               geo_field(s, GEO_MASSIVE, (geo_field_index)(3 + c))[0];
    }
    return 0.5 * (v[0] * v[0] + v[1] * v[1] + v[2] * v[2]) - GEO_G * hole / length3(x) +
           hole_energy(geo_horizon_radius(hole), x, v);
}

/* Half of a star that comes from far away escapes, and the other half comes back later. */
static void test_far_stream(void) {
    geo_simulation *s = begin();
    const double hole = 1e6;
    (void)add(s, GEO_MASSIVE, GEO_BLACK_HOLE, &(geo_body){.mass = hole});
    const double tide = 100.0 * SUN_RADIUS;
    const geo_body star = arrive(hole, 1.5 * tide, 0.8 * tide, 1.0, SUN_RADIUS);
    const int32_t id = add(s, GEO_MASSIVE, GEO_PLASMA, &star);
    const double width = GEO_G * hole * SUN_RADIUS / (tide * tide);
    const geo_collision event = next_event(s, 0.001, 1000);
    CHECK(event.outcome == GEO_TORN && event.ids[1] == id);
    int32_t escaping = 0;
    double lowest = 0.0;
    double highest = 0.0;
    double before = -1e300;
    int32_t ordered = 0;
    for (int32_t i = 0; i < geo_count(s, GEO_SMALL); ++i) {
        const double energy = energy_of(s, i, hole) / width;
        escaping += energy > 0.0;
        ordered += energy > before - 0.1;
        before = energy;
        lowest = fmin(lowest, energy);
        highest = fmax(highest, energy);
    }
    /* The period of the most bound part, when the first gas returns: 41 days for this star. */
    const double axis = GEO_G * hole / (2.0 * -lowest * width);
    const double period = 2.0 * GEO_PI * sqrt(axis * axis * axis / (GEO_G * hole));
    printf("the Sun near a million Suns: energies from %.2f to %.2f of the estimate, %.1f%% "
           "escapes, the first gas returns after %.1f days\n",
           lowest, highest, 100.0 * escaping / LIMITS.stream, period);
    CHECK(fabs((double)escaping / LIMITS.stream - 0.5) < 0.02);
    CHECK(lowest < -0.8 && lowest > -1.05 && highest > 0.8 && highest < 1.05);
    CHECK(ordered > 0.99 * LIMITS.stream);
    CHECK(period > 38.0 && period < 52.0);
    geo_destroy(s);
}

/* A white dwarf that passes very close: a part falls into the hole, and a part leaves for ever. */
static void test_close_stream(void) {
    geo_simulation *s = begin();
    const double hole = 5e3;
    const double rs = geo_horizon_radius(hole);
    const int32_t center = add(s, GEO_MASSIVE, GEO_BLACK_HOLE, &(geo_body){.mass = hole});
    const geo_body probe = {.mass = DWARF_MASS, .radius = DWARF_RADIUS};
    const double tide = geo_tidal_distance(hole, &probe, GEO_PLASMA);
    const geo_body star = arrive(hole, 4.0 * tide, 2.15 * rs, DWARF_MASS, DWARF_RADIUS);
    (void)add(s, GEO_MASSIVE, GEO_PLASMA, &star);
    const balance before = measure(s);
    CHECK(geo_advance(s, 600.0 / 86400.0, 0) == GEO_OK);
    const balance after = measure(s);
    geo_body now;
    CHECK(geo_get(s, center, &now) == GEO_OK);
    int32_t escaping = 0;
    const int32_t left = geo_count(s, GEO_SMALL);
    double longest = 0.0;
    for (int32_t i = 0; i < left; ++i) {
        const double energy = energy_of(s, i, hole);
        CHECK(isfinite(energy));
        escaping += energy > 0.0;
        longest = fmax(longest,
                       hypot(geo_field(s, GEO_SMALL, GEO_X)[i], geo_field(s, GEO_SMALL, GEO_Y)[i]));
    }
    printf("a white dwarf near %g Suns: tide at %.1f rs, %.1f%% captured, %.1f%% escapes, the "
           "stream reaches %.0f rs, mass %.1e\n",
           hole, tide / rs, 100.0 * (now.mass - hole) / DWARF_MASS,
           100.0 * escaping / LIMITS.stream, longest / rs, after.mass / before.mass - 1.0);
    static geo_collision reports[GEO_MAX_REPORTS];
    const int32_t report_count = geo_take_collisions(s, reports, GEO_MAX_REPORTS);
    int32_t fallen = 0;
    double swallowed = 0.0;
    for (int32_t i = 0; i < report_count; ++i) {
        if (reports[i].outcome == GEO_CAPTURED) {
            fallen += reports[i].piece_count;
            swallowed += reports[i].masses[1];
        }
    }
    CHECK(fallen == LIMITS.stream - left);
    CHECK(fabs(swallowed - (now.mass - hole)) < 1e-9 * DWARF_MASS);
    CHECK(fabs(after.mass / before.mass - 1.0) < 1e-12);
    CHECK(now.mass - hole > 0.05 * DWARF_MASS && now.mass - hole < 0.95 * DWARF_MASS);
    CHECK(escaping > LIMITS.stream / 20);
    geo_destroy(s);
}

/* The oldest gas leaves its place to the new one, and without a limit nothing is torn. */
static void test_limits(void) {
    geo_simulation *s = begin();
    (void)add(s, GEO_MASSIVE, GEO_BLACK_HOLE, &(geo_body){.mass = 1e6});
    for (int32_t i = 0; i < 4; ++i) {
        const geo_body star = {
            .x = 0.3, .y = 0.01 * i, .vy = 20.0, .mass = 1.0, .radius = SUN_RADIUS};
        (void)add(s, GEO_MASSIVE, GEO_PLASMA, &star);
        CHECK(geo_advance(s, geo_time(s) + 1e-6, 0) == GEO_OK);
        const int32_t expected = LIMITS.stream * (i + 1);
        CHECK(geo_count(s, GEO_SMALL) ==
              (expected < LIMITS.stream_total ? expected : LIMITS.stream_total));
    }
    geo_losses lost;
    CHECK(geo_get_losses(s, &lost) == GEO_OK);
    CHECK_NEAR(lost.mass, 2.0, 1e-9);
    geo_destroy(s);

    s = begin();
    geo_fragment_limits none = LIMITS;
    none.stream = none.stream_total = 0;
    CHECK(geo_set_fragments(s, &none) == GEO_OK);
    none.stream = 10;
    CHECK(geo_set_fragments(s, &none) == GEO_ERROR_INVALID_ARGUMENT);
    (void)add(s, GEO_MASSIVE, GEO_BLACK_HOLE, &(geo_body){.mass = 1e6});
    (void)add(s, GEO_MASSIVE, GEO_PLASMA,
              &(geo_body){.x = 0.3, .vy = 20.0, .mass = 1.0, .radius = SUN_RADIUS});
    CHECK(geo_advance(s, 0.001, 0) == GEO_OK);
    CHECK(geo_count(s, GEO_MASSIVE) == 2);
    geo_destroy(s);
}

int main(void) {
    test_distance();
    test_place();
    test_intact();
    test_balance();
    test_far_stream();
    test_close_stream();
    test_limits();
    return 0;
}
