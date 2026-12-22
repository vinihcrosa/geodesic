export interface Summary {
  readonly samples: number;
  readonly mean: number;
  readonly median: number;
  readonly p95: number;
  readonly p99: number;
  readonly max: number;
}

/** Percentile by linear interpolation between the two nearest values of a sorted list. */
export function percentile(sorted: ArrayLike<number>, fraction: number): number {
  const position = (sorted.length - 1) * fraction;
  const low = Math.floor(position);
  const a = sorted[low];
  const b = sorted[Math.min(low + 1, sorted.length - 1)];
  if (a === undefined || b === undefined) return NaN;
  return a + (b - a) * (position - low);
}

/** Summary of the given values, or null when nothing was measured. */
export function summarize(values: Float64Array): Summary | null {
  if (values.length === 0) return null;
  const sorted = values.slice().sort();
  let sum = 0;
  for (const value of sorted) sum += value;
  return {
    samples: sorted.length,
    mean: sum / sorted.length,
    median: percentile(sorted, 0.5),
    p95: percentile(sorted, 0.95),
    p99: percentile(sorted, 0.99),
    max: percentile(sorted, 1),
  };
}
