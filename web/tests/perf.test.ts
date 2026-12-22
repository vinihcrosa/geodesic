import { describe, expect, test } from 'vitest';
import { PerformanceRecorder, Series } from '../src/perf/recorder';
import { percentile, summarize } from '../src/perf/statistics';
import { parseRunOptions } from '../src/render/options';

describe('statistics', () => {
  test('percentiles interpolate between values', () => {
    expect(percentile([10, 20, 30, 40, 50], 0.5)).toBe(30);
    expect(percentile([10, 20], 0.95)).toBeCloseTo(19.5);
    expect(percentile([7], 0.99)).toBe(7);
  });

  test('sorts numerically and keeps the input unchanged', () => {
    const values = new Float64Array([100, 9, 20]);
    expect(summarize(values)).toMatchObject({ median: 20, max: 100, mean: 43, samples: 3 });
    expect([...values]).toEqual([100, 9, 20]);
  });
});

describe('recorder', () => {
  test('a measurement that never happened is unavailable, not zero', () => {
    expect(new PerformanceRecorder(10).gpu.summary()).toBeNull();
  });

  test('keeps only the newest values', () => {
    const series = new Series(3);
    for (const value of [1000, 1, 2, 3]) series.add(value);
    expect(series.summary()).toMatchObject({ samples: 3, max: 3 });
    series.clear();
    expect(series.summary()).toBeNull();
  });
});

describe('run options', () => {
  test('have safe defaults and limits', () => {
    const options = parseRunOptions(new URLSearchParams('quality=ultra&scale=99&seed=abc'));
    expect(options).toMatchObject({
      quality: 'high',
      backend: 'webgpu',
      resolutionScale: 2,
      seed: 1,
      overlay: false,
      benchmark: null,
    });
  });

  test('describe a repeatable benchmark', () => {
    const options = parseRunOptions(
      new URLSearchParams('benchmark=1&duration=5&seed=7&quality=low&backend=webgl'),
    );
    expect(options).toMatchObject({
      quality: 'low',
      resolutionScale: 0.6,
      backend: 'webgl',
      seed: 7,
      benchmark: { duration: 5, warmup: 3 },
    });
  });
});
