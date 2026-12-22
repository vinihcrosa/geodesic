import { expect, test } from 'vitest';
import { CoreMemory, FIELD, MASSIVE, SMALL } from '../src/sim/core';
import { buildSystem } from '../src/sim/runner';
import { createBelt, describeSystem, planetsOnly, solarSystem } from '../src/sim/systems';
import { loadCoreFile } from './helpers';

test('the WebAssembly core gives the same result as the native tests', async () => {
  const core = await loadCoreFile();
  expect(core.geo_orbital_period(1, 1)).toBeCloseTo(365.2568983263281, 9);
  expect(core.geo_orbital_period(-1, 1)).toBeNaN();
});

test('builds with and without SIMD give exactly the same state', async () => {
  const count = 1001; // Not a multiple of the vector size.
  const system = describeSystem(planetsOnly, createBelt(count, 42));
  const results = await Promise.all(
    ['geodesic', 'geodesic-scalar'].map(async (name) => {
      const core = await loadCoreFile(name);
      const memory = new CoreMemory(core);
      const simulation = buildSystem(core, memory, system);
      expect(core.geo_advance(simulation, 100.3, 0)).toBe(0);
      const values = new Float64Array(6 * (planetsOnly.length + count));
      let offset = 0;
      for (const kind of [MASSIVE, SMALL] as const) {
        const size = core.geo_count(simulation, kind);
        for (let field = 0; field < 6; field += 1) {
          memory.copyDoubles(core.geo_field(simulation, kind, field), size, values, offset);
          offset += size;
        }
      }
      return values;
    }),
  );
  expect(results[0]?.every((value) => Number.isFinite(value) && value !== 0)).toBe(true);
  expect(results[0]).toEqual(results[1]);
});

test('advancing the solar system does not grow the memory for ever', async () => {
  const core = await loadCoreFile();
  const memory = new CoreMemory(core);
  const simulation = buildSystem(core, memory, describeSystem(solarSystem, createBelt(1000, 1)));
  core.geo_advance(simulation, 5, 0);
  const { buffer } = core.memory;
  for (let day = 6; day < 60; day += 1) core.geo_advance(simulation, day, 0);
  expect(core.memory.buffer).toBe(buffer);
});

test('the flattening of the planets reaches the core', async () => {
  const core = await loadCoreFile();
  const memory = new CoreMemory(core);
  const jupiter = solarSystem.findIndex(({ id }) => id === 'jupiter');
  const io = solarSystem.findIndex(({ id }) => id === 'io');
  const track = (bodies: typeof solarSystem) => {
    const simulation = buildSystem(core, memory, describeSystem(bodies));
    core.geo_advance(simulation, 30, 0);
    const read = (field: number) => {
      const address = core.geo_field(simulation, MASSIVE, field);
      return memory.read(address, io) - memory.read(address, jupiter);
    };
    return [read(FIELD.x), read(FIELD.y), read(FIELD.z)] as const;
  };
  const real = track(solarSystem);
  const spheres = track(solarSystem.map((body) => ({ ...body, shape: null })));
  // Close to the equator, J2 increases the attraction by a fraction e = 3/2 J2 (R / a)^2. From the
  // same position and velocity, the orbit becomes smaller and Io turns faster by a fraction 2 e.
  const extra = 1.5 * 0.0146965 * (71492 / 421800) ** 2;
  const angle = Math.atan2(real[1], real[0]) - Math.atan2(spheres[1], spheres[0]);
  expect((angle * 180) / Math.PI).toBeCloseTo((2 * extra * 360 * 30) / 1.76914, 1);
});

test('memory can be read after it grows', async () => {
  const core = await loadCoreFile();
  const memory = new CoreMemory(core);
  const simulation = buildSystem(core, memory, describeSystem(planetsOnly));
  const readRadii = () => {
    const radii = new Float64Array(planetsOnly.length);
    memory.copyDoubles(core.geo_field(simulation, MASSIVE, FIELD.radius), radii.length, radii, 0);
    return radii;
  };
  const before = readRadii();
  const { buffer } = core.memory;
  memory.allocate(64 * 1024 * 1024);
  expect(core.memory.buffer).not.toBe(buffer);
  expect(buffer.byteLength).toBe(0); // Views of the old memory have no data.
  expect(before[0]).toBeCloseTo(0.00465, 4);
  expect(readRadii()).toEqual(before);
});
