import { describeAppearance, type Appearance } from '../render/asteroids/appearance';
import { airHeight } from '../render/bodies/air';
import measured from '../data/measured-asteroids.json';
import { SimulationClient } from '../sim/client';
import { SimulationClock } from '../sim/clock';
import { horizonRadius } from '../sim/core';
import { Belt, LARGEST_BELT, loadBelt, type AsteroidData } from '../sim/belt';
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
import {
  HISTORY_LENGTH,
  ORBIT_VALUES,
  ORIGINS,
  type BodyChange,
  type BodyGroup,
  type BodyList,
  type BodyTraits,
  type Collision,
  type SystemDescription,
  type Triple,
} from '../sim/messages';
import type { SavedGroup } from '../sim/snapshot';
import type { TimedState, TimelineView } from '../sim/timeline';
import { Aftermath, type Impact } from './aftermath';
import { Captures } from './captures';
import { asteroidMatter, densityOf, materialOf, matterOf } from './matter';
import { GUESTS, NOBODY, Roster, type Fragment, type Member, type Registry } from './roster';
import { Rotation } from './rotation';
import type { Room, SavedScene } from './saved-scene';
import { luminosityOf, temperatureOf } from './stars';
import { STREAM_LIMITS, Streams, insideTemperature } from './streams';
import {
  ASTEROID_LAW,
  Scale,
  fragmentLaw,
  nativeTraits,
  placeAround,
  seenRadius,
  sizeLaw,
  sizeLaws,
  traitsOf,
  type ScaleMode,
  type SizeLaw,
} from './scale';
import { GravityControls } from './gravity-controls';
import {
  DISK_LEVELS,
  DiskGrowth,
  axisFor,
  diskFor,
  disksAt,
  type Disk,
  type DiskColors,
  type DiskLevel,
} from './accretion';
import { createRing, type RingSpec } from './ring';
import { LocalClocks } from './local-clocks';
import { Navigator, type Viewpoint } from './navigator';

/** Frames between two searches of the body that each one orbits. */
const PARENT_REFRESH = 30;
/** The bodies that exist at the start and have a place in the list. */
const NATIVES: readonly KnownBody[] = [...solarSystem, ...visitedAsteroids];
const FIRST_GUEST = NATIVES.length;
/** Bodies that the user can add. */
export const MOST_ADDED = 48;
const SLOTS = NATIVES.length + GUESTS + MOST_ADDED;
/** What a saved scene can use. */
export const ROOM: Room = {
  belt: LARGEST_BELT,
  slots: SLOTS,
  firstGuest: FIRST_GUEST,
  firstOwn: FIRST_GUEST + GUESTS,
  rocks: MOST_ADDED,
};
/**
 * Fragments of each impact and of all of them. It does not depend on the quality, which would change
 * the physics. The seed makes the same impact throw the same fragments.
 */
export const FRAGMENTS = { each: 120, total: 1500, seed: 1, ...STREAM_LIMITS };
/** Asteroids of a swarm that can be drawn at the same time as all the fragments. */
const MOST_IN_SWARMS = 200;
/** Moons with more than this part of the mass of their planet move it visibly, as the Moon does. */
const HEAVY_MOON = 1e-3;
/** From this mass, about two times the one of Ceres, a body attracts the others. */
export const MASS_LIMIT = 1e-9;
/** A planet with more changes than this in its mass or radius does not keep its measured shape. */
const SAME_SHAPE = 0.01;
/** How every world treats its bodies, besides the ones that it starts with. */
const RULES = { collisions: true, massLimit: MASS_LIMIT, fragments: FRAGMENTS };
/** Seconds that a body needs to go to its place on screen, when an impact moves it at once. */
const SETTLING = 0.35;
const DEGREE = Math.PI / 180;
const STREAM = ORIGINS.indexOf('stream');
/** Distance from which a body fills a good part of the view, in radii. */
const CLOSE_VIEW = 4.4;
/** Height of the view of the whole system over the planets, and its shortest distance in AU. */
const OVERVIEW_ELEVATION = 20 * DEGREE;
const OVERVIEW_DISTANCE = 7;
/** Farther than this from the Sun, the camera sees the whole system and not the Sun, in AU. */
const SYSTEM_VIEW = 1;
/** View of the whole belt. */
const BELT_ELEVATION = 24 * DEGREE;
const BELT_DISTANCE = 7.4;
/** Angle between the light and the camera when it arrives at a body: some of the night is seen. */
const ARRIVAL_PHASE = 48 * DEGREE;
const ARRIVAL_ELEVATION = 11 * DEGREE;
/** The rings of Saturn are the main thing to see there: how open they are on arrival, and from where. */
const RINGS_OPEN = Math.sin(17 * DEGREE);
const RINGS_VIEW = 6.4;
/** The marks around a black hole reach three radii, and are seen from above. */
const HOLE_VIEW = 13;
/** After a change of its size, the camera stays at least this far, in radii. */
const HOLE_NEAR = 7;
/** Space around the horizon where the camera does not enter, as if it were air, in radii. */
const HOLE_AIR = 0.6;
/** From closer, the shadow would cover the whole page. */
const HOLE_CLOSEST = 4;
const HOLE_ELEVATION = 24 * DEGREE;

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
  /** Continues this scene, with its own mode, speed and belt. */
  readonly saved?: SavedScene | undefined;
  /** Starts with these bodies instead of the solar system. */
  readonly bodies?: readonly KnownBody[] | undefined;
  /** Asteroids around the first one of them. */
  readonly ring?: RingSpec | undefined;
}

/** The values of a body that the user can change. Lengths in AU, time in days, solar masses. */
export type BodyEdit = Partial<
  Pick<KnownBody, 'name' | 'mass' | 'radius' | 'position' | 'velocity' | 'enlarged'>
>;

/** An edit that can be undone. */
interface Edit {
  readonly label: string;
  readonly before: Registry;
  readonly after: Registry;
  readonly mode: ScaleMode;
}

/**
 * The universe without its image: the simulation, the clock, the camera and the selection. It does
 * not depend on the graphics card, so it continues when the card is lost.
 */
export class World {
  /** Which bodies exist, and their place in the arrays. */
  readonly roster: Roster;
  readonly clock: SimulationClock;
  readonly navigator: Navigator;
  /** Which views of gravity are visible. They only read the world. */
  gravity = new GravityControls();
  /** Places of the bodies on screen, as x, y and z in AU. */
  readonly places: Float64Array;
  /** Visible radius of each body, in AU. */
  readonly radii: Float64Array;
  /** Longest distance from the center of each body to its surface, in radii. */
  private readonly reach: Float64Array;
  /** Closest view of each body, in radii. */
  private readonly closest: Float64Array;
  /** Height of the air of each body, in radii. */
  private readonly air: Float64Array;
  /** Index of the body that each one orbits, or -1. */
  readonly parents = new Int32Array(SLOTS).fill(-1);
  /** Positions of the bodies in the simulation, as x, y and z in AU. */
  readonly positions = new Float64Array(3 * SLOTS);
  /** Tangents of half the angle of view, horizontal and vertical. */
  spread: readonly [number, number] = [0.65, 0.36];
  readonly rotation: Rotation;
  readonly belt: Belt;
  /** Positions of the asteroids that are drawn together, as x, y and z in AU. The belt is first. */
  readonly rockPositions: Float64Array;
  /** Visible radius of each one in AU, or 0 when it does not exist. */
  readonly rockRadii: Float64Array;
  /** The part of both that is the belt. */
  readonly beltPositions: Float64Array;
  readonly beltRadii: Float64Array;
  readonly scale: Scale;
  readonly simulation: SimulationClient;
  /** In real mode, points show where the asteroids of the belt are. */
  marked = false;
  /** Circles show the distances that matter around the black holes. */
  holesMarked = false;
  /** Newest state of the simulation. */
  state: TimedState | null = null;
  /** Impacts that appeared on screen in the last frame. */
  collisions: readonly Collision[] = [];
  /** Light, dust and heat that impacts leave on screen. */
  readonly aftermath = new Aftermath();
  /** What fell into the black holes. */
  readonly captures = new Captures();
  /** The gas of the bodies that tides tore apart. */
  readonly streams = new Streams();
  /** The gas that turns around black holes. */
  disks: readonly Disk[] = [];
  readonly diskGrowth = new DiskGrowth();
  /** Identifier of the black hole that the user chose to bend light, or 0 for the largest one. */
  bending = 0;
  diskColors: DiskColors = 'cinematic';
  /** Impacts that `aftermath` does not know yet. */
  private readonly fresh: Impact[] = [];
  /** The heaviest body, in the center of the system. */
  heart = 0;
  /** The stars, and the black holes whose disk shines. */
  lamps: readonly { readonly slot: number; readonly luminosity: number }[] = [];
  /** The bodies that give light. */
  stars: readonly { readonly slot: number; readonly luminosity: number }[] = [];
  /** Positions of the fragments in the simulation. */
  private readonly fragments = new Float64Array(3 * (FRAGMENTS.total + MOST_IN_SWARMS));
  /** Positions in the order of the simulation. */
  private massive = new Float64Array(3 * 64);
  private small: Float64Array;
  private list: BodyList | null = null;
  /** What is left of the movement of each body to its place on screen, in AU. */
  private readonly settling = new Float64Array(3 * SLOTS);
  private readonly edits: Edit[] = [];
  /** Edits that are applied. The others were undone. */
  private applied = 0;
  /** The last change that was asked for. Each one starts after the one before. */
  private changing: Promise<unknown> = Promise.resolve();
  private created = 0;
  private names: Promise<readonly string[]> | null = null;
  private frames = 0;

  static async start(given: WorldOptions): Promise<World> {
    const { saved } = given;
    const options = saved
      ? {
          ...given,
          speed: saved.speed,
          mode: saved.mode,
          asteroids: saved.belt,
          ring: saved.ring,
        }
      : given;
    const { ring, asteroids } = options;
    const belt = ring
      ? createRing(ring)
      : asteroids > 0
        ? await loadBelt(asteroids)
        : new Belt([], 0);
    return new World(await World.simulate(belt, options), belt, options);
  }

  private static async simulate(
    belt: Belt,
    { speed, mode, onProblem, saved, bodies }: WorldOptions,
  ): Promise<SimulationClient> {
    const system = saved
      ? saved.snapshot
      : {
          ...(bodies ? World.describeBodies(bodies, belt, mode) : World.describeStart(belt, mode)),
          ...RULES,
        };
    const simulation = await SimulationClient.start({ system, speed });
    simulation.onStop = (message) => onProblem(`The simulation stopped. ${message}.`);
    simulation.onError = (error) => onProblem(`The physics failed. ${error.message}.`);
    return simulation;
  }

  /** The solar system with the belt. */
  private static describeStart(belt: Belt, mode: ScaleMode): SystemDescription {
    const orbits = new Float64Array(visitedOrbits.length + belt.orbits.length);
    orbits.set(visitedOrbits);
    orbits.set(belt.orbits, visitedOrbits.length);
    const count = solarSystem.length + orbits.length / ORBIT_VALUES;
    const matter = [...NATIVES.map(matterOf), ...World.matterOfBelt(belt)];
    return describeSystem(solarSystem, orbits, nativeTraits(solarSystem, count, mode), matter);
  }

  private static matterOfBelt(belt: Belt) {
    return Array.from({ length: belt.count }, (_, i) => asteroidMatter(belt.data(i)));
  }

  private static describeBodies(
    bodies: readonly KnownBody[],
    belt: Belt,
    mode: ScaleMode,
  ): SystemDescription {
    const traits = nativeTraits(bodies, bodies.length + belt.count, mode);
    const matter = [...bodies.map(matterOf), ...World.matterOfBelt(belt)];
    return describeSystem(bodies, belt.orbits, traits, matter);
  }

  private readonly options: WorldOptions;
  /** Identifier in the simulation of the first asteroid of the belt. */
  private readonly firstAsteroid: number;
  /** The clocks that travel with some bodies. */
  readonly clocks: LocalClocks;
  /** The simulation does not know yet which sizes are on screen. */
  private resized = false;

  private constructor(simulation: SimulationClient, belt: Belt, options: WorldOptions) {
    this.simulation = simulation;
    this.options = options;
    this.belt = belt;
    const { saved } = options;
    this.clocks = new LocalClocks(saved?.clockNames?.map(({ id, name }) => [id, name]));
    const start = options.bodies ?? NATIVES;
    const firstSlot = options.bodies ? FIRST_GUEST + GUESTS : 0;
    const laws = sizeLaws(start);
    this.firstAsteroid = saved?.firstAsteroid ?? start.length + 1;
    const natives = start.map((body, i): [number, Member] => [
      i + 1,
      { body, law: laws[i] ?? ASTEROID_LAW, slot: firstSlot + i, rock: -1 },
    ]);
    const members = saved ? saved.members : natives;
    const roster = (this.roster = new Roster(belt, new Map(members), {
      slots: SLOTS,
      rocks: MOST_ADDED,
      fragments: FRAGMENTS.total + MOST_IN_SWARMS,
      firstAsteroid: this.firstAsteroid,
      firstGuest: FIRST_GUEST,
    }));
    this.clock = new SimulationClock(simulation, SOLAR_SYSTEM_EPOCH);
    this.small = new Float64Array(3 * (visitedAsteroids.length + belt.count + MOST_ADDED));
    this.rockPositions = new Float64Array(3 * roster.rockRadii.length);
    this.rockRadii = new Float64Array(roster.rockRadii.length);
    this.beltPositions = this.rockPositions.subarray(0, 3 * belt.count);
    this.beltRadii = this.rockRadii.subarray(0, belt.count);
    for (let i = 0; i < belt.count; i += 1) {
      roster.rockRadii[i] = belt.orbits[ORBIT_VALUES * i + 7] ?? 0;
    }
    this.scale = new Scale(roster.bodies, options.mode);
    this.radii = this.scale.radii;
    this.reach = new Float64Array(SLOTS).fill(1);
    this.closest = new Float64Array(SLOTS);
    this.air = new Float64Array(SLOTS);
    this.places = new Float64Array(3 * SLOTS);
    this.rotation = new Rotation(roster.bodies, this.scale.planets);
    if (saved) this.restore(saved);
    else {
      start.forEach(({ position, parent }, i) => {
        const slot = firstSlot + i;
        this.positions.set(position, 3 * slot);
        this.parents[slot] = roster.slotOf(parent);
      });
    }
    this.measure();
    this.scale.place(this.positions, this.places);
    this.navigator = new Navigator(
      {
        count: SLOTS,
        positions: this.places,
        radii: this.radii,
        air: this.air,
        reach: this.reach,
        closest: this.closest,
      },
      0,
      { azimuth: 0, elevation: OVERVIEW_ELEVATION, distance: 40 },
    );
    if (saved) this.aim(saved.camera);
  }

  /** Takes the bodies of a saved scene to their places, before the first state arrives. */
  private restore({ snapshot, debris, formed, formedCount, ...rest }: SavedScene): void {
    const { roster } = this;
    const { massive, small } = snapshot;
    this.created = rest.added;
    roster.restoreFormed(formed, formedCount);
    for (const { law, ids } of debris) for (const id of ids) roster.announce(id, 1, law);
    roster.sync({ version: 0, massive: listOf(massive), small: listOf(small) });
    this.streams.restore(rest.streams ?? []);
    this.streams.sync(small);
    this.massive = placesOf(massive);
    this.small = placesOf(small);
    this.distributeAll(massive.count);
    this.rotation.restore(rest.turns);
    this.aftermath.restore(rest.marks);
    if (rest.holes) {
      this.bending = rest.holes.bending;
      this.diskColors = rest.holes.colors;
      this.holesMarked = rest.holes.marked;
    }
    if (rest.paused) this.clock.pause();
  }

  /** The view of a saved scene. */
  private aim({ focus, name, ...viewpoint }: SavedScene['camera']): void {
    const { roster } = this;
    const asteroid = focus - this.firstAsteroid;
    let slot = roster.find(focus);
    if (slot < 0 && asteroid >= 0 && asteroid < this.belt.count) {
      if ((roster.rockOrder[asteroid] ?? -1) >= 0) slot = this.invite(asteroid, name);
    }
    if (slot >= 0) this.navigator.jump(slot, viewpoint);
    else this.navigator.jump(this.heart, this.overview());
  }

  /** Everything that is needed to continue from this moment, also on another computer. */
  save(name: string): Promise<SavedScene> {
    return this.enqueue(async () => {
      const { roster, navigator, bodies, clock } = this;
      const { fragments, moonsFormed } = roster;
      const { focus } = navigator;
      // In a journey, its end.
      const viewpoint = navigator.arrival?.() ?? navigator.viewpoint;
      const page = {
        name,
        saved: new Date().toISOString(),
        mode: this.scale.mode,
        speed: clock.state.speed,
        paused: clock.paused,
        camera: {
          focus: roster.ids[focus] ?? 0,
          name: bodies[focus]?.name ?? '',
          ...viewpoint,
        },
        belt: this.belt.count,
        ring: this.options.ring,
        firstAsteroid: this.firstAsteroid,
        added: this.created,
        formedCount: roster.formedCount,
        turns: this.rotation.save(),
        marks: this.aftermath.save(),
        clockNames: this.clocks.known,
        streams: this.streams.save(),
        holes: { bending: this.bending, colors: this.diskColors, marked: this.holesMarked },
      };
      const snapshot = await this.simulation.save();
      const ids = new Set([...snapshot.massive.ids, ...snapshot.small.ids]);
      const existing = (registry: Registry) => [...registry].filter(([id]) => ids.has(id));
      const debris = new Map<string, { law: SizeLaw; ids: number[] }>();
      for (const [id, { law }] of fragments) {
        if (!ids.has(id)) continue;
        const key = `${law.scale} ${law.power}`;
        const group = debris.get(key) ?? { law, ids: [] };
        group.ids.push(id);
        debris.set(key, group);
      }
      return {
        ...page,
        members: existing(roster.members),
        formed: existing(moonsFormed).filter(([id]) => !roster.members.has(id)),
        debris: [...debris.values()],
        snapshot,
      };
    });
  }

  /** The bodies by place. Empty places have no identifier. */
  get bodies(): readonly KnownBody[] {
    return this.roster.bodies;
  }

  /** Moves time and the camera by some real seconds. */
  advance(seconds: number): void {
    this.clock.advance(seconds);
    const { timeline } = this.simulation;
    this.collisions = timeline.collisions;
    const view = timeline.view();
    this.captures.advance(seconds, timeline.time);
    this.streams.advance(seconds, this.clock.paused);
    if (view) this.show(view, seconds);
    this.rotation.update(this.simulation.timeline.time, seconds, this.positions);
    this.recordImpacts(seconds);
    this.navigator.update(seconds);
  }

  /** Gives the new impacts to `aftermath`, when the bodies are already in their places. */
  private recordImpacts(seconds: number): void {
    const { roster, aftermath, clock, rotation } = this;
    const { speed, paused } = clock.state;
    aftermath.advance(seconds, speed, paused, this.simulation.timeline.time);
    const inside = (id: number, direction: Triple): Triple | null => {
      const slot = roster.find(id);
      const kind = roster.bodies[slot]?.kind;
      if (kind !== 'planet' && kind !== 'moon') return null;
      return [0, 1, 2].map((axis) =>
        direction.reduce((sum, v, k) => sum + v * (rotation.axes[9 * slot + 3 * axis + k] ?? 0), 0),
      ) as unknown as Triple;
    };
    for (const impact of this.fresh.splice(0)) {
      const { pieces, firstPiece } = impact.collision;
      const moon = pieces > 0 && roster.find(firstPiece) >= 0 ? firstPiece : 0;
      aftermath.record(impact, { inside }, moon);
    }
  }

  /** Takes the bodies to their places at the moment on screen. */
  private show(view: TimelineView, seconds: number): void {
    const { places, settling } = this;
    this.state = view.to;
    const { bodies } = view.to;
    const changed = bodies !== this.list || this.roster.outdated;
    const before = changed && this.list ? places.slice() : null;
    const moved = changed ? this.receive(bodies) : [];
    if (this.massive.length < 3 * bodies.massive.count) {
      this.massive = new Float64Array(6 * bodies.massive.count);
    }
    if (this.small.length < 3 * bodies.small.count) {
      this.small = new Float64Array(3 * Math.ceil(1.2 * bodies.small.count));
    }
    interpolatePositions(view, 'massive', this.massive);
    interpolatePositions(view, 'small', this.small);
    this.distributeAll(bodies.massive.count);
    this.placeGas();
    this.disks = disksAt(view);
    this.diskGrowth.update(this.disks, this.simulation.timeline.time);
    this.findLamps();
    if (this.scale.hasLargeHoles) this.clearBelt();
    this.placeBodies();
    for (const slot of moved) {
      for (let k = 3 * slot; k < 3 * slot + 3; k += 1) {
        settling[k] = (before?.[k] ?? 0) - (places[k] ?? 0);
      }
    }
    const left = this.navigator.reducedMotion() ? 0 : Math.exp(-seconds / SETTLING);
    for (let k = 0; k < settling.length; k += 1) {
      const rest = settling[k] ?? 0;
      if (rest === 0) continue;
      places[k] = (places[k] ?? 0) + rest;
      settling[k] = Math.abs(rest) < 1e-9 ? 0 : rest * left;
    }
    this.placeRocks();
    if (changed) this.followSurvivor();
    this.frames += 1;
    if (changed || this.frames % PARENT_REFRESH === 1) this.updateParents(view.to);
    this.resizeSimulation();
    this.clocks.update(view, (id) => {
      const name = this.bodies[this.roster.find(id)]?.name;
      return name === '' ? undefined : name;
    });
    const change = this.clocks.take();
    if (change) this.adjust(change);
  }

  /** The asteroids of the belt that pass next to an enlarged black hole. */
  private clearBelt(): void {
    for (let i = 0; i < this.belt.count; i += 1) {
      this.scale.clear(this.positions, this.beltPositions, i);
    }
  }

  private placeGas(): void {
    const { streams, scale, positions } = this;
    streams.follow(this.small);
    if (!scale.hasLargeHoles) return;
    for (let i = 0; i < streams.count; i += 1) scale.clear(positions, streams.places, i);
  }

  /** Calculates the places on screen from the positions. */
  private placeBodies(): void {
    this.scale.place(this.positions, this.places);
    this.placeRocks();
  }

  /** The bodies that are drawn with the belt follow the places of the list. */
  private placeRocks(): void {
    const { roster, scale, places, positions, rockPositions, fragments } = this;
    roster.rocks.forEach((rock, slot) => {
      if (rock < this.belt.count) return;
      rockPositions.set(places.subarray(3 * slot, 3 * slot + 3), 3 * rock);
    });
    const { firstFragment } = roster;
    const target = rockPositions.subarray(3 * firstFragment);
    target.set(fragments);
    if (scale.mode === 'real') return;
    const listed = { positions, places };
    const belt = { positions: rockPositions, places: rockPositions };
    for (const { rock, center } of roster.fragments.values()) {
      const own = rock - firstFragment;
      if (center.slot < 0 && center.rock < 0) scale.clear(positions, target, own);
      else if (roster.bodies[center.slot]?.kind === 'black-hole') {
        scale.clear(positions, target, own);
      } else if (center.slot >= 0) {
        const radii = [scale.real[center.slot] ?? 0, this.radii[center.slot] ?? 0] as const;
        placeAround({ index: center.slot, ...listed }, radii, own, fragments, target);
      } else if (center.rock >= 0) {
        const radii = [
          roster.rockRadii[center.rock] ?? 0,
          this.rockRadii[center.rock] ?? 0,
        ] as const;
        placeAround({ index: center.rock, ...belt }, radii, own, fragments, target);
      }
    }
  }

  /** Gives every body the position that the simulation says. */
  private distributeAll(massiveCount: number): void {
    const { roster } = this;
    const { rockOrder, firstFragment: first } = roster;
    this.distribute(roster.order, this.positions, massiveCount);
    this.distribute(rockOrder.subarray(0, first), this.rockPositions, massiveCount);
    this.distribute(rockOrder.subarray(first), this.fragments, massiveCount);
  }

  /** Copies positions from the order of the simulation to other places. */
  private distribute(order: Int32Array, target: Float64Array, massiveCount: number): void {
    const { massive, small } = this;
    for (let i = 0; i < order.length; i += 1) {
      const index = order[i] ?? -1;
      if (index < 0) continue;
      const [source, from] =
        index < massiveCount ? [massive, 3 * index] : [small, 3 * (index - massiveCount)];
      target[3 * i] = source[from] ?? 0;
      target[3 * i + 1] = source[from + 1] ?? 0;
      target[3 * i + 2] = source[from + 2] ?? 0;
    }
  }

  /** The body in the center of the view was absorbed: its place, and who has it now. */
  private absorbed: { readonly slot: number; readonly by: number } | null = null;
  /** Where the camera goes if the body in the center disappears, or -1 for the whole system. */
  private refuge = -1;
  /** The asteroid in the center of the view, or -1, when the list of bodies changed. */
  private watched = -1;

  /**
   * Reads another list of bodies. Returns the places of the ones that would jump on screen, because
   * they absorbed another one or their planet disappeared.
   */
  private receive(list: BodyList): readonly number[] {
    const { roster, navigator } = this;
    this.list = list;
    const moved = new Set<number>();
    for (const collision of this.collisions) {
      const { outcome, ids, radii, source, pieces, firstPiece } = collision;
      const seen = ids.map((id, i) =>
        seenRadius(roster.lawOf(id), radii[i] ?? 0, this.scale.mode),
      ) as unknown as readonly [number, number];
      if (outcome === 'captured' || outcome === 'settled') {
        this.recordCapture(collision);
        // The gas of a torn body is not in any list.
        if (pieces > 0) continue;
      } else if (outcome === 'torn') this.recordTear(collision, seen);
      else this.fresh.push({ collision, seen });
      if (pieces > 0 && outcome !== 'torn') {
        const law = roster.lawOf(ids[source]);
        roster.announce(firstPiece, pieces, fragmentLaw(law, radii[source]));
      }
      if (outcome === 'bounced' || outcome === 'grazed' || outcome === 'passed') continue;
      const [winner, loser] = ids;
      moved.add(roster.find(winner));
      const slot = roster.find(loser);
      if (slot >= 0 && navigator.focus === slot) this.absorbed = { slot, by: winner };
      else if (this.absorbed?.by === loser) this.absorbed = { ...this.absorbed, by: winner };
    }
    this.watched = this.beltIndex(navigator.focus);
    const centers = roster.centers.slice();
    const ids = roster.ids.slice();
    roster.sync(list);
    centers.forEach((center, slot) => {
      if (center >= 0 && roster.centers[slot] !== center) moved.add(slot);
    });
    roster.ids.forEach((id, slot) => {
      if (id !== 0 && id !== ids[slot]) this.rotation.reset(slot);
    });
    this.streams.sync(list.small);
    this.measure();
    return [...moved].filter((slot) => slot >= 0 && ids[slot] === roster.ids[slot]);
  }

  /** Remembers a body that a tide tore apart, before it leaves the list. */
  private recordTear(collision: Collision, seen: readonly [number, number]): void {
    const { ids, materials, masses, radii, source, time, firstPiece: first, pieces } = collision;
    const [mass, radius, material] = [masses[source], radii[source], materials[source]];
    const star = material === 'plasma' && this.bodies[this.roster.find(ids[source])];
    this.streams.add({
      first,
      count: pieces,
      center: ids[1 - source] ?? 0,
      time,
      radius,
      seen: seen[source],
      temperature: star ? temperatureOf({ mass, radius }) : insideTemperature(material),
    });
  }

  private recordCapture(collision: Collision): void {
    const { ids, time, masses, position, normal, pieces, outcome } = collision;
    const { roster } = this;
    const slot = roster.find(ids[1]);
    const body = roster.bodies[slot];
    this.captures.add({
      hole: ids[0],
      body: body?.id ?? '',
      name: body?.name ?? '',
      mass: masses[1],
      gas: pieces > 0,
      settled: outcome === 'settled',
      time: Math.min(time, this.simulation.timeline.time),
      direction: normal,
      position,
    });
  }

  /** The camera stays with a body that absorbed the one in the center, or goes to the system. */
  private followSurvivor(): void {
    const { roster, navigator, absorbed } = this;
    this.absorbed = null;
    const { focus } = navigator;
    if (roster.ids[focus] !== 0) return;
    let survivor = absorbed ? roster.find(absorbed.by) : -1;
    const asteroid = absorbed ? absorbed.by - this.firstAsteroid : this.watched;
    if (survivor < 0 && (roster.rockOrder[asteroid] ?? -1) >= 0 && asteroid < this.belt.count) {
      survivor = this.invite(asteroid, '');
    }
    if (survivor >= 0) navigator.transfer(survivor);
    else if (this.exists(this.refuge)) this.visit(this.refuge);
    else this.visitSystem();
    this.refuge = -1;
  }

  /** Updates what depends on the kinds and sizes of the bodies. */
  private measure(): void {
    const { roster, scale, radii, air, reach } = this;
    const { mode } = scale;
    this.heart = 0;
    const stars: { slot: number; luminosity: number }[] = [];
    roster.bodies.forEach((body, slot) => {
      const rock = roster.rocks[slot] ?? -1;
      const shape = body.id === 'bennu' || body.id === 'eros' ? measured[body.id] : null;
      scale.real[slot] = body.radius;
      radii[slot] = seenRadius(roster.laws[slot] ?? ASTEROID_LAW, body.radius, mode);
      scale.planets[slot] = roster.centers[slot] ?? -1;
      this.closest[slot] = body.kind === 'black-hole' ? HOLE_CLOSEST : 0;
      air[slot] = body.kind === 'black-hole' ? HOLE_AIR : airHeight(body.look ?? body.id);
      reach[slot] = rock >= 0 ? this.lookOf(rock).reach : (shape?.reach ?? 1);
      const real = roster.ids[slot] !== 0;
      if (real && body.mass > (roster.bodies[this.heart]?.mass ?? 0)) this.heart = slot;
      if (body.kind === 'star') stars.push({ slot, luminosity: luminosityOf(body) });
    });
    this.stars = stars;
    this.findLamps();
    scale.findHoles(roster.bodies);
    for (let i = 0; i < this.rockRadii.length; i += 1) {
      const radius = roster.rockRadii[i] ?? 0;
      this.rockRadii[i] = radius > 0 ? seenRadius(ASTEROID_LAW, radius, mode) : 0;
    }
    this.debris.clear();
    for (const [id, { rock, law, radius }] of roster.fragments) {
      this.rockRadii[rock] = seenRadius(law, radius, mode);
      this.debris.set(rock, id);
    }
  }

  private findLamps(): void {
    const shining = this.disks.flatMap(({ hole, luminosity }) => {
      const slot = this.roster.find(hole);
      return slot < 0 || luminosity <= 0 ? [] : [{ slot, luminosity }];
    });
    this.lamps = shining.length > 0 ? [...this.stars, ...shining] : this.stars;
  }

  /** Identifiers of the fragments, by their places among the asteroids. */
  private readonly debris = new Map<number, number>();
  private readonly looks = new Map<number, { readonly key: string; readonly look: Appearance }>();

  /** The shape and color of an asteroid that is drawn together with the belt. */
  lookOf(rock: number): Appearance {
    if (rock < this.belt.count) {
      const known = this.looks.get(rock);
      if (known) return known.look;
      const look = describeAppearance(this.belt.data(rock), rock);
      this.looks.set(rock, { key: '', look });
      return look;
    }
    const id = this.debris.get(rock) ?? 0;
    const fragment = this.roster.fragments.get(id);
    const body = fragment ? NOBODY : (this.bodies[this.roster.rocks.indexOf(rock)] ?? NOBODY);
    const key = fragment ? `fragment ${id}` : `${body.id} ${body.radius}`;
    const known = this.looks.get(rock);
    if (known?.key === key) return known.look;
    const seed = fragment ? id : Number(/\d+$/.exec(body.id)?.[0] ?? 0);
    const look = describeAppearance(
      fragment ? describeFragment(fragment) : describeRock(body),
      seed + 100_000,
    );
    this.looks.set(rock, { key, look });
    return look;
  }

  /**
   * A good view of a body, with the camera on its lit side. `phase` is the angle between the light
   * and the camera, in radians: at half a turn the camera sees only the night. `distance` is
   * measured in radii.
   */
  viewOf(index: number, distance?: number, phase = ARRIVAL_PHASE, elevation?: number): Viewpoint {
    const { places } = this;
    const body = this.bodies[index];
    const lamp = this.lampOf(index);
    const x = (places[3 * lamp] ?? 0) - (places[3 * index] ?? 0);
    const y = (places[3 * lamp + 1] ?? 0) - (places[3 * index + 1] ?? 0);
    const z = (places[3 * lamp + 2] ?? 0) - (places[3 * index + 2] ?? 0);
    // A star has no lit side.
    const light = lamp === index ? this.navigator.viewpoint.azimuth - phase : Math.atan2(y, x);
    return {
      azimuth: light + phase,
      elevation:
        elevation ??
        (body?.id === 'saturn'
          ? ringElevation(body.rotation.pole, [x, y, z], light + phase)
          : body?.kind === 'black-hole'
            ? HOLE_ELEVATION
            : ARRIVAL_ELEVATION),
      distance: (this.radii[index] ?? 0) * (distance ?? this.closeView(index)),
    };
  }

  /** Distance of the camera when it arrives at a body, in radii. */
  private closeView(index: number): number {
    const body = this.bodies[index];
    if (body?.kind === 'black-hole') return HOLE_VIEW;
    return body?.id === 'saturn' ? RINGS_VIEW : CLOSE_VIEW * this.fitting(index);
  }

  /** The star that gives most of the light to a body, or the body itself when it has its own. */
  private lampOf(index: number): number {
    const kind = this.bodies[index]?.kind;
    if (kind === 'star' || kind === 'black-hole') return index;
    const distance = (slot: number) =>
      [0, 1, 2].reduce(
        (sum, k) =>
          sum + ((this.places[3 * slot + k] ?? 0) - (this.places[3 * index + k] ?? 0)) ** 2,
        0,
      );
    let [best, most] = [index, 0];
    for (const { slot, luminosity } of this.lamps) {
      const light = luminosity / distance(slot);
      if (light > most) [best, most] = [slot, light];
    }
    return best;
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
    this.navigator.travelTo(this.heart, () => view, slowness);
  }

  /** True when the camera is so far from the star in the center that it sees the whole system. */
  get wide(): boolean {
    const { focus, distance } = this.navigator;
    const own = this.bodies[focus]?.kind === 'black-hole' ? 2 * HOLE_VIEW : 9;
    const near = own * (this.radii[focus] ?? 0);
    // A small world can be smaller than the way from the Sun to the Earth.
    const system = this.options.bodies ? 0 : SYSTEM_VIEW;
    return focus === this.heart && distance > Math.max(system, near);
  }

  /** Shows all the planets. */
  visitSystem(): void {
    const view = this.overview();
    this.navigator.travelTo(this.heart, () => view);
  }

  /**
   * The closest view of the Sun that also has the eight planets inside the image, between the panels
   * of the interface. When the giants
   * are on one side of the Sun, the camera goes to the opposite side and the inner planets are
   * large.
   */
  overview(): Viewpoint {
    const planets = this.bodies.flatMap(({ kind }, i) =>
      kind === 'planet' && i < FIRST_GUEST ? [i] : [],
    );
    const [wide, high] = [this.spread[0] * 0.5, this.spread[1] * 0.72];
    const [c, s] = [Math.cos(OVERVIEW_ELEVATION), Math.sin(OVERVIEW_ELEVATION)];
    let best: Viewpoint = { azimuth: 0, elevation: OVERVIEW_ELEVATION, distance: Infinity };
    for (let degrees = 0; degrees < 360; degrees += 3) {
      const azimuth = degrees * DEGREE;
      const [ca, sa] = [Math.cos(azimuth), Math.sin(azimuth)];
      let distance = OVERVIEW_DISTANCE;
      for (const i of planets) {
        const x = (this.places[3 * i] ?? 0) - (this.places[3 * this.heart] ?? 0);
        const y = (this.places[3 * i + 1] ?? 0) - (this.places[3 * this.heart + 1] ?? 0);
        const z = (this.places[3 * i + 2] ?? 0) - (this.places[3 * this.heart + 2] ?? 0);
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
    this.resized = true;
    const { focus, viewpoint, arrival } = this.navigator;
    const before = this.radii[focus] ?? 1;
    this.scale.mode = mode;
    this.measure();
    this.settling.fill(0);
    const growth = (this.radii[focus] ?? 1) / before;
    this.placeBodies();
    if (arrival) {
      // A journey ends at once, because its distances are the ones of the other sizes.
      this.navigator.jump(focus, arrival());
      return;
    }
    // A view of the whole system is not a view of the Sun.
    const wide = this.wide;
    this.navigator.jump(focus, {
      ...viewpoint,
      distance: viewpoint.distance * (wide ? 1 : growth),
    });
  }

  /** Number and name of each asteroid of the belt, such as "4 Vesta". Downloaded once. */
  asteroidNames(): Promise<readonly string[]> {
    this.names ??= this.belt.names().catch((error: unknown) => {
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
    const known = this.roster.placeOf(asteroid);
    return known >= 0 ? known : this.invite(asteroid, name);
  }

  private invite(asteroid: number, name: string): number {
    const { navigator, roster } = this;
    // Between two of them, both places are in use until the journey stops.
    if (navigator.uses(FIRST_GUEST) && navigator.uses(FIRST_GUEST + 1)) navigator.interrupt();
    // The camera may be leaving the other one.
    const guest = navigator.uses(FIRST_GUEST) ? 1 : 0;
    const body = this.belt.describe(asteroid, name);
    const slot = roster.invite(guest, asteroid, body);
    this.parents[slot] = this.heart;
    this.positions.set(
      this.state
        ? this.rockPositions.subarray(3 * asteroid, 3 * asteroid + 3)
        : new Float64Array(body.position),
      3 * slot,
    );
    this.settling.fill(0, 3 * slot, 3 * slot + 3);
    this.measure();
    this.placeBodies();
    return slot;
  }

  /** Place among the asteroids of a body that has none in the list, or -1. */
  rockOf(id: number): number {
    const native = id - this.firstAsteroid;
    if (native >= 0 && native < this.belt.count) return native;
    return this.roster.fragments.get(id)?.rock ?? -1;
  }

  /** Index in the belt of a body of the list, or -1. */
  beltIndex(index: number): number {
    const rock = this.roster.rocks[index] ?? -1;
    return rock < this.belt.count ? rock : -1;
  }

  /** A body of the list in a state of the simulation. */
  read(state: TimedState, index: number): BodyReading {
    return readAny(state, this.roster.order[index] ?? -1);
  }

  /** True when the last state of the simulation has the body of a place. */
  exists(index: number): boolean {
    return this.state !== null && (this.roster.order[index] ?? -1) >= 0;
  }

  // ------------------------------------------------------------------ edits

  /** What `undo` and `redo` would change, or null. */
  get history(): { readonly undo: string | null; readonly redo: string | null } {
    return {
      undo: this.edits[this.applied - 1]?.label ?? null,
      redo: this.edits[this.applied]?.label ?? null,
    };
  }

  /** True when the bodies are not the ones of the real system anymore. */
  get altered(): boolean {
    const { ids, bodies } = this.roster;
    return (
      NATIVES.some((body, slot) => {
        const now = bodies[slot];
        return now?.id !== body.id || now.mass !== body.mass;
      }) || ids.subarray(FIRST_GUEST + GUESTS).some((id) => id !== 0)
    );
  }

  readonly fullMessage = `There is room for ${MOST_ADDED} new bodies. Remove one of them first`;

  /** How many bodies can still be added. */
  get freePlaces(): number {
    const own = this.roster.ids.subarray(FIRST_GUEST + GUESTS);
    return own.reduce((sum, id) => sum + (id === 0 ? 1 : 0), 0);
  }

  /** An identifier for a body that the user adds. */
  createId(): string {
    this.created += 1;
    return `added-${this.created}`;
  }

  /**
   * Adds a body and returns its place. `center` is the place of the planet of a moon, which is drawn
   * as far from it as the other moons, or -1.
   */
  add(body: KnownBody, center = -1): Promise<number> {
    return this.enqueue(async () => {
      const { roster, scale } = this;
      const slot = roster.freeSlot();
      if (slot < 0) {
        throw new Error(this.fullMessage);
      }
      const rock = body.kind === 'asteroid' ? roster.freeRock() : -1;
      const law = this.lawOf(body, center);
      const change: BodyChange = {
        type: 'add',
        kind: body.mass > MASS_LIMIT ? 'massive' : 'small',
        body: valuesOf(body),
        traits: traitsOf(law, scale.mode, roster.ids[center] ?? 0, 'added'),
        matter: matterOf(body),
      };
      let added = 0;
      await this.change(`Add ${body.name}`, [change], (members, [id = 0]) => {
        added = id;
        // The places of bodies that no longer exist can be used again.
        const free = [...members].filter(
          ([, member]) => member.slot !== slot && (rock < 0 || member.rock !== rock),
        );
        return new Map([...free, [id, { body, law, slot, rock }]]);
      });
      this.positions.set(body.position, 3 * slot);
      roster.admit(added);
      this.parents[slot] = center >= 0 ? center : this.heart;
      this.settling.fill(0, 3 * slot, 3 * slot + 3);
      this.rotation.reset(slot);
      roster.propose(null);
      this.measure();
      this.placeBodies();
      return slot;
    });
  }

  /**
   * Adds many asteroids at once, as one edit. They are drawn as fragments, without a place in the
   * list of bodies. Without a label they are a part of the scene, and no edit.
   */
  addSwarm(label: string | null, bodies: readonly KnownBody[]): Promise<void> {
    return this.enqueue(async () => {
      const changes = bodies.map((body): BodyChange => ({
        type: 'add',
        kind: 'small',
        body: valuesOf(body),
        traits: traitsOf(ASTEROID_LAW, this.scale.mode, 0, 'added'),
        matter: matterOf(body),
      }));
      if (label === null) await this.simulation.edit(changes);
      else await this.change(label, changes, (members) => members);
    });
  }

  /** The size on screen of a new body. The one of a moon depends on its planet. */
  private lawOf(body: KnownBody, center: number): SizeLaw {
    const { roster } = this;
    const planet = roster.bodies[center];
    return sizeLaw(
      body,
      planet && {
        real: planet.radius,
        seen: seenRadius(roster.laws[center] ?? ASTEROID_LAW, planet.radius, 'cinematic'),
      },
    );
  }

  /**
   * Draws a body that does not exist yet, or none. Returns its place in the list, or -1 when there
   * is no room for it.
   */
  propose(body: KnownBody | null, center = -1): number {
    const { roster } = this;
    roster.propose(null);
    const slot = body ? roster.freeSlot() : -1;
    if (body && slot >= 0) {
      const rock = body.kind === 'asteroid' ? roster.freeRock() : -1;
      roster.propose({ body, law: this.lawOf(body, center), slot, rock });
      roster.centers[slot] = center;
      this.rotation.reset(slot);
      this.settling.fill(0, 3 * slot, 3 * slot + 3);
    }
    this.measure();
    if (body && slot >= 0) this.moveProposed(slot, body.position);
    return slot;
  }

  moveProposed(slot: number, position: Triple): void {
    this.positions.set(position, 3 * slot);
    this.placeBodies();
  }

  /**
   * The massive bodies now, for a simulation apart: their places in the list, and their values.
   * `simple` adds the moons to their planets, which allows steps that are ten times longer.
   */
  describeNow(simple: boolean, near = -1): { slots: readonly number[]; system: SystemDescription } {
    const { roster, state, scale } = this;
    const slots = state ? [...roster.massiveSlots].filter((slot) => slot >= 0) : [];
    const massOf = (slot: number) => roster.bodies[slot]?.mass ?? 0;
    const isKept = (slot: number) => {
      const planet = roster.centers[slot] ?? -1;
      return planet < 0 || (planet === near && massOf(slot) > HEAVY_MOON * massOf(planet));
    };
    const kept = simple ? slots.filter(isKept) : slots;
    const massive = kept.map((slot) => {
      const group = simple
        ? slots.filter(
            (other) => other === slot || (roster.centers[other] === slot && !isKept(other)),
          )
        : [slot];
      const readings = group.map((member) => this.read(state as TimedState, member));
      const mass = readings.reduce((sum, body) => sum + body.mass, 0);
      const mean = (field: 'position' | 'velocity') =>
        [0, 1, 2].map(
          (k) => readings.reduce((sum, body) => sum + body.mass * (body[field][k] ?? 0), 0) / mass,
        ) as unknown as Triple;
      const { radius = 0, shape } = roster.bodies[slot] ?? {};
      return { position: mean('position'), velocity: mean('velocity'), mass, radius, shape };
    });
    const traits = kept.map((slot) =>
      traitsOf(
        roster.laws[slot] ?? ASTEROID_LAW,
        scale.mode,
        kept.indexOf(roster.centers[slot] ?? -1) + 1,
        'added',
      ),
    );
    const matter = kept.map((slot) => matterOf(roster.bodies[slot] ?? NOBODY));
    return { slots: kept, system: describeSystem(massive, new Float64Array(0), traits, matter) };
  }

  /** With which radius a new body collides. `center` is an identifier of its simulation. */
  proposedTraits(body: KnownBody, planet: number, center: number): BodyTraits {
    return traitsOf(this.lawOf(body, planet), this.scale.mode, center, 'added');
  }

  /** Changes some values of a body, and returns its place, which can be another one. */
  edit(slot: number, values: BodyEdit): Promise<number> {
    return this.enqueue(async () => {
      const { roster, state, scale } = this;
      const id = roster.ids[slot] ?? 0;
      const old = roster.bodies[slot];
      if (!old || !state || id === 0) throw new Error('This body does not exist anymore');
      const reading = this.read(state, slot);
      const mass = values.mass ?? old.mass;
      const hole = old.kind === 'black-hole';
      const radius = hole ? horizonRadius(mass) : (values.radius ?? old.radius);
      const growth = radius / old.radius;
      const [a, b, c] = old.axes;
      let body: KnownBody = {
        ...old,
        position: reading.position,
        velocity: reading.velocity,
        axes: [a * growth, b * growth, c * growth],
        ...values,
        radius,
      };
      const law = hole ? this.lawOf(body, -1) : (roster.laws[slot] ?? ASTEROID_LAW);
      const rock = roster.rocks[slot] ?? -1;
      // An asteroid of the belt that changes has its own place, because the others are temporary.
      const guest = slot >= FIRST_GUEST && slot < FIRST_GUEST + GUESTS;
      const place = guest ? roster.freeSlot() : slot;
      if (place < 0) throw new Error(`There is room for ${MOST_ADDED} changed asteroids`);
      const { name, ...physical } = values;
      const changes: BodyChange[] = [];
      if (Object.keys(physical).length > 0) {
        const massive = body.mass > MASS_LIMIT || (!body.added && reading.kind === 'massive');
        const kind = massive ? 'massive' : 'small';
        if (kind !== reading.kind) changes.push({ type: 'kind', id, kind });
        const different =
          Math.abs(growth - 1) > SAME_SHAPE || Math.abs(body.mass / old.mass - 1) > SAME_SHAPE;
        const round = different && kind === 'massive';
        if (different) body = { ...body, shape: undefined };
        changes.push(
          { type: 'set', id, body: { ...valuesOf(body), shape: round ? null : undefined } },
          {
            type: 'traits',
            firstId: id,
            traits: [traitsOf(law, scale.mode, this.familyOf(slot, body), 'added')],
          },
          { type: 'matter', id, matter: matterOf(body) },
        );
        // A disk that is fed keeps its part of the limit of the new mass.
        const disk = hole && growth !== 1 && this.disks.find((one) => one.hole === id && one.fed);
        if (disk) changes.push({ type: 'disk', id, disk: diskFor(mass, disk.strength, disk.axis) });
      }
      await this.change(`Change ${name ?? old.name}`, changes, (members) =>
        new Map(members).set(id, { body, law, slot: place, rock }),
      );
      if (guest) {
        roster.dismiss(slot);
        this.places.copyWithin(3 * place, 3 * slot, 3 * slot + 3);
        this.positions.copyWithin(3 * place, 3 * slot, 3 * slot + 3);
      }
      roster.admit(id);
      this.measure();
      if (guest && this.navigator.uses(slot)) this.navigator.transfer(place);
      else if ((growth !== 1 || values.enlarged) && this.navigator.focus === place) {
        if (hole) this.navigator.reframe(HOLE_NEAR, HOLE_VIEW);
        else this.navigator.reframe();
      }
      return place;
    });
  }

  /** Gives a black hole a disk that is always fed, or takes its disk away. */
  setDisk(slot: number, level: DiskLevel): Promise<void> {
    return this.enqueue(async () => {
      const { roster } = this;
      const id = roster.ids[slot] ?? 0;
      const body = roster.bodies[slot];
      if (body?.kind !== 'black-hole' || id === 0) return;
      const old = this.disks.find(({ hole }) => hole === id);
      const view = this.navigator.focus === slot ? this.navigator.viewpoint : null;
      const disk = diskFor(body.mass, DISK_LEVELS[level], old?.axis ?? axisFor(view));
      await this.change(
        disk ? `Give ${body.name} a disk` : `Remove the disk of ${body.name}`,
        [{ type: 'disk', id, disk }],
        (members) => members,
      );
    });
  }

  /**
   * Puts a black hole with the same mass, place and velocity where a star is. For the simulation it
   * is the same body, so the camera stays with it.
   */
  collapse(slot: number): Promise<void> {
    return this.enqueue(async () => {
      const { roster, state, scale, navigator } = this;
      const id = roster.ids[slot] ?? 0;
      const star = roster.bodies[slot];
      if (star?.kind !== 'star' || !state || id === 0) return;
      const { position, velocity, mass } = this.read(state, slot);
      const radius = horizonRadius(mass);
      const body: KnownBody = {
        id: this.createId(),
        name: `Black hole ${star.name}`,
        kind: 'black-hole',
        parent: star.parent,
        added: true,
        mass,
        radius,
        axes: [radius, radius, radius],
        position,
        velocity,
        rotation: { pole: [0, 0, 1], meridian: [1, 0, 0], speed: 0 },
      };
      const law = this.lawOf(body, -1);
      const changes: BodyChange[] = [
        { type: 'set', id, body: { ...valuesOf(body), shape: null } },
        { type: 'traits', firstId: id, traits: [traitsOf(law, scale.mode, 0, 'added')] },
        { type: 'matter', id, matter: matterOf(body) },
      ];
      await this.change(`Replace ${star.name}`, changes, (members) =>
        new Map(members).set(id, { body, law, slot, rock: -1 }),
      );
      roster.admit(id);
      this.rotation.reset(slot);
      this.measure();
      if (navigator.focus === slot) navigator.reframe(HOLE_NEAR, HOLE_VIEW);
    });
  }

  /** Removes a body. A camera with it goes to the planet of a moon, or to the system. */
  remove(slot: number): Promise<void> {
    return this.enqueue(async () => {
      const { roster, navigator } = this;
      const id = roster.ids[slot] ?? 0;
      const body = roster.bodies[slot];
      if (!body || id === 0) return;
      const moon = body.kind === 'moon' && navigator.focus === slot;
      this.refuge = moon ? (this.parents[slot] ?? -1) : -1;
      await this.change(`Remove ${body.name}`, [{ type: 'remove', id }], (members) => members);
    });
  }

  undo(): Promise<void> {
    return this.travel('undo');
  }

  redo(): Promise<void> {
    return this.travel('redo');
  }

  /** Goes to the exact state before the last edit, or after the next one, and pauses. */
  private travel(direction: 'undo' | 'redo'): Promise<void> {
    return this.enqueue(async () => {
      const back = direction === 'undo';
      const edit = this.edits[back ? this.applied - 1 : this.applied];
      if (!edit) return;
      this.clock.hold();
      await (back ? this.simulation.undo() : this.simulation.redo());
      this.applied += back ? -1 : 1;
      this.roster.members = back ? edit.before : edit.after;
      // The state that returns has the sizes of the mode that it had.
      this.resized ||= edit.mode !== this.scale.mode;
    });
  }

  private async change(
    label: string,
    changes: readonly BodyChange[],
    update: (members: Registry, added: readonly number[]) => Registry,
  ): Promise<void> {
    const { roster, edits } = this;
    const before = roster.members;
    const added = await this.simulation.edit(changes, 'record');
    const after = (roster.members = update(before, added));
    edits.splice(this.applied);
    edits.push({ label, before, after, mode: this.scale.mode });
    if (edits.length > HISTORY_LENGTH) edits.shift();
    this.applied = edits.length;
  }

  private enqueue<T>(action: () => Promise<T>): Promise<T> {
    const next = this.changing.then(action);
    this.changing = next.catch(() => undefined);
    return next;
  }

  /** Identifier of the planet of a moon while it is still the body with the strongest tide on it. */
  private familyOf(slot: number, body: KnownBody): number {
    const { roster, state } = this;
    const center = roster.centers[slot] ?? -1;
    if (center < 0 || !state) return 0;
    const reading = { ...this.read(state, slot), position: body.position, mass: body.mass };
    const parent = roster.massiveSlots[findParent(state, reading)] ?? -1;
    return parent === center ? (roster.ids[center] ?? 0) : 0;
  }

  dispose(): void {
    this.simulation.dispose();
  }

  /** Tells the simulation which sizes are on screen, which needs a state to continue from. */
  private resizeSimulation(): void {
    if (!this.resized) return;
    this.resized = false;
    const { list, roster, scale } = this;
    if (!list) return;
    // Gas has no surface.
    const small = list.small.ids.filter((_, i) => list.small.origin[i] !== STREAM);
    const ids = new Int32Array([...list.massive.ids, ...small]);
    const laws = Array.from(ids, (id) => roster.lawOf(id));
    const real = scale.mode === 'real';
    const scales = Float64Array.from(laws, (law) => (real ? 0 : law.scale));
    const powers = Float64Array.from(laws, (law) => (real ? 0 : law.power));
    this.adjust({ type: 'sizes', ids, scales, powers });
  }

  /** A change that is not an edit of the user, and that cannot be undone. */
  private adjust(change: BodyChange): void {
    this.simulation.edit([change]).catch((error: unknown) => this.options.onProblem(String(error)));
  }

  private updateParents(state: TimedState): void {
    const { roster, parents } = this;
    for (let slot = 0; slot < parents.length; slot += 1) {
      const parent = this.exists(slot) ? findParent(state, this.read(state, slot)) : -1;
      parents[slot] = roster.massiveSlots[parent] ?? -1;
    }
  }
}

const valuesOf = ({ position, velocity, mass, radius }: KnownBody) => ({
  position,
  velocity,
  mass,
  radius,
});

/** What the page knows about the bodies of a saved simulation. */
const listOf = ({ count, ids, values, center, origin, material, spin }: SavedGroup): BodyGroup => ({
  count,
  ids,
  mass: Float64Array.from({ length: count }, (_, i) => values[8 * i + 6] ?? 0),
  radius: Float64Array.from({ length: count }, (_, i) => values[8 * i + 7] ?? 0),
  center,
  origin,
  material,
  spin,
});

/** Their positions, as x, y and z. */
const placesOf = ({ count, values }: SavedGroup): Float64Array<ArrayBuffer> =>
  Float64Array.from({ length: 3 * count }, (_, k) => values[8 * Math.floor(k / 3) + (k % 3)] ?? 0);

const KILOMETERS_PER_AU = 149_597_870.7;

const value = <T>(v: T) => ({ value: v, measured: false });

/** A new fragment is angular, also when it is so large that gravity will make it round. */
const LARGEST_ANGULAR = 100;
/** Ice is much brighter than rock. */
const FRAGMENT_ALBEDO = {
  rock: 0.18,
  carbon: 0.06,
  metal: 0.16,
  ice: 0.5,
  gas: 0.3,
  plasma: 0.5,
  hole: 0,
};

/** Data of a fragment, in the form of the ones of the belt. */
function describeFragment({ radius, material }: Fragment): AsteroidData {
  const surface = material === 'metal' ? 'metal' : material === 'rock' ? 'stony' : 'carbon';
  const diameter = Math.min(2 * radius * KILOMETERS_PER_AU, LARGEST_ANGULAR);
  return {
    diameter: { ...value(diameter), error: null },
    mass: value(0),
    albedo: value(FRAGMENT_ALBEDO[material]),
    surface: value(surface),
    period: null,
  };
}

/** Data of an asteroid that the user added, in the form of the ones of the belt. */
function describeRock(body: KnownBody): AsteroidData {
  const material = body.radius > 0 ? materialOf(body) : 'rock';
  const surface = material === 'metal' ? 'metal' : material === 'carbon' ? 'carbon' : 'stony';
  return {
    diameter: { ...value(2 * body.radius * KILOMETERS_PER_AU), error: null },
    mass: value(body.mass),
    albedo: value(densityOf(body) < 1.6 ? 0.06 : 0.2),
    surface: value(surface),
    period: null,
  };
}
