import data from '../data/solar-system.json';
import visited from '../data/visited-asteroids.json';
import type { BodyMatter, BodyTraits, BodyValues, SystemDescription, Triple } from './messages';
import { GRAVITY } from './core';
import { stateOnOrbit, type OrbitElements } from './orbit';

/** A body of the solar system, with data for the interface. */
export interface KnownBody extends BodyValues {
  readonly id: string;
  readonly name: string;
  readonly kind: 'star' | 'black-hole' | 'planet' | 'dwarf-planet' | 'moon' | 'asteroid';
  /** Identifier of the body that it orbits, or null. A moon can lose its planet. */
  readonly parent: string | null;
  /** The user added it. */
  readonly added?: boolean | undefined;
  /** It is made of what an impact threw. */
  readonly formed?: boolean | undefined;
  /** Identifier of the body whose surface it has, when it is not its own one. */
  readonly look?: string | undefined;
  /** How much larger than usual a black hole is on screen, in cinematic mode. */
  readonly enlarged?: number | undefined;
  /** Number of an asteroid in the official list. */
  readonly number?: number | undefined;
  /** Half the length of each axis in AU. The last one is the axis of rotation. */
  readonly axes: Triple;
  readonly rotation: {
    /** Direction of the north pole, in the ecliptic frame. */
    readonly pole: Triple;
    /** Direction of the prime meridian at the start of the simulation. */
    readonly meridian: Triple;
    /** In radians per day. Negative when it turns against the direction of the north pole. */
    readonly speed: number;
    /** An impact changed it. The meridian is not valid anymore, see `Rotation`. */
    readonly changed?: boolean;
  };
}

/** Date of the initial state, as a Julian day in TDB. */
export const SOLAR_SYSTEM_EPOCH = data.epoch;

/** The Sun, planets, Pluto and main moons on 2026-01-01. The Sun is the first. */
export const solarSystem = data.bodies as unknown as readonly KnownBody[];

/** The same bodies without moons. Each planet keeps its own mass and its own motion. */
export const planetsOnly = solarSystem.filter(({ kind }) => kind !== 'moon');

const KILOMETERS_PER_AU = 149_597_870.7;

/**
 * Asteroids that a spacecraft measured in detail, outside the main belt. They do not attract the
 * others, and the Sun is the first body of `solarSystem`.
 */
export const visitedAsteroids: readonly KnownBody[] = visited.bodies.map((body) => {
  const orbit = body.orbit as unknown as OrbitElements;
  const radius = body.diameterKm.value / 2 / KILOMETERS_PER_AU;
  const { position, velocity } = stateOnOrbit(orbit, GRAVITY * (solarSystem[0]?.mass ?? 1));
  const add = (a: Triple, b: Triple): Triple => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
  return {
    id: body.id,
    name: body.name.replace(/^\d+ /, ''),
    number: Number.parseInt(body.name, 10),
    kind: 'asteroid',
    parent: 'sun',
    mass: body.mass,
    radius,
    axes: [radius, radius, radius],
    position: add(position, solarSystem[0]?.position ?? [0, 0, 0]),
    velocity: add(velocity, solarSystem[0]?.velocity ?? [0, 0, 0]),
    rotation: body.rotation as unknown as KnownBody['rotation'],
  };
});

/** The orbits of `visitedAsteroids`. See `SystemDescription.smallOrbits`. */
export const visitedOrbits = Float64Array.from(
  visited.bodies.flatMap(({ orbit, mass }, i) => [
    ...orbit,
    mass,
    visitedAsteroids[i]?.radius ?? 0,
  ]),
);

export function describeSystem(
  massive: readonly BodyValues[],
  smallOrbits: Float64Array<ArrayBuffer> = new Float64Array(0),
  traits?: readonly BodyTraits[],
  matter?: readonly BodyMatter[],
): SystemDescription {
  return {
    massive: massive.map(({ position, velocity, mass, radius, shape, disk }) => ({
      position,
      velocity,
      mass,
      radius,
      shape,
      disk,
    })),
    smallOrbits,
    smallStep: 1,
    traits,
    matter,
  };
}
