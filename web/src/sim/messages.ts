/** Messages sent by the simulation worker. */
export type WorkerMessage =
  | {
      type: 'ready';
      /** Period in days of an orbit at 1 AU around the Sun, calculated by the C core. */
      yearLength: number;
    }
  | { type: 'error'; message: string };
