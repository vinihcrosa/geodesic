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
/** A resolution has to need less than this part of the time, or it would become slow later. */
const MARGIN = 0.92;
/** Frames measured for each decision, and the shortest time. A new resolution needs more. */
const FRAMES = 10;
const WINDOW = 500;
const WINDOW_AFTER_CHANGE = 850;
/** After the search, slowness has to last for this number of measurements in a row. */
const LASTING = 4;
/** The same for a slowness under `LATE_AFTER_SEARCH`, which can only lower the resolution once. */
const LASTING_SMALL = 8;
/** Time ignored after a change, while the graphics card prepares the new images. */
const SETTLE = 120;
/** A higher resolution is only tried for this time after the start or an action of the user. */
const SEARCH = 3800;
/** The cost measured with slow frames is used during this time. */
const MEMORY = 6000;
/** A longer interval is a single event, such as a texture that arrives, and not a missed refresh. */
const HITCH = TARGET * 2.5;
/** Longer intervals come from the page being hidden or blocked, not from the image. */
const PAUSE = 400;
/** With the lowest resolution, frames must take less than this part of the time to be useful. */
const USEFUL = 0.85;

/** What one measurement said and what was done, for the checks. Times are in milliseconds. */
export interface ResolutionStep {
  /** Time since the start, without pauses. */
  readonly clock: number;
  readonly frames: number;
  /** Mean interval without the longest one, and the longest one. */
  readonly mean: number;
  readonly longest: number;
  /** Typical time of the graphics card, or zero if it is unknown. */
  readonly work: number;
  readonly searching: boolean;
  /** Resolution before and after. */
  readonly from: number;
  readonly to: number;
}

/**
 * Chooses the internal resolution from the interval between frames.
 *
 * Frames wait for the screen, so an interval tells when the image is too slow, but not how much
 * time is left: a graphics card with its queue full can still deliver every frame, until it does
 * not. The time that it needs to complete a frame tells the rest, where the browser gives it.
 *
 * To avoid visible changes all the time, a higher resolution is only tried in the first seconds
 * after an action of the user, and only if it should leave a margin. In a scene that nobody
 * touches, the resolution is constant within 5 seconds, and later it can only go down.
 */
export class AdaptiveResolution {
  /** True when even the lowest resolution is slow, and a lower quality level would help. */
  tooSlow = false;
  /** Receives every measurement. Only the checks use it. */
  onStep: ((step: ResolutionStep) => void) | null = null;
  private step = 0;
  /**
   * Time of a frame at the full resolution, and when it was known. A card with time to spare lowers
   * its clock, and then the same work seems up to twice as slow. The lowest estimate is therefore
   * the closest one.
   */
  private cost = 0;
  private costAt = -Infinity;
  private raised = false;
  /** The current resolution was not measured yet. */
  private fresh = false;
  private clock = 0;
  private touched = 0;
  private ignoreUntil = SETTLE * 4;
  /** The last measurement left too little margin, although no frame was late. */
  private tight = false;
  /** The highest resolution that did not fill the card, as an index of `STEPS`. */
  private best = 0;
  private slowest = 0;
  private stopped = false;
  private lateInARow = 0;
  private slightlyLateInARow = 0;
  /** A small slowness already lowered the resolution since the last action of the user. */
  private corrected = false;
  private count = 0;
  private sum = 0;
  private longest = 0;
  /** Times that the graphics card needed in this measurement, see `addWork`. */
  private work: number[] = [];

  /** Resolution on each axis, relative to the one of the quality level. */
  get factor(): number {
    return STEPS[this.step] ?? 1;
  }

  /** To be called when the user moves the camera or changes something. */
  touch(): void {
    this.touched = this.clock;
    this.corrected = false;
    if (this.clock - this.costAt > MEMORY) this.cost = this.best = 0;
  }

  /** True while the time of the graphics card is useful. */
  get measuring(): boolean {
    return !this.stopped && (this.searching || this.lateInARow > 0);
  }

  private get searching(): boolean {
    return this.clock - this.touched <= SEARCH + 2 * WINDOW;
  }

  /** Adds the time from the start of a frame until the graphics card completed it, in ms. */
  addWork(milliseconds: number): void {
    if (this.clock >= this.ignoreUntil) this.work.push(milliseconds);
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
    // One missed refresh in each measurement is already less than 58 frames per second.
    const missed = this.longest < HITCH ? this.sum / this.count : mean;
    const work = this.typicalWork();
    const { count: frames, longest, factor: from, searching } = this;
    this.restart();
    const changed = this.decide(mean, missed, work);
    const { clock, factor: to } = this;
    this.onStep?.({ clock, frames, mean, longest, work, searching, from, to });
    return changed;
  }

  private decide(mean: number, missed: number, work: number): boolean {
    const settled = !this.searching;
    const late = this.fresh ? LATE_AFTER_CHANGE : settled ? LATE_AFTER_SEARCH : LATE;
    this.fresh = false;
    this.slightlyLateInARow =
      settled && missed > LATE_AFTER_CHANGE ? this.slightlyLateInARow + 1 : 0;
    if (mean <= late) {
      this.lateInARow = 0;
      if (!settled && work > 0) {
        const estimate = work / this.factor ** 2;
        const tight = work > TARGET * MARGIN;
        // A full card is so in every measurement. One with a low clock is only sometimes.
        const full = work > TARGET || (tight && this.tight);
        this.learn(full ? estimate : Math.min(estimate, this.cost || Infinity));
        this.tight = tight;
        if (full && this.step < STEPS.length - 1) {
          this.best = this.step + 1;
          return this.change(this.best);
        }
        if (tight) return false;
      }
      if (this.slightlyLateInARow < LASTING_SMALL || this.corrected) return this.raise();
      // Not the lowest one: this slowness is hard to see, and may have another cause.
      if (this.step >= STEPS.length - 2) return false;
      this.corrected = true;
      return this.change(this.step + 1);
    }
    this.lateInARow += 1;
    // The card had time to spare: something else made the frames late, and not the pixels.
    if (work > 0 && work <= TARGET * MARGIN) return false;
    if (settled && !this.raised && this.lateInARow < LASTING) return false;
    return this.lower(mean);
  }

  private lower(mean: number): boolean {
    const last = STEPS.length - 1;
    this.learn(mean / this.factor ** 2);
    if (this.raised) return this.change(this.step + 1);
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
    const next = STEPS.findIndex((_, step) => this.fits(step));
    return this.change(Math.max(next < 0 ? last : next, this.step + 1));
  }

  private raise(): boolean {
    this.raised = false;
    this.tooSlow = false;
    const next = STEPS.findIndex((_, step) => step >= this.best && this.fits(step));
    if (next < 0 || next >= this.step || this.clock - this.touched > SEARCH) return false;
    this.change(next);
    this.raised = true;
    return true;
  }

  /** The middle one of the times of `addWork`, or zero without enough of them. */
  private typicalWork(): number {
    const { work } = this;
    if (work.length < FRAMES / 2) return 0;
    work.sort((a, b) => a - b);
    return work[work.length >> 1] ?? 0;
  }

  /** At the same clock, the cost is close to proportional to the number of pixels. */
  private learn(cost: number): void {
    this.cost = cost;
    this.costAt = this.clock;
  }

  /** True if a resolution leaves a margin, as far as is known. */
  private fits(step: number): boolean {
    return this.cost * (STEPS[step] ?? 1) ** 2 <= TARGET * MARGIN;
  }

  private change(step: number): boolean {
    this.step = step;
    this.raised = false;
    this.fresh = true;
    this.tight = false;
    this.lateInARow = 0;
    this.slightlyLateInARow = 0;
    this.ignoreUntil = this.clock + SETTLE;
    return true;
  }

  private restart(): void {
    this.count = 0;
    this.sum = 0;
    this.longest = 0;
    this.work = [];
  }
}
