import {
  BODY_VALUES,
  FIELD,
  MASSIVE,
  MATTER_BYTES,
  MAX_CLOCKS,
  RESOLVE_COLLISIONS,
  SMALL,
  TRAITS_BYTES,
  describeStatus,
  type CoreExports,
  type CoreMemory,
  type Kind,
} from './core';
import {
  MATERIALS,
  type BodyGroup,
  type ClockReading,
  type DiskReading,
  type FragmentLimits,
  type HoleDisk,
  type LocalClock,
  type SystemDescription,
} from './messages';

/** Numbers of a flattened shape: its radius, J2, J4 and the pole. The radius of a sphere is 0. */
export const SHAPE_VALUES = 6;
/** Numbers of `geo_losses` in the core. */
export const LOSS_VALUES = 8;

/** The bodies of one kind, in the order of the simulation, which matters for rounding. */
export interface SavedGroup {
  readonly count: number;
  readonly ids: Int32Array<ArrayBuffer>;
  /** For each body, the values of `BodyValues`: see `FIELD` in the core. */
  readonly values: Float64Array<ArrayBuffer>;
  /** For each body, `seenScale` and `seenPower` of `BodyTraits`. */
  readonly seen: Float64Array<ArrayBuffer>;
  readonly center: Int32Array<ArrayBuffer>;
  readonly origin: Int32Array<ArrayBuffer>;
  readonly material: Int32Array<ArrayBuffer>;
  readonly spin: Float64Array<ArrayBuffer>;
}

/** What decides how a simulation continues, besides its bodies. */
interface Settings {
  readonly smallStep: number;
  readonly massLimit: number;
  readonly fragments: FragmentLimits | null;
  readonly collisions: boolean;
}

/**
 * Everything that a simulation needs to continue exactly in the same way. The one that it was read
 * from has to restart at that moment, see `geo_restart` in the core.
 */
export interface Snapshot extends Settings {
  readonly time: number;
  /** The identifier that the next body will receive. */
  readonly nextId: number;
  readonly losses: Float64Array<ArrayBuffer>;
  readonly massive: SavedGroup;
  readonly small: SavedGroup;
  /** Of the massive bodies, see `SHAPE_VALUES`. */
  readonly shapes: Float64Array<ArrayBuffer>;
  /** Files from before the clocks do not have them. */
  readonly clocks?: readonly LocalClock[] | undefined;
  /** Files from before the disks do not have them. */
  readonly disks?: readonly HoleDisk[] | undefined;
}

/** Checks a status of the core and turns errors into exceptions. */
export function check(status: number): number {
  if (status < 0) throw new Error(describeStatus(status));
  return status;
}

export const isSnapshot = (start: SystemDescription | Snapshot): start is Snapshot =>
  'nextId' in start;

export const settingsOf = (start: SystemDescription | Snapshot): Settings => ({
  smallStep: start.smallStep,
  massLimit: start.massLimit ?? 0,
  fragments: start.fragments ?? null,
  collisions: start.collisions ?? false,
});

/** Reads the clocks that travel with some bodies. */
export function readClocks(
  core: CoreExports,
  memory: CoreMemory,
  simulation: number,
): readonly ClockReading[] {
  const { scratch } = memory;
  return Array.from({ length: MAX_CLOCKS }, (_, place): ClockReading => {
    check(core.geo_get_clock(simulation, place, scratch));
    const [since, until, delay, rate] = [0, 1, 2, 3].map((k) => memory.read(scratch, k)) as [
      number,
      number,
      number,
      number,
    ];
    const [id = 0, running = 0] = memory.copyIntegers(scratch + 32, 2);
    return { place, id, since, until, delay, rate, running: running !== 0 };
  }).filter(({ id }) => id !== 0);
}

/** Puts a clock in its place. With the identifier 0, the place becomes free. */
export function writeClock(
  core: CoreExports,
  memory: CoreMemory,
  simulation: number,
  { place, id, since, until, delay }: LocalClock,
): void {
  memory.write(memory.scratch, [since, until, delay, 0]);
  memory.writeIntegers(memory.scratch + 32, [id, 0]);
  check(core.geo_set_clock(simulation, place, memory.scratch));
}

const HOLE = MATERIALS.indexOf('hole');

/** Reads the disks of the black holes among the massive bodies. */
export function readDisks(
  core: CoreExports,
  memory: CoreMemory,
  simulation: number,
  { ids, material }: Pick<BodyGroup, 'ids' | 'material'>,
): readonly DiskReading[] {
  const { scratch } = memory;
  const disks: DiskReading[] = [];
  ids.forEach((id, i) => {
    if (material[i] !== HOLE) return;
    check(core.geo_get_disk(simulation, id, scratch));
    const value = (k: number) => memory.read(scratch, k);
    if (!(value(0) > 0)) return;
    const momentum = [value(1), value(2), value(3)] as const;
    disks.push({
      id,
      mass: value(0),
      momentum,
      radius: value(4),
      rate: value(5),
      fed: value(6) !== 0,
    });
  });
  return disks;
}

/** Gives a disk to a black hole, instead of the one that it has. */
export function writeDisk(
  core: CoreExports,
  memory: CoreMemory,
  simulation: number,
  { id, mass, momentum, fed }: HoleDisk,
): void {
  memory.write(memory.scratch, [mass, ...momentum, 0, 0, fed ? 1 : 0]);
  check(core.geo_set_disk(simulation, id, memory.scratch));
}

/** Restarts a simulation and reads all of it. */
export function readSnapshot(
  core: CoreExports,
  memory: CoreMemory,
  simulation: number,
  settings: Settings,
): Snapshot {
  check(core.geo_restart(simulation));
  const { scratch } = memory;
  const read = (count: number) => {
    const values = new Float64Array(count);
    memory.copyDoubles(scratch, count, values, 0);
    return values;
  };
  check(core.geo_get_losses(simulation, scratch));
  const losses = read(LOSS_VALUES);
  const massive = readGroup(core, memory, simulation, MASSIVE);
  const shapes = new Float64Array(SHAPE_VALUES * massive.count);
  massive.ids.forEach((id, i) => {
    check(core.geo_get_shape(simulation, id, scratch));
    shapes.set(read(SHAPE_VALUES), SHAPE_VALUES * i);
  });
  return {
    ...settings,
    time: core.geo_time(simulation),
    nextId: core.geo_next_id(simulation),
    losses,
    massive,
    shapes,
    small: readGroup(core, memory, simulation, SMALL),
    clocks: readClocks(core, memory, simulation).map(({ place, id, since, until, delay }) => ({
      place,
      id,
      since,
      until,
      delay,
    })),
    disks: readDisks(core, memory, simulation, massive).map(({ id, mass, momentum, fed }) => ({
      id,
      mass,
      momentum,
      fed,
    })),
  };
}

function readGroup(
  core: CoreExports,
  memory: CoreMemory,
  simulation: number,
  kind: Kind,
): SavedGroup {
  const count = core.geo_count(simulation, kind);
  const values = new Float64Array(BODY_VALUES * count);
  const column = new Float64Array(count);
  for (const field of Object.values(FIELD)) {
    memory.copyDoubles(core.geo_field(simulation, kind, field), count, column, 0);
    column.forEach((value, i) => (values[BODY_VALUES * i + field] = value));
  }
  const traits = core.geo_all_traits(simulation, kind);
  const matter = core.geo_all_matter(simulation, kind);
  const seen = new Float64Array(2 * count);
  const spin = new Float64Array(3 * count);
  for (let i = 0; i < count; i += 1) {
    memory.copyDoubles(traits + i * TRAITS_BYTES, 2, seen, 2 * i);
    memory.copyDoubles(matter + i * MATTER_BYTES, 3, spin, 3 * i);
  }
  return {
    count,
    ids: memory.copyIntegers(core.geo_ids(simulation, kind), count),
    values,
    seen,
    center: memory.readColumn(traits + 16, count, TRAITS_BYTES),
    origin: memory.readColumn(traits + 20, count, TRAITS_BYTES),
    material: memory.readColumn(matter + 24, count, MATTER_BYTES),
    spin,
  };
}

/** Fills a new simulation of the core with a snapshot. The core checks every value. */
export function writeSnapshot(
  core: CoreExports,
  memory: CoreMemory,
  simulation: number,
  snapshot: Snapshot,
): void {
  const { scratch } = memory;
  memory.write(scratch, snapshot.losses);
  check(core.geo_begin(simulation, snapshot.time, snapshot.nextId, scratch));
  for (const [kind, group] of [
    [MASSIVE, snapshot.massive],
    [SMALL, snapshot.small],
  ] as const) {
    const { count, ids, values, seen, center, origin, material, spin } = group;
    if (count === 0) continue;
    memory.withBytes(count * Int32Array.BYTES_PER_ELEMENT, (idsAddress) => {
      memory.writeIntegers(idsAddress, ids);
      memory.withBodies(count, (address) => {
        memory.write(address, values);
        check(core.geo_add_known(simulation, kind, count, idsAddress, address));
      });
    });
    ids.forEach((id, i) => {
      memory.write(scratch, seen.subarray(2 * i, 2 * i + 2));
      memory.writeIntegers(scratch + 16, [center[i] ?? 0, origin[i] ?? 0]);
      check(core.geo_set_traits(simulation, id, 1, scratch));
      memory.write(scratch, spin.subarray(3 * i, 3 * i + 3));
      memory.writeIntegers(scratch + 24, [material[i] ?? 0]);
      check(core.geo_set_matter(simulation, id, 1, scratch));
      const shape = snapshot.shapes.subarray(SHAPE_VALUES * i, SHAPE_VALUES * (i + 1));
      if (kind === SMALL || !shape[0]) return;
      memory.write(scratch, shape);
      check(core.geo_set_shape(simulation, id, scratch));
    });
  }
  for (const clock of snapshot.clocks ?? []) writeClock(core, memory, simulation, clock);
  for (const disk of snapshot.disks ?? []) writeDisk(core, memory, simulation, disk);
}

/** Applies the settings, the last ones that a new simulation needs. */
export function applySettings(
  core: CoreExports,
  memory: CoreMemory,
  simulation: number,
  { smallStep, massLimit, fragments, collisions }: Settings,
): void {
  check(core.geo_set_small_step(simulation, smallStep));
  check(core.geo_set_mass_limit(simulation, massLimit));
  if (fragments) {
    const { each, total, seed, stream, streamTotal } = fragments;
    memory.writeIntegers(memory.scratch, [each, total, seed, stream, streamTotal]);
    check(core.geo_set_fragments(simulation, memory.scratch));
  }
  if (collisions) check(core.geo_set_collisions(simulation, RESOLVE_COLLISIONS));
}
