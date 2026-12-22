import type { KnownBody } from '../sim/systems';
import { materialOf } from './matter';

/** Fastest visible turn, in radians per second. Faster ones would look like flicker. */
const FASTEST = 1.6;
/** Seconds that a body needs to return to its real orientation after time slows down. */
const RETURN_TIME = 0.6;
/** Fastest turn back, in radians per second. Something that happens on the ground stays visible. */
const RETURN_SPEED = 0.3;

/** How a body turns: its axes at one moment, and the axis and speed since then. */
interface Turning {
  readonly rotation: KnownBody['rotation'];
  readonly base: ArrayLike<number>;
  readonly since: number;
}

/** The turn of a body that is not the one of the real data anymore, in a saved scene. */
export interface SavedTurn {
  readonly slot: number;
  readonly rotation: Pick<KnownBody['rotation'], 'pole' | 'meridian' | 'speed'>;
  readonly base: readonly number[];
  readonly since: number;
  readonly offset: number;
}

/**
 * Orientation of each body. Planets turn around the real axis at the real speed, from their real
 * orientation at the start. Moons always show the same side to their planet, like the real ones,
 * without the small oscillations around that position. An impact can change the axis and the speed:
 * the body continues from the orientation that it had.
 */
export class Rotation {
  /** For each body, the prime meridian (x), the east (y) and the north pole (z), as unit vectors. */
  readonly axes: Float64Array;
  private readonly bodies: readonly KnownBody[];
  private readonly planets: Int32Array;
  /** Difference between the visible and the real turn of each body, in radians. */
  private readonly offsets: Float64Array;
  private readonly turnings: (Turning | null)[];
  /** The bodies that showed one side to their planet in the last frame. */
  private readonly faced: Uint8Array;
  private lastDays: number | null = null;

  /** `planets` has the index of the planet of each moon, or -1. Both lists can change later. */
  constructor(bodies: readonly KnownBody[], planets: Int32Array = planetsOf(bodies)) {
    this.bodies = bodies;
    this.axes = new Float64Array(9 * bodies.length);
    this.offsets = new Float64Array(bodies.length);
    this.turnings = bodies.map(() => null);
    this.faced = new Uint8Array(bodies.length);
    this.planets = planets;
  }

  save(): SavedTurn[] {
    return this.turnings.flatMap((turning, slot) => {
      const offset = this.offsets[slot] ?? 0;
      if (!turning || (turning.since === 0 && offset === 0)) return [];
      const { rotation, base, since } = turning;
      const { pole, meridian, speed } = rotation;
      return [{ slot, rotation: { pole, meridian, speed }, base: Array.from(base), since, offset }];
    });
  }

  restore(turns: readonly SavedTurn[]): void {
    for (const { slot, rotation, base, since, offset } of turns) {
      this.turnings[slot] = { rotation, base, since };
      this.offsets[slot] = offset;
    }
  }

  /** Another body has this place now. */
  reset(index: number): void {
    this.offsets[index] = 0;
    this.turnings[index] = null;
    this.faced[index] = 0;
  }

  /** `days` is the time since the start of the simulation and `seconds` the real time that passed. */
  update(days: number, seconds: number, positions: Float64Array): void {
    const passed = days - (this.lastDays ?? days);
    this.lastDays = days;
    this.bodies.forEach((body, i) => {
      const { pole, speed } = body.rotation;
      const planet = this.planets[i] ?? -1;
      if (planet >= 0) {
        this.face(
          i,
          pole,
          [0, 1, 2].map((k) => (positions[3 * planet + k] ?? 0) - (positions[3 * i + k] ?? 0)),
        );
        this.faced[i] = 1;
        this.turnings[i] = null;
        return;
      }
      const { base, since } = this.follow(i, body, days - passed);
      const turn = speed * passed;
      const allowed = FASTEST * seconds;
      let offset = this.offsets[i] ?? 0;
      if (Math.abs(turn) > allowed) {
        offset = (offset + Math.sign(turn) * allowed - turn) % (2 * Math.PI);
      } else if (offset !== 0) {
        // By the shortest way.
        offset -= 2 * Math.PI * Math.round(offset / (2 * Math.PI));
        const step = Math.abs(offset) * (1 - Math.exp(-seconds / RETURN_TIME));
        offset -= Math.sign(offset) * Math.min(step, RETURN_SPEED * seconds);
        if (Math.abs(offset) < 1e-6) offset = 0;
      }
      this.offsets[i] = offset;
      const angle = ((speed * (days - since)) % (2 * Math.PI)) + offset;
      const [c, s] = [Math.cos(angle), Math.sin(angle)];
      for (let axis = 0; axis < 9; axis += 3) {
        const v = [base[axis] ?? 0, base[axis + 1] ?? 0, base[axis + 2] ?? 0];
        const aside = cross(pole, v);
        const along = v.reduce((sum, value, k) => sum + value * (pole[k] ?? 0), 0) * (1 - c);
        for (let k = 0; k < 3; k += 1) {
          this.axes[9 * i + axis + k] =
            (v[k] ?? 0) * c + (aside[k] ?? 0) * s + (pole[k] ?? 0) * along;
        }
      }
    });
  }

  /**
   * The turn of a body, which starts again from its orientation when an impact changed it. `days` is
   * the time of the last frame.
   */
  private follow(index: number, body: KnownBody, days: number): Turning {
    const { rotation } = body;
    const known = this.turnings[index];
    if (known) {
      const { pole, speed } = known.rotation;
      if (speed === rotation.speed && pole.every((v, k) => v === rotation.pole[k])) return known;
    }
    const free = this.faced[index] === 1;
    this.faced[index] = 0;
    this.offsets[index] = 0;
    const turning =
      free || (known && rotation.changed)
        ? { rotation, base: this.axes.slice(9 * index, 9 * index + 9), since: days }
        : { rotation, base: axesOf(rotation.pole, rotation.meridian), since: 0 };
    // Gas is flat along its axis, and so are the rings around it. Rock keeps its shape.
    if (turning.since > 0 && materialOf(body) === 'gas') {
      const along = rotation.pole.reduce((sum, v, k) => sum + v * (turning.base[k] ?? 0), 0);
      const flat = rotation.pole.map((v, k) => (turning.base[k] ?? 0) - along * v);
      const size = Math.hypot(...flat);
      if (size > 1e-6)
        turning.base = axesOf(
          rotation.pole,
          flat.map((v) => v / size),
        );
    }
    this.turnings[index] = turning;
    return turning;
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
    this.axes.set(axesOf(pole, meridian), 9 * index);
  }
}

const axesOf = (pole: ArrayLike<number>, meridian: ArrayLike<number>): Float64Array =>
  Float64Array.of(
    ...Array.from({ length: 3 }, (_, k) => meridian[k] ?? 0),
    ...cross(pole, meridian),
    ...Array.from({ length: 3 }, (_, k) => pole[k] ?? 0),
  );

const planetsOf = (bodies: readonly KnownBody[]) =>
  Int32Array.from(bodies, ({ kind, parent }) =>
    kind === 'moon' ? bodies.findIndex(({ id }) => id === parent) : -1,
  );

function cross(a: ArrayLike<number>, b: ArrayLike<number>): [number, number, number] {
  const [ax, ay, az] = [a[0] ?? 0, a[1] ?? 0, a[2] ?? 0];
  const [bx, by, bz] = [b[0] ?? 0, b[1] ?? 0, b[2] ?? 0];
  return [ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx];
}
