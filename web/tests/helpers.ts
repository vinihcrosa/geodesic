import { readFile } from 'node:fs/promises';
import { vi } from 'vitest';
import { SimulationClient, type SimulationOptions } from '../src/sim/client';
import { instantiateCore, type CoreExports } from '../src/sim/core';
import type { WorkerCommand, WorkerMessage } from '../src/sim/messages';
import { SimulationRunner } from '../src/sim/runner';

/** The value, or an error when it does not exist. */
export function defined<T>(value: T | null | undefined): T {
  if (value === null || value === undefined) throw new Error('Expected a value');
  return value;
}

/** Loads a build of the C core from the disk. */
export async function loadCoreFile(name = 'geodesic'): Promise<CoreExports> {
  const url = new URL(`../src/sim/generated/${name}.wasm`, import.meta.url);
  return instantiateCore(await readFile(url));
}

/** Runs the same code as the worker, one message at a time and when the test says so. */
class ManualWorker {
  onmessage: ((event: { data: WorkerMessage }) => void) | null = null;
  private readonly core: CoreExports;
  private runner: SimulationRunner | null = null;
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

  /** Executes the commands received until now, then delivers the answers. */
  run(): void {
    const post = (message: WorkerMessage, transfer: Transferable[] = []) => {
      this.results.push(structuredClone(message, { transfer }));
    };
    for (const command of this.received.splice(0)) {
      if (command.type === 'load') post({ type: 'ready', yearLength: 0 });
      if (command.type === 'create') {
        this.runner = new SimulationRunner(this.core, command.system, command.pace, post);
        post({ type: 'created' });
      }
      if (command.type === 'fill') this.runner?.fill(command.buffer);
      if (command.type === 'continue') {
        this.runner?.continue(command.epoch, command.serial, command.pace, command.changes);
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
