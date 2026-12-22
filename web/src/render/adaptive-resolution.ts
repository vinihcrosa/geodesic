/** Resolutions on each axis, relative to the one of the quality level. */
export const STEPS = [1, 0.86, 0.74, 0.63, 0.54, 0.46] as const;
/** The target is 60 frames per second, in milliseconds. */
const TARGET = 1000 / 60;
/**
 * Mean intervals from which frames are late. A resolution that was just chosen has to be clearly
 * fast, and one that is in use for a long time has to be clearly slow. Between the two, it stays.
 */
const LATE_AFTER_CHANGE = TARGET * 1.02;
const LATE = TARGET * 1.045;
const LATE_AFTER_SEARCH = TARGET * 1.1;
/** Frames measured for each decision, and the shortest time. A new resolution needs more. */
const FRAMES = 10;
const WINDOW = 500;
const WINDOW_AFTER_CHANGE = 850;
/** After the search, slowness has to last for this number of measurements in a row. */
const LASTING = 4;
/** Time ignored after a change, while the graphics card prepares the new images. */
const SETTLE = 120;
/** A higher resolution is only tried for this time after the start or an action of the user. */
const SEARCH = 3800;
/** A resolution that was too slow is not tried again before this time. */
const MEMORY = 6000;
/** Longer intervals come from the page being hidden or blocked, not from the image. */
const PAUSE = 400;
/** With the lowest resolution, frames must take less than this part of the time to be useful. */
const USEFUL = 0.85;

/**
 * Chooses the internal resolution from the interval between frames.
 *
 * Frames wait for the screen, so an interval tells when the image is too slow, but not how much
 * time is left. A higher resolution has to be tried. To avoid visible changes all the time, this
 * only happens in the first seconds after an action of the user, and never twice for a resolution
 * that was too slow. In a scene that nobody touches, the resolution is constant within 5 seconds,
 * and later it can only go down.
 */
export class AdaptiveResolution {
  /** True when even the lowest resolution is slow, and a lower quality level would help. */
  tooSlow = false;
  private step = 0;
  /** The step that was too slow, and when. */
  private failed = -1;
  private failedAt = -Infinity;
  private raised = false;
  /** The current resolution was not measured yet. */
  private fresh = false;
  private clock = 0;
  private touched = 0;
  private ignoreUntil = SETTLE * 4;
  private slowest = 0;
  private stopped = false;
  private lateInARow = 0;
  private count = 0;
  private sum = 0;
  private longest = 0;

  /** Resolution on each axis, relative to the one of the quality level. */
  get factor(): number {
    return STEPS[this.step] ?? 1;
  }

  /** To be called when the user moves the camera or changes something. */
  touch(): void {
    this.touched = this.clock;
    if (this.clock - this.failedAt > MEMORY) this.failed = -1;
  }

  /** Adds the interval between two frames, in milliseconds. Returns true if `factor` changed. */
  add(interval: number): boolean {
    if (this.stopped) return false;
    if (interval > PAUSE) {
      this.restart();
      return false;
    }
    this.clock += interval;
    if (this.clock < this.ignoreUntil) return false;
    this.count += 1;
    this.sum += interval;
    this.longest = Math.max(this.longest, interval);
    if (this.count < FRAMES || this.sum < (this.fresh ? WINDOW_AFTER_CHANGE : WINDOW)) return false;
    // Without the longest one: a single late frame, as when a texture arrives, is not a tendency.
    const mean = (this.sum - this.longest) / (this.count - 1);
    this.restart();
    const settled = this.clock - this.touched > SEARCH + 2 * WINDOW;
    const late = this.fresh ? LATE_AFTER_CHANGE : settled ? LATE_AFTER_SEARCH : LATE;
    this.fresh = false;
    if (mean <= late) {
      this.lateInARow = 0;
      return this.raise();
    }
    this.lateInARow += 1;
    if (settled && !this.raised && this.lateInARow < LASTING) return false;
    return this.lower(mean);
  }

  private lower(mean: number): boolean {
    const last = STEPS.length - 1;
    if (this.raised) {
      this.failed = this.step;
      this.failedAt = this.clock;
      return this.change(this.step + 1);
    }
    if (this.step === 0) this.slowest = mean;
    if (this.step === last) {
      if (mean < this.slowest * USEFUL) {
        this.tooSlow = true;
        return false;
      }
      // The limit is not the number of pixels: a slow processor, or a browser that saves energy.
      this.stopped = true;
      return this.change(0);
    }
    // The cost is close to proportional to the number of pixels.
    const wanted = this.factor * Math.sqrt((TARGET * 0.95) / mean);
    const next = STEPS.findIndex((factor) => factor <= wanted);
    return this.change(Math.max(next < 0 ? last : next, this.step + 1));
  }

  private raise(): boolean {
    this.raised = false;
    this.tooSlow = false;
    const next = this.step - 1;
    if (next < 0 || next === this.failed || this.clock - this.touched > SEARCH) return false;
    this.change(next);
    this.raised = true;
    return true;
  }

  private change(step: number): boolean {
    this.step = step;
    this.raised = false;
    this.fresh = true;
    this.lateInARow = 0;
    this.ignoreUntil = this.clock + SETTLE;
    return true;
  }

  private restart(): void {
    this.count = 0;
    this.sum = 0;
    this.longest = 0;
  }
}
