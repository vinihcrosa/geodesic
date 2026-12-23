import { describe, expect, it } from 'vitest';
import { traceRay } from '../src/render/black-hole/geodesic';
import { LightPaths } from '../src/render/lens/paths';

/** Largest differences with a direct integration, over directions and places around the hole. */
function compare(radius: number) {
  const paths = new LightPaths();
  paths.place(radius);
  const worst = { sky: 0, distance: 0, place: 0 };
  for (let i = 0; i < 60; i += 1) {
    // More directions next to the edge of the shadow, where light bends the most.
    const eta = paths.edge + 1e-5 + (Math.PI - 0.02 - paths.edge) * ((i + 0.5) / 60) ** 3;
    const phi = 0.4 + 2.9 * ((i * 0.618) % 1);
    const traced = traceRay(radius, Math.PI - eta, phi, 2e-4);
    worst.sky = Math.max(
      worst.sky,
      Math.abs((paths.skyAngle(eta) ?? Infinity) - (traced.escapeAngle ?? Infinity)),
    );
    const path = paths.pathAt(eta);
    traced.crossings.forEach((u, n) => {
      if (u < 0.01 || u > 0.6) return;
      const angle = phi + n * Math.PI;
      worst.distance = Math.max(worst.distance, Math.abs(paths.inverseRadius(path, angle) / u - 1));
      worst.place = Math.max(worst.place, Math.abs(paths.find(1 / u, angle) - eta));
    });
  }
  return worst;
}

describe('light paths', () => {
  it.each([2.2, 6, 20, 150])('agree with a direct integration from %d radii', (radius) => {
    const { sky, distance, place } = compare(radius);
    // A pixel of a page of 1080 lines covers 7e-4 radians.
    expect(sky).toBeLessThan(1.5e-4);
    expect(distance).toBeLessThan(1e-3);
    expect(place).toBeLessThan(6e-4);
  });

  it('put the edge of the shadow where the formula of Synge does', () => {
    const paths = new LightPaths();
    for (const radius of [1.8, 3, 10, 400]) {
      paths.place(radius);
      const sine = ((3 * Math.sqrt(3)) / 2 / radius) * Math.sqrt(1 - 1 / radius);
      expect(Math.sin(paths.edge)).toBeCloseTo(sine, 9);
      expect(paths.skyAngle(paths.edge - 1e-4)).toBeNull();
      expect(paths.skyAngle(paths.edge + 1e-4)).not.toBeNull();
    }
  });
});
