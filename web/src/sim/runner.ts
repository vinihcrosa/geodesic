import {
  BODY_VALUES,
  COLLISION_BYTES,
  CoreMemory,
  FIELD,
  INCOMPLETE,
  MASSIVE,
  MATTER_BYTES,
  MAX_CLOCKS,
  MAX_REPORTS,
  SMALL,
  TRAITS_BYTES,
  describeStatus,
  type CoreExports,
  type Kind,
} from './core';
import {
  HISTORY_LENGTH,
  MATERIALS,
  ORBIT_VALUES,
  ORIGINS,
  OUTCOMES,
  type BodyChange,
  type BodyGroup,
  type BodyList,
  type BodyMatter,
  type BodyTraits,
  type BodyValues,
  type Collision,
  type DiskStart,
  type HistoryAction,
  type Pace,
  type StateMessage,
  type SystemDescription,
  type Triple,
  type WorkerMessage,
} from './messages';
import {
  applySettings,
  check,
  isSnapshot,
  readClocks,
  readDisks,
  readSnapshot,
  settingsOf,
  writeClock,
  writeDisk,
  writeSnapshot,
  type Snapshot,
} from './snapshot';

/** Values of each body in a state: position and velocity. */
export const STATE_VALUES = 6;
/** States that can be restored: more than those that can be on screen or waiting. */
const SAVED_STATES = 6;
/** Longest time without any progress before a state is sent anyway, in milliseconds. */
const PATIENCE = 100;
/** Desired time of each call to the core, in milliseconds, to notice the budget in time. */
const SLICE = 0.5;
const MAX_WORK = 4096;
const KINDS = { massive: MASSIVE, small: SMALL } as const;

type Post = (message: WorkerMessage, transfer?: Transferable[]) => void;

interface SavedState {
  readonly simulation: number;
  serial: number;
  list: BodyList;
  /** It received changes after it was sent, so the screen has not shown these bodies yet. */
  changed: boolean;
}

export function toArray(body: BodyValues): number[] {
  return [...body.position, ...body.velocity, body.mass, body.radius];
}

/** Gives its flattening to a massive body, if it has one. */
function setShape(
  core: CoreExports,
  memory: CoreMemory,
  simulation: number,
  id: number,
  { shape }: BodyValues,
): void {
  if (shape === undefined) return;
  if (shape === null) {
    check(core.geo_set_shape(simulation, id, 0));
    return;
  }
  memory.write(memory.scratch, [shape.radius, shape.j2, shape.j4, ...shape.pole]);
  check(core.geo_set_shape(simulation, id, memory.scratch));
}

/** Gives its disk to a new black hole, whose mass already includes it. */
function setDisk(
  core: CoreExports,
  memory: CoreMemory,
  simulation: number,
  id: number,
  whole: number,
  disk: DiskStart | null | undefined,
): void {
  if (!disk) return;
  const { mass, radius, axis, fed } = disk;
  const size = mass * core.geo_disk_momentum(whole, radius);
  const momentum: Triple = [axis[0] * size, axis[1] * size, axis[2] * size];
  writeDisk(core, memory, simulation, { id, mass, momentum, fed });
}

/** Tells with which radii some bodies with consecutive identifiers collide. */
export function setTraits(
  core: CoreExports,
  memory: CoreMemory,
  simulation: number,
  firstId: number,
  traits: readonly BodyTraits[],
): void {
  if (traits.length === 0) return;
  memory.withBytes(traits.length * TRAITS_BYTES, (address) => {
    traits.forEach(({ seenScale, seenPower, center, origin }, i) => {
      memory.write(address + i * TRAITS_BYTES, [seenScale, seenPower]);
      memory.writeIntegers(address + i * TRAITS_BYTES + 16, [center, ORIGINS.indexOf(origin)]);
    });
    check(core.geo_set_traits(simulation, firstId, traits.length, address));
  });
}

/** Says what some bodies with consecutive identifiers are made of, and how they rotate. */
export function setMatter(
  core: CoreExports,
  memory: CoreMemory,
  simulation: number,
  firstId: number,
  matter: readonly BodyMatter[],
): void {
  if (matter.length === 0) return;
  memory.withBytes(matter.length * MATTER_BYTES, (address) => {
    matter.forEach(({ spin, material }, i) => {
      memory.write(address + i * MATTER_BYTES, spin);
      memory.writeIntegers(address + i * MATTER_BYTES + 24, [MATERIALS.indexOf(material)]);
    });
    check(core.geo_set_matter(simulation, firstId, matter.length, address));
  });
}

/** Reads the collisions of a simulation that nobody has read. */
export function takeCollisions(
  core: CoreExports,
  memory: CoreMemory,
  simulation: number,
): readonly Collision[] {
  return memory.withBytes(MAX_REPORTS * COLLISION_BYTES, (address) => {
    const count = check(core.geo_take_collisions(simulation, address, MAX_REPORTS));
    return Array.from({ length: count }, (_, i): Collision => {
      const start = address + i * COLLISION_BYTES;
      const value = (index: number) => memory.read(start, index);
      const triple = (index: number): Triple => [value(index), value(index + 1), value(index + 2)];
      const [a = 0, b = 0, m = 0, n = 0, outcome = 0, ...pieces] = memory.copyIntegers(
        start + 176,
        8,
      );
      return {
        time: value(0),
        position: triple(1),
        normal: triple(4),
        velocity: triple(7),
        masses: [value(10), value(11)],
        radii: [value(12), value(13)],
        speed: value(14),
        escapeSpeed: value(15),
        energy: value(16),
        ids: [a, b],
        materials: [MATERIALS[m] ?? 'rock', MATERIALS[n] ?? 'rock'],
        outcome: OUTCOMES[outcome] ?? 'passed',
        pieceMass: value(17),
        dustMass: value(18),
        dustVelocity: triple(19),
        pieces: pieces[0] ?? 0,
        firstPiece: pieces[1] ?? 0,
        source: pieces[2] === 1 ? 1 : 0,
      };
    });
  });
}

/** Adds the bodies to a new simulation of the core and returns its address. */
export function buildSystem(
  core: CoreExports,
  memory: CoreMemory,
  system: SystemDescription | Snapshot,
): number {
  const simulation = core.geo_create();
  if (simulation === 0) throw new Error(describeStatus(-2));
  try {
    if (isSnapshot(system)) {
      writeSnapshot(core, memory, simulation, system);
      applySettings(core, memory, simulation, system);
      return simulation;
    }
    if (system.massive.length > 0) {
      memory.withBodies(system.massive.length, (address) => {
        memory.write(address, system.massive.flatMap(toArray));
        const first = core.geo_add_many(simulation, MASSIVE, system.massive.length, address);
        check(first);
        system.massive.forEach((body, i) => setShape(core, memory, simulation, first + i, body));
      });
    }
    const orbits = system.smallOrbits;
    const count = orbits.length / ORBIT_VALUES;
    const center = system.massive[0];
    if (count > 0 && center) {
      const offset = toArray(center);
      const bodies = new Float64Array(count * BODY_VALUES);
      const orbit = memory.scratch;
      const body = memory.scratch + 6 * Float64Array.BYTES_PER_ELEMENT;
      for (let i = 0; i < count; i += 1) {
        const start = i * ORBIT_VALUES;
        const mass = orbits[start + 6] ?? 0;
        memory.write(orbit, orbits.subarray(start, start + 6));
        check(core.geo_state_from_orbit(orbit, center.mass + mass, body));
        for (let k = 0; k < STATE_VALUES; k += 1) {
          bodies[i * BODY_VALUES + k] = memory.read(body, k) + (offset[k] ?? 0);
        }
        bodies[i * BODY_VALUES + FIELD.mass] = mass;
        bodies[i * BODY_VALUES + FIELD.radius] = orbits[start + 7] ?? 0;
      }
      memory.withBodies(count, (address) => {
        memory.write(address, bodies);
        check(core.geo_add_many(simulation, SMALL, count, address));
      });
    }
    setTraits(core, memory, simulation, 1, system.traits ?? []);
    setMatter(core, memory, simulation, 1, system.matter ?? []);
    system.massive.forEach((body, i) =>
      setDisk(core, memory, simulation, i + 1, body.mass, body.disk),
    );
    applySettings(core, memory, simulation, settingsOf(system));

    return simulation;
  } catch (error) {
    core.geo_destroy(simulation);
    throw error;
  }
}

/**
 * Advances one simulation and sends its states. It runs inside the worker, but does not depend on
 * it. Each buffer it receives is a request for one more state, so it never gets far ahead of the
 * screen.
 */
export class SimulationRunner {
  buffersCreated = 0;
  private readonly core: CoreExports;
  private readonly memory: CoreMemory;
  private readonly post: Post;
  private readonly simulation: number;
  private readonly settings: ReturnType<typeof settingsOf>;
  private readonly saved: SavedState[] = [];
  private readonly unused: number[] = [];
  /** Copies of the simulation before and after each edit. Two edits in a row share one. */
  private readonly history: { readonly before: number; readonly after: number }[] = [];
  /** Edits of the history that are applied. The others were undone. */
  private applied = 0;
  /** How many times each copy appears in the history. */
  private readonly uses = new Map<number, number>();
  /** Buffers received while the simulation is stopped. */
  private readonly waiting: ArrayBuffer[] = [];
  private pace: Pace;
  private list: BodyList;
  private listVersion = 0;
  /** The one of the core when `list` was read. */
  private revision = 0;
  private collisions: Collision[] = [];
  private epoch = 0;
  private serial = 0;
  private stopped = false;
  /** The bodies changed: the next state shows them without advancing in time. */
  private changed = true;
  private work = 1;

  constructor(core: CoreExports, system: SystemDescription | Snapshot, pace: Pace, post: Post) {
    this.core = core;
    this.memory = new CoreMemory(core);
    this.post = post;
    this.pace = pace;
    this.simulation = buildSystem(core, this.memory, system);
    this.settings = settingsOf(system);
    this.list = this.readList();
    this.revision = core.geo_revision(this.simulation);
    post({ type: 'bodies', list: this.list });
  }

  dispose(): void {
    const { core } = this;
    core.geo_destroy(this.simulation);
    for (const { simulation } of this.saved) core.geo_destroy(simulation);
    for (const simulation of [...this.unused, ...this.uses.keys()]) core.geo_destroy(simulation);
    core.geo_release(this.memory.scratch);
  }

  /** Calculates the next state and sends it in the given buffer, or in a larger one. */
  fill(buffer: ArrayBuffer): void {
    if (this.stopped) {
      this.waiting.push(buffer);
      return;
    }
    const { core, simulation } = this;
    const before = core.geo_time(simulation);
    const begin = performance.now();
    const status = this.changed ? 0 : this.advance(before + this.pace.days, begin);
    if (status < 0) {
      this.stopped = true;
      if (core.geo_time(simulation) === before) {
        this.waiting.push(buffer);
        this.reportStop(status);
        return;
      }
    }
    this.sendState(buffer, begin);
    if (status < 0) this.reportStop(status);
  }

  /** See the `continue` command. */
  continue(
    epoch: number,
    serial: number,
    pace: Pace,
    changes: readonly BodyChange[],
    history?: HistoryAction,
    save = false,
  ): void {
    this.restore(serial);
    this.epoch = epoch;
    this.pace = pace;
    let added: number[] = [];
    let error: string | null = null;
    if (changes.length > 0 || history) {
      try {
        if (history === 'undo' || history === 'redo') this.travel(history);
        else added = history ? this.record(changes) : this.apply(changes);
        this.list = this.readList();
        this.revision = this.core.geo_revision(this.simulation);
        this.keepChanges();
        this.post({ type: 'bodies', list: this.list });
      } catch (reason) {
        // All the changes are accepted or none is.
        this.restore(serial);
        added = [];
        error = reason instanceof Error ? reason.message : String(reason);
      }
    }
    let snapshot: Snapshot | null = null;
    if (save) {
      const { core, memory, simulation, settings } = this;
      snapshot = readSnapshot(core, memory, simulation, settings);
      this.revision = core.geo_revision(simulation);
      this.keepChanges();
    }
    this.post({ type: 'continued', epoch, added, error, snapshot });
    this.stopped = false;
    for (const buffer of this.waiting.splice(0)) this.fill(buffer);
  }

  /** Advances until the given time or until the budget ends. */
  private advance(target: number, begin: number): number {
    const { core, simulation, pace } = this;
    const start = core.geo_time(simulation);
    while (performance.now() - begin < pace.delay);
    for (;;) {
      const sliceBegin = performance.now();
      const status = core.geo_advance(simulation, target, this.work);
      const now = performance.now();
      if (status !== INCOMPLETE) return status;
      const slice = now - sliceBegin;
      this.work = Math.min(
        Math.max(Math.round((this.work * SLICE) / Math.max(slice, 0.05)), 1),
        MAX_WORK,
      );
      const elapsed = now - begin;
      const progress = core.geo_time(simulation) > start;
      if (elapsed >= (progress ? pace.budget : Math.max(pace.budget, PATIENCE))) return status;
    }
  }

  private sendState(received: ArrayBuffer, begin: number): void {
    this.readCollisions();
    const { core, simulation, memory, list } = this;
    const { massive, small } = list;
    const length = STATE_VALUES * (massive.count + small.count);
    let buffer = received;
    if (buffer.byteLength < length * Float64Array.BYTES_PER_ELEMENT) {
      // Extra room, so that adding bodies one by one does not create a buffer each time.
      const room = STATE_VALUES * (massive.count + Math.ceil(small.count * 1.1) + 64);
      buffer = new ArrayBuffer(room * Float64Array.BYTES_PER_ELEMENT);
      this.buffersCreated += 1;
    }
    const target = new Float64Array(buffer);
    let offset = 0;
    for (const [kind, { count }] of [[MASSIVE, massive] as const, [SMALL, small] as const]) {
      for (let field = 0; field < STATE_VALUES; field += 1) {
        memory.copyDoubles(core.geo_field(simulation, kind, field), count, target, offset);
        offset += count;
      }
    }
    check(core.geo_calculate_totals(simulation, MASSIVE, memory.scratch));
    const total = (index: number) => memory.read(memory.scratch, index);
    const collisions = this.collisions.splice(0);
    const physicsTime = performance.now() - begin;

    this.serial += 1;
    this.save();
    const message: StateMessage = {
      type: 'state',
      epoch: this.epoch,
      serial: this.serial,
      bodies: list.version,
      time: core.geo_time(simulation),
      duration: this.changed ? 0 : this.pace.duration,
      physicsTime,
      momentum: [total(1), total(2), total(3)],
      angularMomentum: [total(4), total(5), total(6)],
      energy: total(7) + total(8),
      warnings: check(core.geo_check_validity(simulation)),
      collisions,
      clocks: readClocks(core, memory, simulation),
      disks: readDisks(core, memory, simulation, massive),
      buffersCreated: this.buffersCreated,
      buffer,
    };
    this.changed = false;
    this.post(message, [buffer]);
  }

  /** The impacts until this moment, which change the bodies. */
  private readCollisions(): void {
    const { core, simulation, memory } = this;
    this.collisions = [...takeCollisions(core, memory, simulation)];
    const revision = core.geo_revision(simulation);
    if (revision === this.revision) return;
    this.revision = revision;
    this.list = this.readList();
    this.post({ type: 'bodies', list: this.list });
  }

  private reportStop(status: number): void {
    this.post({
      type: 'stopped',
      epoch: this.epoch,
      time: this.core.geo_time(this.simulation),
      message: describeStatus(status),
    });
  }

  private save(): void {
    const reused =
      this.saved.length === SAVED_STATES ? this.saved.shift()?.simulation : this.unused.pop();
    const simulation = reused ?? this.core.geo_create();
    if (simulation === 0) throw new Error(describeStatus(-2));
    this.saved.push({ simulation, serial: this.serial, list: this.list, changed: false });
    check(this.core.geo_copy(simulation, this.simulation));
  }

  /** Stores the changes in the last saved state, so that a later command from it keeps them. */
  private keepChanges(): void {
    const state = this.saved.at(-1);
    if (!state) throw new Error('There is no saved state');
    check(this.core.geo_copy(state.simulation, this.simulation));
    state.list = this.list;
    state.changed = true;
    this.changed = true;
  }

  /** Goes back to a saved state and forgets the later ones. */
  private restore(serial: number): void {
    const index = this.saved.findIndex((state) => state.serial === serial);
    const state = this.saved[index];
    if (!state) throw new Error(`State ${serial} is no longer available`);
    for (const { simulation } of this.saved.splice(index + 1)) this.unused.push(simulation);
    check(this.core.geo_copy(this.simulation, state.simulation));
    this.list = state.list;
    this.revision = this.core.geo_revision(this.simulation);
    this.changed = state.changed;
  }

  /** Applies changes as an edit that can be undone. */
  private record(changes: readonly BodyChange[]): number[] {
    const { core, simulation, history } = this;
    const last = history[this.applied - 1]?.after;
    const same =
      last !== undefined &&
      core.geo_time(last) === core.geo_time(simulation) &&
      core.geo_revision(last) === core.geo_revision(simulation);
    const before = this.keep(same ? last : this.copy());
    let added: number[];
    try {
      added = this.apply(changes);
    } catch (error) {
      this.release(before);
      throw error;
    }
    const forgotten = history.splice(this.applied);
    history.push({ before, after: this.keep(this.copy()) });
    if (history.length > HISTORY_LENGTH) forgotten.push(...history.splice(0, 1));
    this.applied = history.length;
    for (const entry of forgotten) {
      this.release(entry.before);
      this.release(entry.after);
    }
    return added;
  }

  private travel(direction: 'undo' | 'redo'): void {
    const entry = this.history[direction === 'undo' ? this.applied - 1 : this.applied];
    if (!entry) throw new Error(`There is nothing to ${direction}`);
    check(this.core.geo_copy(this.simulation, direction === 'undo' ? entry.before : entry.after));
    this.applied += direction === 'undo' ? -1 : 1;
  }

  private copy(): number {
    const copy = this.unused.pop() ?? this.core.geo_create();
    if (copy === 0) throw new Error(describeStatus(-2));
    check(this.core.geo_copy(copy, this.simulation));
    return copy;
  }

  private keep(copy: number): number {
    this.uses.set(copy, (this.uses.get(copy) ?? 0) + 1);
    return copy;
  }

  private release(copy: number): void {
    const left = (this.uses.get(copy) ?? 0) - 1;
    if (left > 0) {
      this.uses.set(copy, left);
      return;
    }
    this.uses.delete(copy);
    this.unused.push(copy);
  }

  private apply(changes: readonly BodyChange[]): number[] {
    const { core, simulation, memory } = this;
    const added: number[] = [];
    for (const change of changes) {
      if (change.type === 'remove') {
        check(core.geo_remove(simulation, change.id));
        continue;
      }
      if (change.type === 'traits') {
        setTraits(core, memory, simulation, change.firstId, change.traits);
        continue;
      }
      if (change.type === 'sizes') {
        change.ids.forEach((id, i) => {
          check(core.geo_get_traits(simulation, id, memory.scratch));
          memory.write(memory.scratch, [change.scales[i] ?? 0, change.powers[i] ?? 0]);
          check(core.geo_set_traits(simulation, id, 1, memory.scratch));
        });
        continue;
      }
      if (change.type === 'matter') {
        setMatter(core, memory, simulation, change.id, [change.matter]);
        continue;
      }
      if (change.type === 'disk') {
        const { id, disk } = change;
        check(core.geo_get(simulation, id, memory.scratch));
        const whole = memory.read(memory.scratch, 6);
        if (disk) setDisk(core, memory, simulation, id, whole, disk);
        else writeDisk(core, memory, simulation, { id, mass: 0, momentum: [0, 0, 0] });
        continue;
      }
      if (change.type === 'clocks') {
        this.setClocks(change.ids, change.keep);
        continue;
      }
      if (change.type === 'kind') {
        check(core.geo_set_kind(simulation, change.id, KINDS[change.kind]));
        continue;
      }
      memory.write(memory.scratch, toArray(change.body));
      if (change.type === 'set') {
        check(core.geo_set(simulation, change.id, memory.scratch));
        setShape(core, memory, simulation, change.id, change.body);
      } else {
        const kind = KINDS[change.kind];
        const id = check(core.geo_add_many(simulation, kind, 1, memory.scratch));
        if (kind === MASSIVE) setShape(core, memory, simulation, id, change.body);
        if (change.traits) setTraits(core, memory, simulation, id, [change.traits]);
        if (change.matter) setMatter(core, memory, simulation, id, [change.matter]);
        if (kind === MASSIVE)
          setDisk(core, memory, simulation, id, change.body.mass, change.body.disk);
        added.push(id);
      }
    }
    return added;
  }

  /** See the `clocks` change. */
  private setClocks(ids: readonly number[], keep: boolean): void {
    const { core, simulation, memory } = this;
    const time = core.geo_time(simulation);
    const old = keep ? readClocks(core, memory, simulation) : [];
    const clocks = [...new Set(ids)].map(
      (id) => old.find((clock) => clock.id === id) ?? { id, since: time, until: time, delay: 0 },
    );
    if (clocks.length > MAX_CLOCKS) throw new Error(`There are only ${MAX_CLOCKS} clocks`);
    for (let place = 0; place < MAX_CLOCKS; place += 1) {
      const clock = clocks[place] ?? { id: 0, since: time, until: time, delay: 0 };
      writeClock(core, memory, simulation, { ...clock, place });
    }
  }

  private readList(): BodyList {
    this.listVersion += 1;
    return {
      version: this.listVersion,
      massive: this.readGroup(MASSIVE),
      small: this.readGroup(SMALL),
    };
  }

  private readGroup(kind: Kind): BodyGroup {
    const { core, simulation, memory } = this;
    const count = core.geo_count(simulation, kind);
    const mass = new Float64Array(count);
    const radius = new Float64Array(count);
    memory.copyDoubles(core.geo_field(simulation, kind, FIELD.mass), count, mass, 0);
    memory.copyDoubles(core.geo_field(simulation, kind, FIELD.radius), count, radius, 0);
    const traits = core.geo_all_traits(simulation, kind);
    const matter = core.geo_all_matter(simulation, kind);
    const spin = new Float64Array(3 * count);
    for (let i = 0; i < count; i += 1) {
      memory.copyDoubles(matter + i * MATTER_BYTES, 3, spin, 3 * i);
    }
    return {
      count,
      ids: memory.copyIntegers(core.geo_ids(simulation, kind), count),
      mass,
      radius,
      center: memory.readColumn(traits + 16, count, TRAITS_BYTES),
      origin: memory.readColumn(traits + 20, count, TRAITS_BYTES),
      material: memory.readColumn(matter + 24, count, MATTER_BYTES),
      spin,
    };
  }
}

/** Time that the core needs to advance a system by some days, in milliseconds. */
export function measureSystem(core: CoreExports, system: SystemDescription, days: number): number {
  const memory = new CoreMemory(core);
  const simulation = buildSystem(core, memory, system);
  core.geo_release(memory.scratch);
  check(core.geo_advance(simulation, 50, 0)); // The first steps include compilation.
  const begin = performance.now();
  check(core.geo_advance(simulation, 50 + days, 0));
  const milliseconds = performance.now() - begin;
  core.geo_destroy(simulation);
  return milliseconds;
}
