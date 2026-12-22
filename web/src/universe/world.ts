import { SimulationClient } from '../sim/client';
import { SimulationClock } from '../sim/clock';
import { findParent, readBody } from '../sim/diagnostics';
import { interpolatePositions } from '../sim/interpolate';
import { SOLAR_SYSTEM_EPOCH, describeSystem, solarSystem, type KnownBody } from '../sim/systems';
import type { TimedState } from '../sim/timeline';
import { Navigator, type Viewpoint } from './navigator';

/** Frames between two searches of the body that each one orbits. */
const PARENT_REFRESH = 30;
const DEGREE = Math.PI / 180;
/** Distance from which a body fills a good part of the view, in radii. */
const CLOSE_VIEW = 4.4;
/** View of the planets, in AU. */
const OVERVIEW: Viewpoint = { azimuth: -70 * DEGREE, elevation: 24 * DEGREE, distance: 46 };
/** Angle between the light and the camera when it arrives at a body: some of the night is seen. */
const ARRIVAL_PHASE = 48 * DEGREE;
const ARRIVAL_ELEVATION = 11 * DEGREE;

export interface WorldOptions {
  /** Simulated days for each second. */
  readonly speed: number;
  readonly onProblem: (message: string) => void;
}

/**
 * The universe without its image: the simulation, the clock, the camera and the selection. It does
 * not depend on the graphics card, so it continues when the card is lost.
 */
export class World {
  readonly bodies: readonly KnownBody[];
  readonly clock: SimulationClock;
  readonly navigator: Navigator;
  /** Places of the bodies on screen, as x, y and z in AU. */
  readonly places: Float64Array;
  /** Visible radius of each body, in AU. */
  readonly radii: Float64Array;
  /** Index of the body that each one orbits, or -1. */
  readonly parents: Int32Array;
  readonly simulation: SimulationClient;
  /** Newest state of the simulation. */
  state: TimedState | null = null;
  private frames = 0;

  static async start(options: WorldOptions): Promise<World> {
    const simulation = await SimulationClient.start({
      system: describeSystem(solarSystem),
      speed: options.speed,
    });
    simulation.onStop = (message) => options.onProblem(`The simulation stopped. ${message}.`);
    simulation.onError = (error) => options.onProblem(`The physics failed. ${error.message}.`);
    return new World(simulation, solarSystem);
  }

  private constructor(simulation: SimulationClient, bodies: readonly KnownBody[]) {
    this.simulation = simulation;
    this.bodies = bodies;
    this.clock = new SimulationClock(simulation, SOLAR_SYSTEM_EPOCH);
    this.places = new Float64Array(bodies.flatMap(({ position }) => position));
    this.radii = new Float64Array(bodies.map(({ radius }) => radius));
    this.parents = new Int32Array(
      bodies.map(({ parent }) => bodies.findIndex(({ id }) => id === parent)),
    );
    this.navigator = new Navigator(
      { count: bodies.length, positions: this.places, radii: this.radii },
      0,
      OVERVIEW,
    );
  }

  /** Moves time and the camera by some real seconds. */
  advance(seconds: number): void {
    this.clock.advance(seconds);
    const view = this.simulation.timeline.view();
    if (view) {
      this.state = view.to;
      interpolatePositions(view, 'massive', this.places);
      this.frames += 1;
      if (this.frames % PARENT_REFRESH === 1) this.updateParents(view.to);
    }
    this.navigator.update(seconds);
  }

  /**
   * A good view of a body, with the camera on its lit side. `phase` is the angle between the light
   * and the camera, in radians: at half a turn the camera sees only the night. `distance` is
   * measured in radii.
   */
  viewOf(
    index: number,
    distance = CLOSE_VIEW,
    phase = ARRIVAL_PHASE,
    elevation = ARRIVAL_ELEVATION,
  ): Viewpoint {
    const x = (this.places[0] ?? 0) - (this.places[3 * index] ?? 0);
    const y = (this.places[1] ?? 0) - (this.places[3 * index + 1] ?? 0);
    // A star has no lit side.
    const light = index === 0 ? this.navigator.viewpoint.azimuth - phase : Math.atan2(y, x);
    return {
      azimuth: light + phase,
      elevation,
      distance: (this.radii[index] ?? 0) * distance,
    };
  }

  visit(index: number): void {
    this.navigator.travelTo(index, () => this.viewOf(index));
  }

  /** Shows all the planets. */
  visitSystem(): void {
    this.navigator.travelTo(0, () => OVERVIEW);
  }

  dispose(): void {
    this.simulation.dispose();
  }

  private updateParents(state: TimedState): void {
    for (let i = 0; i < this.bodies.length; i += 1) {
      this.parents[i] = findParent(state, readBody(state, 'massive', i));
    }
  }
}
