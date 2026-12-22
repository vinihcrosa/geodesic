export const QUALITIES = ['low', 'medium', 'high'] as const;
export type Quality = (typeof QUALITIES)[number];
export type Backend = 'webgpu' | 'webgl';

/** Internal resolution on each axis, relative to the screen. */
export const RESOLUTION_SCALE: Record<Quality, number> = { low: 0.6, medium: 0.8, high: 1 };

export interface BenchmarkOptions {
  /** Measured time in seconds, after the warm-up. */
  readonly duration: number;
  readonly warmup: number;
}

/** Everything that defines how a scene runs. It can be written in the page address. */
export interface RunOptions {
  readonly quality: Quality;
  readonly backend: Backend;
  readonly resolutionScale: number;
  readonly seed: number;
  readonly overlay: boolean;
  readonly benchmark: BenchmarkOptions | null;
  /** Options that only one scene understands. */
  readonly parameters: URLSearchParams;
}

/** Number from the page address, limited to a range, or the default when absent or invalid. */
export function numberParameter(
  parameters: URLSearchParams,
  name: string,
  fallback: number,
  min: number,
  max: number,
): number {
  const text = parameters.get(name);
  const value = text === null || text.trim() === '' ? NaN : Number(text);
  return Number.isFinite(value) ? Math.min(Math.max(value, min), max) : fallback;
}

export function parseRunOptions(parameters: URLSearchParams): RunOptions {
  const quality = QUALITIES.find((name) => name === parameters.get('quality')) ?? 'high';
  return {
    quality,
    backend: parameters.get('backend') === 'webgl' ? 'webgl' : 'webgpu',
    resolutionScale: numberParameter(parameters, 'scale', RESOLUTION_SCALE[quality], 0.25, 2),
    seed: Math.trunc(numberParameter(parameters, 'seed', 1, 0, 0xffffffff)),
    overlay: parameters.get('overlay') === '1',
    benchmark:
      parameters.get('benchmark') === '1'
        ? {
            duration: numberParameter(parameters, 'duration', 15, 1, 600),
            warmup: numberParameter(parameters, 'warmup', 3, 0, 60),
          }
        : null,
    parameters,
  };
}
