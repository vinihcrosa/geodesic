import { ORIGINS, type BodyGroup, type Material } from '../sim/messages';

/**
 * Parts of each body that a tide tears apart, and of all of them. More parts would show the same
 * stream: they only sample it. It does not depend on the quality, which would change the physics.
 */
export const STREAM_LIMITS = { stream: 3000, streamTotal: 6000 };
/** Torn bodies that are remembered, also after their gas is gone, for an undo. */
const MOST_KEPT = 40;
const STREAM = ORIGINS.indexOf('stream');

/** Temperature of what is not a star, in kelvin. The tide itself melts rock. */
const INSIDE: Record<Material, number> = {
  rock: 2900,
  carbon: 2400,
  metal: 3000,
  ice: 1900,
  gas: 3600,
  plasma: 5800,
  hole: 5800,
};
export const insideTemperature = (material: Material): number => INSIDE[material];

/** A body that the tide of another one tore apart, as it was. */
export interface Stream {
  /** Identifier of the first part. The others follow it, from the most bound one to the fastest. */
  readonly first: number;
  readonly count: number;
  /** Identifier of the body whose tide it was. */
  readonly center: number;
  /** Of the simulation, in days. */
  readonly time: number;
  /** Of the animation, in seconds. */
  readonly born: number;
  /** Real radius of the body and the one on screen, in AU. */
  readonly radius: number;
  readonly seen: number;
  /** In kelvin. */
  readonly temperature: number;
}

export type SavedStream = Omit<Stream, 'born'> & { readonly age: number };

/** The parts of one stream that still exist: from `start` to `end` in the lists of `Streams`. */
export interface Flow {
  readonly stream: Stream;
  readonly start: number;
  readonly end: number;
  /** Number of each part in the stream, from 0. */
  readonly numbers: Int32Array;
}

/** Follows the gas of the bodies that tides tore apart. */
export class Streams {
  /** Seconds of the animation, which stops in a pause. */
  now = 0;
  /** The streams that exist now. */
  flows: readonly Flow[] = [];
  /** Index of each part among the small bodies, in the order of the identifiers. */
  order = new Int32Array(0);
  /** Places on screen of the parts, as x, y and z in AU, in the same order. */
  places = new Float64Array(0);
  private known: Stream[] = [];

  /** How many parts there are. */
  get count(): number {
    return this.order.length;
  }

  advance(seconds: number, paused: boolean): void {
    if (!paused) this.now += seconds;
  }

  /** A body that has just been torn apart. `sync` has to follow, with the list that has its parts. */
  add(stream: Omit<Stream, 'born'>): void {
    // After an undo, the same identifiers can belong to something else.
    this.known = this.known.filter(({ first }) => first < stream.first);
    this.known.push({ ...stream, born: this.now });
    if (this.known.length > MOST_KEPT) this.known.shift();
  }

  /** Reads which parts exist now. */
  sync({ count, ids, origin }: Pick<BodyGroup, 'count' | 'ids' | 'origin'>): void {
    const found: number[] = [];
    let sorted = true;
    let last = 0;
    for (let i = 0; i < count; i += 1) {
      if (origin[i] !== STREAM) continue;
      const id = ids[i] ?? 0;
      sorted &&= id > last;
      last = id;
      found.push(i);
    }
    if (!sorted) found.sort((a, b) => (ids[a] ?? 0) - (ids[b] ?? 0));
    const order = (this.order = Int32Array.from(found));
    if (this.places.length < 3 * found.length) this.places = new Float64Array(3 * found.length);
    const flows: Flow[] = [];
    let start = 0;
    for (const stream of this.known) {
      while (start < found.length && (ids[found[start] ?? 0] ?? 0) < stream.first) start += 1;
      let end = start;
      const after = stream.first + stream.count;
      while (end < found.length && (ids[found[end] ?? 0] ?? 0) < after) end += 1;
      if (end > start) {
        const numbers = order.subarray(start, end).map((i) => (ids[i] ?? 0) - stream.first);
        flows.push({ stream, start, end, numbers });
      }
      start = end;
    }
    this.flows = flows;
  }

  /** Copies the positions of the parts, from the ones of all the small bodies. */
  follow(small: Float64Array): void {
    const { order, places } = this;
    for (let i = 0; i < order.length; i += 1) {
      const from = 3 * (order[i] ?? 0);
      places[3 * i] = small[from] ?? 0;
      places[3 * i + 1] = small[from + 1] ?? 0;
      places[3 * i + 2] = small[from + 2] ?? 0;
    }
  }

  save(): readonly SavedStream[] {
    return this.flows.map(({ stream: { born, ...rest } }) => ({ ...rest, age: this.now - born }));
  }

  /** Continues with the ones of a saved scene. */
  restore(saved: readonly SavedStream[]): void {
    this.known = saved
      .map(({ age, ...rest }) => ({ ...rest, born: this.now - age }))
      .sort((a, b) => a.first - b.first);
  }
}
