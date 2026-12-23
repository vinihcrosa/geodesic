import type { World } from './world';

/** The pace and the camera of a small world at some moment. Between two of them, both change slowly. */
export interface Moment {
  /** Of the simulation, in days. */
  readonly time: number;
  /** Simulated days for each second. */
  readonly speed: number;
  /** Of the camera, in AU. */
  readonly distance: number;
  /** Of the camera, in degrees. Without them, the user can turn it. */
  readonly azimuth?: number;
  readonly elevation?: number;
}

const DEGREE = Math.PI / 180;
/** A pace that differs less than this, as a logarithm, stays: each change interrupts the physics. */
const SAME_PACE = 0.12;

/** The pace and the distance at a time. Each one changes by equal factors in equal times. */
export function momentAt(course: readonly Moment[], time: number): Omit<Moment, 'time'> {
  const after = course.findIndex((moment) => moment.time > time);
  const next = course[after] ?? course.at(-1);
  const last = course[after < 0 ? course.length - 1 : Math.max(after - 1, 0)];
  if (!next || !last) throw new Error('A course needs at least one moment');
  const length = next.time - last.time;
  const part = length > 0 ? Math.max((time - last.time) / length, 0) : 1;
  const between = (a: number, b: number) => a * (b / a) ** part;
  return {
    speed: between(last.speed, next.speed),
    distance: between(last.distance, next.distance),
  };
}

/**
 * A value between the ones of some moments, without corners. It never goes past the values around
 * it: the slopes are the harmonic means of Fritsch and Carlson (1980), and zero at both ends.
 */
export function smoothBetween(
  times: readonly number[],
  values: readonly number[],
  time: number,
): number {
  const last = times.length - 1;
  const at = (k: number) => [times[k] ?? 0, values[k] ?? 0] as const;
  if (time <= at(0)[0]) return at(0)[1];
  if (time >= at(last)[0]) return at(last)[1];
  const k = times.findIndex((moment) => moment > time) - 1;
  const rise = (i: number) => (at(i + 1)[1] - at(i)[1]) / (at(i + 1)[0] - at(i)[0]);
  const slope = (i: number) => {
    if (i === 0 || i === last) return 0;
    const [a, b] = [rise(i - 1), rise(i)];
    return a * b > 0 ? (2 * a * b) / (a + b) : 0;
  };
  const [[from, start], [to, end]] = [at(k), at(k + 1)];
  const length = to - from;
  const t = (time - from) / length;
  const s = 1 - t;
  return (
    s * s * (1 + 2 * t) * start +
    t * t * (1 + 2 * s) * end +
    s * s * t * length * slope(k) -
    t * t * s * length * slope(k + 1)
  );
}

/** The direction of the camera at a time, in degrees, when every moment has one. */
export function directionAt(
  course: readonly Moment[],
  time: number,
): { azimuth: number; elevation: number } | null {
  const times = course.map((moment) => moment.time);
  const [azimuths, elevations] = [
    course.flatMap(({ azimuth }) => azimuth ?? []),
    course.flatMap(({ elevation }) => elevation ?? []),
  ];
  if (azimuths.length < times.length || elevations.length < times.length) return null;
  return {
    azimuth: smoothBetween(times, azimuths, time),
    elevation: smoothBetween(times, elevations, time),
  };
}

/**
 * Takes a small world through things that last from seconds to hours. The user can take the pace or
 * the camera at any moment, and then it is theirs until the end.
 */
export class Course {
  private readonly moments: readonly Moment[];
  private readonly start: number;
  /** What was set last, or null when the user decides. */
  private speed: number | null = null;
  private commands: number | null = null;
  private started = false;

  /** `start` is the time of the simulation from which the moments are measured. */
  constructor(moments: readonly Moment[], start = 0) {
    this.moments = moments;
    this.start = start;
  }

  /** The camera belongs to the user. */
  get finished(): boolean {
    return this.started && this.commands === null;
  }

  update({ simulation, clock, navigator, state }: World): void {
    if (!state) return;
    if (!this.started) {
      this.started = true;
      this.speed = simulation.speed;
      this.commands = navigator.commands;
    }
    const wanted = momentAt(this.moments, simulation.timeline.time - this.start);
    if (this.speed !== null) {
      if (simulation.speed !== this.speed) this.speed = null;
      else if (Math.abs(Math.log(wanted.speed / this.speed)) > SAME_PACE) {
        clock.setSpeed(wanted.speed);
        this.speed = simulation.speed;
      }
    }
    if (this.commands !== null) {
      if (navigator.commands !== this.commands || navigator.travelling) this.commands = null;
      else {
        const { moments } = this;
        const now = simulation.timeline.time - this.start;
        const direction = directionAt(moments, now);
        if (direction) {
          const distances = moments.map(({ distance }) => Math.log(distance));
          const times = moments.map((moment) => moment.time);
          navigator.guide({
            azimuth: direction.azimuth * DEGREE,
            elevation: direction.elevation * DEGREE,
            distance: Math.exp(smoothBetween(times, distances, now)),
          });
          // An introduction ends, and the camera is free.
          if (now >= (times.at(-1) ?? 0)) this.commands = null;
        } else navigator.approach(wanted.distance);
      }
    }
  }
}
