import type { Triple } from '../sim/messages';
import type { GravityField } from './gravity';

/** Steps to the closest body, as a part of the distance to it. Much shorter than the ones on screen. */
const STEP = 0.01;
const MOST_STEPS = 20_000;

/**
 * Follows the attraction from a place until the surface of a body, in short steps and with double
 * precision. Returns the slot of the body, or -1.
 */
export function fall(field: GravityField, from: Triple): number {
  let point = from;
  for (let i = 0; i < MOST_STEPS; i += 1) {
    let closest = Infinity;
    for (let j = 0; j < field.count; j += 1) {
      const apart = Math.hypot(...point.map((v, k) => v - (field.places[4 * j + k] ?? 0)));
      if (apart <= (field.radii[j] ?? 0)) return field.slots[j] ?? -1;
      closest = Math.min(closest, apart);
    }
    const move = (start: Triple, step: number): Triple => {
      const [x, y, z] = field.sample(...start);
      const size = Math.hypot(x, y, z);
      return [x, y, z].map((v, k) => (point[k] ?? 0) + (step * v) / size) as unknown as Triple;
    };
    point = move(move(point, (STEP * closest) / 2), STEP * closest);
  }
  return -1;
}
