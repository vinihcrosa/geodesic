/** Messages received by the simulation worker. */
export type WorkerCommand =
  | {
      type: 'load';
      /** Uses the build with SIMD instructions. */
      simd: boolean;
    }
  | {
      /** Creates the asteroid belt of the Phase 0 prototype. */
      type: 'create';
      bodies: number;
      seed: number;
    }
  | {
      /** Advances the simulation and writes the new state in the given buffer. */
      type: 'advance';
      dt: number;
      steps: number;
      buffer: ArrayBuffer;
    }
  | {
      /** Measures the simulation alone, without affecting the one on screen. */
      type: 'measure';
      bodies: number;
      seed: number;
      dt: number;
    };

/** Messages sent by the simulation worker. */
export type WorkerMessage =
  | {
      type: 'ready';
      /** Period in days of an orbit at 1 AU around the Sun, calculated by the C core. */
      yearLength: number;
    }
  | { type: 'created' }
  | {
      type: 'snapshot';
      /** Simulated time in days. */
      time: number;
      /** Time spent in physics, in milliseconds. */
      physicsTime: number;
      /** Positions in AU: x, y and z of the massive bodies, then of the small ones. */
      buffer: ArrayBuffer;
    }
  | { type: 'measured'; steps: number; stepTime: number }
  | { type: 'error'; message: string };
