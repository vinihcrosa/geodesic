import { LIGHT_SPEED, horizonRadius } from '../sim/core';
import type { KnownBody } from '../sim/systems';
import type { Triple } from '../sim/messages';

const EARTH_MASS = 3.003489615450203e-6;
const KILOMETER = 1 / 149_597_870.7;
const SUN_RADIUS = 695_700 * KILOMETER;

/** Mass from which gas shines as a star, and the one of the largest stars, in solar masses. */
const LIGHTEST_STAR = 0.075;
const HEAVIEST_STAR = 150;
/**
 * The lightest star can become a black hole here, although no real star leaves one under 2.5 Suns. The
 * heaviest one is similar to the largest that are known.
 */
const LIGHTEST_HOLE = LIGHTEST_STAR;
const HEAVIEST_HOLE = 1e9;
const HEAVIEST_ASTEROID = 0.05 * EARTH_MASS;
const LARGEST_RADIUS = 500 * SUN_RADIUS;
/** Largest radius of a planet: the most inflated ones have about two times the one of Jupiter. */
const LARGEST_PLANET = 2.5 * 69_911 * KILOMETER;
/** Density of the lightest planets known, in solar masses per cubic AU: 0.03 g/cm³. */
const LIGHTEST = (0.03 * 1e12 * KILOMETER ** -3) / 1.988_41e30;
const SMALLEST_RADIUS = 1e-3 * KILOMETER;
/** Farthest place from the center of the system, in AU. The camera reaches the same distance. */
export const EDGE = 400;

/** Why a mass is not possible for a kind of body, or null. In solar masses. */
export function checkMass(mass: number, kind: KnownBody['kind']): string | null {
  if (!Number.isFinite(mass)) return 'Write a number, such as 1.5 or 6e24.';
  if (mass <= 0) return 'Every body has some mass. Use more than zero.';
  if (kind === 'star') {
    if (mass < LIGHTEST_STAR) return 'Too light to shine. A star needs 0.075 Suns, or 79 Jupiters.';
    if (mass > HEAVIEST_STAR) return 'No star is this heavy. The limit is 150 Suns.';
    return null;
  }
  if (kind === 'black-hole') {
    if (mass < LIGHTEST_HOLE)
      return 'Smaller than a hill, so nothing could be seen. Use 0.075 Suns or more.';
    if (mass > HEAVIEST_HOLE) return 'Larger than the whole system. The limit is a billion Suns.';
    return null;
  }
  if (kind === 'asteroid') {
    return mass > HEAVIEST_ASTEROID
      ? 'As heavy as a planet. Up to 0.05 Earths, or add a planet.'
      : null;
  }
  return mass >= LIGHTEST_STAR ? 'This much gas would shine. Add a star instead.' : null;
}

/** Why a radius is not possible for a body with this mass, or null. In AU. */
export function checkRadius(
  radius: number,
  mass: number,
  kind: KnownBody['kind'] = 'planet',
): string | null {
  // The radius of a black hole follows its mass.
  if (kind === 'black-hole') return null;
  if (!Number.isFinite(radius)) return 'Write a number, such as 6371.';
  if (radius <= 0) return 'Use more than zero.';
  if (radius < SMALLEST_RADIUS) return 'The smallest radius is 1 meter.';
  if (kind !== 'star') {
    if (radius > LARGEST_PLANET) return 'No planet is this large. The limit is 2.5 Jupiters.';
    if (mass > 0 && mass < LIGHTEST * (4 / 3) * Math.PI * radius ** 3) {
      return 'Too large for its mass: it would be lighter than smoke. Give it more mass first.';
    }
  }
  if (radius > LARGEST_RADIUS) return 'The largest radius is 500 times the one of the Sun.';
  if (radius < horizonRadius(mass)) {
    return 'So much mass in this size is a black hole. Add one of them instead.';
  }
  return null;
}

/** Why a place is not possible, or null. `position` is from the center of the system, in AU. */
export function checkPosition(
  position: Triple,
  radius: number,
  others: readonly { readonly name: string; readonly position: Triple; readonly radius: number }[],
): string | null {
  if (!position.every(Number.isFinite)) return 'Write a number, such as 1.5 or -0.2.';
  if (Math.hypot(...position) > EDGE) return `Up to ${EDGE} AU from the center.`;
  const hit = others.find(
    (other) =>
      Math.hypot(...position.map((v, k) => v - (other.position[k] ?? 0))) < other.radius + radius,
  );
  return hit ? `${hit.name} is already in this place.` : null;
}

/** Why a velocity is not possible, or null. In AU per day. */
export function checkVelocity(velocity: Triple): string | null {
  if (!velocity.every(Number.isFinite)) return 'Write a number, such as 29.8 or -5.';
  return Math.hypot(...velocity) >= LIGHT_SPEED
    ? 'Nothing is faster than light, 299,792 km/s.'
    : null;
}
