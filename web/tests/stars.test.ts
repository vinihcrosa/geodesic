import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  GRIDS,
  TABLE_WIDTH,
  buildStarTable,
  cellOf,
  decodeStars,
  gridStart,
} from '../src/render/star-catalog';
import type { Triple } from '../src/sim/messages';

const file = readFileSync(new URL('../public/textures/stars.bin', import.meta.url));
const stars = decodeStars(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength));
const DEGREE = Math.PI / 180;

/** Direction of a place of the sky of the Earth (J2000, in degrees), in the ecliptic frame. */
function toEcliptic(ra: number, dec: number): Triple {
  const [c, s] = [Math.cos(23.4392911 * DEGREE), Math.sin(23.4392911 * DEGREE)];
  const x = Math.cos(dec * DEGREE) * Math.cos(ra * DEGREE);
  const y = Math.cos(dec * DEGREE) * Math.sin(ra * DEGREE);
  const z = Math.sin(dec * DEGREE);
  return [x, y * c + z * s, z * c - y * s];
}
const angle = (a: Triple, b: Triple) =>
  Math.acos(Math.min(a[0] * b[0] + a[1] * b[1] + a[2] * b[2], 1)) / DEGREE;

describe('stars', () => {
  // Position (J2000), magnitude, and if the star is red or blue.
  it.each([
    ['Sirius', 101.287, -16.716, -1.46, 'blue'],
    ['Vega', 279.234, 38.784, 0.03, 'blue'],
    ['Betelgeuse', 88.793, 7.407, 0.5, 'red'],
    ['Rigel', 78.634, -8.202, 0.12, 'blue'],
    ['Antares', 247.352, -26.432, 0.96, 'red'],
    ['Polaris', 37.955, 89.264, 2.02, null],
    ['Dubhe', 165.932, 61.751, 1.79, null],
    ['Acrux', 186.65, -63.099, 1.33, 'blue'],
  ])('%s is in its place', (_, ra, dec, magnitude, color) => {
    const place = toEcliptic(ra, dec);
    const star = stars.find(({ direction }) => angle(direction, place) < 0.05);
    expect(Math.abs((star?.magnitude ?? 99) - magnitude)).toBeLessThan(0.1);
    if (color === 'blue') expect(star?.temperature).toBeGreaterThan(8500);
    if (color === 'red') expect(star?.temperature).toBeLessThan(4000);
  });

  it('finds the stars in the cell of their direction', () => {
    const { data, missing } = buildStarTable(stars);
    const absent = new Set(missing);
    // Only faint stars next to brighter ones are left out.
    expect(missing.filter(({ magnitude }) => magnitude < 4.5)).toHaveLength(0);
    expect(missing.length).toBeLessThan(0.2 * stars.length);
    for (const star of stars) {
      if (absent.has(star)) continue;
      const found = GRIDS.some((_, grid) => {
        const at = 4 * (gridStart(grid) + cellOf(star.direction, grid));
        return Math.abs((data[at] ?? 0) - star.direction[0]) < 1e-6 && data[at + 3] !== 0;
      });
      if (!found) expect.fail(`a star of magnitude ${star.magnitude} is lost`);
    }
    expect(data.length % (4 * TABLE_WIDTH)).toBe(0);
  });
});
