import { GRAVITY, LIGHT_SPEED, horizonRadius } from '../sim/core';
import { createRandom } from '../random';
import type { Triple } from '../sim/messages';
import type { KnownBody } from '../sim/systems';
import { holeOrbitBetween, holeOrbitSpeed } from './body-types';
import type { Moment } from './course';
import { createLessonBody as create, type Camera, type Lesson, type Truth } from './lessons';
import type { RingSpec } from './ring';

/** The black hole in the center of our galaxy, in solar masses, and the radius of its horizon. */
export const HEART_MASS = 4.3e6;
const HORIZON = horizonRadius(HEART_MASS);
const DEGREE = Math.PI / 180;

/**
 * From here, the hole hides the center of the galaxy in the background: the real direction of
 * Sagittarius A*, in the ecliptic frame.
 */
const AZIMUTH = 86.8;
/** The first view, after the introduction: degrees, and radii of the horizon. */
const ELEVATION = 7.5;
const DISTANCE = 36;

/** As bright as a disk can be, and always fed. It is a little inclined, so its near edge is not level. */
const DISK = {
  mass: 6.5e-4,
  radius: 6 * HORIZON,
  axis: [0.1, 0.05, Math.sqrt(1 - 0.1 ** 2 - 0.05 ** 2)],
  fed: true,
} as const;

/** Kind, name, distance in radii of the horizon, first angle in degrees, and tilt of each orbit. */
export const WORLDS = [
  ['mars', 'Ember', 17, 250, 0.05],
  ['gas-giant', 'Goliath', 22, 55, 0.02],
  ['earth', 'Haven', 27, 30, -0.03],
  ['ringed-giant', 'Halo', 54, 128, -0.02],
  ['red-dwarf', 'Cinder', 98, 20, -0.04],
  ['sun', 'Beacon', 128, 150, 0.05],
] as const;

const RING: RingSpec = {
  count: 10_000,
  seed: 11,
  near: 31 * HORIZON,
  far: 47 * HORIZON,
  tilt: 0.02,
  center: 'added-black-hole',
  mass: HEART_MASS,
};

type World = (typeof WORLDS)[number];
/**
 * A place in the orbit of a world, `ahead` radians in front of it, on the way back. Everything there
 * meets the world after half of that angle, with twice its speed. `out` and `up` move the orbit, in
 * radii of the horizon.
 */
function meeting([, , radii, degrees, tilt]: World, ahead: number, out = 0, up = 0) {
  const angle = degrees * DEGREE;
  const [c, s] = [Math.cos(angle), Math.sin(angle)];
  const [flat, high] = [Math.cos(tilt), Math.sin(tilt)];
  const [first, second] = [[c, s, 0] as const, [-s * flat, c * flat, high] as const];
  const normal = [s * high, -c * high, flat] as const;
  const far = (radii + out) * HORIZON;
  const speed = holeOrbitSpeed(far, HEART_MASS);
  const [cos, sin] = [Math.cos(ahead), Math.sin(ahead)];
  const mix = (a: number, b: number, n: number) =>
    [0, 1, 2].map(
      (k) => a * (first[k] ?? 0) + b * (second[k] ?? 0) + n * (normal[k] ?? 0),
    ) as unknown as Triple;
  return {
    position: mix(far * cos, far * sin, up * HORIZON),
    velocity: mix(speed * sin, -speed * cos, 0),
  };
}

/** A body in a circular orbit. */
function orbiting([type, name, radii, degrees, tilt]: (typeof WORLDS)[number]): KnownBody {
  const angle = degrees * DEGREE;
  const [c, s] = [Math.cos(angle), Math.sin(angle)];
  const [flat, up] = [Math.cos(tilt), Math.sin(tilt)];
  const speed = holeOrbitSpeed(radii * HORIZON, HEART_MASS);
  return create(
    type,
    name,
    [radii * HORIZON * c, radii * HORIZON * s, 0],
    [-speed * s * flat, speed * c * flat, speed * up],
  );
}

const HOLE = create('giant-hole', 'Black hole', [0, 0, 0]);
const FAMILY = WORLDS.map(orbiting);

/** The angle around a hole between two distances of a path, in radii of the horizon. */
export function sweep(from: number, to: number, energy: number, momentum: number): number {
  // With u = 1/r, (du/dphi)^2 = (energy^2 - (1 - u)(1 + momentum^2 u^2)) / momentum^2. This is zero
  // at the end of the path, and almost zero far away: there the steps are smaller.
  const [first, last] = [1 / from, 1 / to];
  const steps = 2000;
  let angle = 0;
  for (let i = 0; i < steps; i += 1) {
    const t = ((i + 0.5) / steps) * (Math.PI / 2);
    const u = last - (last - first) * Math.sin(t) ** 2;
    const slope = (energy ** 2 - (1 - u) * (1 + (momentum * u) ** 2)) / momentum ** 2;
    const step = (last - first) * Math.sin(2 * t) * (Math.PI / 2 / steps);
    angle += step / Math.sqrt(Math.max(slope, 1e-30));
  }
  return angle;
}

/**
 * Something that comes from far away, passes its closest point to the hole in the direction
 * `towards`, and leaves in the plane that `side` completes. Lengths in radii of the horizon.
 */
export function passing(distance: number, closest: number, towards: Triple, side: Triple) {
  const u = 1 / closest;
  const momentum = Math.sqrt(1 / (u * (1 - u)));
  return fall(distance, momentum, sweep(distance, closest, 1, momentum), towards, side);
}

/** The start of a fall from rest, far away. `ahead` is the angle until the direction `towards`. */
function fall(distance: number, momentum: number, ahead: number, towards: Triple, side: Triple) {
  const u = 1 / distance;
  const [c, s] = [Math.cos(ahead), Math.sin(ahead)];
  const mix = (a: number, b: number) =>
    [0, 1, 2].map((k) => a * (towards[k] ?? 0) + b * (side[k] ?? 0)) as unknown as Triple;
  const [out, along] = [mix(c, -s), mix(s, c)];
  const slow = LIGHT_SPEED * (1 - u);
  const sideways = slow * momentum * u;
  const inwards = slow * Math.sqrt(Math.max(u - (1 - u) * (momentum * u) ** 2, 0));
  return {
    position: out.map((v) => v * distance * HORIZON) as unknown as Triple,
    velocity: out.map((v, k) => sideways * (along[k] ?? 0) - inwards * v) as unknown as Triple,
  };
}

/** The direction from the hole, away from a camera in the first view and as high as it. */
export const BEHIND: Triple = [
  -Math.cos(AZIMUTH * DEGREE) * Math.cos(ELEVATION * DEGREE),
  -Math.sin(AZIMUTH * DEGREE) * Math.cos(ELEVATION * DEGREE),
  -Math.sin(ELEVATION * DEGREE),
];
/** To the right of the first view. */
export const RIGHT: Triple = [-Math.sin(AZIMUTH * DEGREE), Math.cos(AZIMUTH * DEGREE), 0];

/** The direction of the page that points up in the first view. */
const UP: Triple = [
  -Math.sin(ELEVATION * DEGREE) * Math.cos(AZIMUTH * DEGREE),
  -Math.sin(ELEVATION * DEGREE) * Math.sin(AZIMUTH * DEGREE),
  Math.cos(ELEVATION * DEGREE),
];

/** A direction away from the first view, `degrees` above the line that goes through the hole. */
const above = (degrees: number): Triple => {
  const [c, s] = [Math.cos(degrees * DEGREE), Math.sin(degrees * DEGREE)];
  return [0, 1, 2].map((k) => c * (BEHIND[k] ?? 0) + s * (UP[k] ?? 0)) as unknown as Triple;
};
/** Directions where the captured star starts to turn, and the torn one is far from the hole. */
const CAPTURE_SIDE = above(48);
const TORN_SIDE = above(22);

/** Closest distance of the star of the flyby, which is outside the one where the tide tears it. */
export const FLYBY_CLOSEST = 13;
/** Angular momentum of the captured star, over radius of the horizon and speed of light. Under 2, nothing returns. */
export const CAPTURE_MOMENTUM = 1.9985;
/** Farthest and closest distance of the star that is torn apart. */
export const DISRUPTED = [44, 5.2] as const;

const visitor = (type: string, name: string, state: { position: Triple; velocity: Triple }) =>
  create(type, name, state.position, state.velocity);

const CAMERAS: readonly Camera[] = [
  { name: 'First view', azimuth: AZIMUTH, elevation: ELEVATION, distance: DISTANCE * HORIZON },
  { name: 'Edge of the disk', azimuth: AZIMUTH - 24, elevation: 1.2, distance: 24 * HORIZON },
  { name: 'Next to the shadow', azimuth: AZIMUTH + 14, elevation: 13, distance: 9.5 * HORIZON },
  { name: 'Over the pole', azimuth: AZIMUTH, elevation: 84, distance: 42 * HORIZON },
  { name: 'The whole system', azimuth: AZIMUTH + 20, elevation: 24, distance: 165 * HORIZON },
  { name: 'From the ringed world', body: 'Halo', turn: 171, elevation: 13, distance: 8 },
];

const TRUTH: Truth = {
  measured: [
    'The mass of the hole, from stars that astronomers saw going around it for 30 years.',
    'The shadow of this hole, which the Event Horizon Telescope photographed in 2022. It has the size that the equations give.',
    'The stars and the Milky Way in the background, in their real directions.',
  ],
  calculated: [
    'The path of the light of each point, from the equations of Einstein: the shadow, the ring, and every second image.',
    'The orbits, the speed of the gas, and why the side that comes towards you is brighter and bluer.',
    'What the tide does to a star, in a simplified form. A new disk spreads faster than a real one.',
  ],
  artistic: [
    'The disk. The real one gives hundreds of millions of times less light. Here its colors are the ones of a cooler gas, and its details are invented. The physical colors are in the details of the hole.',
    'The planets and the belt are invented, and the planets and stars are drawn larger than they are.',
    'No planet could live here: the light of a disk like this one would burn it.',
  ],
};

const START = { azimuth: AZIMUTH, elevation: ELEVATION, distance: DISTANCE * HORIZON } as const;
/** Simulated days for each second. */
const PACE = 0.01;
/** Asteroids that turn the wrong way in the scene with everything. */
const SWARM = 300;
/** They have 50 m and not 10 km: at this speed, a larger one covers the planet with its light. */
const SMALLER = 0.005;

/** Moments in real seconds at the pace of the scene, with angles in degrees and distances in radii. */
const INTRODUCTION: readonly Moment[] = (
  [
    [0, AZIMUTH - 105, 30, 210],
    [6, AZIMUTH - 62, 17, 96],
    [12, AZIMUTH - 22, 4, 30],
    [17, AZIMUTH - 4, 4.6, 24],
    [23, AZIMUTH, ELEVATION, DISTANCE],
  ] as const
).map(([time, azimuth, elevation, radii]) => ({
  time: time * PACE,
  speed: PACE,
  azimuth,
  elevation,
  distance: radii * HORIZON,
}));

/** Moments with the time in days, the pace, and the distance in radii of the horizon. */
const story = (moments: readonly (readonly [number, number, number])[]): readonly Moment[] =>
  moments.map(([time, speed, radii]) => ({ time, speed, distance: radii * HORIZON }));

const shared = {
  views: '',
  focus: 0,
  ...START,
  cameras: CAMERAS,
  truth: TRUTH,
} as const;

/** The main scene of the black hole, and what can be done to it. The first one has no experiment. */
export const HEART_SCENES: readonly Lesson[] = [
  {
    ...shared,
    id: 'heart',
    name: 'The heart of the galaxy',
    summary: 'A black hole of 4.3 million Suns, with a disk, worlds and 10,000 asteroids',
    explanation: [
      'In the center of the Milky Way there is a black hole as heavy as 4.3 million Suns. This one has the same mass, and worlds that go around it.',
      'The dark circle is its shadow. The arch over it is the far side of a flat disk of gas, whose light bends over the hole to reach you. The thin ring at the edge is light that went around it before it left.',
    ],
    bodies: [{ ...HOLE, disk: DISK }, ...FAMILY],
    ring: RING,
    speed: PACE,
    course: INTRODUCTION,
    introduction: true,
  },
  {
    ...shared,
    id: 'flyby',
    name: 'A star flies by',
    summary: 'It passes behind the hole, and its light becomes a ring',
    explanation: [
      'A star like the Sun falls from far away and passes at 13 radii of the horizon, at more than a quarter of the speed of light. The hole bends its path by more than half a turn, and it leaves for ever.',
      'Watch when it passes behind the hole: the star does not change, but its light comes to you around all sides of the hole at once. This is an Einstein ring.',
      'Closer than 9 radii, the tide would tear it apart.',
    ],
    bodies: [HOLE, ...FAMILY, visitor('sun', 'Visitor', passing(58, FLYBY_CLOSEST, BEHIND, RIGHT))],
    ring: RING,
    speed: 0.02,
    course: story([
      [0, 0.02, 40],
      [0.1, 0.016, 34],
      [0.16, 0.005, 30],
      [0.24, 0.005, 30],
      [0.29, 0.016, 36],
      [0.6, 0.02, 46],
    ]),
  },
  {
    ...shared,
    id: 'capture',
    name: 'Nothing comes back',
    summary: 'A white dwarf goes around the edge, and then it is gone',
    explanation: [
      'A white dwarf falls almost straight to the hole. It is a dead star, so small and dense that this hole swallows it whole: the tide cannot tear it apart before the horizon.',
      'Close to two radii of the horizon it turns around the hole, not far from the speed of light, as if it could stay. No orbit there is stable. A speed one part in a thousand higher would have let it leave.',
      'When it crosses the horizon, the hole becomes heavier by the mass of the star.',
    ],
    bodies: [
      HOLE,
      ...FAMILY,
      visitor('white-dwarf', 'White dwarf', fall(46, CAPTURE_MOMENTUM, 2.2, RIGHT, CAPTURE_SIDE)),
    ],
    ring: RING,
    speed: 0.012,
    course: story([
      [0, 0.012, 40],
      [0.08, 0.01, 28],
      [0.112, 0.0018, 17],
      [0.141, 0.0018, 15],
      [0.165, 0.008, 26],
      [0.3, 0.01, 36],
    ]),
  },
  {
    ...shared,
    id: 'disruption',
    name: 'A star feeds the hole',
    summary: 'The tide makes a stream of it, and a dark hole lights up',
    explanation: [
      'Without gas, a black hole is only a shadow in front of the stars. Here a star like the Sun has an orbit that brings it too close.',
      'At 9 radii of the horizon the hole pulls its near side so much more than its far side that the star becomes a stream. You see the stream twice: the thin ring is its light that went around the hole.',
      'The gas comes back half a day later, meets itself, and becomes a hot disk. Astronomers see this in distant galaxies: a dark center that shines for months.',
    ],
    bodies: [
      HOLE,
      ...FAMILY,
      create(
        'sun',
        'Doomed star',
        TORN_SIDE.map((v) => v * DISRUPTED[0] * HORIZON) as unknown as Triple,
        RIGHT.map(
          (v) => -v * holeOrbitBetween(DISRUPTED[1] * HORIZON, DISRUPTED[0] * HORIZON, HEART_MASS),
        ) as unknown as Triple,
      ),
    ],
    ring: RING,
    speed: 0.02,
    course: story([
      [0, 0.025, 46],
      [0.2, 0.02, 36],
      [0.255, 0.004, 24],
      [0.31, 0.004, 22],
      [0.4, 0.04, 40],
      [0.72, 0.04, 40],
      [0.8, 0.004, 32],
      [0.818, 0.0016, 33],
      [0.86, 0.0016, 42],
      [0.95, 0.01, 54],
      [1.2, 0.02, 54],
      [4, 0.02, 48],
    ]),
  },
  {
    ...shared,
    id: 'everything',
    name: 'Everything at once',
    summary: 'A rain of asteroids, two worlds that meet, and a star that is torn apart',
    explanation: [
      'Some asteroids and a small world go around the hole the wrong way. They meet Goliath and Haven at a quarter of the speed of light.',
      'At the same time the hole tears a star apart. The grid shows the gravity of everything, and the hole bends the light of all of it.',
      'Nothing here is prepared in advance: it is the same simulation as in the other scenes, with everything that it can do. It is also the benchmark of this application.',
    ],
    bodies: [
      { ...HOLE, disk: DISK },
      ...FAMILY,
      visitor('mars', 'Stray', meeting(WORLDS[2], 2.2)),
      create(
        'sun',
        'Doomed star',
        TORN_SIDE.map((v) => v * 30 * HORIZON) as unknown as Triple,
        RIGHT.map(
          (v) => -v * holeOrbitBetween(DISRUPTED[1] * HORIZON, 30 * HORIZON, HEART_MASS),
        ) as unknown as Triple,
      ),
    ],
    ring: RING,
    swarm: createSwarm(),
    views: 'grid',
    speed: PACE,
    course: (
      [
        [0, AZIMUTH - 12, 9, 44],
        [18, AZIMUTH + 16, 11, 36],
        [40, AZIMUTH + 50, 14, 40],
      ] as const
    ).map(([time, azimuth, elevation, radii]) => ({
      time: time * PACE,
      speed: PACE,
      azimuth,
      elevation,
      distance: radii * HORIZON,
    })),
  },
];

/** Rocks of 50 m that reach Goliath during half a minute. */
function createSwarm(): readonly KnownBody[] {
  const random = createRandom(23);
  return Array.from({ length: SWARM }, (_, i) => {
    const ahead = 0.3 + ((i + random()) / SWARM) * 7.5;
    const [out, up] = [1.6 * random() - 0.8, 1.2 * random() - 0.6];
    const body = visitor('small-asteroid', `Stray ${i + 1}`, meeting(WORLDS[1], ahead, out, up));
    return { ...body, mass: body.mass * SMALLER ** 3, radius: body.radius * SMALLER };
  });
}

/** Time of a circular orbit far from the hole, in days. */
export const orbitTime = (radii: number): number =>
  2 * Math.PI * Math.sqrt((radii * HORIZON) ** 3 / (GRAVITY * HEART_MASS));
