import { readFile } from 'node:fs/promises';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Triple } from '../src/sim/messages';
import { PathFinder, PATH_VALUES } from '../src/sim/preview';
import { describeSystem } from '../src/sim/systems';
import { BODY_TYPES, circularSpeed } from '../src/universe/body-types';
import { Explorer } from '../src/universe/explorer';
import { World } from '../src/universe/world';
import { FRAME, ManualWorker, defined, loadCoreFile } from './helpers';

beforeEach(() => {
  vi.spyOn(performance, 'now').mockReturnValue(0);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const typeOf = (id: string) => defined(BODY_TYPES.find((type) => type.id === id));

/** The page without its image: two workers, one for the simulation and one for the paths. */
async function start(speed: number) {
  const cores = [await loadCoreFile(), await loadCoreFile()];
  const workers: ManualWorker[] = [];
  vi.stubGlobal(
    'Worker',
    vi.fn(function () {
      const worker = new ManualWorker(defined(cores[workers.length]));
      workers.push(worker);
      return worker;
    }),
  );
  vi.stubGlobal('fetch', async (address: string) => {
    const file = await readFile(new URL(`../public/${address}`, import.meta.url));
    return new Response(new Uint8Array(file));
  });
  const onProblem = (message: string) => {
    throw new Error(message);
  };
  const world = await World.start({ speed, mode: 'cinematic', asteroids: 40, onProblem });
  const explorer = new Explorer(world);
  const { launcher } = explorer;
  const turn = () => new Promise((resolve) => setImmediate(resolve));
  const run = async (frames: number) => {
    for (let frame = 0; frame < frames; frame += 1) {
      for (const worker of workers) worker.run();
      if (frame % 20 === 0) await turn();
      explorer.update(FRAME);
      world.advance(FRAME);
    }
  };
  await run(10);
  const place = (id: string) => world.bodies.findIndex((body) => body.id === id);
  const at = (slot: number): Triple => [
    defined(world.places[3 * slot]),
    defined(world.places[3 * slot + 1]),
    defined(world.places[3 * slot + 2]),
  ];
  /** Points at a place next to a body, seen from above. */
  const aim = (slot: number, x: number, y: number, drag = 0) => {
    const [cx, cy, cz] = at(slot);
    launcher.aim([cx + x, cy + y, cz + 1], [0, 0, -1], drag);
  };
  return { world, explorer, launcher, run, place, at, aim, turn };
}

/** The place of the path at some time, from the curve through the four points around it. */
function readPath(points: Float64Array, time: number): Triple {
  const count = points.length / PATH_VALUES;
  const value = (point: number, k: number) => defined(points[point * PATH_VALUES + k]);
  let i = 1;
  while (i + 3 < count && value(i + 1, 0) < time) i += 1;
  const near = [i - 1, i, i + 1, i + 2];
  return [1, 2, 3].map((k) =>
    near.reduce((sum, a) => {
      const others = near.filter((b) => b !== a);
      const at = value(a, 0);
      return (
        sum + others.reduce((w, b) => (w * (time - value(b, 0))) / (at - value(b, 0)), value(a, k))
      );
    }, 0),
  ) as unknown as Triple;
}

const distance = (a: Triple, b: Triple) => Math.hypot(...a.map((v, k) => v - defined(b[k])));

test('a circular orbit in a system of two bodies has an eccentricity below 0.01', async () => {
  const core = await loadCoreFile();
  for (const mass of [1e-15, 3e-6, 0.05]) {
    const kind = mass > 1e-9 ? 'massive' : 'small';
    const star = { position: [0, 0, 0], velocity: [0, 0, 0], mass: 1, radius: 0.005 } as const;
    const speed = circularSpeed(1.7, 1 + mass);
    const finder = new PathFinder(core, {
      serial: 1,
      system: describeSystem([star]),
      kind,
      body: { position: [0, 1.7, 0], velocity: [-speed, 0, 0], mass, radius: 1e-5 },
      traits: { seenScale: 0, seenPower: 0, center: 0, origin: 'added' },
      matter: { material: 'rock', spin: [0, 0, 0] },
      reference: 0,
      horizon: 850,
    });
    finder.run(Infinity);
    const { points } = finder.message;
    const distances = [];
    for (let i = 0; i < points.length; i += PATH_VALUES) {
      distances.push(Math.hypot(...points.subarray(i + 1, i + PATH_VALUES)));
    }
    const [low, high] = [Math.min(...distances), Math.max(...distances)];
    expect((high - low) / (high + low), kind).toBeLessThan(1e-4);
    expect(finder.message.impact).toBeNull();
    finder.dispose();
  }
});

test('the preview does not change the simulation, and time waits', async () => {
  const { world, launcher, run, place, aim } = await start(1);
  world.clock.pause();
  await run(3);
  const before = { time: world.state?.time, values: [...defined(world.state).values] };
  world.clock.resume();
  world.clock.pause();
  launcher.begin(typeOf('blue-giant'));
  for (let i = 0; i < 60; i += 1) {
    aim(place('sun'), 1 + 0.05 * i, 2);
    await run(1);
  }
  expect(defined(launcher.report).period).toBeGreaterThan(100);
  expect(launcher.answers).toBeGreaterThan(20);
  expect(world.heart).toBe(0);
  expect(world.bodies.filter(({ added }) => added)).toHaveLength(1);
  launcher.cancel();
  await run(3);
  expect(world.bodies.filter(({ added }) => added)).toHaveLength(0);
  expect({ time: world.state?.time, values: [...defined(world.state).values] }).toEqual(before);
});

test.each([
  ['a planet thrown around the Sun', 'mars', 'sun', [2.4, 0.6], 150, 400, 40],
  ['an asteroid around the Sun', 'small-asteroid', 'sun', [0.3, 1.9], 0, 300, 40],
  ['a moon of the Earth', 'moon', 'earth', [0.03, 0.08], 0, 2, 0.1],
  ['a pass next to Mars', 'moon', 'mars', [0.12, 0.05], 300, 12, 1],
] as const)(
  '%s follows its path',
  async (_, type, near, [x, y], drag, days, speed) => {
    const { world, explorer, launcher, run, place, at, aim } = await start(speed);
    const around = place(near);
    if (near !== 'sun') {
      explorer.visit(around);
      await run(400);
    }
    launcher.begin(typeOf(type));
    await run(200);
    aim(around, x, y);
    if (drag > 0) {
      launcher.press();
      aim(around, x + 0.2, y - 0.31, drag);
    }
    await run(10);
    const { path, reference } = defined(launcher.drawing);
    expect(path.done).toBe(true);
    expect(path.impact).toBeNull();
    const { points } = path;
    const begin = defined(world.state).time;
    const slot = await Promise.all([launcher.launch(), run(20)]).then(([place]) => place);
    const size = defined(world.radii[slot]);
    let worst = 0;
    while (defined(world.state).time < begin + days) {
      await run(1);
      const state = defined(world.state);
      const [own, other] = [world.read(state, slot), world.read(state, reference)];
      const real = own.position.map((v, k) => v - defined(other.position[k])) as unknown as Triple;
      worst = Math.max(worst, distance(real, readPath(points, state.time - begin)));
    }
    // Compared with the size on screen of the body itself.
    console.log(`${near} ${type}: ${(worst / size).toExponential(1)} radii`);
    expect(worst).toBeLessThan(0.1 * size);
    expect(at(slot).every(Number.isFinite)).toBe(true);
  },
  30_000,
);

test('a planet thrown at the Earth hits it when the path says', async () => {
  const { world, explorer, launcher, run, place, aim } = await start(1);
  const earth = place('earth');
  explorer.visit(earth);
  await run(400);
  launcher.begin(typeOf('mars'));
  await run(200);
  aim(earth, 0.06, 0.05);
  launcher.press();
  aim(earth, 0, 0, 130);
  await run(10);
  const report = defined(launcher.report);
  const impact = defined(report.impact);
  expect(impact.name).toBe('Earth');
  const begin = defined(world.state).time;
  await Promise.all([launcher.launch(), run(20)]);
  while (world.collisions.length === 0 && defined(world.state).time < begin + 60) await run(1);
  const [collision] = world.collisions;
  expect(defined(collision).time - begin).toBeCloseTo(impact.time, 3);
  expect(defined(collision).speed / impact.speed).toBeCloseTo(1, 3);
}, 30_000);

test('a body cannot start inside another one', async () => {
  const { launcher, run, place, aim, world } = await start(1);
  launcher.begin(typeOf('earth'));
  await run(5);
  aim(place('sun'), 0.01, 0.02);
  expect(defined(launcher.report).problem).toMatch('Sun is already');
  launcher.press();
  expect(await launcher.launch()).toBe(-1);
  expect(world.bodies.filter(({ id }) => id !== '').length).toBe(32);
});

test('after an undo, the next launch makes time run again, but not after a pause of the user', async () => {
  const { world, explorer, launcher, run, place, aim } = await start(0.25);
  const { clock } = world;
  explorer.visit(place('earth'));
  await run(400);
  const launch = async () => {
    launcher.begin(typeOf('small-asteroid'));
    await run(200);
    aim(place('earth'), 0.02, 0.01);
    const done = launcher.launch();
    await run(60);
    expect(await done).toBeGreaterThan(0);
  };
  const undo = async () => {
    const done = world.undo();
    await run(60);
    await done;
    expect(clock.paused).toBe(true);
  };
  await launch();
  expect(clock.paused).toBe(false);
  await undo();
  await launch();
  expect(clock.paused).toBe(false);
  clock.pause();
  await undo();
  await launch();
  expect(clock.paused).toBe(true);
});

test('the path of a planet ends where a black hole tears it apart', async () => {
  const hole = { position: [0, 0, 0], velocity: [0, 0, 0], mass: 10, radius: 2e-7 } as const;
  const planet = { mass: 3e-6, radius: 4.26e-5 };
  for (const [radius, torn] of [
    [planet.radius, true],
    // Smaller than 200 km, its own strength keeps it whole until the horizon.
    [1e-6, false],
  ] as const) {
    const finder = new PathFinder(await loadCoreFile(), {
      serial: 1,
      system: describeSystem([hole], undefined, undefined, [{ material: 'hole', spin: [0, 0, 0] }]),
      kind: 'massive',
      body: { ...planet, radius, position: [0, 0.05, 0], velocity: [0, 0, 0] },
      traits: { seenScale: 0, seenPower: 0, center: 0, origin: 'added' },
      matter: { material: 'rock', spin: [0, 0, 0] },
      reference: 0,
      horizon: 10,
    });
    finder.run(Infinity);
    const impact = defined(finder.message.impact);
    expect(impact.torn).toBe(torn);
    if (torn) expect(impact.distance / radius).toBeCloseTo(Math.cbrt(10 / 3e-6), 1);
    finder.dispose();
  }
});
