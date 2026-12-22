import { describe, expect, test } from 'vitest';
import {
  FORMAT_VERSION,
  readScene,
  writeScene,
  type SavedScene,
} from '../src/universe/saved-scene';
import { ROOM } from '../src/universe/world';
import { openWorld, stage } from './encounter-stage';
import { defined } from './helpers';

/** The parts of a file that the tests damage. */
interface SceneFile {
  version: number;
  speed?: number;
  camera: { distance: number };
  members: { slot: number; body: string | object }[];
  snapshot: {
    nextId: number;
    shapes: string;
    massive: { count: number };
    small: { values: string; ids: string };
  };
}

type Opened = Awaited<ReturnType<typeof openWorld>>;

/** Everything that the simulation says about a moment. */
function stateOf({ world }: Opened) {
  const { time, values, bodies } = defined(world.simulation.timeline.latest);
  const { massive, small } = bodies;
  return {
    time,
    values: values.slice(0, 6 * (massive.count + small.count)),
    ids: [...massive.ids, ...small.ids],
    mass: [...massive.mass, ...small.mass],
    radius: [...massive.radius, ...small.radius],
    spin: [...massive.spin],
  };
}

const open = (saved: SavedScene) => openWorld(1, readScene(writeScene(saved), ROOM));

/** Runs both until the same moment, because the first frames of a new page are different. */
function runBoth(a: Opened, b: Opened, frames: number) {
  a.run(frames);
  const { time } = stateOf(a);
  for (let i = 0; i < 20 * frames && (b.world.state?.time ?? -1) < time; i += 1) b.run(1);
}

describe('saved scenes', () => {
  test('a scene continues exactly as the original one, through impacts', async () => {
    const original = await stage('rain', undefined, true);
    while (original.impacts.length < 12) original.run(1);
    const saved = await original.finish(original.world.save('Rain'));
    expect(saved.debris.length).toBeGreaterThan(0);
    const copy = await open(saved);
    const before = original.impacts.length;
    for (let part = 0; part < 4; part += 1) {
      runBoth(original, copy, 15);
      expect(stateOf(copy)).toEqual(stateOf(original));
    }
    expect(original.impacts.length).toBeGreaterThan(before + 5);
    // And a copy of the copy.
    const again = await open(await copy.finish(copy.world.save('Rain 2')));
    runBoth(copy, again, 20);
    expect(stateOf(again)).toEqual(stateOf(copy));
  }, 60_000);

  test('the page keeps names, sizes, marks, rotation and the camera', async () => {
    const original = await stage('giant-impact');
    original.untilImpact();
    original.run(200);
    const { world, target } = original;
    world.navigator.jump(target, { azimuth: 1, elevation: 0.2, distance: 0.3 });
    world.clock.pause();
    original.run(5);
    const saved = await original.finish(world.save('New moon'));
    const { world: copy } = await open(saved);
    copy.advance(1e-6);

    expect(copy.clock.paused).toBe(true);
    expect(copy.navigator.focus).toBe(target);
    expect(copy.navigator.viewpoint.distance).toBeCloseTo(0.3, 9);
    expect(copy.bodies).toEqual(world.bodies);
    expect(copy.bodies.some(({ formed }) => formed)).toBe(true);
    expect([...copy.radii]).toEqual([...world.radii]);
    expect(copy.roster.fragments.size).toBe(world.roster.fragments.size);
    for (const [id, { law }] of world.roster.fragments) expect(copy.roster.lawOf(id)).toEqual(law);

    const id = defined(world.roster.ids[target]);
    const [damage, expected] = [copy.aftermath.damageOf(id), world.aftermath.damageOf(id)];
    expect(expected?.melt).toBeGreaterThan(0.1);
    expect(damage?.melt).toBeCloseTo(expected?.melt ?? 0, 9);
    expect(damage?.ash).toBeCloseTo(expected?.ash ?? 0, 9);
    for (let k = 9 * target; k < 9 * target + 9; k += 1) {
      // The original one had some more frames to turn back.
      expect(copy.rotation.axes[k]).toBeCloseTo(world.rotation.axes[k] ?? 0, 1);
    }
  }, 60_000);

  test('a loaded scene can be edited, and the edit undone', async () => {
    const original = await stage('asteroid');
    const saved = await original.finish(original.world.save('Before'));
    const copy = await open(saved);
    copy.run(5);
    const before = copy.world.bodies.filter(({ id }) => id !== '').length;
    const count = () => copy.world.bodies.filter(({ id }) => id !== '').length;
    await copy.finish(copy.world.remove(original.target));
    copy.run(3);
    expect(count()).toBe(before - 1);
    await copy.finish(copy.world.undo());
    copy.run(3);
    expect(count()).toBe(before);
    expect(copy.world.createId()).not.toBe('added-1');
  }, 60_000);
});

describe('files that are not valid', () => {
  test('each one explains its problem', async () => {
    const { world, finish } = await stage('asteroid');
    const text = writeScene(await finish(world.save('Good')));
    expect(readScene(text, ROOM).name).toBe('Good');
    const problemOf = (change: (file: SceneFile) => void) => {
      const file = JSON.parse(text) as SceneFile;
      change(file);
      try {
        readScene(JSON.stringify(file), ROOM);
      } catch (error) {
        return (error as Error).message;
      }
      return 'none';
    };
    const messageOf = (content: string) => {
      try {
        readScene(content, ROOM);
      } catch (error) {
        return (error as Error).message;
      }
      return 'none';
    };
    const member = (file: SceneFile, index: number) => defined(file.members.at(index));
    expect(messageOf('')).toMatch(/not a Geodesic scene/);
    expect(messageOf(text.slice(0, 5000))).toMatch(/part of it is missing/);
    expect(messageOf('[1, 2]')).toMatch(/not a Geodesic scene/);
    expect(messageOf('{"format": "other"}')).toMatch(/not a Geodesic scene/);
    expect(problemOf((file) => (file.version = FORMAT_VERSION + 1))).toMatch(/newer Geodesic/);
    expect(problemOf((file) => delete file.speed)).toBe('The file is damaged: "speed" is missing');
    expect(problemOf((file) => (file.camera.distance = -1))).toMatch(/camera.distance/);
    expect(problemOf((file) => (file.snapshot.small.values = 'AAAA'))).toMatch(/small.values/);
    expect(problemOf((file) => (file.snapshot.small.ids = '%%'))).toMatch(/small.ids/);
    const nan = (count: number) =>
      Buffer.from(new Float64Array(count).fill(NaN).buffer).toString('base64');
    expect(
      problemOf((file) => (file.snapshot.shapes = nan(6 * file.snapshot.massive.count))),
    ).toMatch(/shapes/);
    expect(problemOf((file) => (file.snapshot.nextId = 5))).toMatch(/ids/);
    expect(problemOf((file) => (member(file, 3).slot = member(file, 2).slot))).toMatch(/slot/);
    expect(problemOf((file) => (member(file, 3).body = 'nowhere'))).toMatch(/body/);
    expect(problemOf((file) => Object.assign(member(file, -1).body, { kind: 'planet' }))).toMatch(
      /look/,
    );
  }, 60_000);

  test('the core refuses what the file could not show, and no simulation starts', async () => {
    const { world, finish } = await stage('asteroid');
    const saved = await finish(world.save('Good'));
    const { massive } = saved.snapshot;
    const values = massive.values.slice();
    values.copyWithin(8, 0, 3); // Two massive bodies in the same place.
    const broken = { ...saved.snapshot, massive: { ...massive, values } };
    await expect(open({ ...saved, snapshot: broken })).rejects.toThrow(/same place/);
  }, 60_000);
});
