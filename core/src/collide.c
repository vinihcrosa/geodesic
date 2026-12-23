#include "collide.h"

#include "hole.h"
#include "memory.h"
#include "simulation.h"
#include "tide.h"

#include <math.h>
#include <string.h>

/* A curve is divided at most this many times by two while its direction changes too much. */
#define CURVE_DIVISIONS 5

/* Refined bodies are compared in parts of the step with this many of their curves, on average. */
#define CURVES_PER_PART 4
#define MAX_PARTS 4096
/* Near a black hole the steps are so long that each curve counts as many more. */
#define NEAR_CURVES 31

/* -------------------------------------------------------------- work space */

bool detector_reserve(detector *d, int32_t small_bodies) {
    if (small_bodies <= d->capacity) {
        return true;
    }
    const size_t n = (size_t)grown_capacity(d->capacity, small_bodies);
    double *storage = malloc(
        n * (6 * sizeof(double) + 6 * sizeof(float) + sizeof(uint32_t) + 6 * sizeof(int32_t)));
    if (!storage) {
        return false;
    }
    free(d->storage);
    d->storage = storage;
    d->capacity = (int32_t)n;
    double *next = storage;
    for (int32_t c = 0; c < 3; ++c, next += 2 * n) {
        d->low[c] = next;
        d->high[c] = next + n;
    }
    for (size_t k = 0; k < 6; ++k) {
        d->box[k] = (float *)next + k * n;
    }
    d->keys = (uint32_t *)(d->box[5] + n);
    d->order = (int32_t *)(d->keys + n);
    d->swap = d->order + n;
    d->list = d->swap + n;
    d->guests = d->list + n;
    d->listed = d->guests + n;
    d->gas = d->listed + n;
    return true;
}

void detector_free(detector *d) { free(d->storage); }

void detector_copy(detector *target, const detector *source) {
    target->overlapping = source->overlapping;
    target->count = source->count;
    target->incomplete = source->incomplete;
    memcpy(target->found, source->found, (size_t)source->count * sizeof(contact));
}

void detector_forget(detector *d, bool massive_too) {
    int32_t kept = 0;
    for (int32_t i = 0; i < d->count && !massive_too; ++i) {
        if (d->found[i].bodies[0].kind == GEO_MASSIVE &&
            d->found[i].bodies[1].kind == GEO_MASSIVE) {
            d->found[kept++] = d->found[i];
        }
    }
    d->count = kept;
    d->incomplete = false;
}

void detector_remove_small(detector *d, int32_t removed, int32_t last) {
    int32_t kept = 0;
    for (int32_t i = 0; i < d->count; ++i) {
        contact c = d->found[i];
        bool stays = true;
        for (int32_t k = 0; k < 2; ++k) {
            if (c.bodies[k].kind == GEO_SMALL) {
                stays = stays && c.bodies[k].index != removed;
                c.bodies[k].index = c.bodies[k].index == last ? removed : c.bodies[k].index;
            }
        }
        if (stays) {
            d->found[kept++] = c;
        }
    }
    d->count = kept;
}

void detector_forget_massive(detector *d) {
    int32_t kept = 0;
    for (int32_t i = 0; i < d->count; ++i) {
        if (d->found[i].bodies[1].kind == GEO_SMALL) {
            d->found[kept++] = d->found[i];
        }
    }
    d->count = kept;
}

/* Keeps the list in the order of time. Contacts at the same time keep the order of discovery. */
static void add_contact(detector *d, const contact *new) {
    int32_t at = d->count;
    d->incomplete = d->incomplete || d->count == CONTACTS;
    while (at > 0 && d->found[at - 1].time > new->time) {
        --at;
    }
    if (at == CONTACTS) {
        return;
    }
    const int32_t kept = d->count < CONTACTS ? d->count : CONTACTS - 1;
    memmove(&d->found[at + 1], &d->found[at], (size_t)(kept - at) * sizeof(contact));
    d->found[at] = *new;
    d->count = kept + 1;
}

/* ------------------------------------------------------------------ rules */

/* Distances between the centers of two bodies at which they touch. */
typedef struct {
    double seen;  /* with the radii used for collisions */
    double solid; /* with the real radii */
    double tide;  /* where one of them tears the other one apart, or zero */
    int32_t torn; /* which one: 0 or 1 */
} touch_distance;

static bool is_fragment(const geo_simulation *s, body_place place) {
    return s->sets[place.kind].traits[place.index].origin >= GEO_FRAGMENT;
}

/* The planet of a family: fragments of a moon belong to the family of its planet too. */
static int32_t family_of(const geo_simulation *s, body_place place) {
    const body_set *set = &s->sets[place.kind];
    const int32_t center = set->traits[place.index].center;
    geo_kind kind;
    int32_t index;
    if (center == 0 || !locate_body(s, center, &kind, &index)) {
        return set->ids[place.index];
    }
    const int32_t next = s->sets[kind].traits[index].center;
    return next != 0 ? next : center;
}

/*
 * Two bodies of the same planet, or one of them and the planet, always touch with their real radii.
 * So do two bodies of the original system when one of them is small, and any two small ones that
 * the user did not add.
 */
static bool use_real_radii(const geo_simulation *s, body_place a, body_place b) {
    const body_set *first = &s->sets[a.kind];
    const body_set *second = &s->sets[b.kind];
    const geo_traits *p = &first->traits[a.index];
    const geo_traits *q = &second->traits[b.index];
    if (a.kind == GEO_SMALL && b.kind == GEO_SMALL && p->origin != GEO_ADDED &&
        q->origin != GEO_ADDED) {
        return true;
    }
    if (p->origin == GEO_NATIVE && q->origin == GEO_NATIVE &&
        (a.kind == GEO_SMALL || b.kind == GEO_SMALL)) {
        return true;
    }
    if (p->center == 0 && q->center == 0) {
        return false;
    }
    return p->center == q->center || p->center == second->ids[b.index] ||
           q->center == first->ids[a.index] || family_of(s, a) == family_of(s, b);
}

static bool is_hole(const body_set *set, int32_t index) {
    return set->matter[index].material == GEO_BLACK_HOLE && set->fields[GEO_MASS][index] > 0.0;
}

/*
 * A black hole captures what comes slightly outside its horizon, or what touches it with its real
 * surface, however large both look.
 */
static double capture_distance(const body_set *first, int32_t i, const body_set *second,
                               int32_t j) {
    const double a = first->fields[GEO_RADIUS][i];
    const double b = second->fields[GEO_RADIUS][j];
    if (is_hole(first, i) && is_hole(second, j)) {
        return HOLE_CAPTURE * (a + b);
    }
    /* A part of a stream has no surface: its radius only says how much gas it stands for. */
    const bool gas =
        (is_hole(first, i) ? second->traits[j] : first->traits[i]).origin == GEO_STREAM;
    return is_hole(first, i) ? fmax(HOLE_CAPTURE * a, gas ? 0.0 : b)
                             : fmax(HOLE_CAPTURE * b, gas ? 0.0 : a);
}

static bool is_capture(const geo_simulation *s, body_place a, body_place b) {
    return is_hole(&s->sets[a.kind], a.index) || is_hole(&s->sets[b.kind], b.index);
}

/* Distance at which the first body tears the second one apart, or zero if it is not over another.
 */
static double tide_of(const geo_simulation *s, body_place a, body_place b, double over) {
    const body_set *set = &s->sets[b.kind];
    const int32_t origin = set->traits[b.index].origin;
    /* Small bodies attract nothing, and what is already in pieces stays as it is. */
    if (a.kind != GEO_MASSIVE || s->fragments.stream == 0 || origin >= GEO_FRAGMENT ||
        !(set->fields[GEO_RADIUS][b.index] >= TIDE_SOLID)) {
        return 0.0;
    }
    const double attractor = s->sets[a.kind].fields[GEO_MASS][a.index];
    const geo_body body = {.mass = set->fields[GEO_MASS][b.index],
                           .radius = set->fields[GEO_RADIUS][b.index]};
    /* Almost always, without a cube root. */
    if (body.radius * body.radius * body.radius * attractor <= over * over * over * body.mass) {
        return 0.0;
    }
    return geo_tidal_distance(attractor, &body, set->matter[b.index].material);
}

/* Where two bodies touch, without the tides. */
static touch_distance surfaces(const geo_simulation *s, body_place a, body_place b) {
    const body_set *first = &s->sets[a.kind];
    const body_set *second = &s->sets[b.kind];
    if (is_capture(s, a, b)) {
        const double distance = capture_distance(first, a.index, second, b.index);
        return (touch_distance){.seen = distance, .solid = distance};
    }
    const double solid = first->fields[GEO_RADIUS][a.index] + second->fields[GEO_RADIUS][b.index];
    const double seen =
        use_real_radii(s, a, b) ? solid : first->contact[a.index] + second->contact[b.index];
    return (touch_distance){.seen = seen, .solid = solid};
}

/* The tide only counts where it is stronger than the bodies are large. */
static touch_distance touching(const geo_simulation *s, body_place a, body_place b) {
    touch_distance touch = surfaces(s, a, b);
    const double tides[2] = {tide_of(s, b, a, touch.seen), tide_of(s, a, b, touch.seen)};
    touch.torn = tides[1] >= tides[0];
    touch.tide = tides[touch.torn] > touch.seen ? tides[touch.torn] : 0.0;
    return touch;
}

bool tears_apart(const geo_simulation *s, const body_place places[2], double distance,
                 int32_t *torn) {
    const touch_distance touch = touching(s, places[0], places[1]);
    *torn = touch.torn;
    return touch.tide > 0.0 && distance > touch.solid * (1.0 + 1e-9);
}

/* ------------------------------------------------------------------ paths */

/* The movement of a body along the curves of its integrator. */
typedef struct {
    const geo_simulation *s;
    body_place place;
    int32_t curve;
} path;

static double curve_end(const path *p) {
    return p->place.kind == GEO_MASSIVE
               ? ias15_step_end(&p->s->massive, p->curve)
               : leapfrog_curve_end(&p->s->small, p->place.index, p->curve);
}

static void locate(const path *p, double time, double state[6]) {
    if (p->place.kind == GEO_MASSIVE) {
        ias15_locate(&p->s->massive, p->curve, p->place.index, time, state);
    } else {
        leapfrog_locate(&p->s->small, p->place.index, p->curve, time, state);
    }
}

static path path_from(const geo_simulation *s, body_place place, double time) {
    path p = {s, place, 0};
    if (place.kind == GEO_MASSIVE) {
        p.curve = s->massive.segment_count > 0 ? ias15_find_step(&s->massive, time) : 0;
        return p;
    }
    int32_t high = leapfrog_curves(&s->small, place.index) - 1;
    while (p.curve < high) {
        const int32_t middle = (p.curve + high) / 2;
        if (leapfrog_curve_end(&s->small, place.index, middle) <= time) {
            p.curve = middle + 1;
        } else {
            high = middle;
        }
    }
    return p;
}

/* How one body moves as seen from another one. */
typedef struct {
    double v[3];
    double distance;
    double approach; /* negative while the distance falls */
} relative_motion;

static relative_motion relate(const double a[6], const double b[6]) {
    double r2 = 0.0;
    relative_motion m = {.approach = 0.0};
    for (int32_t c = 0; c < 3; ++c) {
        const double x = b[c] - a[c];
        m.v[c] = b[3 + c] - a[3 + c];
        r2 += x * x;
        m.approach += x * m.v[c];
    }
    m.distance = sqrt(r2);
    return m;
}

static relative_motion motion_at(const path *a, const path *b, double time) {
    double p[6];
    double q[6];
    locate(a, time, p);
    locate(b, time, q);
    return relate(p, q);
}

static double speed_of(const relative_motion *m) {
    return sqrt(m->v[0] * m->v[0] + m->v[1] * m->v[1] + m->v[2] * m->v[2]);
}

static double turn_between(const relative_motion *m, const relative_motion *n) {
    const double x = n->v[0] - m->v[0];
    const double y = n->v[1] - m->v[1];
    const double z = n->v[2] - m->v[2];
    return sqrt(x * x + y * y + z * z);
}

/* ---------------------------------------------------------------- contact */

/*
 * What rounding can change in the distance between two bodies that touch. Positions have about
 * 1e-14 AU, and moments of time a relative precision of 2e-16.
 */
static double tolerance(double distance, double speed, double time) {
    return 1e-12 + 1e-9 * distance + 4e-16 * speed * fabs(time);
}

/* Moment between `outside` and `inside` when the distance falls to the limit. */
static double find_crossing(const path *a, const path *b, double limit, double outside,
                            double distance_outside, double inside, double distance_inside,
                            double precision) {
    double f_out = distance_outside - limit;
    double f_in = distance_inside - limit;
    int32_t repeated = 0;
    /* False position with the correction of Illinois, which always keeps both sides. */
    for (int32_t i = 0; i < 100 && f_in < -0.5 * precision; ++i) {
        double time = outside + (inside - outside) * (f_out / (f_out - f_in));
        if (!(time > outside && time < inside)) {
            time = 0.5 * (outside + inside);
            if (!(time > outside && time < inside)) {
                break; /* there is no other moment between both */
            }
        }
        const double f = motion_at(a, b, time).distance - limit;
        if (f > 0.0) {
            f_out = f;
            outside = time;
            f_in = repeated == 1 ? 0.5 * f_in : f_in;
            repeated = 1;
        } else {
            f_in = f;
            inside = time;
            f_out = repeated == -1 ? 0.5 * f_out : f_out;
            repeated = -1;
        }
    }
    return inside;
}

/*
 * Looks for a contact in a part of the movement where both bodies follow one curve, starting apart.
 * The path from one body to the other is divided until it is almost straight. The distance then
 * has a single minimum, where the approach changes its sign.
 */
static bool search_curve(const path *a, const path *b, double limit, double t0,
                         const relative_motion *m0, double t1, const relative_motion *m1,
                         int32_t divisions, double *found) {
    const double h = t1 - t0;
    const double speed = fmax(speed_of(m0), speed_of(m1));
    const double turn = turn_between(m0, m1);
    if (m0->distance + m1->distance - (speed + turn) * h > 2.0 * limit) {
        return false;
    }
    const double middle = 0.5 * (t0 + t1);
    if (divisions > 0 && turn > 0.1 * speed && middle > t0 && middle < t1) {
        const relative_motion m = motion_at(a, b, middle);
        return search_curve(a, b, limit, t0, m0, middle, &m, divisions - 1, found) ||
               (m.distance > limit &&
                search_curve(a, b, limit, middle, &m, t1, m1, divisions - 1, found));
    }
    double inside = t1;
    double distance = m1->distance;
    if (distance > limit) {
        if (!(m0->approach < 0.0 && m1->approach > 0.0)) {
            return false;
        }
        double before = t0;
        double after = t1;
        for (int32_t i = 0; i < 100 && distance > limit; ++i) {
            const double time = 0.5 * (before + after);
            if (!(time > before && time < after)) {
                return false;
            }
            const relative_motion m = motion_at(a, b, time);
            inside = time;
            distance = m.distance;
            /* Nothing between both moments can be closer than this. */
            if (distance - (speed + turn) * (after - before) > limit) {
                return false;
            }
            if (m.approach < 0.0) {
                before = time;
            } else {
                after = time;
            }
        }
        if (distance > limit) {
            return false;
        }
    }
    *found =
        find_crossing(a, b, limit, t0, m0->distance, inside, distance, tolerance(limit, speed, t1));
    return true;
}

/*
 * First moment from t0 to t1 when two bodies start to touch.
 *
 * Bodies that overlap from the start, for example because the user changed how large they look, do
 * not collide for that reason: until they separate, only their real sizes count.
 */
static bool find_contact(const geo_simulation *s, body_place first, body_place second, double t0,
                         double t1, double *found) {
    touch_distance touch = touching(s, first, second);
    /* What starts inside a tide does not wait there either. */
    const bool at_once = is_capture(s, first, second) || touch.tide > 0.0;
    if (touch.tide > 0.0) {
        touch.seen = touch.solid = touch.tide;
    }
    if (!(touch.seen > 0.0)) {
        return false;
    }
    path a = path_from(s, first, t0);
    path b = path_from(s, second, t0);
    double time = t0;
    relative_motion m = motion_at(&a, &b, time);
    double limit = touch.seen;
    /* Nothing leaves a black hole, so there it does not matter how a body moves. */
    while (time < t1) {
        const double margin = tolerance(touch.seen, speed_of(&m), time);
        if (m.distance < touch.seen - margin) {
            limit = fmin(touch.solid, touch.seen);
        } else if (m.distance > touch.seen) {
            limit = touch.seen;
        }
        if (s->contacts.overlapping && m.distance <= limit && (at_once || m.approach < 0.0)) {
            *found = time;
            return true;
        }
        const double end_a = curve_end(&a);
        const double end_b = curve_end(&b);
        const double next = fmin(fmin(end_a, end_b), t1);
        if (next > time) {
            const relative_motion m1 = motion_at(&a, &b, next);
            if (m.distance > limit &&
                search_curve(&a, &b, limit, time, &m, next, &m1, CURVE_DIVISIONS, found)) {
                return true;
            }
            m = m1;
            time = next;
        }
        a.curve += end_a <= next;
        b.curve += end_b <= next;
    }
    return false;
}

/* The distance at which gas that comes back is part of the disk, compared with where the star was
 * torn apart, and with all of the star outside of it. */
#define SETTLING 1.05

/*
 * A part of a stream has the mean density of the star, so its own tidal distance is the one of the
 * star. All of it was closer than this when it was torn apart.
 */
static double settling_distance(const geo_simulation *s, int32_t hole, int32_t gas) {
    const double *radius = s->sets[GEO_SMALL].fields[GEO_RADIUS];
    const double part = s->sets[GEO_SMALL].fields[GEO_MASS][gas];
    if (!(part > 0.0)) {
        return 0.0;
    }
    const double tide = cbrt(s->sets[GEO_MASSIVE].fields[GEO_MASS][hole] / part);
    return SETTLING * radius[gas] * (tide + cbrt((double)s->fragments.stream));
}

/*
 * First moment from t0 to t1 when gas falls into a hole or settles in its disk. The gas starts
 * close to the hole, on its way in or out. It only settles when it comes back: from outside, or,
 * if its whole orbit is that small, when it is farthest and starts to fall again.
 */
static bool find_settling(const geo_simulation *s, body_place hole, body_place gas, double limit,
                          double t0, double t1, double *found) {
    const double mass = s->sets[GEO_MASSIVE].fields[GEO_MASS][hole.index];
    path a = path_from(s, hole, t0);
    path b = path_from(s, gas, t0);
    double time = t0;
    relative_motion m = motion_at(&a, &b, time);
    while (time < t1) {
        const double end_a = curve_end(&a);
        const double end_b = curve_end(&b);
        const double next = fmin(fmin(end_a, end_b), t1);
        if (next > time) {
            const relative_motion m1 = motion_at(&a, &b, next);
            double moment = next;
            const bool returns = m.distance > limit ? search_curve(&a, &b, limit, time, &m, next,
                                                                   &m1, CURVE_DIVISIONS, &moment)
                                                    : m.approach >= 0.0 && m1.approach < 0.0;
            if (returns) {
                double p[6];
                double q[6];
                locate(&a, moment, p);
                locate(&b, moment, q);
                for (int32_t f = 0; f < 6; ++f) {
                    q[f] -= p[f];
                }
                if (can_settle(mass, q, q + 3)) {
                    *found = moment;
                    return true;
                }
            }
            m = m1;
            time = next;
        }
        a.curve += end_a <= next;
        b.curve += end_b <= next;
    }
    return false;
}

/* Gas next to a massive body: it falls into it or, around a hole, it can become a disk before. */
static void examine_gas(geo_simulation *s, body_place center, body_place gas, double settling,
                        double t0, double t1) {
    contact c = {.bodies = {center, gas}};
    double settled;
    bool touches = find_contact(s, center, gas, t0, t1, &c.time);
    if (settling > 0.0 &&
        find_settling(s, center, gas, settling, t0, touches ? c.time : t1, &settled)) {
        c.time = settled;
        touches = true;
    }
    if (touches) {
        for (int32_t k = 0; k < 2; ++k) {
            const path p = path_from(s, c.bodies[k], c.time);
            locate(&p, c.time, c.states[k]);
        }
        add_contact(&s->contacts, &c);
    }
}

static void examine(geo_simulation *s, body_place a, body_place b, double t0, double t1) {
    /* Fragments start next to each other, and hundreds of them would never stop touching. */
    if (is_fragment(s, a) && is_fragment(s, b)) {
        return;
    }
    contact c = {.bodies = {a, b}};
    if (find_contact(s, a, b, t0, t1, &c.time)) {
        for (int32_t k = 0; k < 2; ++k) {
            const path p = path_from(s, c.bodies[k], c.time);
            locate(&p, c.time, c.states[k]);
        }
        add_contact(&s->contacts, &c);
    }
}

/* --------------------------------------------------------- massive bodies */

/*
 * True if two bodies could come closer than a distance during some time, from their states at both
 * ends. Vectors hold every x, then every y, then every z.
 */
static bool can_touch(int32_t n, int32_t i, int32_t j, const double *x0, const double *v0,
                      const double *x1, const double *v1, double h, double distance) {
    double a[6];
    double b[6];
    relative_motion m[2];
    for (int32_t end = 0; end < 2; ++end) {
        const double *x = end ? x1 : x0;
        const double *v = end ? v1 : v0;
        for (int32_t c = 0; c < 3; ++c) {
            a[c] = x[c * n + i];
            a[3 + c] = v[c * n + i];
            b[c] = x[c * n + j];
            b[3 + c] = v[c * n + j];
        }
        m[end] = relate(a, b);
    }
    const double speed = fmax(speed_of(&m[0]), speed_of(&m[1])) + turn_between(&m[0], &m[1]);
    return m[0].distance + m[1].distance - speed * h <= 2.0 * distance;
}

void detect_massive(geo_simulation *s) {
    const ias15 *massive = &s->massive;
    const int32_t n = massive->count;
    const int32_t step = massive->segment_count - 1;
    const double *start = ias15_step_start(massive, step);
    const double t1 = ias15_time(massive);
    const double t0 = massive->segments[(massive->first_segment + step) % IAS15_HISTORY].start.high;
    for (int32_t i = 0; i < n; ++i) {
        for (int32_t j = i + 1; j < n; ++j) {
            const body_place a = {GEO_MASSIVE, i};
            const body_place b = {GEO_MASSIVE, j};
            const touch_distance touch = touching(s, a, b);
            if (can_touch(n, i, j, start, start + 3 * n, massive->x, massive->v, t1 - t0,
                          fmax(touch.seen, touch.tide))) {
                examine(s, a, b, t0, t1);
            }
        }
    }
}

/* ----------------------------------------------------------- small bodies */

/* Grows the box of a body to contain the curve between two states. */
static void include_curve(detector *d, int32_t i, const double a[6], const double b[6], double h) {
    for (int32_t c = 0; c < 3; ++c) {
        /* A curve with constant acceleration leaves the straight line by an eighth of this. */
        const double bend = 0.25 * h * fabs(b[3 + c] - a[3 + c]);
        d->low[c][i] = fmin(d->low[c][i], fmin(a[c], b[c]) - bend);
        d->high[c][i] = fmax(d->high[c][i], fmax(a[c], b[c]) + bend);
    }
}

/* Box of the movement of a body between two moments of the last step. */
static void enclose(geo_simulation *s, int32_t i, double t0, double t1) {
    detector *d = &s->contacts;
    path p = path_from(s, (body_place){GEO_SMALL, i}, t0);
    double a[6];
    double b[6];
    locate(&p, t0, a);
    for (int32_t c = 0; c < 3; ++c) {
        d->low[c][i] = d->high[c][i] = a[c];
    }
    for (double time = t0; time < t1;) {
        const double end = curve_end(&p);
        const double next = fmin(end, t1);
        if (next > time) {
            locate(&p, next, b);
            include_curve(d, i, a, b, next - time);
            memcpy(a, b, sizeof a);
            time = next;
        }
        p.curve += end <= next;
    }
}

/* The same for all the bodies that follow a single curve, for the whole step. */
static void enclose_all(geo_simulation *s) {
    detector *d = &s->contacts;
    const leapfrog *small = &s->small;
    const double h = small->end - small->start;
    for (int32_t c = 0; c < 3; ++c) {
        const double *restrict x0 = small->from[c];
        const double *restrict x1 = small->to[c];
        const double *restrict v0 = small->from[3 + c];
        const double *restrict v1 = small->to[3 + c];
        double *restrict low = d->low[c];
        double *restrict high = d->high[c];
        for (int32_t i = 0; i < small->count; ++i) {
            const double bend = 0.25 * h * fabs(v1[i] - v0[i]);
            low[i] = (x0[i] < x1[i] ? x0[i] : x1[i]) - bend;
            high[i] = (x0[i] > x1[i] ? x0[i] : x1[i]) + bend;
        }
    }
    for (int32_t k = 0; k < small->refined_count; ++k) {
        enclose(s, small->refined[k], small->start, small->end);
    }
}

/* Center and radius of a ball that contains the movement of a massive body in a step. */
static double enclose_massive(const geo_simulation *s, int32_t j, double t0, double t1,
                              double center[6]) {
    const body_place place = {GEO_MASSIVE, j};
    const double middle = 0.5 * (t0 + t1);
    path p = path_from(s, place, middle);
    locate(&p, middle, center);
    p = path_from(s, place, t0);
    double state[6];
    locate(&p, t0, state);
    relative_motion m = relate(center, state);
    double radius = m.distance;
    for (double time = t0; time < t1;) {
        const double end = curve_end(&p);
        const double next = fmin(end, t1);
        if (next > time) {
            locate(&p, next, state);
            const relative_motion n = relate(center, state);
            const double bend = 0.25 * (next - time) * turn_between(&m, &n);
            radius = fmax(radius, fmax(m.distance, n.distance) + bend);
            m = n;
            time = next;
        }
        p.curve += end <= next;
    }
    return radius;
}

/* Sorts the places from 0 to n - 1 by their keys of 22 bits, eleven bits at a time. */
static void sort_by_key(detector *d, int32_t n) {
    for (int32_t i = 0; i < n; ++i) {
        d->order[i] = i;
    }
    for (uint32_t shift = 0; shift < 22; shift += 11) {
        int32_t first[2048] = {0};
        for (int32_t i = 0; i < n; ++i) {
            ++first[(d->keys[i] >> shift) & 2047u];
        }
        int32_t total = 0;
        for (int32_t b = 0; b < 2048; ++b) {
            const int32_t count = first[b];
            first[b] = total;
            total += count;
        }
        for (int32_t i = 0; i < n; ++i) {
            const int32_t item = d->order[i];
            d->swap[first[(d->keys[item] >> shift) & 2047u]++] = item;
        }
        int32_t *const previous = d->order;
        d->order = d->swap;
        d->swap = previous;
    }
}

/* Numbers with less precision, never inside of the original box. */
static float round_down(double value) { return (float)(value - fabs(value) * 1.2e-7 - 1e-30); }
static float round_up(double value) { return (float)(value + fabs(value) * 1.2e-7 + 1e-30); }

/* Boxes of some bodies in the order of their start along the longest axis. */
typedef struct {
    int32_t count;
    const int32_t *bodies; /* the body of a box is bodies[order[k]] */
    int32_t axes[3];
    float slack;  /* bodies with almost the same start can be in any order */
    float widest; /* length of the longest box along the first axis */
} sorted_boxes;

static sorted_boxes sort_boxes(detector *d, const int32_t *bodies, int32_t n,
                               const double *radius) {
    int32_t axis = 0;
    double start = 0.0;
    double length = -1.0;
    for (int32_t c = 0; c < 3; ++c) {
        double lowest = (double)INFINITY;
        double highest = -(double)INFINITY;
        for (int32_t k = 0; k < n; ++k) {
            const double value = d->low[c][bodies[k]] - radius[bodies[k]];
            lowest = value < lowest ? value : lowest;
            highest = value > highest ? value : highest;
        }
        if (highest - lowest > length) {
            axis = c;
            start = lowest;
            length = highest - lowest;
        }
    }
    const double last_key = 4194303.0;
    const double scale = length > 0.0 ? last_key / length : 0.0;
    for (int32_t k = 0; k < n; ++k) {
        const double value = (d->low[axis][bodies[k]] - radius[bodies[k]] - start) * scale;
        d->keys[k] = (uint32_t)(value < last_key ? value : last_key);
    }
    sort_by_key(d, n);
    sorted_boxes sorted = {.count = n, .bodies = bodies};
    for (int32_t c = 0; c < 3; ++c) {
        sorted.axes[c] = (axis + c) % 3;
        const double *low = d->low[sorted.axes[c]];
        const double *high = d->high[sorted.axes[c]];
        for (int32_t k = 0; k < n; ++k) {
            const int32_t body = bodies[d->order[k]];
            d->box[2 * c][k] = round_down(low[body] - radius[body]);
            d->box[2 * c + 1][k] = round_up(high[body] + radius[body]);
        }
    }
    sorted.slack = scale > 0.0 ? round_up(2.0 / scale + 2.4e-7 * (fabs(start) + length)) : 0.0f;
    for (int32_t k = 0; k < n; ++k) {
        const float width = d->box[1][k] - d->box[0][k];
        sorted.widest = width > sorted.widest ? width : sorted.widest;
    }
    return sorted;
}

/* Boxes compared at once, which the compiler does with vectors. */
#define GROUP 8

/*
 * Next box from `k` that touches a box given as the low and high ends in each axis, or -1. Boxes
 * that start after `last` along the first axis do not count.
 */
static int32_t next_touching(const detector *d, const sorted_boxes *sorted, int32_t k,
                             const float box[6], float last) {
    const float *restrict start = d->box[0];
    const float *restrict end = d->box[1];
    const float *restrict low1 = d->box[2];
    const float *restrict high1 = d->box[3];
    const float *restrict low2 = d->box[4];
    const float *restrict high2 = d->box[5];
    while (k < sorted->count && start[k] <= last) {
        if (k + GROUP <= sorted->count) {
            int32_t any = 0;
            for (int32_t m = k; m < k + GROUP; ++m) {
                any |= (low1[m] <= box[3]) & (box[2] <= high1[m]) & (low2[m] <= box[5]) &
                       (box[4] <= high2[m]);
            }
            if (!any) {
                k += GROUP;
                continue;
            }
        }
        const int32_t stop = k + GROUP < sorted->count ? k + GROUP : sorted->count;
        for (; k < stop; ++k) {
            if (low1[k] <= box[3] && box[2] <= high1[k] && low2[k] <= box[5] &&
                box[4] <= high2[k] && start[k] <= last && box[0] <= end[k]) {
                return k;
            }
        }
    }
    return -1;
}

/* First box that can reach some place along the first axis. */
static int32_t first_reaching(const detector *d, const sorted_boxes *sorted, float place) {
    int32_t from = 0;
    for (int32_t end = sorted->count; from < end;) {
        const int32_t middle = (from + end) / 2;
        if (d->box[0][middle] < place - sorted->widest - sorted->slack) {
            from = middle + 1;
        } else {
            end = middle;
        }
    }
    return from;
}

/* Two groups of rules, because the same body can touch some bodies with one radius and some with
 * the other one. */
typedef enum { WITH_REAL_RADII, WITH_SEEN_RADII } radii_rule;

typedef struct {
    double t0, t1;
    radii_rule rule;
} sweep_options;

static void examine_small(geo_simulation *s, int32_t i, int32_t j, const sweep_options *options) {
    const body_place a = {GEO_SMALL, i < j ? i : j};
    const body_place b = {GEO_SMALL, i < j ? j : i};
    if ((is_fragment(s, a) && is_fragment(s, b)) ||
        use_real_radii(s, a, b) != (options->rule == WITH_REAL_RADII)) {
        return;
    }
    examine(s, a, b, options->t0, options->t1);
}

/* Examines the pairs of sorted bodies whose boxes touch. */
static void sweep(geo_simulation *s, const sorted_boxes *sorted, const sweep_options *options) {
    const detector *d = &s->contacts;
    const int32_t *order = d->order;
    for (int32_t k = 0; k < sorted->count; ++k) {
        float box[6];
        for (int32_t e = 0; e < 6; ++e) {
            box[e] = d->box[e][k];
        }
        const float last = box[1] + sorted->slack;
        /* The one before can start slightly later than this one. */
        box[0] = -INFINITY;
        for (int32_t m = k + 1; (m = next_touching(d, sorted, m, box, last)) >= 0; ++m) {
            examine_small(s, sorted->bodies[order[k]], sorted->bodies[order[m]], options);
        }
    }
}

/*
 * Examines the pairs of a small body, which is not one of the sorted ones, with them. With
 * `original`, only with those that belong to the original system. `margin` is what the boxes do
 * not include: the radius of the body, and how much larger the sorted ones can be.
 */
static void sweep_one(geo_simulation *s, const sorted_boxes *sorted, int32_t one, double margin,
                      bool original, const sweep_options *options) {
    const detector *d = &s->contacts;
    const geo_traits *traits = s->sets[GEO_SMALL].traits;
    float box[6];
    for (int32_t c = 0; c < 3; ++c) {
        box[2 * c] = round_down(d->low[sorted->axes[c]][one] - margin);
        box[2 * c + 1] = round_up(d->high[sorted->axes[c]][one] + margin);
    }
    const float last = box[1] + sorted->slack;
    for (int32_t m = first_reaching(d, sorted, box[0]);
         (m = next_touching(d, sorted, m, box, last)) >= 0; ++m) {
        const int32_t body = sorted->bodies[d->order[m]];
        if (!original || traits[body].origin != GEO_ADDED) {
            examine_small(s, one, body, options);
        }
    }
}

/* Small bodies that are not among the sorted ones, or that need more than a box with their size. */
typedef struct {
    int32_t guests;
    int32_t gas;
    double largest; /* radius of the sorted ones */
    double weakest; /* largest radius for the cube root of the mass, of what a tide can tear */
} small_groups;

/* Examines the pairs of a massive body with the sorted small ones, and with the guests that are
 * not among them. */
static void sweep_massive(geo_simulation *s, const sorted_boxes *sorted, int32_t massive,
                          const small_groups *groups) {
    const detector *d = &s->contacts;
    const double t0 = s->small.start;
    const double t1 = s->small.end;
    const double *size = s->sets[GEO_SMALL].contact;
    const body_place place = {GEO_MASSIVE, massive};
    double center[6];
    const double movement = enclose_massive(s, massive, t0, t1, center);
    const double own = s->sets[GEO_MASSIVE].contact[massive];
    const double tide = groups->weakest * cbrt(s->sets[GEO_MASSIVE].fields[GEO_MASS][massive]);
    const bool disk = s->collisions == GEO_RESOLVE_COLLISIONS &&
                      is_hole(&s->sets[GEO_MASSIVE], massive) &&
                      has_disk_room(s, s->sets[GEO_MASSIVE].ids[massive]);
    double settling = 0.0;
    for (int32_t g = 0; g < groups->gas; ++g) {
        const int32_t i = d->gas[g];
        /* Neighbors in the list are parts of the same star. */
        const double *const *gas = (const double *const *)s->sets[GEO_SMALL].fields;
        const int32_t last = g > 0 ? d->gas[g - 1] : i;
        if (disk && (g == 0 || gas[GEO_MASS][i] != gas[GEO_MASS][last] ||
                     gas[GEO_RADIUS][i] != gas[GEO_RADIUS][last])) {
            settling = settling_distance(s, massive, i);
        }
        const double reach = movement + fmax(own + size[i], settling);
        if (d->low[0][i] - reach <= center[0] && center[0] <= d->high[0][i] + reach &&
            d->low[1][i] - reach <= center[1] && center[1] <= d->high[1][i] + reach &&
            d->low[2][i] - reach <= center[2] && center[2] <= d->high[2][i] + reach) {
            examine_gas(s, place, (body_place){GEO_SMALL, i}, settling, t0, t1);
        }
    }
    for (int32_t g = 0; g < groups->guests; ++g) {
        const int32_t i = d->guests[g];
        const double reach = movement + fmax(own + size[i], tide);
        bool near = !d->listed[i];
        for (int32_t c = 0; c < 3; ++c) {
            near = near && d->low[c][i] - reach <= center[c] && center[c] <= d->high[c][i] + reach;
        }
        if (near) {
            examine(s, place, (body_place){GEO_SMALL, i}, t0, t1);
        }
    }
    const double reach = movement + fmax(own + groups->largest, tide);
    float box[6];
    for (int32_t c = 0; c < 3; ++c) {
        box[2 * c] = round_down(center[sorted->axes[c]] - reach);
        box[2 * c + 1] = round_up(center[sorted->axes[c]] + reach);
    }
    const float last = box[1] + sorted->slack;
    for (int32_t m = first_reaching(d, sorted, box[0]);
         (m = next_touching(d, sorted, m, box, last)) >= 0; ++m) {
        examine(s, place, (body_place){GEO_SMALL, sorted->bodies[d->order[m]]}, t0, t1);
    }
}

/*
 * Adds the small bodies that are the center of others to the list of those that touch with their
 * real radii, unless they are there already for another reason.
 */
static int32_t add_centers(geo_simulation *s, int32_t count, bool only_refined) {
    const body_set *small = &s->sets[GEO_SMALL];
    detector *d = &s->contacts;
    const int32_t others = count;
    int32_t last = 0;
    for (int32_t k = 0; k < others; ++k) {
        const int32_t center = small->traits[d->list[k]].center;
        geo_kind kind;
        int32_t i;
        if (center == last || !locate_body(s, center, &kind, &i) || kind != GEO_SMALL) {
            last = center;
            continue;
        }
        last = center;
        if (!d->listed[i] && !(only_refined && s->small.place[i] < 0)) {
            d->listed[i] = 1;
            d->list[count++] = i;
        }
    }
    return count;
}

/* Moves the bodies that follow a single curve to the start of a list, and gives their number. */
static int32_t put_refined_last(const geo_simulation *s, int32_t *bodies, int32_t n) {
    int32_t simple = 0;
    for (int32_t k = 0; k < n; ++k) {
        const int32_t body = bodies[k];
        if (s->small.place[body] < 0) {
            bodies[k] = bodies[simple];
            bodies[simple++] = body;
        }
    }
    return simple;
}

/*
 * Examines the pairs of the given small bodies. If the list is NULL, it examines all of them, also
 * with the massive ones, except the pairs in which both have short steps: detect_refined does it.
 */
static void sweep_small(geo_simulation *s, const int32_t *bodies, int32_t n, double t0, double t1) {
    const body_set *small = &s->sets[GEO_SMALL];
    detector *d = &s->contacts;
    /*
     * Those that can touch another one with their real radii go to the list, and those that do not
     * belong to the original system to the guests. A fragment next to a planet is in both.
     */
    int32_t real_count = 0;
    int32_t others = 0;
    int32_t center = 0;
    bool same_center = true;
    small_groups groups = {0};
    for (int32_t k = 0; k < n; ++k) {
        const int32_t i = bodies ? bodies[k] : k;
        const geo_traits *traits = &small->traits[i];
        if (traits->origin == GEO_STREAM) {
            /* Gas goes around small bodies, and thousands of parts of it are in one place. */
            d->listed[i] = 0;
            d->gas[groups.gas++] = i;
            continue;
        }
        const double size = small->fields[GEO_RADIUS][i];
        if (size >= TIDE_SOLID && small->fields[GEO_MASS][i] > 0.0 && s->fragments.stream > 0) {
            groups.weakest = fmax(groups.weakest, size / cbrt(small->fields[GEO_MASS][i]));
        }
        d->listed[i] = traits->origin != GEO_ADDED || traits->center != 0;
        if (d->listed[i]) {
            d->list[real_count++] = i;
        }
        if (traits->origin == GEO_ADDED) {
            center = others == 0 ? traits->center : center;
            same_center = same_center && traits->center != 0 && traits->center == center;
            d->guests[others++] = i;
        }
    }
    real_count = add_centers(s, real_count, bodies != NULL);
    double largest = 0.0;
    for (int32_t k = 0; k < real_count; ++k) {
        largest = fmax(largest, small->contact[d->list[k]]);
    }
    const bool everything = bodies == NULL;
    groups.guests = others;
    groups.largest = largest;
    const sweep_options real = {t0, t1, WITH_REAL_RADII};
    const sweep_options seen = {t0, t1, WITH_SEEN_RADII};
    const double *radius = small->fields[GEO_RADIUS];
    const double *contact = small->contact;
    const int32_t simple = everything ? put_refined_last(s, d->list, real_count) : real_count;
    const int32_t simple_guests = everything ? put_refined_last(s, d->guests, others) : others;

    sorted_boxes sorted = sort_boxes(d, d->list, simple, radius);
    sweep(s, &sorted, &real);
    for (int32_t k = simple; k < real_count; ++k) {
        sweep_one(s, &sorted, d->list[k], radius[d->list[k]], false, &real);
    }
    for (int32_t g = 0; g < others && simple > 0; ++g) {
        sweep_one(s, &sorted, d->guests[g], contact[d->guests[g]] + largest, true, &seen);
    }
    for (int32_t j = 0; j < s->sets[GEO_MASSIVE].count && everything; ++j) {
        sweep_massive(s, &sorted, j, &groups);
    }
    groups.guests = groups.gas = 0;
    if (simple < real_count) {
        sorted = sort_boxes(d, d->list + simple, real_count - simple, radius);
        for (int32_t g = 0; g < simple_guests; ++g) {
            sweep_one(s, &sorted, d->guests[g], contact[d->guests[g]] + largest, true, &seen);
        }
        for (int32_t j = 0; j < s->sets[GEO_MASSIVE].count; ++j) {
            sweep_massive(s, &sorted, j, &groups);
        }
    }
    if (!same_center) {
        sorted = sort_boxes(d, d->guests, simple_guests, contact);
        sweep(s, &sorted, &seen);
        for (int32_t g = simple_guests; g < others; ++g) {
            sweep_one(s, &sorted, d->guests[g], contact[d->guests[g]], false, &seen);
        }
    }
}

/*
 * Bodies with short steps can turn several times around a planet in one step of the grid, so the
 * boxes of the whole step say nothing about them. They are compared in short parts of the step.
 */
static void detect_refined(geo_simulation *s) {
    const leapfrog *small = &s->small;
    int32_t others = 0;
    for (int32_t k = 0; k < small->refined_count; ++k) {
        others += !is_fragment(s, (body_place){GEO_SMALL, small->refined[k]});
    }
    if (small->refined_count < 2 || others == 0) {
        return;
    }
    int32_t parts = 1;
    const int32_t curves = small->node_count + NEAR_CURVES * small->near_nodes;
    while (parts < MAX_PARTS && parts * CURVES_PER_PART * small->refined_count < curves) {
        parts *= 2;
    }
    const double h = (small->end - small->start) / parts;
    for (int32_t p = 0; p < parts; ++p) {
        const double t0 = small->start + p * h;
        const double t1 = p + 1 == parts ? small->end : small->start + (p + 1) * h;
        for (int32_t k = 0; k < small->refined_count; ++k) {
            const int32_t i = small->refined[k];
            if (s->sets[GEO_SMALL].traits[i].origin != GEO_STREAM) {
                enclose(s, i, t0, t1);
            }
        }
        sweep_small(s, small->refined, small->refined_count, t0, t1);
    }
}

void detect_small(geo_simulation *s) {
    if (s->small.count == 0) {
        return;
    }
    enclose_all(s);
    sweep_small(s, NULL, s->small.count, s->small.start, s->small.end);
    detect_refined(s);
}
