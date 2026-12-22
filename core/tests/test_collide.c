#include "random.h"
#include "systems.h"

#include <stdbool.h>
#include <string.h>

static double distance(const geo_body *a, const geo_body *b) {
    const double x = b->x - a->x;
    const double y = b->y - a->y;
    const double z = b->z - a->z;
    return sqrt(x * x + y * y + z * z);
}

/* The rules of geo_traits, written again without the code of the core. */
typedef struct {
    geo_kind kind;
    int32_t id;
    geo_body body;
    geo_traits traits;
} subject;

static double seen_radius(const subject *a) {
    return a->traits.seen_scale > 0.0
               ? a->traits.seen_scale * pow(a->body.radius, a->traits.seen_power)
               : a->body.radius;
}

/* The planet of a body, or the one of its moon. Identifiers follow the order of the subjects. */
static int32_t family_of(const subject *all, const subject *a) {
    const int32_t center = a->traits.center;
    const int32_t next = center != 0 ? all[center - 1].traits.center : 0;
    return next != 0 ? next : center != 0 ? center : a->id;
}

static void touch_distances(const subject *all, const subject *a, const subject *b, double *seen,
                            double *solid) {
    const int32_t p = a->traits.center;
    const int32_t q = b->traits.center;
    const bool family =
        (p != 0 && p == q) || p == b->id || q == a->id || family_of(all, a) == family_of(all, b);
    const bool native = a->traits.origin == 1 && b->traits.origin == 1 &&
                        !(a->kind == GEO_MASSIVE && b->kind == GEO_MASSIVE);
    const bool passive = a->kind == GEO_SMALL && b->kind == GEO_SMALL &&
                         a->traits.origin != GEO_ADDED && b->traits.origin != GEO_ADDED;
    *solid = a->body.radius + b->body.radius;
    *seen = family || native || passive ? *solid : seen_radius(a) + seen_radius(b);
}

static void add_subject(geo_simulation *s, subject *a) {
    a->id = geo_add(s, a->kind, &a->body);
    CHECK(a->id > 0);
}

static bool is_pair(const geo_collision *c, int32_t a, int32_t b) {
    return (c->ids[0] == a && c->ids[1] == b) || (c->ids[0] == b && c->ids[1] == a);
}

typedef struct {
    double limit;
    double time;
    bool happens;
    /* A contact at the edge, by less than rounding, may be seen or not. */
    bool doubtful;
} moment;

/* When two bodies in straight lines come to a distance, from their relative position and speed. */
static moment touch_time(double xx, double xv, double vv, double limit, double end) {
    const double square = xv * xv - vv * (xx - limit * limit);
    moment m = {.limit = limit, .time = -1.0};
    m.doubtful = square > 0.0 && square < 1e-9 * vv * limit * limit;
    if (square > 0.0 && xx > limit * limit) {
        m.time = (-xv - sqrt(square)) / vv;
    }
    m.happens = m.time > 0.0 && m.time <= end;
    return m;
}

/*
 * Bodies without mass that move in straight lines, so that the moment of every contact is the
 * solution of an equation. Every pair of every case is compared.
 */
static void test_random_cases(void) {
    enum { CASES = 10000, MOST = 7 };
    uint64_t state = 7;
    int contacts = 0;
    double worst = 0.0;
    for (int test = 0; test < CASES; ++test) {
        geo_simulation *s = geo_create();
        CHECK(geo_set_collisions(s, GEO_REPORT_COLLISIONS) == GEO_OK);
        const int count = 2 + (int)(random_unit(&state) * (MOST - 1));
        /* From slow bodies to some that cross all the others in a small part of a step. */
        const double speed = pow(10.0, random_between(&state, -2.0, 1.5));
        const double size = pow(10.0, random_between(&state, -4.0, -0.7));
        subject all[MOST] = {{0}};
        for (int i = 0; i < count; ++i) {
            subject *a = &all[i];
            a->kind = random_unit(&state) < 0.4 ? GEO_MASSIVE : GEO_SMALL;
            double *values[6] = {&a->body.x,  &a->body.y,  &a->body.z,
                                 &a->body.vx, &a->body.vy, &a->body.vz};
            for (int k = 0; k < 3; ++k) {
                const double target = random_between(&state, -0.1, 0.1);
                *values[3 + k] = random_between(&state, -speed, speed);
                *values[k] = target - *values[3 + k] * random_between(&state, 0.0, 3.0);
            }
            a->body.radius = size * random_between(&state, 0.1, 1.0);
            if (random_unit(&state) < 0.5) {
                a->traits.seen_scale = random_between(&state, 1.0, 5.0);
                a->traits.seen_power = random_unit(&state) < 0.5 ? 1.0 : 0.9;
            }
            a->traits.origin = (int32_t)(random_unit(&state) * 3.0);
            add_subject(s, a);
            if (i > 0 && random_unit(&state) < 0.3) {
                a->traits.center = 1 + (int32_t)(random_unit(&state) * i);
            }
            CHECK(geo_set_traits(s, a->id, 1, &a->traits) == GEO_OK);
        }
        const double end = 4.0;
        CHECK(geo_advance(s, end, 0) == GEO_OK);
        geo_collision found[64];
        const int32_t reported = geo_take_collisions(s, found, 64);
        int expected = 0;
        for (int i = 0; i < count; ++i) {
            for (int j = i + 1; j < count; ++j) {
                const geo_body *a = &all[i].body;
                const geo_body *b = &all[j].body;
                const double x[3] = {b->x - a->x, b->y - a->y, b->z - a->z};
                const double v[3] = {b->vx - a->vx, b->vy - a->vy, b->vz - a->vz};
                const double xx = x[0] * x[0] + x[1] * x[1] + x[2] * x[2];
                const double xv = x[0] * v[0] + x[1] * v[1] + x[2] * v[2];
                const double vv = v[0] * v[0] + v[1] * v[1] + v[2] * v[2];
                if (all[i].traits.origin == GEO_FRAGMENT && all[j].traits.origin == GEO_FRAGMENT) {
                    continue; /* these never touch */
                }
                double seen;
                double solid;
                touch_distances(all, &all[i], &all[j], &seen, &solid);
                /* Bodies that start inside of each other only touch with their real sizes. */
                const moment first = touch_time(xx, xv, vv, xx < seen * seen ? solid : seen, end);
                /* Two that go on after the first contact can touch again with their real sizes. */
                const moment second = touch_time(xx, xv, vv, solid, end);
                int matches = 0;
                for (int32_t k = 0; k < reported; ++k) {
                    if (is_pair(&found[k], all[i].id, all[j].id)) {
                        const moment *m = matches == 0 ? &first : &second;
                        ++matches;
                        CHECK(m->happens || m->doubtful);
                        const double t = found[k].time;
                        const double error = fabs(t - m->time) * sqrt(vv) / m->limit;
                        CHECK(m->doubtful || error < 1e-4);
                        /* A small error in distance is a larger one in time for shallow angles. */
                        CHECK(fabs(sqrt(xx + t * (2.0 * xv + t * vv)) / m->limit - 1.0) < 1e-8);
                        worst = m->doubtful ? worst : fmax(worst, error);
                    }
                }
                CHECK(first.happens ? matches == 1 || (matches == 2 && solid < seen)
                                    : matches == 0 || first.doubtful);
                expected += matches;
            }
        }
        CHECK(expected == reported);
        for (int32_t k = 1; k < reported; ++k) {
            CHECK(found[k - 1].time <= found[k].time);
        }
        contacts += reported;
        geo_destroy(s);
    }
    printf("%d random cases: %d contacts, all of them as in the exhaustive comparison, "
           "with errors below %.0e of their size\n",
           CASES, contacts, worst);
    CHECK(contacts > CASES / 4);
}

static void test_fast_body(void) {
    /* A step of one day carries the body 100 times farther than the size of the target. */
    for (int target = 0; target < GEO_KIND_COUNT; ++target) {
        for (int bullet = 0; bullet < GEO_KIND_COUNT; ++bullet) {
            geo_simulation *s = geo_create();
            const geo_body sun = {.x = -50.0, .mass = 1.0};
            const geo_body body = {.radius = 1e-3};
            const geo_body fast = {.x = 0.531, .y = 5e-4, .vx = -0.2, .radius = 1e-7};
            CHECK(geo_add(s, GEO_MASSIVE, &sun) == 1);
            CHECK(geo_add(s, (geo_kind)target, &body) == 2);
            CHECK(geo_add(s, (geo_kind)bullet, &fast) == 3);
            CHECK(geo_set_collisions(s, GEO_REPORT_COLLISIONS) == GEO_OK);
            CHECK(geo_advance(s, 2.0, 0) == GEO_OK);
            geo_collision c;
            CHECK(geo_take_collisions(s, &c, 1) == 0);
            CHECK(geo_advance(s, 100.0, 0) == GEO_OK);
            CHECK(geo_take_collisions(s, &c, 1) == 1 && is_pair(&c, 2, 3));
            CHECK_NEAR(c.time, 0.531 / 0.2, 0.01);
            CHECK(geo_take_collisions(s, &c, 1) == 0);
            geo_destroy(s);
        }
    }
}

/*
 * A crowded system with gravity, planets with moons and bodies with short steps, compared with a
 * simple program: all the pairs at 128 moments of each day.
 */
static void test_crowded_system(void) {
    enum { SMALL = 260, ALL = SMALL + 9, DAYS = 80, MOMENTS = 128 };
    geo_simulation *s = create_solar_system();
    uint64_t state = 99;
    static subject all[ALL];
    for (int32_t i = 0; i < 9; ++i) {
        all[i] = (subject){.kind = GEO_MASSIVE, .id = i + 1};
        CHECK(geo_get(s, i + 1, &all[i].body) == GEO_OK);
        all[i].body.radius = i == 0 ? 4.65e-3 : 5e-4;
        CHECK(geo_set(s, i + 1, &all[i].body) == GEO_OK);
        all[i].traits = (geo_traits){.seen_scale = i == 0 ? 10.0 : 20.0, .seen_power = 1.0};
        all[i].traits.origin = i % 2;
        CHECK(geo_set_traits(s, i + 1, 1, &all[i].traits) == GEO_OK);
    }
    for (int32_t i = 9; i < ALL; ++i) {
        subject *a = &all[i];
        const bool moon = i >= ALL - 60;
        const geo_orbit orbit = {.semi_major_axis = moon ? random_between(&state, 0.002, 0.006)
                                                         : random_between(&state, 0.8, 1.2),
                                 .eccentricity = random_between(&state, 0.0, moon ? 0.4 : 0.2),
                                 .inclination = random_between(&state, 0.0, 0.05),
                                 .ascending_node = random_between(&state, 0.0, 6.28),
                                 .argument_of_pericenter = random_between(&state, 0.0, 6.28),
                                 .mean_anomaly = random_between(&state, 0.0, 6.28)};
        a->kind = GEO_SMALL;
        a->id = add_in_orbit(s, GEO_SMALL, moon ? 4 : 1, &orbit, 0.0);
        CHECK(geo_get(s, a->id, &a->body) == GEO_OK);
        a->body.radius = moon ? 2e-4 : 1e-2;
        CHECK(geo_set(s, a->id, &a->body) == GEO_OK);
        a->traits = (geo_traits){.seen_scale = 2.0, .seen_power = 1.0, .origin = i % 3 == 0};
        a->traits.center = moon ? 4 : 0;
        CHECK(geo_set_traits(s, a->id, 1, &a->traits) == GEO_OK);
    }
    geo_simulation *sampled = geo_create();
    CHECK(geo_copy(sampled, s) == GEO_OK);
    CHECK(geo_set_collisions(s, GEO_REPORT_COLLISIONS) == GEO_OK);

    static bool apart[ALL][ALL];
    static int seen_contacts[ALL][ALL];
    int expected = 0;
    int reported = 0;
    int deeper = 0;
    int between_moons = 0;
    int missing = 0;
    geo_collision found[GEO_MAX_REPORTS];
    for (int moment = 0; moment <= DAYS * MOMENTS; ++moment) {
        const double time = (double)moment / (double)MOMENTS;
        CHECK(geo_advance(s, time, 0) == GEO_OK && geo_advance(sampled, time, 0) == GEO_OK);
        const int32_t count = geo_take_collisions(s, found, GEO_MAX_REPORTS);
        CHECK(count < GEO_MAX_REPORTS);
        for (int32_t k = 0; k < count; ++k) {
            const int32_t i = found[k].ids[0] < found[k].ids[1] ? found[k].ids[0] : found[k].ids[1];
            const int32_t j = found[k].ids[0] + found[k].ids[1] - i;
            ++seen_contacts[i - 1][j - 1];
            CHECK(found[k].time <= time && found[k].time >= time - 1.001 / (double)MOMENTS);
            between_moons += i > ALL - 60;
            if (apart[i - 1][j - 1]) {
                ++reported;
            } else { /* inside of the visible sizes: now the real ones touch */
                ++deeper;
            }
        }
        for (int32_t i = 0; i < ALL; ++i) {
            const geo_kind kind = all[i].kind;
            const int32_t index = kind == GEO_MASSIVE ? i : i - 9;
            all[i].body.x = geo_field(sampled, kind, GEO_X)[index];
            all[i].body.y = geo_field(sampled, kind, GEO_Y)[index];
            all[i].body.z = geo_field(sampled, kind, GEO_Z)[index];
        }
        for (int32_t i = 0; i < ALL; ++i) {
            for (int32_t j = i + 1; j < ALL; ++j) {
                double seen;
                double solid;
                touch_distances(all, &all[i], &all[j], &seen, &solid);
                const double d = distance(&all[i].body, &all[j].body);
                if (d > seen) {
                    apart[i][j] = true;
                } else if (apart[i][j]) {
                    apart[i][j] = false;
                    ++expected;
                    missing += seen_contacts[i][j] == 0;
                    seen_contacts[i][j] = 0;
                }
            }
        }
    }
    printf("crowded system: %d contacts, of which the comparison at fixed moments sees %d, "
           "and %d with the real sizes later. %d are between moons\n",
           reported, expected, deeper, between_moons);
    CHECK(between_moons > 20);
    CHECK(expected > 200);
    CHECK(missing == 0);
    CHECK(reported >= expected);
    /* The others touch only between two moments. */
    CHECK(reported <= expected + 5);
    geo_destroy(s);
    geo_destroy(sampled);
}

static void test_reports(void) {
    geo_simulation *s = geo_create();
    CHECK(geo_set_collisions(NULL, GEO_REPORT_COLLISIONS) == GEO_ERROR_INVALID_ARGUMENT);
    CHECK(geo_set_collisions(s, (geo_collision_mode)7) == GEO_ERROR_INVALID_ARGUMENT);
    const geo_body target = {.radius = 0.1};
    CHECK(geo_add(s, GEO_MASSIVE, &target) == 1);
    for (int i = 0; i < 4; ++i) {
        const geo_body b = {.x = 1.0 + i, .y = 0.05, .vx = -1.0, .radius = 0.02};
        CHECK(geo_add(s, GEO_SMALL, &b) == i + 2);
    }
    const geo_traits wrong = {.center = 2};
    CHECK(geo_set_traits(s, 2, 1, &wrong) == GEO_ERROR_INVALID_ARGUMENT);
    CHECK(geo_set_traits(s, 5, 2, (geo_traits[2]){{0}}) == GEO_ERROR_NOT_FOUND);
    geo_collision c[4];
    CHECK(geo_advance(s, 0.5, 0) == GEO_OK && geo_take_collisions(s, c, 4) == 0);
    CHECK(geo_set_collisions(s, GEO_REPORT_COLLISIONS) == GEO_OK);
    CHECK(geo_advance(s, 2.5, 0) == GEO_OK);
    CHECK(geo_take_collisions(s, c, -1) == GEO_ERROR_INVALID_ARGUMENT);
    CHECK(geo_take_collisions(s, c, 1) == 1 && c[0].ids[0] == 1 && c[0].ids[1] == 2);
    CHECK_NEAR(c[0].time, 1.0 - sqrt(0.12 * 0.12 - 0.05 * 0.05), 1e-9);
    CHECK_NEAR(c[0].velocity[0], -1.0, 1e-12);
    CHECK_NEAR(c[0].normal[1], 0.05 / 0.12, 1e-9);
    CHECK_NEAR(c[0].position[1], 0.05 * 0.1 / 0.12, 1e-9);

    /* A copy also has what was not read. An edit only forgets the future. */
    geo_simulation *copy = geo_create();
    CHECK(geo_copy(copy, s) == GEO_OK);
    CHECK(geo_remove(copy, 5) == GEO_OK);
    CHECK(geo_advance(copy, 5.0, 0) == GEO_OK && geo_advance(s, 5.0, 0) == GEO_OK);
    CHECK(geo_take_collisions(copy, c, 4) == 2 && c[0].ids[1] == 3 && c[1].ids[1] == 4);
    CHECK(geo_take_collisions(s, c, 4) == 3 && c[2].ids[1] == 5);
    geo_destroy(s);
    geo_destroy(copy);
}

/* How a body looks can change at any moment. That alone is not a collision. */
static void test_bodies_that_start_to_overlap(void) {
    geo_simulation *s = geo_create();
    const geo_body target = {.radius = 0.1};
    const geo_body b = {.x = 1.0, .y = 0.01, .vx = -0.1, .radius = 0.02};
    CHECK(geo_add(s, GEO_MASSIVE, &target) == 1 && geo_add(s, GEO_SMALL, &b) == 2);
    CHECK(geo_set_collisions(s, GEO_REPORT_COLLISIONS) == GEO_OK);
    CHECK(geo_advance(s, 1.0, 0) == GEO_OK);
    const geo_traits large = {.seen_scale = 10.0, .seen_power = 1.0};
    CHECK(geo_set_traits(s, 1, 2, (geo_traits[2]){large, large}) == GEO_OK);
    geo_collision c;
    CHECK(geo_advance(s, 8.0, 0) == GEO_OK && geo_take_collisions(s, &c, 1) == 0);
    CHECK(geo_advance(s, 10.0, 0) == GEO_OK && geo_take_collisions(s, &c, 1) == 1);
    CHECK_NEAR(c.time, 8.8, 0.01);
    geo_destroy(s);
}

/* Looking for collisions must not change any trajectory. */
static void test_same_trajectories(void) {
    geo_simulation *s[2];
    for (int i = 0; i < 2; ++i) {
        s[i] = create_solar_system();
        const geo_orbit orbit = {.semi_major_axis = 0.001, .eccentricity = 0.3};
        (void)add_in_orbit(s[i], GEO_SMALL, 4, &orbit, 0.0);
        CHECK(geo_set_collisions(s[i], i ? GEO_REPORT_COLLISIONS : GEO_IGNORE_COLLISIONS) ==
              GEO_OK);
        CHECK(geo_advance(s[i], 1000.0, 0) == GEO_OK);
    }
    for (int k = 0; k < GEO_KIND_COUNT; ++k) {
        for (int f = 0; f < GEO_FIELD_COUNT; ++f) {
            CHECK(memcmp(geo_field(s[0], (geo_kind)k, (geo_field_index)f),
                         geo_field(s[1], (geo_kind)k, (geo_field_index)f),
                         (size_t)geo_count(s[0], (geo_kind)k) * sizeof(double)) == 0);
        }
    }
    geo_destroy(s[0]);
    geo_destroy(s[1]);
}

int main(void) {
    test_random_cases();
    test_fast_body();
    test_crowded_system();
    test_reports();
    test_bodies_that_start_to_overlap();
    test_same_trajectories();
    return 0;
}
