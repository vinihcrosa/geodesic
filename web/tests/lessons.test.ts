import { describe, expect, it } from 'vitest';
import { circularSpeed } from '../src/universe/body-types';
import { GravityControls } from '../src/universe/gravity-controls';
import { LESSONS } from '../src/universe/lessons';

describe('scenes about gravity', () => {
  it('have one mass, two masses and an orbit, each with a visible view and an explanation', () => {
    expect(LESSONS.map(({ id }) => id)).toEqual(['one', 'two', 'orbit']);
    for (const { views, explanation, bodies, focus } of LESSONS) {
      expect(new GravityControls(views).text).not.toBe('');
      expect(explanation.length).toBeGreaterThan(1);
      expect(bodies[focus]).toBeDefined();
      expect(new Set(bodies.map(({ id }) => id)).size).toBe(bodies.length);
    }
  });

  it('have two equal stars that stay together, and a planet on a circle', () => {
    const [a, b] = LESSONS[1]?.bodies ?? [];
    expect(a?.mass).toBe(b?.mass);
    [0, 1, 2].forEach((k) => {
      expect((a?.velocity[k] ?? 1) + (b?.velocity[k] ?? 1)).toBe(0);
      expect((a?.position[k] ?? 1) + (b?.position[k] ?? 1)).toBe(0);
    });
    const planet = LESSONS[2]?.bodies[1];
    expect(planet?.velocity[1]).toBeCloseTo(circularSpeed(1, 1), 12);
  });
});
