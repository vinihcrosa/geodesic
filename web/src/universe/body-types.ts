import { GRAVITY, LIGHT_SPEED, horizonRadius } from '../sim/core';
import type { Triple } from '../sim/messages';
import type { KnownBody } from '../sim/systems';

const KILOGRAM = 1 / 1.988_41e30;
const KILOMETER = 1 / 149_597_870.7;
const EARTH = { mass: 5.9722e24 * KILOGRAM, radius: 6371 * KILOMETER };
const SUN_RADIUS = 695_700 * KILOMETER;
const HOUR = 1 / 24;

/** A kind of body that the user can add, with values that can be changed later. */
export interface BodyType {
  readonly id: string;
  readonly name: string;
  readonly group: 'Asteroids' | 'Planets' | 'Stars' | 'Black holes';
  /** What the user has to know to choose it. */
  readonly summary: string;
  readonly kind: 'asteroid' | 'planet' | 'star' | 'black-hole';
  /** The body whose surface it has. */
  readonly look?: string;
  /** In solar masses and AU. */
  readonly mass: number;
  readonly radius: number;
  /** Duration of a turn, in days. Infinite when it does not rotate. */
  readonly day: number;
  /** Names for the first ones, from bodies that people imagined or looked for. */
  readonly names: readonly string[];
}

export const BODY_TYPES: readonly BodyType[] = [
  {
    id: 'small-asteroid',
    name: 'Small asteroid',
    group: 'Asteroids',
    summary: '10 km, enough to end the dinosaurs',
    kind: 'asteroid',
    mass: 1.4e15 * KILOGRAM,
    radius: 5 * KILOMETER,
    day: 6 * HOUR,
    names: ['Chicxulub', 'Baptistina', 'Apophis'],
  },
  {
    id: 'large-asteroid',
    name: 'Large asteroid',
    group: 'Asteroids',
    summary: '500 km, one of the largest',
    kind: 'asteroid',
    mass: 2.2e20 * KILOGRAM,
    radius: 250 * KILOMETER,
    day: 7 * HOUR,
    names: ['Hygea', 'Damocles', 'Icarus'],
  },
  {
    id: 'moon',
    name: 'Moon',
    group: 'Planets',
    summary: 'Gray rock, like ours',
    kind: 'planet',
    look: 'moon',
    mass: 7.346e22 * KILOGRAM,
    radius: 1737.4 * KILOMETER,
    day: 20,
    names: ['Selene', 'Neith', 'Lilith'],
  },
  {
    id: 'mars',
    name: 'Small planet',
    group: 'Planets',
    summary: 'Like Mars, a tenth of the Earth',
    kind: 'planet',
    look: 'mars',
    mass: 6.417e23 * KILOGRAM,
    radius: 3389.5 * KILOMETER,
    day: 1.03,
    names: ['Theia', 'Vulcan', 'Phaeton'],
  },
  {
    id: 'earth',
    name: 'Earth',
    group: 'Planets',
    summary: 'A twin of our world',
    kind: 'planet',
    look: 'earth',
    ...EARTH,
    day: 1,
    names: ['Antichthon', 'Gaia', 'Terra'],
  },
  {
    id: 'super-earth',
    name: 'Super-Earth',
    group: 'Planets',
    summary: 'Rock under thick clouds, 6 Earths',
    kind: 'planet',
    look: 'venus',
    mass: 6 * EARTH.mass,
    radius: 1.65 * EARTH.radius,
    day: 1.6,
    names: ['Janssen', 'Tasman', 'Quijote'],
  },
  {
    id: 'ice-giant',
    name: 'Ice giant',
    group: 'Planets',
    summary: 'Like Neptune, 17 Earths',
    kind: 'planet',
    look: 'neptune',
    mass: 1.0241e26 * KILOGRAM,
    radius: 24_622 * KILOMETER,
    day: 0.67,
    names: ['Oceanus', 'Planet Nine', 'Proteus'],
  },
  {
    id: 'gas-giant',
    name: 'Gas giant',
    group: 'Planets',
    summary: 'Like Jupiter, 318 Earths',
    kind: 'planet',
    look: 'jupiter',
    mass: 1.898_12e27 * KILOGRAM,
    radius: 69_911 * KILOMETER,
    day: 0.41,
    names: ['Tyche', 'Dimidium', 'Osiris'],
  },
  {
    id: 'ringed-giant',
    name: 'Ringed giant',
    group: 'Planets',
    summary: 'Like Saturn, 95 Earths',
    kind: 'planet',
    look: 'saturn',
    mass: 5.6834e26 * KILOGRAM,
    radius: 58_232 * KILOMETER,
    day: 0.444,
    names: ['Themis', 'Phoebus', 'Rhea Major'],
  },
  {
    id: 'red-dwarf',
    name: 'Red dwarf',
    group: 'Stars',
    summary: 'The most common, 0.2 Suns',
    kind: 'star',
    mass: 0.2,
    radius: 0.22 * SUN_RADIUS,
    day: 30,
    names: ['Nemesis', 'Barnard', 'Scholz'],
  },
  {
    id: 'sun',
    name: 'Yellow star',
    group: 'Stars',
    summary: 'A twin of the Sun',
    kind: 'star',
    mass: 1,
    radius: SUN_RADIUS,
    day: 25,
    names: ['Sol', 'Helios', 'Rigil'],
  },
  {
    id: 'blue-giant',
    name: 'Blue star',
    group: 'Stars',
    summary: 'Hot and short-lived, 10 Suns',
    kind: 'star',
    mass: 10,
    radius: 4.6 * SUN_RADIUS,
    day: 4,
    names: ['Achernar', 'Spica', 'Mintaka'],
  },
  {
    id: 'white-dwarf',
    name: 'White dwarf',
    group: 'Stars',
    summary: 'A dead star as small as the Earth, 0.6 Suns',
    kind: 'star',
    mass: 0.6,
    radius: 8900 * KILOMETER,
    day: 1,
    names: ['Procyon B', 'Keid B', 'Van Maanen'],
  },
  {
    id: 'small-hole',
    name: 'Small black hole',
    group: 'Black holes',
    summary: 'What a large star leaves: 10 Suns, 60 km',
    kind: 'black-hole',
    mass: 10,
    radius: horizonRadius(10),
    day: Infinity,
    names: ['Erebus', 'Nyx', 'Tartarus'],
  },
  {
    id: 'medium-hole',
    name: 'Medium black hole',
    group: 'Black holes',
    summary: 'The rarest kind: 5,000 Suns',
    kind: 'black-hole',
    mass: 5000,
    radius: horizonRadius(5000),
    day: Infinity,
    names: ['Charybdis', 'Scylla', 'Lamia'],
  },
  {
    id: 'giant-hole',
    name: 'Giant black hole',
    group: 'Black holes',
    summary: 'As in our galaxy, 4.3 million Suns',
    kind: 'black-hole',
    mass: 4.3e6,
    radius: horizonRadius(4.3e6),
    day: Infinity,
    names: ['Chaos', 'Abzu', 'Ginnungagap'],
  },
];

/** A body of some type without a place yet. `taken` has the names that already exist. */
export function createBody(type: BodyType, id: string, taken: ReadonlySet<string>): KnownBody {
  const free = type.names.find((name) => !taken.has(name));
  let number = 2;
  while (taken.has(`${type.name} ${number}`)) number += 1;
  const { kind, look, mass, radius, day } = type;
  // Its axis is a little inclined, as the ones of most planets. A black hole that does not rotate
  // has no axis, and the marks around it are on the plane of the planets.
  const tilt = kind === 'black-hole' ? 0 : 0.35;
  return {
    id,
    name: free ?? `${type.name} ${number}`,
    kind,
    parent: null,
    added: true,
    look,
    mass,
    radius,
    axes: [radius, radius, radius],
    position: [0, 0, 0],
    velocity: [0, 0, 0],
    rotation: {
      pole: [Math.sin(tilt), 0, Math.cos(tilt)],
      meridian: [Math.cos(tilt), 0, -Math.sin(tilt)],
      speed: (2 * Math.PI) / day,
    },
  };
}

/** Speed of a circular orbit around a black hole, in the model of the core. In AU per day. */
export function holeOrbitSpeed(distance: number, mass: number): number {
  const horizon = horizonRadius(mass);
  // Closer than 1.5 radii there is none, and close to that place it would be faster than light.
  const place = Math.max(distance, 1.6 * horizon);
  const u = horizon / place;
  return (circularSpeed(place, mass) * (1 - u)) / Math.sqrt(1 - 1.5 * u);
}

/**
 * Speed at the farthest point of an orbit around a black hole, from its closest and farthest
 * distances in AU. The orbit turns, but it always comes back to both distances.
 */
export function holeOrbitBetween(near: number, far: number, mass: number): number {
  const horizon = horizonRadius(mass);
  const [a, b] = [horizon / far, horizon / near];
  // Angular momentum, compared with the horizon and the speed of light.
  const momentum = 1 / Math.sqrt(a * b + (a + b) * (1 - a - b));
  return LIGHT_SPEED * momentum * a * (1 - a);
}

/**
 * Velocity of something that fell from very far away, at some distance from a black hole on the x
 * axis. Without the tide it would come as close as `closest`, which is at least 2 radii of the
 * horizon, and leave again. Lengths are in AU.
 */
export function fallFrom(distance: number, closest: number, mass: number): Triple {
  const horizon = horizonRadius(mass);
  const [u, nearest] = [horizon / distance, horizon / closest];
  // Angular momentum over the distance, compared with the speed of light.
  const sideways = u * Math.sqrt(1 / (nearest * (1 - nearest)));
  const slow = LIGHT_SPEED * (1 - u);
  return [-slow * Math.sqrt(Math.max(u - (1 - u) * sideways ** 2, 0)), slow * sideways, 0];
}

/** Speed of a circular orbit, in AU per day. */
export const circularSpeed = (distance: number, mass: number): number =>
  Math.sqrt((GRAVITY * mass) / distance);
