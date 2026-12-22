/** From 0 at `low` to 1 at `high`, without corners. `low` can be the larger one. */
export function smooth(low: number, high: number, value: number): number {
  const x = Math.min(Math.max((value - low) / (high - low), 0), 1);
  return x * x * (3 - 2 * x);
}
