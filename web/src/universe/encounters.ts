import { createRandom } from '../random';
import { GRAVITY, horizonRadius } from '../sim/core';
import type { Triple } from '../sim/messages';
import { BODY_TYPES, createBody } from './body-types';
import type { Moment } from './course';
import { seenRadius, sizeLaw } from './scale';
import type { World } from './world';

/** Something that is about to hit a body. */
export interface Encounter {
  readonly id: string;
  readonly name: string;
  readonly summary: string;
  readonly target: string;
  /** Name of the body that arrives, when it is not one of its type. */
  readonly called?: string;
  /** Type of the body that arrives, and its mass and radius compared with the target. */
  readonly type: string;
  readonly mass: number;
  readonly radius: number;
  /** When the surfaces touch, compared with the escape speed of both bodies. */
  readonly speed: number;
  /** From 0, straight to the center, to 1, where the surfaces only touch. */
  readonly obliquity: number;
  /**
   * For something that passes without an impact: the shortest distance, in AU. `speed` and `distance`
   * are then compared with that place, and `view` is in AU.
   */
  readonly closest?: number;
  /** How far it starts, compared with the distance where the bodies touch on screen. */
  readonly distance: number;
  /** Simulated days for each second. */
  readonly pace: number;
  /** The same after the impact, to see what happens. */
  readonly slow?: number;
  /** Angle between the arrival and the light, in degrees, and distance of the camera in radii. */
  readonly arrival: number;
  readonly view: number;
  /** More than one for a rain of asteroids, which arrive one after the other. */
  readonly count?: number;
  /** They arrive during this part of the time that the first one needs. */
  readonly spread?: number;
  /** What happens to the pace and the camera after the first event, measured from it. */
  readonly course?: readonly Moment[];
  /** They hit one after the other close to the same place, to the south of the center. */
  readonly chain?: boolean;
}

/**
 * An impact as the one that made the Moon, the one that ended the age of the dinosaurs, the end of
 * a planet, a rain of asteroids, and a broken comet that falls on Jupiter, as in 1994.
 */
export const ENCOUNTERS: readonly Encounter[] = [
  {
    id: 'giant-impact',
    name: 'Giant impact',
    summary: 'A world like Mars hits the Earth and leaves a disk and a new moon',
    target: 'earth',
    type: 'mars',
    mass: 0.13,
    radius: 0.53,
    speed: 1.05,
    obliquity: 0.7,
    distance: 1.18,
    arrival: -24,
    view: 9,
    pace: 0.25,
    slow: 1 / 24,
  },
  {
    id: 'asteroid',
    name: 'The end of the dinosaurs',
    summary: 'An asteroid of 10 km falls on the Earth',
    target: 'earth',
    type: 'small-asteroid',
    mass: 2.3e-10,
    radius: 0.00078,
    speed: 1.8,
    obliquity: 0.45,
    distance: 1.5,
    arrival: 14,
    view: 3.6,
    pace: 0.25,
    slow: 1 / 96,
  },
  {
    id: 'destruction',
    name: 'A planet is destroyed',
    summary: 'Mars, against something almost as large and very fast',
    target: 'mars',
    type: 'moon',
    mass: 0.6,
    radius: 0.85,
    speed: 4.5,
    obliquity: 0.2,
    distance: 1.3,
    arrival: -24,
    view: 10,
    pace: 0.1,
    slow: 1 / 48,
  },
  {
    id: 'rain',
    name: 'Rain of asteroids',
    summary: 'One hundred of them fall on the Earth',
    target: 'earth',
    type: 'small-asteroid',
    mass: 3.4e-9,
    radius: 0.0016,
    speed: 1.6,
    obliquity: 0.5,
    distance: 1.6,
    arrival: -24,
    view: 7,
    pace: 0.25,
    count: 100,
    spread: 0.75,
  },
  {
    id: 'comet',
    name: 'A broken comet',
    summary: '21 pieces fall on Jupiter, as in 1994',
    target: 'jupiter',
    type: 'small-asteroid',
    mass: 8e-16,
    radius: 1.3e-5,
    speed: 1.02,
    obliquity: 0.5,
    distance: 1.6,
    arrival: 10,
    view: 4,
    pace: 1,
    slow: 1 / 24,
    count: 21,
    spread: 0.1,
    chain: true,
  },
  {
    id: 'star',
    name: 'A star passes by',
    summary: 'It crosses the belt, scatters the asteroids and can take a planet with it',
    called: 'Nemesis',
    target: 'sun',
    type: 'sun',
    mass: 0.9,
    radius: 0.9,
    speed: 1.2,
    obliquity: 1,
    closest: 3,
    distance: 9,
    arrival: 40,
    view: 34,
    pace: 75,
  },
  {
    // It starts next to Jupiter: from farther away, the pull of the Sun would change where it passes.
    id: 'black-hole',
    name: 'A black hole crosses the solar system',
    summary: 'As heavy as 10 Suns: it tears Jupiter apart, and then no planet keeps its orbit',
    called: 'Erebus',
    target: 'jupiter',
    type: 'small-hole',
    mass: 10_476,
    radius: 0,
    speed: 1.0004,
    obliquity: 1,
    closest: 0.006,
    distance: 75,
    arrival: 165,
    view: 1.9,
    pace: 0.35,
    course: [
      { time: 0, speed: 0.02, distance: 1.5 },
      { time: 0.25, speed: 0.04, distance: 1.7 },
      { time: 2, speed: 0.3, distance: 3.2 },
      { time: 15, speed: 2, distance: 9 },
      { time: 70, speed: 5, distance: 16 },
      { time: 600, speed: 20, distance: 60 },
    ],
  },
];

const add = (a: Triple, b: Triple): Triple => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const unit = (a: Triple): Triple => a.map((v) => v / Math.hypot(...a)) as unknown as Triple;

/**
 * Where a body has to be, and with which velocity, relative to the target. Without other bodies it
 * hits with the speed and the angle of the encounter. `from` is the direction where it comes from,
 * and `aside` the one where it passes the center. `seen` is the distance where they touch on
 * screen, and `real` the one of the real surfaces.
 */
export function approach(
  { speed, obliquity, distance }: Encounter,
  mass: number,
  { real, seen }: { readonly real: number; readonly seen: number },
  from: Triple,
  aside: Triple,
): { readonly position: Triple; readonly velocity: Triple } {
  const start = distance * seen;
  // The energy stays the same: the escape speed changes with the distance, and the rest does not.
  const excess = (2 * GRAVITY * mass * (speed ** 2 - 1)) / real;
  const speedAt = (r: number) => Math.sqrt(Math.max(excess + (2 * GRAVITY * mass) / r, 0));
  // And so does the angular momentum.
  const across = (obliquity * seen * speedAt(seen)) / start;
  const along = Math.sqrt(Math.max(speedAt(start) ** 2 - across ** 2, 0));
  const mix = (a: number, b: number) =>
    [0, 1, 2].map((k) => a * (from[k] ?? 0) + b * (aside[k] ?? 0)) as unknown as Triple;
  return { position: mix(start, 0), velocity: mix(-along, across) };
}

/** Adds what is going to hit. The world needs a state. Returns the place of the target. */
export async function arrange(world: World, encounter: Encounter): Promise<number> {
  const { state, bodies, heart, scale, radii } = world;
  const slot = bodies.findIndex(({ id }) => id === encounter.target);
  const type = BODY_TYPES.find(({ id }) => id === encounter.type);
  if (!state || !type || !world.exists(slot)) throw new Error('The target does not exist');
  const target = world.read(state, slot);
  const sun = world.read(state, heart).position;
  const taken = new Set(bodies.map(({ name }) => name));
  const created = createBody(type, world.createId(), taken);
  const model = {
    ...created,
    name: encounter.called ?? created.name,
    mass: encounter.mass * target.mass,
    radius:
      type.kind === 'black-hole'
        ? horizonRadius(encounter.mass * target.mass)
        : encounter.radius * target.radius,
  };
  const size = seenRadius(sizeLaw(model), model.radius, scale.mode);
  const { closest } = encounter;
  const contact =
    closest === undefined
      ? { real: target.radius + model.radius, seen: (radii[slot] ?? 0) + size }
      : { real: closest, seen: closest };
  // Without light from outside, the Sun has the same side at every start.
  const light = Math.atan2(sun[1] - target.position[1], sun[0] - target.position[0]);
  const angle = light + (encounter.arrival * Math.PI) / 180;
  const count = encounter.count ?? 1;
  if (count === 1) {
    const from: Triple = [Math.cos(angle), Math.sin(angle), 0.12];
    const aside: Triple = [-Math.sin(angle), Math.cos(angle), 0];
    const { position, velocity } = approach(
      encounter,
      target.mass + model.mass,
      contact,
      unit(from),
      aside,
    );
    await world.add({
      ...model,
      position: add(target.position, position),
      velocity: add(target.velocity, velocity),
    });
    return slot;
  }
  // Like the pieces of a broken comet, they have the same velocity and do not touch each other.
  const random = createRandom(7);
  const rain = Array.from({ length: count }, (_, i) => {
    const { chain } = encounter;
    // Side by side, because two pieces that touch would become one.
    const [a, b] = [((i * 0.618) % 1) - 0.5, ((i * 0.7549) % 1) - 0.5];
    const turn = chain ? 0.6 * a - Math.PI / 2 : 2 * Math.PI * random();
    const far = 1 + ((encounter.spread ?? 0) * i) / count;
    const obliquity = chain ? encounter.obliquity + 0.2 * b : 0.92 * Math.sqrt(random());
    const given = { ...encounter, distance: encounter.distance * far, obliquity };
    const { position, velocity } = approach(
      given,
      target.mass + model.mass,
      contact,
      [1, 0, 0],
      [0, 1, 0],
    );
    // Turned so that the velocity of all of them has the same direction.
    const start = Math.hypot(...position);
    const bend = Math.atan2(velocity[1], -velocity[0]);
    const [out, side] = [start * Math.cos(bend), start * Math.sin(bend)];
    const speed = Math.hypot(...velocity);
    const [c, s] = [Math.cos(angle), Math.sin(angle)];
    const [flat, up] = [side * Math.cos(turn), side * Math.sin(turn)];
    return {
      ...model,
      position: add(target.position, [out * c - flat * s, out * s + flat * c, up]),
      velocity: add(target.velocity, [-speed * c, -speed * s, 0]),
    };
  });
  await world.addSwarm(`Add ${count} asteroids`, rain);
  return slot;
}
