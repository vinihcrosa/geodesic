import { SURFACES, type AsteroidData } from '../sim/belt';

/** Asteroids of the guided path, after the first one. */
const HOPS = 5;
/** Smaller asteroids are not in the path, in km. */
const SMALLEST = 25;
/** Shortest and longest distance between two asteroids of the path, in AU. */
const NEAREST = 0.02;
const FARTHEST = 0.6;

const apart = (positions: ArrayLike<number>, a: number, b: number) =>
  Math.hypot(
    (positions[3 * a] ?? 0) - (positions[3 * b] ?? 0),
    (positions[3 * a + 1] ?? 0) - (positions[3 * b + 1] ?? 0),
    (positions[3 * a + 2] ?? 0) - (positions[3 * b + 2] ?? 0),
  );

/**
 * Asteroids for a flight that stays inside the belt: from the first one, always to a close neighbor
 * ahead, with different surfaces. The same places always give the same path.
 */
export function planTour(
  positions: ArrayLike<number>,
  data: (index: number) => AsteroidData,
  start = 0,
): readonly number[] {
  const count = positions.length / 3;
  const candidates = Array.from({ length: count }, (_, i) => i).filter(
    (i) => data(i).diameter.value >= SMALLEST,
  );
  const path = [start];
  const seen = new Set<string>(count > start ? [data(start).surface.value] : []);
  for (let hop = 0; hop < HOPS; hop += 1) {
    const last = path.at(-1) ?? start;
    const before = path.at(-2);
    let best = -1;
    let lowest = Infinity;
    for (const i of candidates) {
      if (path.includes(i)) continue;
      const distance = apart(positions, i, last);
      if (distance < NEAREST || distance > FARTHEST) continue;
      let cost = distance;
      // A new kind of surface is worth a longer way, and going back is not.
      if (seen.size < SURFACES.length && seen.has(data(i).surface.value)) cost *= 2.5;
      if (before !== undefined && apart(positions, i, before) < distance) cost *= 2;
      if (cost < lowest) [best, lowest] = [i, cost];
    }
    if (best < 0) break;
    path.push(best);
    seen.add(data(best).surface.value);
  }
  return path;
}

/** Mean distance from an asteroid to the closest one of the others, in AU, from some of them. */
export function meanSpacing(positions: ArrayLike<number>, samples = 250): number {
  const count = Math.floor(positions.length / 3);
  if (count < 2) return NaN;
  const step = Math.max(Math.floor(count / samples), 1);
  let sum = 0;
  let measured = 0;
  for (let i = 0; i < count; i += step) {
    let closest = Infinity;
    for (let j = 0; j < count; j += 1) {
      if (j !== i) closest = Math.min(closest, apart(positions, i, j));
    }
    sum += closest;
    measured += 1;
  }
  return sum / measured;
}
