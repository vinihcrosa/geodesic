import { beforeAll, expect, test } from 'vitest';
import type { CoreExports } from '../src/sim/core';
import { CoreMemory } from '../src/sim/core';
import { ConservationTracker, findParent, locateBody, readBody } from '../src/sim/diagnostics';
import { buildSystem } from '../src/sim/runner';
import { describeSystem, solarSystem } from '../src/sim/systems';
import { Trail } from '../src/sim/trail';
import { formatDistance, formatMass, formatScientific, formatSpeed } from '../src/ui/format';
import { FRAME, createBelt, defined, loadCoreFile, startSimulation } from './helpers';

let core: CoreExports;
beforeAll(async () => {
  core = await loadCoreFile();
});

const SYSTEM = describeSystem(solarSystem, createBelt(30, 9));

async function start(speed: number) {
  const { client, worker } = await startSimulation(core, { system: SYSTEM, speed, budget: 1000 });
  const run = (frames: number) => {
    for (let i = 0; i < frames; i += 1) {
      worker.run();
      client.timeline.advance(FRAME);
    }
    return defined(client.timeline.latest);
  };
  return { client, run };
}

test('the data of a body are exactly the ones of the core', async () => {
  const { run } = await start(13);
  const state = run(60);
  const memory = new CoreMemory(core);
  const simulation = buildSystem(core, memory, SYSTEM);
  expect(core.geo_advance(simulation, state.time, 0)).toBe(0);
  const ids = [...state.bodies.massive.ids, ...state.bodies.small.ids];
  expect(ids).toHaveLength(solarSystem.length + 30);
  for (const id of ids) {
    const { kind, index } = defined(locateBody(state, id));
    const { position, velocity, mass, radius } = readBody(state, kind, index);
    expect(core.geo_get(simulation, id, memory.scratch)).toBe(0);
    const expected = Array.from({ length: 8 }, (_, i) => memory.read(memory.scratch, i));
    expect([...position, ...velocity, mass, radius]).toEqual(expected);
  }
  expect(locateBody(state, 1e6)).toBeNull();
});

test('every moon orbits its planet, and everything else orbits the Sun', async () => {
  const { run } = await start(1);
  const state = run(3);
  solarSystem.forEach(({ id, parent }, i) => {
    const found = findParent(state, readBody(state, 'massive', i));
    expect(solarSystem[found]?.id ?? null, id).toBe(parent);
  });
  for (let i = 0; i < 30; i += 1) {
    expect(findParent(state, readBody(state, 'small', i))).toBe(0);
  }
});

test('measures the conserved quantities from the last change of the bodies', async () => {
  const { client, run } = await start(100);
  const tracker = new ConservationTracker();
  expect(tracker.measure(run(1))).toEqual({ energy: 0, momentum: 0, angularMomentum: 0 });
  const later = tracker.measure(run(100));
  for (const value of Object.values(later)) {
    expect(Math.abs(value as number)).toBeGreaterThan(0);
  }
  expect(Math.abs(later.energy)).toBeLessThan(1e-13);
  expect(later.momentum).toBeLessThan(1e-13);
  // Flattened planets exchange a very small part of it with their rotation, see docs/physics.md.
  expect(later.angularMomentum).toBeLessThan(1e-10);
  const first = defined(client.timeline.latest);
  expect(tracker.measure({ ...first, energy: first.energy * 1.01 }).energy).toBeCloseTo(-0.01);

  const body = { position: [2, 0, 0], velocity: [0, 0.01, 0], mass: 0.1, radius: 0 } as const;
  void client.edit([{ type: 'add', kind: 'massive', body }]);
  expect(Math.abs(tracker.measure(run(5)).energy)).toBeLessThan(1e-13);
});

test('a trail keeps one turn at most, with points spaced by angle', () => {
  const trail = new Trail();
  for (let i = 0; i <= 5000; i += 1) {
    const angle = i / 200;
    trail.update(2 * Math.cos(angle), Math.sin(angle), 0);
  }
  expect(trail.count).toBe(Trail.LENGTH);
  const last = trail.count - 1;
  // Close to the last position, and the oldest one less than a turn before.
  expect(
    Math.hypot(trail.get(last, 0) - 2 * Math.cos(25), trail.get(last, 1) - Math.sin(25)),
  ).toBeLessThan(0.1);
  const spread = trail.get(0, 0) * trail.get(last, 1) - trail.get(0, 1) * trail.get(last, 0);
  expect(Math.abs(spread)).toBeGreaterThan(0);
});

test('a body that turns too much between frames has no trail', () => {
  const trail = new Trail();
  for (let i = 0; i < 50; i += 1) trail.update(Math.cos(i), Math.sin(i), 0);
  expect(trail.count).toBe(1);
});

test('writes quantities in units that people can read', () => {
  expect(formatDistance(5.2)).toBe('5.2 AU');
  expect(formatDistance(0.00257)).toBe('384,500 km');
  expect(formatDistance(0.0125)).toBe('1.87 million km');
  expect(formatSpeed(0.0172)).toBe('29.781 km/s');
  expect(formatScientific(-3.21e-15, 2)).toBe('−3.2 × 10⁻¹⁵');
  expect(formatMass(3.003489615450203e-6)).toEqual({
    kilograms: '5.972 × 10²⁴ kg',
    earths: '1 × Earth',
  });
  expect(formatMass(0).kilograms).toBe('None');
});
