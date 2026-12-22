import { beforeAll, expect, test } from 'vitest';
import {
  CoreMemory,
  FIELD,
  MASSIVE,
  REPORT_COLLISIONS,
  SMALL,
  type CoreExports,
} from '../src/sim/core';
import { interpolatePositions } from '../src/sim/interpolate';
import type { Collision, SystemDescription } from '../src/sim/messages';
import { buildSystem, setTraits, takeCollisions } from '../src/sim/runner';
import { describeSystem, solarSystem, visitedOrbits } from '../src/sim/systems';
import { Scale, nativeTraits, type ScaleMode } from '../src/universe/scale';
import { FRAME, defined, loadCoreFile, readBelt, startSimulation } from './helpers';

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
    for (let year = 1; year <= YEARS; year += 1) {
      expect(core.geo_advance(simulation, year * YEAR, 0)).toBe(0);
      expect(takeCollisions(core, memory, simulation)).toEqual([]);
    }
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
  let day = 0;
  for (const mode of ['cinematic', 'real', 'cinematic'] as const) {
    // As if the user had changed every body, so that moons collide with the visible planets. The
    // visible sizes of the moons would touch each other, because their distances are real here.
    const traits = nativeTraits(solarSystem, count, mode).map(({ seenScale, seenPower }, i) => ({
      seenScale: solarSystem[i]?.kind === 'moon' ? 0 : seenScale,
      seenPower,
      center: 0,
      origin: 'added' as const,
    }));
    setTraits(core, memory, simulation, 1, traits);
    day += 1;
    expect(core.geo_advance(simulation, day, 0)).toBe(0);
    expect(takeCollisions(core, memory, simulation)).toEqual([]);
  }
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

test('the page receives each impact with the state that shows it, and the bodies that stay', async () => {
  const at = (x: number, vx: number, mass: number) => ({
    position: [x, 0, 0] as const,
    velocity: [vx, 0, 0] as const,
    mass,
    radius: 1e-4,
  });
  const system: SystemDescription = {
    massive: [at(0, 0, 1e-6), at(1e-2, -1e-2, 1e-7), at(5, 0, 1e-6)],
    smallOrbits: new Float64Array(0),
    smallStep: 1,
    collisions: true,
    matter: [
      { material: 'gas', spin: [0, 0, 1e-14] },
      { material: 'ice', spin: [0, 0, 0] },
      { material: 'metal', spin: [0, 0, 0] },
    ],
  };
  const { client, worker } = await startSimulation(core, { system, speed: 3, budget: 1000 });
  const seen: Collision[] = [];
  const places = new Float64Array(9);
  let before = 0;
  for (let frame = 0; frame < 60; frame += 1) {
    worker.run();
    client.timeline.advance(FRAME * 0.7);
    seen.push(...client.timeline.collisions);
    const view = client.timeline.view();
    if (!view) continue;
    const { massive } = view.to.bodies;
    expect(massive.count).toBe(seen.length > 0 ? 2 : 3);
    interpolatePositions(view, 'massive', places);
    // The third body is in another place of the list after the impact, and does not jump.
    const last = [...massive.ids].indexOf(3);
    const x = defined(places[3 * last]);
    if (frame > 5) expect(Math.abs(x - before)).toBeLessThan(1e-7);
    before = x;
  }
  expect(seen).toHaveLength(1);
  const [impact] = seen;
  expect(impact).toMatchObject({
    ids: [1, 2],
    outcome: 'merged',
    materials: ['gas', 'ice'],
    masses: [1e-6, 1e-7],
  });
  expect(defined(impact).time).toBeGreaterThan(0.9);
  expect(defined(impact).time).toBeLessThan(1);
  const { massive } = defined(client.timeline.latest).bodies;
  expect(massive.mass[0]).toBeCloseTo(1.1e-6, 18);
  expect(massive.spin[2]).toBeCloseTo(1e-14, 20);
  expect([...massive.material]).toEqual([4, 2]);
  client.dispose();
});
