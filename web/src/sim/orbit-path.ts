import { GRAVITY } from './core';
import { readAny, type BodyReading } from './diagnostics';
import type { Triple } from './messages';
import { findAnomaly, findEllipse, pointOnEllipse } from './orbit';
import type { TimedState } from './timeline';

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
 * the parent of each body, the massive ones and then small ones, and `positions` their places at the moment on screen.
 */
export function describeGroup(
  state: TimedState,
  parents: ArrayLike<number>,
  positions: ArrayLike<number>,
  index: number,
): OrbitState {
  const parentIndex = parents[index] ?? 0;
  const parent = readAny(state, parentIndex);
  const members: { i: number; body: BodyReading }[] = [];
  let total = 0;
  for (let i = 0; i < parents.length; i += 1) {
    if (i !== index && parents[i] !== index) continue;
    const body = readAny(state, i);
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

const point = new Float64Array(3);

const turns: number[] = [];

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
  turns.length = 0;
  for (let i = -segments; i <= segments; i += 1) {
    const turn = Math.PI * Math.sign(i) * Math.abs(i / segments) ** 2.2;
    turns.push(turn);
    if (eye && i > -segments) {
      const other = near + turn;
      turns.push(other - 2 * Math.PI * Math.round(other / (2 * Math.PI)));
    }
  }
  if (eye) turns.sort((a, b) => a - b);
  for (const turn of turns) {
    pointOnEllipse(ellipse, anomaly + turn, point);
    visit(point[0] ?? 0, point[1] ?? 0, point[2] ?? 0, turn);
  }
}
