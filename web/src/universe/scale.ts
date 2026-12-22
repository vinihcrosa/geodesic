import { horizonRadius } from '../sim/core';
import type { BodyTraits, Origin } from '../sim/messages';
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
  { kind, added }: Pick<KnownBody, 'kind' | 'added'>,
  planet?: { readonly real: number; readonly seen: number },
): SizeLaw {
  if (kind === 'star') {
    return added
      ? { scale: STAR_SCALE * SUN_RADIUS ** (1 - ADDED_STAR_POWER), power: ADDED_STAR_POWER }
      : { scale: STAR_SCALE, power: 1 };
  }
  if (kind === 'asteroid') return ASTEROID_LAW;
  if (kind === 'black-hole') return HOLE_LAW;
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
  }

  /**
   * Factor from a real distance between a moon and its planet, in AU, to the visible one. The
   * direction never changes. For other bodies it is 1.
   */
  spread(index: number, distance: number): number {
    const planet = this.planets[index] ?? -1;
    return planet < 0 ? 1 : this.spreadAround(planet, distance);
  }

  /** The same for any moon of a planet, at some distance from it. */
  spreadAround(planet: number, distance: number): number {
    if (this.mode === 'real') return 1;
    return spreadFactor(distance, this.real[planet] ?? 0, this.radii[planet] ?? 0);
  }

  /** Writes the visible places of the bodies, from their positions in the simulation. */
  place(positions: Float64Array, places: Float64Array): void {
    places.set(positions);
    if (this.mode === 'real') return;
    for (let i = 0; i < this.planets.length; i += 1) {
      const planet = this.planets[i] ?? -1;
      if (planet < 0) continue;
      const center = { index: planet, positions, places };
      placeAround(center, [this.real[planet] ?? 0, this.radii[planet] ?? 0], i, positions, places);
    }
  }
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
