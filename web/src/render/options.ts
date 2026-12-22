import {
  SETTINGS,
  initialQuality,
  isQuality,
  type ComputerHints,
  type Quality,
  type QualityChoice,
} from './quality';

export type Backend = 'webgpu' | 'webgl';

export interface BenchmarkOptions {
  /** Measured time in seconds, after the warm-up. */
  readonly duration: number;
  readonly warmup: number;
}

/** Everything that defines how a scene runs. It can be written in the page address. */
export interface RunOptions {
  readonly quality: Quality;
  readonly backend: Backend;
  /** The application may choose a lower level when this one is too slow. */
  readonly automatic: boolean;
  /** Internal resolution on each axis, relative to the screen. */
  readonly resolutionScale: number;
  /** The resolution follows the time of the frames. */
  readonly adaptive: boolean;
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

/** `saved` is the choice of the user, and applies when the address does not have another one. */
export function parseRunOptions(
  parameters: URLSearchParams,
  saved: QualityChoice = 'auto',
  computer: ComputerHints = {},
): RunOptions {
  const written = parameters.get('quality');
  const choice = isQuality(written) ? written : saved;
  const quality = choice === 'auto' ? initialQuality(computer) : choice;
  const benchmark = parameters.get('benchmark') === '1';
  return {
    quality,
    automatic: choice === 'auto',
    adaptive: !benchmark && !parameters.has('scale'),
    backend: parameters.get('backend') === 'webgl' ? 'webgl' : 'webgpu',
    resolutionScale: numberParameter(parameters, 'scale', SETTINGS[quality].resolution, 0.25, 2),
    seed: Math.trunc(numberParameter(parameters, 'seed', 1, 0, 0xffffffff)),
    overlay: parameters.get('overlay') === '1',
    benchmark: benchmark
      ? {
          duration: numberParameter(parameters, 'duration', 15, 1, 600),
          warmup: numberParameter(parameters, 'warmup', 3, 0, 60),
        }
      : null,
    parameters,
  };
}

/** The same options with another choice of quality, also when the address had one. */
export const withQuality = (
  options: RunOptions,
  choice: QualityChoice,
  computer: ComputerHints = {},
): RunOptions => {
  const parameters = new URLSearchParams(options.parameters);
  parameters.delete('quality');
  return { ...parseRunOptions(parameters, choice, computer), overlay: options.overlay };
};
