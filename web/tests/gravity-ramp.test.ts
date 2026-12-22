import { describe, expect, it } from 'vitest';
import { RAMP } from '../src/universe/gravity-ramp';

type Color = readonly [number, number, number];

/**
 * How people with each complete deficiency see a color in linear light: Machado, Oliveira and
 * Fernandes (2009), "A Physiologically-based Model for Simulation of Color Vision Deficiency".
 */
const VISION: Record<string, readonly Color[]> = {
  normal: [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ],
  protanopia: [
    [0.152286, 1.052583, -0.204868],
    [0.114503, 0.786281, 0.099216],
    [-0.003882, -0.048116, 1.051998],
  ],
  deuteranopia: [
    [0.367322, 0.860646, -0.227968],
    [0.280085, 0.672501, 0.047413],
    [-0.01182, 0.04294, 0.968881],
  ],
  tritanopia: [
    [1.255528, -0.076749, -0.178779],
    [-0.078411, 0.930809, 0.147602],
    [0.004733, 0.691367, 0.3039],
  ],
};

const read = (hex: string): Color =>
  [1, 3, 5].map((start) => {
    const value = parseInt(hex.slice(start, start + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  }) as unknown as Color;

const dot = (row: Color, color: Color) => row[0] * color[0] + row[1] * color[1] + row[2] * color[2];

/** CIE L*a*b*, where a distance of 2.3 is the smallest one that people notice. */
function toLab(color: Color): Color {
  const curve = (t: number) =>
    t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27) * (t / 116) + 16 / 116;
  const x = curve(dot([0.4124, 0.3576, 0.1805], color) / 0.9505);
  const y = curve(dot([0.2126, 0.7152, 0.0722], color));
  const z = curve(dot([0.0193, 0.1192, 0.9505], color) / 1.089);
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}

describe('the colors of gravity', () => {
  it.each(Object.keys(VISION))('go from dark to bright and stay distinguishable: %s', (name) => {
    const rows = VISION[name] ?? [];
    const seen = RAMP.map((hex) => {
      const color = read(hex);
      return toLab(
        rows.map((row) => Math.min(Math.max(dot(row, color), 0), 1)) as unknown as Color,
      );
    });
    for (let i = 1; i < seen.length; i += 1) {
      const [before, after] = [seen[i - 1] ?? [0, 0, 0], seen[i] ?? [0, 0, 0]];
      expect(after[0] - before[0]).toBeGreaterThan(5);
      expect(Math.hypot(...after.map((v, k) => v - (before[k] ?? 0)))).toBeGreaterThan(10);
    }
  });
});
