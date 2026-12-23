import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { horizonRadius } from '../src/sim/core';
import {
  MOST_HEAT,
  describeDisk,
  heatAt,
  lightOf,
  shownLight,
  temperatureOfDisk,
  turnDisk,
} from '../src/universe/accretion';
import { FIRST_DISK, HOLE_SCENES } from '../src/universe/hole-scenes';
import { readScene, writeScene } from '../src/universe/saved-scene';
import { ROOM } from '../src/universe/world';
import { axesOf } from '../src/render/technical/hole-disks';
import { openWorld } from './encounter-stage';
import { defined } from './helpers';

beforeEach(() => {
  vi.spyOn(performance, 'now').mockReturnValue(0);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const sceneOf = (id: string) => defined(HOLE_SCENES.find((scene) => scene.id === id));
const openLesson = (id: string, speed?: number) => {
  const scene = sceneOf(id);
  return openWorld(speed ?? scene.speed, undefined, true, scene.bodies);
};
type Opened = Awaited<ReturnType<typeof openWorld>>;
const wholeMass = ({ world }: Opened) => defined(world.state?.bodies.massive.mass[0]);

describe('the light of a disk', () => {
  it('follows what falls into the hole, until the light pushes the gas away', () => {
    // 5.7% of the energy of 1.0e-8 Suns per year is 3.24e30 W.
    const { luminosity, strength } = lightOf(10, 1e-8 / 365.25);
    expect(luminosity).toBeCloseTo(3.24e30 / 3.828e26, -2);
    expect(strength).toBeCloseTo(luminosity / 3.284e5, 6);
    expect(lightOf(10, 2e-8 / 365.25).strength).toBeCloseTo(2 * strength, 12);
    const limit = 1e-8 / 365.25 / strength;
    expect(lightOf(10, limit).strength).toBeCloseTo(1, 12);
    expect(lightOf(10, 10 * limit).strength).toBeCloseTo(1 + Math.log(10), 12);
    expect(lightOf(10, 0)).toEqual({ luminosity: 0, strength: 0 });
  });

  it('is hottest a little outside the last stable orbit', () => {
    expect(MOST_HEAT).toBeCloseTo(0.488, 3);
    for (const radii of [3.01, 3.5, 4, 4.2, 5, 9, 40]) {
      expect(heatAt(radii)).toBeLessThanOrEqual(MOST_HEAT);
    }
    expect(heatAt(3)).toBe(0);
    // The heat that leaves both sides of the disk is all of its light, in the theory of Newton,
    // which gives 1/12 of the energy of the gas instead of the 5.7% of the theory of Einstein.
    const [mass, luminosity] = [10, 1e4];
    const peak = temperatureOfDisk(mass, luminosity);
    const horizon = horizonRadius(mass) * 149_597_870_700;
    let light = 0;
    for (let r = 3.0005; r < 3e4; r *= 1.0005) {
      const flux = 5.670374419e-8 * ((peak * heatAt(r)) / MOST_HEAT) ** 4;
      light += 2 * flux * 2 * Math.PI * r * horizon * (0.0005 * r * horizon);
    }
    expect(light / 3.828e26 / luminosity / (1 / 12 / (1 - Math.sqrt(8 / 9)))).toBeCloseTo(1, 2);
    expect(temperatureOfDisk(mass, 16 * luminosity) / peak).toBeCloseTo(2, 12);
  });

  it('always looks brighter when it is', () => {
    let last = 0;
    for (const strength of [1e-3, 0.01, 0.1, 0.5, 1, 3, 10]) {
      expect(shownLight(strength)).toBeGreaterThan(1.1 * last);
      last = shownLight(strength);
    }
    expect(shownLight(0)).toBe(0);
  });

  it('turns around the direction of its angular momentum', () => {
    const reading = { id: 1, mass: 0.1, momentum: [0, -3, 4] as const, radius: 1, rate: 0 };
    const { axis, holeMass } = describeDisk(reading, 10);
    expect(axis).toEqual([0, -0.6, 0.8]);
    expect(holeMass).toBeCloseTo(9.9, 12);
    const [a, b] = axesOf(axis);
    const turn = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    turn.forEach((v, k) => expect(v).toBeCloseTo(defined(axis[k]), 12));
  });
});

describe('the disk of a black hole', () => {
  it('exists from the start of a scene and fades without new gas', async () => {
    const opened = await openLesson('disk');
    const { world, run } = opened;
    run(1);
    const first = defined(world.disks[0]);
    const start = wholeMass(opened);
    expect(first.mass / FIRST_DISK.mass).toBeCloseTo(1, 1);
    expect(first.radius / FIRST_DISK.radius).toBeCloseTo(1, 1);
    FIRST_DISK.axis.forEach((v, k) => expect(first.axis[k]).toBeCloseTo(v, 9));
    // As the text says: 200 Earths, and almost as bright as it can be.
    expect(FIRST_DISK.mass / 3.0035e-6).toBeGreaterThan(195);
    expect(first.strength).toBeGreaterThan(0.7);
    expect(first.strength).toBeLessThan(1);
    let last = first;
    for (let i = 0; i < 12; i += 1) {
      run(120);
      const now = defined(world.disks[0]);
      for (const key of ['mass', 'rate', 'luminosity', 'temperature'] as const) {
        expect(now[key]).toBeLessThan(last[key]);
      }
      last = now;
    }
    expect(last.strength).toBeLessThan(0.1 * first.strength);
    // The disk was always a part of the mass of the body.
    expect(wholeMass(opened)).toBe(start);
    expect(last.holeMass - first.holeMass).toBeCloseTo(first.mass - last.mass, 8);
  }, 60_000);

  it('grows and shines when the gas of a torn star comes back, and no mass is lost', async () => {
    const scene = sceneOf('torn-star');
    const opened = await openLesson('torn-star', 20 / 86_400);
    const { world, run } = opened;
    const total = scene.bodies.reduce((sum, { mass }) => sum + mass, 0);
    const history: { time: number; mass: number; rate: number }[] = [];
    let settled = 0;
    for (let i = 0; i < 9000; i += 1) {
      run(1);
      settled += world.collisions.filter(({ outcome }) => outcome === 'settled').length;
      if (i % 60 > 0) continue;
      const disk = world.disks[0];
      const time = world.simulation.timeline.time * 86_400;
      history.push({ time, mass: disk?.mass ?? 0, rate: disk?.rate ?? 0 });
      const { massive, small } = defined(world.state).bodies;
      const sum = [...massive.mass, ...small.mass].reduce((a, b) => a + b, 0);
      expect(Math.abs(sum / total - 1)).toBeLessThan(1e-12);
    }
    expect(settled).toBeGreaterThan(50);
    const before = history.filter(({ time }) => time < 900);
    expect(before.every(({ mass }) => mass === 0)).toBe(true);
    const arrival = defined(history.find(({ mass }) => mass > 0));
    // "After a quarter of an hour", as the text says.
    expect(arrival.time).toBeGreaterThan(900);
    expect(arrival.time).toBeLessThan(1200);
    const most = Math.max(...history.map(({ rate }) => rate));
    expect(most).toBeGreaterThan(3 * arrival.rate);
    const captured = defined(world.captures.of(defined(world.roster.ids[world.heart])));
    expect(captured.settled).toBeGreaterThan(defined(world.disks[0]).mass);
    expect(captured.count).toBe(0);
  }, 90_000);

  it('continues the same way after a scene is saved and opened', async () => {
    const original = await openLesson('disk');
    original.run(200);
    const saved = await original.finish(original.world.save('Disk'));
    const text = writeScene(saved);
    expect(saved.snapshot.disks).toHaveLength(1);
    const copy = await openWorld(sceneOf('disk').speed, readScene(text, ROOM));
    copy.run(1);
    const [a, b] = [original, copy].map(({ world }) => defined(world.disks[0]));
    expect(defined(b).mass / defined(a).mass).toBeCloseTo(1, 1);

    type File = { snapshot: { disks?: { id: number; mass: number }[] } };
    const change = (edit: (snapshot: File['snapshot']) => void) => {
      const file = JSON.parse(text) as File;
      edit(file.snapshot);
      return () => readScene(JSON.stringify(file), ROOM);
    };
    // Files from before the disks do not have them.
    expect(change((s) => delete s.disks)().snapshot.disks).toEqual([]);
    expect(change((s) => (defined(s.disks?.[0]).mass = 1e9))).toThrow('disks[0].mass');
    expect(change((s) => (defined(s.disks?.[0]).id = 999))).toThrow('disks[0].id');
  }, 60_000);
});

describe('the turn of the image', () => {
  const radius = horizonRadius(4.3e6);

  it('is the real one at a slow pace', () => {
    // General relativity gives 32.6 minutes for a turn of the last stable orbit.
    const turn = 2 * Math.PI * Math.sqrt(2 * 27);
    const minute = 1 / 1440;
    expect(turnDisk(minute / 60, 1 / 60, radius)).toBeCloseTo(turn / 32.6 / 60, 4);
  });

  it('has a limit, and never goes back', () => {
    const second = Array.from({ length: 60 }, () => turnDisk(0.25 / 60, 1 / 60, radius));
    const angle = second.reduce((sum, v) => sum + v, 0) * Math.sqrt(1 / 54);
    expect(angle).toBeCloseTo(1.15, 6);
    expect(turnDisk(-1, 1 / 60, radius)).toBe(0);
  });
});
