import type { Snapshot } from './snapshot';

/** The x, y and z of a vector. */
export type Triple = readonly [number, number, number];

/** Flattening of the gravity field of a planet, see `geo_shape` in the core. */
export interface BodyShape {
  /** In AU, the one that the values of `j2` and `j4` refer to. */
  readonly radius: number;
  readonly j2: number;
  readonly j4: number;
  /** Direction of the axis of rotation, towards the north. */
  readonly pole: Triple;
}

/** The disk of gas that a black hole starts with, see "Disk" in docs/physics.md. */
export interface DiskStart {
  /** In solar masses. It is a part of the mass of the hole. */
  readonly mass: number;
  /** Mean radius in AU. */
  readonly radius: number;
  /** Direction of its axis. The gas turns around it like the Earth around the north. */
  readonly axis: Triple;
  /** Gas from outside replaces what falls into the hole, so it does not fade. */
  readonly fed?: boolean;
}

/** Position, velocity, mass and radius, in AU, days and solar masses. */
export interface BodyValues {
  readonly position: Triple;
  readonly velocity: Triple;
  readonly mass: number;
  readonly radius: number;
  /**
   * Only massive bodies have a shape. Without it they are spheres. A `set` keeps the shape when this
   * is undefined, and makes a sphere when it is null.
   */
  readonly shape?: BodyShape | null | undefined;
  /** Only for a black hole that is new. */
  readonly disk?: DiskStart | undefined;
}

/** What decides with which radius a body collides, see `geo_traits` in the core. */
export interface BodyTraits {
  /** The radius on screen is `seenScale * radius ** seenPower`, or the real one if this is zero. */
  readonly seenScale: number;
  readonly seenPower: number;
  /** Identifier of the planet that the body belongs to, or zero. */
  readonly center: number;
  readonly origin: Origin;
}

/**
 * Where a body comes from, in the order of `geo_origin` in the core: the user added or changed it,
 * it belongs to the original system, an impact threw it, or it is a part of a body that a tide tore
 * apart.
 */
export const ORIGINS = ['added', 'native', 'fragment', 'stream'] as const;
export type Origin = (typeof ORIGINS)[number];

/** What a body is made of. The order is the one of `geo_material` in the core. */
export const MATERIALS = ['rock', 'carbon', 'metal', 'ice', 'gas', 'plasma', 'hole'] as const;
export type Material = (typeof MATERIALS)[number];

/** What matters in an impact, besides mass and radius. */
export interface BodyMatter {
  readonly material: Material;
  /** Angular momentum of the rotation, in solar mass * AU^2 / day. */
  readonly spin: Triple;
}

/**
 * Why the motion around a black hole is not exact now, as the bits of `geo_warning` in the core: two
 * black holes of similar mass, a heavy body next to one, or a massive body that is too fast.
 */
export const WARNINGS = ['comparable-holes', 'heavy-companion', 'too-fast'] as const;
export type Warning = (typeof WARNINGS)[number];

/** A clock that travels with a body, see `geo_clock` in the core. Times are in days. */
export interface LocalClock {
  /** From 0 to `MAX_CLOCKS - 1`. */
  readonly place: number;
  /** Identifier of the body. */
  readonly id: number;
  /** Time of the simulation, which is the one of a distant observer, when the clock started. */
  readonly since: number;
  /** The current one, or the one when the body disappeared. */
  readonly until: number;
  /** How far the clock is behind the distant one since it started. */
  readonly delay: number;
}

/** A clock at one moment. */
export interface ClockReading extends LocalClock {
  /** How fast it goes compared with the distant one, from 0 to 1. */
  readonly rate: number;
  /** False after the body disappeared. */
  readonly running: boolean;
}

/** The disk around a black hole. */
export interface HoleDisk {
  /** Identifier of the hole. */
  readonly id: number;
  /** In solar masses. The mass of the hole includes it. */
  readonly mass: number;
  /** Angular momentum around the hole, in solar mass * AU^2 / day. */
  readonly momentum: Triple;
  /** What falls is replaced, see `DiskStart`. Files from before this do not have it. */
  readonly fed?: boolean | undefined;
}

/** A disk at one moment. */
export interface DiskReading extends HoleDisk {
  /** Mean radius in AU. */
  readonly radius: number;
  /** What falls from it into the hole, in solar masses per day. */
  readonly rate: number;
}

/** Results of an impact, in the order of `geo_outcome` in the core. */
export const OUTCOMES = [
  'passed',
  'merged',
  'bounced',
  'grazed',
  'eroded',
  'shattered',
  'captured',
  'torn',
  'settled',
] as const;
export type Outcome = (typeof OUTCOMES)[number];

/** An impact between two bodies, with their values before it. The first one stays. */
export interface Collision {
  /** In days. */
  readonly time: number;
  /** Where the surfaces touch, in AU, and the direction from the first body to the second one. */
  readonly position: Triple;
  readonly normal: Triple;
  /** Velocity of the second body relative to the first one. */
  readonly velocity: Triple;
  readonly ids: readonly [number, number];
  readonly masses: readonly [number, number];
  readonly radii: readonly [number, number];
  readonly materials: readonly [Material, Material];
  /** When the real surfaces touch, and the escape speed of both bodies together. */
  readonly speed: number;
  readonly escapeSpeed: number;
  /** Kinetic energy relative to the center of mass, in solar mass * AU^2 / day^2. */
  readonly energy: number;
  readonly outcome: Outcome;
  /** Mass that left as fragments and as dust, and the mean velocity of the dust. */
  readonly pieceMass: number;
  readonly dustMass: number;
  readonly dustVelocity: Triple;
  /**
   * The fragments have consecutive identifiers, and come from the first or the second body. When a
   * hole captures the gas of a torn body, or its disk receives it, `pieces` is how many parts of it
   * are in this report.
   */
  readonly pieces: number;
  readonly firstPiece: number;
  readonly source: 0 | 1;
}

/** How many fragments there can be, see `geo_fragment_limits` in the core. */
export interface FragmentLimits {
  readonly each: number;
  readonly total: number;
  readonly seed: number;
  /** Parts of each body that a tide tears apart, and of all of them. */
  readonly stream: number;
  readonly streamTotal: number;
}

/** Numbers that describe each small body in `SystemDescription.smallOrbits`. */
export const ORBIT_VALUES = 8;

/** Initial state of a simulation. */
export interface SystemDescription {
  readonly massive: readonly BodyValues[];
  /**
   * Small bodies in orbit around the first massive one. For each one: semi-major axis (AU),
   * eccentricity, inclination, longitude of the ascending node, argument of the pericenter, mean
   * anomaly (radians), mass (solar masses) and radius (AU).
   */
  readonly smallOrbits: Float64Array<ArrayBuffer>;
  /** Longest step of the small bodies, in days. */
  readonly smallStep: number;
  /**
   * For the massive bodies and then the small ones, which receive the identifiers 1, 2, 3 and so
   * on. The others collide with their real radii.
   */
  readonly traits?: readonly BodyTraits[] | undefined;
  /** In the same order. The others are made of rock and do not rotate. */
  readonly matter?: readonly BodyMatter[] | undefined;
  /** Bodies that touch merge or bounce. Without it they pass through each other. */
  readonly collisions?: boolean | undefined;
  /** A small body that grows over this mass attracts the others. */
  readonly massLimit?: number | undefined;
  /** Without it, everything that leaves in an impact is dust. */
  readonly fragments?: FragmentLimits | undefined;
}

/** A change made by the user. Added bodies receive their identifier in the answer. */
export type BodyChange =
  | {
      type: 'add';
      kind: 'massive' | 'small';
      body: BodyValues;
      traits?: BodyTraits;
      matter?: BodyMatter;
    }
  | { type: 'set'; id: number; body: BodyValues }
  | { type: 'kind'; id: number; kind: 'massive' | 'small' }
  | { type: 'traits'; firstId: number; traits: readonly BodyTraits[] }
  | {
      /** Changes only the radii on screen of `BodyTraits`, for the bodies with these identifiers. */
      type: 'sizes';
      ids: Int32Array<ArrayBuffer>;
      scales: Float64Array<ArrayBuffer>;
      powers: Float64Array<ArrayBuffer>;
    }
  | { type: 'matter'; id: number; matter: BodyMatter }
  | { type: 'remove'; id: number }
  /** Gives a black hole another disk, or takes it away. */
  | { type: 'disk'; id: number; disk: DiskStart | null }
  | {
      /**
       * Gives a new clock to some bodies, all of them with the current time, and takes the other
       * clocks away. With `keep`, the bodies that had one go on with it.
       */
      type: 'clocks';
      ids: readonly number[];
      keep: boolean;
    };

/** Edits that can be undone. The oldest ones are forgotten. */
export const HISTORY_LENGTH = 12;

/**
 * What a `continue` does with the history: stores its changes as one edit, or goes to the state
 * before the last edit or after the next one, instead of applying changes.
 */
export type HistoryAction = 'record' | 'undo' | 'redo';

/** Asks for the path of a body that does not exist yet. */
export interface PathQuery {
  readonly serial: number;
  /** The massive bodies at the start. They are named by their place in this list. */
  readonly system: SystemDescription;
  readonly kind: 'massive' | 'small';
  readonly body: BodyValues;
  /** The center is an identifier: the place in the list plus one. */
  readonly traits: BodyTraits;
  readonly matter: BodyMatter;
  /** The path is relative to this body. */
  readonly reference: number;
  /** In days. */
  readonly horizon: number;
}

/** Where a path hits a body. Places are relative to the reference. */
export interface PathImpact {
  readonly body: number;
  /** In days from the start. */
  readonly time: number;
  /** When the real surfaces touch, in AU per day. */
  readonly speed: number;
  /** The other body is a black hole, and this one disappears in it. */
  readonly captured: boolean;
  /** The tide of the other body tears this one apart before they touch. */
  readonly torn: boolean;
  /** Between the centers of both bodies, in AU. */
  readonly distance: number;
  /** Where the surfaces touch, and the center of the other body. */
  readonly position: Triple;
  readonly place: Triple;
}

/** The part of a path that is already calculated. */
export interface PathMessage {
  type: 'path';
  serial: number;
  /** For each point, its time and its place relative to the reference. See `PATH_VALUES`. */
  points: Float64Array;
  /** For each body, the moment when the path is closest to it. */
  closest: readonly {
    readonly body: number;
    readonly time: number;
    readonly distance: number;
    /** Of the path and of the other body. */
    readonly position: Triple;
    readonly place: Triple;
  }[];
  impact: PathImpact | null;
  done: boolean;
}

/** How the worker advances. */
export interface Pace {
  /** Simulated days between one state and the next one. */
  readonly days: number;
  /** Real seconds that each state represents on screen. */
  readonly duration: number;
  /** Time that the physics may use for each state, in milliseconds. */
  readonly budget: number;
  /** Wastes this time in each state, in milliseconds. Only for tests of slow computers. */
  readonly delay: number;
}

/** What does not change while the list of bodies is the same. */
export interface BodyList {
  /** Different for each list. */
  readonly version: number;
  readonly massive: BodyGroup;
  readonly small: BodyGroup;
}

export interface BodyGroup {
  readonly count: number;
  readonly ids: Int32Array<ArrayBuffer>;
  readonly mass: Float64Array<ArrayBuffer>;
  readonly radius: Float64Array<ArrayBuffer>;
  /** See `BodyTraits`. */
  readonly center: Int32Array<ArrayBuffer>;
  /** Index in `ORIGINS`. */
  readonly origin: Int32Array<ArrayBuffer>;
  /** Index in `MATERIALS`. */
  readonly material: Int32Array<ArrayBuffer>;
  /** See `BodyMatter`: three numbers for each body. */
  readonly spin: Float64Array<ArrayBuffer>;
}

/** Messages received by the simulation worker. */
export type WorkerCommand =
  | {
      type: 'load';
      /** Uses the build with SIMD instructions. */
      simd: boolean;
    }
  | { type: 'create'; system: SystemDescription | Snapshot; pace: Pace }
  | {
      /** Gives a buffer to the worker, which returns it with the next state. */
      type: 'fill';
      buffer: ArrayBuffer;
    }
  | {
      /**
       * Goes back to a state that is still on screen, applies changes and continues from there.
       * States sent from then on carry the new epoch: older ones no longer count.
       */
      type: 'continue';
      epoch: number;
      serial: number;
      pace: Pace;
      changes: readonly BodyChange[];
      history?: HistoryAction | undefined;
      /** Asks for everything that is needed to continue from here in another moment. */
      save?: boolean | undefined;
    }
  | { type: 'path'; query: PathQuery }
  | {
      /** Measures a system alone, without affecting the one on screen. */
      type: 'measure';
      system: SystemDescription;
      days: number;
    };

export interface StateMessage {
  type: 'state';
  epoch: number;
  serial: number;
  /** Version of the list of bodies. */
  bodies: number;
  /** Simulated time in days. */
  time: number;
  /** Real seconds that pass on screen until this state, from the previous one. */
  duration: number;
  /** Time spent in physics, in milliseconds. */
  physicsTime: number;
  /** Energy of the massive bodies, in solar mass * AU^2 / day^2. */
  energy: number;
  /** Momentum of the massive bodies, in solar mass * AU / day. */
  momentum: Triple;
  /** Their angular momentum, in solar mass * AU^2 / day. */
  angularMomentum: Triple;
  /** Bits of `WARNINGS`. */
  warnings: number;
  /** The impacts since the previous state, in the order of time. */
  collisions: readonly Collision[];
  clocks: readonly ClockReading[];
  disks: readonly DiskReading[];
  /** Buffers created since the simulation started. It stops growing in normal operation. */
  buffersCreated: number;
  /**
   * For the massive bodies and then for the small ones: every x, every y, every z and the same
   * for the velocity.
   */
  buffer: ArrayBuffer;
}

/** Messages sent by the simulation worker. */
export type WorkerMessage =
  | {
      type: 'ready';
      /** Period in days of an orbit at 1 AU around the Sun, calculated by the C core. */
      yearLength: number;
    }
  | { type: 'created' }
  | { type: 'bodies'; list: BodyList }
  | StateMessage
  | {
      /** Answer to `continue`. The identifiers are those of the added bodies, in order. */
      type: 'continued';
      epoch: number;
      added: readonly number[];
      /** Why the changes were rejected, or null. The simulation continues without them. */
      error: string | null;
      snapshot: Snapshot | null;
    }
  | {
      /** The physics cannot continue after this time. A `continue` with changes may solve it. */
      type: 'stopped';
      epoch: number;
      time: number;
      message: string;
    }
  | PathMessage
  | { type: 'measured'; days: number; milliseconds: number }
  | { type: 'error'; message: string };
