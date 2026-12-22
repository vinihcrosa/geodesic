import { summarize, type Summary } from './statistics';

/** Fixed-size history of one measurement. Recording never allocates memory. */
export class Series {
  private readonly values: Float64Array;
  private count = 0;

  constructor(capacity: number) {
    this.values = new Float64Array(capacity);
  }

  add(value: number): void {
    this.values[this.count % this.values.length] = value;
    this.count += 1;
  }

  clear(): void {
    this.count = 0;
  }

  /** Statistics of the stored values, or null when nothing was measured. */
  summary(): Summary | null {
    return summarize(this.values.subarray(0, Math.min(this.count, this.values.length)));
  }
}

/** Everything measured while a scene runs, in milliseconds. */
export class PerformanceRecorder {
  /** Interval between consecutive frames. */
  readonly frame: Series;
  /** JavaScript executed on the main thread for each frame. */
  readonly mainThread: Series;
  /** From the start of the first GPU pass to the end of the last one. */
  readonly gpu: Series;
  /** Physics calculated in the worker for each frame. */
  readonly physics: Series;

  constructor(capacity: number) {
    this.frame = new Series(capacity);
    this.mainThread = new Series(capacity);
    this.gpu = new Series(capacity);
    this.physics = new Series(capacity);
  }

  clear(): void {
    this.frame.clear();
    this.mainThread.clear();
    this.gpu.clear();
    this.physics.clear();
  }
}
