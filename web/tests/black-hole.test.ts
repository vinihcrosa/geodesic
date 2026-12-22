import { describe, expect, test } from 'vitest';
import {
  CRITICAL_E_SQUARED,
  CRITICAL_IMPACT_PARAMETER,
  traceRay,
} from '../src/render/black-hole/geodesic';
import {
  DEFLECTION_HEIGHT,
  DEFLECTION_WIDTH,
  closestApproach,
  computeLightTables,
} from '../src/render/black-hole/tables';

/** Angle from the direction away from the black hole, for a camera at rest and an impact parameter. */
function cameraAngle(radius: number, impactParameter: number): number {
  return Math.PI - Math.asin((impactParameter * Math.sqrt(1 - 1 / radius)) / radius);
}

describe('direct integration', () => {
  test('light is captured exactly below the critical impact parameter', () => {
    const inside = cameraAngle(20, CRITICAL_IMPACT_PARAMETER * 0.9999);
    const outside = cameraAngle(20, CRITICAL_IMPACT_PARAMETER * 1.0001);
    expect(traceRay(20, inside, 1).escapeAngle).toBeNull();
    expect(traceRay(20, outside, 1).escapeAngle).not.toBeNull();
  });

  test('weak deflection matches the formula 2 rs / b + (15π / 16) (rs / b)²', () => {
    const radius = 1e6;
    const b = 1000;
    const traced = traceRay(radius, cameraAngle(radius, b), 1).escapeAngle ?? NaN;
    const deflection = traced - (Math.PI - b / radius);
    expect(deflection).toBeCloseTo(2 / b + ((15 * Math.PI) / 16) * (1 / b) ** 2, 6);
  });
});

describe('light tables', () => {
  const tables = computeLightTables();

  test('have no invalid values', () => {
    expect(tables.deflection.every(Number.isFinite)).toBe(true);
    expect(tables.inverseRadius.every(Number.isFinite)).toBe(true);
  });

  test('deflection at the closest approach matches direct integration', () => {
    for (const column of [20, 100, 180, 240]) {
      const x = column / (DEFLECTION_WIDTH - 1) - 0.5;
      const eSquared = CRITICAL_E_SQUARED * -Math.expm1(-50 * x * x);
      const row = (DEFLECTION_HEIGHT - 1) * DEFLECTION_WIDTH;
      const stored = tables.deflection[(row + column) * 2] ?? NaN;
      // Light that starts at the closest approach, perpendicular to the radius.
      const half = traceRay(1 / closestApproach(eSquared), Math.PI / 2, 1, 2e-5).escapeAngle ?? NaN;
      expect(stored).toBeCloseTo(half - Math.PI / 2, 4);
    }
  });
});
