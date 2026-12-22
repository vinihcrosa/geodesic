import type { RunOptions } from '../render/options';
import type { Environment } from './environment';
import type { PerformanceRecorder } from './recorder';
import type { Summary } from './statistics';

/** Result of one benchmark run. Times are in milliseconds; null means "not available". */
export interface BenchmarkReport {
  readonly schema: 1;
  readonly scene: string;
  readonly date: string;
  readonly environment: Environment;
  readonly settings: {
    readonly quality: string;
    readonly seed: number;
    readonly duration: number;
    readonly warmup: number;
    readonly windowSize: readonly [width: number, height: number];
    readonly renderSize: readonly [width: number, height: number];
    readonly resolutionScale: number;
    readonly parameters: Record<string, string>;
  };
  readonly bodies: number;
  readonly framesPerSecond: number;
  readonly frameTime: Summary | null;
  readonly mainThreadTime: Summary | null;
  readonly gpuTime: Summary | null;
  readonly physicsTime: Summary | null;
  readonly details: Record<string, unknown>;
}

export function createReport(input: {
  scene: string;
  environment: Environment;
  options: RunOptions;
  renderSize: readonly [number, number];
  bodies: number;
  recorder: PerformanceRecorder;
  details: Record<string, unknown>;
}): BenchmarkReport {
  const { options, recorder } = input;
  const frameTime = recorder.frame.summary();
  return {
    schema: 1,
    scene: input.scene,
    date: new Date().toISOString(),
    environment: input.environment,
    settings: {
      quality: options.quality,
      seed: options.seed,
      duration: options.benchmark?.duration ?? 0,
      warmup: options.benchmark?.warmup ?? 0,
      windowSize: [window.innerWidth, window.innerHeight],
      renderSize: input.renderSize,
      resolutionScale: options.resolutionScale,
      parameters: Object.fromEntries(options.parameters),
    },
    bodies: input.bodies,
    framesPerSecond: frameTime ? 1000 / frameTime.mean : 0,
    frameTime,
    mainThreadTime: recorder.mainThread.summary(),
    gpuTime: recorder.gpu.summary(),
    physicsTime: recorder.physics.summary(),
    details: input.details,
  };
}

export function downloadReport(report: BenchmarkReport): void {
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' }),
  );
  const link = document.createElement('a');
  link.href = url;
  link.download = `geodesic-${report.scene}-${report.date.replaceAll(':', '-')}.json`;
  link.click();
  URL.revokeObjectURL(url);
}
