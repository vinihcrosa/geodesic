import type { BodyList, ClockReading, Collision, DiskReading, Triple } from './messages';

/** A state of the simulation, stored in a buffer that is used again later. */
export interface TimedState {
  readonly epoch: number;
  readonly serial: number;
  readonly bodies: BodyList;
  /** Simulated time in days. */
  readonly time: number;
  /** Real seconds that pass on screen until this state, from the previous one. */
  readonly duration: number;
  /** Time spent in physics to reach this state, in milliseconds. */
  readonly physicsTime: number;
  readonly energy: number;
  readonly momentum: Triple;
  readonly angularMomentum: Triple;
  /** Bits of `WARNINGS`. */
  readonly warnings: number;
  readonly collisions: readonly Collision[];
  readonly clocks: readonly ClockReading[];
  readonly disks: readonly DiskReading[];
  readonly buffer: ArrayBuffer;
  /** Positions and velocities, see `StateMessage.buffer`. */
  readonly values: Float64Array;
}

/** The states around the moment on screen, and the position between them from 0 to 1. */
export interface TimelineView {
  readonly from: TimedState;
  readonly to: TimedState;
  readonly fraction: number;
}

/**
 * Chooses the two states around the moment on screen and recycles old ones.
 *
 * It measures real time: each state says for how long it is on screen. When the physics advances
 * less than requested, states are closer to each other in simulated time and the motion becomes
 * slower, but it stays smooth. When there is no new state, the screen waits.
 */
export class Timeline {
  /** Physics time of the states that started to be used in the last frame, or null. */
  physicsTime: number | null = null;
  /** Impacts of the states that started to be used in the last frame. */
  collisions: Collision[] = [];
  private previous: TimedState | null = null;
  private current: TimedState | null = null;
  private elapsed = 0;
  private readonly ready: TimedState[] = [];

  /** Called with each buffer that can receive a new state. */
  private readonly recycle: (buffer: ArrayBuffer) => void;

  /** The time before the first state arrives. */
  private readonly start: number;

  constructor(recycle: (buffer: ArrayBuffer) => void, start = 0) {
    this.recycle = recycle;
    this.start = start;
  }

  add(state: TimedState): void {
    this.ready.push(state);
  }

  /**
   * Moves the moment on screen forward by at most the given number of real seconds. It stops at
   * the first state whose simulated time reaches `end`.
   */
  advance(seconds: number, end = Infinity): void {
    this.physicsTime = null;
    this.collisions = [];
    let left = seconds;
    for (;;) {
      const remaining = this.current ? this.current.duration - this.elapsed : 0;
      if (this.current && left < remaining) {
        this.elapsed += left;
        return;
      }
      // Without time to spend, only a change in the bodies can replace the state on screen.
      const next = this.ready[0];
      const wait = this.current && (left === 0 || this.current.time >= end);
      if (!next || (wait && next.duration > 0)) {
        this.elapsed += remaining;
        return;
      }
      left -= remaining;
      this.ready.shift();
      if (this.previous) this.recycle(this.previous.buffer);
      this.previous = this.current;
      this.current = next;
      this.elapsed = 0;
      this.physicsTime = (this.physicsTime ?? 0) + next.physicsTime;
      this.collisions.push(...next.collisions);
    }
  }

  /** Forgets the states that are not on screen yet. */
  discard(): void {
    for (const { buffer } of this.ready.splice(0)) this.recycle(buffer);
  }

  /** The last state that is on screen, or null before the first one. */
  get latest(): TimedState | null {
    return this.current;
  }

  /** Real seconds of motion that are ready to be shown. */
  get buffered(): number {
    const onScreen = this.current ? this.current.duration - this.elapsed : 0;
    return this.ready.reduce((sum, { duration }) => sum + duration, onScreen);
  }

  view(): TimelineView | null {
    const to = this.current;
    if (!to) return null;
    // After a change made by the user, both states have the same time. The last one is shown.
    const comparable = this.previous && to.duration > 0;
    return {
      from: comparable && this.previous ? this.previous : to,
      to,
      fraction: comparable ? this.elapsed / to.duration : 1,
    };
  }

  /** Simulated time on screen, in days. */
  get time(): number {
    const view = this.view();
    return view ? view.from.time + (view.to.time - view.from.time) * view.fraction : this.start;
  }
}
