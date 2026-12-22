import type { WebGPURenderer } from 'three/webgpu';
import type { SimulationClock } from '../sim/clock';
import type { Inspector } from '../sim/inspector';
import type { Explorer } from '../universe/explorer';
import type { ScaleMode } from '../universe/scale';
import type { RunOptions } from './options';

export interface SceneContext {
  readonly renderer: WebGPURenderer;
  readonly options: RunOptions;
  /** What `suspend` or `replace` gave, or null in a normal start. */
  readonly previous: unknown;
  /** Tells the user about a problem while the scene continues, or removes the message. */
  readonly showProblem: (message: string | null) => void;
  /**
   * Creates the scene again with something else as `previous`, and releases this one with everything
   * that its `suspend` returns.
   */
  readonly replace: (previous: unknown) => Promise<void>;
}

export interface FrameInfo {
  /** Seconds since the scene started. */
  readonly time: number;
  /** Seconds since the previous frame. */
  readonly delta: number;
  /** Position in the fixed camera path, from 0 to 1, or null when the user has control. */
  readonly pathProgress: number | null;
}

/** An option that the user can change while the scene runs. */
export interface SceneToggle {
  readonly label: string;
  readonly on: boolean;
  set(on: boolean): void;
}

/** Choice between enlarged and real sizes. */
export interface ScaleControl {
  readonly mode: ScaleMode;
  set(mode: ScaleMode): void;
}

/** A running scene. The engine calls it once per frame. */
export interface SceneInstance {
  readonly bodyCount: number;
  readonly toggles?: readonly SceneToggle[];
  /** Present in scenes whose time the user can control. */
  readonly clock?: SimulationClock;
  /** Present in scenes that show the data of their bodies. */
  readonly inspector?: Inspector;
  /** Present in scenes that can enlarge their bodies. */
  readonly scale?: ScaleControl;
  /** Present in the scene that the user explores by travelling between bodies. */
  readonly explorer?: Explorer;
  /** True while the camera goes to another place by itself. */
  readonly travelling?: boolean;
  /** Page element placed over the image, for example for labels. */
  readonly overlay?: HTMLElement;
  resize(width: number, height: number): void;
  render(frame: FrameInfo): void;
  /** Physics time of the newest state, in milliseconds. Returns null when there is none to report. */
  takePhysicsTime?(): number | null;
  /** Extra values for the benchmark report. */
  details?(): Record<string, unknown>;
  /**
   * Releases what belongs to the graphics card, after it was lost, and returns what a new instance
   * needs to continue. Without this function, the scene starts from the beginning.
   */
  suspend?(): { dispose(): void };
  dispose(): void;
}

export interface SceneDefinition {
  readonly id: string;
  create(context: SceneContext): Promise<SceneInstance>;
}
