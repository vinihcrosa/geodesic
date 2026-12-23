import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { horizonRadius } from '../src/sim/core';
import type { Triple } from '../src/sim/messages';
import { BODY_TYPES, createBody } from '../src/universe/body-types';
import { Captures, RIPPLE_LENGTH, type Capture } from '../src/universe/captures';
import { Explorer } from '../src/universe/explorer';
import { HOLE_SCENES, LAST_ORBITS } from '../src/universe/hole-scenes';
import { matterOf } from '../src/universe/matter';
import { gatherToHole, holeFactor, seenRadius, sizeLaw } from '../src/universe/scale';
import type { World } from '../src/universe/world';
import { openWorld } from './encounter-stage';
import { defined, loadCoreFile, startSimulation } from './helpers';

beforeEach(() => {
  vi.spyOn(performance, 'now').mockReturnValue(0);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const create = (world: World, id: string) =>
  createBody(
    defined(BODY_TYPES.find((type) => type.id === id)),
    world.createId(),
    new Set(world.bodies.map(({ name }) => name)),
  );

describe('the space around a black hole on screen', () => {
  const law = sizeLaw({ kind: 'black-hole' });

  it('touches the horizon where the real one does, and is the real one far away', () => {
    for (const mass of [3, 10, 1e3, 1e5, 2e5, 3e5, 1e6, 3e6, 4.3e6, 1e9]) {
      const real = horizonRadius(mass);
      const seen = seenRadius(law, real, 'cinematic');
      expect(real * holeFactor(real, real, seen)).toBeCloseTo(seen, 12);
      // Nothing changes its order: what is farther away is drawn farther away.
      let last = 0;
      for (let d = real; d < 1000; d *= 1.02) {
        const shown = d * holeFactor(d, real, seen);
        expect(shown).toBeGreaterThan(last);
        expect(shown).toBeGreaterThanOrEqual(d);
        expect(gatherToHole(shown, real, seen) / d).toBeCloseTo(1, 6);
        last = shown;
      }
      expect(holeFactor(30, real, seen)).toBeCloseTo(1, 2);
      if (mass >= 4.3e6) expect(holeFactor(3 * real, real, seen)).toBe(1);
    }
  });
});

describe('what a black hole captures', () => {
  const capture = (values: Partial<Capture>): Capture => ({
    hole: 1,
    body: 'a',
    name: 'A',
    mass: 1,
    time: 1,
    direction: [1, 0, 0],
    position: [0, 0, 0],
    ...values,
  });

  it('is counted for each hole, and an undo forgets it', () => {
    const captures = new Captures();
    for (let i = 0; i < 9000; i += 1) captures.add(capture({ time: i / 9000, name: '', body: '' }));
    captures.add(capture({ time: 2, name: 'Icarus' }));
    captures.add(capture({ time: 3, hole: 7, mass: 5 }));
    expect(captures.of(1)).toEqual({ count: 9001, mass: 9001, gas: 0, settled: 0, last: 'Icarus' });
    expect(captures.of(7)?.mass).toBe(5);
    expect(captures.of(2)).toBeNull();
    expect(captures.ripples.length).toBeLessThanOrEqual(6);
    captures.advance(0.1, 2.5);
    expect(captures.of(7)).toBeNull();
    expect(captures.of(1)?.count).toBe(9001);
    captures.advance(RIPPLE_LENGTH, 2.5);
    expect(captures.ripples).toEqual([]);
  });

  it('disappears at the edge that is drawn, and the hole becomes heavier', async () => {
    const { world, impacts, run, finish } = await openWorld(0);
    const explorer = new Explorer(world);
    run(2);
    const hole = await finish(world.add({ ...create(world, 'small-hole'), position: [60, 0, 0] }));
    run(2);
    const center = world.read(defined(world.state), hole);
    const start: Triple = [60 + 40 * center.radius, 0, 0];
    const falling = await finish(
      world.add({ ...create(world, 'small-asteroid'), position: start, velocity: center.velocity }),
    );
    run(1);
    const apart = () =>
      Math.hypot(
        ...[0, 1, 2].map(
          (k) => (world.places[3 * falling + k] ?? 0) - (world.places[3 * hole + k] ?? 0),
        ),
      ) / defined(world.radii[hole]);
    // Forty radii are drawn as several radii of the visible hole.
    expect(apart()).toBeGreaterThan(3);
    expect(explorer.captured(hole)).toBeNull();
    world.simulation.speed = 1e-7;
    let last = apart();
    for (let i = 0; i < 4000 && impacts.length === 0; i += 1) {
      if (world.exists(falling)) last = apart();
      run(1);
    }
    expect(impacts[0]?.outcome).toBe('captured');
    expect(last).toBeLessThan(1.2);
    expect(last).toBeGreaterThan(0.99);
    expect(world.exists(falling)).toBe(false);
    expect(explorer.captured(hole)?.count).toBe(1);
    expect(world.captures.ripples.length).toBe(1);
    expect(world.aftermath.blasts).toEqual([]);
    run(2);
    const after = world.read(defined(world.state), hole);
    expect(after.radius).toBeCloseTo(horizonRadius(after.mass), 20);
  });
});

describe('the scene of the last stable orbit', () => {
  it('loses the asteroids that start inside it, and keeps the others', async () => {
    const scene = defined(HOLE_SCENES.find(({ id }) => id === 'last-orbit'));
    const core = await loadCoreFile();
    const { client, worker } = await startSimulation(core, {
      system: {
        massive: scene.bodies,
        smallOrbits: new Float64Array(0),
        smallStep: 1,
        matter: scene.bodies.map(matterOf),
        collisions: true,
      },
      speed: scene.speed,
      budget: 1000,
    });
    for (let i = 0; i < 60 * 60; i += 1) {
      worker.run();
      client.timeline.advance(1 / 60);
    }
    const { ids } = defined(client.timeline.latest).bodies.massive;
    // The first identifier is the hole.
    const left = LAST_ORBITS.filter((_, i) => ids.includes(i + 2));
    expect(left.map(([, radii]) => radii)).toEqual([3.3, 4, 5]);
  });
});
