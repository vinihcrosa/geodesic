import { readFile } from 'node:fs/promises';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Triple } from '../src/sim/messages';
import { BODY_TYPES, circularSpeed, createBody } from '../src/universe/body-types';
import { Explorer } from '../src/universe/explorer';
import { checkMass, checkPosition, checkRadius, checkVelocity } from '../src/universe/validation';
import { MASS_LIMIT, MOST_ADDED, World } from '../src/universe/world';
import { FRAME, ManualWorker, defined, loadCoreFile } from './helpers';

beforeEach(() => {
  // On a slow computer the simulation slows time down. Here every step is free.
  vi.spyOn(performance, 'now').mockReturnValue(0);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function start(speed = 5, asteroids = 60) {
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
  const onProblem = (message: string) => {
    throw new Error(message);
  };
  const world = await World.start({ speed, mode: 'cinematic', asteroids, onProblem });
  const explorer = new Explorer(world);
  const run = (frames: number) => {
    for (let frame = 0; frame < frames; frame += 1) {
      worker.run();
      world.advance(FRAME);
    }
  };
  /** Waits for an edit while the frames continue. */
  const wait = async <T>(change: Promise<T>): Promise<T> => {
    const progress = { done: false };
    const end = () => (progress.done = true);
    change.then(end, end);
    while (!progress.done) {
      worker.run();
      // In a browser, each message is received in its own task.
      await new Promise((resolve) => setImmediate(resolve));
      world.advance(FRAME);
    }
    run(3);
    return change;
  };
  run(10);
  const { workshop } = explorer;
  const snapshot = () => {
    const state = defined(world.state);
    const { massive, small } = state.bodies;
    return {
      time: state.time,
      values: state.values.slice(0, 6 * (massive.count + small.count)),
      mass: [...massive.mass],
      names: world.bodies.map(({ name }) => name),
      ids: [...world.roster.ids],
    };
  };
  return { world, explorer, workshop, run, wait, snapshot };
}

const place = (world: World, id: string) => world.bodies.findIndex((body) => body.id === id);

test('every type can be added, and is what its values say', async () => {
  const { world, workshop, wait, run } = await start(1);
  for (const type of BODY_TYPES) {
    const slot = await wait(workshop.create(type.id));
    const body = defined(world.bodies[slot]);
    expect(body.kind).toBe(type.kind);
    expect(body.mass).toBe(type.mass);
    const draft = defined(workshop.read(slot));
    expect(draft.kind, type.id).toBe(type.mass > MASS_LIMIT ? 'massive' : 'small');
    expect(workshop.check(slot, draft)).toEqual({});
    expect(type.kind === 'asteroid').toBe(defined(world.roster.rocks[slot]) >= 0);
  }
  const names = world.bodies.map(({ name }) => name).filter((name) => name !== '');
  expect(new Set(names).size).toBe(names.length);
  run(60);
  expect(names.length).toBe(world.bodies.filter(({ id }) => id !== '').length);
});

test('a body starts in a circular orbit, away from the others', async () => {
  const { workshop, wait } = await start();
  const slot = await wait(workshop.create('mars'));
  const orbit = defined(workshop.orbitOf(defined(workshop.read(slot))));
  expect(orbit.eccentricity).toBeLessThan(0.01);
});

test('a star changes the orbits of the others at once, and undo returns to the exact state', async () => {
  const { world, workshop, wait, run, snapshot } = await start();
  world.clock.pause();
  run(3);
  const before = snapshot();
  await wait(workshop.create('sun'));
  const after = snapshot();
  expect(after.time).toBe(before.time);
  expect(after.names).toContain('Sol');
  // The other bodies are where they were, and only their future is different.
  world.clock.resume();
  run(40);
  const disturbed = snapshot();
  await wait(workshop.undo());
  expect(world.clock.paused).toBe(true);
  expect(snapshot()).toEqual(before);
  world.clock.resume();
  run(40);
  const earth = place(world, 'earth');
  const alone = snapshot();
  expect(alone.time).toBe(disturbed.time);
  const count = alone.mass.length;
  const x = (state: typeof alone, total: number) => defined(state.values[0 * total + earth]);
  expect(Math.abs(x(alone, count) - x(disturbed, count + 1))).toBeGreaterThan(1e-7);
  await wait(workshop.redo());
  expect(snapshot()).toEqual(after);
});

test('values change one by one, and the mass decides whether a body attracts others', async () => {
  const { world, workshop, wait, snapshot, run } = await start();
  world.clock.pause();
  run(3);
  const states = [snapshot()];
  const mars = place(world, 'mars');
  const change = async (slot: number, values: object) => {
    const result = await wait(workshop.apply(slot, { ...defined(workshop.read(slot)), ...values }));
    states.push(snapshot());
    return result;
  };
  await change(mars, { name: 'Barsoom' });
  expect(world.bodies[mars]?.name).toBe('Barsoom');
  await change(mars, { mass: 1e-3, radius: 4e-4 });
  expect(workshop.read(mars)).toMatchObject({ mass: 1e-3, radius: 4e-4, name: 'Barsoom' });
  await change(mars, { position: [0, 1.4, 0.1], velocity: [0.014, 0, 0] });
  const moved = defined(workshop.read(mars));
  [0, 1.4, 0.1].forEach((v, k) => expect(moved.position[k]).toBeCloseTo(v, 14));

  // An asteroid of the belt that becomes a planet has its own place in the list.
  const guest = world.follow(3, '4 Vesta');
  run(1);
  expect(workshop.read(guest)?.kind).toBe('small');
  const slot = await change(guest, { mass: 1e-7 });
  expect(workshop.read(slot)).toMatchObject({ kind: 'massive', name: 'Vesta', mass: 1e-7 });
  await change(slot, { mass: 1e-12 });

  for (let i = states.length - 2; i >= 0; i -= 1) {
    await wait(workshop.undo());
    const state = snapshot();
    expect(state.values).toEqual(defined(states[i]).values);
    expect(state.mass).toEqual(defined(states[i]).mass);
    expect(world.bodies[mars]?.name).toBe(i === 0 ? 'Mars' : 'Barsoom');
  }
  expect(workshop.history.undo).toBeNull();
});

test('removing a planet frees its moons, and the camera goes somewhere else', async () => {
  const { world, explorer, workshop, wait, run } = await start();
  const jupiter = place(world, 'jupiter');
  explorer.visit(jupiter);
  run(200);
  const io = place(world, 'io');
  const at = () => [0, 1, 2].map((k) => defined(world.places[3 * io + k]));
  const before = at();
  await wait(workshop.remove(jupiter));
  expect(world.bodies[jupiter]?.id).toBe('');
  expect(world.bodies[io]?.parent).toBeNull();
  expect(explorer.focus).not.toBe(jupiter);
  // Io was drawn far from the planet. It goes to its real place without a jump.
  const real = () => [0, 1, 2].map((k) => defined(world.positions[3 * io + k]));
  const apart = (a: number[], b: number[]) => Math.hypot(...a.map((v, k) => v - defined(b[k])));
  expect(apart(at(), before)).toBeLessThan(0.4 * apart(before, real()));
  run(400);
  expect(apart(at(), real())).toBeLessThan(1e-6);
  await wait(workshop.remove(world.heart));
  run(30);
  expect(world.bodies[world.heart]?.id).toBe('saturn');
  expect(world.stars).toEqual([]);
  expect(world.navigator.camera.every(Number.isFinite)).toBe(true);
});

test('the camera follows the body that absorbs the one in the center', async () => {
  const { world, explorer, workshop, wait, run } = await start(1);
  const earth = place(world, 'earth');
  const target = defined(workshop.read(earth));
  const slot = await wait(workshop.create('moon'));
  const [x, y, z] = target.position;
  const [vx, vy, vz] = target.velocity;
  const draft = { ...defined(workshop.read(slot)) };
  await wait(
    workshop.apply(slot, {
      ...draft,
      position: [x * 1.03, y * 1.03, z],
      // Slower than the escape speed, so they merge.
      velocity: [vx - 0.004 * x, vy - 0.004 * y, vz],
    }),
  );
  explorer.visit(slot);
  world.navigator.jump(slot, world.viewOf(slot));
  run(1);
  for (let frame = 0; frame < 900 && world.collisions.length === 0; frame += 1) {
    const camera = [...world.navigator.camera];
    run(1);
    const jump = Math.hypot(...camera.map((v, k) => v - defined(world.navigator.camera[k])));
    // The center starts to move to the other body, a seventh of the way in each frame.
    expect(jump).toBeLessThan(0.15 * world.navigator.distance);
  }
  expect(world.collisions).toHaveLength(1);
  expect(world.bodies[slot]?.id).toBe('');
  expect(explorer.focus).toBe(earth);
  run(120);
  expect(world.navigator.centered).toBe(true);
});

test('another mode after an edit keeps the sizes of every body', async () => {
  const { world, workshop, wait, run } = await start(1);
  const slot = await wait(workshop.create('sun'));
  world.setMode('real');
  run(5);
  expect(world.radii[slot]).toBe(world.bodies[slot]?.radius);
  await wait(workshop.remove(place(world, 'moon')));
  world.setMode('cinematic');
  run(5);
  expect(defined(world.radii[slot])).toBeGreaterThan(20 * defined(world.bodies[slot]).radius);
  await wait(workshop.undo());
  run(5);
  expect(world.bodies.some(({ id }) => id === 'moon')).toBe(true);
});

test('there is a limit, and it is explained', async () => {
  const { workshop, wait } = await start(1, 0);
  for (let i = 0; i < MOST_ADDED; i += 1) await wait(workshop.create('small-asteroid'));
  await expect(wait(workshop.create('small-asteroid'))).rejects.toThrow('Remove one of them');
});

test('invalid values say why', () => {
  const earth = 3e-6;
  expect(checkMass(NaN, 'planet')).toMatch('number');
  expect(checkMass(0, 'planet')).toMatch('more than zero');
  expect(checkMass(0.2, 'planet')).toMatch('star');
  expect(checkMass(0.01, 'star')).toMatch('Too light');
  expect(checkMass(200, 'star')).toMatch('150');
  expect(checkMass(earth, 'asteroid')).toMatch('planet');
  expect(checkMass(earth, 'planet')).toBeNull();
  expect(checkRadius(-1, earth)).toMatch('zero');
  expect(checkRadius(1e-9, 1)).toMatch('black hole');
  expect(checkRadius(4e-5, earth)).toBeNull();
  expect(checkRadius(5e-4, earth)).toMatch('more mass');
  expect(checkRadius(5e-3, earth)).toMatch('2.5 Jupiters');
  expect(checkRadius(5e-3, 1, 'star')).toBeNull();
  const others = [{ name: 'Mars', position: [1.5, 0, 0] as Triple, radius: 0.01 }];
  expect(checkPosition([1.5, 0.005, 0], 1e-5, others)).toMatch('Mars');
  expect(checkPosition([500, 0, 0], 1e-5, others)).toMatch('400 AU');
  expect(checkPosition([1, 0, 0], 1e-5, others)).toBeNull();
  expect(checkVelocity([200, 0, 0])).toMatch('light');
  expect(checkVelocity([0, circularSpeed(1, 1), 0])).toBeNull();
  const [type] = BODY_TYPES;
  const taken = new Set(defined(type).names);
  expect(createBody(defined(type), 'x', taken).name).toBe('Small asteroid 2');
});
