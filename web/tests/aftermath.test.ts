import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Collision, Triple } from '../src/sim/messages';
import { createBurst, particlesOf } from '../src/render/impacts/burst';
import { SETTINGS } from '../src/render/quality';
import {
  Aftermath,
  BLAST_LENGTH,
  MOST_BLASTS,
  MOST_WOUNDS,
  craterRadius,
  type Blast,
} from '../src/universe/aftermath';
import { stage } from './encounter-stage';
import { FRAME, defined } from './helpers';

beforeEach(() => {
  vi.spyOn(performance, 'now').mockReturnValue(0);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const KILOMETER = 1 / 149_597_870.7;
const EARTH = { mass: 3.003e-6, radius: 6371 * KILOMETER };
const inside = (_: number, direction: Triple) => direction;

/** An asteroid of 10 km that hits the Earth. */
const hit = (values: Partial<Collision> = {}): Collision => ({
  time: 1,
  position: [0, 0, 0],
  normal: [1, 0, 0],
  velocity: [-1, 0, 0],
  ids: [4, 90],
  masses: [EARTH.mass, 7e-16],
  radii: [EARTH.radius, 5 * KILOMETER],
  materials: ['rock', 'rock'],
  speed: 20 * KILOMETER * 86_400,
  escapeSpeed: 11.2 * KILOMETER * 86_400,
  energy: 0.5 * 7e-16 * (20 * KILOMETER * 86_400) ** 2,
  outcome: 'merged',
  pieceMass: 0,
  dustMass: 0,
  dustVelocity: [0, 0, 0],
  pieces: 0,
  firstPiece: 0,
  source: 1,
  ...values,
});

test('the crater of the asteroid that ended the age of the dinosaurs has the right size', () => {
  const radius = craterRadius(6 * KILOMETER, 20 * KILOMETER * 86_400, EARTH.mass, EARTH.radius);
  // Chicxulub is between 180 and 200 km wide.
  expect((2 * radius) / KILOMETER).toBeGreaterThan(110);
  expect((2 * radius) / KILOMETER).toBeLessThan(220);
});

test('a mark cools gradually, stops in a pause and stays as a scar', () => {
  const aftermath = new Aftermath();
  aftermath.record({ collision: hit(), seen: [1, 0.1] }, { inside });
  const heat = () => defined(aftermath.damageOf(4)?.wounds[0]).heat;
  const start = heat();
  expect(start).toBeGreaterThan(0.9);
  aftermath.advance(5, 1 / 24, true, 2);
  expect(heat()).toBe(start);
  let last = start;
  for (let i = 0; i < 60; i += 1) {
    aftermath.advance(1, 1 / 24, false, 2);
    expect(heat()).toBeLessThan(last);
    last = heat();
  }
  expect(last).toBeLessThan(0.01);
  expect(aftermath.damageOf(4)?.wounds).toHaveLength(1);
  // The light and dust are over.
  expect(BLAST_LENGTH).toBeLessThan(60);
  expect(aftermath.blasts).toHaveLength(0);
});

test('going back before an impact removes everything that it left', () => {
  const aftermath = new Aftermath();
  aftermath.record({ collision: hit({ pieces: 3, firstPiece: 500 }), seen: [1, 0.1] }, { inside });
  expect(aftermath.heatOf(501)).toBeGreaterThan(0.4);
  aftermath.advance(FRAME, 1, false, 0.5);
  expect(aftermath.damageOf(4)).toBeNull();
  expect(aftermath.blasts).toHaveLength(0);
  expect(aftermath.heatOf(501)).toBe(0);
});

test('an impact that arrives a moment before its time stays', () => {
  const aftermath = new Aftermath();
  aftermath.advance(FRAME, 1, false, 0.99);
  aftermath.record({ collision: hit({ time: 1 }), seen: [1, 0.1] }, { inside });
  aftermath.advance(FRAME, 1, false, 0.995);
  expect(aftermath.damageOf(4)?.wounds).toHaveLength(1);
  expect(aftermath.blasts).toHaveLength(1);
});

test('many impacts have a limit of marks and lights, and leave ash and smoke', () => {
  const aftermath = new Aftermath();
  for (let i = 0; i < 1000; i += 1) {
    const normal: Triple = [Math.cos(i), Math.sin(i), 0];
    aftermath.record({ collision: hit({ normal }), seen: [1, 0.1] }, { inside });
    aftermath.advance(FRAME, 1, false, 2);
  }
  const damage = defined(aftermath.damageOf(4));
  expect(damage.wounds).toHaveLength(MOST_WOUNDS);
  expect(aftermath.blasts.length).toBeLessThanOrEqual(MOST_BLASTS);
  expect(damage.ash).toBeGreaterThan(0.95);
  expect(damage.soot).toBeGreaterThan(0.95);
  expect(damage.melt).toBe(0);
});

test('a small impact and a planetary one look different, inside the limit of each quality', async () => {
  const blastOf = async (id: string): Promise<Blast> => {
    const { world, untilImpact } = await stage(id);
    untilImpact();
    return defined(world.aftermath.blasts[0]);
  };
  const [small, large] = [await blastOf('asteroid'), await blastOf('giant-impact')];
  expect(small.violence).toBeLessThan(0.05);
  expect(large.violence).toBeGreaterThan(0.8);
  expect([small.disk, large.disk]).toEqual([false, true]);
  for (const { particles } of Object.values(SETTINGS)) {
    const [few, many] = [particlesOf(small, particles), particlesOf(large, particles)];
    expect(many).toBeLessThanOrEqual(particles);
    expect(many).toBeGreaterThan(4 * few);
    expect(createBurst(large, many)).toHaveLength(many);
  }
});

test('the mark is where the bodies touched and turns with the ground', async () => {
  const { world, target, impacts, run, untilImpact } = await stage('asteroid');
  untilImpact();
  const { normal } = defined(impacts[0]);
  const id = defined(world.roster.ids[target]);
  /** The mark along the axes of space. */
  const mark = () => {
    const { direction } = defined(world.aftermath.damageOf(id)?.wounds[0]).wound;
    return [0, 1, 2].map((k) =>
      direction.reduce(
        (sum, v, i) => sum + v * defined(world.rotation.axes[9 * target + 3 * i + k]),
        0,
      ),
    );
  };
  mark().forEach((v, k) => expect(v).toBeCloseTo(defined(normal[k]), 6));
  world.simulation.speed = 1 / 24;
  run(300);
  const turned = mark().reduce((sum, v, k) => sum + v * defined(normal[k]), 0);
  expect(turned).toBeLessThan(0.999);
  expect(Math.hypot(...mark())).toBeCloseTo(1, 6);
});

test('after a giant impact the Earth turns faster, without a jump, and an undo restores it', async () => {
  const { world, target, run, finish, untilImpact } = await stage('giant-impact');
  const day = () => (2 * Math.PI) / Math.abs(defined(world.bodies[target]).rotation.speed);
  const before = day();
  expect(before).toBeCloseTo(0.997, 2);
  let last = world.rotation.axes.slice(9 * target, 9 * target + 9);
  const jump = () => {
    const axes = world.rotation.axes.slice(9 * target, 9 * target + 9);
    const size = Math.max(...axes.map((v, k) => Math.abs(v - defined(last[k]))));
    last = axes;
    return size;
  };
  untilImpact();
  jump();
  for (let i = 0; i < 60; i += 1) {
    run(1);
    // The fastest visible turn, 1.6 radians per second.
    expect(jump()).toBeLessThan(1.6 * FRAME + 1e-3);
  }
  expect(day() * 24).toBeGreaterThan(3);
  expect(day() * 24).toBeLessThan(8);
  await finish(world.undo());
  run(3);
  expect(day()).toBe(before);
  expect(world.aftermath.damageOf(defined(world.roster.ids[target]))).toBeNull();
});
