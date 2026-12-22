import { readFile } from 'node:fs/promises';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { solarSystem } from '../src/sim/systems';
import { BELT, Explorer, searchNames } from '../src/universe/explorer';
import type { ScaleMode } from '../src/universe/scale';
import { World, ringElevation } from '../src/universe/world';
import { FRAME, ManualWorker, defined, loadCoreFile } from './helpers';

const DEGREE = Math.PI / 180;

describe('view of the rings of Saturn on arrival', () => {
  const saturn = solarSystem.find(({ id }) => id === 'saturn');
  if (!saturn) throw new Error('Saturn is missing');
  const { pole } = saturn.rotation;

  it('shows the lit side, open, from every direction and at any time of its year', () => {
    for (let year = 0; year < 360; year += 15) {
      const star = [Math.cos(year * DEGREE), Math.sin(year * DEGREE), 0.02] as const;
      const side = Math.sign(star.reduce((sum, v, k) => sum + v * (pole[k] ?? 0), 0));
      for (let turn = 0; turn < 360; turn += 15) {
        const azimuth = turn * DEGREE;
        const elevation = ringElevation(pole, star, azimuth);
        const height =
          pole[0] * Math.cos(elevation) * Math.cos(azimuth) +
          pole[1] * Math.cos(elevation) * Math.sin(azimuth) +
          pole[2] * Math.sin(elevation);
        expect(height * side).toBeCloseTo(Math.sin(17 * DEGREE), 6);
        expect(Math.abs(elevation)).toBeLessThan(46 * DEGREE);
      }
    }
  });
});

describe('the belt in the world', () => {
  beforeEach(() => {
    // On a slow computer the simulation slows time down. Here every step is free.
    vi.spyOn(performance, 'now').mockReturnValue(0);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  async function start(mode: ScaleMode) {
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
    const world = await World.start({ speed: 20, mode, asteroids: 500, onProblem });
    for (let frame = 0; frame < 120; frame += 1) {
      worker.run();
      world.advance(FRAME);
    }
    return world;
  }

  it('has the same orbits in both modes, with other sizes', async () => {
    const [cinematic, real] = [await start('cinematic'), await start('real')];
    expect(real.simulation.timeline.time).toBeGreaterThan(20);
    expect(real.simulation.timeline.time).toBe(cinematic.simulation.timeline.time);
    expect(real.beltPositions).toEqual(cinematic.beltPositions);
    expect(Math.hypot(...real.beltPositions.subarray(0, 3))).toBeGreaterThan(2);
    cinematic.beltRadii.forEach((radius, i) => {
      expect(radius).toBeGreaterThan(1000 * defined(real.beltRadii[i]));
    });
  });

  it('follows an asteroid, and another one in the middle of the journey', async () => {
    const world = await start('cinematic');
    const explorer = new Explorer(world);
    const distanceTo = (index: number) =>
      Math.hypot(
        ...[0, 1, 2].map(
          (k) => defined(world.navigator.camera[k]) - defined(world.places[3 * index + k]),
        ),
      );
    for (const number of [4, 10, 16, 3]) {
      const [entry] = await explorer.listAsteroids([number]);
      const before = [...world.navigator.camera];
      explorer.visitAsteroid(defined(entry));
      world.advance(FRAME);
      // A change of destination does not move the camera at once.
      const jump = Math.hypot(...before.map((v, k) => v - defined(world.navigator.camera[k])));
      expect(jump).toBeLessThan(0.05 * world.navigator.distance + 0.01);
      for (let frame = 0; frame < 60; frame += 1) world.advance(FRAME);
    }
    for (let frame = 0; frame < 600; frame += 1) world.advance(FRAME);
    const { focus } = explorer;
    expect(world.bodies[focus]?.name).toBe('Juno');
    expect(explorer.asteroid(focus)?.axis).toBeCloseTo(2.67, 1);
    expect(distanceTo(focus) / defined(world.radii[focus])).toBeLessThan(9);
  });

  it('arrives when the scale changes in the middle of a journey', async () => {
    const world = await start('cinematic');
    const explorer = new Explorer(world);
    const [vesta] = await explorer.listAsteroids([4]);
    for (const go of [() => explorer.visit(BELT), () => explorer.visitAsteroid(defined(vesta))]) {
      go();
      world.advance(FRAME);
      const { focus } = explorer;
      await world.setMode(world.scale.mode === 'real' ? 'cinematic' : 'real');
      world.advance(FRAME);
      expect(explorer.focus).toBe(focus);
      expect(world.navigator.travelling).toBe(false);
      expect(world.navigator.distance).toBeCloseTo(
        focus === BELT ? world.beltView().distance : world.viewOf(focus).distance,
        12,
      );
    }
  });

  it('is found by number or name, with the exact ones first', () => {
    const names = ['4 Vesta', '1 Ceres', '44 Nysa', '1604 Tombaugh', '33689', '2 Pallas'];
    const find = (text: string) => searchNames(names, text).map(({ name }) => name);
    expect(find('4')).toEqual(['Vesta', 'Nysa']);
    expect(find('ve')).toEqual(['Vesta']);
    expect(find('  PALLAS ')).toEqual(['Pallas']);
    expect(find('1 ceres')).toEqual(['Ceres']);
    expect(find('336')).toEqual(['33689']);
    expect(find('esta')).toEqual([]);
    expect(find('')).toEqual([]);
  });
});
