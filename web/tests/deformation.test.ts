import { describe, expect, it } from 'vitest';
import { GRAVITY, horizonRadius } from '../src/sim/core';
import type { Triple } from '../src/sim/messages';
import { Deformation, contraction, expansion, wellWidth } from '../src/universe/deformation';

const SUN = wellWidth(GRAVITY, 0.00465047);
const JUPITER = wellWidth(GRAVITY * 9.5459e-4, 4.6733e-4);
const EARTH = wellWidth(GRAVITY * 3.0035e-6, 4.2588e-5);
const MOON = wellWidth(GRAVITY * 3.6943e-8, 1.1614e-5);

/** A star with a planet and its moon, a second star close to it, and two bodies that touch. */
const WELLS: { place: Triple; width: number }[] = [
  { place: [0, 0, 0], width: 1.2 },
  { place: [1.1, 0.4, -0.2], width: 0.9 },
  { place: [0.5, -0.6, 0.1], width: 0.3 },
  { place: [0.52, -0.6, 0.1], width: 0.2 },
  { place: [0.5, -0.9, 0.12], width: 0.05 },
];

function deform(wells = WELLS): Deformation {
  const result = new Deformation();
  result.arrange(wells);
  return result;
}

/** The same points in each run. */
function points(count: number, size: number): Triple[] {
  let seed = 1;
  const next = () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647;
  return Array.from(
    { length: count },
    () => [0, 1, 2].map(() => (2 * next() - 1) * size) as unknown as Triple,
  );
}

describe('contraction of the grid', () => {
  it('takes points toward the mass, and never one past another', () => {
    let last = 0;
    for (let r = 1e-4; r < 100; r *= 1.05) {
      const left = r * (1 - contraction(r, 1));
      expect(left).toBeGreaterThan(last);
      expect(left).toBeLessThan(r);
      last = left;
    }
  });

  it('can be reversed', () => {
    for (const r of [1e-3, 0.1, 1, 7, 300]) {
      expect(expansion(r * (1 - contraction(r, 1.7)), 1.7) / r).toBeCloseTo(1, 9);
    }
    const all = deform();
    for (const point of points(300, 3)) {
      all.undo(all.move(point)).forEach((v, k) => expect(v).toBeCloseTo(point[k] ?? 0, 7));
    }
  });

  it('never turns inside out, also between masses that are close', () => {
    const all = deform();
    const step = 1e-6;
    for (const point of [...points(4000, 2.5), ...points(2000, 0.7)]) {
      const columns = [0, 1, 2].map((axis) => {
        const [ahead, behind] = [1, -1].map((side) =>
          all.move(point.map((v, k) => (k === axis ? v + side * step : v)) as unknown as Triple),
        ) as [Triple, Triple];
        return ahead.map((v, k) => (v - (behind[k] ?? 0)) / (2 * step));
      }) as [number[], number[], number[]];
      const [[a = 0, b = 0, c = 0], [d = 0, e = 0, f = 0], [g = 0, h = 0, i = 0]] = columns;
      expect(a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g)).toBeGreaterThan(0);
    }
  });

  it('has the bottom of each well exactly at its body', () => {
    const all = deform();
    for (const { place, width } of WELLS) {
      const bottom = all.undo(place);
      all.move(bottom).forEach((v, k) => expect(v).toBeCloseTo(place[k] ?? 0, 9));
      // The grid is closest together there: what is around it almost disappears into it.
      const small = 0.01 * width;
      for (const axis of [0, 1, 2]) {
        const near = bottom.map((v, k) => (k === axis ? v + small : v)) as unknown as Triple;
        const left = Math.hypot(...all.move(near).map((v, k) => v - (place[k] ?? 0)));
        expect(left / small).toBeLessThan(0.05);
      }
    }
  });

  it('gives a black hole of any mass the same well, wider than the one of a star', () => {
    const width = wellWidth(GRAVITY * 10, horizonRadius(10));
    expect(width).toBe(40);
    expect(wellWidth(GRAVITY * 1e6, horizonRadius(1e6))).toBe(width);
    expect(width / SUN).toBeGreaterThan(1.8);
  });

  it('lets the Moon, the Earth, Jupiter and the Sun be compared', () => {
    expect(EARTH).toBeCloseTo(4, 2);
    const widths = [MOON, EARTH, JUPITER, SUN];
    for (let i = 1; i < widths.length; i += 1) {
      const more = (widths[i] ?? 0) / (widths[i - 1] ?? 1);
      expect(more).toBeGreaterThan(1.8);
      expect(more).toBeLessThan(3.6);
    }
  });
});
