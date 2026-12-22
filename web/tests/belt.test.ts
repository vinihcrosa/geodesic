import { expect, test } from 'vitest';
import { LARGEST_BELT } from '../src/sim/belt';
import { CoreMemory, FIELD, MASSIVE, SMALL, type Kind } from '../src/sim/core';
import { ORBIT_VALUES } from '../src/sim/messages';
import { buildSystem } from '../src/sim/runner';
import { describeSystem, solarSystem, visitedAsteroids, visitedOrbits } from '../src/sim/systems';
import { defined, loadCoreFile, readBelt } from './helpers';
import reference from './reference/asteroids.json';
import visited from './reference/visited-asteroids.json';

test('ten known asteroids are where JPL Horizons places them, also after one year', async () => {
  const belt = await readBelt(10_000);
  const core = await loadCoreFile();
  const memory = new CoreMemory(core);
  const simulation = buildSystem(core, memory, describeSystem(solarSystem, belt.orbits));
  let largest = 0;
  reference.days.forEach((day, moment) => {
    expect(core.geo_advance(simulation, day, 0)).toBe(0);
    for (const { index, name, positions } of reference.asteroids) {
      const place = [FIELD.x, FIELD.y, FIELD.z].map(
        (field) =>
          memory.read(core.geo_field(simulation, SMALL, field), index) -
          memory.read(core.geo_field(simulation, MASSIVE, field), 0),
      );
      const error = Math.hypot(...place.map((v, k) => v - (positions[moment]?.[k] ?? NaN)));
      expect(error, `${name} after ${day} days`).toBeLessThan(day === 0 ? 1e-5 : 1e-4);
      largest = Math.max(largest, error);
    }
    console.log(`asteroids after ${day} days: ${largest.toExponential(1)} AU from Horizons`);
  });
  expect(reference.asteroids).toHaveLength(10);
});

test('the belt has the Kirkwood gaps', async () => {
  for (const count of [10_000, 20_000]) {
    const { orbits } = await readBelt(count);
    const axes = Array.from({ length: count }, (_, i) => orbits[i * ORBIT_VALUES] ?? NaN);
    const between = (low: number, high: number) =>
      axes.filter((axis) => axis >= low && axis < high).length / (high - low);
    // Resonances 3:1, 5:2, 7:3 and 2:1 with Jupiter, compared with both sides.
    for (const [gap, half] of [
      [2.501, 0.01],
      [2.824, 0.008],
      [2.957, 0.005],
      [3.279, 0.02],
    ] as const) {
      const sides = between(gap - 0.06, gap - 0.025) + between(gap + 0.025, gap + 0.06);
      expect(between(gap - half, gap + half), `${gap} AU`).toBeLessThan(0.3 * (sides / 2));
    }
  }
});

test('a smaller belt is the start of a larger one', async () => {
  const [small, large] = await Promise.all([readBelt(100), readBelt()]);
  expect(large.count).toBe(LARGEST_BELT);
  expect(small.orbits).toEqual(large.orbits.slice(0, 100 * ORBIT_VALUES));
  expect(small.data(99)).toEqual(large.data(99));
});

test('measured values are told apart from estimates', async () => {
  const belt = await readBelt();
  const all = Array.from({ length: belt.count }, (_, i) => belt.data(i));
  const vesta = defined(all[0]);
  expect(vesta.diameter.value).toBeCloseTo(522.77, 2);
  expect(vesta.diameter.error).toBeCloseTo(0.1, 5);
  expect(vesta.diameter.measured).toBe(true);
  expect(vesta.mass.measured).toBe(true);
  expect(vesta.mass.value * 1.98841e30).toBeCloseTo(2.59e20, -18);
  expect(all.filter(({ mass }) => mass.measured)).toHaveLength(11);
  expect(all.some(({ diameter }) => !diameter.measured)).toBe(true);
  for (const { diameter, mass, albedo, period } of all) {
    expect(diameter.value).toBeGreaterThan(1);
    expect(mass.value).toBeGreaterThan(0);
    expect(albedo.value).toBeGreaterThan(0);
    // An estimate has no published error, and no rotation is ever invented here.
    if (!diameter.measured) expect(diameter.error).toBeNull();
    if (period !== null) expect(period).toBeGreaterThan(0);
  }
});

test('Bennu and Eros are where JPL Horizons places them, also after one year', async () => {
  const core = await loadCoreFile();
  const memory = new CoreMemory(core);
  const simulation = buildSystem(core, memory, describeSystem(solarSystem, visitedOrbits));
  visited.days.forEach((day, moment) => {
    expect(core.geo_advance(simulation, day, 0)).toBe(0);
    visited.asteroids.forEach(({ name, positions }, index) => {
      const read = (kind: Kind, field: number, i: number) =>
        memory.read(core.geo_field(simulation, kind, field), i);
      const place = [FIELD.x, FIELD.y, FIELD.z].map(
        (field) => read(SMALL, field, index) - read(MASSIVE, field, 0),
      );
      const error = Math.hypot(...place.map((v, k) => v - (positions[moment]?.[k] ?? NaN)));
      console.log(`${name} after ${day} days: ${error.toExponential(1)} AU from Horizons`);
      expect(error, `${name} after ${day} days`).toBeLessThan(day === 0 ? 1e-7 : 1e-4);
      if (day > 0) return;
      // The place where the scene draws it before the first state of the simulation.
      const body = defined(visitedAsteroids[index]);
      const sun = defined(solarSystem[0]);
      body.position.forEach((v, k) =>
        expect(v - (sun.position[k] ?? 0)).toBeCloseTo(positions[0]?.[k] ?? NaN, 9),
      );
    });
  });
});
