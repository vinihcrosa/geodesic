import type { AsteroidData } from '../sim/belt';
import type { BodyMatter, Material } from '../sim/messages';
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

const MATERIAL_OF_SURFACE = { carbon: 'carbon', stony: 'rock', metal: 'metal' } as const;

/** Its rotation is too small to matter in an impact. */
export const asteroidMatter = ({ surface }: AsteroidData): BodyMatter => ({
  material: MATERIAL_OF_SURFACE[surface.value],
  spin: [0, 0, 0],
});
