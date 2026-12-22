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

/** Position, velocity, mass and radius, in AU, days and solar masses. */
export interface BodyValues {
  readonly position: Triple;
  readonly velocity: Triple;
  readonly mass: number;
  readonly radius: number;
  /** Only massive bodies have a shape. Without it they are spheres. A `set` does not change it. */
  readonly shape?: BodyShape | null | undefined;
}

/** What decides with which radius a body collides, see `geo_traits` in the core. */
export interface BodyTraits {
  /** The radius on screen is `seenScale * radius ** seenPower`, or the real one if this is zero. */
  readonly seenScale: number;
  readonly seenPower: number;
  /** Identifier of the planet that the body belongs to, or zero. */
  readonly center: number;
  /** It belongs to the original system and the user did not change it. */
  readonly native: boolean;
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
}

/** A change made by the user. Added bodies receive their identifier in the answer. */
export type BodyChange =
  | { type: 'add'; kind: 'massive' | 'small'; body: BodyValues }
  | { type: 'set'; id: number; body: BodyValues }
  | { type: 'traits'; firstId: number; traits: readonly BodyTraits[] }
  | { type: 'remove'; id: number };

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
}

/** Messages received by the simulation worker. */
export type WorkerCommand =
  | {
      type: 'load';
      /** Uses the build with SIMD instructions. */
      simd: boolean;
    }
  | { type: 'create'; system: SystemDescription; pace: Pace }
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
    }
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
    }
  | {
      /** The physics cannot continue after this time. A `continue` with changes may solve it. */
      type: 'stopped';
      epoch: number;
      time: number;
      message: string;
    }
  | { type: 'measured'; days: number; milliseconds: number }
  | { type: 'error'; message: string };
