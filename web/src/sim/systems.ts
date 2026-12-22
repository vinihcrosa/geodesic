import data from '../data/solar-system.json';
import type { BodyValues, SystemDescription, Triple } from './messages';

/** A body of the solar system, with data for the interface. */
export interface KnownBody extends BodyValues {
  readonly id: string;
  readonly name: string;
  readonly kind: 'star' | 'planet' | 'dwarf-planet' | 'moon';
  readonly parent: string | null;
  /** Half the length of each axis in AU. The last one is the axis of rotation. */
  readonly axes: Triple;
  readonly rotation: {
    /** Direction of the north pole, in the ecliptic frame. */
    readonly pole: Triple;
    /** Direction of the prime meridian at the start of the simulation. */
    readonly meridian: Triple;
    /** In radians per day. Negative when it turns against the direction of the north pole. */
    readonly speed: number;
  };
}

/** Date of the initial state, as a Julian day in TDB. */
export const SOLAR_SYSTEM_EPOCH = data.epoch;

/** The Sun, planets, Pluto and main moons on 2026-01-01. The Sun is the first. */
export const solarSystem = data.bodies as unknown as readonly KnownBody[];

/** The same bodies without moons. Each planet keeps its own mass and its own motion. */
export const planetsOnly = solarSystem.filter(({ kind }) => kind !== 'moon');

export function describeSystem(
  massive: readonly BodyValues[],
  smallOrbits: Float64Array<ArrayBuffer> = new Float64Array(0),
): SystemDescription {
  return {
    massive: massive.map(({ position, velocity, mass, radius, shape }) => ({
      position,
      velocity,
      mass,
      radius,
      shape,
    })),
    smallOrbits,
    smallStep: 1,
  };
}
