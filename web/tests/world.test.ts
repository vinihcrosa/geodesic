import { describe, expect, it } from 'vitest';
import { solarSystem } from '../src/sim/systems';
import { ringElevation } from '../src/universe/world';

const DEGREE = Math.PI / 180;

describe('view of the rings of Saturn on arrival', () => {
  const saturn = solarSystem.find(({ id }) => id === 'saturn');
  if (!saturn) throw new Error('Saturn is missing');
  const { pole } = saturn.rotation;

  it('shows the lit side, open, from every direction and at any time of its year', () => {
    for (let year = 0; year < 360; year += 15) {
      const star = [Math.cos(year * DEGREE), Math.sin(year * DEGREE), 0.02] as const;
      const side = Math.sign(star.reduce((sum, v, k) => sum + v * (pole[k] ?? 0), 0));
      for (let turn = 0; turn < 360; turn += 15) {
        const azimuth = turn * DEGREE;
        const elevation = ringElevation(pole, star, azimuth);
        const height =
          pole[0] * Math.cos(elevation) * Math.cos(azimuth) +
          pole[1] * Math.cos(elevation) * Math.sin(azimuth) +
          pole[2] * Math.sin(elevation);
        expect(height * side).toBeCloseTo(Math.sin(17 * DEGREE), 6);
        expect(Math.abs(elevation)).toBeLessThan(46 * DEGREE);
      }
    }
  });
});
