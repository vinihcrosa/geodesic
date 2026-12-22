import { describe, expect, it, test } from 'vitest';
import { GRAVITY } from '../src/sim/core';
import { ORBIT_VALUES } from '../src/sim/messages';
import { stateOnOrbit, type OrbitElements } from '../src/sim/orbit';
import { solarSystem } from '../src/sim/systems';
import { meanSpacing, planTour } from '../src/universe/belt-tour';
import { asteroidRadius } from '../src/universe/scale';
import { defined, readBelt } from './helpers';

async function placeBelt(count: number) {
  const belt = await readBelt(count);
  const mu = GRAVITY * defined(solarSystem[0]).mass;
  const positions = new Float64Array(3 * count);
  for (let i = 0; i < count; i += 1) {
    const orbit = Array.from(belt.orbits.subarray(ORBIT_VALUES * i, ORBIT_VALUES * i + 6));
    positions.set(stateOnOrbit(orbit as unknown as OrbitElements, mu).position, 3 * i);
  }
  return { belt, positions };
}

describe('guided path through the belt', () => {
  it('visits different asteroids that are close to each other, of every kind', async () => {
    const { belt, positions } = await placeBelt(10_000);
    const path = planTour(positions, (i) => belt.data(i));
    expect(path).toHaveLength(6);
    expect(new Set(path).size).toBe(6);
    expect(new Set(path.map((i) => belt.data(i).surface.value)).size).toBe(3);
    path.slice(1).forEach((asteroid, k) => {
      const [a, b] = [3 * asteroid, 3 * (path[k] ?? 0)];
      const steps = [0, 1, 2].map(
        (axis) => (positions[a + axis] ?? 0) - (positions[b + axis] ?? 0),
      );
      expect(Math.hypot(...steps)).toBeLessThan(0.6);
      expect(belt.data(asteroid).diameter.value).toBeGreaterThanOrEqual(25);
    });
    expect(planTour(positions, (i) => belt.data(i))).toEqual(path);
  });

  it('is short, but does not fail, in a small belt', async () => {
    const { belt, positions } = await placeBelt(3);
    expect(planTour(positions, (i) => belt.data(i)).length).toBeGreaterThanOrEqual(1);
  });
});

test('the asteroids are millions of kilometers from each other', async () => {
  const { positions } = await placeBelt(10_000);
  const spacing = meanSpacing(positions) * 149_597_870.7;
  console.log(`mean distance to the closest neighbor: ${(spacing / 1e6).toFixed(1)} million km`);
  expect(spacing).toBeGreaterThan(3e6);
  expect(spacing).toBeLessThan(3e7);
  // A regular grid of points has the distance between them.
  const grid = Array.from({ length: 125 }, (_, i) => [
    i % 5,
    Math.floor(i / 5) % 5,
    Math.floor(i / 25),
  ]);
  expect(meanSpacing(grid.flat())).toBe(1);
});

test('cinematic mode enlarges asteroids and keeps their order, and real mode does not', () => {
  const radii = [4e-9, 3e-8, 1e-6, 3e-6];
  const enlarged = radii.map((radius) => asteroidRadius(radius, 'cinematic'));
  expect(radii.map((radius) => asteroidRadius(radius, 'real'))).toEqual(radii);
  enlarged.forEach((radius, i) => {
    expect(radius).toBeGreaterThan(1000 * defined(radii[i]));
    if (i > 0) expect(radius).toBeGreaterThan(defined(enlarged[i - 1]));
  });
});
