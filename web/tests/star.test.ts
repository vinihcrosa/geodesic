import { expect, test } from 'vitest';
import { SIZE, noiseValues } from '../src/render/noise-values';
import { starColor, starlight } from '../src/render/bodies/star';

test('the light of the Sun is white for its planets, and the one of other stars is not', () => {
  for (const channel of starlight(5772)) expect(channel).toBeCloseTo(1, 10);
  const [red, , blue] = starlight(3500);
  expect(red / blue).toBeGreaterThan(2);
  const [coldRed, , hotBlue] = starlight(20_000);
  expect(hotBlue / coldRed).toBeGreaterThan(1.5);
});

test('five star temperatures have clearly different colors', () => {
  // Position of each color between red, green and blue, without its brightness.
  const colors = [3000, 4300, 5772, 11_000, 28_000].map((temperature) => {
    const color = starColor(temperature);
    const total = color[0] + color[1] + color[2];
    return color.map((channel) => channel / total);
  });
  colors.forEach((a, i) => {
    colors.slice(i + 1).forEach((b) => {
      expect(Math.hypot(...a.map((v, k) => v - (b[k] ?? 0)))).toBeGreaterThan(0.1);
    });
  });
});

test('the cube of noise has no seam between opposite faces', () => {
  const values = noiseValues(7);
  const at = (i: number, j: number, k: number, channel: number) =>
    values[4 * (i + SIZE * (j + SIZE * k)) + channel] ?? 0;
  for (let channel = 0; channel < 4; channel += 1) {
    let [inside, across, count] = [0, 0, 0];
    for (let j = 0; j < SIZE; j += 1) {
      for (let k = 0; k < SIZE; k += 1) {
        inside += Math.abs(at(40, j, k, channel) - at(41, j, k, channel));
        across += Math.abs(at(SIZE - 1, j, k, channel) - at(0, j, k, channel));
        count += 1;
      }
    }
    expect(inside / count).toBeGreaterThan(0.5);
    expect(across / inside).toBeLessThan(1.6);
  }
});
