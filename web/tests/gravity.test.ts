import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CoreMemory } from '../src/sim/core';
import type { Triple } from '../src/sim/messages';
import { buildSystem } from '../src/sim/runner';
import { BODY_TYPES, createBody } from '../src/universe/body-types';
import { ACCELERATION, GravityField, POTENTIAL, strengthLevel } from '../src/universe/gravity';
import type { World } from '../src/universe/world';
import { openWorld, stage } from './encounter-stage';
import { defined, loadCoreFile } from './helpers';

beforeEach(() => {
  // On a slow computer the simulation slows time down. Here every step is free.
  vi.spyOn(performance, 'now').mockReturnValue(0);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const slotOf = (world: World, id: string) => world.bodies.findIndex((body) => body.id === id);
const placeOf = (values: Float64Array, slot: number): Triple => [
  defined(values[3 * slot]),
  defined(values[3 * slot + 1]),
  defined(values[3 * slot + 2]),
];
const sizeOf = (values: readonly number[]) => Math.hypot(...values.slice(0, 3));

/** Attraction and potential of the C core for the state on screen, at some real places. */
async function createReference() {
  const core = await loadCoreFile();
  const memory = new CoreMemory(core);
  return (world: World, points: readonly Triple[]) => {
    const state = defined(world.state);
    const slots = [...world.roster.massiveSlots];
    const simulation = buildSystem(core, memory, {
      ...world.describeNow(false).system,
      massive: slots.map((slot) => ({
        ...world.read(state, slot),
        position: placeOf(world.positions, slot),
      })),
    });
    const values = memory.withBytes(56 * points.length, (address) => {
      memory.write(address, points.flat());
      const result = address + 24 * points.length;
      expect(core.geo_calculate_field(simulation, points.length, address, result)).toBe(0);
      return points.map((_, i) => [0, 1, 2, 3].map((k) => memory.read(result, 4 * i + k)));
    });
    core.geo_destroy(simulation);
    return values;
  };
}

/** Places around the bodies and between them. */
const POINTS: readonly Triple[] = Array.from({ length: 200 }, (_, i) => {
  const distance = 0.08 * 700 ** (i / 200);
  const height = Math.sin(1.7 * i);
  const flat = Math.sqrt(1 - height ** 2);
  return [
    distance * flat * Math.cos(2.4 * i),
    distance * flat * Math.sin(2.4 * i),
    distance * height,
  ];
});

function expectSame(field: GravityField, points: readonly Triple[], core: number[][]) {
  points.forEach((point, i) => {
    const expected = defined(core[i]);
    const found = field.sample(...point);
    const error = sizeOf(found.map((v, k) => v - defined(expected[k])));
    expect(error / sizeOf(expected)).toBeLessThan(1e-9);
    expect(found[3] / defined(expected[3])).toBeCloseTo(1, 9);
  });
}

describe('the gravity field of the image', () => {
  it('is the one of the core, and follows bodies that appear, change and disappear', async () => {
    const reference = await createReference();
    const { world, run, finish } = await openWorld(1);
    world.setMode('real');
    run(10);
    const field = new GravityField(world);
    const compare = () => {
      run(1); // The next state on screen.
      field.update();
      expectSame(field, POINTS, reference(world, POINTS));
      return field.count;
    };
    const before = compare();
    const type = defined(BODY_TYPES.find(({ kind }) => kind === 'star'));
    const star = createBody(type, world.createId(), new Set());
    const slot = await finish(world.add({ ...star, position: [3, 2, 1], velocity: [0, 0.01, 0] }));
    expect(compare()).toBe(before + 1);
    const old = field.sample(3, 2, 2);
    await finish(world.edit(slot, { position: [-4, 1, 2], mass: 0.5 }));
    expect(compare()).toBe(before + 1);
    expect(sizeOf(field.sample(3, 2, 2))).toBeLessThan(0.4 * sizeOf(old));
    await finish(world.remove(slot));
    expect(compare()).toBe(before);
  });

  it('has the real values on every surface that is drawn, and at the place of each moon', async () => {
    const { world, run } = await openWorld(1);
    run(10);
    const field = new GravityField(world);
    field.update();
    for (let i = 0; i < field.count; i += 1) {
      const slot = defined(field.slots[i]);
      const seen = defined(world.radii[slot]);
      expect(field.realDistance(i, seen) / defined(world.scale.real[slot])).toBeCloseTo(1, 9);
      // Far away, distances are real, and they never go back.
      expect(field.realDistance(i, 60 * seen)).toBeCloseTo(60 * seen, 12);
      let last = 0;
      for (let radii = 0.1; radii < 60; radii *= 1.01) {
        const distance = field.realDistance(i, radii * seen);
        expect(distance).toBeGreaterThan(last);
        last = distance;
      }
      const center = defined(world.roster.centers[slot]);
      if (center < 0) continue;
      const apart = (values: Float64Array) =>
        Math.hypot(...placeOf(values, slot).map((v, k) => v - defined(values[3 * center + k])));
      const planet = field.slots.indexOf(center);
      expect(field.realDistance(planet, apart(world.places)) / apart(world.positions)).toBeCloseTo(
        1,
        6,
      );
    }
  });

  it('says the real gravity of known places', async () => {
    const { world, run } = await openWorld(1);
    run(10);
    const field = new GravityField(world);
    field.update();
    const surface = (id: string) => {
      const slot = slotOf(world, id);
      const [x, y, z] = placeOf(world.places, slot);
      return field.read([x, y, z + 1.000001 * defined(world.radii[slot])]);
    };
    // Mean values, without the flattening and the rotation.
    expect(surface('earth').strength).toBeCloseTo(9.82, 1);
    expect(surface('moon').strength).toBeCloseTo(1.62, 1);
    expect(surface('sun').strength).toBeCloseTo(274, 0);
    expect(surface('jupiter').main).toBe(slotOf(world, 'jupiter'));
    const [x, y, z] = placeOf(world.places, slotOf(world, 'sun'));
    const orbit = field.read([x, y, z + 1]);
    expect(orbit.strength).toBeCloseTo(0.00593, 4);
    expect(orbit.direction[2]).toBeCloseTo(-1, 3);
    // As much as the speed that is necessary to leave the Sun from there: 42.1 km/s.
    expect(Math.sqrt(-2 * orbit.potential) / 1000).toBeCloseTo(42.1, 0);
    expect(ACCELERATION).toBeCloseTo(20.04, 2);
    expect(POTENTIAL / 1e12).toBeCloseTo(2.998, 3);
  });

  it('shows numbers that are the ones of the core, at any place and in both scales', async () => {
    const reference = await createReference();
    const { world, run } = await openWorld(1);
    run(10);
    const field = new GravityField(world);
    for (const mode of ['cinematic', 'real'] as const) {
      world.setMode(mode);
      run(1);
      field.update();
      const near = [...world.roster.massiveSlots].flatMap((slot) =>
        [1.1, 2.5, 7, 14].map((radii, i): Triple => {
          const [x, y, z] = placeOf(world.places, slot);
          const distance = radii * defined(world.radii[slot]);
          return [x + distance * Math.cos(i), y + 0.6 * distance * Math.sin(i), z + 0.3 * distance];
        }),
      );
      const points = [...POINTS, ...near];
      const real = points.map((point) => field.realPlace(point));
      reference(world, real).forEach((expected, i) => {
        const { strength, potential } = field.read(defined(points[i]));
        expect(strength / ACCELERATION / sizeOf(expected)).toBeCloseTo(1, 9);
        expect(potential / POTENTIAL / defined(expected[3])).toBeCloseTo(1, 9);
      });
    }
  });

  it('adds the moons that are too small to their planets', async () => {
    const { world, run } = await openWorld(1);
    run(10);
    const field = new GravityField(world);
    field.update();
    const all = field.count;
    const total = () =>
      Array.from({ length: field.count }, (_, i) => defined(field.places[4 * i + 3])).reduce(
        (sum, mass) => sum + mass,
      );
    const mass = total();
    field.update([0, 0, 400], 0.001);
    expect(field.count).toBe(all - 19);
    expect(total() / mass).toBeCloseTo(1, 12);
  });

  it('never changes the simulation, also during an impact', async () => {
    const run = async (watched: boolean) => {
      const { world, run } = await stage('giant-impact', undefined, true);
      const field = new GravityField(world);
      const states: Float64Array[] = [];
      for (let frame = 0; frame < 400; frame += 1) {
        run(1);
        if (watched) {
          field.update(world.navigator.camera, 0.001);
          for (const point of POINTS.slice(0, 10)) {
            field.sample(...point);
            field.read(point);
          }
        }
        states.push(defined(world.state).values.slice());
      }
      return { states, places: world.places.slice() };
    };
    const [watched, alone] = [await run(true), await run(false)];
    expect(watched.states).toEqual(alone.states);
    expect(watched.places).toEqual(alone.places);
  });
});

describe('the scale of strengths', () => {
  it('is logarithmic, from the outer planets to the surface of the Sun, and has two ends', () => {
    expect(strengthLevel(1e-6)).toBeCloseTo(0, 12);
    expect(strengthLevel(1e3)).toBeCloseTo(1, 12);
    expect(strengthLevel(10) - strengthLevel(1)).toBeCloseTo(1 / 9, 12);
    expect([0, 1e-30, 1e30, Infinity].map(strengthLevel)).toEqual([0, 0, 1, 1]);
  });
});

describe('the potential of the image', () => {
  it.each(['cinematic', 'real'] as const)(
    'has the drawn attraction as its slope, in %s',
    async (mode) => {
      const { world, run } = await openWorld(1);
      world.setMode(mode);
      run(10);
      const field = new GravityField(world);
      field.update();
      let worst = 0;
      for (let i = 0; i < field.count; i += 1) {
        const radius = defined(field.radii[i]);
        const [x, y, z] = [0, 1, 2].map((k) => defined(field.places[4 * i + k])) as [
          number,
          number,
          number,
        ];
        // Next to a star it has the scale of the space around it.
        const star = world.bodies[defined(field.slots[i])]?.kind === 'star';
        for (const radii of star ? [3, 10] : [1.3, 2.4, 3.6, 6, 10]) {
          const place: Triple = [
            x + 0.6 * radii * radius,
            y - 0.64 * radii * radius,
            z + 0.48 * radii * radius,
          ];
          const step = 1e-3 * radius;
          const slope = [0, 1, 2].map((k) => {
            const at = (move: number) =>
              field.drawnPotential(
                ...(place.map((v, axis) => v + (axis === k ? move : 0)) as unknown as Triple),
              );
            return (at(-step) - at(step)) / (2 * step);
          });
          const pull = field.sample(...place);
          const error = Math.hypot(...slope.map((v, k) => v - defined(pull[k]))) / sizeOf(pull);
          worst = Math.max(worst, error);
        }
      }
      expect(worst).toBeLessThan(0.06);
    },
  );
});
