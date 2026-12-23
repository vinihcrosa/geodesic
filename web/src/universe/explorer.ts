import type { AsteroidData } from '../sim/belt';
import { GRAVITY } from '../sim/core';
import { ORBIT_VALUES, WARNINGS, type Warning } from '../sim/messages';
import { describeGroup } from '../sim/orbit-path';
import type { KnownBody } from '../sim/systems';
import type { Disk, DiskColors } from './accretion';
import { meanSpacing, planTour } from './belt-tour';
import type { Captured } from './captures';
import type { Camera, Lesson } from './lessons';
import type { GravityControls } from './gravity-controls';
import { Launcher } from './launcher';
import type { BodyClock } from './local-clocks';
import { Workshop } from './workshop';
import { readScene, writeScene, type SavedScene } from './saved-scene';
import { ROOM, type World } from './world';

const DEGREE = Math.PI / 180;
/** Turn of the camera before the user takes control, in radians per second. */
const DRIFT = 0.012;

/** Focus of the camera without a body: the whole system, and the whole asteroid belt. */
export const SYSTEM = -1;
export const BELT = -2;

/** How much slower than the other journeys the guided path is. */
const TOUR_SLOWNESS = 2;
/** Seconds next to each asteroid of the path, and turn around it, in radians per second. */
const TOUR_STAY = 7;
const TOUR_TURN = 0.05;
/** Views of the path: angle to the light and elevation, in degrees, and distance in radii. */
const TOUR_VIEWS = [
  [52, 10, 3.6],
  [-68, -14, 3.4],
  [80, 18, 3.8],
  [-45, 6, 3.2],
  [96, -10, 3.8],
  [-60, 24, 3.4],
] as const;
/** Results of a search in the names of the belt. */
const MOST_FOUND = 40;

/** An asteroid of the belt in a list. */
export interface AsteroidEntry {
  /** Its place in the belt. */
  readonly asteroid: number;
  readonly number: string;
  readonly name: string;
}

/** Data of an asteroid of the belt. Lengths are in AU and angles in radians. */
export interface AsteroidDetails extends AsteroidData {
  readonly axis: number;
  readonly eccentricity: number;
  readonly inclination: number;
}

/** The guided path through the belt: asteroid `step` of `steps`, from 1. */
export interface TourState {
  readonly step: number;
  readonly steps: number;
}

/** Place of the body on the page behind the title, from the center to the right and up. */
const TITLE_SHIFT = [0.13, 0.07] as const;

/** What changes while the user looks at a body. */
export interface BodyMotion {
  /** Distance to the center of the body that it orbits, in AU, and speed around it, in AU per day. */
  readonly distance: number;
  readonly speed: number;
  /** Duration of an orbit, in days. */
  readonly period: number;
  /** Distance to the Sun, in AU. */
  readonly fromSun: number;
}

/** What the interface needs from the world: the bodies, where the camera goes and their motion. */
export class Explorer {
  /** Creates, changes and removes bodies. */
  readonly workshop: Workshop;
  /** Places new bodies with the pointer. */
  readonly launcher: Launcher;
  /** Shows another world in the page. The scene sets it. */
  replace: ((saved: SavedScene) => Promise<void>) | null = null;
  private hiddenLines = false;
  private presenting = false;
  private framing = 0;
  private readonly world: World;
  /** Destination of the current journey, with -1 for the whole system. */
  private destination = SYSTEM;
  private path: { stops: readonly AsteroidEntry[]; at: number; stayed: number } | null = null;
  /** See `Navigator.commands`, when the last step of the path started. */
  private commands = 0;
  private spacing: number | null = null;

  /** The small world of the page, until the user changes it. */
  lesson: Lesson | null = null;
  /** The camera moves alone to the first view, and the interface waits. */
  introducing = false;
  /** The body around which one of the cameras of the scene is, or -1. */
  private posing = -1;

  constructor(world: World) {
    this.world = world;
    this.workshop = new Workshop(world);
    this.launcher = new Launcher(world);
  }

  /** The file of a saved scene with this moment, and when it was saved. */
  async saveScene(name: string): Promise<{ readonly text: string; readonly saved: string }> {
    const scene = await this.world.save(name);
    return { text: writeScene(scene), saved: scene.saved };
  }

  /** Opens a file and returns its name. If it is not possible, this scene continues. */
  async openScene(text: string): Promise<string> {
    const scene = readScene(text, ROOM);
    this.launcher.cancel();
    await this.replace?.(scene);
    return scene.name;
  }

  /** True without names and orbits, for clean images. */
  get clean(): boolean {
    return this.hiddenLines || this.presenting || this.introducing;
  }

  setClean(clean: boolean): void {
    this.hiddenLines = clean;
  }

  /** Behind the title of the application, the camera turns slowly and leaves place for the text. */
  setPresenting(presenting: boolean): void {
    this.presenting = presenting;
    if (presenting) this.framing = 1;
  }

  /** Movement of the image to the right and up, as a part of the page. */
  get shift(): readonly [number, number] {
    const part = this.framing * this.framing * (3 - 2 * this.framing);
    return [TITLE_SHIFT[0] * part, TITLE_SHIFT[1] * part];
  }

  /** Which views of gravity are visible. */
  get gravity(): GravityControls {
    return this.world.gravity;
  }

  get bodies(): readonly KnownBody[] {
    return this.world.bodies;
  }

  /** Different after each change of the bodies. */
  get version(): number {
    return this.world.roster.version;
  }

  /** Why the motion around a black hole is not exact now. */
  get warnings(): readonly Warning[] {
    const bits = this.world.state?.warnings ?? 0;
    return WARNINGS.filter((_, i) => (bits >> i) & 1);
  }

  /** What a black hole captured, or null when it was nothing. */
  captured(index: number): Captured | null {
    return this.world.captures.of(this.world.roster.ids[index] ?? 0);
  }

  get diskColors(): DiskColors {
    return this.world.diskColors;
  }

  colorDisks(colors: DiskColors): void {
    this.world.diskColors = colors;
  }

  /** The disk of a black hole, or null without one. */
  disk(index: number): Disk | null {
    const id = this.world.roster.ids[index] ?? 0;
    return this.world.disks.find(({ hole }) => hole === id) ?? null;
  }

  /** The clocks that travel with some bodies. */
  get clocks(): readonly BodyClock[] {
    return this.world.clocks.list;
  }

  /** True for the bodies that can have a clock. The one of a black hole would mean nothing. */
  canHaveClock(index: number): boolean {
    const { ids } = this.world.roster;
    return (ids[index] ?? 0) !== 0 && this.bodies[index]?.kind !== 'black-hole';
  }

  hasClock(index: number): boolean {
    return this.world.clocks.has(this.world.roster.ids[index] ?? 0);
  }

  /** Gives a clock to a body, or takes it away. */
  toggleClock(index: number): void {
    const id = this.world.roster.ids[index] ?? 0;
    if (this.hasClock(index)) this.world.clocks.remove(id);
    else if (this.canHaveClock(index)) this.world.clocks.add(id, this.bodies[index]?.name ?? '');
  }

  removeClock(id: number): void {
    this.world.clocks.remove(id);
  }

  /** Index of the heaviest body, in the center of the system. */
  get heart(): number {
    return this.world.heart;
  }

  /** True for the bodies that are always in the list, and not only while the camera is there. */
  listed(index: number): boolean {
    const { ids, members, bodies } = this.world.roster;
    return members.has(ids[index] ?? 0) || bodies[index]?.formed === true;
  }

  /** True when the user added, changed or removed something, or an impact did. */
  get altered(): boolean {
    return this.world.altered;
  }

  /** Index of the body in the center, or `SYSTEM` or `BELT` for a view of all of it. */
  get focus(): number {
    const { navigator, heart, wide } = this.world;
    const { focus, travelling } = navigator;
    // The text of the scene stays next to its own cameras.
    if (this.posing === focus) return SYSTEM;
    // The world moves the camera too, when the body in the center disappears.
    if (travelling ? focus === this.destination || focus !== heart : !wide) {
      return focus;
    }
    return this.destination === BELT ? BELT : SYSTEM;
  }

  /** Shows a small world, with its text next to it. */
  begin(lesson: Lesson): void {
    this.lesson = lesson;
    if (lesson.cameras) this.posing = this.world.heart;
  }

  /** Travels to one of the cameras of the scene. */
  show({ body, azimuth, turn = 0, elevation, distance }: Camera): void {
    const { world } = this;
    const { heart, navigator, places, radii } = world;
    const index = body === undefined ? heart : world.bodies.findIndex(({ name }) => name === body);
    if (index < 0 || !world.exists(index)) return;
    this.path = null;
    this.destination = SYSTEM;
    this.posing = index;
    navigator.commands += 1;
    navigator.travelTo(index, () => {
      const [dx, dy] = [0, 1].map(
        (k) => (places[3 * heart + k] ?? 0) - (places[3 * index + k] ?? 0),
      );
      const towards = Math.atan2(dy ?? 0, dx ?? 0) + turn * DEGREE;
      return {
        azimuth: azimuth === undefined ? towards : azimuth * DEGREE,
        elevation: elevation * DEGREE,
        distance: index === heart ? distance : distance * (radii[index] ?? 0),
      };
    });
  }

  visit(index: number): void {
    this.path = null;
    this.posing = -1;
    this.destination = index;
    if (index === BELT) this.world.visitBelt();
    else if (index === SYSTEM) this.world.visitSystem();
    else this.world.visit(index);
  }

  /** Starts with the belt, without a journey. */
  jumpToBelt(): void {
    this.destination = BELT;
    this.world.navigator.jump(this.world.heart, this.world.beltView());
  }

  /** Travels to an asteroid of the belt. */
  visitAsteroid({ asteroid, number, name }: AsteroidEntry): void {
    this.visit(this.world.follow(asteroid, `${number} ${name}`));
  }

  update(seconds: number): void {
    const { navigator } = this.world;
    const still = navigator.reducedMotion();
    if (this.presenting && !still) navigator.turn(DRIFT * seconds);
    if (!this.presenting) this.framing = still ? 0 : Math.max(this.framing - seconds / 1.6, 0);
    this.followPath(seconds, still);
    this.launcher.update(seconds);
  }

  /** Asteroids of the belt in the simulation. */
  get asteroidCount(): number {
    return this.world.belt.count;
  }

  /** The belt is not the real one: it goes around a black hole. */
  get beltInvented(): boolean {
    return this.world.belt.invented !== undefined;
  }

  /** The asteroid of the belt at a place of `bodies`, or null for the other bodies. */
  asteroid(index: number): AsteroidDetails | null {
    const { belt } = this.world;
    const asteroid = this.world.beltIndex(index);
    // Its data is not valid after a change of the user.
    const { ids, members } = this.world.roster;
    if (asteroid < 0 || members.has(ids[index] ?? 0)) return null;
    const [axis = 0, eccentricity = 0, inclination = 0] = belt.orbits.subarray(
      ORBIT_VALUES * asteroid,
      ORBIT_VALUES * asteroid + 3,
    );
    return { ...belt.data(asteroid), axis, eccentricity, inclination };
  }

  /** The asteroid with this place in the belt. */
  async findAsteroid(asteroid: number): Promise<AsteroidEntry | null> {
    return describeName((await this.world.asteroidNames())[asteroid] ?? '', asteroid);
  }

  /** Asteroids with some numbers, in the same order. */
  async listAsteroids(numbers: readonly number[]): Promise<readonly AsteroidEntry[]> {
    const names = await this.world.asteroidNames();
    return numbers.flatMap((number) => {
      const asteroid = names.findIndex((name) => name.startsWith(`${number} `));
      return describeName(names[asteroid] ?? '', asteroid) ?? [];
    });
  }

  /** Asteroids whose number or name starts with a text. The exact ones and the largest come first. */
  async searchAsteroids(text: string): Promise<readonly AsteroidEntry[]> {
    return searchNames(await this.world.asteroidNames(), text);
  }

  /** Mean distance between an asteroid and the closest one, in AU, calculated once. */
  get asteroidSpacing(): number {
    if (!this.world.state) return NaN;
    this.spacing ??= meanSpacing(this.world.beltPositions);
    return this.spacing;
  }

  /** In real mode, shows where the asteroids are with points that do not have their size. */
  get marked(): boolean {
    return this.world.marked;
  }

  mark(marked: boolean): void {
    this.world.marked = marked;
  }

  /** True when nothing gives light to the bodies. */
  get unlit(): boolean {
    return this.world.lamps.length === 0;
  }

  /** How many black holes there are now. */
  get holeCount(): number {
    return this.bodies.filter(({ kind }, i) => kind === 'black-hole' && this.world.exists(i))
      .length;
  }

  /** The hole that the user chose to bend light, or -1 for the one that looks largest. */
  get bending(): number {
    const { bending, roster } = this.world;
    return bending === 0 ? -1 : roster.find(bending);
  }

  /** Bends light around this hole, or with -1 around the one that looks largest. */
  bend(index: number): void {
    this.world.bending = index < 0 ? 0 : (this.world.roster.ids[index] ?? 0);
  }

  /** Shows the distances that matter around the black holes. */
  get holesMarked(): boolean {
    return this.world.holesMarked;
  }

  markHoles(marked: boolean): void {
    this.world.holesMarked = marked;
  }

  /** The guided path, or null when it is not active. */
  get tour(): TourState | null {
    const { path } = this;
    return path && { step: Math.min(path.at + 1, path.stops.length), steps: path.stops.length };
  }

  /**
   * Flies between some asteroids that are close to each other now, and ends with a view of the
   * belt. Any movement of the user stops it.
   */
  async startTour(): Promise<void> {
    const { world } = this;
    const names = await world.asteroidNames();
    const stops = planTour(world.beltPositions, (i) => world.belt.data(i)).flatMap((asteroid) =>
      (world.beltRadii[asteroid] ?? 0) > 0
        ? (describeName(names[asteroid] ?? '', asteroid) ?? [])
        : [],
    );
    if (stops.length === 0) return;
    this.path = { stops, at: 0, stayed: 0 };
    this.travelPath();
  }

  stopTour(): void {
    this.path = null;
  }

  private travelPath(): void {
    const { path, world } = this;
    if (!path) return;
    const stop = path.stops[path.at];
    path.stayed = 0;
    if (stop) {
      const index = world.follow(stop.asteroid, `${stop.number} ${stop.name}`);
      const [phase, elevation, distance] = TOUR_VIEWS[path.at % TOUR_VIEWS.length] ?? [50, 10, 4];
      this.destination = index;
      world.navigator.travelTo(
        index,
        () =>
          world.viewOf(index, distance * world.fitting(index), phase * DEGREE, elevation * DEGREE),
        TOUR_SLOWNESS,
      );
    } else {
      this.path = null;
      this.destination = BELT;
      world.visitBelt(TOUR_SLOWNESS);
    }
    this.commands = world.navigator.commands;
  }

  private followPath(seconds: number, still: boolean): void {
    const { path } = this;
    const { navigator } = this.world;
    if (!path) return;
    if (navigator.commands !== this.commands) {
      this.path = null; // The user has the camera now.
      return;
    }
    if (navigator.travelling) return;
    if (!still) navigator.turn(TOUR_TURN * seconds);
    path.stayed += seconds;
    if (path.stayed < TOUR_STAY) return;
    path.at += 1;
    this.travelPath();
  }

  /** How many times larger than the real size a body is on screen. */
  enlargement(index: number): number {
    return (this.world.radii[index] ?? 0) / (this.bodies[index]?.radius ?? 1);
  }

  /** The motion of a body, or null for the Sun and before the first state of the simulation. */
  motion(index: number): BodyMotion | null {
    const { state, parents, positions } = this.world;
    const parent = parents[index] ?? -1;
    if (!state || parent < 0 || !this.world.exists(index) || !this.world.exists(parent))
      return null;
    const body = this.world.read(state, index);
    const other = this.world.read(state, parent);
    const apart = (i: number) =>
      Math.hypot(
        ...[0, 1, 2].map((k) => (positions[3 * index + k] ?? 0) - (positions[3 * i + k] ?? 0)),
      );
    const orbit = describeGroup((i) => this.world.read(state, i), parents, positions, index);
    // Half of the longest axis, from the energy of the orbit.
    const axis =
      1 / (2 / Math.hypot(...orbit.position) - Math.hypot(...orbit.velocity) ** 2 / orbit.mu);
    return {
      distance: apart(parent),
      speed: Math.hypot(...body.velocity.map((v, k) => v - (other.velocity[k] ?? 0))),
      period: axis > 0 ? 2 * Math.PI * Math.sqrt(axis ** 3 / orbit.mu) : Infinity,
      fromSun: apart(this.world.heart),
    };
  }
}

/** Gravity on the surface of a body compared with the one of the Earth. */
export function surfaceGravity(
  body: Pick<KnownBody, 'mass' | 'radius'>,
  earth: Pick<KnownBody, 'mass' | 'radius'>,
): number {
  const pull = ({ mass, radius }: Pick<KnownBody, 'mass' | 'radius'>) =>
    (GRAVITY * mass) / radius ** 2;
  return pull(body) / pull(earth);
}

/** Reads a name of the files, such as "4 Vesta". Some asteroids only have a number. */
function describeName(text: string, asteroid: number): AsteroidEntry | null {
  const [, number, name] = /^(\d+)(?: (.+))?$/.exec(text) ?? [];
  return number ? { asteroid, number, name: name ?? number } : null;
}

/** See `Explorer.searchAsteroids`. The names are in order of brightness. */
export function searchNames(names: readonly string[], text: string): readonly AsteroidEntry[] {
  const wanted = text.trim().toLowerCase();
  if (!wanted) return [];
  const [exact, others]: [AsteroidEntry[], AsteroidEntry[]] = [[], []];
  names.forEach((full, asteroid) => {
    const lower = full.toLowerCase();
    if (!lower.includes(wanted)) return;
    const entry = describeName(full, asteroid);
    if (!entry) return;
    const name = entry.name.toLowerCase();
    if (entry.number === wanted || name === wanted || lower === wanted) exact.push(entry);
    else if (lower.startsWith(wanted) || name.split(' ').some((word) => word.startsWith(wanted))) {
      others.push(entry);
    }
  });
  return [...exact, ...others].slice(0, MOST_FOUND);
}
