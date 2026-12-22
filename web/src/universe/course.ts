import type { World } from './world';

/** The pace and the camera of a small world at some moment. Between two of them, both change slowly. */
export interface Moment {
  /** Of the simulation, in days. */
  readonly time: number;
  /** Simulated days for each second. */
  readonly speed: number;
  /** Of the camera, in AU. */
  readonly distance: number;
}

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
      else navigator.approach(wanted.distance);
    }
  }
}
