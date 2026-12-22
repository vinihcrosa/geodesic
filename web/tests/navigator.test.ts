import { expect, test } from 'vitest';
import { planJourney } from '../src/universe/journey';
import { Navigator, type Viewpoint } from '../src/universe/navigator';
import { solarSystem } from '../src/sim/systems';
import { defined, FRAME } from './helpers';

const index = (id: string) => solarSystem.findIndex((body) => body.id === id);
const NEPTUNE = index('neptune');
const EARTH = index('earth');
const VIEW = { azimuth: 0.4, elevation: 0.3 };

function create(focus: number) {
  const bodies = {
    count: solarSystem.length,
    positions: new Float64Array(solarSystem.flatMap(({ position }) => position)),
    radii: solarSystem.map(({ radius }) => radius),
  };
  const radiusOf = (i: number) => defined(bodies.radii[i]);
  const start = { ...VIEW, distance: radiusOf(focus) * 5 };
  const navigator = new Navigator(bodies, focus, start);
  navigator.update(0);
  /** Moves every body as in its orbit. */
  const move = (days: number) => {
    solarSystem.forEach(({ velocity }, i) => {
      for (let k = 0; k < 3; k += 1) {
        bodies.positions[3 * i + k] =
          (bodies.positions[3 * i + k] ?? 0) + defined(velocity[k]) * days;
      }
    });
  };
  /** Place of a body relative to the camera. */
  const from = (i: number) =>
    [0, 1, 2].map((k) => (bodies.positions[3 * i + k] ?? 0) - defined(navigator.camera[k]));
  /** Angle between the center of the view and a body, in radians. */
  const angleTo = (i: number) => {
    const v = from(i);
    const cosine = v.reduce((sum, x, k) => sum + x * defined(navigator.forward[k]), 0);
    return Math.acos(Math.min(cosine / Math.hypot(...v), 1));
  };
  return { navigator, bodies, move, from, angleTo, radiusOf };
}

const arrival =
  (distance: number): (() => Viewpoint) =>
  () => ({ azimuth: 2.5, elevation: 0.1, distance });

test('a journey starts and ends exactly in the requested views', () => {
  for (const [apart, from, to] of [
    [30, 1e-3, 2e-4],
    [30, 80, 2e-4],
    [1e-5, 3, 1e-3],
    [0, 1, 5],
    [2, 1e-9, 1e-9],
  ] as const) {
    const path = planJourney(apart, from, to);
    expect(path.length).toBeGreaterThan(0);
    expect(path.at(0)).toEqual({ share: 0, distance: from });
    const end = path.at(path.length * (1 - 1e-12));
    expect(end.share).toBeCloseTo(1, 9);
    expect(end.distance / to).toBeCloseTo(1, 6);
  }
});

test('the view changes at a constant pace, so a long journey has no jump', () => {
  const path = planJourney(30, 1e-3, 2e-4);
  const steps = 1000;
  const size = path.length / steps;
  for (let i = 0; i < steps; i += 1) {
    const a = path.at(i * size);
    const b = path.at((i + 1) * size);
    const sideways = (30 * (b.share - a.share)) / Math.sqrt(a.distance * b.distance);
    const closer = Math.log(b.distance / a.distance);
    // Definition of the metric in the paper, with rho = 1.4.
    expect(Math.hypot(1.4 * sideways, closer / 1.4) / size).toBeCloseTo(1, 2);
  }
});

test('travels from Neptune to the Earth, while both move, without a jump or a tremor', () => {
  const { navigator, move, from, angleTo, radiusOf } = create(NEPTUNE);
  const distance = radiusOf(EARTH) * 4;
  navigator.travelTo(EARTH, arrival(distance));
  let previous = [...navigator.forward];
  let previousDistance = navigator.distance;
  let previousTurn = 0;
  let frames = 0;
  while (navigator.travelling) {
    move(0.02);
    navigator.update(FRAME);
    frames += 1;
    const turn = Math.acos(
      Math.min(
        navigator.forward.reduce((sum, v, k) => sum + v * defined(previous[k]), 0),
        1,
      ),
    );
    expect(turn).toBeLessThan(0.02);
    expect(Math.abs(turn - previousTurn)).toBeLessThan(0.001);
    expect(Math.abs(Math.log(navigator.distance / previousDistance))).toBeLessThan(0.15);
    previous = [...navigator.forward];
    previousDistance = navigator.distance;
    previousTurn = turn;
  }
  expect(frames * FRAME).toBeLessThan(7.1);
  expect(navigator.focus).toBe(EARTH);
  expect(Math.hypot(...from(EARTH)) / distance).toBeCloseTo(1, 9);
  expect(angleTo(EARTH)).toBeLessThan(1e-6);
});

test('a followed body stays in the center at any speed of the simulation', () => {
  const { navigator, move, from, angleTo, radiusOf } = create(EARTH);
  for (const days of [1e-6, 0.1, 10, 1000]) {
    move(days);
    navigator.update(FRAME);
    expect(angleTo(EARTH)).toBeLessThan(1e-6);
    expect(Math.hypot(...from(EARTH)) / (5 * radiusOf(EARTH))).toBeCloseTo(1, 8);
  }
});

test('a journey can be interrupted at any moment', () => {
  for (const moment of [0.1, 0.5, 0.95]) {
    const { navigator, radiusOf, move } = create(NEPTUNE);
    navigator.travelTo(EARTH, arrival(radiusOf(EARTH) * 4));
    for (let time = 0; time < 6.5 * moment; time += FRAME) navigator.update(FRAME);
    expect(navigator.travelling).toBe(true);
    const before = navigator.viewpoint;
    navigator.rotate(0.1, 0);
    expect(navigator.travelling).toBe(false);
    navigator.update(FRAME);
    // The camera obeys from the first frame, and does not jump.
    expect(navigator.viewpoint.azimuth).not.toBe(before.azimuth);
    expect(Math.abs(Math.log(navigator.distance / before.distance))).toBeLessThan(0.15);
    for (let time = 0; time < 3; time += FRAME) navigator.update(FRAME);
    // It stays in the same place, relative to the closest body.
    const { distance } = navigator;
    for (let i = 0; i < 60; i += 1) {
      move(0.01);
      navigator.update(FRAME);
    }
    expect(navigator.distance / distance).toBeCloseTo(1, 6);
    // Another journey starts from there.
    navigator.travelTo(NEPTUNE, arrival(radiusOf(NEPTUNE) * 4));
    while (navigator.travelling) navigator.update(FRAME);
    expect(navigator.focus).toBe(NEPTUNE);
    expect(navigator.centered).toBe(true);
  }
});

test('leaving from very close to a surface does not push the camera away suddenly', () => {
  const { navigator, radiusOf, from } = create(EARTH);
  navigator.jump(EARTH, { ...VIEW, distance: 0 });
  navigator.update(FRAME);
  let height = Math.hypot(...from(EARTH)) / radiusOf(EARTH);
  expect(height).toBeCloseTo(1.06, 3);
  navigator.travelTo(NEPTUNE, arrival(radiusOf(NEPTUNE) * 4));
  for (let i = 0; i < 40; i += 1) {
    navigator.update(FRAME);
    const next = Math.hypot(...from(EARTH)) / radiusOf(EARTH);
    expect(next).toBeGreaterThan(1.05);
    expect(next / height).toBeLessThan(1.2);
    height = next;
  }
});

test('the camera never enters a body', () => {
  const { navigator, bodies, from, radiusOf } = create(EARTH);
  for (let i = 0; i < 200; i += 1) {
    navigator.zoom(0.8);
    navigator.update(FRAME);
    expect(Math.hypot(...from(EARTH))).toBeGreaterThan(radiusOf(EARTH));
  }
  expect(navigator.nearest).toBeGreaterThan(0);
  // The Moon passes through the place of the camera.
  const moon = index('moon');
  navigator.jump(EARTH, { ...VIEW, distance: radiusOf(EARTH) * 5 });
  navigator.update(FRAME);
  const place = [...navigator.camera];
  for (let step = -100; step <= 100; step += 1) {
    place.forEach((v, k) => {
      bodies.positions[3 * moon + k] = v + (k === 0 ? step * 0.04 * radiusOf(moon) : 0);
    });
    navigator.update(FRAME);
    expect(Math.hypot(...from(moon))).toBeGreaterThan(radiusOf(moon));
  }
});

test('people who prefer less movement arrive immediately', () => {
  const { navigator, radiusOf } = create(NEPTUNE);
  navigator.reducedMotion = () => true;
  navigator.travelTo(EARTH, arrival(radiusOf(EARTH) * 4));
  navigator.update(FRAME);
  expect(navigator.travelling).toBe(false);
  expect(navigator.focus).toBe(EARTH);
});

test('close to the ground, the horizon enters the view without a jump', () => {
  const bodies = { count: 1, positions: new Float64Array(3), radii: [1] };
  const angle = (distance: number) => {
    const navigator = new Navigator(bodies, 0, { azimuth: 0, elevation: 0.3, distance });
    navigator.update(FRAME);
    const { camera, forward } = navigator;
    const down = camera.reduce((sum, v, k) => sum - v * defined(forward[k]), 0) / distance;
    return Math.acos(Math.min(down, 1));
  };
  expect(angle(1.8)).toBe(0);
  // The horizon is asin(1 / distance) from the center of the body, and the view shows 20 degrees.
  const horizon = Math.asin(1 / 1.06);
  expect(horizon - angle(1.06)).toBeGreaterThan(0);
  expect(horizon - angle(1.06)).toBeLessThan((15 * Math.PI) / 180);
  let last = 0;
  for (let distance = 1.8; distance > 1.06; distance -= 0.002) {
    const now = angle(distance);
    expect(Math.abs(now - last)).toBeLessThan(0.03);
    last = now;
  }
});
