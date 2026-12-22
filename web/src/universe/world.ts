import { describeAppearance } from '../render/asteroids/appearance';
import { airHeight } from '../render/bodies/air';
import measured from '../data/measured-asteroids.json';
import { SimulationClient } from '../sim/client';
import { SimulationClock } from '../sim/clock';
import { Belt, loadBelt, loadNames } from '../sim/belt';
import { findParent, readAny, type BodyReading } from '../sim/diagnostics';
import { interpolatePositions } from '../sim/interpolate';
import {
  SOLAR_SYSTEM_EPOCH,
  describeSystem,
  solarSystem,
  visitedAsteroids,
  visitedOrbits,
  type KnownBody,
} from '../sim/systems';
import { ORBIT_VALUES, type Triple } from '../sim/messages';
import type { TimedState } from '../sim/timeline';
import { Rotation } from './rotation';
import { Scale, asteroidRadius, nativeTraits, type ScaleMode } from './scale';
import { Navigator, type Viewpoint } from './navigator';

/** Frames between two searches of the body that each one orbits. */
const PARENT_REFRESH = 30;
/** Asteroids of the belt that can be in the list of bodies: the one in the center, and the one before. */
const GUESTS = 2;
const NOBODY: KnownBody = {
  id: '',
  name: '',
  kind: 'asteroid',
  parent: null,
  mass: 0,
  radius: 0,
  axes: [0, 0, 0],
  position: [0, 0, 0],
  velocity: [0, 0, 0],
  rotation: { pole: [0, 0, 1], meridian: [1, 0, 0], speed: 0 },
};
const BODIES: readonly KnownBody[] = [
  ...solarSystem,
  ...visitedAsteroids,
  ...Array.from({ length: GUESTS }, () => NOBODY),
];
const FIRST_GUEST = BODIES.length - GUESTS;
const DEGREE = Math.PI / 180;
/** Distance from which a body fills a good part of the view, in radii. */
const CLOSE_VIEW = 4.4;
/** Height of the view of the whole system over the planets, and its shortest distance in AU. */
const OVERVIEW_ELEVATION = 20 * DEGREE;
const OVERVIEW_DISTANCE = 7;
/** View of the whole belt. */
const BELT_ELEVATION = 24 * DEGREE;
const BELT_DISTANCE = 7.4;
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
  /** Asteroids of the main belt. */
  readonly asteroids: number;
  readonly onProblem: (message: string) => void;
}

/**
 * The universe without its image: the simulation, the clock, the camera and the selection. It does
 * not depend on the graphics card, so it continues when the card is lost.
 */
export class World {
  /**
   * The massive bodies, the asteroids that spacecraft visited, and two places for asteroids of the
   * belt, which have an empty name until `follow` uses them.
   */
  readonly bodies: readonly KnownBody[];
  readonly clock: SimulationClock;
  readonly navigator: Navigator;
  /** Places of the bodies on screen, as x, y and z in AU. */
  readonly places: Float64Array;
  /** Visible radius of each body, in AU. */
  readonly radii: Float64Array;
  /** Longest distance from the center of each body to its surface, in radii. */
  private readonly reach: Float64Array;
  /** Index of the body that each one orbits, or -1. */
  readonly parents: Int32Array;
  /** Positions of the bodies in the simulation, as x, y and z in AU. */
  readonly positions: Float64Array;
  /** Tangents of half the angle of view, horizontal and vertical. */
  spread: readonly [number, number] = [0.65, 0.36];
  readonly rotation = new Rotation(BODIES);
  readonly belt: Belt;
  /** Positions of the asteroids of the belt, as x, y and z in AU. */
  readonly beltPositions: Float64Array;
  /** Visible radius of each one, in AU. */
  readonly beltRadii: Float64Array;
  scale: Scale;
  readonly simulation: SimulationClient;
  /** In real mode, points show where the asteroids of the belt are. */
  marked = false;
  /** Newest state of the simulation. */
  state: TimedState | null = null;
  /** Positions of the visited asteroids and of the belt, in the order of the simulation. */
  private readonly small: Float64Array;
  /** Asteroid of the belt in each of the last places of `bodies`, or -1. */
  private readonly guests = new Int32Array(GUESTS).fill(-1);
  private names: Promise<readonly string[]> | null = null;
  private frames = 0;

  static async start(options: WorldOptions): Promise<World> {
    const scale = new Scale(BODIES, options.mode);
    const belt = options.asteroids > 0 ? await loadBelt(options.asteroids) : new Belt([], 0);
    return new World(await World.simulate(scale, belt, options), scale, belt, options);
  }

  private static async simulate(
    scale: Scale,
    belt: Belt,
    { speed, onProblem }: WorldOptions,
  ): Promise<SimulationClient> {
    const orbits = new Float64Array(visitedOrbits.length + belt.orbits.length);
    orbits.set(visitedOrbits);
    orbits.set(belt.orbits, visitedOrbits.length);
    const count = solarSystem.length + orbits.length / ORBIT_VALUES;
    const system = describeSystem(
      solarSystem,
      orbits,
      nativeTraits(solarSystem, count, scale.mode),
    );
    const simulation = await SimulationClient.start({ system, speed });
    simulation.onStop = (message) => onProblem(`The simulation stopped. ${message}.`);
    simulation.onError = (error) => onProblem(`The physics failed. ${error.message}.`);
    return simulation;
  }

  private readonly options: WorldOptions;
  /** The simulation does not know yet which sizes are on screen. */
  private resized = false;

  private constructor(
    simulation: SimulationClient,
    scale: Scale,
    belt: Belt,
    options: WorldOptions,
  ) {
    this.simulation = simulation;
    this.scale = scale;
    this.options = options;
    const bodies = (this.bodies = [...BODIES]);
    this.clock = new SimulationClock(simulation, SOLAR_SYSTEM_EPOCH);
    this.positions = new Float64Array(bodies.flatMap(({ position }) => position));
    this.belt = belt;
    this.small = new Float64Array(3 * (visitedAsteroids.length + belt.count));
    this.beltPositions = this.small.subarray(3 * visitedAsteroids.length);
    this.beltRadii = new Float64Array(belt.count);
    this.measureBelt();
    this.places = new Float64Array(this.positions.length);
    scale.place(this.positions, this.places);
    this.radii = scale.radii.slice();
    this.parents = new Int32Array(
      bodies.map(({ parent }) => bodies.findIndex(({ id }) => id === parent)),
    );
    this.reach = Float64Array.from(bodies, ({ id }) =>
      id === 'bennu' || id === 'eros' ? measured[id].reach : 1,
    );
    this.navigator = new Navigator(
      {
        count: bodies.length,
        positions: this.places,
        radii: this.radii,
        air: bodies.map(({ id }) => airHeight(id)),
        reach: this.reach,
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
      this.resizeSimulation();
      this.state = view.to;
      interpolatePositions(view, 'massive', this.positions);
      interpolatePositions(view, 'small', this.small);
      for (let k = 0; k < 3 * visitedAsteroids.length; k += 1) {
        this.positions[3 * solarSystem.length + k] = this.small[k] ?? 0;
      }
      this.placeGuests();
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
        (this.radii[index] ?? 0) *
        (distance ?? (body?.id === 'saturn' ? RINGS_VIEW : CLOSE_VIEW * this.fitting(index))),
    };
  }

  /** How much farther a long body has to be than a ball with the same volume. */
  fitting(index: number): number {
    return (this.reach[index] ?? 1) ** 0.8;
  }

  visit(index: number): void {
    this.navigator.travelTo(index, () => this.viewOf(index));
  }

  /** A view of the whole belt, from above. */
  beltView(): Viewpoint {
    const wide = Math.min(1, this.spread[0] / 0.65);
    return {
      azimuth: this.navigator.viewpoint.azimuth,
      elevation: BELT_ELEVATION,
      distance: BELT_DISTANCE / wide,
    };
  }

  visitBelt(slowness = 1): void {
    const view = this.beltView();
    this.navigator.travelTo(0, () => view, slowness);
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
   * Changes the visible sizes. The simulation continues, and only the sizes that collide are other
   * ones. The camera keeps its body, which has the same size on screen as before.
   */
  setMode(mode: ScaleMode): void {
    if (mode === this.scale.mode) return;
    const scale = new Scale(this.bodies, mode);
    this.resized = true;
    const { focus, viewpoint, arrival } = this.navigator;
    const growth = (scale.radii[focus] ?? 1) / (this.radii[focus] ?? 1);
    this.scale = scale;
    this.radii.set(scale.radii);
    this.measureBelt();
    scale.place(this.positions, this.places);
    if (arrival) {
      // A journey ends at once, because its distances are the ones of the other sizes.
      this.navigator.jump(focus, arrival());
      return;
    }
    // A view of the whole system is not a view of the Sun.
    const wide = focus === 0 && viewpoint.distance > 1;
    this.navigator.jump(focus, {
      ...viewpoint,
      distance: viewpoint.distance * (wide ? 1 : growth),
    });
  }

  /** Number and name of each asteroid of the belt, such as "4 Vesta". Downloaded once. */
  asteroidNames(): Promise<readonly string[]> {
    this.names ??= loadNames(this.belt.count).catch((error: unknown) => {
      this.names = null; // It tries again the next time.
      throw error;
    });
    return this.names;
  }

  /**
   * Gives an asteroid of the belt a place in `bodies`, so that the camera can go there, and returns
   * the place. `name` is the one of `asteroidNames`.
   */
  follow(asteroid: number, name: string): number {
    const known = this.guests.indexOf(asteroid);
    if (known >= 0) return FIRST_GUEST + known;
    // Between two of them, both places are in use until the journey stops.
    if (this.navigator.uses(FIRST_GUEST) && this.navigator.uses(FIRST_GUEST + 1)) {
      this.navigator.interrupt();
    }
    // The camera may be leaving the other one.
    const guest = this.navigator.uses(FIRST_GUEST) ? 1 : 0;
    const index = FIRST_GUEST + guest;
    const body = this.belt.describe(asteroid, name);
    (this.bodies as KnownBody[])[index] = body;
    this.guests[guest] = asteroid;
    this.radii[index] = this.beltRadii[asteroid] ?? 0;
    this.reach[index] = describeAppearance(this.belt.data(asteroid), asteroid).reach;
    this.parents[index] = 0;
    if (this.state) this.placeGuests();
    else this.positions.set(body.position, 3 * index);
    this.scale.place(this.positions, this.places);
    return index;
  }

  /** Index in the belt of a body of the list, or -1. */
  beltIndex(index: number): number {
    return this.guests[index - FIRST_GUEST] ?? -1;
  }

  /** A body of the list in a state of the simulation. */
  read(state: TimedState, index: number): BodyReading {
    const asteroid = this.beltIndex(index);
    return readAny(state, asteroid < 0 ? index : FIRST_GUEST + asteroid);
  }

  dispose(): void {
    this.simulation.dispose();
  }

  /** Tells the simulation which sizes are on screen, which needs a state to continue from. */
  private resizeSimulation(): void {
    if (!this.resized) return;
    this.resized = false;
    const count = solarSystem.length + this.small.length / 3;
    const traits = nativeTraits(solarSystem, count, this.scale.mode);
    this.simulation
      .edit([{ type: 'traits', firstId: 1, traits }])
      .catch((error: unknown) => this.options.onProblem(String(error)));
  }

  private placeGuests(): void {
    for (let guest = 0; guest < GUESTS; guest += 1) {
      const asteroid = this.guests[guest] ?? -1;
      if (asteroid < 0) continue;
      for (let k = 0; k < 3; k += 1) {
        this.positions[3 * (FIRST_GUEST + guest) + k] = this.beltPositions[3 * asteroid + k] ?? 0;
      }
    }
  }

  private measureBelt(): void {
    for (let i = 0; i < this.belt.count; i += 1) {
      const radius = this.belt.orbits[ORBIT_VALUES * i + 7] ?? 0;
      this.beltRadii[i] = asteroidRadius(radius, this.scale.mode);
    }
  }

  private updateParents(state: TimedState): void {
    for (let i = 0; i < this.bodies.length; i += 1) {
      if (this.bodies[i]?.id === '') continue;
      this.parents[i] = findParent(state, this.read(state, i));
    }
  }
}
