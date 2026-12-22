import { horizonRadius } from '../sim/core';
import { holeOrbitBetween } from './body-types';
import { LESSONS, createLessonBody as create, type Lesson } from './lessons';

/** The black hole in the center of our galaxy, in solar masses, and the radius of its horizon. */
const GIANT = 4.3e6;
const HORIZON = horizonRadius(GIANT);

/** Closest and farthest distance of the orbit that turns, in radii of the horizon. */
export const TURNING_ORBIT = [10, 30] as const;
const [CLOSEST, FARTHEST] = TURNING_ORBIT;

/** Small worlds with a black hole, each about one thing that Newton did not expect. */
export const HOLE_SCENES: readonly Lesson[] = [
  {
    id: 'precession',
    name: 'An orbit that turns',
    summary: 'The path never closes, and draws a flower',
    explanation: [
      'A small star goes around a black hole as heavy as the one in the center of our galaxy, 4.3 million Suns. If Newton had been right, it would follow the same ellipse for ever.',
      'Here its closest point moves 43 degrees forward in each turn, so its path draws a flower. Einstein explained in the same way why the orbit of Mercury turns, 43 seconds of arc in a century.',
      'The rings mark distances to the hole. No circular orbit is stable inside the largest one.',
    ],
    bodies: [
      create('giant-hole', 'Black hole', [0, 0, 0]),
      create(
        'red-dwarf',
        'Red star',
        [FARTHEST * HORIZON, 0, 0],
        [0, holeOrbitBetween(CLOSEST * HORIZON, FARTHEST * HORIZON, GIANT), 0],
      ),
    ],
    views: '',
    speed: 1.5 / 24,
    focus: 0,
    azimuth: -90,
    elevation: 50,
    distance: 8.6,
  },
];

/** Every small world with an explanation. */
export const SMALL_WORLDS: readonly Lesson[] = [...LESSONS, ...HOLE_SCENES];

/** The other worlds about the same subject, and its name. */
export const seriesOf = (lesson: Lesson): { name: string; scenes: readonly Lesson[] } =>
  LESSONS.includes(lesson)
    ? { name: 'Gravity', scenes: LESSONS }
    : { name: 'Black holes', scenes: HOLE_SCENES };
