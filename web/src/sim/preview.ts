import {
  CoreMemory,
  FIELD,
  GRAVITY,
  MASSIVE,
  REPORT_COLLISIONS,
  SMALL,
  type CoreExports,
} from './core';
import type { PathImpact, PathMessage, PathQuery, Triple } from './messages';
import { buildSystem, setMatter, setTraits, takeCollisions, toArray } from './runner';
import { check } from './snapshot';

/** Values of each point of a path: time in days, and place relative to the reference in AU. */
export const PATH_VALUES = 4;
const MOST_POINTS = 1600;
/** Part of the shortest time to another body between two points, so that close passes are smooth. */
const TURN = 0.05;
/** A tide that tears the body apart ends the path. The parts are never created. */
const LIMITS = { each: 0, total: 0, seed: 0, stream: 1, streamTotal: 1 };

/** Time between two parts of a path, in milliseconds. */
const PATH_SLICE = 30;

type Mutable<T> = { -readonly [K in keyof T]: T[K] };

/**
 * Calculates the path of a body that does not exist yet, in a simulation of its own. It works in
 * small parts, because another path is usually wanted before the end of this one.
 */
export class PathFinder {
  private readonly core: CoreExports;
  private readonly memory: CoreMemory;
  private readonly query: PathQuery;
  private readonly simulation: number;
  private readonly id: number;
  private readonly points: number[] = [];
  private readonly closest: Mutable<NonNullable<PathMessage['closest'][number]>>[] = [];
  private impact: PathImpact | null = null;
  private time = 0;
  done = false;

  constructor(core: CoreExports, query: PathQuery) {
    this.core = core;
    this.query = query;
    this.memory = new CoreMemory(core);
    const { memory } = this;
    const { system, body, kind, traits, matter } = query;
    this.simulation = buildSystem(core, memory, {
      ...system,
      collisions: false,
      fragments: LIMITS,
    });
    this.id = memory.withBodies(1, (address) => {
      memory.write(address, toArray(body));
      const type = kind === 'massive' ? MASSIVE : SMALL;
      return check(core.geo_add_many(this.simulation, type, 1, address));
    });
    setTraits(core, memory, this.simulation, this.id, [traits]);
    setMatter(core, memory, this.simulation, this.id, [matter]);
    // The first impact ends the path, so nobody has to calculate its result.
    check(core.geo_set_collisions(this.simulation, REPORT_COLLISIONS));
    this.record();
  }

  dispose(): void {
    this.core.geo_destroy(this.simulation);
    this.core.geo_release(this.memory.scratch);
  }

  /** Continues for some milliseconds, or until the end. */
  run(milliseconds: number): void {
    const end = performance.now() + milliseconds;
    while (!this.done && performance.now() < end) this.advance();
  }

  get message(): PathMessage {
    return {
      type: 'path',
      serial: this.query.serial,
      points: Float64Array.from(this.points),
      closest: this.closest,
      impact: this.impact,
      done: this.done,
    };
  }

  private advance(): void {
    const { core, query } = this;
    const { horizon } = query;
    let step = Math.min(
      Math.max(this.shortest * TURN, horizon / MOST_POINTS),
      horizon / 120,
      horizon - this.time,
    );
    const before = this.place;
    const status = core.geo_advance(this.simulation, this.time + step, 0);
    const start = this.time;
    if (status < 0) {
      // Two bodies fell together, and nothing can continue. The impact was before that moment.
      this.done = true;
      step = core.geo_time(this.simulation) - start;
      if (!(step > 0)) return;
    }
    this.time += step;
    this.record();
    for (const collision of takeCollisions(core, this.memory, this.simulation)) {
      const { time, ids, position, velocity, masses, radii, materials, outcome, source } =
        collision;
      if (!ids.includes(this.id)) continue;
      const torn = outcome === 'torn' && ids[source] === this.id;
      const other = (ids[0] === this.id ? ids[1] : ids[0]) - 1;
      const share = (time - start) / step;
      const after = this.place;
      const between = (a: Triple, b: Triple) =>
        a.map((v, k) => v + ((b[k] ?? 0) - v) * share) as unknown as Triple;
      const reference = between(before.reference, after.reference);
      const relative = (point: Triple) =>
        point.map((v, k) => v - (reference[k] ?? 0)) as unknown as Triple;
      const center = between(before.others[other] ?? [0, 0, 0], after.others[other] ?? [0, 0, 0]);
      const own = between(before.own, after.own);
      const apart = Math.hypot(...own.map((v, k) => v - (center[k] ?? 0)));
      this.impact = {
        body: other,
        time,
        speed: findImpactSpeed(velocity, apart, masses, radii),
        captured: materials.includes('hole'),
        torn,
        // Where a tide wins is known better than from two points of the path.
        distance: torn
          ? radii[source] * Math.cbrt((masses[1 - source] ?? 0) / masses[source])
          : apart,
        position: relative(position),
        place: relative(center),
      };
      this.points.splice(-PATH_VALUES, PATH_VALUES, time, ...relative(own));
      this.done = true;
      return;
    }
    if (this.time >= horizon * (1 - 1e-12) || this.points.length >= MOST_POINTS * PATH_VALUES) {
      this.done = true;
    }
  }

  /** Shortest time that the body would need to reach another one, in days. */
  private shortest = 0;
  private place!: { own: Triple; reference: Triple; others: readonly Triple[] };

  /** Reads the bodies and adds a point to the path. */
  private record(): void {
    const { core, simulation, memory, query } = this;
    const count = core.geo_count(simulation, MASSIVE);
    const columns = new Float64Array(6 * count);
    for (let f = 0; f < 6; f += 1) {
      memory.copyDoubles(core.geo_field(simulation, MASSIVE, f), count, columns, f * count);
    }
    const column = (index: number, from: number): Triple => [
      columns[from * count + index] ?? 0,
      columns[(from + 1) * count + index] ?? 0,
      columns[(from + 2) * count + index] ?? 0,
    ];
    let own: Triple;
    let velocity: Triple;
    if (query.kind === 'massive') {
      own = column(this.id - 1, FIELD.x);
      velocity = column(this.id - 1, FIELD.vx);
    } else {
      check(core.geo_get(simulation, this.id, memory.scratch));
      const value = (f: number) => memory.read(memory.scratch, f);
      own = [value(0), value(1), value(2)];
      velocity = [value(3), value(4), value(5)];
    }
    const total = query.system.massive.length;
    const others = Array.from({ length: total }, (_, i) => column(i, FIELD.x));
    const reference = others[query.reference] ?? [0, 0, 0];
    this.place = { own, reference, others };
    this.points.push(
      this.time,
      own[0] - reference[0],
      own[1] - reference[1],
      own[2] - reference[2],
    );
    this.shortest = Infinity;
    others.forEach((other, i) => {
      const v = column(i, FIELD.vx);
      const [x, y, z] = [other[0] - own[0], other[1] - own[1], other[2] - own[2]];
      const [vx, vy, vz] = [v[0] - velocity[0], v[1] - velocity[1], v[2] - velocity[2]];
      const distance = Math.hypot(x, y, z);
      const speed = Math.hypot(vx, vy, vz);
      if (speed > 0) this.shortest = Math.min(this.shortest, distance / speed);
      const known = this.closest[i];
      if (known && known.distance <= distance) return;
      const place: Triple = [
        other[0] - reference[0],
        other[1] - reference[1],
        other[2] - reference[2],
      ];
      this.closest[i] = {
        body: i,
        time: this.time,
        distance,
        place,
        position: [own[0] - reference[0], own[1] - reference[1], own[2] - reference[2]],
      };
    });
  }
}

/** Bodies touch where they are drawn. Until their real surfaces touch, gravity makes them faster. */
function findImpactSpeed(
  velocity: Triple,
  distance: number,
  [m, n]: readonly [number, number],
  [a, b]: readonly [number, number],
): number {
  const gained = 2 * GRAVITY * (m + n) * Math.max(1 / (a + b) - 1 / distance, 0);
  return Math.sqrt(Math.hypot(...velocity) ** 2 + gained);
}

/** Calculates the newest path that was asked for, and forgets the others. */
export class PathWorker {
  private readonly core: CoreExports;
  private readonly post: (message: PathMessage) => void;
  /** Runs a function after the messages that are waiting. */
  private readonly later: (action: () => void) => void;
  private finder: PathFinder | null = null;
  private running = false;

  constructor(
    core: CoreExports,
    post: (message: PathMessage) => void,
    later: (action: () => void) => void,
  ) {
    this.core = core;
    this.post = post;
    this.later = later;
  }

  find(query: PathQuery): void {
    this.finder?.dispose();
    this.finder = null;
    try {
      this.finder = new PathFinder(this.core, query);
    } catch {
      // Two massive bodies in the same place, for example.
      const nothing = { points: new Float64Array(0), closest: [], impact: null, done: true };
      this.post({ type: 'path', serial: query.serial, ...nothing });
      return;
    }
    if (!this.running) this.continue();
  }

  private readonly continue = () => {
    const { finder } = this;
    this.running = finder !== null;
    if (!finder) return;
    finder.run(PATH_SLICE);
    this.post(finder.message);
    if (finder.done) {
      finder.dispose();
      this.finder = null;
    }
    this.later(this.continue);
  };
}
