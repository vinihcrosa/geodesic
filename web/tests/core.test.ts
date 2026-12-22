import { readFile } from 'node:fs/promises';
import { expect, test } from 'vitest';
import { instantiateCore } from '../src/sim/core';

test('the WebAssembly core gives the same result as the native tests', async () => {
  const bytes = await readFile(new URL('../src/sim/generated/geodesic.wasm', import.meta.url));
  const core = await instantiateCore(bytes);
  expect(core.geo_orbital_period(1, 1)).toBeCloseTo(365.2568983263281, 9);
  expect(core.geo_orbital_period(-1, 1)).toBeNaN();
});
