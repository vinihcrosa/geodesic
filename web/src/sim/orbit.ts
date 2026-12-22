type Triple = readonly [number, number, number];

function cross(a: Triple, b: Triple): [number, number, number] {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

/**
 * Points of the ellipse that a body would follow if only its parent attracted it, relative to the
 * parent, as x, y and z. The last point repeats the first one. `mu` is G times both masses.
 * Returns null when the orbit is not closed.
 */
export function ellipsePoints(
  position: Triple,
  velocity: Triple,
  mu: number,
  segments: number,
): Float32Array<ArrayBuffer> | null {
  const r = Math.hypot(...position);
  const axis = 1 / (2 / r - (velocity[0] ** 2 + velocity[1] ** 2 + velocity[2] ** 2) / mu);
  if (!(axis > 0 && Number.isFinite(axis))) return null;
  const h = cross(position, velocity);
  const size = Math.hypot(...h);
  if (size === 0) return null;
  const turn = cross(velocity, h);
  const eccentricity: Triple = [
    turn[0] / mu - position[0] / r,
    turn[1] / mu - position[1] / r,
    turn[2] / mu - position[2] / r,
  ];
  const e = Math.hypot(...eccentricity);
  // A circle has no closest point: any direction in its plane works.
  const start: Triple = e > 1e-9 ? eccentricity : position;
  const scale = axis / Math.hypot(...start);
  const major: Triple = [start[0] * scale, start[1] * scale, start[2] * scale];
  const minor = cross(h, major);
  const ratio = Math.sqrt(Math.max(1 - e * e, 0)) / size;
  const points = new Float32Array(3 * (segments + 1));
  for (let i = 0; i <= segments; i += 1) {
    const angle = ((i % segments) / segments) * 2 * Math.PI;
    const along = Math.cos(angle) - e;
    const across = Math.sin(angle) * ratio;
    points.set(
      [
        along * major[0] + across * minor[0],
        along * major[1] + across * minor[1],
        along * major[2] + across * minor[2],
      ],
      3 * i,
    );
  }
  return points;
}
