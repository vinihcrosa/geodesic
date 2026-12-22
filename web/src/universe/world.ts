import { airHeight } from '../render/bodies/air';
import { SimulationClient } from '../sim/client';
import { SimulationClock } from '../sim/clock';
import { findParent, readAny } from '../sim/diagnostics';
import { interpolatePositions } from '../sim/interpolate';
import {
  SOLAR_SYSTEM_EPOCH,
  describeSystem,
  solarSystem,
  visitedAsteroids,
  visitedOrbits,
  type KnownBody,
} from '../sim/systems';
import type { Triple } from '../sim/messages';
import type { TimedState } from '../sim/timeline';
import { Rotation } from './rotation';
import { Scale, withVisibleRadii, type ScaleMode } from './scale';
import { Navigator, type Viewpoint } from './navigator';

/** Frames between two searches of the body that each one orbits. */
const PARENT_REFRESH = 30;
const BODIES: readonly KnownBody[] = [...solarSystem, ...visitedAsteroids];
const DEGREE = Math.PI / 180;
/** Distance from which a body fills a good part of the view, in radii. */
const CLOSE_VIEW = 4.4;
/** Height of the view of the whole system over the planets, and its shortest distance in AU. */
const OVERVIEW_ELEVATION = 20 * DEGREE;
const OVERVIEW_DISTANCE = 7;
/** Angle between the light and the camera when it arrives at a body: some of the night is seen. */
const ARRIVAL_PHASE = 48 * DEGREE;
const ARRIVAL_ELEVATION = 11 * DEGREE;
/** The rings of Saturn are the main thing to see there: how open they are on arrival, and from where. */
const RINGS_OPEN = Math.sin(17 * DEGREE);
const RINGS_VIEW = 6.4;

/**
 * Elevation of the camera, at some azimuth, that shows the side of the rings that has light, open by
 * 17 degrees. It is the one closest to the ecliptic.
 */
export function ringElevation(pole: Triple, star: Triple, azimuth: number): number {
  const side = Math.sign(pole[0] * star[0] + pole[1] * star[1] + pole[2] * star[2]) || 1;
  // The height of the camera over the rings is a wave along the elevation.
  const flat = pole[0] * Math.cos(azimuth) + pole[1] * Math.sin(azimuth);
  const start = Math.atan2(flat, pole[2]);
  return side * Math.asin(Math.min(RINGS_OPEN / Math.hypot(flat, pole[2]), 1)) - start;
}

export interface WorldOptions {
  /** Simulated days for each second. */
  readonly speed: number;
  readonly mode: ScaleMode;
  readonly onProblem: (message: string) => void;
}

/**
 * The universe without its image: the simulation, the clock, the camera and the selection. It does
 * not depend on the graphics card, so it continues when the card is lost.
 */
export class World {
  /** The massive bodies, and then the asteroids that spacecraft visited. */
  readonly bodies: readonly KnownBody[];
  readonly clock: SimulationClock;
  readonly navigator: Navigator;
  /** Places of the bodies on screen, as x, y and z in AU. */
  readonly places: Float64Array;
  /** Visible radius of each body, in AU. */
  readonly radii: Float64Array;
  /** Index of the body that each one orbits, or -1. */
  readonly parents: Int32Array;
  /** Positions of the bodies in the simulation, as x, y and z in AU. */
  readonly positions: Float64Array;
  /** Tangents of half the angle of view, horizontal and vertical. */
  spread: readonly [number, number] = [0.65, 0.36];
  readonly rotation = new Rotation(BODIES);
  scale: Scale;
  simulation: SimulationClient;
  /** Newest state of the simulation. */
  state: TimedState | null = null;
  private readonly small: Float64Array;
  private frames = 0;

  static async start(options: WorldOptions): Promise<World> {
    const scale = new Scale(BODIES, options.mode);
    return new World(await World.simulate(scale, options), scale, options);
  }

  private static async simulate(
    scale: Scale,
    { speed, onProblem }: WorldOptions,
  ): Promise<SimulationClient> {
    // The core receives the sizes on screen, which are the ones that collide.
    const system = describeSystem(withVisibleRadii(solarSystem, scale.radii), visitedOrbits);
    const simulation = await SimulationClient.start({ system, speed });
    simulation.onStop = (message) => onProblem(`The simulation stopped. ${message}.`);
    simulation.onError = (error) => onProblem(`The physics failed. ${error.message}.`);
    return simulation;
  }

  private readonly options: WorldOptions;
  private restarts = 0;

  private constructor(simulation: SimulationClient, scale: Scale, options: WorldOptions) {
    this.simulation = simulation;
    this.scale = scale;
    this.options = options;
    const bodies = (this.bodies = BODIES);
    this.clock = new SimulationClock(simulation, SOLAR_SYSTEM_EPOCH);
    this.positions = new Float64Array(bodies.flatMap(({ position }) => position));
    this.small = this.positions.subarray(3 * solarSystem.length);
    this.places = new Float64Array(this.positions.length);
    scale.place(this.positions, this.places);
    this.radii = scale.radii.slice();
    this.parents = new Int32Array(
      bodies.map(({ parent }) => bodies.findIndex(({ id }) => id === parent)),
    );
    this.navigator = new Navigator(
      {
        count: bodies.length,
        positions: this.places,
        radii: this.radii,
        air: bodies.map(({ id }) => airHeight(id)),
      },
      0,
      { azimuth: 0, elevation: OVERVIEW_ELEVATION, distance: 40 },
    );
  }

  /** Moves time and the camera by some real seconds. */
  advance(seconds: number): void {
    this.clock.advance(seconds);
    const view = this.simulation.timeline.view();
    if (view) {
      this.state = view.to;
      interpolatePositions(view, 'massive', this.positions);
      interpolatePositions(view, 'small', this.small);
      this.scale.place(this.positions, this.places);
      this.frames += 1;
      if (this.frames % PARENT_REFRESH === 1) this.updateParents(view.to);
    }
    this.rotation.update(this.simulation.timeline.time, seconds, this.positions);
    this.navigator.update(seconds);
  }

  /**
   * A good view of a body, with the camera on its lit side. `phase` is the angle between the light
   * and the camera, in radians: at half a turn the camera sees only the night. `distance` is
   * measured in radii.
   */
  viewOf(index: number, distance?: number, phase = ARRIVAL_PHASE, elevation?: number): Viewpoint {
    const x = (this.places[0] ?? 0) - (this.places[3 * index] ?? 0);
    const y = (this.places[1] ?? 0) - (this.places[3 * index + 1] ?? 0);
    const z = (this.places[2] ?? 0) - (this.places[3 * index + 2] ?? 0);
    const body = this.bodies[index];
    // A star has no lit side.
    const light = index === 0 ? this.navigator.viewpoint.azimuth - phase : Math.atan2(y, x);
    return {
      azimuth: light + phase,
      elevation:
        elevation ??
        (body?.id === 'saturn'
          ? ringElevation(body.rotation.pole, [x, y, z], light + phase)
          : ARRIVAL_ELEVATION),
      distance:
        (this.radii[index] ?? 0) * (distance ?? (body?.id === 'saturn' ? RINGS_VIEW : CLOSE_VIEW)),
    };
  }

  visit(index: number): void {
    this.navigator.travelTo(index, () => this.viewOf(index));
  }

  /** Shows all the planets. */
  visitSystem(): void {
    const view = this.overview();
    this.navigator.travelTo(0, () => view);
  }

  /**
   * The closest view of the Sun that also has the eight planets inside the image, between the panels
   * of the interface. When the giants
   * are on one side of the Sun, the camera goes to the opposite side and the inner planets are
   * large.
   */
  overview(): Viewpoint {
    const planets = this.bodies.flatMap(({ kind }, i) => (kind === 'planet' ? [i] : []));
    const [wide, high] = [this.spread[0] * 0.5, this.spread[1] * 0.72];
    const [c, s] = [Math.cos(OVERVIEW_ELEVATION), Math.sin(OVERVIEW_ELEVATION)];
    let best: Viewpoint = { azimuth: 0, elevation: OVERVIEW_ELEVATION, distance: Infinity };
    for (let degrees = 0; degrees < 360; degrees += 3) {
      const azimuth = degrees * DEGREE;
      const [ca, sa] = [Math.cos(azimuth), Math.sin(azimuth)];
      let distance = OVERVIEW_DISTANCE;
      for (const i of planets) {
        const x = (this.places[3 * i] ?? 0) - (this.places[0] ?? 0);
        const y = (this.places[3 * i + 1] ?? 0) - (this.places[1] ?? 0);
        const z = (this.places[3 * i + 2] ?? 0) - (this.places[2] ?? 0);
        const out = x * ca + y * sa;
        // The planet is at `distance - towards` in front of the camera.
        const towards = out * c + z * s;
        const aside = Math.abs(y * ca - x * sa);
        const above = Math.abs(z * c - out * s);
        distance = Math.max(distance, towards + Math.max(aside / wide, above / high));
      }
      if (distance < best.distance) best = { ...best, azimuth, distance };
    }
    return best;
  }

  /**
   * Changes the visible sizes and starts the simulation again, because sizes decide collisions. The
   * camera keeps its body, which has the same size on screen as before.
   */
  async setMode(mode: ScaleMode): Promise<void> {
    this.restarts += 1;
    const { restarts } = this;
    const scale = new Scale(this.bodies, mode);
    const simulation = await World.simulate(scale, {
      ...this.options,
      speed: this.simulation.speed,
    });
    if (restarts !== this.restarts) {
      simulation.dispose(); // Another change arrived first, or the world was closed.
      return;
    }
    this.simulation.dispose();
    this.simulation = simulation;
    this.clock.attach(simulation);
    const { focus, viewpoint } = this.navigator;
    const growth = (scale.radii[focus] ?? 1) / (this.radii[focus] ?? 1);
    this.scale = scale;
    this.radii.set(scale.radii);
    this.positions.set(this.bodies.flatMap(({ position }) => position));
    scale.place(this.positions, this.places);
    // A view of the whole system is not a view of the Sun.
    const wide = focus === 0 && viewpoint.distance > 1;
    this.navigator.jump(focus, {
      ...viewpoint,
      distance: viewpoint.distance * (wide ? 1 : growth),
    });
  }

  dispose(): void {
    this.restarts += 1;
    this.simulation.dispose();
  }

  private updateParents(state: TimedState): void {
    for (let i = 0; i < this.bodies.length; i += 1) {
      this.parents[i] = findParent(state, readAny(state, i));
    }
  }
}
