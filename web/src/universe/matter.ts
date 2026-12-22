import type { AsteroidData } from '../sim/belt';
import type { BodyMatter, Material, Triple } from '../sim/messages';
import type { KnownBody } from '../sim/systems';

const EARTH_MASS = 3.003489615450203e-6;
/** One gram per cubic centimeter, in solar masses and AU. */
export const WATER_DENSITY = 1.6837e6;
/** Moment of inertia of a sphere with uniform density, as in the core. */
const INERTIA = 0.4;

/** Mean density of a body, compared with water. */
export const densityOf = ({ mass, radius }: Pick<KnownBody, 'mass' | 'radius'>): number =>
  mass / ((4 / 3) * Math.PI * radius ** 3) / WATER_DENSITY;

/** What a body is made of, from its kind, mass and density. */
export function materialOf(body: Pick<KnownBody, 'kind' | 'mass' | 'radius'>): Material {
  if (body.kind === 'star') return 'plasma';
  if (body.kind === 'black-hole') return 'hole';
  const density = densityOf(body);
  if (body.kind === 'asteroid') return density > 4.5 ? 'metal' : density < 1.6 ? 'carbon' : 'rock';
  if (density >= 2.4 && body.mass < 50 * EARTH_MASS) return 'rock';
  return body.mass > 2 * EARTH_MASS ? 'gas' : 'ice';
}

/** Matter and rotation of a body, for the simulation. */
export function matterOf(body: KnownBody): BodyMatter {
  const { mass, radius, rotation } = body;
  const spin = INERTIA * mass * radius ** 2 * rotation.speed;
  const [x, y, z] = rotation.pole;
  return { material: materialOf(body), spin: [x * spin, y * spin, z * spin] };
}

/** Smallest change of a rotation that matters, as a part of it. */
const SAME_ROTATION = 1e-4;

/**
 * The rotation that a body has with another mass, radius and angular momentum. The north pole stays
 * on the side where it was, so that a world can start to turn backwards.
 */
export function rotationAfter(
  { kind, rotation }: KnownBody,
  { mass, radius, spin }: Pick<KnownBody, 'mass' | 'radius'> & { readonly spin: Triple },
): KnownBody['rotation'] {
  // The model has no rotation. The core only keeps what the hole received.
  if (kind === 'black-hole') return rotation;
  const size = Math.hypot(...spin);
  const inertia = INERTIA * mass * radius ** 2;
  if (!(inertia > 0)) return rotation;
  if (size === 0) return rotation.speed === 0 ? rotation : { ...rotation, speed: 0, changed: true };
  const along = spin.reduce((sum, v, k) => sum + v * (rotation.pole[k] ?? 0), 0) / size;
  const side = along < 0 ? -1 : 1;
  const speed = (side * size) / inertia;
  const near = Math.abs(speed - rotation.speed) <= SAME_ROTATION * Math.abs(rotation.speed);
  if (near && 1 - Math.abs(along) < SAME_ROTATION ** 2) return rotation;
  const pole = spin.map((v) => (side * v) / size) as unknown as Triple;
  return { ...rotation, pole, speed, changed: true };
}

const MATERIAL_OF_SURFACE = { carbon: 'carbon', stony: 'rock', metal: 'metal' } as const;

/** Its rotation is too small to matter in an impact. */
export const asteroidMatter = ({ surface }: AsteroidData): BodyMatter => ({
  material: MATERIAL_OF_SURFACE[surface.value],
  spin: [0, 0, 0],
});
