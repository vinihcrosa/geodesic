import type { Data3DTexture, Node } from 'three/webgpu';
import {
  Fn,
  If,
  dot,
  exp,
  float,
  floor,
  fract,
  max,
  mix,
  select,
  smoothstep,
  step,
  vec3,
  vec4,
} from 'three/tsl';
import { readWaves } from '../noise-cube';

/**
 * Ground that is too small for the maps: craters, stones and sand, calculated from the position on
 * the asteroid and its seed. Everything is a slope with an exact formula, so nothing has to be
 * downloaded and no detail is blurred from close.
 */

/** Cells with a crater or a stone in each unit of length, which is the radius of the asteroid. */
const CELLS = [34, 97, 275, 780];
/** Part of the stones that exists in each size of cells: large ones are rare. */
const STONES = [0.12, 0.5, 1, 1];
/** Waves of sand in each unit. */
const WAVES = [24, 71, 210, 620, 1900];
/** How much each one changes the brightness. */
const SPOTS = [0.18, 0.14, 0.09, 0.07, 0.07];
/** The size of a cell in pixels where it starts to be visible, and where it is completely visible. */
const HIDDEN = 5;
const VISIBLE = 14;
/** Farthest distance from a crater or a stone where it changes the ground, in cells. */
const REACH = 0.75;

export interface GroundPoint {
  /** Position on the surface, in radii. */
  readonly position: Node<'vec3'>;
  /** Different for each asteroid. */
  readonly seed: Node<'vec3'>;
  /** Size of a pixel on the surface, in radii. */
  readonly footprint: Node<'float'>;
  /** Part of the cells with a stone, and with a crater, from 0 to 1. */
  readonly stones: Node<'float'>;
  readonly craters: Node<'float'>;
  /** Height of the relief, from 0 to 1. */
  readonly roughness: Node<'float'>;
  /** First of `CELLS` and of `WAVES`, because the maps of measured asteroids have smaller details. */
  readonly first: number;
}

/** Four random values from 0 to 1 for a cell. */
const random = (cell: Node<'vec3'>): Node<'vec4'> => {
  const a = fract(vec4(cell.xyzx).mul(vec4(0.1031, 0.103, 0.0973, 0.1099))).toVar();
  a.addAssign(dot(a, a.wzxy.add(33.33)));
  return fract(a.xxyz.add(a.yzzw).mul(a.zywx));
};

/**
 * Slope of the ground in x, y and z, to subtract from the normal, and in w how much brighter it is.
 */
export const ground = (noise: Data3DTexture, point: GroundPoint): Node<'vec4'> =>
  Fn(() => {
    const { position, seed, footprint, stones, craters, roughness, first } = point;
    const slope = vec3(0).toVar();
    const light = float(0).toVar();
    // Some areas have more craters.
    const area = readWaves(noise, position.add(seed), 2.9).x.mul(0.55).add(1);
    const many = craters.mul(area).oneMinus().toVar();
    CELLS.forEach((frequency, level) => {
      if (level < first) return;
      const size = float(1).div(footprint.mul(frequency)).toVar();
      const visible = smoothstep(HIDDEN, VISIBLE, size).toVar();
      If(visible.greaterThan(0), () => {
        const place = position
          .mul(frequency)
          .add(seed.mul(37 + 11 * level))
          .toVar();
        // The same crater is not a perfect circle twice.
        const uneven = readWaves(noise, position.add(seed), frequency * 0.55).toVar();
        const corner = floor(place.sub(0.5)).toVar();
        const few = stones.mul(STONES[level] ?? 1).toVar();
        for (let k = 0; k < 8; k += 1) {
          const cell = corner.add(vec3(k & 1, (k >> 1) & 1, k >> 2)).toVar();
          const chance = random(cell).toVar();
          const center = cell.add(0.5).add(chance.xyz.sub(0.5).mul(0.5));
          const from = place.sub(center).toVar();
          // Most cells are empty or too far away, and end here.
          const used = chance.w.lessThan(few).or(chance.w.greaterThan(many));
          If(used.and(dot(from, from).lessThan(REACH * REACH)), () => {
            // Small ones are the most common.
            const other = fract(chance.w.mul(17.31).add(chance.x)).toVar();
            const isStone = step(chance.w, few).toVar();
            const radius = mix(0.14, 0.52, other.mul(mix(other, 1, isStone))).toVar();
            // Nothing is cut at the end of the cells that are read.
            const here = smoothstep(REACH, REACH * 0.8, from.length())
              .mul(visible)
              .toVar();
            // Stones have sides of different lengths and corners.
            const away = from
              .mul(mix(vec3(1), chance.yzx.mul(0.8).add(0.7), isStone))
              .add(uneven.mul(radius).mul(isStone.mul(0.45).add(0.3)))
              .toVar();
            const distance = away.length().max(1e-4).toVar();
            const t = distance.div(radius).toVar();
            const inside = smoothstep(1, 0.7, t);
            If(isStone.greaterThan(0), () => {
              // A dome with a steep side, and a little sand around it.
              const dome = select(
                t.lessThan(0.8),
                t.mul(t).mul(t).mul(-2.6).sub(t.mul(0.35)),
                exp(t.sub(0.8).mul(-9)).mul(-0.35),
              );
              slope.addAssign(away.mul(dome.div(distance).mul(here)));
              light.addAssign(inside.mul(other.sub(0.42)).mul(here).mul(0.75));
            }).Else(() => {
              // Dust fills the craters with time, so most of them are shallow.
              const age = fract(chance.w.mul(41.7).add(chance.y)).toVar();
              const depth = mix(1.05, 0.16, age.sqrt());
              // A bowl, an edge and a slope down around it.
              const edge = smoothstep(0.8, 1.12, t).mul(exp(t.max(1).sub(1).mul(-4)));
              const bowl = t.mul(smoothstep(1.06, 0.74, t)).sub(edge.mul(0.42));
              slope.addAssign(away.mul(bowl.mul(depth).div(distance).mul(here)));
              // The rock that a new crater threw around it is still bright.
              const thrown = smoothstep(2.1, 0.9, t).mul(smoothstep(0.12, 0.02, age));
              light.addAssign(thrown.mul(0.3).sub(inside.mul(0.06)).mul(here));
            });
          });
        }
      });
    });
    WAVES.slice(first).forEach((frequency, k) => {
      const visible = smoothstep(2.5, 7, float(1).div(footprint.mul(frequency))).toVar();
      If(visible.greaterThan(0), () => {
        const waves = readWaves(noise, position.add(seed), frequency).toVar();
        slope.addAssign(waves.mul(visible).mul(0.34 * 0.82 ** (k + first)));
        light.addAssign(waves.y.mul(visible).mul(SPOTS[k + first] ?? 0));
      });
    });
    return vec4(slope.mul(roughness), light);
  })();

/** The normal of a surface after a slope, which cannot point away from the surface. */
export const bend = (normal: Node<'vec3'>, slope: Node<'vec3'>): Node<'vec3'> =>
  normal.sub(slope.sub(normal.mul(dot(slope, normal)))).normalize();

/** Light of a star on rough metal, compared with the one of a white surface. */
export const metalShine = (
  normal: Node<'vec3'>,
  toStar: Node<'vec3'>,
  toEye: Node<'vec3'>,
  roughness: Node<'float'>,
): Node<'float'> =>
  Fn(() => {
    const half = toStar.add(toEye).normalize();
    const a2 = roughness.pow(4).toVar();
    const nh = max(dot(normal, half), 0).toVar();
    const spread = nh.mul(nh).mul(a2.sub(1)).add(1).toVar();
    const nl = max(dot(normal, toStar), 0).toVar();
    const nv = max(dot(normal, toEye), 0.05);
    // Hammon's approximation of the parts that hide each other.
    const visibility = float(0.5).div(mix(nl.mul(nv).mul(2), nl.add(nv), a2.sqrt()).max(1e-3));
    return a2.div(spread.mul(spread)).mul(visibility).mul(nl);
  })();
