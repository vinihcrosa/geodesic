import type { Data3DTexture, Node, TextureNode, UniformNode, Vector3 } from 'three/webgpu';
import {
  Fn,
  If,
  abs,
  atan,
  cross,
  dot,
  float,
  fwidth,
  int,
  ivec2,
  max,
  mix,
  select,
  smoothstep,
  step,
  texture,
  textureLoad,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import { blackbody } from '../blackbody';
import { readWaves } from '../noise-cube';
import { bend, ground, metalShine } from './ground';
import type { ShapeMaps } from './shapes';

/** Part of each side of the maps where the image continues: 8 of 512 pixels. */
const BORDER = 8 / 512;
/** Light of the star on every body, whatever its distance: the eye adapts. As in globe.ts. */
export const LIGHT = 1.95;
/** Light of the night side, from the stars. */
const NIGHT = 0.009;
/** Light that reaches a point from the ground around it, compared with the one of the star. */
const BOUNCE = 0.16;
/** Half the width of the edge of a shadow, as the sine of an angle. */
const PENUMBRA = 0.09;
/** Square of the width of the change between day and night on a slope, as the cosine of an angle. */
const SOFT_NIGHT = 0.0025;

/** The maps as nodes. Their textures change when the real ones arrive. */
export interface MapNodes {
  readonly positions: TextureNode;
  readonly normal: TextureNode;
  readonly horizon: TextureNode;
}

export function createNodes(maps: ShapeMaps): MapNodes {
  return {
    positions: textureLoad(maps.positions),
    normal: texture(maps.normal),
    horizon: texture(maps.horizon),
  };
}

/** Turns a vector with a quaternion. */
export const rotate = (v: Node<'vec3'>, q: Node<'vec4'>): Node<'vec3'> =>
  v.add(cross(q.xyz, cross(q.xyz, v).add(v.mul(q.w))).mul(2));

export const rotateBack = (v: Node<'vec3'>, q: Node<'vec4'>): Node<'vec3'> =>
  rotate(v, vec4(q.xyz.negate(), q.w));

/** Direction of a place in the square, from 0 to 1. The same as `unfold` in asteroid_shapes.py. */
function unfold(place: Node<'vec2'>): Node<'vec3'> {
  const p = place.mul(2).sub(1).toVar();
  const z = float(1).sub(abs(p.x)).sub(abs(p.y)).toVar();
  const back = z.negate().max(0);
  const x = p.x.sub(select(p.x.greaterThanEqual(0), back, back.negate()));
  const y = p.y.sub(select(p.y.greaterThanEqual(0), back, back.negate()));
  return vec3(x, y, z).normalize();
}

/** Compressed normals can be zero, and an undefined pixel would spread to the whole image. */
const safeNormalize = (v: Node<'vec3'>): Node<'vec3'> => v.div(v.length().max(1e-4));

/** Reads a texture with a layer for each shape, or with only one shape. */
const layered = (node: TextureNode, layer: Node<'int'> | null): TextureNode =>
  layer ? node.depth(layer) : node;

/** Position of a vertex, between its own level of detail and the next one. */
export function shapePosition(
  { positions }: MapNodes,
  layer: Node<'int'> | null,
  fine: Node<'vec2'>,
  coarse: Node<'vec4'>,
  morph: Node<'float'>,
): Node<'vec3'> {
  const read = (at: Node<'vec2'>) => layered(positions.sample(ivec2(at.add(0.5))), layer).xyz;
  return mix(read(fine), read(coarse.xy).add(read(coarse.zw)).mul(0.5), morph);
}

/** Everything that changes the look of a point of an asteroid. Vectors are along its own axes. */
export interface SurfacePoint {
  readonly maps: MapNodes;
  readonly layer: Node<'int'> | null;
  /** Place in the square of the grid. */
  readonly place: Node<'vec2'>;
  /** Proportions of this asteroid, compared with its shape. */
  readonly form: Node<'vec3'>;
  /** Position on the surface, in radii. */
  readonly position: Node<'vec3'>;
  readonly toStar: Node<'vec3'>;
  readonly toEye: Node<'vec3'>;
  readonly albedo: Node<'vec3'>;
  /** Three values from 0 to 1 that change what the ground looks like. */
  readonly seed: Node<'vec3'>;
  /** Kind of surface: its index in `SURFACES`. */
  readonly kind: Node<'float'>;
  /** From 0, cold, to 1, molten. */
  readonly heat: Node<'float'>;
  /** The maps come from a spacecraft, so the invented ground is only smaller than their details. */
  readonly measured: boolean;
  readonly starColor: UniformNode<'vec3', Vector3>;
  readonly noise: Data3DTexture;
}

/** Differences of brightness between areas. `ground` has the smaller ones. */
function brightness(
  noise: Data3DTexture,
  position: Node<'vec3'>,
  footprint: Node<'float'>,
): Node<'float'> {
  const layer = (frequency: number, amount: number) => {
    // The noise has no smaller versions, so each part disappears before it can flicker.
    const visible = smoothstep(0.7, 0.25, footprint.mul(frequency));
    return readWaves(noise, position, frequency).x.mul(visible).mul(amount);
  };
  return float(1).add(layer(1.7, 0.2)).add(layer(7, 0.16)).max(0.3);
}

/** Light of a hot rock: its crust breaks, and the inside and the hollows cool later. */
const moltenLight = (
  noise: Data3DTexture,
  position: Node<'vec3'>,
  heat: Node<'float'>,
  hollow: Node<'float'>,
): Node<'vec3'> => {
  const rough = readWaves(noise, position, 2.6)
    .x.mul(0.5)
    .add(readWaves(noise, position, 9).y.mul(0.4));
  const shown = heat
    .mul(1.55)
    .sub(0.55)
    .add(rough.mul(0.6))
    .add(hollow.oneMinus().mul(0.5))
    .clamp(0, 1)
    .mul(smoothstep(0.01, 0.15, heat));
  return blackbody(mix(900, 1850, shown))
    .xyz.mul(shown.pow(2))
    .mul(2.7);
};

/** Light reflected by an asteroid, with the shadows that it casts on itself. */
export const shadeSurface = (point: SurfacePoint): Node<'vec3'> =>
  Fn(() => {
    const { maps, layer, form } = point;
    const uv = mix(vec2(BORDER), vec2(1 - BORDER), point.place).toVar();
    const map = layered(maps.normal.sample(uv), layer).toVar();
    const relief = safeNormalize(map.xyz.mul(2).sub(1).div(form)).toVar();
    const toStar = point.toStar.normalize().toVar();
    const toEye = point.toEye.normalize().toVar();

    // The horizon was measured on the shape before its proportions changed, which does not change
    // what hides what, only the directions.
    const star = toStar.div(form).normalize().toVar();
    const up = unfold(point.place).toVar();
    const helper = select(abs(up.z).lessThan(0.9), vec3(0, 0, 1), vec3(1, 0, 0));
    const first = cross(helper, up).normalize().toVar();
    const second = cross(up, first);
    const azimuth = atan(dot(star, second), dot(star, first)).mul(4 / Math.PI);
    /** How close each of four directions is to the one of the star, up to 1. */
    const share = (a: number) => {
      const apart = abs(azimuth.sub(vec4(a, a + 1, a + 2, a + 3))).toVar();
      return max(apart.min(apart.sub(8).abs()).oneMinus(), 0);
    };
    const half = (part: number) => {
      const at = layer ? layer.mul(2).add(part) : int(part);
      return maps.horizon.sample(uv).depth(at);
    };
    const horizon = dot(half(0), share(0))
      .add(dot(half(1), share(4)))
      .mul(2)
      .sub(1);
    const height = dot(star, up);
    const lit = smoothstep(horizon.sub(PENUMBRA), horizon.add(PENUMBRA), height);

    const stony = step(0.5, point.kind).mul(step(point.kind, 1.5)).toVar();
    const metal = step(1.5, point.kind).toVar();
    const carbon = float(1).sub(stony).sub(metal).toVar();
    const { seed } = point;
    /** Slopes lose their dust and show the rock under it. */
    const bare = smoothstep(0.1, 0.42, dot(relief, up).oneMinus()).toVar();
    const footprint = fwidth(point.position).length().toVar();
    const near = ground(point.noise, {
      position: point.position,
      seed: seed.mul(9),
      footprint,
      // The measured dark one is Bennu, a pile of rocks.
      stones: mix(0.1, 0.45, seed.x)
        .add(carbon.mul(point.measured ? 0.5 : 0.12))
        .add(bare.mul(0.15)),
      craters: mix(0.2, 0.5, seed.y).sub(bare.mul(0.12)),
      roughness: mix(0.45, 0.95, seed.z).add(bare.mul(0.15)),
      first: point.measured ? 1 : 0,
    }).toVar();
    const normal = bend(relief, near.xyz).toVar();

    // Lunar-Lambert law, as for the moons: dust reflects light back to the star.
    // The edge of the night is not sharp, because each pixel has slopes that are not drawn.
    const towards = dot(normal, toStar).toVar();
    const direct = towards.add(towards.mul(towards).add(SOFT_NIGHT).sqrt()).mul(0.5).toVar();
    const facing = max(dot(normal, toEye), 0.03);
    // A part follows the law of a matte surface, which shows the relief better.
    const matte = mix(0.25, 0.45, seed.z).add(bare.mul(0.15));
    const dusty = mix(direct.mul(2).div(direct.add(facing)).min(1.4), direct, matte);
    const light = point.starColor.mul(dusty.mul(lit).mul(LIGHT));
    // The space makes the dust of stony asteroids redder and darker than the rock under it.
    const fresh = mix(vec3(1), vec3(1.16, 1.24, 1.34), stony).mul(carbon.mul(0.14).add(1));
    const dirt = brightness(point.noise, point.position.add(seed.mul(5)), footprint);
    const albedo = point.albedo
      .mul(dirt)
      .mul(near.w.add(1).max(0.35))
      .mul(mix(vec3(1), fresh, bare))
      .toVar();
    const shine = metalShine(normal, toStar, toEye, mix(0.55, 0.72, seed.y))
      .mul(lit)
      .mul(metal)
      .mul(mix(0.5, 0.85, bare));
    // The parts that hide the sky are lit, and send some of that light to the shadows between them.
    const bounce = map.w
      .oneMinus()
      .mul(smoothstep(-0.1, 0.5, height))
      .mul(BOUNCE * LIGHT);
    const reflection = albedo.mul(2.4).mul(point.starColor).mul(shine.mul(LIGHT));
    const cold = albedo
      .mul(light.add(point.starColor.mul(bounce)).add(map.w.mul(NIGHT)))
      .add(reflection)
      .toVar();
    If(point.heat.greaterThan(0.01), () => {
      cold.assign(
        cold
          .mul(point.heat.mul(0.85).oneMinus())
          .add(moltenLight(point.noise, point.position.add(seed.mul(5)), point.heat, map.w)),
      );
    });
    return cold;
  })();
