import type { Triple } from './messages';
import type { TimedState } from './timeline';

export type BodyKind = 'massive' | 'small';

/** Everything the core knows about a body, without any change in the numbers. */
export interface BodyReading {
  readonly id: number;
  readonly kind: BodyKind;
  /** Simulated time in days. */
  readonly time: number;
  /** In solar masses. */
  readonly mass: number;
  /** In AU. */
  readonly radius: number;
  /** In AU, from the center of mass of the initial system. */
  readonly position: Triple;
  /** In AU per day. */
  readonly velocity: Triple;
}

/** Finds the place of a body in the arrays of a state, or null when it does not exist. */
export function locateBody(
  state: TimedState,
  id: number,
): { kind: BodyKind; index: number } | null {
  for (const kind of ['massive', 'small'] as const) {
    const index = state.bodies[kind].ids.indexOf(id);
    if (index >= 0) return { kind, index };
  }
  return null;
}

export function readBody(state: TimedState, kind: BodyKind, index: number): BodyReading {
  const { massive } = state.bodies;
  const { count, ids, mass, radius } = state.bodies[kind];
  const start = (kind === 'massive' ? 0 : 6 * massive.count) + index;
  const value = (field: number) => state.values[start + field * count] ?? NaN;
  return {
    id: ids[index] ?? -1,
    kind,
    time: state.time,
    mass: mass[index] ?? NaN,
    radius: radius[index] ?? NaN,
    position: [value(0), value(1), value(2)],
    velocity: [value(3), value(4), value(5)],
  };
}

/** A body by its place in the list of the massive ones followed by the small ones. */
export function readAny(state: TimedState, index: number): BodyReading {
  const { count } = state.bodies.massive;
  return index < count
    ? readBody(state, 'massive', index)
    : readBody(state, 'small', index - count);
}

/**
 * The massive body that a body orbits: the one with the strongest tide on it among the heavier
 * ones. The Moon is attracted more by the Sun than by the Earth, but the tide of the Earth is
 * stronger. Returns its index, or -1.
 */
export function findParent(state: TimedState, body: BodyReading): number {
  const { count, ids, mass } = state.bodies.massive;
  const { values } = state;
  let parent = -1;
  let strongest = 0;
  for (let i = 0; i < count; i += 1) {
    const m = mass[i] ?? 0;
    if (ids[i] === body.id || m <= body.mass) continue;
    const distance = Math.hypot(
      (values[i] ?? 0) - body.position[0],
      (values[count + i] ?? 0) - body.position[1],
      (values[2 * count + i] ?? 0) - body.position[2],
    );
    const tide = m / distance ** 3;
    if (tide > strongest) {
      strongest = tide;
      parent = i;
    }
  }
  return parent;
}

/** Relative changes of the quantities that gravity conserves, since the start. */
export interface Conservation {
  readonly energy: number;
  /** Compared with the sum of the momentum of each body, because the total is close to zero. */
  readonly momentum: number;
  readonly angularMomentum: number;
}

function difference(a: Triple, b: Triple): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

/** Follows the conserved quantities. A change made by the user is a new start. */
export class ConservationTracker {
  private start: TimedState | null = null;
  private momentumScale = 1;

  measure(state: TimedState): Conservation {
    if (this.start?.bodies !== state.bodies) {
      const { count, mass } = state.bodies.massive;
      this.start = state;
      this.momentumScale = 0;
      for (let i = 0; i < count; i += 1) {
        const speed = Math.hypot(...readBody(state, 'massive', i).velocity);
        this.momentumScale += (mass[i] ?? 0) * speed;
      }
    }
    const { energy, momentum, angularMomentum } = this.start;
    const ratio = (change: number, size: number) => (size > 0 ? change / size : 0);
    return {
      energy: ratio(state.energy - energy, Math.abs(energy)),
      momentum: ratio(difference(state.momentum, momentum), this.momentumScale),
      angularMomentum: ratio(
        difference(state.angularMomentum, angularMomentum),
        Math.hypot(...angularMomentum),
      ),
    };
  }
}
