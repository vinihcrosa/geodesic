import { expect, test } from 'vitest';
import { CoreMemory, GRAVITY, MASSIVE } from '../src/sim/core';
import { angularSpeed, interpolatePositions } from '../src/sim/interpolate';
import type { BodyGroup, BodyList } from '../src/sim/messages';
import { ellipsePoints, findAnomaly, findEllipse, pointOnEllipse } from '../src/sim/orbit';
import { buildSystem } from '../src/sim/runner';
import { describeSystem, solarSystem } from '../src/sim/systems';
import type { TimedState } from '../src/sim/timeline';
import { defined, loadCoreFile } from './helpers';

function group(mass: number[]): BodyGroup {
  const count = mass.length;
  return {
    count,
    ids: Int32Array.from(mass, (_, i) => i),
    mass: Float64Array.from(mass),
    radius: new Float64Array(count),
  };
}

function createState(bodies: BodyList, time: number, values: Float64Array): TimedState {
  const buffer = new ArrayBuffer(0);
  return {
    epoch: 0,
    serial: 0,
    bodies,
    time,
    duration: 1,
    physicsTime: 0,
    energy: 0,
    momentum: [0, 0, 0],
    angularMomentum: [0, 0, 0],
    buffer,
    values,
  };
}

/** The Sun alone and a small body in a circular orbit at 1 AU. */
function createCircle(angle: number): { state: TimedState; position: number[] } {
  const n = Math.sqrt(GRAVITY);
  const position = [Math.cos(angle), Math.sin(angle), 0];
  const velocity = [-n * Math.sin(angle), n * Math.cos(angle), 0];
  const values = Float64Array.from([0, 0, 0, 0, 0, 0, ...position, ...velocity]);
  const bodies = { version: 1, massive: group([1]), small: group([0]) };
  return { state: createState(bodies, angle / n, values), position };
}

function distance(a: ArrayLike<number>, b: ArrayLike<number>, index = 0): number {
  return Math.hypot(...[0, 1, 2].map((k) => (a[3 * index + k] ?? 0) - (b[3 * index + k] ?? 0)));
}

test.each([0.1, 0.5, 1])('follows an orbit that turns %f rad between two states', (turn) => {
  const target = new Float64Array(3);
  const from = createCircle(0).state;
  const to = createCircle(turn).state;
  for (const fraction of [0, 0.25, 0.5, 0.8, 1]) {
    expect(interpolatePositions({ from, to, fraction }, 'small', target)).toBe(1);
    // The error of a cubic curve grows with the fourth power of the turn.
    expect(distance(target, createCircle(turn * fraction).position)).toBeLessThan(
      1e-12 + turn ** 4 / 300,
    );
  }
});

test('uses a straight line when an orbit turns too much between two states', () => {
  const target = new Float64Array(3);
  const from = createCircle(0);
  const to = createCircle(3);
  interpolatePositions({ from: from.state, to: to.state, fraction: 0.5 }, 'small', target);
  const middle = from.position.map((value, k) => (value + (to.position[k] ?? 0)) / 2);
  expect(distance(target, middle)).toBeLessThan(1e-12);
});

test('every body of the solar system stays on its path between two states', async () => {
  const core = await loadCoreFile();
  const memory = new CoreMemory(core);
  const simulation = buildSystem(core, memory, describeSystem(solarSystem));
  const bodies = {
    version: 1,
    massive: group(solarSystem.map(({ mass }) => mass)),
    small: group([]),
  };
  const read = (time: number) => {
    expect(core.geo_advance(simulation, time, 0)).toBe(0);
    const values = new Float64Array(6 * solarSystem.length);
    for (let field = 0; field < 6; field += 1) {
      const address = core.geo_field(simulation, MASSIVE, field);
      memory.copyDoubles(address, solarSystem.length, values, field * solarSystem.length);
    }
    return createState(bodies, time, values);
  };
  // One frame at one hour per second and at one day per second.
  for (const days of [1 / 24 / 60, 1 / 60]) {
    const start = core.geo_time(simulation);
    const from = read(start);
    const middle = read(start + days / 2);
    const to = read(start + days);
    const actual = new Float64Array(3 * solarSystem.length);
    const expected = new Float64Array(3 * solarSystem.length);
    interpolatePositions({ from, to, fraction: 0.5 }, 'massive', actual);
    interpolatePositions({ from: middle, to: middle, fraction: 1 }, 'massive', expected);
    solarSystem.forEach(({ name, radius }, i) => {
      expect(distance(actual, expected, i), name).toBeLessThan(radius / 1000);
    });
  }
});

test('the angular speed of the Moon is the one of its orbit around the Earth', () => {
  const values = new Float64Array(6 * solarSystem.length);
  solarSystem.forEach(({ position, velocity }, i) =>
    [...position, ...velocity].forEach((value, field) => {
      values[field * solarSystem.length + i] = value;
    }),
  );
  const bodies = { version: 1, massive: group(solarSystem.map((b) => b.mass)), small: group([]) };
  const moon = solarSystem.findIndex(({ id }) => id === 'moon');
  const period = (2 * Math.PI) / angularSpeed(createState(bodies, 0, values), moon);
  expect(period).toBeGreaterThan(23); // The Moon is near its closest point on that date.
  expect(period).toBeLessThan(28);
});

test('an ellipse passes through the body and has its focus on the parent', () => {
  const position = [0.7, 0.2, 0.1] as const;
  const velocity = [-0.004, 0.017, 0.002] as const;
  const ellipse = defined(findEllipse(position, velocity, GRAVITY));
  const points = ellipsePoints(ellipse, 20_000);
  let nearest = Infinity;
  for (let i = 0; i <= 20_000; i += 1) {
    const offset = Math.hypot(
      defined(points[3 * i]) - position[0],
      defined(points[3 * i + 1]) - position[1],
      defined(points[3 * i + 2]) - position[2],
    );
    nearest = Math.min(nearest, offset);
  }
  expect(nearest).toBeLessThan(2e-4);
  expect(points.slice(0, 3)).toEqual(points.slice(-3));
  expect(findEllipse(position, [0, 0.05, 0], GRAVITY)).toBeNull();
  const point = new Float64Array(3);
  pointOnEllipse(ellipse, findAnomaly(ellipse, position), point);
  expect(distance(point, position)).toBeLessThan(1e-15);
});
