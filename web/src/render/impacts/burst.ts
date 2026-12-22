import { createRandom } from '../../random';
import type { Triple } from '../../sim/messages';
import type { Blast } from '../../universe/aftermath';

/** Values of each particle, see `ParticleWriter`. */
export const PARTICLE_VALUES = 16;
/** How a particle moves and looks. */
export const KIND = { spark: 0, dust: 1, flash: 2, disk: 3 } as const;
export type Kind = (typeof KIND)[keyof typeof KIND];

export interface Particle {
  readonly kind: Kind;
  /** Relative to the center of the body, and per second, in radii of the body. */
  readonly start: Triple;
  readonly velocity: Triple;
  readonly size: number;
  /** In seconds. It appears after `delay`. */
  readonly life: number;
  readonly delay: number;
  /** In thousands of kelvin, or 0 when it only reflects light. */
  readonly temperature: number;
  /** How much light it stops, from 0 to 1. */
  readonly density: number;
}

/** Fewest particles of an impact, and the part of the budget that the largest one can use. */
const FEWEST = 26;
/** More for a mark that is large enough to be seen well. */
const FOR_MARK = 0.03;
const LARGEST_SHARE = 0.42;

const cross = (a: Triple, b: Triple): Triple => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const unit = (v: Triple): Triple => {
  const size = Math.hypot(...v) || 1;
  return [v[0] / size, v[1] / size, v[2] / size];
};
const mix = (...parts: readonly (readonly [Triple, number])[]): Triple =>
  [0, 1, 2].map((k) => parts.reduce((sum, [v, by]) => sum + (v[k] ?? 0) * by, 0)) as [
    number,
    number,
    number,
  ];

/** How large the image of an impact is, from 0 to 1. */
export const magnitude = ({ angle, violence }: Blast): number =>
  Math.min(0.75 * Math.min(angle / 0.6, 1) ** 1.2 + 0.6 * violence, 1);

/** Particles of an impact when all of them can use `budget`. */
export const particlesOf = (blast: Blast, budget: number): number =>
  Math.round(
    Math.min(
      FEWEST +
        budget *
          (FOR_MARK * Math.min(blast.angle / 0.08, 1) + LARGEST_SHARE * magnitude(blast) ** 1.5),
      budget,
    ),
  );

/**
 * What an impact throws, for the image: `count` particles, always the same ones for the same
 * impact. The fragments with mass belong to the physics and are not here.
 */
export function createBurst(blast: Blast, count: number): Particle[] {
  const random = createRandom(blast.serial * 7919 + 13);
  const { angle, violence, heat, disk } = blast;
  const normal = unit(blast.normal);
  const sideways = unit(cross(normal, Math.abs(normal[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0]));
  const other = cross(normal, sideways);
  // The part of the motion along the ground pushes everything that way.
  const along = blast.forward.reduce((sum, v, k) => sum + v * (normal[k] ?? 0), 0);
  const drift = mix([blast.forward, 1], [normal, -along]);
  const axis = unit(cross(normal, blast.forward));
  const reach = Math.sqrt(Math.min(angle, 1));
  const particles: Particle[] = [];

  /** A place in the area that was hit, or anywhere on a world that breaks. */
  const place = (spread: number) => {
    const turn = 2 * Math.PI * random();
    const far = Math.min(spread * Math.sqrt(random()), Math.PI);
    const flat = Math.sin(far);
    const out = mix([sideways, Math.cos(turn)], [other, Math.sin(turn)]);
    return { start: mix([normal, Math.cos(far)], [out, flat]), out };
  };

  const flash = (size: number, life: number, temperature: number, delay = 0) =>
    particles.push({
      kind: KIND.flash,
      start: mix([normal, 1 + 0.12 * angle]),
      velocity: mix([normal, 0.25 * reach]),
      size,
      life,
      delay,
      temperature,
      density: 0,
    });
  if (heat > 0.05) {
    flash(3 * angle + 0.8 * violence, 0.45 + 0.9 * reach + 0.5 * violence, 5.5 + 1.5 * heat);
    if (violence > 0.35) flash(1.6 + 1.6 * violence, 3 + 3 * violence, 2.7, 0.1);
  }

  const inDisk = disk ? Math.round(0.42 * count) : 0;
  const sparks = Math.round((count - inDisk) * (0.35 + 0.2 * heat));
  while (particles.length < count) {
    const i = particles.length;
    if (i < sparks) {
      const { start, out } = place(angle * 0.85 + 0.9 * violence * random());
      const speed = reach * (0.35 + 1.35 * random() ** 2.4) + 0.35 * violence * random();
      const aside = 0.35 + 0.6 * random();
      particles.push({
        kind: KIND.spark,
        start,
        velocity: mix(
          [normal, speed * (0.8 - 0.45 * violence)],
          [start, 0.6 * speed * violence],
          [out, speed * aside],
          [drift, speed * 0.7],
        ),
        size: (0.007 + 0.013 * random() ** 2) * (0.45 + 0.9 * reach) * (0.5 + 0.5 * violence),
        life: (1.4 + 4.2 * random()) * (0.55 + 0.8 * reach),
        delay: 0.35 * violence * random(),
        temperature: heat > 0.05 ? 2.2 + 2.6 * heat * random() : 0,
        density: heat > 0.05 ? 0 : 0.8,
      });
    } else if (i < sparks + inDisk) {
      // Vapor and drops in orbit. The dense part is where the ring of fragments is.
      const turn = 2 * Math.PI * random();
      const far = 1.35 + 1.75 * random() ** 0.8;
      const lateral = cross(axis, normal);
      const plane = mix([normal, Math.cos(turn)], [lateral, Math.sin(turn)]);
      const thick = 0.05 * (random() + random() - 1) * far;
      particles.push({
        kind: KIND.disk,
        start: mix([plane, far], [axis, thick]),
        velocity: axis,
        size: 0.07 + 0.17 * random(),
        life: 18 + 28 * random(),
        delay: 0.5 + 0.9 * (Math.min(turn, 2 * Math.PI - turn) / Math.PI) * (0.6 + random()),
        temperature: 1.5 + 0.9 * random(),
        density: 0.09 + 0.15 * random(),
      });
    } else {
      const { start, out } = place(angle * 0.8 + 2.6 * violence * random());
      const speed = reach * (0.1 + 0.42 * random()) + 0.13 * violence * random();
      const strong = Math.min(0.85 + 6 * blast.dust + violence, 1.3) * (1 - 0.35 * violence);
      particles.push({
        kind: KIND.dust,
        start,
        velocity: mix(
          [normal, speed * (0.85 - 0.5 * violence)],
          [start, 0.55 * speed * violence],
          [out, speed * (0.3 + 0.7 * random())],
          [drift, speed * 0.55],
        ),
        size: (0.13 + 0.3 * random() ** 1.5) * Math.min(2.2 * angle + 0.35 * violence, 0.75),
        life: (4 + 9 * random()) * (0.4 + 0.9 * reach + 0.5 * violence),
        delay: 0.25 * random(),
        temperature: heat > 0.05 ? 1.1 + 1.7 * heat * random() : 0,
        density: (0.07 + 0.15 * random()) * strong,
      });
    }
  }
  return particles;
}
