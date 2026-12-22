import { beforeAll, expect, test } from 'vitest';
import {
  CoreMemory,
  FIELD,
  MASSIVE,
  REPORT_COLLISIONS,
  SMALL,
  type CoreExports,
} from '../src/sim/core';
import { buildSystem, setTraits } from '../src/sim/runner';
import { describeSystem, solarSystem, visitedOrbits } from '../src/sim/systems';
import { Scale, nativeTraits, type ScaleMode } from '../src/universe/scale';
import { loadCoreFile, readBelt } from './helpers';

const YEAR = 365.25;
const YEARS = Number(process.env['GEODESIC_YEARS'] ?? 2);

let core: CoreExports;
beforeAll(async () => {
  core = await loadCoreFile();
});

/** The scene of the application, with every asteroid. */
async function createScene(memory: CoreMemory, mode: ScaleMode) {
  const belt = await readBelt(10_000);
  const orbits = new Float64Array([...visitedOrbits, ...belt.orbits]);
  const count = solarSystem.length + orbits.length / 8;
  const system = describeSystem(solarSystem, orbits, nativeTraits(solarSystem, count, mode));
  return { simulation: buildSystem(core, memory, system), count };
}

test.each(['cinematic', 'real'] as const)(
  `the untouched solar system has no collisions in ${YEARS} years, in %s mode`,
  async (mode) => {
    const memory = new CoreMemory(core);
    const { simulation, count } = await createScene(memory, mode);
    expect(core.geo_count(simulation, SMALL)).toBeGreaterThan(10_000);
    expect(core.geo_set_collisions(simulation, REPORT_COLLISIONS)).toBe(0);
    memory.withBytes(256 * 88, (address) => {
      for (let year = 1; year <= YEARS; year += 1) {
        expect(core.geo_advance(simulation, year * YEAR, 0)).toBe(0);
        const found = core.geo_take_collisions(simulation, address, 256);
        if (found > 0) {
          const ids = memory.copyIntegers(address + 80, 2);
          const names = [...ids].map((id) => solarSystem[id - 1]?.id ?? `small body ${id}`);
          console.log(`${mode}: ${memory.read(address) / YEAR} years: ${names.join(' and ')}`);
        }
        expect(found).toBe(0);
      }
    });
    expect(core.geo_count(simulation, MASSIVE) + core.geo_count(simulation, SMALL)).toBe(count);
    expect(memory.read(core.geo_field(simulation, MASSIVE, FIELD.x))).not.toBeNaN();
    core.geo_destroy(simulation);
    core.geo_release(memory.scratch);
  },
  600_000,
);

test('a change of scale does not cause collisions', async () => {
  const memory = new CoreMemory(core);
  const { simulation, count } = await createScene(memory, 'real');
  core.geo_set_collisions(simulation, REPORT_COLLISIONS);
  const { radii } = new Scale(solarSystem, 'cinematic');
  memory.withBytes(256 * 88, (address) => {
    let day = 0;
    for (const mode of ['cinematic', 'real', 'cinematic'] as const) {
      // As if the user had changed every body, so that moons collide with the visible planets. The
      // visible sizes of the moons would touch each other, because their distances are real here.
      const traits = nativeTraits(solarSystem, count, mode).map(({ seenScale, seenPower }, i) => ({
        seenScale: solarSystem[i]?.kind === 'moon' ? 0 : seenScale,
        seenPower,
        center: 0,
        native: false,
      }));
      setTraits(core, memory, simulation, 1, traits);
      day += 1;
      expect(core.geo_advance(simulation, day, 0)).toBe(0);
      expect(core.geo_take_collisions(simulation, address, 256)).toBe(0);
    }
  });
  // All the moons are inside the visible radius of their planets.
  const place = (i: number) =>
    [FIELD.x, FIELD.y, FIELD.z].map((f) => memory.read(core.geo_field(simulation, MASSIVE, f), i));
  const inside = solarSystem.filter(({ kind, parent }, i) => {
    if (kind !== 'moon') return false;
    const planet = solarSystem.findIndex(({ id }) => id === parent);
    const center = place(planet);
    return Math.hypot(...place(i).map((v, k) => v - (center[k] ?? 0))) < (radii[planet] ?? 0);
  });
  expect(inside).toHaveLength(19);
  core.geo_destroy(simulation);
  core.geo_release(memory.scratch);
});
