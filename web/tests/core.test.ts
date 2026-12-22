import { readFile } from 'node:fs/promises';
import { expect, test } from 'vitest';
import { instantiateCore } from '../src/sim/core';

async function load(name: string) {
  return instantiateCore(
    await readFile(new URL(`../src/sim/generated/${name}.wasm`, import.meta.url)),
  );
}

test('the WebAssembly core gives the same result as the native tests', async () => {
  const core = await load('geodesic');
  expect(core.geo_orbital_period(1, 1)).toBeCloseTo(365.2568983263281, 9);
  expect(core.geo_orbital_period(-1, 1)).toBeNaN();
});

test('builds with and without SIMD give exactly the same positions', async () => {
  const bodies = 1001; // Not a multiple of the vector size.
  const results = await Promise.all(
    ['geodesic', 'geodesic-scalar'].map(async (name) => {
      const core = await load(name);
      const belt = core.geo_belt_create(bodies, 42);
      expect(core.geo_belt_step(belt, 0.5, 200)).toBe(0);
      expect(core.geo_belt_time(belt)).toBeCloseTo(100, 9);
      const address = core.geo_belt_positions(belt);
      return new Float64Array(core.memory.buffer, address, 3 * (10 + bodies)).slice();
    }),
  );
  expect(results[0]?.every(Number.isFinite)).toBe(true);
  expect(results[0]).toEqual(results[1]);
});

test('advancing the simulation never grows the memory', async () => {
  const core = await load('geodesic');
  const belt = core.geo_belt_create(10_000, 1);
  const { buffer } = core.memory;
  for (let i = 0; i < 100; i += 1) {
    core.geo_belt_step(belt, 0.1, 1);
    core.geo_belt_positions(belt);
  }
  expect(core.memory.buffer).toBe(buffer);
});
