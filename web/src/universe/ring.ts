import { createRandom } from '../random';
import { GRAVITY } from '../sim/core';
import { Belt, type BeltCenter } from '../sim/belt';
import { holeOrbitSpeed } from './body-types';

/** Many asteroids around a black hole. The same values always give the same ones. */
export interface RingSpec {
  readonly count: number;
  readonly seed: number;
  /** Closest and farthest distance, in AU. */
  readonly near: number;
  readonly far: number;
  /** Mean angle between an orbit and the plane of all of them, in radians. */
  readonly tilt: number;
  /** Identifier and mass of the hole. */
  readonly center: string;
  readonly mass: number;
}

/** Smallest and largest diameter in km, and how fast the number falls with it, as in the belt. */
const SMALLEST = 12;
const LARGEST = 420;
const SIZE_POWER = 2.3;
/** Mass of a km³ of rock, in the unit of the files, 1e15 kg. */
const DENSITY = 2.2e-3;
/** Largest difference from the speed of a circular orbit. */
const UNEVEN = 0.012;

/**
 * Creates the asteroids. Their orbits start with the speed that a circular one needs next to a black
 * hole, which is not the one of Newton, so they are written as the ellipses that have that speed.
 */
export function createRing(spec: RingSpec): Belt {
  const { count, seed, near, far, tilt, center, mass } = spec;
  const random = createRandom(seed);
  const values = new Float32Array(count * Belt.VALUES);
  const kinds = new Uint32Array(values.buffer);
  for (let i = 0; i < count; i += 1) {
    // As many in each area of the plane, and a little more of them next to the hole.
    const distance = Math.sqrt(near ** 2 + (far ** 2 - near ** 2) * random() ** 1.25);
    const speed = holeOrbitSpeed(distance, mass) * (1 + UNEVEN * (2 * random() - 1));
    /** Compared with the circular orbit of Newton, squared. */
    const pace = (speed ** 2 * distance) / (GRAVITY * mass);
    const diameter =
      SMALLEST * (1 - random() * (1 - (SMALLEST / LARGEST) ** SIZE_POWER)) ** (-1 / SIZE_POWER);
    const surface = random();
    const kind = surface < 0.55 ? 0 : surface < 0.92 ? 1 : 2;
    values.set(
      [
        distance / (2 - pace),
        Math.abs(1 - pace),
        tilt * Math.sqrt(-2 * Math.log(1 - 0.98 * random())),
        2 * Math.PI * random(),
        2 * Math.PI * random(),
        // At the farthest point when it is slower than a circular orbit.
        pace < 1 ? Math.PI : 0,
        diameter,
        0,
        (Math.PI / 6) * diameter ** 3 * DENSITY,
        [0.055, 0.21, 0.16][kind] ?? 0.1,
        0,
      ],
      i * Belt.VALUES,
    );
    kinds[(i + 1) * Belt.VALUES - 1] = kind;
  }
  const around: BeltCenter = { id: center, mass, position: [0, 0, 0], velocity: [0, 0, 0] };
  return new Belt([values.buffer], count, around, 'Shard');
}
