import about from '../data/asteroids.json';
import { GRAVITY } from './core';
import { ORBIT_VALUES, type Triple } from './messages';
import { stateOnOrbit, type OrbitElements } from './orbit';
import { solarSystem, type KnownBody } from './systems';

/** Asteroids in each file, and in all of them. */
const PART = about.parts[0]?.count ?? 0;
export const LARGEST_BELT = about.parts.reduce((sum, { count }) => sum + count, 0);

const VALUES = about.record.length;
const RECORD_BYTES = 4 * VALUES;
const KILOMETERS_PER_AU = 149_597_870.7;
/** Mass of the Sun, in the unit of the files, 1e15 kg. */
const SUN_MASS = 1.988_41e15;

/** Surface of an asteroid. The numbers are the ones of the files. */
export const SURFACES = about.kinds as unknown as readonly ['carbon', 'stony', 'metal'];
export type Surface = (typeof SURFACES)[number];

/** A value and its origin. `measured` is false when this project estimated it. */
export interface Estimate<T = number> {
  readonly value: T;
  readonly measured: boolean;
}

/** Physical data of an asteroid. The rules of the estimates are in docs/physics.md. */
export interface AsteroidData {
  /** Diameter in km of the sphere with the same volume, and its published error, if there is one. */
  readonly diameter: Estimate & { readonly error: number | null };
  /** In solar masses. */
  readonly mass: Estimate;
  /** Part of the light that it reflects. */
  readonly albedo: Estimate;
  readonly surface: Estimate<Surface>;
  /** Time of a turn in hours, or null when nobody has measured it. */
  readonly period: number | null;
}

/** The body that the asteroids orbit. */
export type BeltCenter = Pick<KnownBody, 'id' | 'mass' | 'position' | 'velocity'>;

/**
 * Asteroids around the first body: the real ones of the main belt, from the brightest one, as in
 * tools/data/asteroids.py, or the invented ones of ring.ts.
 */
export class Belt {
  static readonly VALUES = VALUES;
  readonly count: number;
  /** See `SystemDescription.smallOrbits`. The radius is the real one. */
  readonly orbits: Float64Array<ArrayBuffer>;
  private readonly values: Float32Array[];
  private readonly flags: Uint32Array[];

  private readonly center: BeltCenter | undefined;
  /** Start of their names when they are invented. */
  readonly invented: string | undefined;

  /** `parts` are the contents of the files, in order. */
  constructor(
    parts: readonly ArrayBuffer[],
    count: number,
    center = solarSystem[0] as BeltCenter | undefined,
    invented?: string,
  ) {
    this.center = center;
    this.invented = invented;
    this.values = parts.map((part) => new Float32Array(part));
    this.flags = parts.map((part) => new Uint32Array(part));
    const available = parts.reduce((sum, { byteLength }) => sum + byteLength / RECORD_BYTES, 0);
    this.count = Math.min(count, available);
    this.orbits = new Float64Array(this.count * ORBIT_VALUES);
    for (let i = 0; i < this.count; i += 1) {
      const start = i * ORBIT_VALUES;
      for (let k = 0; k < 6; k += 1) this.orbits[start + k] = this.read(i, k);
      this.orbits[start + 6] = this.read(i, 8) / SUN_MASS;
      this.orbits[start + 7] = this.read(i, 6) / 2 / KILOMETERS_PER_AU;
    }
  }

  data(index: number): AsteroidData {
    const flags = this.flags[Math.floor(index / PART)]?.[(index % PART) * VALUES + 11] ?? 0;
    const bits = about.measuredBits;
    const error = this.read(index, 7);
    const period = this.read(index, 10);
    return {
      diameter: {
        value: this.read(index, 6),
        error: error > 0 ? error : null,
        measured: (flags & bits.diameter) !== 0,
      },
      mass: { value: this.read(index, 8) / SUN_MASS, measured: (flags & bits.mass) !== 0 },
      albedo: { value: this.read(index, 9), measured: (flags & bits.albedo) !== 0 },
      surface: { value: SURFACES[flags & 3] ?? 'carbon', measured: (flags & bits.kind) !== 0 },
      period: period > 0 ? period : null,
    };
  }

  /** An asteroid as a body of the list. `name` has its number and name, as in the files. */
  describe(index: number, name: string): KnownBody {
    const { diameter, mass, period } = this.data(index);
    const radius = diameter.value / 2 / KILOMETERS_PER_AU;
    const start = ORBIT_VALUES * index;
    const orbit = Array.from(this.orbits.subarray(start, start + 6)) as unknown as OrbitElements;
    const { center } = this;
    const { position, velocity } = stateOnOrbit(orbit, GRAVITY * (center?.mass ?? 1));
    const add = (a: Triple, b: Triple = [0, 0, 0]): Triple => [
      a[0] + b[0],
      a[1] + b[1],
      a[2] + b[2],
    ];
    const [, number, title] = /^(\d+) (.*)$/.exec(name) ?? [];
    return {
      id: `asteroid-${number ?? name}`,
      name: title ?? name,
      number: number === undefined ? undefined : Number(number),
      kind: 'asteroid',
      parent: center?.id ?? null,
      mass: mass.value,
      radius,
      axes: [radius, radius, radius],
      position: add(position, center?.position),
      velocity: add(velocity, center?.velocity),
      // Its poles are not in the data.
      rotation: {
        pole: [0, 0, 1],
        meridian: [1, 0, 0],
        speed: period ? (48 * Math.PI) / period : 0,
      },
    };
  }

  /** Number and name of each asteroid, as in the files. */
  names(): Promise<readonly string[]> {
    if (this.invented === undefined) return loadNames(this.count);
    return Promise.resolve(
      Array.from({ length: this.count }, (_, i) => `${i + 1} ${this.invented} ${i + 1}`),
    );
  }

  private read(index: number, field: number): number {
    return this.values[Math.floor(index / PART)]?.[(index % PART) * VALUES + field] ?? NaN;
  }
}

async function download(name: string): Promise<Response> {
  const response = await fetch(`./belt/${name}`).catch(() => null);
  if (!response?.ok) throw new Error('The orbits of the asteroids could not be downloaded');
  return response;
}

const parts = (count: number) =>
  Array.from({ length: Math.ceil(Math.min(count, LARGEST_BELT) / PART) }, (_, i) => i + 1);

/** The first asteroids of the belt. A smaller belt is the start of a larger one. */
export async function loadBelt(count: number): Promise<Belt> {
  const files = parts(count).map(async (part) =>
    (await download(`asteroids-${part}.bin`)).arrayBuffer(),
  );
  return new Belt(await Promise.all(files), count);
}

/** Number and name of each asteroid, such as "4 Vesta", in the order of the belt. */
export async function loadNames(count: number): Promise<readonly string[]> {
  const files = parts(count).map(async (part) => (await download(`names-${part}.txt`)).text());
  return (await Promise.all(files)).join('').trimEnd().split('\n').slice(0, count);
}
