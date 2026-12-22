/** A state of the simulation, stored in a buffer that is used again later. */
export interface TimedState {
  /** Simulated time in days. */
  readonly time: number;
  /** Time spent in physics to reach this state, in milliseconds. */
  readonly physicsTime: number;
  readonly buffer: ArrayBuffer;
  readonly positions: Float64Array;
}

/**
 * Chooses the two states around the time on screen and recycles old ones.
 *
 * A fixed set of buffers circulates between this class and the worker. When the worker is late,
 * the time on screen waits for it: speed is reduced instead of accuracy.
 */
export class Timeline {
  /** Simulated time on screen, in days. */
  time = 0;
  /** Physics time of the states that started to be used in the last frame, or null. */
  physicsTime: number | null = null;
  private previous: TimedState | null = null;
  private current: TimedState | null = null;
  private readonly ready: TimedState[] = [];

  /** Called with each buffer that can receive a new state. */
  private readonly recycle: (buffer: ArrayBuffer) => void;

  constructor(recycle: (buffer: ArrayBuffer) => void) {
    this.recycle = recycle;
  }

  add(state: TimedState): void {
    this.ready.push(state);
  }

  /** Moves the time on screen forward by at most the given number of days. */
  advance(days: number): void {
    this.physicsTime = null;
    const wanted = this.time + days;
    while (!this.current || !this.previous || this.current.time < wanted) {
      const next = this.ready.shift();
      if (!next) break;
      if (this.previous) this.recycle(this.previous.buffer);
      this.previous = this.current;
      this.current = next;
      this.physicsTime = (this.physicsTime ?? 0) + next.physicsTime;
    }
    if (!this.previous || !this.current) return;
    this.time = Math.min(Math.max(wanted, this.previous.time), this.current.time);
  }

  /** The states around the time on screen, and the position between them from 0 to 1. */
  view(): { from: Float64Array; to: Float64Array; fraction: number } | null {
    if (!this.previous || !this.current) return null;
    const span = this.current.time - this.previous.time;
    return {
      from: this.previous.positions,
      to: this.current.positions,
      fraction: span > 0 ? (this.time - this.previous.time) / span : 1,
    };
  }
}
