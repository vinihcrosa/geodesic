import { createRandom } from '../../random';
import { SURFACES, type AsteroidData, type Surface } from '../../sim/belt';
import library from '../../data/asteroid-shapes.json';

type Kind = 'round' | 'angular' | 'long' | 'double' | 'rubble' | 'hollow';

/** Shapes of the library by their kind. */
const SHAPES = new Map<Kind, readonly number[]>(
  (['round', 'angular', 'long', 'double', 'rubble', 'hollow'] as const).map((kind) => [
    kind,
    library.shapes.flatMap((shape, i) => (shape.kind === kind ? [i] : [])),
  ]),
);

/**
 * How common each kind is, by the diameter in km. Gravity makes the largest ones round, and only
 * small ones are known to be piles of rubble or two bodies in contact.
 */
const COMMON: readonly {
  readonly from: number;
  readonly kinds: readonly (readonly [Kind, number])[];
}[] = [
  { from: 380, kinds: [['round', 1]] },
  {
    from: 150,
    kinds: [
      ['round', 0.3],
      ['angular', 0.4],
      ['hollow', 0.3],
    ],
  },
  {
    from: 0,
    kinds: [
      ['round', 0.03],
      ['angular', 0.42],
      ['long', 0.26],
      ['double', 0.08],
      ['rubble', 0.09],
      ['hollow', 0.12],
    ],
  },
];

/** Color of each kind of surface, with a brightness of about 1. */
const TINTS: Record<Surface, readonly [number, number, number]> = {
  carbon: [1.0, 0.98, 0.97],
  stony: [1.22, 0.98, 0.74],
  metal: [1.07, 1.0, 0.91],
};

/** Everything about the look of an asteroid that never changes. */
export interface Appearance {
  /** Index in the library. */
  readonly shape: number;
  /** Index of its surface in `SURFACES`. */
  readonly kind: number;
  /** Proportions compared with the shape. Their product is 1. */
  readonly form: readonly [number, number, number];
  /** Half of its length along each axis, in radii, for an ellipsoid with the same volume. */
  readonly axes: readonly [number, number, number];
  /** Longest distance from the center to the surface, in radii. */
  readonly reach: number;
  /** Albedo of each channel, brighter than the real one. */
  readonly color: readonly [number, number, number];
  /** Quaternion of its orientation at the start. The axis of rotation is its own z. */
  readonly turn: readonly [number, number, number, number];
  /** In radians per day. */
  readonly speed: number;
}

/**
 * Look of an asteroid. The same `seed` and data always give the same one. Size, albedo, kind of
 * surface and period come from the data; shape, color differences and axis are invented.
 */
export function describeAppearance(data: AsteroidData, seed: number): Appearance {
  const random = createRandom(Math.imul(seed + 1, 0x9e3779b1));
  const diameter = data.diameter.value;
  const kinds = COMMON.find(({ from }) => diameter >= from)?.kinds ?? [];
  let choice = random();
  const kind = kinds.find(([, share]) => (choice -= share) < 0)?.[0] ?? 'angular';
  const candidates = SHAPES.get(kind) ?? [0];
  const shape = candidates[Math.floor(random() * candidates.length)] ?? 0;

  const change = kind === 'round' ? 0.03 : 0.16;
  const stretch = [0, 1, 2].map(() => Math.exp(change * (2 * random() - 1)));
  const mean = Math.cbrt(stretch.reduce((product, v) => product * v, 1));
  const form = stretch.map((v) => v / mean) as [number, number, number];

  const lengths = form.map((v, k) => v * (library.shapes[shape]?.size[k] ?? 1));
  const whole = Math.cbrt(lengths.reduce((product, v) => product * v, 1));
  const axes = lengths.map((v) => v / whole) as [number, number, number];

  // Asteroids reflect between 2% and 50% of the light, and values beyond that are bad measurements.
  // The darkest ones would be invisible with the real one.
  const measured = Math.min(Math.max(data.albedo.value, 0.02), 0.5);
  const albedo = 0.105 * (measured / 0.05) ** 0.62;
  const warm = 1 + 0.1 * (2 * random() - 1);
  const light = albedo * (1 + 0.12 * (2 * random() - 1));
  const [r, g, b] = TINTS[data.surface.value];
  const color = [r * light * warm, g * light, (b * light) / warm] as const;

  // A random orientation, with the same chance for every direction.
  const [u, v, w] = [random(), 2 * Math.PI * random(), 2 * Math.PI * random()];
  const [a, c] = [Math.sqrt(1 - u), Math.sqrt(u)];
  const turn = [a * Math.sin(v), a * Math.cos(v), c * Math.sin(w), c * Math.cos(w)] as const;
  // Unknown periods are between 5 and 20 hours, as most of the known ones.
  const hours = data.period ?? 5 * 4 ** random();
  const direction = random() < 0.5 ? -1 : 1;
  return {
    shape,
    kind: SURFACES.indexOf(data.surface.value),
    form,
    axes,
    reach: (library.shapes[shape]?.reach ?? 1) * Math.max(...form),
    color,
    turn,
    speed: (direction * 2 * Math.PI * 24) / hours,
  };
}
