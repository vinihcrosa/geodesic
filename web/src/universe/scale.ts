import { horizonRadius } from '../sim/core';
import type { BodyTraits, Origin, Triple } from '../sim/messages';
import type { KnownBody } from '../sim/systems';

/**
 * How bodies look compared with the physics. Masses, orbits and time are the same in both modes:
 *
 * - `cinematic` enlarges the bodies and moves the moons away from their enlarged planets;
 * - `real` uses the published radii and distances.
 */
export type ScaleMode = 'cinematic' | 'real';

/** Visible radius of a body with the size of the Earth, in AU. It is 422 times the real one. */
const EARTH_SIZE = 0.018;
const EARTH_RADIUS = 6371.0084 / 149_597_870.7;
/** Below 1, small planets are enlarged more than the giants, which keep their order. */
const PLANET_POWER = 0.67;
/** The Sun is enlarged 24 times: it stays larger than Jupiter and far from Mercury. */
const STAR_SCALE = 23.7;
const SUN_RADIUS = 695_700 / 149_597_870.7;
/** For stars that the user adds, which can be 500 times larger than the Sun. */
const ADDED_STAR_POWER = 0.5;
/**
 * Black holes. The one in the center of our galaxy has its real size in both modes, and smaller ones
 * are almost as large on screen: the real horizon of 10 solar masses has a radius of 30 km.
 */
const LARGE_HOLE = horizonRadius(4.3e6);
const HOLE_POWER = 0.08;
/** The size of a moon follows the one of its planet. */
const MOON_POWER = 0.85;
/** Visible radius of Ceres in AU, and how much smaller the other asteroids are. */
const CERES_SIZE = 0.0115;
const CERES_RADIUS = 469.7 / 149_597_870.7;
const ASTEROID_POWER = 0.42;
/** Up to this distance, in radii of the planet, everything keeps its place. The rings end at 2.3. */
const NEAR = 3;
/** Compresses the distance of the moons beyond it, so that their orbits do not reach other planets. */
const DISTANCE_POWER = 0.4;

/**
 * Debris that leaves a planet goes farther than any moon. From this distance, in radii of the planet,
 * it stops moving away from its real place, so that it reaches the other orbits where it should.
 */
const FAR = 80;
/** What the distance on screen adds to the real one then disappears in this distance, in AU. */
const RETURN = 0.5;
/** The size of a fragment follows the one of the body that broke, as the one of a moon. */
const FRAGMENT_POWER = MOON_POWER;

/** How the visible radius of a body in cinematic mode follows the real one: `scale * radius ** power`. */
export interface SizeLaw {
  readonly scale: number;
  readonly power: number;
}

export const ASTEROID_LAW: SizeLaw = {
  scale: CERES_SIZE / CERES_RADIUS ** ASTEROID_POWER,
  power: ASTEROID_POWER,
};
const PLANET_LAW: SizeLaw = {
  scale: EARTH_SIZE / EARTH_RADIUS ** PLANET_POWER,
  power: PLANET_POWER,
};

const HOLE_LAW: SizeLaw = { scale: LARGE_HOLE ** (1 - HOLE_POWER), power: HOLE_POWER };

/** The law of a body. A moon needs the real and the visible radius of its planet. */
export function sizeLaw(
  { kind, added, enlarged = 1 }: Pick<KnownBody, 'kind' | 'added' | 'enlarged'>,
  planet?: { readonly real: number; readonly seen: number },
): SizeLaw {
  if (kind === 'star') {
    return added
      ? { scale: STAR_SCALE * SUN_RADIUS ** (1 - ADDED_STAR_POWER), power: ADDED_STAR_POWER }
      : { scale: STAR_SCALE, power: 1 };
  }
  if (kind === 'asteroid') return ASTEROID_LAW;
  if (kind === 'black-hole') return { ...HOLE_LAW, scale: HOLE_LAW.scale * enlarged };
  if (kind === 'moon' && planet) {
    return { scale: planet.seen / planet.real ** MOON_POWER, power: MOON_POWER };
  }
  return PLANET_LAW;
}

/** Radius on screen of a body with this real radius. Both are in AU. Nothing is drawn smaller. */
export const seenRadius = ({ scale, power }: SizeLaw, radius: number, mode: ScaleMode): number =>
  mode === 'real' ? radius : Math.max(scale * radius ** power, radius);

/** Visible radius of an asteroid, from the real one. Both are in AU. */
export const asteroidRadius = (radius: number, mode: ScaleMode): number =>
  seenRadius(ASTEROID_LAW, radius, mode);

/** The law of each body of a system. Planets must come before their moons. */
export function sizeLaws(bodies: readonly KnownBody[]): readonly SizeLaw[] {
  const laws: SizeLaw[] = [];
  for (const body of bodies) {
    const p = bodies.findIndex(({ id }) => id === body.parent);
    const [planet, law] = [bodies[p], laws[p]];
    laws.push(
      sizeLaw(
        body,
        planet && law && { real: planet.radius, seen: seenRadius(law, planet.radius, 'cinematic') },
      ),
    );
  }
  return laws;
}

/**
 * Visible distance between a moon and its planet, or between a fragment and the body that broke. Both
 * are measured in radii of that body. It grows less and less, up to 16 radii.
 */
export function spreadDistance(distance: number): number {
  if (distance <= NEAR) return distance;
  if (distance <= FAR) return NEAR * (distance / NEAR) ** DISTANCE_POWER;
  return FAR_SEEN * (1 + DISTANCE_POWER * (1 - FAR / distance));
}
const FAR_SEEN = NEAR * (FAR / NEAR) ** DISTANCE_POWER;

/** The real distance that `spreadDistance` shows at some place, or infinity when there is none. */
export function gatherDistance(seen: number): number {
  if (seen <= NEAR) return seen;
  if (seen <= FAR_SEEN) return NEAR * (seen / NEAR) ** (1 / DISTANCE_POWER);
  const left = 1 + DISTANCE_POWER - seen / FAR_SEEN;
  return left > 0 ? (DISTANCE_POWER * FAR) / left : Infinity;
}

/**
 * Factor from a real distance to the center of a body, in AU, to the visible one. The body has these
 * real and visible radii.
 */
export function spreadFactor(distance: number, real: number, seen: number): number {
  if (!(distance > 0) || !(real > 0)) return 1;
  const near = spreadDistance(distance / real) * seen;
  const beyond = distance - FAR * real;
  if (beyond <= 0) return near / distance;
  return (near / (1 + (beyond / RETURN) ** 2) + beyond) / distance;
}

/**
 * The same around a black hole, for everything and not only for what belongs to it. Up to three radii
 * of the horizon the image is a larger copy of the real one, so a body disappears when it touches
 * the horizon on screen. A hole with its real size changes nothing around it.
 */
export function holeFactor(distance: number, real: number, seen: number): number {
  if (!(distance > 0) || !(real > 0) || seen <= real) return 1;
  const near = spreadDistance(distance / real) * seen;
  const beyond = Math.max(distance - FAR * real, 0);
  const back = Math.max(RETURN, FAR_SEEN * seen);
  return Math.max((near / (1 + (beyond / back) ** 2) + beyond) / distance, 1);
}

/** The real distance to a black hole that is drawn at some visible one. */
export function gatherToHole(shown: number, real: number, seen: number): number {
  let [low, high] = [0, shown];
  for (let i = 0; i < 60; i += 1) {
    const middle = 0.5 * (low + high);
    if (middle * holeFactor(middle, real, seen) < shown) low = middle;
    else high = middle;
  }
  return high;
}

/**
 * Writes the visible place of something that belongs to another body: `index` is its place in its own
 * arrays. `radii` are the real and the visible one of the body in the center.
 */
export function placeAround(
  center: {
    readonly index: number;
    readonly positions: Float64Array;
    readonly places: Float64Array;
  },
  [real, seen]: readonly [number, number],
  index: number,
  positions: Float64Array,
  places: Float64Array,
): void {
  const [from, to] = [3 * center.index, 3 * index];
  const x = (positions[to] ?? 0) - (center.positions[from] ?? 0);
  const y = (positions[to + 1] ?? 0) - (center.positions[from + 1] ?? 0);
  const z = (positions[to + 2] ?? 0) - (center.positions[from + 2] ?? 0);
  const factor = spreadFactor(Math.sqrt(x * x + y * y + z * z), real, seen);
  places[to] = (center.places[from] ?? 0) + x * factor;
  places[to + 1] = (center.places[from + 1] ?? 0) + y * factor;
  places[to + 2] = (center.places[from + 2] ?? 0) + z * factor;
}

/** The law of what an impact threw from a body with this law and radius: as the one of a moon. */
export const fragmentLaw = (law: SizeLaw, radius: number): SizeLaw => ({
  scale: seenRadius(law, radius, 'cinematic') / radius ** FRAGMENT_POWER,
  power: FRAGMENT_POWER,
});

/**
 * Relation between the places of the bodies in the simulation and on screen. The arrays have a value
 * for each body, and change when the bodies do.
 */
export class Scale {
  mode: ScaleMode;
  /** Visible and real radius of each body, in AU. */
  readonly radii: Float64Array;
  readonly real: Float64Array;
  /** Index of the planet of each moon, or -1. */
  readonly planets: Int32Array;
  /** Places of the black holes that are drawn larger than they are. */
  private holes: readonly number[] = [];
  private readonly isHole: Uint8Array;

  constructor(bodies: readonly KnownBody[], mode: ScaleMode) {
    this.mode = mode;
    const laws = sizeLaws(bodies);
    this.real = Float64Array.from(bodies, ({ radius }) => radius);
    this.radii = Float64Array.from(bodies, ({ radius }, i) =>
      seenRadius(laws[i] ?? ASTEROID_LAW, radius, mode),
    );
    this.planets = new Int32Array(
      bodies.map(({ kind, parent }) =>
        kind === 'moon' ? bodies.findIndex(({ id }) => id === parent) : -1,
      ),
    );
    this.isHole = new Uint8Array(bodies.length);
    this.findHoles(bodies);
  }

  /** Follows which bodies are black holes, after their radii changed. */
  findHoles(bodies: readonly KnownBody[]): void {
    this.isHole.fill(0);
    bodies.forEach(({ id, kind }, i) => {
      if (id !== '' && kind === 'black-hole') this.isHole[i] = 1;
    });
    this.holes = bodies.flatMap((_, i) =>
      this.isHole[i] && (this.radii[i] ?? 0) > (this.real[i] ?? 0) ? [i] : [],
    );
  }

  /**
   * Factor from a real distance between a moon and its planet, in AU, to the visible one. The
   * direction never changes. For other bodies it is 1.
   */
  spread(index: number, distance: number): number {
    const planet = this.planets[index] ?? -1;
    return planet < 0 ? 1 : this.spreadAround(planet, distance);
  }

  /** The same for a body that moves around another one, which can be a black hole. */
  spreadFrom(center: number, index: number, distance: number): number {
    return this.isHole[center] ? this.spreadAround(center, distance) : this.spread(index, distance);
  }

  /** The same for any moon of a planet, or for anything next to a black hole. */
  spreadAround(planet: number, distance: number): number {
    if (this.mode === 'real') return 1;
    if (this.isHole[planet]) {
      return holeFactor(distance, this.real[planet] ?? 0, this.radii[planet] ?? 0);
    }
    return spreadFactor(distance, this.real[planet] ?? 0, this.radii[planet] ?? 0);
  }

  /** Writes the visible places of the bodies, from their positions in the simulation. */
  place(positions: Float64Array, places: Float64Array): void {
    places.set(positions);
    if (this.mode === 'real') return;
    for (const hole of this.holes) {
      for (let i = 0; i < this.planets.length; i += 1) {
        // Moons go with their planet. Of two holes, the smaller one is drawn farther away.
        if (i === hole || (this.planets[i] ?? -1) >= 0 || (this.isHole[i] && this.leads(i, hole))) {
          continue;
        }
        const both = this.isHole[i] === 1;
        const real = (this.real[hole] ?? 0) + (both ? (this.real[i] ?? 0) : 0);
        const seen = (this.radii[hole] ?? 0) + (both ? (this.radii[i] ?? 0) : 0);
        moveAway(positions, hole, [real, seen], positions, i, places);
      }
    }
    for (let i = 0; i < this.planets.length; i += 1) {
      const planet = this.planets[i] ?? -1;
      if (planet < 0) continue;
      const center = { index: planet, positions, places };
      placeAround(center, [this.real[planet] ?? 0, this.radii[planet] ?? 0], i, positions, places);
    }
  }

  /** True if one of two black holes keeps its place next to the other one. */
  private leads(a: number, b: number): boolean {
    const [first, second] = [this.real[a] ?? 0, this.real[b] ?? 0];
    return first > second || (first === second && a < b);
  }

  /**
   * Moves some places that are not in the list of bodies away from the black holes that are drawn
   * larger. `positions` are the real ones of the bodies of the list.
   */
  clear(positions: Float64Array, points: Float64Array, index: number): void {
    if (this.mode === 'real') return;
    for (const hole of this.holes) {
      moveAway(
        positions,
        hole,
        [this.real[hole] ?? 0, this.radii[hole] ?? 0],
        points,
        index,
        points,
      );
    }
  }

  get hasLargeHoles(): boolean {
    return this.mode !== 'real' && this.holes.length > 0;
  }

  /** Where something is drawn, from its real position. */
  show(point: Triple, positions: Float64Array): Triple {
    const place = Float64Array.from(point);
    this.clear(positions, place, 0);
    return [place[0] ?? 0, place[1] ?? 0, place[2] ?? 0];
  }

  /** The opposite: the real position of what is drawn at a point. */
  find(point: Triple, positions: Float64Array): Triple {
    if (this.mode === 'real') return point;
    let best = point;
    let nearest = Infinity;
    for (const hole of this.holes) {
      const center = [0, 1, 2].map((k) => positions[3 * hole + k] ?? 0);
      const offset = point.map((v, k) => v - (center[k] ?? 0));
      const shown = Math.hypot(...offset);
      if (!(shown > 0) || shown >= nearest) continue;
      nearest = shown;
      const factor = gatherToHole(shown, this.real[hole] ?? 0, this.radii[hole] ?? 0) / shown;
      best = offset.map((v, k) => (center[k] ?? 0) + v * factor) as unknown as Triple;
    }
    return best;
  }
}

/**
 * Moves what is drawn at `index` away from a black hole, which is drawn with the second of `radii`
 * and has the first one. Far away nothing changes.
 */
function moveAway(
  centers: Float64Array,
  hole: number,
  [real, seen]: readonly [number, number],
  positions: Float64Array,
  index: number,
  places: Float64Array,
): void {
  const at = 3 * index;
  const x = (positions[at] ?? 0) - (centers[3 * hole] ?? 0);
  const y = (positions[at + 1] ?? 0) - (centers[3 * hole + 1] ?? 0);
  const z = (positions[at + 2] ?? 0) - (centers[3 * hole + 2] ?? 0);
  const more = holeFactor(Math.sqrt(x * x + y * y + z * z), real, seen) - 1;
  if (more === 0) return;
  places[at] = (places[at] ?? 0) + x * more;
  places[at + 1] = (places[at + 1] ?? 0) + y * more;
  places[at + 2] = (places[at + 2] ?? 0) + z * more;
}

/** With which radii a body collides, in some mode. See `BodyTraits`. */
export const traitsOf = (
  law: SizeLaw,
  mode: ScaleMode,
  center: number,
  origin: Origin,
): BodyTraits => ({
  seenScale: mode === 'real' ? 0 : law.scale,
  seenPower: mode === 'real' ? 0 : law.power,
  center,
  origin,
});

/**
 * With which radii the bodies of the original system collide: `count` of them, in the order of the
 * simulation, where the first ones are `bodies` and the others are asteroids. The core uses the
 * visible radii only between bodies that are drawn at their real distance.
 */
export function nativeTraits(
  bodies: readonly KnownBody[],
  count: number,
  mode: ScaleMode,
): readonly BodyTraits[] {
  const laws = sizeLaws(bodies);
  const asteroid = traitsOf(ASTEROID_LAW, mode, 0, 'native');
  return Array.from({ length: count }, (_, i) => {
    const [body, law] = [bodies[i], laws[i]];
    if (!body || !law || body.kind === 'asteroid') return asteroid;
    const center = body.kind === 'moon' ? bodies.findIndex(({ id }) => id === body.parent) + 1 : 0;
    return traitsOf(law, mode, center, 'native');
  });
}
