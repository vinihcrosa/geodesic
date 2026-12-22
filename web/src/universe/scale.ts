import type { BodyTraits } from '../sim/messages';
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

/** Visible radius of an asteroid, from the real one. Both are in AU. */
export const asteroidRadius = (radius: number, mode: ScaleMode): number =>
  mode === 'real' ? radius : CERES_SIZE * (radius / CERES_RADIUS) ** ASTEROID_POWER;

/** Visible radius of each body in AU. Planets must come before their moons. */
export function visibleRadii(bodies: readonly KnownBody[], mode: ScaleMode): Float64Array {
  const radii = new Float64Array(bodies.length);
  bodies.forEach(({ kind, radius, parent }, i) => {
    if (mode === 'real') {
      radii[i] = radius;
    } else if (kind === 'star') {
      radii[i] = radius * STAR_SCALE;
    } else if (kind === 'moon') {
      const p = bodies.findIndex(({ id }) => id === parent);
      radii[i] = (radii[p] ?? 0) * (radius / (bodies[p]?.radius ?? 1)) ** MOON_POWER;
    } else if (kind === 'asteroid') {
      radii[i] = asteroidRadius(radius, mode);
    } else {
      radii[i] = EARTH_SIZE * (radius / EARTH_RADIUS) ** PLANET_POWER;
    }
  });
  return radii;
}

/** Visible distance between a moon and its planet. Both are measured in radii of the planet. */
export function spreadDistance(distance: number): number {
  return distance <= NEAR ? distance : NEAR * (distance / NEAR) ** DISTANCE_POWER;
}

/** Relation between the places of the bodies in the simulation and on screen. */
export class Scale {
  readonly mode: ScaleMode;
  readonly radii: Float64Array;
  private readonly bodies: readonly KnownBody[];
  /** Index of the planet of each moon, or -1. It is the planet at the start of the simulation. */
  private readonly planets: Int32Array;

  constructor(bodies: readonly KnownBody[], mode: ScaleMode) {
    this.mode = mode;
    this.bodies = bodies;
    this.radii = visibleRadii(bodies, mode);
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
    const real = this.bodies[planet]?.radius ?? 0;
    if (planet < 0 || this.mode === 'real' || !(distance > 0)) return 1;
    return (spreadDistance(distance / real) * (this.radii[planet] ?? 0)) / distance;
  }

  /** Writes the visible places of the bodies, from their positions in the simulation. */
  place(positions: Float64Array, places: Float64Array): void {
    places.set(positions);
    if (this.mode === 'real') return;
    for (let i = 0; i < this.planets.length; i += 1) {
      const p = this.planets[i] ?? -1;
      if (p < 0) continue;
      const x = (positions[3 * i] ?? 0) - (positions[3 * p] ?? 0);
      const y = (positions[3 * i + 1] ?? 0) - (positions[3 * p + 1] ?? 0);
      const z = (positions[3 * i + 2] ?? 0) - (positions[3 * p + 2] ?? 0);
      const factor = this.spread(i, Math.hypot(x, y, z));
      places[3 * i] = (positions[3 * p] ?? 0) + x * factor;
      places[3 * i + 1] = (positions[3 * p + 1] ?? 0) + y * factor;
      places[3 * i + 2] = (positions[3 * p + 2] ?? 0) + z * factor;
    }
  }
}

/** How much the visible radius of each kind of body changes with the real one. */
const POWERS: Record<KnownBody['kind'], number> = {
  star: 1,
  planet: PLANET_POWER,
  'dwarf-planet': PLANET_POWER,
  moon: MOON_POWER,
  asteroid: ASTEROID_POWER,
};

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
  const radii = visibleRadii(bodies, mode);
  const describe = (kind: KnownBody['kind'], scale: number, center: number): BodyTraits => ({
    seenScale: mode === 'real' ? 0 : scale,
    seenPower: mode === 'real' ? 0 : POWERS[kind],
    center,
    native: true,
  });
  const asteroid = describe('asteroid', asteroidRadius(1, mode), 0);
  return Array.from({ length: count }, (_, i) => {
    const body = bodies[i];
    if (!body || body.kind === 'asteroid') return asteroid;
    const center = body.kind === 'moon' ? bodies.findIndex(({ id }) => id === body.parent) + 1 : 0;
    return describe(body.kind, (radii[i] ?? 0) / body.radius ** POWERS[body.kind], center);
  });
}
