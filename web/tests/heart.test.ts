import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LIGHT_SPEED, horizonRadius } from '../src/sim/core';
import type { Triple } from '../src/sim/messages';
import { directionAt, momentAt, smoothBetween } from '../src/universe/course';
import {
  BEHIND,
  FLYBY_CLOSEST,
  HEART_MASS,
  HEART_SCENES,
  RIGHT,
  WORLDS,
  passing,
  sweep,
} from '../src/universe/heart';
import type { Lesson } from '../src/universe/lessons';
import { lessonAddress } from '../src/universe/lessons';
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

const HORIZON = horizonRadius(HEART_MASS);
const sceneOf = (id: string) => defined(HEART_SCENES.find((scene) => scene.id === id));
type Opened = Awaited<ReturnType<typeof openWorld>>;
const open = async (scene: Lesson, speed = 0.01, count = 0) => {
  const ring = count > 0 ? { ...defined(scene.ring), count } : undefined;
  const opened = await openWorld(speed, undefined, true, scene.bodies, ring);
  opened.run(2);
  return opened;
};
const placeOf = ({ world }: Opened, i: number): Triple => {
  const [x, y, z] = [0, 1, 2].map(
    (k) =>
      (defined(world.positions[3 * i + k]) - defined(world.positions[3 * world.heart + k])) /
      HORIZON,
  );
  return [defined(x), defined(y), defined(z)];
};
const direction = (azimuth: number, elevation: number): Triple => {
  const [a, e] = [(azimuth * Math.PI) / 180, (elevation * Math.PI) / 180];
  return [Math.cos(e) * Math.cos(a), Math.cos(e) * Math.sin(a), Math.sin(e)];
};
const dot = (a: Triple, b: Triple) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const placeIn = ({ world }: Opened, name: string) =>
  world.bodies.findIndex((body) => body.name === name);
const timeOf = ({ world }: Opened) => world.simulation.timeline.time;

describe('the main scene of the black hole', () => {
  it('has an address that is easy to share, and each experiment its own', () => {
    expect(lessonAddress(sceneOf('heart'))).toContain('scene=black-hole');
    expect(lessonAddress(sceneOf('flyby'))).toContain('lesson=flyby');
  });

  it('keeps every world and the belt in place for an hour of watching', async () => {
    const scene = sceneOf('heart');
    const opened = await open(scene, 1, 200);
    const { world, run, impacts } = opened;
    run(2);
    const rock = (i: number) => {
      const at = (k: number) => defined(world.positions[3 * world.heart + k]);
      const p = world.beltPositions;
      return Math.hypot(...[0, 1, 2].map((k) => defined(p[3 * i + k]) - at(k)));
    };
    const start = Array.from({ length: 200 }, (_, i) => rock(i));
    // The pace of the scene is 0.01 days for each second, so an hour is 36 days.
    let checked = 0;
    while (timeOf(opened) < 36) {
      run(20);
      WORLDS.forEach(([, name, radii]) => {
        const distance = Math.hypot(...placeOf(opened, placeIn(opened, name)));
        expect(Math.abs(distance / radii - 1)).toBeLessThan(0.01);
      });
      checked += 1;
    }
    expect(checked).toBeGreaterThan(50);
    expect(impacts).toHaveLength(0);
    start.forEach((distance, i) => {
      expect(Math.abs(rock(i) / distance - 1)).toBeLessThan(0.12);
    });
    // Gas from outside replaces what falls.
    expect(defined(world.disks[0]).strength).toBeGreaterThan(0.9);
  }, 120_000);

  it('ends the introduction at the first view', () => {
    const scene = sceneOf('heart');
    const course = defined(scene.course);
    const end = defined(course.at(-1));
    expect(directionAt(course, end.time)).toEqual({
      azimuth: scene.azimuth,
      elevation: scene.elevation,
    });
    expect(end.distance).toBe(scene.distance);
    expect(momentAt(course, 0).speed).toBe(scene.speed);
  });

  it('still has gas from outside after it is saved and opened', async () => {
    const original = await open(sceneOf('heart'));
    original.run(5);
    const text = writeScene(await original.finish(original.world.save('Heart')));
    const copy = await openWorld(0.05, readScene(text, ROOM));
    copy.run(2);
    const before = defined(copy.world.disks[0]);
    copy.run(300);
    const after = defined(copy.world.disks[0]);
    expect(before.fed).toBe(true);
    expect(after.mass).toBe(before.mass);
  }, 60_000);
});

describe('the experiments', () => {
  it('let a star pass behind the hole, whole, and leave', async () => {
    const scene = sceneOf('flyby');
    const opened = await open(scene, 0.005);
    const { world, run } = opened;
    const star = placeIn(opened, 'Visitor');
    const back = direction(scene.azimuth, scene.elevation);
    let [closest, fastest, behind, turned] = [Infinity, 0, 1, 0];
    let last: { place: Triple; time: number } | null = null;
    while (timeOf(opened) < 1.5) {
      run(5);
      const place = placeOf(opened, star);
      const size = Math.hypot(...place);
      closest = Math.min(closest, size);
      behind = Math.min(behind, dot(place, back) / size);
      if (last) {
        const step = Math.hypot(...place.map((v, k) => v - defined(last?.place[k])));
        const days = timeOf(opened) - last.time;
        if (days > 0) fastest = Math.max(fastest, (step * HORIZON) / days / LIGHT_SPEED);
        turned += Math.acos(Math.min(dot(place, last.place) / size / Math.hypot(...last.place), 1));
      }
      last = { place, time: timeOf(opened) };
    }
    expect(closest).toBeCloseTo(FLYBY_CLOSEST, 1);
    // Exactly behind, seen from the first view, less than its own size away from the line.
    expect(behind).toBeLessThan(-0.9998);
    expect(fastest).toBeGreaterThan(0.25);
    expect(turned).toBeGreaterThan(Math.PI);
    expect(world.exists(star)).toBe(true);
    expect(Math.hypot(...placeOf(opened, star))).toBeGreaterThan(200);
  }, 120_000);

  it('would tear that star closer than nine radii', async () => {
    const scene = sceneOf('flyby');
    const closer = passing(58, 8.5, BEHIND, RIGHT);
    const bodies = [...scene.bodies.slice(0, -1), { ...defined(scene.bodies.at(-1)), ...closer }];
    const opened = await open({ ...scene, bodies });
    while (timeOf(opened) < 0.3) opened.run(5);
    expect(opened.impacts[0]?.outcome).toBe('torn');
  }, 60_000);

  it('make a white dwarf turn around the edge before it falls', async () => {
    const scene = sceneOf('capture');
    const opened = await open(scene, 0.002);
    const { world, run, impacts } = opened;
    const star = placeIn(opened, 'White dwarf');
    const start = defined(world.state?.bodies.massive.mass[0]);
    let turned = 0;
    let last: Triple | null = null;
    while (world.exists(star) && timeOf(opened) < 0.3) {
      run(1);
      const place = placeOf(opened, star);
      const size = Math.hypot(...place);
      if (last && size < 3 && world.exists(star)) {
        turned += Math.acos(Math.min(dot(place, last) / size / Math.hypot(...last), 1));
      }
      last = place;
    }
    expect(world.exists(star)).toBe(false);
    expect(impacts.some(({ outcome }) => outcome === 'torn')).toBe(false);
    expect(turned / (2 * Math.PI)).toBeGreaterThan(1);
    const now = defined(world.state?.bodies.massive.mass[0]);
    expect(now - start).toBeCloseTo(defined(scene.bodies.at(-1)).mass, 6);
    // The whirl is on screen while the pace is slow.
    expect(momentAt(defined(scene.course), timeOf(opened)).speed).toBeLessThan(0.003);
  }, 60_000);

  it('would let it go with a speed one part in a thousand higher', async () => {
    const scene = sceneOf('capture');
    const bodies = scene.bodies.map((body, i) =>
      i < scene.bodies.length - 1
        ? body
        : { ...body, velocity: body.velocity.map((v) => v * 1.001) as unknown as Triple },
    );
    const opened = await open({ ...scene, bodies }, 0.005);
    while (timeOf(opened) < 0.5) opened.run(5);
    expect(opened.world.exists(placeIn(opened, 'White dwarf'))).toBe(true);
  }, 60_000);

  it('make a disk of a star, which grows while the pace is slow', async () => {
    const scene = sceneOf('disruption');
    const opened = await open(scene, 0.01);
    const { world, run, impacts } = opened;
    const star = placeIn(opened, 'Doomed star');
    let closest = Infinity;
    while (world.exists(star)) {
      run(1);
      if (world.exists(star)) closest = Math.min(closest, Math.hypot(...placeOf(opened, star)));
    }
    expect(impacts[0]?.outcome).toBe('torn');
    expect(closest).toBeCloseTo(9, 0);
    const torn = timeOf(opened);
    while (world.disks.length === 0) run(1);
    const born = timeOf(opened);
    expect(born - torn).toBeGreaterThan(0.45);
    expect(born - torn).toBeLessThan(0.65);
    expect(momentAt(defined(scene.course), born).speed).toBeLessThan(0.003);
    const grown = () => world.diskGrowth.of(defined(world.disks[0]), timeOf(opened));
    let last = grown();
    expect(last).toBeLessThan(0.1);
    while (last < 1) {
      run(1);
      expect(grown()).toBeGreaterThanOrEqual(last);
      last = grown();
    }
    expect(timeOf(opened) - born).toBeLessThan(0.08);
    run(200);
    const mass = defined(scene.bodies.at(-1)).mass;
    expect(defined(world.disks[0]).mass / mass).toBeGreaterThan(0.9);
    expect(defined(world.disks[0]).strength).toBeGreaterThan(1);
  }, 120_000);

  it('happen together in the last one, and nothing of it is an edit', async () => {
    const scene = sceneOf('everything');
    const swarm = defined(scene.swarm);
    const opened = await open(scene, 0.01, 200);
    const { world, run, impacts, finish } = opened;
    const [goliath, haven, stray] = ['Goliath', 'Haven', 'Stray'].map((name) =>
      placeIn(opened, name),
    );
    await finish(world.addSwarm(null, swarm));
    expect(world.history).toEqual({ undo: null, redo: null });
    // The scene runs for 40 seconds, at 0.01 days for each one.
    while (timeOf(opened) < 0.4) run(5);
    const rock = defined(swarm[0]).radius;
    const large = defined(scene.bodies.find(({ name }) => name === 'Goliath')).radius;
    const rain = impacts.filter(
      ({ radii: [a, b] }) =>
        Math.abs(Math.min(a, b) / rock - 1) < 1e-6 && Math.abs(Math.max(a, b) / large - 1) < 0.01,
    );
    expect(rain.length).toBeGreaterThan(100);
    expect(world.exists(defined(goliath))).toBe(true);
    expect(world.exists(defined(stray)) && world.exists(defined(haven))).toBe(false);
    expect(impacts.some(({ outcome }) => outcome === 'torn')).toBe(true);
  }, 120_000);
});

describe('the camera of an introduction', () => {
  it('goes through each moment without turning back between them', () => {
    const [times, values] = [
      [0, 1, 3, 4],
      [10, 2, 1, 5],
    ];
    times.forEach((time, i) =>
      expect(smoothBetween(times, values, time)).toBeCloseTo(defined(values[i]), 12),
    );
    let last = 10;
    for (let t = 0; t <= 3; t += 0.05) {
      const now = smoothBetween(times, values, t);
      expect(now).toBeLessThanOrEqual(last + 1e-12);
      last = now;
    }
    // No corner in the middle.
    const slope = (t: number) =>
      (smoothBetween(times, values, t + 1e-5) - smoothBetween(times, values, t - 1e-5)) / 2e-5;
    expect(slope(1 - 1e-4)).toBeCloseTo(slope(1 + 1e-4), 2);
  });

  it('knows the angle of a path, which is the one of a parabola far from the hole', () => {
    const [far, near] = [1e7, 1e5];
    const angle = sweep(far, near, 1, near / Math.sqrt(near - 1));
    expect(angle).toBeCloseTo(Math.acos((2 * near) / far - 1), 2);
  });
});
