import type { Triple } from '../sim/messages';
import type { KnownBody } from '../sim/systems';
import { BODY_TYPES, circularSpeed, createBody } from './body-types';

/** A small world that shows one idea about gravity. */
export interface Lesson {
  readonly id: string;
  readonly name: string;
  readonly summary: string;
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
}

function create(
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

export const LESSONS: readonly Lesson[] = [
  {
    id: 'two',
    name: 'Two equal stars',
    summary: 'Halfway between them, their pulls cancel out',
    bodies: [
      create('sun', 'Castor', [-APART / 2, 0, 0], [0, -PAIR_SPEED, 0]),
      create('sun', 'Pollux', [APART / 2, 0, 0], [0, PAIR_SPEED, 0]),
    ],
    views: 'lines,map',
    speed: 3,
    focus: 0,
    azimuth: -90,
    elevation: 40,
    distance: 4.4,
  },
];
