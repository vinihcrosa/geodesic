import type { Triple } from './messages';

function cross(a: Triple, b: Triple): [number, number, number] {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

function dot(a: Triple, b: Triple): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

/** The ellipse that a body would follow if only its parent attracted it. */
export interface Ellipse {
  /** From the center to the closest point to the parent. */
  readonly major: Triple;
  /** From the center to the side, in the direction of motion. */
  readonly minor: Triple;
  readonly eccentricity: number;
}

/**
 * Ellipse of a body with the given position and velocity relative to its parent. `mu` is G times
 * both masses. Returns null when the orbit is not closed.
 */
export function findEllipse(position: Triple, velocity: Triple, mu: number): Ellipse | null {
  const r = Math.hypot(...position);
  const axis = 1 / (2 / r - dot(velocity, velocity) / mu);
  if (!(axis > 0 && Number.isFinite(axis))) return null;
  const h = cross(position, velocity);
  const size = Math.hypot(...h);
  if (size === 0) return null;
  const turn = cross(velocity, h);
  const direction: Triple = [
    turn[0] / mu - position[0] / r,
    turn[1] / mu - position[1] / r,
    turn[2] / mu - position[2] / r,
  ];
  const eccentricity = Math.hypot(...direction);
  // A circle has no closest point: any direction in its plane works.
  const start = eccentricity > 1e-9 ? direction : position;
  const scale = axis / Math.hypot(...start);
  const major: Triple = [start[0] * scale, start[1] * scale, start[2] * scale];
  const side = cross(h, major);
  const width = Math.sqrt(Math.max(1 - eccentricity ** 2, 0)) / size;
  const minor: Triple = [side[0] * width, side[1] * width, side[2] * width];
  return { major, minor, eccentricity };
}

/**
 * Semi-major axis, eccentricity, inclination, longitude of the ascending node, argument of the
 * pericenter and mean anomaly, in radians and AU.
 */
export type OrbitElements = readonly [number, number, number, number, number, number];

/** Position and velocity relative to the parent, the opposite of `findEllipse`. */
export function stateOnOrbit(
  [axis, eccentricity, inclination, node, pericenter, mean]: OrbitElements,
  mu: number,
): { position: Triple; velocity: Triple } {
  // Newton's method for Kepler's equation.
  let anomaly = mean + eccentricity * Math.sin(mean);
  for (let i = 0; i < 20; i += 1) {
    const error = anomaly - eccentricity * Math.sin(anomaly) - mean;
    anomaly -= error / (1 - eccentricity * Math.cos(anomaly));
  }
  const [cw, sw] = [Math.cos(pericenter), Math.sin(pericenter)];
  const [cn, sn] = [Math.cos(node), Math.sin(node)];
  const [ci, si] = [Math.cos(inclination), Math.sin(inclination)];
  const major: Triple = [cw * cn - sw * sn * ci, cw * sn + sw * cn * ci, sw * si];
  const minor: Triple = [-sw * cn - cw * sn * ci, -sw * sn + cw * cn * ci, cw * si];
  const width = Math.sqrt(1 - eccentricity ** 2);
  const [c, s] = [Math.cos(anomaly), Math.sin(anomaly)];
  const rate = Math.sqrt(mu / axis) / (1 - eccentricity * c);
  const along = (a: number, b: number) =>
    major.map((v, k) => a * v + b * (minor[k] ?? 0)) as unknown as Triple;
  return {
    position: along(axis * (c - eccentricity), axis * width * s),
    velocity: along(-rate * s, rate * width * c),
  };
}

/** Eccentric anomaly of a position on the ellipse, in radians. */
export function findAnomaly({ major, minor, eccentricity }: Ellipse, position: Triple): number {
  return Math.atan2(
    dot(position, minor) / dot(minor, minor),
    dot(position, major) / dot(major, major) + eccentricity,
  );
}

/** Writes in `target` the point with the given eccentric anomaly, relative to the parent. */
export function pointOnEllipse(
  { major, minor, eccentricity }: Ellipse,
  anomaly: number,
  target: Float64Array | Float32Array,
  offset = 0,
): void {
  const along = Math.cos(anomaly) - eccentricity;
  const across = Math.sin(anomaly);
  for (let k = 0; k < 3; k += 1) {
    target[offset + k] = along * (major[k] ?? 0) + across * (minor[k] ?? 0);
  }
}

/** Points of a whole ellipse, as x, y and z. The last point repeats the first one. */
export function ellipsePoints(ellipse: Ellipse, segments: number): Float32Array<ArrayBuffer> {
  const points = new Float32Array(3 * (segments + 1));
  for (let i = 0; i <= segments; i += 1) {
    pointOnEllipse(ellipse, ((i % segments) / segments) * 2 * Math.PI, points, 3 * i);
  }
  return points;
}
