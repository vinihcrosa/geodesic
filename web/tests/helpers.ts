import { readFile } from 'node:fs/promises';
import { vi } from 'vitest';
import { SimulationClient, type SimulationOptions } from '../src/sim/client';
import { instantiateCore, type CoreExports } from '../src/sim/core';
import {
  ORBIT_VALUES,
  type BodyGroup,
  type Pace,
  type WorkerCommand,
  type WorkerMessage,
} from '../src/sim/messages';
import { createRandom } from '../src/random';
import { Belt, LARGEST_BELT } from '../src/sim/belt';
import { PathFinder } from '../src/sim/preview';
import { SimulationRunner } from '../src/sim/runner';

/** The value, or an error when it does not exist. */
export function defined<T>(value: T | null | undefined): T {
  if (value === null || value === undefined) throw new Error('Expected a value');
  return value;
}

/** A list of bodies with some masses, for states that no simulation calculated. */
export function createGroup(mass: number[]): BodyGroup {
  const count = mass.length;
  return {
    count,
    ids: Int32Array.from(mass, (_, i) => i),
    mass: Float64Array.from(mass),
    radius: new Float64Array(count),
    center: new Int32Array(count),
    origin: new Int32Array(count),
    material: new Int32Array(count),
    spin: new Float64Array(3 * count),
  };
}

/** Loads a build of the C core from the disk. */
export async function loadCoreFile(name = 'geodesic'): Promise<CoreExports> {
  const url = new URL(`../src/sim/generated/${name}.wasm`, import.meta.url);
  return instantiateCore(await readFile(url));
}

/** Runs the same code as the worker, one message at a time and when the test says so. */
export class ManualWorker {
  onmessage: ((event: { data: WorkerMessage }) => void) | null = null;
  private readonly core: CoreExports;
  private runner: SimulationRunner | null = null;
  /** Every state reaches its time, whatever the computer needs for it. */
  patient = false;
  private readonly received: WorkerCommand[] = [];
  private readonly results: WorkerMessage[] = [];

  constructor(core: CoreExports) {
    this.core = core;
  }

  postMessage(command: WorkerCommand, transfer: Transferable[] = []): void {
    this.received.push(structuredClone(command, { transfer }));
    if (command.type === 'load' || command.type === 'create') queueMicrotask(() => this.run());
  }

  terminate(): void {
    this.runner?.dispose();
    this.runner = null;
  }

  private paceOf({ pace }: { readonly pace: Pace }): Pace {
    return this.patient ? { ...pace, budget: 1e9 } : pace;
  }

  /** Executes the commands received until now, then delivers the answers. */
  run(): void {
    const post = (message: WorkerMessage, transfer: Transferable[] = []) => {
      this.results.push(structuredClone(message, { transfer }));
    };
    for (const command of this.received.splice(0)) {
      if (command.type === 'load') post({ type: 'ready', yearLength: 0 });
      if (command.type === 'create') {
        try {
          const pace = this.paceOf(command);
          this.runner = new SimulationRunner(this.core, command.system, pace, post);
          post({ type: 'created' });
        } catch (error) {
          post({ type: 'error', message: (error as Error).message });
        }
      }
      if (command.type === 'fill') this.runner?.fill(command.buffer);
      if (command.type === 'continue') {
        const { epoch, serial, changes, history, save } = command;
        this.runner?.continue(epoch, serial, this.paceOf(command), changes, history, save);
      }
      if (command.type === 'path') {
        const finder = new PathFinder(this.core, command.query);
        finder.run(Infinity);
        post(finder.message);
        finder.dispose();
      }
    }
    for (const data of this.results.splice(0)) this.onmessage?.({ data });
  }
}

/** Real seconds between frames. */
export const FRAME = 1 / 60;

/** Starts a simulation whose worker only works when the test calls `run`. */
export async function startSimulation(core: CoreExports, options: SimulationOptions) {
  const worker = new ManualWorker(core);
  vi.stubGlobal(
    'Worker',
    vi.fn(function () {
      return worker;
    }),
  );
  try {
    return { client: await SimulationClient.start(options), worker };
  } finally {
    vi.unstubAllGlobals();
  }
}

/** Random asteroids between 2.1 and 3.3 AU. */
export function createBelt(count: number, seed: number): Float64Array<ArrayBuffer> {
  const random = createRandom(seed);
  const rayleigh = (sigma: number) => sigma * Math.sqrt(-2 * Math.log(1 - random()));
  const turn = 2 * Math.PI;
  const degree = Math.PI / 180;
  const orbits = new Float64Array(count * ORBIT_VALUES);
  for (let i = 0; i < count; i += 1) {
    orbits.set(
      [
        2.1 + 1.2 * random(),
        Math.min(rayleigh(0.09), 0.3),
        Math.min(rayleigh(5), 30) * degree,
        turn * random(),
        turn * random(),
        turn * random(),
      ],
      i * ORBIT_VALUES,
    );
  }
  return orbits;
}

/** The real belt, from the files of the application. */
export async function readBelt(count = LARGEST_BELT): Promise<Belt> {
  const parts = [1, 2].map(async (part) => {
    const file = await readFile(new URL(`../public/belt/asteroids-${part}.bin`, import.meta.url));
    return new Uint8Array(file).buffer;
  });
  return new Belt(await Promise.all(parts), count);
}
