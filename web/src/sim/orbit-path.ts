import { GRAVITY } from './core';
import type { BodyReading } from './diagnostics';
import type { Triple } from './messages';
import { findAnomaly, findEllipse, pointOnEllipse } from './orbit';

/**
 * What is needed to draw an orbit, relative to the parent. The ellipse comes from the position and
 * velocity of one state. The moment on screen can be a little earlier, at `shown`.
 */
export interface OrbitState {
  readonly position: Triple;
  readonly velocity: Triple;
  /** G times the mass of everything that takes part. */
  readonly mu: number;
  readonly shown: Triple;
}

const AXES = [0, 1, 2] as const;

/**
 * Orbit of the center of mass of a body with everything that orbits it. `parents` has the index of
 * the parent of each body and `positions` their places at the moment on screen. `read` gives a body in
 * the newest state.
 */
export function describeGroup(
  read: (index: number) => BodyReading,
  parents: ArrayLike<number>,
  positions: ArrayLike<number>,
  index: number,
): OrbitState {
  const parentIndex = parents[index] ?? 0;
  const parent = read(parentIndex);
  const members: { i: number; body: BodyReading }[] = [];
  let total = 0;
  for (let i = 0; i < parents.length; i += 1) {
    if (i !== index && parents[i] !== index) continue;
    const body = read(i);
    members.push({ i, body });
    total += body.mass;
  }
  const average = (value: (member: (typeof members)[number], axis: 0 | 1 | 2) => number) =>
    AXES.map(
      (axis) =>
        members.reduce((sum, member) => sum + member.body.mass * value(member, axis), 0) / total,
    ) as unknown as Triple;
  return {
    position: average(({ body }, k) => body.position[k] - parent.position[k]),
    velocity: average(({ body }, k) => body.velocity[k] - parent.velocity[k]),
    mu: GRAVITY * (total + parent.mass),
    shown: average(
      ({ i }, k) => (positions[3 * i + k] ?? 0) - (positions[3 * parentIndex + k] ?? 0),
    ),
  };
}

/** Eccentricity of the orbit: more than one if the body does not come back. */
export function eccentricityOf({ position, velocity, mu }: OrbitState): number {
  const [x, y, z] = position;
  const [vx, vy, vz] = velocity;
  const energy = (vx * vx + vy * vy + vz * vz) / 2 - mu / Math.hypot(x, y, z);
  const turning = Math.hypot(y * vz - z * vy, z * vx - x * vz, x * vy - y * vx);
  return Math.sqrt(Math.max(1 + (2 * energy * turning ** 2) / mu ** 2, 0));
}

const point = new Float64Array(3);

/** Reused for every orbit, because lists that grow in each frame would leave a lot of garbage. */
let turns = new Float64Array(0);

/**
 * Visits the points of an orbit, relative to the parent, from the opposite side of the body and
 * around to the same place. They are closer together near the body, so that the line meets it, and
 * near `eye`, the place of the camera, where straight segments would be noticed. `turn` goes from
 * minus half a turn to half a turn, in radians, with the body at zero.
 */
export function traceOrbit(
  { position, velocity, mu, shown }: OrbitState,
  segments: number,
  visit: (x: number, y: number, z: number, turn: number) => void,
  eye: Triple | null = null,
): void {
  const ellipse = findEllipse(position, velocity, mu);
  if (!ellipse) return;
  const anomaly = findAnomaly(ellipse, shown);
  const near = eye ? findAnomaly(ellipse, eye) - anomaly : 0;
  const count = (eye ? 4 : 2) * segments + 1;
  if (turns.length !== count) turns = new Float64Array(count);
  for (let i = -segments; i <= segments; i += 1) {
    const turn = Math.PI * Math.sign(i) * Math.abs(i / segments) ** 2.2;
    turns[i + segments] = turn;
    if (eye && i > -segments) {
      const other = near + turn;
      turns[3 * segments + i] = other - 2 * Math.PI * Math.round(other / (2 * Math.PI));
    }
  }
  if (eye) turns.sort();
  for (let i = 0; i < count; i += 1) {
    const turn = turns[i] ?? 0;
    pointOnEllipse(ellipse, anomaly + turn, point);
    visit(point[0] ?? 0, point[1] ?? 0, point[2] ?? 0, turn);
  }
}
