import type { Triple } from '../sim/messages';
import type { KnownBody } from '../sim/systems';
import type { Moment } from './course';
import type { RingSpec } from './ring';
import type { ScaleMode } from './scale';
import { BODY_TYPES, circularSpeed, createBody } from './body-types';

/** A place of the camera with a name. */
export interface Camera {
  readonly name: string;
  /** In degrees. Around a body it is `turn`, from the direction of the black hole. */
  readonly azimuth?: number;
  readonly elevation: number;
  /** In AU around the black hole, and in radii around another body. */
  readonly distance: number;
  /** Name of the body in the center, when it is not the first one. */
  readonly body?: string;
  readonly turn?: number;
}

/** Where what a scene shows comes from. */
export interface Truth {
  readonly measured: readonly string[];
  readonly calculated: readonly string[];
  readonly artistic: readonly string[];
}

/** A small world that shows one idea about gravity. */
export interface Lesson {
  readonly id: string;
  readonly name: string;
  readonly summary: string;
  /** What to look at, for people who never studied physics. */
  readonly explanation: readonly string[];
  readonly bodies: readonly KnownBody[];
  /** The views of gravity that explain it. */
  readonly views: string;
  /** Simulated days for each second. */
  readonly speed: number;
  /** Body in the center, and the camera around it: angles in degrees and distance in AU. */
  readonly focus: number;
  readonly azimuth: number;
  readonly elevation: number;
  readonly distance: number;
  /** Names of the bodies whose clocks are visible. */
  readonly clocks?: readonly string[];
  /** Circles show the distances that matter around the black hole. */
  readonly marks?: boolean;
  /** Asteroids around the first body. */
  readonly ring?: RingSpec;
  /** Asteroids that arrive one after the other, drawn as fragments. */
  readonly swarm?: readonly KnownBody[];
  /** The scale that shows it, when it is not the cinematic one. */
  readonly mode?: ScaleMode;
  /** How the pace and the camera change by themselves while time passes. */
  readonly course?: readonly Moment[];
  /** The course is only a way to the first view, which people who prefer less movement do not see. */
  readonly introduction?: boolean;
  readonly cameras?: readonly Camera[];
  readonly truth?: Truth;
}

export function createLessonBody(
  type: string,
  name: string,
  position: Triple,
  velocity: Triple = [0, 0, 0],
): KnownBody {
  const found = BODY_TYPES.find(({ id }) => id === type);
  if (!found) throw new Error(`There is no type ${type}`);
  const id = `added-${name.toLowerCase().replaceAll(' ', '-')}`;
  return { ...createBody(found, id, new Set()), name, position, velocity };
}

/** Distance between the two equal stars, in AU, and the speed that keeps it. */
const APART = 1.3;
const PAIR_SPEED = circularSpeed(APART, 2) / 2;

/** Distance of a planet from a star like the Sun, in AU, and the speed of a circular orbit there. */
const ORBIT = 1;

export const LESSONS: readonly Lesson[] = [
  {
    id: 'one',
    name: 'One star',
    summary: 'A mass pulls in the grid from every side',
    explanation: [
      'A star, alone in space. Far from it, the cells of the grid are regular. Closer to it, they are pulled in from every side.',
      'Where the cells are pulled in more, it takes more energy to leave the star.',
    ],
    bodies: [createLessonBody('sun', 'Star', [0, 0, 0])],
    views: 'grid',
    speed: 1,
    focus: 0,
    azimuth: -65,
    elevation: 24,
    distance: 5,
  },
  {
    id: 'two',
    name: 'Two equal stars',
    summary: 'Halfway between them, their pulls cancel out',
    explanation: [
      'Castor and Pollux are equally heavy, and they turn around the point between them.',
      'Each line shows where something would start to fall if you let it go. Every line ends at one of the two stars.',
      'At the balance point both pull equally, in opposite directions. Something placed there would not know where to fall.',
    ],
    bodies: [
      createLessonBody('sun', 'Castor', [-APART / 2, 0, 0], [0, -PAIR_SPEED, 0]),
      createLessonBody('sun', 'Pollux', [APART / 2, 0, 0], [0, PAIR_SPEED, 0]),
    ],
    views: 'lines,map',
    speed: 3,
    focus: 0,
    azimuth: -90,
    elevation: 40,
    distance: 4.4,
  },
  {
    id: 'orbit',
    name: 'An orbit',
    summary: 'A planet falls all the time, and always misses',
    explanation: [
      'The pull of the star reaches the planet and bends its path. Without it, the planet would leave in a straight line.',
      'The planet is falling toward the star all the time. It also moves sideways so fast that it always misses. That is an orbit.',
      'Its own small well travels with it.',
    ],
    bodies: [
      createLessonBody('sun', 'Star', [0, 0, 0]),
      createLessonBody('earth', 'Planet', [ORBIT, 0, 0], [0, circularSpeed(ORBIT, 1), 0]),
    ],
    views: 'sheet',
    speed: 20,
    focus: 0,
    azimuth: -90,
    elevation: 32,
    distance: 3.6,
  },
];

/** The main scene of the black hole has a short address, to share it. */
export const lessonAddress = ({ id }: Lesson): string =>
  id === 'heart' ? '?scene=black-hole' : `?scene=system&lesson=${id}`;

/** The same view of three bodies, each from the same number of its radii, to compare their wells. */
export const COMPARED = ['earth', 'jupiter', 'sun'].map((id) => ({
  name: id === 'jupiter' ? 'Jupiter' : id === 'sun' ? 'the Sun' : 'the Earth',
  address: `?scene=system&focus=${id}&distance=16&elevation=22&field=grid`,
}));
