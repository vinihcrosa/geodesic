import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { HOLE_SCENES } from '../src/universe/hole-scenes';
import { readScene, writeScene } from '../src/universe/saved-scene';
import { ROOM } from '../src/universe/world';
import { openWorld } from './encounter-stage';
import { defined } from './helpers';

beforeEach(() => {
  vi.spyOn(performance, 'now').mockReturnValue(0);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const scene = defined(HOLE_SCENES.find(({ id }) => id === 'belt'));
const ring = { ...defined(scene.ring), count: 400 };
type Opened = Awaited<ReturnType<typeof openWorld>>;
const distances = ({ world }: Opened) => {
  const [x = 0, y = 0, z = 0] = world.positions.subarray(3 * world.heart);
  const { beltPositions: p } = world;
  return Array.from({ length: ring.count }, (_, i) =>
    Math.hypot((p[3 * i] ?? 0) - x, (p[3 * i + 1] ?? 0) - y, (p[3 * i + 2] ?? 0) - z),
  );
};

it('keeps the asteroids around a black hole at their distances', async () => {
  const opened = await openWorld(scene.speed, undefined, true, scene.bodies, ring);
  opened.run(2);
  const start = distances(opened);
  expect(Math.min(...start)).toBeGreaterThan(0.95 * ring.near);
  expect(Math.max(...start)).toBeLessThan(1.05 * ring.far);
  // The closest ones need 0.23 days for an orbit, and this is 0.6 days.
  opened.run(600);
  distances(opened).forEach((distance, i) => {
    expect(Math.abs(distance / defined(start[i]) - 1)).toBeLessThan(0.12);
  });
}, 60_000);

it('keeps them after the scene is saved and opened', async () => {
  const original = await openWorld(scene.speed, undefined, true, scene.bodies, ring);
  original.run(50);
  const text = writeScene(await original.finish(original.world.save('Belt')));
  const read = readScene(text, ROOM);
  expect(read.ring).toEqual(ring);
  const copy = await openWorld(scene.speed, read);
  copy.run(1);
  expect(await copy.world.asteroidNames()).toContain('400 Shard 400');
  const [a, b] = [distances(original), distances(copy)];
  a.forEach((distance, i) => expect(defined(b[i]) / distance).toBeCloseTo(1, 1));
  const broken = JSON.parse(text) as { ring: { count: number } };
  broken.ring.count = 1e9;
  expect(() => readScene(JSON.stringify(broken), ROOM)).toThrow('ring.count');
}, 60_000);
