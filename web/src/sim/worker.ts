import { loadCore, type CoreExports } from './core';
import scalarUrl from './generated/geodesic-scalar.wasm?url';
import simdUrl from './generated/geodesic.wasm?url';
import type { WorkerCommand, WorkerMessage } from './messages';
import { PathWorker } from './preview';
import { SimulationRunner, measureSystem } from './runner';

let core: CoreExports | null = null;
let runner: SimulationRunner | null = null;
let paths: PathWorker | null = null;

/** Continues after the messages that are waiting. Timers would wait longer. */
const channel = new MessageChannel();
let next: (() => void) | null = null;
channel.port1.onmessage = () => {
  const action = next;
  next = null;
  action?.();
};
const later = (action: () => void) => {
  next = action;
  channel.port2.postMessage(null);
};

function send(message: WorkerMessage, transfer: Transferable[] = []): void {
  self.postMessage(message, { transfer });
}

function required<T>(value: T | null): T {
  if (value === null) throw new Error('The simulation has not started');
  return value;
}

async function execute(command: WorkerCommand): Promise<void> {
  switch (command.type) {
    case 'load':
      core = await loadCore(command.simd ? simdUrl : scalarUrl);
      send({ type: 'ready', yearLength: core.geo_orbital_period(1, 1) });
      break;
    case 'create':
      runner?.dispose();
      runner = new SimulationRunner(required(core), command.system, command.pace, send);
      send({ type: 'created' });
      break;
    case 'fill':
      required(runner).fill(command.buffer);
      break;
    case 'continue':
      required(runner).continue(
        command.epoch,
        command.serial,
        command.pace,
        command.changes,
        command.history,
        command.save,
      );
      break;
    case 'path':
      paths ??= new PathWorker(required(core), send, later);
      paths.find(command.query);
      break;
    case 'measure':
      send({
        type: 'measured',
        days: command.days,
        milliseconds: measureSystem(required(core), command.system, command.days),
      });
      break;
  }
}

self.onmessage = (event: MessageEvent<WorkerCommand>) => {
  execute(event.data).catch((error: unknown) => {
    send({ type: 'error', message: error instanceof Error ? error.message : String(error) });
  });
};
