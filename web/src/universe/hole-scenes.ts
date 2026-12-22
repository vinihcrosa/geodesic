import { horizonRadius } from '../sim/core';
import { holeOrbitBetween, holeOrbitSpeed } from './body-types';
import { LESSONS, createLessonBody as create, type Lesson } from './lessons';

/** The black hole in the center of our galaxy, in solar masses, and the radius of its horizon. */
const GIANT = 4.3e6;
const HORIZON = horizonRadius(GIANT);

/** Closest and farthest distance of the orbit that turns, in radii of the horizon. */
export const TURNING_ORBIT = [10, 30] as const;
const [CLOSEST, FARTHEST] = TURNING_ORBIT;

/** Names, distances in radii of the horizon and first angles of the bodies around the last orbit. */
export const LAST_ORBITS = [
  ['Icarus', 2.6, 0],
  ['Phaethon', 2.85, 2.4],
  ['Ceyx', 3.3, 4.4],
  ['Halcyon', 4, 1.2],
  ['Daedalus', 5, 3.3],
] as const;

/** Names and distances, in radii of the horizon, of the bodies with a clock. */
export const CLOCK_ORBITS = [
  ['Low clock', 3.2],
  ['High clock', 9],
] as const;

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
  {
    id: 'last-orbit',
    name: 'The last stable orbit',
    summary: 'Closer than this, nothing keeps going around',
    explanation: [
      'Five asteroids of 10 km go around a black hole of 4.3 million Suns. All of them start almost at the speed of a circular orbit, and only a thousandth slower.',
      'Newton would let them turn for ever at any distance. Next to a black hole, that is only true outside the blue ring, at 3 times the radius of the horizon. The ones inside it go down in a spiral and disappear.',
      'What crosses the edge does not come back, but nothing is lost: the hole becomes heavier by the same mass.',
    ],
    bodies: [
      create('giant-hole', 'Black hole', [0, 0, 0]),
      ...LAST_ORBITS.map(([name, radii, angle]) => {
        const [c, s] = [Math.cos(angle), Math.sin(angle)];
        const speed = 0.999 * holeOrbitSpeed(radii * HORIZON, GIANT);
        return create(
          'small-asteroid',
          name,
          [radii * HORIZON * c, radii * HORIZON * s, 0],
          [-speed * s, speed * c, 0],
        );
      }),
    ],
    views: '',
    speed: 0.06 / 24,
    focus: 0,
    azimuth: -90,
    elevation: 52,
    distance: 1.35,
  },
  {
    id: 'clocks',
    name: 'Two clocks',
    summary: 'Time itself goes slower next to a black hole',
    explanation: [
      'Two asteroids go around a black hole of 4.3 million Suns, each with a clock. Both clocks started together with the one far away.',
      'They are not broken: time goes slower for everything that is deep in gravity or moves fast. While one hour passes far away, the low clock counts 44 minutes and the high one 55.',
      'Someone next to the low clock would notice nothing strange, and would see the rest of the universe in a hurry. The clock of any other body is in its details.',
    ],
    bodies: [
      create('giant-hole', 'Black hole', [0, 0, 0]),
      ...CLOCK_ORBITS.map(([name, radii], i) => {
        const speed = holeOrbitSpeed(radii * HORIZON, GIANT) * (i === 0 ? 1 : -1);
        const x = radii * HORIZON * (i === 0 ? 1 : -1);
        return create('small-asteroid', name, [x, 0, 0], [0, speed, 0]);
      }),
    ],
    views: '',
    speed: 4 / 1440,
    focus: 0,
    azimuth: -90,
    elevation: 50,
    distance: 2.7,
    clocks: CLOCK_ORBITS.map(([name]) => name),
  },
];

/** Every small world with an explanation. */
export const SMALL_WORLDS: readonly Lesson[] = [...LESSONS, ...HOLE_SCENES];

/** The other worlds about the same subject, and its name. */
export const seriesOf = (lesson: Lesson): { name: string; scenes: readonly Lesson[] } =>
  LESSONS.includes(lesson)
    ? { name: 'Gravity', scenes: LESSONS }
    : { name: 'Black holes', scenes: HOLE_SCENES };
