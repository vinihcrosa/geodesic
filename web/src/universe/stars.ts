import type { KnownBody } from '../sim/systems';

const SUN_RADIUS = 695_700 / 149_597_870.7;
const SUN_TEMPERATURE = 5772;
const COLDEST = 2400;
const HOTTEST = 40_000;

/**
 * A star smaller than this burns nothing: it is a white dwarf, which only cools. This is a usual
 * temperature after a thousand million years.
 */
const SMALLEST = 0.04 * SUN_RADIUS;
const DWARF_TEMPERATURE = 14_000;

/** Light of a star compared with the Sun, from its mass, as in stars that burn hydrogen. */
export const luminosityOf = ({ mass, radius }: Pick<KnownBody, 'mass' | 'radius'>): number =>
  radius < SMALLEST
    ? (radius / SUN_RADIUS) ** 2 * (DWARF_TEMPERATURE / SUN_TEMPERATURE) ** 4
    : mass ** 3.5;

/** Temperature of the surface in kelvin: the light of a star leaves through its surface. */
export function temperatureOf(star: Pick<KnownBody, 'mass' | 'radius'>): number {
  const flux = luminosityOf(star) / (star.radius / SUN_RADIUS) ** 2;
  return Math.min(Math.max(SUN_TEMPERATURE * flux ** 0.25, COLDEST), HOTTEST);
}

/** A star seen from some place, and the light that arrives there. */
export interface Lamp {
  readonly slot: number;
  /** Part of all the light, from 0 to 1. */
  readonly share: number;
}

/**
 * The stars that illuminate a point. Bodies are drawn with one light, so the brightest star has more
 * than its real share: the light moves from one to another without a jump.
 */
export function lampsAt(
  stars: readonly { readonly slot: number; readonly luminosity: number }[],
  places: ArrayLike<number>,
  x: number,
  y: number,
  z: number,
): readonly Lamp[] {
  const [only] = stars;
  if (!only) return [];
  if (stars.length === 1) return [{ slot: only.slot, share: 1 }];
  const weights = stars.map(({ slot, luminosity }) => {
    const distance =
      ((places[3 * slot] ?? 0) - x) ** 2 +
      ((places[3 * slot + 1] ?? 0) - y) ** 2 +
      ((places[3 * slot + 2] ?? 0) - z) ** 2;
    return (luminosity / Math.max(distance, 1e-12)) ** 2;
  });
  const all = weights.reduce((sum, weight) => sum + weight, 0);
  return stars.map(({ slot }, i) => ({ slot, share: all > 0 ? (weights[i] ?? 0) / all : 0 }));
}
