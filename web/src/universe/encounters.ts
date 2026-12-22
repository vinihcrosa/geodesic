import { createRandom } from '../random';
import { GRAVITY } from '../sim/core';
import type { Triple } from '../sim/messages';
import { BODY_TYPES, createBody } from './body-types';
import { seenRadius, sizeLaw } from './scale';
import type { World } from './world';

/** Something that is about to hit a body. */
export interface Encounter {
  readonly id: string;
  readonly target: string;
  /** Type of the body that arrives, and its mass and radius compared with the target. */
  readonly type: string;
  readonly mass: number;
  readonly radius: number;
  /** When the surfaces touch, compared with the escape speed of both bodies. */
  readonly speed: number;
  /** From 0, straight to the center, to 1, where the surfaces only touch. */
  readonly obliquity: number;
  /** How far it starts, compared with the distance where the bodies touch on screen. */
  readonly distance: number;
  /** Simulated days for each second. */
  readonly pace: number;
  /** The same after the impact, to see what happens. */
  readonly slow?: number;
  /** More than one for a rain of asteroids, which arrive one after the other. */
  readonly count?: number;
}

/** The first ones: an impact as the one that made the Moon, the end of a planet, and a rain. */
export const ENCOUNTERS: readonly Encounter[] = [
  {
    id: 'giant-impact',
    target: 'earth',
    type: 'mars',
    mass: 0.13,
    radius: 0.53,
    speed: 1.05,
    obliquity: 0.7,
    distance: 1.18,
    pace: 0.5,
    slow: 1 / 24,
  },
  {
    id: 'destruction',
    target: 'mars',
    type: 'moon',
    mass: 0.6,
    radius: 0.85,
    speed: 4.5,
    obliquity: 0.2,
    distance: 1.3,
    pace: 0.1,
    slow: 1 / 48,
  },
  {
    id: 'rain',
    target: 'earth',
    type: 'small-asteroid',
    mass: 3.4e-9,
    radius: 0.0016,
    speed: 1.6,
    obliquity: 0.5,
    distance: 1.6,
    pace: 0.25,
    count: 100,
  },
];

/** The angle between the arrival and the light: the impact is on the lit side, near the edge. */
const ARRIVAL = (-24 * Math.PI) / 180;
/** The bodies of a rain arrive during this part of the time that the first one needs. */
const RAIN_LENGTH = 0.75;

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
  const model = {
    ...createBody(type, world.createId(), taken),
    mass: encounter.mass * target.mass,
    radius: encounter.radius * target.radius,
  };
  const size = seenRadius(sizeLaw(model), model.radius, scale.mode);
  const contact = { real: target.radius + model.radius, seen: (radii[slot] ?? 0) + size };
  const light = Math.atan2(sun[1] - target.position[1], sun[0] - target.position[0]);
  const angle = light + ARRIVAL;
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
    const turn = 2 * Math.PI * random();
    const far = 1 + (RAIN_LENGTH * i) / count;
    const obliquity = 0.92 * Math.sqrt(random());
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
