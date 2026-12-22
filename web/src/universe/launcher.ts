import { GRAVITY } from '../sim/core';
import type { PathMessage, Triple } from '../sim/messages';
import { PathClient } from '../sim/path-client';
import type { KnownBody } from '../sim/systems';
import { circularSpeed, createBody, holeOrbitSpeed, type BodyType } from './body-types';
import { matterOf } from './matter';
import { gatherDistance } from './scale';
import { EDGE } from './validation';
import { MASS_LIMIT, type World } from './world';

/** Length of the drag that gives the speed of a circular orbit, in pixels of the page. */
const UNIT_DRAG = 120;
/** A shorter drag is a click. */
const SHORTEST_DRAG = 8;
/** Next to a planet, that length crosses the distance to it in this time or less, in days. */
const CROSSING = 12;
/** Orbits up to this part of the Hill radius are stable, and a click near a planet creates one. */
const STABLE = 0.35;
/** A moon has to be lighter than its planet, by this factor. */
const LIGHTER = 3;
const YEAR = 365.25;
const LONGEST_PATH = 30 * YEAR;
const LONGEST_VISIT = 2 * YEAR;
/** Farther than this, a path that does not return ends, in AU. */
const AWAY = 60;
/** With shorter paths the moons are calculated one by one, in days. */
const WITH_MOONS = 40;
/** A pass closer than this many visible radii is worth a mark. */
const CLOSE_PASS = 12;
/** Height of the camera when it starts, and its distance in radii of the planet and in AU. */
const VIEW_ELEVATION = (52 * Math.PI) / 180;
const PLANET_VIEW = 15;
const SYSTEM_VIEW = [5.5, 60] as const;
/** Seconds that the path stays after the launch. */
const FADING = 3;

const add = (a: Triple, b: Triple, times = 1): Triple => [
  a[0] + times * b[0],
  a[1] + times * b[1],
  a[2] + times * b[2],
];
const lengthOf = (v: Triple) => Math.hypot(...v);
const triple = (values: ArrayLike<number>, index: number): Triple => [
  values[3 * index] ?? 0,
  values[3 * index + 1] ?? 0,
  values[3 * index + 2] ?? 0,
];

/** What the interface says while the user chooses a place. Lengths in AU, times in days. */
export interface LaunchReport {
  readonly name: string;
  /** Launched with a drag, or in a circular orbit with a click. */
  readonly thrown: boolean;
  /** The body that distance and speed refer to. */
  readonly reference: string;
  readonly distance: number;
  readonly speed: number;
  /** Compared with the speed of a circular orbit. */
  readonly ratio: number;
  /** Duration of the orbit, or null when it does not return. */
  readonly period: number | null;
  readonly impact: {
    readonly name: string;
    readonly time: number;
    readonly speed: number;
    readonly captured: boolean;
    readonly torn: boolean;
    readonly distance: number;
  } | null;
  readonly closest: {
    readonly name: string;
    readonly time: number;
    readonly distance: number;
  } | null;
  /** Why it cannot be there. */
  readonly problem: string | null;
}

/** The path to draw: its points are relative to the place of a body. */
export interface LaunchPath {
  readonly path: PathMessage;
  /** Place in the list of the body that the path refers to, and of the one that is launched. */
  readonly reference: number;
  readonly slot: number;
  /** Places in the list of the bodies of the path. */
  readonly slots: readonly number[];
  /** The pass to mark, as an index of `closest`, or -1. */
  readonly closest: number;
  readonly opacity: number;
}

interface Plan {
  readonly body: KnownBody;
  /** Place in the list of the planet, for a moon, or -1. */
  readonly center: number;
  readonly reference: number;
  readonly thrown: boolean;
  readonly report: Omit<LaunchReport, 'impact' | 'closest'>;
}

/**
 * Places a new body with the pointer. A click puts it in a circular orbit, and a drag throws it.
 * Time waits meanwhile, and a simulation apart shows where it will go.
 */
export class Launcher {
  private readonly world: World;
  private client: PathClient | null = null;
  private type: BodyType | null = null;
  private model: KnownBody | null = null;
  private slot = -1;
  /** Which kind of body is drawn: moons and planets have different sizes. */
  private drawn = '';
  private plan: Plan | null = null;
  /** The body that the camera looks at, or the center of the system. */
  private around = 0;
  private point: Triple | null = null;
  /** Where the user pressed, and how far the pointer is from there in pixels. */
  private pressed: { readonly point: Triple; drag: number } | null = null;
  private asked = '';
  private slots: readonly number[] = [];
  private resume = false;
  private launching = false;
  private fading = 0;
  private last: LaunchPath | null = null;

  constructor(world: World) {
    this.world = world;
  }

  get active(): boolean {
    return this.type !== null;
  }

  /** Paths received from the other simulation, for measurements. */
  get answers(): number {
    return this.client?.answers ?? 0;
  }

  /** Starts to place a body of some type. The camera goes to a view where a place can be chosen. */
  begin(type: BodyType): void {
    const { world } = this;
    if (world.freePlaces === 0) throw new Error(world.fullMessage);
    if (!this.active) this.resume = world.clock.continues;
    world.clock.pause();
    this.client ??= new PathClient();
    this.client.clear();
    this.type = type;
    this.model = createBody(type, world.createId(), new Set(world.bodies.map(({ name }) => name)));
    this.plan = this.point = this.pressed = this.last = null;
    this.drawn = this.asked = '';
    this.around = this.findAround();
    this.showFromAbove();
  }

  cancel(): void {
    if (!this.active || this.launching) return;
    this.world.propose(null);
    this.stop();
    this.last = null;
  }

  /**
   * Follows the pointer: a line of sight from the camera, in the coordinates of the page. `drag` is
   * the distance from the place where the user pressed, in pixels.
   */
  aim(camera: Triple, direction: Triple, drag = 0): void {
    const { world, pressed } = this;
    if (!this.active || this.launching || !world.state) return;
    const origin = triple(world.places, this.around);
    const along = (origin[2] - camera[2]) / direction[2];
    const reach = Math.min(2.5 * world.navigator.distance, 0.9 * EDGE);
    if (Number.isFinite(along) && along > 0) {
      const offset = add(add(camera, direction, along), origin, -1);
      const distance = lengthOf(offset);
      this.point = add(origin, offset, distance > reach ? reach / distance : 1);
    }
    if (!this.point) return;
    if (pressed) pressed.drag = drag;
    const thrown = pressed !== null && pressed.drag >= SHORTEST_DRAG;
    this.show(thrown ? this.planThrow(pressed) : this.planOrbit(pressed?.point ?? this.point));
  }

  press(): void {
    if (this.point) this.pressed = { point: this.point, drag: 0 };
  }

  /** Forgets a drag, for example because a second finger moves the camera. */
  release(): void {
    this.pressed = null;
  }

  /** Launches the body with the values on screen. Returns its place, or -1 if it cannot be there. */
  async launch(): Promise<number> {
    const { plan, world } = this;
    this.pressed = null;
    if (!plan || this.launching || plan.report.problem) return -1;
    this.last = this.drawing;
    this.fading = FADING;
    this.launching = true;
    try {
      return await world.add(plan.body, plan.center);
    } finally {
      world.propose(null);
      this.stop();
    }
  }

  update(seconds: number): void {
    if (!this.active && this.fading > 0) this.fading -= seconds;
    if (this.active || this.fading > 0) return;
    this.last = null;
  }

  /** The path on screen: the one of the body that the user places, or the one just launched. */
  get drawing(): LaunchPath | null {
    const { plan, client, slot, slots } = this;
    if (!this.active) {
      return this.last && { ...this.last, opacity: Math.max(this.fading / FADING, 0) };
    }
    const path = client?.path;
    if (!plan || !path || path.points.length === 0) return null;
    return {
      path,
      reference: plan.reference,
      slot,
      slots,
      closest: this.findPass(path, plan),
      opacity: 1,
    };
  }

  /** From the body to the pointer while the user throws it, or null. */
  get arrow(): { readonly from: Triple; readonly to: Triple } | null {
    const { plan, point, pressed } = this;
    return plan?.thrown && point && pressed ? { from: pressed.point, to: point } : null;
  }

  get report(): LaunchReport | null {
    const { plan, world, slots } = this;
    if (!plan) return null;
    const drawing = this.drawing;
    const name = (body: number) => world.bodies[slots[body] ?? -1]?.name ?? '';
    const impact = drawing?.path.impact;
    const pass = drawing?.path.closest[drawing.closest];
    return {
      ...plan.report,
      impact: impact ? { ...impact, name: name(impact.body) } : null,
      closest: pass && !impact ? { ...pass, name: name(pass.body) } : null,
    };
  }

  dispose(): void {
    this.client?.dispose();
  }

  private stop(): void {
    this.type = this.model = this.plan = this.point = this.pressed = null;
    this.client?.clear();
    this.slot = -1;
    this.launching = false;
    if (this.resume) this.world.clock.resume();
    this.resume = false;
  }

  /** The planet that the camera looks at, the one of a moon, or the center of the system. */
  private findAround(): number {
    const { world } = this;
    const { roster, navigator, heart } = world;
    if (world.wide) return heart;
    const { focus } = navigator;
    const planet = roster.centers[focus] ?? -1;
    const body = planet >= 0 ? planet : focus;
    const massive = roster.massiveSlots.includes(body);
    return massive ? body : heart;
  }

  private showFromAbove(): void {
    const { world, around } = this;
    const { navigator } = world;
    const wide = around === world.heart;
    const distance = wide
      ? Math.min(Math.max(world.wide ? navigator.distance : 0, SYSTEM_VIEW[0]), SYSTEM_VIEW[1])
      : PLANET_VIEW * (world.radii[around] ?? 0);
    const azimuth = navigator.viewpoint.azimuth;
    navigator.travelTo(around, () => ({ azimuth, elevation: VIEW_ELEVATION, distance }));
  }

  /** A circular orbit through a point: around the planet when it is near, or around the star. */
  private planOrbit(point: Triple): Plan {
    const { world, around } = this;
    return (around !== world.heart && this.planMoon(point)) || this.planPlanet(point);
  }

  private planPlanet(point: Triple): Plan {
    const { world } = this;
    const model = this.model as KnownBody;
    const center = this.read(world.heart);
    const position = world.scale.find(point, world.positions);
    const offset = add(position, center.position, -1);
    const distance = lengthOf(offset);
    const speedAt =
      world.bodies[world.heart]?.kind === 'black-hole' ? holeOrbitSpeed : circularSpeed;
    const speed = speedAt(distance, center.mass + model.mass);
    return this.describe(
      { ...model, position, velocity: add(center.velocity, sideways(offset), speed) },
      { center: -1, reference: world.heart, thrown: false },
    );
  }

  private planMoon(point: Triple): Plan | null {
    const { world, around } = this;
    const model = this.model as KnownBody;
    const planet = this.read(around);
    if (model.kind === 'star' || model.kind === 'black-hole') return null;
    if (world.bodies[around]?.kind === 'black-hole') return null;
    if (model.mass * LIGHTER > planet.mass) return null;
    const star = this.read(world.heart);
    const offset = add(point, triple(world.places, around), -1);
    const seen = lengthOf(offset);
    const cinematic = world.scale.mode === 'cinematic';
    const distance = cinematic
      ? gatherDistance(seen / (world.radii[around] ?? 1)) * planet.radius
      : seen;
    const hill =
      lengthOf(add(planet.position, star.position, -1)) * Math.cbrt(planet.mass / (3 * star.mass));
    if (distance > STABLE * hill || seen === 0) return null;
    const speed = circularSpeed(distance, planet.mass + model.mass);
    return this.describe(
      {
        ...model,
        kind: model.kind === 'asteroid' ? 'asteroid' : 'moon',
        parent: world.bodies[around]?.id ?? null,
        position: add(planet.position, offset, distance / seen),
        velocity: add(planet.velocity, sideways(offset), speed),
      },
      { center: around, reference: around, thrown: false },
    );
  }

  private planThrow({ point, drag }: { point: Triple; drag: number }): Plan {
    const { world, around } = this;
    const model = this.model as KnownBody;
    const reference = this.read(around);
    const position = world.scale.find(point, world.positions);
    const offset = add(position, reference.position, -1);
    const distance = lengthOf(offset);
    let unit = circularSpeed(distance, reference.mass + model.mass);
    if (around !== world.heart) {
      const escape = Math.sqrt(
        (2 * GRAVITY * (reference.mass + model.mass)) / (reference.radius + model.radius),
      );
      unit = Math.max(unit, escape, distance / CROSSING);
    }
    const aim = add(this.point ?? point, point, -1);
    const speed = (unit * drag) / UNIT_DRAG;
    const velocity = add(reference.velocity, aim, speed / (lengthOf(aim) || 1));
    return this.describe(
      { ...model, position, velocity },
      { center: -1, reference: around, thrown: true },
    );
  }

  private describe(
    body: KnownBody,
    { center, reference, thrown }: Pick<Plan, 'center' | 'reference' | 'thrown'>,
  ): Plan {
    const { world } = this;
    const other = this.read(reference);
    const distance = lengthOf(add(body.position, other.position, -1));
    const speed = lengthOf(add(body.velocity, other.velocity, -1));
    const mu = GRAVITY * (other.mass + body.mass);
    const axis = 1 / (2 / distance - speed ** 2 / mu);
    const name = world.bodies[reference]?.name ?? '';
    return {
      body,
      center,
      reference,
      thrown,
      report: {
        name: body.name,
        thrown,
        reference: name === 'Sun' ? 'the Sun' : name,
        distance,
        speed,
        ratio: speed / Math.sqrt(mu / distance),
        period: axis > 0 ? 2 * Math.PI * Math.sqrt(axis ** 3 / mu) : null,
        problem: this.findProblem(body, center),
      },
    };
  }

  /** Bodies cannot start inside others, as they are drawn. */
  private findProblem(body: KnownBody, center: number): string | null {
    const { world, slot } = this;
    const { places, radii } = world;
    const own = radii[slot] ?? 0;
    const place =
      center < 0
        ? world.scale.show(body.position, world.positions)
        : this.seenPlace(body.position, center);
    const hit = world.bodies.findIndex((other, i) => {
      if (i === slot || other.kind === 'asteroid' || !world.exists(i)) return false;
      return lengthOf(add(place, triple(places, i), -1)) < own + (radii[i] ?? 0);
    });
    return hit < 0 ? null : `${world.bodies[hit]?.name ?? ''} is already in this place`;
  }

  /** Where a moon of a planet is drawn. */
  private seenPlace(position: Triple, planet: number): Triple {
    const { world } = this;
    const center = this.read(planet).position;
    const offset = add(position, center, -1);
    return add(center, offset, world.scale.spreadAround(planet, lengthOf(offset)));
  }

  /** Draws the body and asks for its path. */
  private show(plan: Plan): void {
    const { world } = this;
    const drawn = `${plan.body.kind} ${plan.center}`;
    if (drawn !== this.drawn || this.slot < 0) {
      this.drawn = drawn;
      this.slot = world.propose(plan.body, plan.center);
    }
    world.moveProposed(this.slot, plan.body.position);
    this.plan = plan;
    const { body, center, reference, thrown } = plan;
    const asked = JSON.stringify([body.position, body.velocity, center]);
    if (asked === this.asked) return;
    this.asked = asked;
    const horizon = this.findHorizon(plan);
    const { slots, system } = world.describeNow(
      center < 0 && !(thrown && reference !== world.heart && horizon < WITH_MOONS),
      reference,
    );
    const from = slots.indexOf(reference);
    if (from < 0) return;
    this.slots = slots;
    this.client?.ask({
      system,
      body,
      kind: body.mass > MASS_LIMIT ? 'massive' : 'small',
      traits: world.proposedTraits(body, center, slots.indexOf(center) + 1),
      matter: matterOf(body),
      reference: from,
      horizon,
    });
  }

  private findHorizon({ report: { period, distance, speed }, thrown, reference }: Plan): number {
    const turn = period === null ? Infinity : 1.02 * period;
    if (thrown && reference !== this.world.heart) {
      return Math.min(Math.max((4 * distance) / speed, 1), turn, LONGEST_VISIT);
    }
    return Math.min(turn, period === null ? AWAY / speed : Infinity, LONGEST_PATH);
  }

  /** The closest pass to a body that is worth a mark, compared with its size on screen. */
  private findPass({ closest, points }: PathMessage, plan: Plan): number {
    const { center, reference, report } = plan;
    const { world, slots } = this;
    const end = points[points.length - 4] ?? 0;
    let best = -1;
    let least = CLOSE_PASS;
    closest.forEach(({ time, distance }, i) => {
      const slot = slots[i] ?? -1;
      if (slot === reference || slot === center || slot === world.heart) return;
      // At both ends, it is only the place where the path begins or stops.
      if (time === 0 || time >= end) return;
      // Among the moons of a planet, sizes on screen say nothing about real distances.
      const size = center < 0 ? (world.radii[slot] ?? 1) : (0.25 * report.distance) / CLOSE_PASS;
      const ratio = distance / size;
      if (ratio >= least) return;
      least = ratio;
      best = i;
    });
    return best;
  }

  private read(slot: number) {
    const { world } = this;
    if (!world.state) throw new Error('The simulation has not started');
    return world.read(world.state, slot);
  }
}

/** Direction of a circular orbit that turns as the planets do, from the place in the orbit. */
function sideways([x, y]: Triple): Triple {
  const flat = Math.hypot(x, y) || 1;
  return [-y / flat, x / flat, 0];
}
