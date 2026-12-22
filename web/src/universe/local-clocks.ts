import type { BodyChange, ClockReading } from '../sim/messages';
import type { TimelineView } from '../sim/timeline';

/** Clocks of bodies next to the one of the distant observer, so that all of them fit. */
export const MOST_CLOCKS = 3;

/** What the clock of a body shows at the moment on screen. Times are in days. */
export interface BodyClock {
  /** Identifier of the body in the simulation. */
  readonly id: number;
  readonly name: string;
  /** What a distant observer measured since the clock started, and what this clock did. */
  readonly distant: number;
  readonly own: number;
  /** How fast it goes compared with the distant one, from 0 to 1. */
  readonly rate: number;
  /** False after the body disappeared. */
  readonly running: boolean;
}

type ClocksChange = Extract<BodyChange, { type: 'clocks' }>;

const mix = (a: number, b: number, part: number) => a + (b - a) * part;

/** The clocks between two states of the simulation, without their names. */
function readClocks({ from, to, fraction }: TimelineView): readonly Omit<BodyClock, 'name'>[] {
  return to.clocks.map((clock) => {
    const { id, since, until, delay, rate, running } = clock;
    const before: ClockReading = from.clocks.find(
      (other) => other.id === id && other.since === since,
    ) ??
      // It started in the first of the two states.
      { ...clock, until: since, delay: 0 };
    const distant = mix(before.until, until, fraction) - since;
    return {
      id,
      distant,
      own: distant - mix(before.delay, delay, fraction),
      rate: running || !before.running ? rate : before.rate * (1 - fraction),
      running: running || (before.running && fraction < 1),
    };
  });
}

/** The clocks that travel with some bodies. The simulation has them, and this one asks for them. */
export class LocalClocks {
  private readonly names: Map<number, string>;
  private waiting: ClocksChange | null = null;
  private readings: readonly BodyClock[] = [];

  constructor(names: Iterable<readonly [number, string]> = []) {
    this.names = new Map(names);
  }

  get list(): readonly BodyClock[] {
    return this.readings;
  }

  /** Names of the bodies with a clock, for a saved scene. */
  get known(): readonly { readonly id: number; readonly name: string }[] {
    return this.readings.map(({ id, name }) => ({ id, name }));
  }

  /**
   * Gives a clock to one more body. All of them start again together, because two clocks can only be
   * compared if they started at the same time. The oldest ones leave when there is no room.
   */
  add(id: number, name: string): void {
    const running = this.asked.filter((other) => other !== id);
    this.start([...running, id].slice(-MOST_CLOCKS));
    this.names.set(id, name);
  }

  /** Starts new clocks for these bodies and takes the others away. */
  start(ids: readonly number[]): void {
    this.waiting = { type: 'clocks', ids, keep: false };
  }

  /** Takes a clock away. The others go on. */
  remove(id: number): void {
    const keep = this.waiting?.keep ?? true;
    const all = this.waiting?.ids ?? this.readings.map((clock) => clock.id);
    this.waiting = { type: 'clocks', ids: all.filter((other) => other !== id), keep };
  }

  has(id: number): boolean {
    return this.asked.includes(id);
  }

  /** The bodies that still exist and have a clock, or will have one in a moment. */
  private get asked(): readonly number[] {
    return this.waiting?.ids ?? this.readings.filter(({ running }) => running).map(({ id }) => id);
  }

  /** What the simulation has to change, once. */
  take(): ClocksChange | null {
    const { waiting } = this;
    this.waiting = null;
    return waiting;
  }

  /** Reads the clocks at the moment on screen. `nameOf` knows the bodies that exist. */
  update(view: TimelineView, nameOf: (id: number) => string | undefined): void {
    if (view.to.clocks.length === 0) {
      if (this.readings.length > 0) this.readings = [];
      return;
    }
    this.readings = readClocks(view).map((clock) => {
      const name = nameOf(clock.id) ?? this.names.get(clock.id) ?? 'A body';
      this.names.set(clock.id, name);
      return { ...clock, name };
    });
  }
}
