import type { Triple } from '../sim/messages';

/** Something that a black hole captured. */
export interface Capture {
  /** Identifier of the hole in the simulation. */
  readonly hole: number;
  /** Identifier of the body in the page, and its name. Both are empty for debris. */
  readonly body: string;
  readonly name: string;
  /** In solar masses. */
  readonly mass: number;
  /** It is gas of a body that the tide of the hole tore apart, and not a body. */
  readonly gas?: boolean;
  /** This gas went to the disk of the hole, and not directly into it. */
  readonly settled?: boolean;
  /** Of the simulation, in days. */
  readonly time: number;
  /** From the center of the hole to the place where the body disappeared, and that place in AU. */
  readonly direction: Triple;
  readonly position: Triple;
}

/** What one black hole captured. */
export interface Captured {
  /** Bodies, without the gas. */
  readonly count: number;
  readonly mass: number;
  /** The part of the mass that was gas, and what the disk of the hole received besides it. */
  readonly gas: number;
  readonly settled: number;
  /** The last body with a name. */
  readonly last: string;
}

/** A mark at the edge of a hole that has just captured something. */
export interface Ripple {
  readonly capture: Capture;
  /** Seconds since then. */
  age: number;
}

/** Seconds that the mark of a capture is visible. */
export const RIPPLE_LENGTH = 2.4;
/** Marks at the same time, and captures that are remembered one by one, for an undo. */
const MOST_RIPPLES = 6;
const MOST_KEPT = 4000;
/** Gas falls without a pause, and would hide the marks of everything else. */
const GAS_RIPPLES = 2;

/** Follows what black holes capture, for the interface and for the image. */
export class Captures {
  readonly ripples: Ripple[] = [];
  private list: Capture[] = [];
  /** Sums of the captures that are not in the list anymore. */
  private readonly older = new Map<number, Captured>();

  add(capture: Capture): void {
    this.list.push(capture);
    if (this.list.length > MOST_KEPT) {
      for (const old of this.list.splice(0, MOST_KEPT / 2)) {
        this.older.set(old.hole, include(this.older.get(old.hole), old));
      }
    }
    if (capture.settled) return;
    // Hundreds of bodies can fall together: a new mark only appears when there is room.
    const most = capture.gas ? GAS_RIPPLES : MOST_RIPPLES;
    if (this.ripples.length < most || capture.name !== '') {
      this.ripples.push({ capture, age: 0 });
      if (this.ripples.length > MOST_RIPPLES) this.ripples.shift();
    }
  }

  /** `time` is the one of the simulation. An undo goes back to a moment before some captures. */
  advance(seconds: number, time: number): void {
    for (const ripple of this.ripples) ripple.age += seconds;
    const visible = this.ripples.filter(
      ({ age, capture }) => age < RIPPLE_LENGTH && capture.time <= time,
    );
    if (visible.length < this.ripples.length) this.ripples.splice(0, Infinity, ...visible);
    if ((this.list.at(-1)?.time ?? 0) > time) this.list = this.list.filter((c) => c.time <= time);
  }

  /** What a hole captured since the page was opened, or null when it was nothing. */
  of(hole: number): Captured | null {
    let sum = this.older.get(hole);
    for (const capture of this.list) if (capture.hole === hole) sum = include(sum, capture);
    return sum ?? null;
  }
}

const include = (sum: Captured | undefined, { mass, name, gas, settled }: Capture): Captured => ({
  count: (sum?.count ?? 0) + (gas ? 0 : 1),
  gas: (sum?.gas ?? 0) + (gas && !settled ? mass : 0),
  settled: (sum?.settled ?? 0) + (settled ? mass : 0),
  mass: (sum?.mass ?? 0) + (settled ? 0 : mass),
  last: name || (sum?.last ?? ''),
});
