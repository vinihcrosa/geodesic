import { expect, test } from 'vitest';
import library from '../src/data/asteroid-shapes.json';
import { describeAppearance } from '../src/render/asteroids/appearance';
import { readBelt } from './helpers';

test('an asteroid always has the same look', async () => {
  const [small, large] = [await readBelt(100), await readBelt(20_000)];
  for (let i = 0; i < 100; i += 1) {
    expect(describeAppearance(large.data(i), i)).toEqual(describeAppearance(small.data(i), i));
  }
});

test('the looks are possible and different', async () => {
  const belt = await readBelt(10_000);
  const seen = new Set<string>();
  const shapes = new Set<number>();
  for (let i = 0; i < belt.count; i += 1) {
    const { shape, form, axes, color, turn, speed } = describeAppearance(belt.data(i), i);
    expect(library.shapes[shape]).toBeDefined();
    expect(form[0] * form[1] * form[2]).toBeCloseTo(1, 6);
    expect(axes[0] * axes[1] * axes[2]).toBeCloseTo(1, 6);
    expect(Math.hypot(...turn)).toBeCloseTo(1, 6);
    expect(Math.min(...color)).toBeGreaterThan(0.03);
    expect(Math.max(...color)).toBeLessThan(0.95);
    expect(Number.isFinite(speed)).toBe(true);
    shapes.add(shape);
    seen.add([shape, ...form, ...color, ...turn].join());
  }
  expect(shapes.size).toBe(library.shapes.length);
  expect(seen.size).toBe(belt.count);
  // Gravity makes large bodies round.
  const ceres = describeAppearance(belt.data(0), 0);
  expect(belt.data(0).diameter.value).toBeGreaterThan(380);
  expect(library.shapes[ceres.shape]?.kind).toBe('round');
});
