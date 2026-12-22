import type { SimulationClient } from './client';

const HOUR = 1 / 24;
const MINUTE = HOUR / 60;
const SECOND = MINUTE / 60;
const YEAR = 365.25;

/** Speeds offered to the user, in simulated days for each second. */
export const SPEEDS: readonly number[] = [
  SECOND,
  MINUTE,
  10 * MINUTE,
  HOUR,
  6 * HOUR,
  1,
  4,
  10,
  30,
  100,
  YEAR,
  10 * YEAR,
  100 * YEAR,
];

/** The achieved speed is measured during this time, in seconds. */
const MEASURED_SECONDS = 0.5;

/** What the interface shows about time. */
export interface ClockState {
  readonly paused: boolean;
  /** Julian day on screen. */
  readonly date: number;
  /** Requested speed, in simulated days for each second. */
  readonly speed: number;
  /** Measured speed, or null when there is no recent measurement. */
  readonly achieved: number | null;
}

/** Controls the passage of simulated time on screen. */
export class SimulationClock {
  /** Simulated and real time since the start, without pauses. For reports. */
  readonly total = { days: 0, wantedDays: 0 };
  private client: SimulationClient;
  /** Julian day of the start of the simulation. */
  private readonly epoch: number;
  /**
   * Time in days after which the screen stops at the next state: infinite while time runs and
   * minus infinite in a pause.
   */
  private end = Infinity;
  private achieved: number | null = null;
  private measured = { days: 0, seconds: 0 };
  /** Time ran until an undo stopped it, and the user did not choose the pause. */
  private held = false;

  constructor(client: SimulationClient, epoch: number) {
    this.client = client;
    this.epoch = epoch;
  }

  /** Continues with another simulation, which starts from its own beginning. */
  attach(client: SimulationClient): void {
    this.client = client;
    this.end = this.paused ? -Infinity : Infinity;
    this.forgetMeasurement();
  }

  get state(): ClockState {
    const { paused, achieved } = this;
    const { speed, timeline } = this.client;
    return { paused, date: this.epoch + timeline.time, speed, achieved };
  }

  get paused(): boolean {
    return this.end !== Infinity;
  }

  /** Advances the screen by some real seconds, if time is running. */
  advance(seconds: number): void {
    const { timeline, speed } = this.client;
    const before = timeline.time;
    timeline.advance(seconds, this.end);
    if (this.paused) return;
    const days = timeline.time - before;
    this.total.days += days;
    this.total.wantedDays += seconds * speed;
    this.measured.days += days;
    this.measured.seconds += seconds;
    if (this.measured.seconds >= MEASURED_SECONDS) {
      this.achieved = this.measured.days / this.measured.seconds;
      this.measured = { days: 0, seconds: 0 };
    }
  }

  /** True if time should run again when the user launches something. */
  get continues(): boolean {
    return !this.paused || this.held;
  }

  /** A pause that the user did not ask for, so that a state that returned can be seen. */
  hold(): void {
    const { continues } = this;
    this.pause();
    this.held = continues;
  }

  pause(): void {
    this.held = false;
    // The state being approached is completed, so that changes start exactly from the screen.
    this.end = -Infinity;
    this.forgetMeasurement();
  }

  resume(): void {
    this.held = false;
    this.end = Infinity;
    this.forgetMeasurement();
  }

  toggle(): void {
    if (this.paused) this.resume();
    else this.pause();
  }

  /** Runs the simulated time of one second and pauses. During a step, adds another one. */
  step(): void {
    const { timeline, speed } = this.client;
    this.held = false;
    const start = this.paused ? Math.max(this.end, timeline.latest?.time ?? 0) : timeline.time;
    // States are a sixtieth of a step apart: rounding cannot add or remove one.
    this.end = start + speed * (1 - 1e-6);
    this.forgetMeasurement();
  }

  setSpeed(daysPerSecond: number): void {
    // A step in progress was measured with the old speed.
    if (this.held) this.hold();
    else if (this.paused) this.pause();
    this.client.speed = daysPerSecond;
    this.forgetMeasurement();
  }

  /** Chooses the next speed of the list, faster (1) or slower (-1). */
  changeSpeed(direction: 1 | -1): void {
    const { speed } = this.client;
    const next =
      direction > 0
        ? SPEEDS.find((value) => value > speed * 1.001)
        : SPEEDS.findLast((value) => value < speed * 0.999);
    if (next !== undefined) this.setSpeed(next);
  }

  private forgetMeasurement(): void {
    this.achieved = null;
    this.measured = { days: 0, seconds: 0 };
  }
}
