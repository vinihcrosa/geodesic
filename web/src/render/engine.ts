import { GPUTimer, Vector2, WebGPURenderer } from 'three/webgpu';
import { createReport, type BenchmarkReport } from '../perf/benchmark';
import { activeBackend, describeEnvironment } from '../perf/environment';
import { createOverlay } from '../perf/overlay';
import { PerformanceRecorder } from '../perf/recorder';
import type { SimulationClock } from '../sim/clock';
import type { Inspector } from '../sim/inspector';
import type { Explorer } from '../universe/explorer';
import { AdaptiveResolution, type ResolutionStep } from './adaptive-resolution';
import { measureWork } from './frame-work';
import { withQuality, type Backend, type RunOptions } from './options';
import { lowerQuality, type Quality, type QualityChoice } from './quality';
import type { ScaleControl, SceneDefinition, SceneInstance, SceneToggle } from './scene';

/** Frames kept for the live overlay: about two seconds. */
const OVERLAY_FRAMES = 120;
/** Highest frame rate considered when reserving memory for a benchmark. */
const MAX_BENCHMARK_RATE = 1000;
/** A longer pause, such as a hidden tab, does not advance the scene by its real duration. */
const MAX_DELTA = 0.1;
/** The graphics card can be lost this many times in a minute before giving up. */
const MAX_LOSSES = 3;
/** The driver needs a moment after a loss, in milliseconds. */
const RESTART_DELAY = 300;

declare global {
  interface Window {
    /** A tool that creates this list before the start receives every frame, see `FrameLog`. */
    geodesicFrames?: FrameLog[];
  }
}

/** For the checks: a frame, the time of the graphics card, or a decision about the resolution. */
export type FrameLog =
  | { readonly at: number; readonly interval: number; readonly script: number }
  | { readonly at: number; readonly work: number }
  | ({ readonly at: number } & ResolutionStep);

export interface Engine {
  readonly backend: Backend;
  readonly toggles: readonly SceneToggle[];
  readonly clock: SimulationClock | null;
  readonly inspector: Inspector | null;
  readonly scale: ScaleControl | null;
  readonly explorer: Explorer | null;
  /** Level in use, also when the application chose it. */
  readonly quality: Quality;
  /** Changes the level while the scene runs. */
  setQuality(choice: QualityChoice): Promise<void>;
  setOverlay(visible: boolean): void;
  dispose(): void;
}

export interface EngineEvents {
  onReport?(report: BenchmarkReport): void;
  /** The scene found a problem but continues, or the problem ended (null). */
  onProblem?(message: string | null): void;
  /** The scene was created again with the same content. Its controls may be new. */
  onRestart?(): void;
}

/**
 * Creates the renderer. Distances go from a few kilometers to the whole solar system, so depth is
 * stored reversed in floating point, which has the same relative precision at any distance. On
 * WebGL 2 this needs an extension. Without it, a logarithmic depth is written for each pixel.
 */
async function createRenderer(backend: Backend): Promise<WebGPURenderer> {
  const renderer = new WebGPURenderer({
    antialias: false,
    powerPreference: 'high-performance',
    forceWebGL: backend === 'webgl',
    reversedDepthBuffer: true,
  });
  await renderer.init();
  if (!renderer.reversedDepthBuffer) {
    // Only known now. Three.js reads it later, when it creates the shaders.
    (renderer as { logarithmicDepthBuffer: boolean }).logarithmicDepthBuffer = true;
  }
  return renderer;
}

/** A renderer with a scene. It lives until the scene is closed or the graphics card is lost. */
interface Session {
  readonly renderer: WebGPURenderer;
  readonly scene: SceneInstance;
  /** Present when the resolution follows the time of the frames. */
  readonly resolution: AdaptiveResolution | null;
  /** Applies the size of the page and the current resolution. */
  readonly resize: () => void;
  readonly removeFromPage: () => void;
}

/**
 * Runs the frame loop of a scene, outside of the interface. When the browser loses the graphics
 * card, it creates the renderer and the scene again.
 */
export async function startEngine(
  container: HTMLElement,
  definition: SceneDefinition,
  initialOptions: RunOptions,
  events: EngineEvents = {},
): Promise<Engine> {
  let options = initialOptions;
  let session: Session | null = null;
  let disposed = false;
  const isDisposed = () => disposed; // It can change while something is awaited.
  let overlayVisible = false;
  let removeOverlay: (() => void) | null = null;
  const losses: number[] = [];

  const start = performance.now();
  let previousFrame = start;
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
      previousFrame = now;
    }
  };

  // These two live longer than a scene: what a scene leaves to the next one keeps the first, and
  // Three.js keeps renderers. Inside `createSession` they would also keep the scene in memory, and
  // through it all the scenes before it.
  const showProblem = (message: string | null) => events.onProblem?.(message);
  const watchDevice = (renderer: Session['renderer']) => {
    let lost = false;
    renderer.onDeviceLost = (info) => {
      if (lost || disposed) return;
      lost = true;
      console.warn(`${info.api} was lost: ${info.message}`);
      void recover();
    };
  };

  const createSession = async (previous: unknown): Promise<Session> => {
    const renderer = await createRenderer(options.backend);
    watchDevice(renderer);
    let scene: SceneInstance;
    try {
      scene = await definition.create({
        renderer,
        options,
        previous,
        showProblem,
        replace,
      });
    } catch (error) {
      void renderer.dispose();
      throw error;
    }
    const canvas = renderer.domElement;
    container.append(canvas);
    if (scene.overlay) container.append(scene.overlay);
    const resolution = options.adaptive ? new AdaptiveResolution() : null;
    if (resolution && window.geodesicFrames) {
      const log = window.geodesicFrames;
      resolution.onStep = (step) => log.push({ at: performance.now(), ...step });
    }
    const scale = options.resolutionScale;
    const resize = () => {
      renderer.setPixelRatio(window.devicePixelRatio * scale * (resolution?.factor ?? 1));
      renderer.setSize(container.clientWidth, container.clientHeight);
      scene.resize(container.clientWidth, container.clientHeight);
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(container);
    const stop = new AbortController();
    if (resolution) {
      const touch = () => {
        resolution.touch();
      };
      for (const type of ['pointerdown', 'pointerup', 'wheel', 'keydown', 'resize']) {
        window.addEventListener(type, touch, { signal: stop.signal, passive: true });
      }
    }
    return {
      renderer,
      scene,
      resolution,
      resize,
      removeFromPage() {
        observer.disconnect();
        stop.abort();
        canvas.remove();
        scene.overlay?.remove();
      },
    };
  };

  const recover = async () => {
    const lost = session;
    if (!lost || disposed) return;
    session = null;
    void lost.renderer.setAnimationLoop(null);
    lost.removeFromPage();
    const now = performance.now();
    losses.push(now);
    const recent = losses.filter((time) => now - time < 60_000).length;
    // The scene releases what depended on the card. It may keep the rest, such as its simulation.
    const kept = lost.scene.suspend?.() ?? null;
    if (kept === null) lost.scene.dispose();
    void lost.renderer.dispose();
    if (recent > MAX_LOSSES || options.benchmark) {
      events.onProblem?.('The graphics card stopped responding. Reload the page to continue.');
      return;
    }
    events.onProblem?.('Restarting the graphics…');
    await new Promise((resolve) => setTimeout(resolve, RESTART_DELAY));
    try {
      const next = await createSession(kept);
      session = next;
      if (isDisposed()) {
        close(next);
        return;
      }
      previousFrame = performance.now();
      startLoop();
      events.onProblem?.(null);
      events.onRestart?.();
    } catch (error) {
      console.error(error);
      events.onProblem?.('The graphics card could not be used again. Reload the page to continue.');
    }
  };

  /** Shows other content, see `SceneContext`. */
  const replace = async (previous: unknown): Promise<void> => {
    if (!session || disposed) throw new Error('The scene is changing. Try again in a moment');
    events.onProblem?.(null);
    await rebuild(session, previous);
  };

  /**
   * Creates the scene again with other options, or with other content. The last image covers the page
   * meanwhile.
   */
  const rebuild = async (current: Session, content: unknown = null): Promise<void> => {
    const { renderer, scene } = current;
    session = null;
    removeOverlay?.();
    removeOverlay = null;
    void renderer.setAnimationLoop(null);
    const cover = document.createElement('canvas');
    cover.className = 'cover';
    cover.width = renderer.domElement.width;
    cover.height = renderer.domElement.height;
    // The browser only keeps the image until the end of the task that draws it.
    renderFrame(scene, performance.now(), null);
    cover.getContext('2d')?.drawImage(renderer.domElement, 0, 0);
    container.append(cover);
    current.removeFromPage();
    const kept = scene.suspend?.() ?? null;
    if (kept === null) scene.dispose();
    void renderer.dispose();
    try {
      const next = await createSession(content ?? kept);
      session = next;
      if (content !== null) kept?.dispose();
      if (isDisposed()) {
        close(next);
        return;
      }
      previousFrame = performance.now();
      startLoop();
      events.onRestart?.();
    } catch (error) {
      console.error(error);
      events.onProblem?.('The image could not be created again. Reload the page to continue.');
      return;
    }
    // The first frames of the new scene are ready behind it.
    await new Promise((resolve) => setTimeout(resolve, 120));
    cover.classList.add('leaving');
    setTimeout(() => {
      cover.remove();
    }, 400);
  };

  /** Follows the time of the frames, and lowers the automatic level when it is not enough. */
  const adapt = (current: Session, interval: number, begin: number) => {
    const { resolution, scene } = current;
    if (!resolution) return;
    window.geodesicFrames?.push({
      at: begin,
      interval,
      script: performance.now() - begin,
    });
    if (resolution.measuring) {
      measureWork(current.renderer, begin, (milliseconds) => {
        resolution.addWork(milliseconds);
        window.geodesicFrames?.push({ at: performance.now(), work: milliseconds });
      });
    }
    if (scene.travelling) resolution.touch();
    if (resolution.add(interval)) current.resize();
    if (!resolution.tooSlow || !options.automatic || !scene.suspend) return;
    const lower = lowerQuality(options.quality);
    if (!lower) return;
    options = { ...withQuality(options, lower), automatic: true };
    void rebuild(current);
  };

  const close = ({ renderer, scene, removeFromPage }: Session) => {
    void renderer.setAnimationLoop(null);
    removeFromPage();
    scene.dispose();
    void renderer.dispose();
  };

  const renderFrame = (scene: SceneInstance, now: number, pathProgress: number | null) => {
    if (hiddenSince !== null) return;
    const delta = Math.min(Math.max((now - previousFrame) / 1000, 0), MAX_DELTA);
    previousFrame = now;
    scene.render({ time: (now - start - hiddenTime) / 1000, delta, pathProgress });
  };

  /** Loop used by the overlay and by benchmarks. */
  const createMeasuredLoop = (
    current: Session,
    recorder: PerformanceRecorder,
    pathProgress: (now: number) => number | null,
  ) => {
    const { renderer, scene } = current;
    const timer = new GPUTimer(renderer);
    let lastFrame: number | null = null;
    return (now: number) => {
      const begin = performance.now();
      const interval = lastFrame === null ? null : now - lastFrame;
      if (interval !== null) recorder.frame.add(interval);
      lastFrame = now;
      timer.begin();
      renderFrame(scene, begin, pathProgress(now));
      void timer.end().then((result) => {
        if (result && result.delta > 0) recorder.gpu.add(result.delta);
      });
      const physics = scene.takePhysicsTime?.() ?? null;
      if (physics !== null) recorder.physics.add(physics);
      recorder.mainThread.add(performance.now() - begin);
      if (interval !== null) adapt(current, interval, begin);
    };
  };

  /** Starts the loop without measurements, or the one of the overlay. */
  const startLoop = () => {
    const current = session;
    removeOverlay?.();
    removeOverlay = null;
    if (!current) return;
    if (overlayVisible) {
      const recorder = new PerformanceRecorder(OVERLAY_FRAMES);
      removeOverlay = createOverlay(container, recorder, current.scene.bodyCount, () => {
        const { width, height } = current.renderer.domElement;
        return `${width} × ${height}`;
      });
      void current.renderer.setAnimationLoop(createMeasuredLoop(current, recorder, () => null));
    } else {
      // This one contains no instrumentation.
      let last: number | null = null;
      void current.renderer.setAnimationLoop((now: number) => {
        const begin = performance.now();
        renderFrame(current.scene, begin, null);
        if (last !== null) adapt(current, now - last, begin);
        last = now;
      });
    }
  };

  const runBenchmark = async (
    current: Session,
    { duration, warmup }: NonNullable<RunOptions['benchmark']>,
  ) => {
    const { renderer, scene } = current;
    const environment = await describeEnvironment(renderer);
    const recorder = new PerformanceRecorder(Math.ceil(duration * MAX_BENCHMARK_RATE));
    let begin: number | null = null;
    let measuring = false;
    const loop = createMeasuredLoop(current, recorder, (now) =>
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
      startLoop();
      events.onReport?.(report);
    });
  };

  const first = await createSession(null);
  session = first;
  document.addEventListener('visibilitychange', onVisibilityChange);
  if (options.benchmark) {
    await runBenchmark(first, options.benchmark);
  } else {
    overlayVisible = options.overlay;
    startLoop();
  }

  return {
    get backend() {
      return session ? activeBackend(session.renderer) : options.backend;
    },
    get toggles() {
      return session?.scene.toggles ?? [];
    },
    get clock() {
      return session?.scene.clock ?? null;
    },
    get inspector() {
      return session?.scene.inspector ?? null;
    },
    get scale() {
      return session?.scene.scale ?? null;
    },
    get explorer() {
      return session?.scene.explorer ?? null;
    },
    get quality() {
      return options.quality;
    },
    async setQuality(choice) {
      if (options.benchmark || disposed) return;
      const next = withQuality(options, choice, navigator);
      const same = next.quality === options.quality && next.adaptive === options.adaptive;
      options = next;
      if (session && !same) await rebuild(session);
    },
    setOverlay(visible) {
      if (visible === overlayVisible || options.benchmark) return;
      overlayVisible = visible;
      startLoop();
    },
    dispose() {
      disposed = true;
      document.removeEventListener('visibilitychange', onVisibilityChange);
      removeOverlay?.();
      if (session) close(session);
      session = null;
    },
  };
}
