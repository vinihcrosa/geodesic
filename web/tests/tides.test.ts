import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Triple } from '../src/sim/messages';
import { eccentricityOf } from '../src/sim/orbit-path';
import {
  GAS_VALUES,
  NEIGHBORS,
  describeGas,
  findNeighbors,
  type GasOptions,
} from '../src/render/stream/shape';
import { Course, momentAt } from '../src/universe/course';
import { HOLE_SCENES } from '../src/universe/hole-scenes';
import { readScene, writeScene } from '../src/universe/saved-scene';
import { STREAM_LIMITS } from '../src/universe/streams';
import { ROOM, type World } from '../src/universe/world';
import { openWorld, stage } from './encounter-stage';
import { createRandom } from '../src/random';
import { defined } from './helpers';

beforeEach(() => {
  vi.spyOn(performance, 'now').mockReturnValue(0);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('the gas on screen', () => {
  const count = 600;
  const random = createRandom(4);
  /** A ball of gas with a radius of one, at a distance of 100 from the hole. */
  const ball = new Float64Array(3 * count);
  for (let i = 0; i < count;) {
    const p = [0, 1, 2].map(() => 2 * random() - 1);
    if (Math.hypot(...p) > 1) continue;
    ball.set([100 + defined(p[0]), defined(p[1]), defined(p[2])], 3 * i);
    i += 1;
  }
  const numbers = Int32Array.from({ length: count }, (_, i) => i);
  const neighbors = findNeighbors(numbers, ball, count);
  const describeParts = (places: Float64Array, rest: Partial<GasOptions> = {}) => {
    const target = new Float32Array(GAS_VALUES * count);
    const area = describeGas(
      {
        places,
        numbers,
        neighbors,
        camera: [100, 0, 400],
        right: [1, 0, 0],
        up: [0, 1, 0],
        pixelAngle: 1e-5,
        count,
        radius: 1,
        seen: 1,
        temperature: 14_000,
        age: 10,
        hole: { place: [0, 0, 0], radius: 1 },
        ...rest,
      },
      target,
      0,
    );
    const mean = (value: (part: Float32Array) => number) =>
      numbers.reduce((sum, i) => sum + value(target.subarray(GAS_VALUES * i)), 0) / count;
    return {
      area,
      target,
      // The graphics card makes a part darker and colder when its ellipse grows.
      ellipse: mean((part) =>
        Math.sqrt(defined(part[4]) * defined(part[5]) - defined(part[8]) ** 2),
      ),
      along: mean((part) => Math.sqrt(defined(part[4]))),
      across: mean((part) => Math.sqrt(defined(part[5]))),
    };
  };

  it('knows which parts were next to each other', () => {
    const apart = (i: number, j: number) =>
      Math.hypot(...[0, 1, 2].map((k) => defined(ball[3 * i + k]) - defined(ball[3 * j + k])));
    for (const i of [0, 17, 333]) {
      const closest = [...numbers]
        .filter((j) => j !== i)
        .sort((a, b) => apart(i, a) - apart(i, b))
        .slice(0, NEIGHBORS);
      const own = neighbors.around.slice(NEIGHBORS * i, NEIGHBORS * (i + 1));
      expect(new Set(own)).toEqual(new Set(closest));
    }
  });

  it('gets longer and thinner where the stream stretches', () => {
    const star = describeParts(ball);
    const stretched = describeParts(ball.map((v, i) => (i % 3 === 0 ? 100 + 5 * (v - 100) : v)));
    expect(star.along / star.across).toBeCloseTo(1, 0);
    expect(stretched.along).toBeGreaterThan(3 * stretched.across);
    expect(star.ellipse).toBeGreaterThan(0.5);
    expect(star.ellipse).toBeLessThan(2);
    expect(stretched.ellipse).toBeGreaterThan(3 * star.ellipse);
    expect(stretched.area).toBeGreaterThan(2 * star.area);
  });

  it('is still finite when almost all of it is gone', () => {
    const last = { places: ball.slice(0, 3), numbers: Int32Array.of(0) };
    const target = new Float32Array(GAS_VALUES);
    const camera: Triple = [100, 0, 400];
    describeGas(
      {
        ...last,
        neighbors,
        camera,
        right: [1, 0, 0],
        up: [0, 1, 0],
        pixelAngle: 1e-3,
        count,
        radius: 1,
        seen: 3,
        temperature: 5000,
        age: 0,
        hole: null,
      },
      target,
      0,
    );
    expect([...target].every(Number.isFinite)).toBe(true);
    expect(target[3]).toBeLessThan(0.01);
  });
});

describe('the course of a small world', () => {
  const moments = [
    { time: 0, speed: 1, distance: 10 },
    { time: 2, speed: 4, distance: 1000 },
  ];

  it('changes by equal factors in equal times', () => {
    expect(momentAt(moments, -1)).toEqual({ speed: 1, distance: 10 });
    expect(momentAt(moments, 1).speed).toBeCloseTo(2, 12);
    expect(momentAt(moments, 1).distance).toBeCloseTo(100, 10);
    expect(momentAt(moments, 9)).toEqual({ speed: 4, distance: 1000 });
  });

  it('leaves the pace and the camera to the user, each one when it is taken', () => {
    const timeline = { time: 5 };
    const simulation = { speed: 1, timeline };
    const seen: number[] = [];
    const navigator = {
      commands: 0,
      travelling: false,
      approach: (distance: number) => seen.push(distance),
    };
    const clock = { setSpeed: (speed: number) => (simulation.speed = speed) };
    const world = { simulation, navigator, clock, state: {} } as unknown as World;
    const course = new Course(moments, 5);
    course.update(world);
    timeline.time = 6;
    course.update(world);
    expect(simulation.speed).toBeCloseTo(2, 12);
    simulation.speed = 7;
    timeline.time = 7;
    course.update(world);
    expect(simulation.speed).toBe(7);
    expect(seen.at(-1)).toBeCloseTo(1000, 9);
    navigator.commands = 1;
    timeline.time = 6;
    course.update(world);
    expect(seen).toHaveLength(3);
  });
});

describe('bodies that a black hole tears apart', () => {
  const scene = defined(HOLE_SCENES.find(({ id }) => id === 'torn-star'));
  const until = (opened: Awaited<ReturnType<typeof openWorld>>, time: number) => {
    for (let i = 0; i < 20_000 && (opened.world.state?.time ?? 0) < time; i += 1) opened.run(1);
  };

  it('become a stream, of which the hole swallows a third, as the text says', async () => {
    const opened = await openWorld(scene.speed, undefined, true, scene.bodies);
    const { world, impacts } = opened;
    const start = defined(scene.bodies[0]).mass;
    const star = defined(scene.bodies[1]).mass;
    const place = world.bodies.findIndex(({ id }) => id === scene.bodies[1]?.id);
    until(opened, 5 / 86_400);
    expect(world.exists(place)).toBe(true);
    until(opened, 60 / 86_400);
    expect(scene.explanation.join(' ')).toContain('A third of the gas');
    expect(impacts[0]?.outcome).toBe('torn');
    expect(world.exists(place)).toBe(false);
    const swallowed = defined(world.state?.bodies.massive.mass[0]) - start;
    expect(swallowed / star).toBeGreaterThan(0.28);
    expect(swallowed / star).toBeLessThan(0.38);
    expect(world.streams.count).toBeGreaterThan(1500);
    expect(world.streams.count / STREAM_LIMITS.stream).toBeCloseTo(1 - swallowed / star, 2);
    // The gas is neither fragments nor marks on something.
    expect(world.roster.fragments.size).toBe(0);
  }, 60_000);

  it('continue the same way after a scene is saved and opened', async () => {
    const original = await openWorld(scene.speed, undefined, true, scene.bodies);
    until(original, 14 / 86_400);
    const saved = await original.finish(original.world.save('Stream'));
    expect(saved.streams).toHaveLength(1);
    const copy = await openWorld(scene.speed, readScene(writeScene(saved), ROOM));
    copy.run(1);
    // Some more parts can fall in the first frame.
    const count = saved.snapshot.small.count;
    expect(copy.world.streams.count / count).toBeCloseTo(1, 2);
    const [a, b] = [original, copy].map(({ world }) => defined(world.streams.flows[0]));
    expect(b?.stream.temperature).toBe(a?.stream.temperature);
    expect(b?.stream.first).toBe(a?.stream.first);
  }, 60_000);

  it('come back whole with an undo of what was changed before', async () => {
    const { world, run, finish, impacts, target } = await stage('black-hole', undefined, true);
    for (let i = 0; i < 4000 && world.exists(target); i += 1) run(1);
    expect(world.exists(target)).toBe(false);
    expect(impacts.some(({ outcome }) => outcome === 'torn')).toBe(true);
    expect(world.streams.count).toBeGreaterThan(1000);
    await finish(world.undo());
    run(3);
    expect(world.exists(target)).toBe(true);
    expect(world.streams.count).toBe(0);
  }, 60_000);
});

it('says how long an orbit is', () => {
  const orbit = (speed: number) =>
    eccentricityOf({
      position: [1, 0, 0],
      velocity: [0, speed, 0],
      mu: 1,
      shown: [1, 0, 0],
    });
  expect(orbit(1)).toBeCloseTo(0, 7);
  expect(orbit(Math.sqrt(1.5))).toBeCloseTo(0.5, 12);
  expect(orbit(2)).toBeCloseTo(3, 12);
});
