import { describe, expect, it } from 'vitest';
import { formatDuration, formatElapsed } from '../src/ui/format';
import { sector } from '../src/ui/ClocksPanel';
import { CLOCK_ORBITS, HOLE_SCENES, LAST_ORBITS } from '../src/universe/hole-scenes';
import { MOST_CLOCKS } from '../src/universe/local-clocks';
import { readScene, writeScene } from '../src/universe/saved-scene';
import { ROOM } from '../src/universe/world';
import { openWorld } from './encounter-stage';
import { defined } from './helpers';

const sceneOf = (id: string) => defined(HOLE_SCENES.find((scene) => scene.id === id));
const MINUTE = 1 / 1440;

/** A world with the bodies of a scene, and the functions to give clocks to them. */
async function openLesson(id: string) {
  const scene = sceneOf(id);
  const opened = await openWorld(scene.speed, undefined, true, scene.bodies);
  const { world } = opened;
  const idOf = (name: string) =>
    defined(world.roster.ids[world.bodies.findIndex((body) => body.name === name)]);
  const clockOf = (name: string) => defined(world.clocks.list.find((clock) => clock.name === name));
  const add = (...names: string[]) => {
    for (const name of names) world.clocks.add(idOf(name), name);
    opened.run(3);
  };
  return { ...opened, scene, idOf, clockOf, add };
}

describe('clocks that travel with bodies', () => {
  it('go as slowly as general relativity says, and as the text of the scene says', async () => {
    const { scene, run, world, clockOf, add } = await openLesson('clocks');
    expect(scene.clocks).toEqual(CLOCK_ORBITS.map(([name]) => name));
    run(5);
    add(...defined(scene.clocks));
    run(600);
    for (const [name, radii] of CLOCK_ORBITS) {
      const { own, distant, rate, running } = clockOf(name);
      const expected = Math.sqrt(1 - 1.5 / radii);
      expect(running).toBe(true);
      expect(distant).toBeGreaterThan(30 * MINUTE);
      expect(rate / expected).toBeCloseTo(1, 5);
      expect(own / distant / expected).toBeCloseTo(1, 5);
      expect(scene.explanation.join(' ')).toContain(String(Math.round(60 * expected)));
    }
    const [low, high] = world.clocks.list;
    expect(low?.distant).toBe(high?.distant);
  });

  it('stop with a body that falls into the hole', async () => {
    const { run, world, clockOf, add } = await openLesson('last-orbit');
    const [name] = LAST_ORBITS[0];
    run(5);
    add(name, 'Daedalus');
    while (clockOf(name).running) run(30);
    run(5);
    const fallen = clockOf(name);
    run(60);
    expect(clockOf(name)).toEqual(fallen);
    expect(fallen.rate).toBe(0);
    expect(fallen.own).toBeGreaterThan(0);
    expect(fallen.own).toBeLessThan(0.75 * fallen.distant);
    expect(clockOf('Daedalus').running).toBe(true);
    // A new comparison starts without it.
    add('Ceyx');
    expect(world.clocks.list.map((clock) => clock.name)).toEqual(['Daedalus', 'Ceyx']);
  });

  it('start together, and leave when there is no room', async () => {
    const { run, world, idOf, add } = await openLesson('last-orbit');
    run(5);
    add('Ceyx');
    run(100);
    add('Halcyon');
    const [first, second] = world.clocks.list;
    expect(first?.distant).toBe(second?.distant);
    add('Daedalus', 'Phaethon');
    expect(world.clocks.list.map(({ name }) => name)).toEqual(['Halcyon', 'Daedalus', 'Phaethon']);
    expect(world.clocks.list.length).toBe(MOST_CLOCKS);
    run(100);
    const before = defined(world.clocks.list[0]).distant;
    world.clocks.remove(idOf('Daedalus'));
    run(3);
    expect(world.clocks.list.map(({ name }) => name)).toEqual(['Halcyon', 'Phaethon']);
    expect(defined(world.clocks.list[0]).distant).toBeGreaterThan(before);
  });

  it('continue in a saved scene, also the ones that stopped', async () => {
    const original = await openLesson('last-orbit');
    const { run, world, clockOf, add, finish } = original;
    run(5);
    add('Icarus', 'Ceyx');
    while (clockOf('Icarus').running) run(30);
    const saved = await finish(world.save('Clocks'));
    const text = writeScene(saved);
    const copy = await openWorld(1, readScene(text, ROOM));
    copy.run(3);
    expect(copy.world.clocks.list.map(({ name }) => name)).toEqual(['Icarus', 'Ceyx']);
    const [fallen, other] = copy.world.clocks.list.map(defined);
    expect(fallen?.running).toBe(false);
    expect(fallen?.own).toBeCloseTo(clockOf('Icarus').own, 9);
    const { since, until } = defined(saved.snapshot.clocks?.[1]);
    expect(other?.distant).toBeGreaterThan(until - since);

    // Files from before the clocks do not have them.
    const old = JSON.parse(text) as { snapshot: { clocks?: unknown }; clockNames?: unknown };
    delete old.snapshot.clocks;
    delete old.clockNames;
    expect(readScene(JSON.stringify(old), ROOM).snapshot.clocks).toEqual([]);
    old.snapshot.clocks = [{ id: 2, since: 5, until: 4, delay: 0 }];
    expect(() => readScene(JSON.stringify(old), ROOM)).toThrow('snapshot.clocks[0]');
  });
});

describe('what a clock shows', () => {
  it('has units that suit the longest time', () => {
    expect(formatElapsed(65 / 86_400, 0.01)).toBe('1 min 05 s');
    expect(formatElapsed(0.25, 0.5)).toBe('6 h 00 min');
    expect(formatElapsed(3.5, 20)).toBe('3 d 12 h');
    expect(formatElapsed(730.5, 800)).toBe('2.000 years');
    expect(formatDuration(1.28e-3 / 86_400)).toBe('1.28 milliseconds');
    expect(formatDuration(2e-6 / 86_400)).toBe('2 microseconds');
  });

  it('fills the part of the dial between both hands', () => {
    expect(sector(0.25, 0.25, 38)).toBe('');
    expect(sector(0, 0.25, 38)).toBe('M50 50 L50.000 12.000 A38 38 0 0 1 88.000 50.000Z');
    expect(sector(0, 0.75, 38)).toContain('A38 38 0 1 1 12.000 50.000Z');
  });
});
