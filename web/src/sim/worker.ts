import { loadCore } from './core';
import coreUrl from './generated/geodesic.wasm?url';
import type { WorkerMessage } from './messages';

function send(message: WorkerMessage): void {
  self.postMessage(message);
}

try {
  const core = await loadCore(coreUrl);
  send({ type: 'ready', yearLength: core.geo_orbital_period(1, 1) });
} catch (error) {
  send({ type: 'error', message: error instanceof Error ? error.message : String(error) });
}
