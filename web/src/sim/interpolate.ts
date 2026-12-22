import { GRAVITY } from './core';
import type { BodyGroup } from './messages';
import type { TimedState, TimelineView } from './timeline';

/** Largest turn between two states, in radians, for which the curve below follows an orbit. */
const LARGEST_TURN = 1.4;

const places = new WeakMap<BodyGroup, { from: BodyGroup; indices: Int32Array }>();

/** Place of each body of a list in an earlier one, or -1. An impact changes the list. */
function placesBefore(from: BodyGroup, to: BodyGroup): Int32Array {
  const known = places.get(to);
  if (known?.from === from) return known.indices;
  const before = new Map(Array.from(from.ids, (id, i) => [id, i]));
  const indices = Int32Array.from(to.ids, (id) => before.get(id) ?? -1);
  places.set(to, { from, indices });
  return indices;
}

/**
 * Positions of a kind of body at the moment on screen, as x, y and z of each one. They are in the
 * same order as in the list of bodies. Returns the number of bodies.
 *
 * The path between two states is a cubic curve that uses their velocities. A moon can turn so
 * much between two states, at high speed, that the curve would leave its orbit. It then moves in
 * a straight line. A body that did not exist in the first state comes from where its velocity says.
 */
export function interpolatePositions(
  view: TimelineView,
  kind: 'massive' | 'small',
  target: Float64Array,
): number {
  const { from, to, fraction: u } = view;
  const { count } = to.bodies[kind];
  const start = kind === 'massive' ? 0 : 6 * to.bodies.massive.count;
  const a = from.values;
  const b = to.values;
  if (from === to || u >= 1) {
    for (let i = 0; i < count; i += 1) {
      target[3 * i] = b[start + i] ?? 0;
      target[3 * i + 1] = b[start + count + i] ?? 0;
      target[3 * i + 2] = b[start + 2 * count + i] ?? 0;
    }
    return count;
  }
  const days = to.time - from.time;
  const old = from.bodies[kind].count;
  const oldStart = kind === 'massive' ? 0 : 6 * from.bodies.massive.count;
  const same = from.bodies === to.bodies;
  const indices = same ? null : placesBefore(from.bodies[kind], to.bodies[kind]);
  const w = u * (1 - u);
  for (let i = 0; i < count; i += 1) {
    const ix = start + i;
    const iy = ix + count;
    const iz = iy + count;
    const ivx = iz + count;
    const ivy = ivx + count;
    const ivz = ivy + count;
    const place = indices ? (indices[i] ?? -1) : i;
    if (place < 0) {
      const left = days * (1 - u);
      target[3 * i] = (b[ix] ?? 0) - left * (b[ivx] ?? 0);
      target[3 * i + 1] = (b[iy] ?? 0) - left * (b[ivy] ?? 0);
      target[3 * i + 2] = (b[iz] ?? 0) - left * (b[ivz] ?? 0);
      continue;
    }
    const jx = oldStart + place;
    const x0 = a[jx] ?? 0;
    const y0 = a[jx + old] ?? 0;
    const z0 = a[jx + 2 * old] ?? 0;
    const dx = (b[ix] ?? 0) - x0;
    const dy = (b[iy] ?? 0) - y0;
    const dz = (b[iz] ?? 0) - z0;
    // Difference between the straight line and the motion with the velocity of each end.
    const px = days * (a[jx + 3 * old] ?? 0) - dx;
    const py = days * (a[jx + 4 * old] ?? 0) - dy;
    const pz = days * (a[jx + 5 * old] ?? 0) - dz;
    const qx = dx - days * (b[ivx] ?? 0);
    const qy = dy - days * (b[ivy] ?? 0);
    const qz = dz - days * (b[ivz] ?? 0);
    let curve = w;
    if (kind === 'massive') {
      if (days * angularSpeed(to, i) > LARGEST_TURN) curve = 0;
    } else {
      // The same limit, for many bodies: in a small turn, both differences are almost equal.
      const difference = (px - qx) ** 2 + (py - qy) ** 2 + (pz - qz) ** 2;
      const sum = (px + qx) ** 2 + (py + qy) ** 2 + (pz + qz) ** 2;
      if (16 * difference > sum) curve = 0;
    }
    target[3 * i] = x0 + u * dx + curve * ((1 - u) * px + u * qx);
    target[3 * i + 1] = y0 + u * dy + curve * ((1 - u) * py + u * qy);
    target[3 * i + 2] = z0 + u * dz + curve * ((1 - u) * pz + u * qz);
  }
  return count;
}

/** Highest angular speed of a massive body around any other one, in radians per day. */
export function angularSpeed(state: TimedState, index: number): number {
  const { values } = state;
  const { count, mass } = state.bodies.massive;
  let largest = 0;
  for (let j = 0; j < count; j += 1) {
    if (j === index) continue;
    const dx = (values[j] ?? 0) - (values[index] ?? 0);
    const dy = (values[count + j] ?? 0) - (values[count + index] ?? 0);
    const dz = (values[2 * count + j] ?? 0) - (values[2 * count + index] ?? 0);
    const r2 = dx * dx + dy * dy + dz * dz;
    largest = Math.max(largest, ((mass[index] ?? 0) + (mass[j] ?? 0)) / (r2 * Math.sqrt(r2)));
  }
  return Math.sqrt(GRAVITY * largest);
}
