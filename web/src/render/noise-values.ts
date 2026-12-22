import { createRandom } from '../random';

/** Points on each side of the cube. */
export const SIZE = 96;
/** Cells of rising gas, and of the slowest waves of each noise, on each side of the cube. */
export const CELLS = 12;
export const WAVES = 4;

type Field = (x: number, y: number, z: number) => number;

/** Smooth random waves (Perlin noise, about from -1 to 1) that repeat after `period` units. */
function waves(period: number, random: () => number): Field {
  const gradients = new Float32Array(3 * period ** 3);
  for (let i = 0; i < gradients.length; i += 3) {
    const z = 2 * random() - 1;
    const turn = 2 * Math.PI * random();
    const flat = Math.sqrt(1 - z * z);
    gradients.set([flat * Math.cos(turn), flat * Math.sin(turn), z], i);
  }
  const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
  return (x, y, z) => {
    const [i, j, k] = [Math.floor(x), Math.floor(y), Math.floor(z)];
    const [u, v, w] = [x - i, y - j, z - k];
    let total = 0;
    for (let corner = 0; corner < 8; corner += 1) {
      const a = corner & 1;
      const b = (corner >> 1) & 1;
      const c = corner >> 2;
      const at =
        3 * (((i + a) % period) + period * (((j + b) % period) + period * ((k + c) % period)));
      const slope =
        (gradients[at] ?? 0) * (u - a) +
        (gradients[at + 1] ?? 0) * (v - b) +
        (gradients[at + 2] ?? 0) * (w - c);
      total +=
        slope * fade(1 - Math.abs(u - a)) * fade(1 - Math.abs(v - b)) * fade(1 - Math.abs(w - c));
    }
    return total * 1.5;
  };
}

/** Distance to the closest of many random points, one in each unit cube. */
function cells(period: number, random: () => number): Field {
  const points = Float32Array.from({ length: 3 * period ** 3 }, random);
  const wrap = (n: number) => (n + period) % period;
  return (x, y, z) => {
    const [i, j, k] = [Math.floor(x), Math.floor(y), Math.floor(z)];
    let shortest = 9;
    for (let c = k - 1; c <= k + 1; c += 1) {
      for (let b = j - 1; b <= j + 1; b += 1) {
        for (let a = i - 1; a <= i + 1; a += 1) {
          const at = 3 * (wrap(a) + period * (wrap(b) + period * wrap(c)));
          const dx = a + (points[at] ?? 0) - x;
          const dy = b + (points[at + 1] ?? 0) - y;
          const dz = c + (points[at + 2] ?? 0) - z;
          shortest = Math.min(shortest, dx * dx + dy * dy + dz * dz);
        }
      }
    }
    return Math.sqrt(shortest);
  };
}

/** Four values for each point of the cube, described in noise-cube.ts. */
export function noiseValues(seed: number): Uint8Array<ArrayBuffer> {
  const random = createRandom(seed);
  const cell = cells(CELLS, random);
  const fields = [0, 1, 2].map(() => {
    const [a, b, c] = [1, 2, 4].map((n) => waves(WAVES * n, random)) as [Field, Field, Field];
    return (x: number, y: number, z: number) =>
      0.74 * a(x, y, z) + 0.55 * b(2 * x, 2 * y, 2 * z) + 0.3 * c(4 * x, 4 * y, 4 * z);
  });
  const data = new Uint8Array(4 * SIZE ** 3);
  let at = 0;
  for (let k = 0; k < SIZE; k += 1) {
    for (let j = 0; j < SIZE; j += 1) {
      for (let i = 0; i < SIZE; i += 1) {
        const [x, y, z] = [i / SIZE, j / SIZE, k / SIZE];
        data[at] = Math.min(cell(x * CELLS, y * CELLS, z * CELLS), 1) * 255;
        fields.forEach((field, channel) => {
          const value = field(x * WAVES, y * WAVES, z * WAVES);
          data[at + 1 + channel] = Math.min(Math.max(value * 0.5 + 0.5, 0), 1) * 255;
        });
        at += 4;
      }
    }
  }
  return data;
}
