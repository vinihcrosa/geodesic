import { GPUTimer, Vector2, WebGPURenderer } from 'three/webgpu';
import { createReport, type BenchmarkReport } from '../perf/benchmark';
import { activeBackend, describeEnvironment } from '../perf/environment';
import { createOverlay } from '../perf/overlay';
import { PerformanceRecorder } from '../perf/recorder';
import type { SimulationClock } from '../sim/clock';
import type { Inspector } from '../sim/inspector';
import type { Backend, RunOptions } from './options';
import type { SceneDefinition, SceneToggle } from './scene';

/** Frames kept for the live overlay: about two seconds. */
const OVERLAY_FRAMES = 120;
/** Highest frame rate considered when reserving memory for a benchmark. */
const MAX_BENCHMARK_RATE = 1000;
/** A longer pause, such as a hidden tab, does not advance the scene by its real duration. */
const MAX_DELTA = 0.1;

export interface Engine {
  readonly backend: Backend;
  readonly toggles: readonly SceneToggle[];
  readonly clock: SimulationClock | null;
  readonly inspector: Inspector | null;
  setOverlay(visible: boolean): void;
  dispose(): void;
}

export interface EngineEvents {
  onReport?(report: BenchmarkReport): void;
  /** The scene found a problem but continues, or the problem ended (null). */
  onProblem?(message: string | null): void;
}

/** Creates the renderer, starts a scene and runs its frame loop. */
export async function startEngine(
  container: HTMLElement,
  definition: SceneDefinition,
  options: RunOptions,
  events: EngineEvents = {},
): Promise<Engine> {
  const renderer = new WebGPURenderer({
    antialias: false,
    powerPreference: 'high-performance',
    forceWebGL: options.backend === 'webgl',
  });
  await renderer.init();
  const environment = await describeEnvironment(renderer);
  const scene = await definition.create({
    renderer,
    options,
    showProblem: (message) => events.onProblem?.(message),
  });

  const canvas = renderer.domElement;
  container.append(canvas);
  if (scene.overlay) container.append(scene.overlay);
  const resize = () => {
    renderer.setPixelRatio(window.devicePixelRatio * options.resolutionScale);
    renderer.setSize(container.clientWidth, container.clientHeight);
    scene.resize(container.clientWidth, container.clientHeight);
  };
  resize();
  const observer = new ResizeObserver(resize);
  observer.observe(container);

  const start = performance.now();
  let previous = start;

  // Browsers stop calling the frame loop of a hidden page. The scene continues from the same moment
  // when the page is visible again, as if no time had passed.
  let hiddenSince = document.hidden ? start : null;
  let hiddenTime = 0;
  const onVisibilityChange = () => {
    const now = performance.now();
    if (document.hidden) {
      hiddenSince ??= now;
    } else if (hiddenSince !== null) {
      hiddenTime += now - hiddenSince;
      hiddenSince = null;
      previous = now;
    }
  };
  document.addEventListener('visibilitychange', onVisibilityChange);

  const renderFrame = (now: number, pathProgress: number | null) => {
    if (hiddenSince !== null) return;
    const delta = Math.min(Math.max((now - previous) / 1000, 0), MAX_DELTA);
    previous = now;
    scene.render({ time: (now - start - hiddenTime) / 1000, delta, pathProgress });
  };

  /** Loop used without measurements. It contains no instrumentation. */
  const plainLoop = () => {
    renderFrame(performance.now(), null);
  };

  /** Loop used by the overlay and by benchmarks. */
  const createMeasuredLoop = (
    recorder: PerformanceRecorder,
    pathProgress: (now: number) => number | null,
  ) => {
    const timer = new GPUTimer(renderer);
    let lastFrame: number | null = null;
    return (now: number) => {
      const begin = performance.now();
      if (lastFrame !== null) recorder.frame.add(now - lastFrame);
      lastFrame = now;
      timer.begin();
      renderFrame(begin, pathProgress(now));
      void timer.end().then((result) => {
        if (result && result.delta > 0) recorder.gpu.add(result.delta);
      });
      const physics = scene.takePhysicsTime?.() ?? null;
      if (physics !== null) recorder.physics.add(physics);
      recorder.mainThread.add(performance.now() - begin);
    };
  };

  let removeOverlay: (() => void) | null = null;
  const setOverlay = (visible: boolean) => {
    if (visible === (removeOverlay !== null) || options.benchmark) return;
    if (visible) {
      const recorder = new PerformanceRecorder(OVERLAY_FRAMES);
      removeOverlay = createOverlay(container, recorder, scene.bodyCount);
      void renderer.setAnimationLoop(createMeasuredLoop(recorder, () => null));
    } else {
      removeOverlay?.();
      removeOverlay = null;
      void renderer.setAnimationLoop(plainLoop);
    }
  };

  const runBenchmark = ({ duration, warmup }: NonNullable<RunOptions['benchmark']>) => {
    const recorder = new PerformanceRecorder(Math.ceil(duration * MAX_BENCHMARK_RATE));
    let begin: number | null = null;
    let measuring = false;
    const loop = createMeasuredLoop(recorder, (now) =>
      begin === null ? 0 : Math.min(Math.max((now - begin) / 1000 - warmup, 0) / duration, 1),
    );
    void renderer.setAnimationLoop((now: number) => {
      begin ??= now;
      const elapsed = (now - begin) / 1000 - warmup;
      if (!measuring && elapsed >= 0) {
        measuring = true;
        recorder.clear();
      }
      if (elapsed < duration) {
        loop(now);
        return;
      }
      const size = renderer.getDrawingBufferSize(new Vector2());
      const report = createReport({
        scene: definition.id,
        environment,
        options,
        renderSize: [size.x, size.y],
        bodies: scene.bodyCount,
        recorder,
        details: scene.details?.() ?? {},
      });
      void renderer.setAnimationLoop(plainLoop);
      events.onReport?.(report);
    });
  };

  if (options.benchmark) {
    runBenchmark(options.benchmark);
  } else {
    void renderer.setAnimationLoop(plainLoop);
    setOverlay(options.overlay);
  }

  return {
    backend: activeBackend(renderer),
    toggles: scene.toggles ?? [],
    clock: scene.clock ?? null,
    inspector: scene.inspector ?? null,
    setOverlay,
    dispose() {
      void renderer.setAnimationLoop(null);
      observer.disconnect();
      document.removeEventListener('visibilitychange', onVisibilityChange);
      removeOverlay?.();
      scene.dispose();
      void renderer.dispose();
      canvas.remove();
      scene.overlay?.remove();
    },
  };
}
