import { horizonRadius } from '../sim/core';
import { fallFrom, holeOrbitBetween, holeOrbitSpeed } from './body-types';
import { HEART_SCENES } from './heart';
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

/** Kind, name, distance in radii of the horizon, first angle and tilt of the worlds behind the hole. */
const BEHIND = [
  ['sun', 'Star', 90, -2.2, 0.02],
  ['gas-giant', 'Jove', 24, 0.95, 0],
  ['earth', 'Terra', 12, 2.2, 0.06],
  ['mars', 'Ares', 9, 4.1, -0.12],
  ['ice-giant', 'Triton', 31, 0.2, -0.04],
  ['earth', 'Aqua', 17, 5.6, -0.05],
  ['mars', 'Rust', 14, 0.7, 0.1],
  ['ice-giant', 'Azure', 38, 1.9, 0.02],
] as const;

/** The black hole that tears a white dwarf apart, in solar masses, and the radius of its horizon. */
const RIPPER = 5000;
const RIPPER_HORIZON = horizonRadius(RIPPER);
/** Where the star starts, and how close to the hole it would come, in radii of the horizon. */
export const DOOMED_ORBIT = [46, 2.42] as const;
const SECOND = 1 / 86_400;

/** A disk almost as bright as it can be, of 200 times the mass of the Earth. */
export const FIRST_DISK = {
  mass: 6.5e-4,
  radius: 6 * HORIZON,
  axis: [0.17, -0.1, Math.sqrt(1 - 0.17 ** 2 - 0.1 ** 2)],
} as const;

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
    marks: true,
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
    marks: true,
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
  {
    id: 'torn-star',
    name: 'A star torn apart',
    summary: 'The side closer to the hole falls faster, and the star becomes a stream',
    explanation: [
      'A white dwarf, a dead star as small as the Earth and with the mass of 200,000 of them, falls towards a black hole of 5,000 Suns. It starts at its real speed: these seconds are seconds.',
      'Closer than 12 radii of the horizon, the hole pulls the near side of the star so much more than the far side that its own gravity cannot hold it. This is why astronomers sometimes see a dark galaxy light up for months.',
      'A third of the gas goes straight into the hole. Another part is thrown out and never returns. The rest comes back after a quarter of an hour. Its streams hit each other, and it collects in a hot disk, and the dark hole lights up. The next scene shows how a disk fades.',
    ],
    bodies: [
      create('medium-hole', 'Black hole', [0, 0, 0]),
      create(
        'white-dwarf',
        'White dwarf',
        [DOOMED_ORBIT[0] * RIPPER_HORIZON, 0, 0],
        fallFrom(DOOMED_ORBIT[0] * RIPPER_HORIZON, DOOMED_ORBIT[1] * RIPPER_HORIZON, RIPPER),
      ),
    ],
    views: '',
    speed: SECOND,
    focus: 0,
    azimuth: -142,
    elevation: 48,
    distance: 88 * RIPPER_HORIZON,
    mode: 'real',
    // The camera goes back as fast as the gas, which moves away for a quarter of an hour.
    course: (
      [
        [0, 1, 88],
        [8, 1, 45],
        [11, 0.5, 27],
        [13.6, 0.4, 27],
        [16, 0.7, 55],
        [20, 1.4, 100],
        [30, 3, 190],
        [60, 8, 390],
        [120, 14, 700],
        [300, 30, 1450],
        [600, 60, 900],
        [900, 40, 130],
        [1200, 26, 76],
        [3000, 60, 64],
        [8000, 200, 64],
        [30_000, 600, 64],
      ] as const
    ).map(([time, pace, radii]) => ({
      time: time * SECOND,
      speed: pace * SECOND,
      distance: radii * RIPPER_HORIZON,
    })),
  },
  {
    id: 'ring',
    name: 'A world behind the hole',
    summary: 'Its light arrives around every side, and becomes a ring',
    explanation: [
      'Eight worlds go around a black hole of 4.3 million Suns. When one of them passes behind it, nothing happens to that world. Only its light bends.',
      'You see each world twice: the main image moves away from the hole, and another one, inverted, appears on the other side. When a world is exactly behind, its light arrives around all the sides at once and draws a ring.',
      'The planets are drawn larger than they are, but the paths of their light are exact.',
    ],
    bodies: [
      create('giant-hole', 'Black hole', [0, 0, 0]),
      ...BEHIND.map(([type, name, radii, turn, height]) => {
        const speed = holeOrbitSpeed(radii * HORIZON, GIANT);
        const [c, s] = [Math.cos(turn), Math.sin(turn)];
        return create(
          type,
          name,
          [radii * HORIZON * c, radii * HORIZON * s, 0],
          [-speed * s, speed * c, speed * height],
        );
      }),
    ],
    views: '',
    speed: 0.17 / 24,
    focus: 0,
    azimuth: -90,
    elevation: 0.3,
    distance: 44 * HORIZON,
  },
  {
    id: 'belt',
    name: 'Ten thousand rocks',
    summary: 'A belt of asteroids, and what the hole does with its light',
    explanation: [
      'Ten thousand asteroids go around a black hole of 4.3 million Suns. The belt is flat, but the part behind the hole seems to rise over it: its light bends on the way to you.',
      'Look below the shadow. The arc of rocks there is the same part of the belt again, from the light that went around the other side of the hole.',
      'The asteroids are invented. Their orbits are real ones: each asteroid has the speed that keeps it at its distance.',
    ],
    bodies: [{ ...create('giant-hole', 'Black hole', [0, 0, 0]), disk: FIRST_DISK }],
    ring: {
      count: 10_000,
      seed: 7,
      near: 14 * HORIZON,
      far: 42 * HORIZON,
      tilt: 0.018,
      center: 'added-black-hole',
      mass: GIANT,
    },
    views: '',
    speed: 0.06,
    focus: 0,
    azimuth: -90,
    elevation: 7,
    distance: 62 * HORIZON,
  },
  {
    id: 'disk',
    name: 'A disk that fades',
    summary: 'Gas shines before it falls, and a hole without new gas goes dark',
    explanation: [
      'A black hole gives no light. The gas around it does: here, as much as 200 Earths turns around a hole of 4.3 million Suns, rubs against itself and gets much hotter than the surface of the Sun.',
      'The disk is flat. The arch above the shadow is its far side, whose light bends over the hole, and the arc below is its lower face. The gas turns at half the speed of light, so the side that comes towards you is much brighter than the one that goes away.',
      'Friction takes the gas slowly inwards. When it reaches the last stable orbit it falls, and nothing comes to replace it, so the disk becomes thinner and fades in some days.',
      'A star that comes too close would feed it again. The mass of the disk, its brightness and what falls into the hole are in the details of the hole.',
    ],
    bodies: [{ ...create('giant-hole', 'Black hole', [0, 0, 0]), disk: FIRST_DISK }],
    views: '',
    speed: 0.25,
    focus: 0,
    azimuth: -90,
    elevation: 10,
    distance: 30 * HORIZON,
  },
];

/** Every small world with an explanation. */
export const SMALL_WORLDS: readonly Lesson[] = [...LESSONS, ...HEART_SCENES, ...HOLE_SCENES];

/** The other worlds about the same subject, and its name. */
export const seriesOf = (lesson: Lesson): { name: string; scenes: readonly Lesson[] } =>
  LESSONS.includes(lesson)
    ? { name: 'Gravity', scenes: LESSONS }
    : HEART_SCENES.includes(lesson)
      ? { name: 'The heart of the galaxy', scenes: HEART_SCENES }
      : { name: 'Black holes', scenes: HOLE_SCENES };
