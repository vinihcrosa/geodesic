import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { horizonRadius } from '../src/sim/core';
import { BODY_TYPES, createBody } from '../src/universe/body-types';
import { Explorer } from '../src/universe/explorer';
import { GravityField } from '../src/universe/gravity';
import { matterOf, rotationAfter } from '../src/universe/matter';
import { seenRadius, sizeLaw } from '../src/universe/scale';
import type { World } from '../src/universe/world';
import { openWorld } from './encounter-stage';
import { defined } from './helpers';

beforeEach(() => {
  vi.spyOn(performance, 'now').mockReturnValue(0);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const typeOf = (id: string) => defined(BODY_TYPES.find((type) => type.id === id));
const create = (world: World, id: string) =>
  createBody(typeOf(id), world.createId(), new Set(world.bodies.map(({ name }) => name)));

describe('a black hole that the user adds', () => {
  it('has the radius of its horizon, also after its mass changes', async () => {
    const { world, run, finish } = await openWorld(0);
    run(2);
    const slot = await finish(world.add({ ...create(world, 'small-hole'), position: [12, 0, 0] }));
    run(2);
    const radius = () => world.read(defined(world.state), slot).radius;
    expect(radius()).toBeCloseTo(horizonRadius(10), 20);
    await finish(world.edit(slot, { mass: 40 }));
    run(2);
    expect(radius()).toBeCloseTo(horizonRadius(40), 20);
    expect(world.bodies[slot]?.radius).toBeCloseTo(horizonRadius(40), 20);
  });

  it('warns about what the model cannot do, only while it is true', async () => {
    const { world, run, finish } = await openWorld(0);
    const explorer = new Explorer(world);
    run(2);
    expect(explorer.warnings).toEqual([]);
    await finish(world.add({ ...create(world, 'small-hole'), position: [12, 0, 0] }));
    run(2);
    expect(explorer.warnings).toEqual([]);
    const other = await finish(
      world.add({ ...create(world, 'small-hole'), position: [-30, 0, 0] }),
    );
    run(2);
    expect(explorer.warnings).toEqual(['comparable-holes']);
    await finish(world.remove(other));
    run(2);
    expect(explorer.warnings).toEqual([]);
  });

  it('pulls the page as the core says, and never at its horizon', async () => {
    const { world, run, finish } = await openWorld(0);
    run(2);
    world.setMode('real');
    const slot = await finish(world.add({ ...create(world, 'giant-hole'), position: [90, 0, 0] }));
    run(2);
    const field = new GravityField(world);
    field.update();
    const [x = 0, y = 0, z = 0] = world.positions.subarray(3 * slot, 3 * slot + 3);
    const radius = defined(world.scale.real[slot]);
    expect(Math.abs(field.sample(x + radius, y, z)[0])).toBeLessThan(1);
    const newton = (2.9591220828559115e-4 * 4.3e6) / (3 * radius) ** 2;
    expect(-field.sample(x + 3 * radius, y, z)[0] / newton).toBeCloseTo(4 / 9, 4);
  });

  it('is never drawn smaller than it is, and the giant ones have their real size', () => {
    for (const mass of [2.5, 10, 1e3, 4.3e6, 1e8]) {
      const radius = horizonRadius(mass);
      const seen = seenRadius(sizeLaw({ kind: 'black-hole' }), radius, 'cinematic');
      expect(seen).toBeGreaterThanOrEqual(radius);
      if (mass >= 4.3e6) expect(seen / radius).toBeCloseTo(1, 12);
      else expect(seen).toBeGreaterThan(0.02);
    }
  });

  it('does not rotate, also when something falls into it with rotation', () => {
    const hole = createBody(typeOf('small-hole'), 'added-1', new Set());
    expect(matterOf(hole)).toEqual({ material: 'hole', spin: [0, 0, 0] });
    expect(rotationAfter(hole, { ...hole, spin: [0, 0, 1] })).toBe(hole.rotation);
  });
});
