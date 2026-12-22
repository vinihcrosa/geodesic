import { readFile } from 'node:fs/promises';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Collision } from '../src/sim/messages';
import { ENCOUNTERS, arrange } from '../src/universe/encounters';
import { gatherDistance, spreadDistance, spreadFactor } from '../src/universe/scale';
import { FRAGMENTS, World } from '../src/universe/world';
import { FRAME, ManualWorker, defined, loadCoreFile } from './helpers';

beforeEach(() => {
  // On a slow computer the simulation slows time down. Here every step is free.
  vi.spyOn(performance, 'now').mockReturnValue(0);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** The solar system a moment before an encounter. */
async function stage(id: string, speed?: number) {
  const encounter = defined(ENCOUNTERS.find((one) => one.id === id));
  const worker = new ManualWorker(await loadCoreFile());
  vi.stubGlobal(
    'Worker',
    vi.fn(function () {
      return worker;
    }),
  );
  vi.stubGlobal('fetch', async (address: string) => {
    const file = await readFile(new URL(`../public/${address}`, import.meta.url));
    return new Response(new Uint8Array(file));
  });
  const world = await World.start({
    speed: speed ?? encounter.pace,
    mode: 'cinematic',
    asteroids: 60,
    onProblem: (message) => {
      throw new Error(message);
    },
  });
  const impacts: Collision[] = [];
  const run = (frames: number) => {
    for (let frame = 0; frame < frames; frame += 1) {
      worker.run();
      world.advance(FRAME);
      impacts.push(...world.collisions);
    }
  };
  const finish = async <T>(change: Promise<T>): Promise<T> => {
    const progress = { done: false };
    const end = () => (progress.done = true);
    change.then(end, end);
    while (!progress.done) {
      run(1);
      await new Promise((resolve) => setImmediate(resolve));
    }
    return change;
  };
  run(10);
  const target = await finish(arrange(world, encounter));
  const untilImpact = () => {
    for (let frame = 0; frame < 3000 && impacts.length === 0; frame += 1) run(1);
  };
  return { world, target, encounter, impacts, run, finish, untilImpact };
}

const drawn = (world: World) =>
  world.rockRadii.subarray(world.roster.firstFragment).filter((radius) => radius > 0).length;

test('an impact as the one that made the Moon leaves a new moon and fragments around the Earth', async () => {
  const { world, target, encounter, impacts, run, untilImpact } = await stage('giant-impact');
  untilImpact();
  const impact = defined(impacts[0]);
  expect(impact.speed / impact.escapeSpeed).toBeCloseTo(encounter.speed, 1);
  expect(impact.pieces).toBeGreaterThan(20);
  const { roster } = world;
  expect(roster.fragments.size).toBe(drawn(world));
  expect(roster.fragments.size).toBeGreaterThan(20);
  const born = world.bodies.findIndex(({ formed }) => formed);
  expect(world.bodies[born]).toMatchObject({ kind: 'moon', name: 'New moon', parent: 'earth' });
  expect(world.exists(born)).toBe(true);

  // They start outside the image of the Earth, and no larger than a moon compared with it.
  run(1);
  const size = defined(world.radii[target]);
  for (const { rock, center } of roster.fragments.values()) {
    expect(center.slot).toBe(target);
    const away = [0, 1, 2].map(
      (k) => defined(world.rockPositions[3 * rock + k]) - defined(world.places[3 * target + k]),
    );
    expect(Math.hypot(...away)).toBeGreaterThan(0.9 * size);
    expect(world.rockRadii[rock]).toBeLessThan(0.35 * size);
  }
});

test('undo brings back a world without fragments, and the same impact throws the same ones', async () => {
  const { world, impacts, run, finish, untilImpact } = await stage('destruction');
  untilImpact();
  expect(impacts[0]?.outcome).toBe('shattered');
  const first = defined(impacts.splice(0)[0]);
  run(5);
  expect(drawn(world)).toBe(first.pieces);
  await finish(world.undo());
  run(3);
  expect(drawn(world)).toBe(0);
  expect(world.roster.fragments.size).toBe(0);
  impacts.splice(0);
  await finish(world.redo());
  world.clock.resume();
  untilImpact();
  expect(impacts[0]).toEqual(first);
});

test('a hundred impacts within a second stay below the limit of fragments', async () => {
  const { world, impacts, run, untilImpact } = await stage('rain', 2);
  untilImpact();
  for (let frame = 0; frame < 60 && impacts.length < 150; frame += 1) {
    run(1);
    expect(world.roster.fragments.size).toBeLessThanOrEqual(FRAGMENTS.total + 100);
    expect(drawn(world)).toBe(world.roster.fragments.size);
  }
  expect(impacts.length).toBeGreaterThan(100);
}, 30_000);

test('debris moves away on screen without going back, and ends at its real place', () => {
  const [real, seen] = [4.26e-5, 1.79e-2];
  let last = 0;
  for (let distance = real; distance < 40; distance *= 1.02) {
    const place = distance * spreadFactor(distance, real, seen);
    expect(place).toBeGreaterThan(last);
    last = place;
  }
  expect(spreadFactor(20, real, seen)).toBeCloseTo(1, 3);
  for (const distance of [1, 2.9, 10, 79, 81, 400]) {
    expect(gatherDistance(spreadDistance(distance))).toBeCloseTo(distance, 6);
  }
  expect(gatherDistance(20)).toBe(Infinity);
});
