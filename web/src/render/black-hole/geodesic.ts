/**
 * Direct integration of light paths around a black hole that does not rotate. It is slow and
 * accurate: it fills the tables used by the shader and serves as a reference to check them.
 *
 * Lengths use the Schwarzschild radius as unit. A path stays in a plane, where `u = 1 / r` as a
 * function of the angle `phi` satisfies `u'' = 3 u² / 2 - u`, with the conserved quantity
 * `e² = u'² + u² (1 - u)`, the inverse square of the impact parameter.
 *
 * This file has no imports, so that tools can load it directly in Node.js.
 */

/** Value of e² that separates light that escapes from light that is captured. */
export const CRITICAL_E_SQUARED = 4 / 27;

/** Impact parameter of the edge of the shadow, in Schwarzschild radii: 3√3 / 2. */
export const CRITICAL_IMPACT_PARAMETER = (3 * Math.sqrt(3)) / 2;

/** State of a light path. */
export interface PathState {
  /** Inverse radius. */
  u: number;
  /** Derivative of the inverse radius by the angle. */
  slope: number;
  /**
   * Time of a distant observer plus `r + ln(r - 1)`, which is the time that light takes to fall
   * straight. Times alone are infinite for a path that starts at infinity. This sum is smooth, and
   * its derivative by the angle is simply `1 / (e + slope)`.
   */
  time: number;
}

/** Advances a path by the angle `h` with the fourth-order Runge-Kutta method. */
export function stepPath(state: PathState, e: number, h: number): void {
  const { u, slope } = state;
  const force = (x: number) => 1.5 * x * x - x;
  const k1 = force(u);
  const u2 = u + 0.5 * h * slope;
  const s2 = slope + 0.5 * h * k1;
  const k2 = force(u2);
  const u3 = u + 0.5 * h * s2;
  const s3 = slope + 0.5 * h * k2;
  const k3 = force(u3);
  const u4 = u + h * s3;
  const s4 = slope + h * k3;
  state.u = u + (h / 6) * (slope + 2 * s2 + 2 * s3 + s4);
  state.slope = slope + (h / 6) * (k1 + 2 * k2 + 2 * k3 + force(u4));
  state.time += (h / 6) * (1 / (e + slope) + 2 / (e + s2) + 2 / (e + s3) + 1 / (e + s4));
}

export interface TracedRay {
  /** Total angle travelled around the black hole, or null when the light is captured. */
  readonly escapeAngle: number | null;
  /** Inverse radius at each requested angle that the light reaches. */
  readonly crossings: readonly number[];
}

/**
 * Follows a ray backwards from a camera at rest.
 *
 * @param radius Distance of the camera.
 * @param angle Angle between the ray and the direction away from the black hole, as measured by
 *   the camera.
 * @param firstCrossing First angle around the black hole where `u` is recorded. It is recorded
 *   again after every half turn, as happens in the plane of the disk.
 */
export function traceRay(
  radius: number,
  angle: number,
  firstCrossing: number,
  h = 1e-4,
): TracedRay {
  const u0 = 1 / radius;
  const state = { u: u0, slope: (-u0 * Math.sqrt(1 - u0)) / Math.tan(angle), time: 0 };
  const crossings: number[] = [];
  let next = firstCrossing;
  let phi = 0;
  while (phi < 60) {
    const before = state.u;
    const slope = state.slope;
    stepPath(state, 1, h); // The time is not used here.
    if (state.u <= 0) return { escapeAngle: phi + before / -slope, crossings };
    while (next <= phi + h) {
      crossings.push(before + (state.u - before) * ((next - phi) / h));
      next += Math.PI;
    }
    phi += h;
    if (state.u >= 1) return { escapeAngle: null, crossings };
  }
  return { escapeAngle: null, crossings };
}
