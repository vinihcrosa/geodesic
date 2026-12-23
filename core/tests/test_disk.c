/* Disks around black holes: how they drain, what feeds them and what is conserved. */
#include "check.h"
#include "geodesic/geodesic.h"

#include <string.h>

#define KILOMETER (1.0 / 149597870.7)
#define SECOND (1.0 / 86400.0)
#define DWARF_MASS 0.6
#define DWARF_RADIUS (8900.0 * KILOMETER)
#define HOLE 5e3

static const geo_fragment_limits LIMITS = {
    .each = 100, .total = 1000, .seed = 1, .stream = 2000, .stream_total = 4000};

static geo_simulation *begin(void) {
    geo_simulation *s = geo_create();
    CHECK(geo_set_collisions(s, GEO_RESOLVE_COLLISIONS) == GEO_OK);
    CHECK(geo_set_fragments(s, &LIMITS) == GEO_OK);
    return s;
}

static int32_t add(geo_simulation *s, geo_material material, const geo_body *body) {
    const int32_t id = geo_add(s, GEO_MASSIVE, body);
    const geo_matter matter = {.material = material};
    CHECK(id > 0 && geo_set_matter(s, id, 1, &matter) == GEO_OK);
    return id;
}

static geo_disk disk_of(const geo_simulation *s, int32_t id) {
    geo_disk disk;
    CHECK(geo_get_disk(s, id, &disk) == GEO_OK);
    return disk;
}

static double length3(const double v[3]) { return sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2]); }

/* A disk alone, against an integration of its equation with many small steps. */
static void test_drain(void) {
    const double rs = geo_horizon_radius(HOLE);
    const double last = geo_disk_momentum(HOLE, 3.0 * rs);
    CHECK_NEAR(last, sqrt(3.0) * rs * GEO_SPEED_OF_LIGHT, 1e-14 * last);
    for (int32_t i = 0; i < 3; ++i) {
        const double radius = (const double[]){3.0, 6.0, 60.0}[i] * rs;
        geo_simulation *s = begin();
        const int32_t id = add(s, GEO_BLACK_HOLE, &(geo_body){.mass = HOLE});
        const double l = geo_disk_momentum(HOLE, radius);
        const geo_disk start = {.mass = 0.1, .momentum = {0.0, 0.06 * l, 0.08 * l}};
        CHECK(geo_set_disk(s, id, &start) == GEO_OK);
        geo_disk now = disk_of(s, id);
        CHECK_NEAR(now.radius, radius, 1e-7 * radius);
        const double time = now.mass / now.rate;
        double mass = 0.1;
        double worst = 0.0;
        const double k = now.rate / mass * l * l * l;
        double before = now.rate;
        for (int32_t n = 1; n <= 12; ++n) {
            const double h = 0.5 * time / 1000.0;
            for (int32_t m = 0; m < 1000; ++m) {
                double slope[4];
                for (int32_t j = 0; j < 4; ++j) {
                    const double x = mass + (j == 0 ? 0.0 : (j == 3 ? h : 0.5 * h) * slope[j - 1]);
                    const double mean = last + (l - last) * 0.1 / x;
                    slope[j] = -k * x / (mean * mean * mean);
                }
                mass += h / 6.0 * (slope[0] + 2.0 * slope[1] + 2.0 * slope[2] + slope[3]);
            }
            CHECK(geo_advance(s, 0.5 * time * n, 0) == GEO_OK);
            now = disk_of(s, id);
            worst = fmax(worst, fabs(now.mass / mass - 1.0));
            CHECK(now.rate < before);
            before = now.rate;
            /* How the time is divided does not matter, nor a restart. */
            if (n == 6) {
                CHECK(geo_restart(s) == GEO_OK);
                CHECK_NEAR(disk_of(s, id).mass, now.mass, 1e-15);
            }
        }
        geo_matter matter;
        CHECK(geo_restart(s) == GEO_OK && geo_get_matter(s, id, &matter) == GEO_OK);
        geo_losses lost;
        CHECK(geo_get_losses(s, &lost) == GEO_OK);
        double error = 0.0;
        for (int32_t c = 0; c < 3; ++c) {
            error = fmax(error, fabs(now.momentum[c] + matter.spin[c] + lost.angular_momentum[c] -
                                     start.momentum[c]));
        }
        printf("disk of %.0f rs: %.1f%% is left after 6 times of %.0f s, %.1e from the "
               "integration, momentum %.1e\n",
               radius / rs, 100.0 * now.mass / 0.1, time / SECOND, worst, error / (0.1 * l));
        CHECK(worst < 1e-9);
        CHECK(error < 1e-13 * l);
        geo_body body;
        CHECK(geo_get(s, id, &body) == GEO_OK && body.mass == HOLE);
        /* After a very long time there is almost nothing, but still a number. */
        CHECK(geo_advance(s, 1e9, 0) == GEO_OK);
        now = disk_of(s, id);
        CHECK(now.mass >= 0.0 && now.mass < 1e-3 && isfinite(now.radius) && isfinite(now.rate));
        geo_destroy(s);
    }
}

typedef struct {
    double mass;
    double momentum[3]; /* angular */
} balance;

/* Everything that exists: bodies with their rotation, disks, and what left. */
static balance measure(geo_simulation *s) {
    CHECK(geo_restart(s) == GEO_OK);
    geo_losses lost;
    CHECK(geo_get_losses(s, &lost) == GEO_OK);
    balance b = {.mass = lost.mass};
    memcpy(b.momentum, lost.angular_momentum, sizeof b.momentum);
    for (int32_t kind = 0; kind < GEO_KIND_COUNT; ++kind) {
        geo_totals totals;
        CHECK(geo_calculate_totals(s, (geo_kind)kind, &totals) == GEO_OK);
        b.mass += totals.mass;
        for (int32_t c = 0; c < 3; ++c) {
            b.momentum[c] += totals.angular_momentum[c];
        }
        const geo_matter *matter = geo_all_matter(s, (geo_kind)kind);
        for (int32_t i = 0; i < geo_count(s, (geo_kind)kind); ++i) {
            geo_disk disk = {.mass = 0.0};
            (void)geo_get_disk(s, geo_ids(s, (geo_kind)kind)[i], &disk);
            for (int32_t c = 0; c < 3; ++c) {
                b.momentum[c] += matter[i].spin[c] + disk.momentum[c];
            }
        }
    }
    return b;
}

/* A white dwarf that comes from far away and passes at a distance from the hole. */
static geo_body doomed(double distance, double closest) {
    const double c = GEO_SPEED_OF_LIGHT;
    const double rs = geo_horizon_radius(HOLE);
    const double near = rs / closest;
    const double momentum = c * closest * sqrt(near / (1.0 - near));
    const double gap = 1.0 - rs / distance;
    const double radial =
        gap * sqrt(rs / distance * c * c - gap * momentum * momentum / (distance * distance));
    return (geo_body){.x = distance,
                      .vx = -radial,
                      .vy = momentum / distance * gap,
                      .mass = DWARF_MASS,
                      .radius = DWARF_RADIUS};
}

/* The moment when gas settles loses nothing, whatever its direction and its mass. */
static void test_settling(void) {
    double worst = 0.0;
    double worst_turn = 0.0;
    for (int32_t i = 0; i < 40; ++i) {
        geo_simulation *s = begin();
        const double mass = pow(10.0, -9.0 + 0.2 * i);
        const double limit = 30.0 * geo_horizon_radius(HOLE);
        const double radius = limit / (1.05 * (cbrt(HOLE / mass) + cbrt(LIMITS.stream)));
        const int32_t id =
            add(s, GEO_BLACK_HOLE,
                &(geo_body){.x = 1.0, .y = -2.0, .vx = 0.01, .vz = -0.02, .mass = HOLE});
        const double speed = sqrt(2.0 * GEO_G * HOLE / limit);
        const double angle = 0.7 * i;
        /* Very close, because until it settles the hole does not feel the pull of the gas. */
        const double x = limit * (1.0 + 1e-11);
        const geo_body gas = {.x = 1.0 + x * cos(angle),
                              .y = -2.0 + x * sin(angle),
                              .vx = 0.01 + speed * (-0.4 * cos(angle) - 0.7 * sin(angle)),
                              .vy = speed * (-0.4 * sin(angle) + 0.7 * cos(angle)),
                              .vz = -0.02 + 0.1 * speed,
                              .mass = mass,
                              .radius = radius};
        const int32_t part = geo_add(s, GEO_SMALL, &gas);
        const geo_traits traits = {.center = id, .origin = GEO_STREAM};
        CHECK(part > 0 && geo_set_traits(s, part, 1, &traits) == GEO_OK);
        const balance before = measure(s);
        CHECK(geo_advance(s, 1e-8 * limit / speed, 0) == GEO_OK);
        geo_collision event;
        CHECK(geo_take_collisions(s, &event, 1) == 1 && event.outcome == GEO_SETTLED);
        CHECK(event.piece_count == 1 && event.masses[1] == mass);
        CHECK(geo_count(s, GEO_SMALL) == 0);
        CHECK_NEAR(disk_of(s, id).mass / mass, 1.0, 1e-6);
        const balance after = measure(s);
        worst = fmax(worst, fabs(after.mass / before.mass - 1.0));
        for (int32_t c = 0; c < 3; ++c) {
            const double change = fabs(after.momentum[c] - before.momentum[c]);
            worst_turn = fmax(worst_turn, change / length3(before.momentum));
        }
        geo_destroy(s);
    }
    printf("40 parts that settle: mass %.1e, angular momentum %.1e\n", worst, worst_turn);
    CHECK(worst < 1e-12);
    CHECK(worst_turn < 1e-12);
}

/* The gas of a star comes back for hours, and the disk shines as it does. */
static void test_feeding(void) {
    geo_simulation *s = begin();
    const double rs = geo_horizon_radius(HOLE);
    const int32_t id = add(s, GEO_BLACK_HOLE, &(geo_body){.mass = HOLE});
    const geo_body star = doomed(46.0 * rs, 2.42 * rs);
    (void)add(s, GEO_PLASMA, &star);
    double most = 0.0;
    double settled = 0.0;
    double captured = 0.0;
    double worst = 0.0;
    double brightest = 0.0;
    double first = 0.0;
    double when = 0.0;
    int32_t turned = 0;
    static geo_collision reports[GEO_MAX_REPORTS];
    for (double t = 10.0; t < 3e5; t *= 1.05) {
        CHECK(geo_advance(s, t * SECOND, 0) == GEO_OK);
        const int32_t n = geo_take_collisions(s, reports, GEO_MAX_REPORTS);
        CHECK(n < GEO_MAX_REPORTS);
        for (int32_t i = 0; i < n; ++i) {
            const double mass = reports[i].masses[1];
            settled += reports[i].outcome == GEO_SETTLED ? mass : 0.0;
            captured += reports[i].outcome == GEO_CAPTURED ? mass : 0.0;
            turned += reports[i].outcome == GEO_SETTLED ? reports[i].piece_count : 0;
        }
        geo_totals massive;
        geo_totals small;
        geo_losses lost;
        CHECK(geo_calculate_totals(s, GEO_MASSIVE, &massive) == GEO_OK);
        CHECK(geo_calculate_totals(s, GEO_SMALL, &small) == GEO_OK);
        CHECK(geo_get_losses(s, &lost) == GEO_OK);
        worst =
            fmax(worst, fabs((massive.mass + small.mass + lost.mass) / (HOLE + DWARF_MASS) - 1));
        const geo_disk disk = disk_of(s, id);
        first = first == 0.0 && disk.mass > 0.0 ? t : first;
        most = fmax(most, disk.mass);
        if (disk.rate > brightest) {
            brightest = disk.rate;
            when = t;
        }
    }
    const geo_disk end = disk_of(s, id);
    geo_body hole;
    CHECK(geo_get(s, id, &hole) == GEO_OK);
    printf("a torn star: %.1f%% falls inside, %.1f%% settles from %.0f s, brightest at %.0f s, "
           "largest disk %.3f Suns of %.1f rs, %.1e at the end, mass %.1e\n",
           100.0 * captured / DWARF_MASS, 100.0 * settled / DWARF_MASS, first, when, most,
           end.radius / rs, end.mass, worst);
    CHECK(worst < 1e-12);
    CHECK(settled > 0.2 * DWARF_MASS && turned > 400);
    /* The body of the hole has both, and the disk is a part of it. */
    CHECK(fabs(hole.mass - HOLE - captured - settled) < 1e-9 * DWARF_MASS);
    CHECK(most > 0.01 * settled && most < settled);
    CHECK(end.rate < 0.01 * brightest);
    geo_destroy(s);
}

/* Each part that settles, and a star that turns inside of its tidal distance. */
static void test_circle(void) {
    geo_simulation *s = begin();
    const double rs = geo_horizon_radius(HOLE);
    const double r = 9.0 * rs;
    const int32_t id = add(s, GEO_BLACK_HOLE, &(geo_body){.mass = HOLE});
    const double speed = geo_disk_momentum(HOLE, r) / r * (1.0 - rs / r);
    (void)add(s, GEO_PLASMA,
              &(geo_body){.x = r, .vy = speed, .mass = DWARF_MASS, .radius = DWARF_RADIUS});
    CHECK(geo_advance(s, 1e-9, 0) == GEO_OK);
    CHECK(geo_count(s, GEO_SMALL) == LIMITS.stream);
    const balance before = measure(s);
    const double turn = 2.0 * GEO_PI * r / speed;
    double worst = 0.0;
    for (int32_t i = 1; i <= 3; ++i) {
        CHECK(geo_advance(s, i * turn, 0) == GEO_OK);
    }
    const balance after = measure(s);
    const geo_disk disk = disk_of(s, id);
    for (int32_t c = 0; c < 3; ++c) {
        worst = fmax(worst, fabs(after.momentum[c] - before.momentum[c]));
    }
    worst /= length3(before.momentum);
    printf("a star in a circle of 9 rs: %d of %d parts are left after 3 turns, disk of %.1f rs, "
           "mass %.1e, angular momentum %.1e\n",
           geo_count(s, GEO_SMALL), LIMITS.stream, disk.radius / rs, after.mass / before.mass - 1.0,
           worst);
    CHECK(geo_count(s, GEO_SMALL) < LIMITS.stream / 20);
    CHECK(fabs(after.mass / before.mass - 1.0) < 1e-12);
    CHECK(disk.radius > 7.0 * rs && disk.radius < 13.0 * rs);
    geo_destroy(s);
}

/* Gas from outside replaces what falls. */
static void test_fed(void) {
    geo_simulation *s = begin();
    const double rs = geo_horizon_radius(HOLE);
    const int32_t hole = add(s, GEO_BLACK_HOLE, &(geo_body){.mass = HOLE});
    const double l = geo_disk_momentum(HOLE, 6.0 * rs);
    CHECK(geo_set_disk(s, hole,
                       &(geo_disk){.mass = 0.1, .momentum = {0.0, 0.0, 0.1 * l}, .fed = 1.0}) ==
          GEO_OK);
    const geo_disk start = disk_of(s, hole);
    const balance before = measure(s);
    CHECK(start.fed == 1.0 && start.rate > 0.0);
    CHECK(geo_advance(s, 50.0, 0) == GEO_OK);
    const geo_disk end = disk_of(s, hole);
    CHECK(end.mass == start.mass && end.rate == start.rate && end.radius == start.radius);
    CHECK(measure(s).mass == before.mass);
    /* Without more gas it continues as any other one. */
    CHECK(geo_set_disk(s, hole, &(geo_disk){.mass = 0.1, .momentum = {0.0, 0.0, 0.1 * l}}) ==
          GEO_OK);
    CHECK(geo_advance(s, 100.0, 0) == GEO_OK);
    CHECK(disk_of(s, hole).fed == 0.0 && disk_of(s, hole).mass < start.mass);
    geo_destroy(s);
}

/* What a user can give, and two holes that meet. */
static void test_interface(void) {
    geo_simulation *s = begin();
    const double rs = geo_horizon_radius(HOLE);
    const int32_t hole = add(s, GEO_BLACK_HOLE, &(geo_body){.mass = HOLE});
    const int32_t other = add(s, GEO_BLACK_HOLE, &(geo_body){.x = 500.0 * rs, .mass = 50.0});
    const int32_t star = add(s, GEO_PLASMA, &(geo_body){.x = 1.0, .mass = 1.0, .radius = 0.004});
    const double l = geo_disk_momentum(HOLE, 10.0 * rs);
    geo_disk disk = {.mass = 1.0, .momentum = {0.0, 0.0, l}};
    geo_disk read;
    CHECK(geo_set_disk(s, star, &disk) == GEO_ERROR_NOT_FOUND);
    CHECK(geo_get_disk(s, star, &read) == GEO_ERROR_NOT_FOUND);
    CHECK(disk_of(s, hole).mass == 0.0 && disk_of(s, hole).radius == 0.0);
    CHECK(geo_set_disk(s, hole, &disk) == GEO_OK && disk_of(s, hole).mass == 1.0);
    disk.mass = -1.0;
    CHECK(geo_set_disk(s, hole, &disk) == GEO_ERROR_INVALID_ARGUMENT);
    disk.mass = 60.0;
    CHECK(geo_set_disk(s, other, &disk) == GEO_ERROR_INVALID_ARGUMENT);
    disk.mass = 2.0;
    CHECK(geo_set_disk(s, other, &disk) == GEO_OK);

    geo_simulation *copy = geo_create();
    CHECK(geo_copy(copy, s) == GEO_OK && disk_of(copy, other).mass == 2.0);
    geo_destroy(copy);

    const balance before = measure(s);
    CHECK(geo_set(s, star, &(geo_body){.x = 1e6, .mass = 1e-20, .radius = 0.004}) == GEO_OK);
    CHECK(geo_advance(s, 0.2, 0) == GEO_OK);
    CHECK(geo_get_disk(s, other, &read) == GEO_ERROR_NOT_FOUND);
    CHECK(disk_of(s, hole).mass > 0.0 && disk_of(s, hole).mass < 1.0);
    const balance after = measure(s);
    CHECK_NEAR(after.mass, before.mass - 1.0, 1e-9);
    CHECK(geo_set_disk(s, hole, &(geo_disk){.mass = 0.0}) == GEO_OK);
    CHECK(disk_of(s, hole).mass == 0.0);
    geo_destroy(s);
}

int main(void) {
    test_drain();
    test_settling();
    test_feeding();
    test_circle();
    test_fed();
    test_interface();
    return 0;
}
