import { beforeAll, expect, test } from 'vitest';
import type { CoreExports } from '../src/sim/core';
import { describeSystem, solarSystem } from '../src/sim/systems';
import { Scale, asteroidRadius, nativeTraits, type ScaleMode } from '../src/universe/scale';
import { FRAME, defined, loadCoreFile, startSimulation } from './helpers';

let core: CoreExports;
beforeAll(async () => {
  core = await loadCoreFile();
});

const KILOMETER = 1 / 149_597_870.7;
const index = (id: string) => solarSystem.findIndex((body) => body.id === id);

/** States of the simulation, as the scene of each mode creates it. */
async function run(mode: ScaleMode, speed: number, frames: number) {
  const scale = new Scale(solarSystem, mode);
  const traits = nativeTraits(solarSystem, solarSystem.length, mode);
  const system = describeSystem(solarSystem, undefined, traits);
  const { client, worker } = await startSimulation(core, { system, speed, budget: 1000 });
  const states: Float64Array[] = [];
  for (let i = 0; i < frames; i += 1) {
    worker.run();
    client.timeline.advance(FRAME);
    states.push(defined(client.timeline.latest).values.slice());
  }
  client.dispose();
  return { scale, states };
}

/** Positions of a state as x, y and z of each body. */
function positionsOf(values: Float64Array): Float64Array {
  const count = solarSystem.length;
  return Float64Array.from({ length: 3 * count }, (_, i) =>
    defined(values[(i % 3) * count + Math.floor(i / 3)]),
  );
}

test('every body follows exactly the same path in both modes', async () => {
  const cinematic = await run('cinematic', 200, 60);
  const real = await run('real', 200, 60);
  expect(cinematic.states).toEqual(real.states);
});

test('the core calculates the same visible radii as the screen', () => {
  const { radii } = new Scale(solarSystem, 'cinematic');
  const traits = nativeTraits(solarSystem, solarSystem.length + 1, 'cinematic');
  solarSystem.forEach(({ radius, parent, kind }, i) => {
    const { seenScale, seenPower, center, origin } = defined(traits[i]);
    expect((seenScale * radius ** seenPower) / defined(radii[i])).toBeCloseTo(1, 12);
    expect(center).toBe(kind === 'moon' ? index(defined(parent)) + 1 : 0);
    expect(origin).toBe('native');
  });
  const { seenScale, seenPower } = defined(traits[solarSystem.length]);
  const ceres = 469.7 * KILOMETER;
  expect(seenScale * ceres ** seenPower).toBeCloseTo(asteroidRadius(ceres, 'cinematic'), 12);
  for (const { seenScale: scale } of nativeTraits(solarSystem, 40, 'real')) expect(scale).toBe(0);
});

test('moons stay outside their planets, the rings and each other', async () => {
  // Two years, with a state every five days. The slowest moon, Iapetus, needs 79 for each orbit.
  const { scale, states } = await run('cinematic', 300, 146);
  const { radii } = scale;
  const places = new Float64Array(3 * solarSystem.length);
  const distance = (i: number, j: number) =>
    Math.hypot(...[0, 1, 2].map((k) => defined(places[3 * i + k]) - defined(places[3 * j + k])));
  for (const state of states) {
    scale.place(positionsOf(state), places);
    solarSystem.forEach(({ kind, parent, id }, i) => {
      if (kind !== 'moon') return;
      const p = index(defined(parent));
      const room = parent === 'saturn' ? 2.35 : 1;
      expect(distance(i, p), id).toBeGreaterThan(room * defined(radii[p]) + defined(radii[i]));
      solarSystem.forEach((other, j) => {
        if (j <= i || other.parent !== parent) return;
        expect(distance(i, j), `${id}, ${other.id}`).toBeGreaterThan(
          defined(radii[i]) + defined(radii[j]),
        );
      });
    });
  }
  // A slow computer needs more than the usual five seconds.
}, 30_000);

test('enlarged planets keep their order and never touch', () => {
  const { radii } = new Scale(solarSystem, 'cinematic');
  const planets = solarSystem.map((_, i) => i).filter((i) => solarSystem[i]?.kind !== 'moon');
  const order = (values: ArrayLike<number>) =>
    [...planets].sort((a, b) => defined(values[a]) - defined(values[b]));
  expect(order(radii)).toEqual(order(solarSystem.map(({ radius }) => radius)));
  // Mercury comes closest to the Sun at 0.3075 AU, and Venus to the Earth at 0.26 AU.
  expect(defined(radii[0]) + defined(radii[index('mercury')])).toBeLessThan(0.3);
  const moonOrbit = 0.00272 * new Scale(solarSystem, 'cinematic').spread(index('moon'), 0.00272);
  expect(moonOrbit + defined(radii[index('venus')])).toBeLessThan(0.26);
});

test('the real mode uses the published radii and distances', () => {
  const scale = new Scale(solarSystem, 'real');
  const positions = new Float64Array(solarSystem.flatMap(({ position }) => position));
  const places = new Float64Array(positions.length);
  scale.place(positions, places);
  expect(places).toEqual(positions);
  // Mean radii in kilometers, from the planetary fact sheets of NASA.
  const published = {
    sun: 695_700,
    mercury: 2439.7,
    venus: 6051.8,
    earth: 6371,
    moon: 1737.4,
    mars: 3389.5,
    jupiter: 69_911,
    saturn: 58_232,
    uranus: 25_362,
    neptune: 24_622,
    pluto: 1188,
    titan: 2574.7,
  };
  for (const [id, radius] of Object.entries(published)) {
    expect(defined(scale.radii[index(id)]) / KILOMETER / radius, id).toBeCloseTo(1, 2);
  }
});
