import { expect, test } from 'vitest';
import { solarSystem } from '../src/sim/systems';
import { Rotation } from '../src/universe/rotation';
import { FRAME, defined } from './helpers';

const DEGREE = Math.PI / 180;
const HOUR = 1 / 24;
const positions = new Float64Array(solarSystem.flatMap(({ position }) => position));
const index = (id: string) => solarSystem.findIndex((body) => body.id === id);

/** Longitude and latitude of a body, in degrees, where another one is at the zenith. */
function pointBelow(rotation: Rotation, id: string, other: string): [number, number] {
  const [i, j] = [index(id), index(other)];
  const d = [0, 1, 2].map((k) => defined(positions[3 * j + k]) - defined(positions[3 * i + k]));
  const size = Math.hypot(...d);
  const [x, y, z] = [0, 1, 2].map((axis) =>
    d.reduce((sum, v, k) => sum + (v / size) * defined(rotation.axes[9 * i + 3 * axis + k]), 0),
  );
  return [Math.atan2(defined(y), defined(x)) / DEGREE, Math.asin(defined(z)) / DEGREE];
}

test('the axes of every body are perpendicular unit vectors', () => {
  const rotation = new Rotation(solarSystem);
  rotation.update(0, FRAME, positions);
  solarSystem.forEach(({ id }, i) => {
    const axis = (n: number) => [...rotation.axes.slice(9 * i + 3 * n, 9 * i + 3 * n + 3)];
    for (let a = 0; a < 3; a += 1) {
      for (let b = 0; b < 3; b += 1) {
        const dot = axis(a).reduce((sum, v, k) => sum + v * defined(axis(b)[k]), 0);
        expect(dot, id).toBeCloseTo(a === b ? 1 : 0, 10);
      }
    }
  });
});

test('the Sun is over the right place of the Earth on 1 January 2026 at 00:00', () => {
  const rotation = new Rotation(solarSystem);
  rotation.update(0, FRAME, positions);
  const [longitude, latitude] = pointBelow(rotation, 'earth', 'sun');
  // Midnight in Greenwich. The Sun is 3.2 minutes late (0.8 degrees) and 23.0 degrees south.
  expect(Math.abs(longitude)).toBeGreaterThan(178);
  expect(latitude).toBeCloseTo(-23.0, 0);
});

test('six hours later, the Earth has turned a quarter of a day', () => {
  const rotation = new Rotation(solarSystem);
  rotation.update(0, FRAME, positions);
  const [before] = pointBelow(rotation, 'earth', 'sun');
  for (let i = 1; i <= 600; i += 1) rotation.update((i / 600) * 6 * HOUR, FRAME, positions);
  const [after] = pointBelow(rotation, 'earth', 'sun');
  expect((((before - after) % 360) + 360) % 360).toBeCloseTo(90.25, 1);
});

test('moons show the same side to their planet, as in the IAU model', () => {
  const rotation = new Rotation(solarSystem);
  rotation.update(0, FRAME, positions);
  solarSystem.forEach(({ id, kind, parent, rotation: { meridian } }, i) => {
    if (kind !== 'moon' || !parent) return;
    expect(pointBelow(rotation, id, parent)[0], id).toBeCloseTo(0, 6);
    // The IAU model, independent of the positions, differs only by the real oscillations.
    const cosine = meridian.reduce((sum, v, k) => sum + v * defined(rotation.axes[9 * i + k]), 0);
    expect(Math.acos(cosine) / DEGREE, id).toBeLessThan(11);
  });
});

test('a very fast rotation is limited, and later returns to the real one', () => {
  const rotation = new Rotation(solarSystem);
  const jupiter = index('jupiter');
  const angle = () =>
    Math.atan2(defined(rotation.axes[9 * jupiter + 1]), defined(rotation.axes[9 * jupiter]));
  let days = 0;
  rotation.update(days, FRAME, positions);
  let last = angle();
  for (let i = 0; i < 100; i += 1) {
    days += 10 * FRAME; // Ten days per second: 24 turns per second.
    rotation.update(days, FRAME, positions);
    const turn = Math.abs(((angle() - last + 3 * Math.PI) % (2 * Math.PI)) - Math.PI);
    expect(turn).toBeLessThan(0.03);
    last = angle();
  }
  for (let i = 0; i < 1200; i += 1) rotation.update(days, FRAME, positions);
  const exact = new Rotation(solarSystem);
  exact.update(days, FRAME, positions);
  expect(rotation.axes[9 * jupiter]).toBeCloseTo(defined(exact.axes[9 * jupiter]), 5);
});
