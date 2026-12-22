import { loadCore, type CoreExports } from './core';
import scalarUrl from './generated/geodesic-scalar.wasm?url';
import simdUrl from './generated/geodesic.wasm?url';
import type { WorkerCommand, WorkerMessage } from './messages';

/** Real time used by the isolated measurement, in milliseconds. */
const MEASUREMENT_TIME = 600;

let core: CoreExports | null = null;
let belt = 0;
/** View over the positions inside the WebAssembly memory. */
let positions = new Float64Array(0);

function send(message: WorkerMessage, transfer: Transferable[] = []): void {
  self.postMessage(message, { transfer });
}

function requireCore(): CoreExports {
  if (!core) throw new Error('The physics core is not loaded');
  return core;
}

function createBelt(bodies: number, seed: number): number {
  const created = requireCore().geo_belt_create(bodies, seed);
  if (created === 0) throw new Error(`Could not create a belt with ${bodies} bodies`);
  return created;
}

function advance(dt: number, steps: number, buffer: ArrayBuffer): void {
  const { geo_belt_step, geo_belt_positions, geo_belt_time, memory } = requireCore();
  const begin = performance.now();
  if (geo_belt_step(belt, dt, steps) !== 0) throw new Error('The physics step failed');
  const physicsTime = performance.now() - begin;

  const address = geo_belt_positions(belt);
  const target = new Float64Array(buffer);
  if (positions.buffer !== memory.buffer || positions.byteOffset !== address) {
    positions = new Float64Array(memory.buffer, address, target.length);
  }
  target.set(positions);
  send({ type: 'snapshot', time: geo_belt_time(belt), physicsTime, buffer }, [buffer]);
}

function measure(bodies: number, seed: number, dt: number): void {
  const { geo_belt_step, geo_belt_destroy } = requireCore();
  const temporary = createBelt(bodies, seed);
  const batch = 20;
  geo_belt_step(temporary, dt, batch); // The first steps include compilation.
  let steps = 0;
  const begin = performance.now();
  while (performance.now() - begin < MEASUREMENT_TIME) {
    geo_belt_step(temporary, dt, batch);
    steps += batch;
  }
  const stepTime = (performance.now() - begin) / steps;
  geo_belt_destroy(temporary);
  send({ type: 'measured', steps, stepTime });
}

async function execute(command: WorkerCommand): Promise<void> {
  switch (command.type) {
    case 'load':
      core = await loadCore(command.simd ? simdUrl : scalarUrl);
      send({ type: 'ready', yearLength: core.geo_orbital_period(1, 1) });
      break;
    case 'create':
      requireCore().geo_belt_destroy(belt);
      belt = createBelt(command.bodies, command.seed);
      send({ type: 'created' });
      break;
    case 'advance':
      advance(command.dt, command.steps, command.buffer);
      break;
    case 'measure':
      measure(command.bodies, command.seed, command.dt);
      break;
  }
}

self.onmessage = (event: MessageEvent<WorkerCommand>) => {
  execute(event.data).catch((error: unknown) => {
    send({ type: 'error', message: error instanceof Error ? error.message : String(error) });
  });
};
