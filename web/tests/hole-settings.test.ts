import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LIGHT_SPEED, horizonRadius } from '../src/sim/core';
import { LensGuide } from '../src/scenes/lens-guide';
import { DISK_LEVELS, axisFor, diskFor, levelOf, type DiskLevel } from '../src/universe/accretion';
import { BODY_TYPES, createBody, holeOrbitSpeed } from '../src/universe/body-types';
import { readScene, writeScene } from '../src/universe/saved-scene';
import { checkMass } from '../src/universe/validation';
import { Workshop } from '../src/universe/workshop';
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

const KILOMETERS_PER_AU = 149_597_870.7;
type Opened = Awaited<ReturnType<typeof openWorld>>;
const slotOf = ({ world }: Opened, name: string) =>
  world.bodies.findIndex((body) => body.name === name);

/** The solar system with a black hole far from the planets. */
async function withHole(mass = 10) {
  const opened = await openWorld(0.01);
  opened.run(3);
  const type = defined(BODY_TYPES.find(({ id }) => id === 'small-hole'));
  const hole = {
    ...createBody(type, opened.world.createId(), new Set()),
    mass,
    radius: horizonRadius(mass),
    position: [300, 0, 0] as const,
  };
  const slot = await opened.finish(opened.world.add(hole));
  opened.run(3);
  return { ...opened, slot, workshop: new Workshop(opened.world) };
}

describe('a black hole in the place of the Sun', () => {
  it('has a radius of 3 km and leaves the orbits as they were', async () => {
    const [before, after] = [await openWorld(1), await openWorld(1)];
    for (const { run } of [before, after]) run(3);
    const sun = slotOf(after, 'Sun');
    const { world, finish } = after;
    expect(world.bodies[sun]?.kind).toBe('star');
    await finish(world.collapse(sun));
    after.run(3);
    const hole = defined(world.bodies[sun]);
    expect(hole.kind).toBe('black-hole');
    expect(hole.mass).toBe(defined(before.world.bodies[sun]).mass);
    expect(hole.radius * KILOMETERS_PER_AU).toBeCloseTo(2.953, 2);
    expect(world.heart).toBe(sun);
    expect(world.navigator.focus).toBe(before.world.navigator.focus);
    // A year later.
    const until = ({ world: { simulation }, run }: Opened) => {
      while (simulation.timeline.time < 365) run(1);
      return simulation.timeline.time;
    };
    expect(until(after)).toBeCloseTo(until(before), 6);
    for (const name of ['Mercury', 'Venus', 'Earth', 'Mars', 'Jupiter', 'Neptune']) {
      const slot = slotOf(before, name);
      const place = (opened: Opened) =>
        [0, 1, 2].map(
          (k) =>
            defined(opened.world.positions[3 * slot + k]) -
            defined(opened.world.positions[3 * sun + k]),
        );
      const [a, b] = [place(before), place(after)];
      const moved = Math.hypot(...a.map((v, k) => v - defined(b[k])));
      // Mercury has the largest difference, because its orbit turns.
      expect(moved / Math.hypot(...a)).toBeLessThan(1e-6);
    }
  }, 120_000);

  it('gives the Sun back with an undo', async () => {
    const opened = await openWorld(0.01);
    opened.run(3);
    const { world, run, finish } = opened;
    const sun = slotOf(opened, 'Sun');
    const { radius } = defined(world.bodies[sun]);
    await finish(world.collapse(sun));
    run(3);
    expect(world.stars).toHaveLength(0);
    await finish(world.undo());
    run(3);
    expect(world.bodies[sun]?.kind).toBe('star');
    expect(world.bodies[sun]?.radius).toBe(radius);
    expect(world.stars).toHaveLength(1);
  }, 60_000);

  it('can be as light as the lightest star', () => {
    expect(checkMass(1, 'black-hole')).toBeNull();
    expect(checkMass(0.08, 'black-hole')).toBeNull();
    expect(checkMass(0.01, 'black-hole')).not.toBeNull();
  });
});

it('never proposes an orbit faster than light next to a hole', () => {
  for (const radii of [0.1, 1, 1.5, 1.7, 3, 100])
    expect(holeOrbitSpeed(radii * horizonRadius(10), 10)).toBeLessThan(LIGHT_SPEED);
});

describe('the disk that the user gives', () => {
  it('has the light of its level for every mass, and does not fade', async () => {
    for (const mass of [1, 10, 4.3e6]) {
      const { world, run, finish, slot, workshop } = await withHole(mass);
      for (const level of ['faint', 'bright', 'brightest'] as DiskLevel[]) {
        await finish(workshop.giveDisk(slot, level));
        run(3);
        const disk = defined(world.disks[0]);
        expect(disk.strength / DISK_LEVELS[level]).toBeCloseTo(1, 2);
        expect(levelOf(disk)).toBe(level);
        run(100);
        expect(defined(world.disks[0]).mass).toBe(disk.mass);
        expect(world.diskGrowth.of(disk, world.simulation.timeline.time)).toBe(1);
      }
      expect(world.lamps.length).toBe(world.stars.length + 1);
      await finish(workshop.giveDisk(slot, 'none'));
      run(3);
      expect(world.disks).toHaveLength(0);
      await finish(world.undo());
      run(3);
      expect(levelOf(world.disks[0] ?? null)).toBe('brightest');
    }
    expect(diskFor(1, 0, [0, 0, 1])).toBeNull();
  }, 120_000);

  it('is seen from a good height, in a plane close to the one of the planets', () => {
    const DEGREE = Math.PI / 180;
    for (const azimuth of [0, 2, 5]) {
      for (const [degrees, seen] of [
        [0, 14],
        [-3, 14],
        [25, 25],
        [-30, 30],
        [85, 50],
      ] as const) {
        const elevation = degrees * DEGREE;
        const axis = axisFor({ azimuth, elevation });
        const height =
          Math.cos(elevation) * (axis[0] * Math.cos(azimuth) + axis[1] * Math.sin(azimuth)) +
          Math.sin(elevation) * axis[2];
        expect(Math.hypot(...axis)).toBeCloseTo(1, 12);
        expect(Math.abs(Math.asin(height)) / DEGREE).toBeCloseTo(seen, 6);
      }
    }
    expect(axisFor(null)).toEqual([0, 0, 1]);
  });

  it('keeps its level when the mass of the hole changes', async () => {
    const { world, run, finish, slot, workshop } = await withHole();
    await finish(workshop.giveDisk(slot, 'bright'));
    run(3);
    await finish(world.edit(slot, { mass: 1000 }));
    run(3);
    expect(levelOf(world.disks[0] ?? null)).toBe('bright');
    expect(defined(world.disks[0]).radius / horizonRadius(1000)).toBeCloseTo(6, 1);
  }, 60_000);
});

describe('several black holes', () => {
  it('bend light around the largest one, or around the one that the user chose', async () => {
    const opened = await withHole();
    const { world, run, finish, slot } = opened;
    const type = defined(BODY_TYPES.find(({ id }) => id === 'medium-hole'));
    const other = await finish(
      world.add({ ...createBody(type, world.createId(), new Set()), position: [0, 300, 0] }),
    );
    run(3);
    const guide = new LensGuide(world);
    const sizes = (i: number) => (i === other ? 40 : 10);
    expect(guide.choose(sizes)).toBe(other);
    world.bending = defined(world.roster.ids[slot]);
    expect(guide.choose(sizes)).toBe(slot);
    // The one that was chosen disappears.
    await finish(world.remove(slot));
    run(3);
    expect(guide.choose(sizes)).toBe(other);
  }, 60_000);

  it('are saved with all their settings', async () => {
    const { world, run, finish, slot, workshop } = await withHole();
    await finish(workshop.giveDisk(slot, 'faint'));
    const before = defined(world.radii[slot]);
    await finish(workshop.enlarge(slot, 4));
    run(3);
    expect(defined(world.radii[slot]) / before).toBeCloseTo(4, 6);
    world.bending = defined(world.roster.ids[slot]);
    world.diskColors = 'physical';
    world.holesMarked = true;
    const saved = await finish(world.save('Hole'));
    const text = writeScene(saved);
    const copy = await openWorld(0.01, readScene(text, ROOM));
    copy.run(3);
    const place = slotOf(copy, defined(world.bodies[slot]).name);
    expect(copy.world.bodies[place]?.enlarged).toBe(4);
    expect(defined(copy.world.radii[place])).toBeCloseTo(defined(world.radii[slot]), 12);
    expect(copy.world.bending).toBe(copy.world.roster.ids[place]);
    expect(copy.world.diskColors).toBe('physical');
    expect(copy.world.holesMarked).toBe(true);
    expect(levelOf(copy.world.disks[0] ?? null)).toBe('faint');
    // Files from before these settings.
    const older = JSON.parse(text) as { holes?: unknown };
    delete older.holes;
    expect(readScene(JSON.stringify(older), ROOM).holes).toBeUndefined();
    older.holes = { bending: 1e9, colors: 'cinematic', marked: false };
    expect(() => readScene(JSON.stringify(older), ROOM)).toThrow('holes.bending');
  }, 60_000);
});
