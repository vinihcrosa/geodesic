import data from '../data/solar-system.json';
import { createRandom } from '../random';
import { ORBIT_VALUES, type BodyValues, type SystemDescription } from './messages';

/** A body of the solar system, with data for the interface. */
export interface KnownBody extends BodyValues {
  readonly id: string;
  readonly name: string;
  readonly kind: 'star' | 'planet' | 'dwarf-planet' | 'moon';
  readonly parent: string | null;
}

/** Date of the initial state, as a Julian day in TDB. */
export const SOLAR_SYSTEM_EPOCH = data.epoch;

/** The Sun, planets, Pluto and main moons on 2026-01-01. The Sun is the first. */
export const solarSystem = data.bodies as unknown as readonly KnownBody[];

/** The same bodies without moons. Each planet keeps its own mass and its own motion. */
export const planetsOnly = solarSystem.filter(({ kind }) => kind !== 'moon');

/** Real belts have few bodies in these resonances with Jupiter (the Kirkwood gaps). */
const GAPS = [
  { center: 2.501, width: 0.022 },
  { center: 2.825, width: 0.018 },
  { center: 2.958, width: 0.012 },
  { center: 3.278, width: 0.03 },
];

/** Random asteroids between 2.1 and 3.3 AU. Phase 3 replaces them with real orbits. */
export function createBelt(count: number, seed: number): Float64Array<ArrayBuffer> {
  const random = createRandom(seed);
  const rayleigh = (sigma: number) => sigma * Math.sqrt(-2 * Math.log(1 - random()));
  const turn = 2 * Math.PI;
  const degree = Math.PI / 180;
  const orbits = new Float64Array(count * ORBIT_VALUES);
  for (let i = 0; i < count; i += 1) {
    let axis: number;
    do {
      axis = 2.1 + 1.2 * random();
    } while (GAPS.some(({ center, width }) => Math.abs(axis - center) < width));
    orbits.set(
      [
        axis,
        Math.min(rayleigh(0.09), 0.3),
        Math.min(rayleigh(5), 30) * degree,
        turn * random(),
        turn * random(),
        turn * random(),
      ],
      i * ORBIT_VALUES,
    );
  }
  return orbits;
}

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
