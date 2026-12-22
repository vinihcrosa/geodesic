import { beforeAll, describe, expect, it } from 'vitest';
import { horizonRadius, type CoreExports } from '../src/sim/core';
import { Trail } from '../src/sim/trail';
import { HOLE_SCENES, SMALL_WORLDS, TURNING_ORBIT, seriesOf } from '../src/universe/hole-scenes';
import { matterOf } from '../src/universe/matter';
import { defined, loadCoreFile, startSimulation } from './helpers';

let core: CoreExports;
beforeAll(async () => {
  core = await loadCoreFile();
});

describe('scenes next to a black hole', () => {
  it('have an explanation and their own series', () => {
    expect(new Set(SMALL_WORLDS.map(({ id }) => id)).size).toBe(SMALL_WORLDS.length);
    for (const scene of HOLE_SCENES) {
      expect(seriesOf(scene).name).toBe('Black holes');
      expect(scene.explanation.length).toBeGreaterThan(1);
      expect(scene.bodies[scene.focus]?.kind).toBe('black-hole');
    }
  });

  it('have an orbit that turns 43 degrees each time, as the text says', async () => {
    const scene = defined(HOLE_SCENES.find(({ id }) => id === 'precession'));
    expect(scene.explanation.join(' ')).toContain('43 degrees');
    const [hole, star] = scene.bodies.map(defined);
    const { client, worker } = await startSimulation(core, {
      system: {
        massive: scene.bodies,
        smallOrbits: new Float64Array(0),
        smallStep: 1,
        matter: scene.bodies.map(matterOf),
      },
      speed: scene.speed,
      budget: 1000,
    });
    const horizon = horizonRadius(defined(hole).mass);
    const distances: number[] = [];
    const closest: number[] = [];
    let before = [0, Infinity, 0, 0];
    let falling = false;
    for (let i = 0; i < 60 * 25; i += 1) {
      worker.run();
      client.timeline.advance(1 / 60);
      const { values } = defined(client.timeline.latest);
      const n = scene.bodies.length;
      const x = defined(values[1]) - defined(values[0]);
      const y = defined(values[n + 1]) - defined(values[n]);
      const r = Math.hypot(x, y);
      distances.push(r / horizon);
      if (falling && r > defined(before[1])) closest.push(defined(before[2]));
      falling = r < defined(before[1]);
      before = [0, r, Math.atan2(y, x)];
    }
    expect(defined(star).mass).toBeLessThan(1);
    expect(Math.min(...distances)).toBeCloseTo(TURNING_ORBIT[0], 1);
    expect(Math.max(...distances)).toBeCloseTo(TURNING_ORBIT[1], 1);
    expect(closest.length).toBeGreaterThan(2);
    const degrees = ((defined(closest[1]) - defined(closest[0])) * 180) / Math.PI;
    expect((degrees + 360) % 360).toBeGreaterThan(41);
    expect((degrees + 360) % 360).toBeLessThan(45);
  });
});

describe('the path that a body leaves', () => {
  it('has as many points as it was asked for, also when something falls straight', () => {
    const trail = new Trail(20, Math.PI / 90);
    for (let i = 0; i < 200; i += 1) trail.update(Math.cos(i / 20), Math.sin(i / 20), 0);
    expect(trail.count).toBe(20);
    expect(Math.atan2(trail.get(19, 1), trail.get(19, 0))).toBeCloseTo(199 / 20 - 4 * Math.PI, 1);
    const fall = new Trail();
    for (let r = 1; r > 0.1; r -= 0.001) fall.update(r, 0, 0);
    expect(fall.count).toBeGreaterThan(30);
  });
});
