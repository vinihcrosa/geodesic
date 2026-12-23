import { Vector3 } from 'three/webgpu';
import { describe, expect, test } from 'vitest';
import { traceRay } from '../src/render/black-hole/geodesic';
import { Lens } from '../src/render/lens/lens';

/** A hole ahead of the camera, on +x, with a horizon of half a unit. */
const SIZE = 0.5;
const DISTANCE = 30;
function createLens(velocity: [number, number, number] = [0, 0, 0]): Lens {
  const lens = new Lens();
  lens.place([DISTANCE * SIZE, 0, 0], SIZE, velocity);
  return lens;
}

describe('where a body is seen', () => {
  test('the light that arrives from there crosses the body', () => {
    const lens = createLens();
    for (const image of [0, 1] as const) {
      for (const [x, y] of [
        [12, 5],
        [3, 4],
        [-8, 6],
      ] as const) {
        const point = new Vector3((DISTANCE + x) * SIZE, y * SIZE, 0);
        lens.see(point, image);
        const eta = Math.atan2(point.y, point.x);
        // The other image is on the opposite side of the hole.
        expect(Math.sign(eta)).toBe(image === 0 ? 1 : -1);
        const phi = Math.atan2(y, -x);
        const around = image === 0 ? phi : 2 * Math.PI - phi;
        const { crossings } = traceRay(DISTANCE, Math.PI - Math.abs(eta), around % Math.PI, 5e-4);
        const u = crossings[Math.floor(around / Math.PI)] ?? NaN;
        expect(1 / u / Math.hypot(x, y)).toBeCloseTo(1, 1);
      }
    }
  });

  test('a body far from the line of the hole stays where it is', () => {
    const lens = createLens();
    const point = new Vector3(-400, 300, 20);
    const before = point.clone();
    expect(lens.shiftOf(point)).toBeLessThan(0.02);
    lens.see(point, 0);
    expect(point.angleTo(before)).toBeLessThan(0.02);
    expect(point.length() / before.length()).toBeCloseTo(1, 1);
  });

  test('a camera that moves sees bodies closer to where it goes', () => {
    const [still, moving] = [createLens(), createLens([0, 0.3, 0])];
    const [a, b] = [new Vector3(2, 1, 0.3), new Vector3(2, 1, 0.3)];
    still.see(a, 0);
    moving.see(b, 0);
    expect(b.normalize().y).toBeGreaterThan(a.normalize().y + 0.1);
  });

  test('a body behind the hole becomes larger, and its second image thinner', () => {
    const lens = createLens();
    const point = new Vector3((DISTANCE + 20) * SIZE, 1.5 * SIZE, 0);
    const main = lens.secondSize(point, SIZE);
    const aside = lens.secondSize(new Vector3((DISTANCE + 20) * SIZE, 15 * SIZE, 0), SIZE);
    expect(main).toBeGreaterThan(2 * aside);
    const { around } = lens.see(point, 0);
    expect(around).toBeGreaterThan(3);
  });
});
