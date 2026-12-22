import type { KnownBody } from '../sim/systems';

/** Fastest visible turn, in radians per second. Faster ones would look like flicker. */
const FASTEST = 1.6;
/** Seconds that a body needs to return to its real orientation after time slows down. */
const RETURN_TIME = 0.6;

/**
 * Orientation of each body. Planets turn around the real axis at the real speed, from their real
 * orientation at the start. Moons always show the same side to their planet, like the real ones,
 * without the small oscillations around that position.
 */
export class Rotation {
  /** For each body, the prime meridian (x), the east (y) and the north pole (z), as unit vectors. */
  readonly axes: Float64Array;
  private readonly bodies: readonly KnownBody[];
  private readonly planets: Int32Array;
  /** Difference between the visible and the real turn of each body, in radians. */
  private readonly offsets: Float64Array;
  private lastDays: number | null = null;

  /** `planets` has the index of the planet of each moon, or -1. Both lists can change later. */
  constructor(bodies: readonly KnownBody[], planets: Int32Array = planetsOf(bodies)) {
    this.bodies = bodies;
    this.axes = new Float64Array(9 * bodies.length);
    this.offsets = new Float64Array(bodies.length);
    this.planets = planets;
  }

  /** Another body has this place now. */
  reset(index: number): void {
    this.offsets[index] = 0;
  }

  /** `days` is the time since the start of the simulation and `seconds` the real time that passed. */
  update(days: number, seconds: number, positions: Float64Array): void {
    const passed = days - (this.lastDays ?? days);
    this.lastDays = days;
    this.bodies.forEach(({ rotation }, i) => {
      const { pole, meridian, speed } = rotation;
      const planet = this.planets[i] ?? -1;
      if (planet >= 0) {
        this.face(
          i,
          pole,
          [0, 1, 2].map((k) => (positions[3 * planet + k] ?? 0) - (positions[3 * i + k] ?? 0)),
        );
        return;
      }
      const turn = speed * passed;
      const allowed = FASTEST * seconds;
      let offset = this.offsets[i] ?? 0;
      if (Math.abs(turn) > allowed) {
        offset = (offset + Math.sign(turn) * allowed - turn) % (2 * Math.PI);
      } else if (offset !== 0) {
        // By the shortest way.
        offset -= 2 * Math.PI * Math.round(offset / (2 * Math.PI));
        offset *= Math.exp(-seconds / RETURN_TIME);
        if (Math.abs(offset) < 1e-6) offset = 0;
      }
      this.offsets[i] = offset;
      const angle = ((speed * days) % (2 * Math.PI)) + offset;
      const [c, s] = [Math.cos(angle), Math.sin(angle)];
      const east = cross(pole, meridian);
      this.set(
        i,
        pole,
        meridian.map((v, k) => v * c + (east[k] ?? 0) * s),
      );
    });
  }

  /** Turns a body around its pole so that the prime meridian looks at a direction. */
  private face(index: number, pole: ArrayLike<number>, direction: readonly number[]): void {
    const along = direction.reduce((sum, v, k) => sum + v * (pole[k] ?? 0), 0);
    const flat = direction.map((v, k) => v - along * (pole[k] ?? 0));
    const size = Math.hypot(...flat);
    if (size > 0)
      this.set(
        index,
        pole,
        flat.map((v) => v / size),
      );
  }

  private set(index: number, pole: ArrayLike<number>, meridian: ArrayLike<number>): void {
    const east = cross(pole, meridian);
    for (let k = 0; k < 3; k += 1) {
      this.axes[9 * index + k] = meridian[k] ?? 0;
      this.axes[9 * index + 3 + k] = east[k] ?? 0;
      this.axes[9 * index + 6 + k] = pole[k] ?? 0;
    }
  }
}

const planetsOf = (bodies: readonly KnownBody[]) =>
  Int32Array.from(bodies, ({ kind, parent }) =>
    kind === 'moon' ? bodies.findIndex(({ id }) => id === parent) : -1,
  );

function cross(a: ArrayLike<number>, b: ArrayLike<number>): [number, number, number] {
  const [ax, ay, az] = [a[0] ?? 0, a[1] ?? 0, a[2] ?? 0];
  const [bx, by, bz] = [b[0] ?? 0, b[1] ?? 0, b[2] ?? 0];
  return [ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx];
}
