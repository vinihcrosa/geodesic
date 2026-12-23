/** Interface version this application was written for. Must match geodesic.h. */
const INTERFACE_VERSION = 18;

/** Gravitational constant in AU, days and solar masses. Must match GEO_G. */
export const GRAVITY = 2.9591220828559115e-4;

/** Speed of light in AU per day. Must match GEO_SPEED_OF_LIGHT. */
export const LIGHT_SPEED = 173.1446326742403;

/** Radius of the horizon of a black hole with this mass, in AU, as `geo_horizon_radius`. */
export const horizonRadius = (mass: number): number => (2 * GRAVITY * mass) / LIGHT_SPEED ** 2;

/** Kinds of bodies, as in geo_kind. */
export const MASSIVE = 0;
export const SMALL = 1;
export type Kind = typeof MASSIVE | typeof SMALL;

/** Fields of a body, as in geo_field_index. A geo_body has the same values in the same order. */
export const FIELD = { x: 0, y: 1, z: 2, vx: 3, vy: 4, vz: 5, mass: 6, radius: 7 } as const;
export const BODY_VALUES = 8;
const BODY_BYTES = BODY_VALUES * Float64Array.BYTES_PER_ELEMENT;

/** Values of geo_set_collisions. */
export const REPORT_COLLISIONS = 1;
export const RESOLVE_COLLISIONS = 2;

/** Sizes in bytes of the structures of the core. */
export const TRAITS_BYTES = 24;
export const MATTER_BYTES = 32;
export const COLLISION_BYTES = 208;
/** As GEO_MAX_CLOCKS. */
export const MAX_CLOCKS = 4;
/** As GEO_MAX_DISKS. */
export const MAX_DISKS = 8;
/** As GEO_MAX_REPORTS. */
export const MAX_REPORTS = 256;

/** Values returned by geo_advance. Negative ones are errors. */
export const INCOMPLETE = 1;

const ERRORS: Record<number, string> = {
  [-1]: 'A value is not valid, or two massive bodies are in the same place',
  [-2]: 'There is not enough memory',
  [-3]: 'The body does not exist',
  [-4]: 'There are too many bodies',
  [-5]: 'Two massive bodies came too close to each other to continue',
};

export function describeStatus(status: number): string {
  return ERRORS[status] ?? `Unknown error ${status}`;
}

/** Functions exported by the C core. See core/include/geodesic/geodesic.h. */
export interface CoreExports {
  readonly memory: WebAssembly.Memory;
  readonly _initialize: () => void;
  readonly geo_interface_version: () => number;
  readonly geo_allocate: (bytes: number) => number;
  readonly geo_release: (address: number) => void;
  readonly geo_create: () => number;
  readonly geo_destroy: (simulation: number) => void;
  readonly geo_copy: (target: number, source: number) => number;
  readonly geo_time: (simulation: number) => number;
  readonly geo_revision: (simulation: number) => number;
  readonly geo_restart: (simulation: number) => number;
  readonly geo_next_id: (simulation: number) => number;
  readonly geo_begin: (simulation: number, time: number, nextId: number, losses: number) => number;
  readonly geo_add_known: (
    simulation: number,
    kind: Kind,
    count: number,
    ids: number,
    bodies: number,
  ) => number;
  readonly geo_get_shape: (simulation: number, id: number, shape: number) => number;
  readonly geo_advance: (simulation: number, time: number, maxWork: number) => number;
  readonly geo_set_small_step: (simulation: number, days: number) => number;
  readonly geo_add_many: (simulation: number, kind: Kind, count: number, bodies: number) => number;
  readonly geo_set: (simulation: number, id: number, body: number) => number;
  readonly geo_get: (simulation: number, id: number, body: number) => number;
  readonly geo_remove: (simulation: number, id: number) => number;
  readonly geo_set_kind: (simulation: number, id: number, kind: Kind) => number;
  readonly geo_set_shape: (simulation: number, id: number, shape: number) => number;
  readonly geo_set_traits: (
    simulation: number,
    first: number,
    count: number,
    traits: number,
  ) => number;
  readonly geo_get_traits: (simulation: number, id: number, traits: number) => number;
  readonly geo_set_matter: (
    simulation: number,
    first: number,
    count: number,
    matter: number,
  ) => number;
  readonly geo_all_traits: (simulation: number, kind: Kind) => number;
  readonly geo_all_matter: (simulation: number, kind: Kind) => number;
  readonly geo_set_collisions: (simulation: number, mode: number) => number;
  readonly geo_set_mass_limit: (simulation: number, mass: number) => number;
  readonly geo_set_fragments: (simulation: number, limits: number) => number;
  readonly geo_get_losses: (simulation: number, losses: number) => number;
  readonly geo_take_collisions: (simulation: number, collisions: number, max: number) => number;
  readonly geo_count: (simulation: number, kind: Kind) => number;
  readonly geo_field: (simulation: number, kind: Kind, field: number) => number;
  readonly geo_ids: (simulation: number, kind: Kind) => number;
  readonly geo_calculate_totals: (simulation: number, kind: Kind, totals: number) => number;
  readonly geo_check_validity: (simulation: number) => number;
  readonly geo_set_clock: (simulation: number, place: number, clock: number) => number;
  readonly geo_get_clock: (simulation: number, place: number, clock: number) => number;
  readonly geo_set_disk: (simulation: number, id: number, disk: number) => number;
  readonly geo_get_disk: (simulation: number, id: number, disk: number) => number;
  readonly geo_disk_momentum: (holeMass: number, radius: number) => number;
  readonly geo_calculate_field: (
    simulation: number,
    count: number,
    points: number,
    values: number,
  ) => number;
  readonly geo_orbital_period: (semiMajorAxis: number, mass: number) => number;
  readonly geo_state_from_orbit: (orbit: number, mass: number, body: number) => number;
}

/** Instantiates the physics core from its compiled bytes. */
export async function instantiateCore(bytes: BufferSource): Promise<CoreExports> {
  const { instance } = await WebAssembly.instantiate(bytes, {
    // Views over the memory are checked every time they are used, see `CoreMemory`.
    env: { emscripten_notify_memory_growth: () => undefined },
  });
  const core = instance.exports as unknown as CoreExports;
  core._initialize();
  const version = core.geo_interface_version();
  if (version !== INTERFACE_VERSION) {
    throw new Error(
      `The physics core has interface version ${version}, expected ${INTERFACE_VERSION}. ` +
        'Run "npm run core" to rebuild it.',
    );
  }
  return core;
}

/** Downloads and instantiates the physics core. */
export async function loadCore(url: string): Promise<CoreExports> {
  const response = await fetch(url).catch(() => null);
  if (!response?.ok) {
    throw new Error(
      `Could not download the physics core (${response ? `HTTP ${response.status}` : 'no connection'})`,
    );
  }
  return instantiateCore(await response.arrayBuffer());
}

/**
 * Access to the memory of the core. WebAssembly memory gets a new buffer when it grows, which
 * leaves every previous view without data, so views are created again when that happens.
 */
export class CoreMemory {
  private readonly core: CoreExports;
  private doubles = new Float64Array(0);
  private integers = new Int32Array(0);
  /** Room for one body, one orbit or the totals. */
  readonly scratch: number;

  constructor(core: CoreExports) {
    this.core = core;
    this.scratch = this.allocate(16 * Float64Array.BYTES_PER_ELEMENT);
  }

  private refresh(): void {
    const { buffer } = this.core.memory;
    if (this.doubles.buffer !== buffer) {
      this.doubles = new Float64Array(buffer);
      this.integers = new Int32Array(buffer);
    }
  }

  allocate(bytes: number): number {
    const address = this.core.geo_allocate(bytes);
    if (address === 0) throw new Error(describeStatus(-2));
    return address;
  }

  read(address: number, index = 0): number {
    this.refresh();
    return this.doubles[address / 8 + index] ?? NaN;
  }

  write(address: number, values: ArrayLike<number>): void {
    this.refresh();
    this.doubles.set(values, address / 8);
  }

  writeIntegers(address: number, values: ArrayLike<number>): void {
    this.refresh();
    this.integers.set(values, address / 4);
  }

  /** Copies numbers from the core to an array. */
  copyDoubles(address: number, count: number, target: Float64Array, offset: number): void {
    if (count === 0) return;
    this.refresh();
    target.set(this.doubles.subarray(address / 8, address / 8 + count), offset);
  }

  copyIntegers(address: number, count: number): Int32Array<ArrayBuffer> {
    this.refresh();
    return new Int32Array(this.integers.subarray(address / 4, address / 4 + count));
  }

  /** Reads the value at the same place of each structure of an array. */
  readColumn(address: number, count: number, bytes: number): Int32Array<ArrayBuffer> {
    this.refresh();
    const step = bytes / 4;
    return Int32Array.from({ length: count }, (_, i) => this.integers[address / 4 + i * step] ?? 0);
  }

  /** Runs a function with the address of temporary memory for some bodies. */
  withBodies<T>(count: number, action: (address: number) => T): T {
    return this.withBytes(count * BODY_BYTES, action);
  }

  withBytes<T>(bytes: number, action: (address: number) => T): T {
    const address = this.allocate(bytes);
    try {
      return action(address);
    } finally {
      this.core.geo_release(address);
    }
  }
}
