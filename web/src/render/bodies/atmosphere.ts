import type { Node } from 'three/webgpu';
import {
  CustomBlending,
  Matrix4,
  Mesh,
  MeshBasicNodeMaterial,
  OneFactor,
  OneMinusSrcAlphaFactor,
  Vector3,
  type SphereGeometry,
} from 'three/webgpu';
import {
  Fn,
  Loop,
  dot,
  exp,
  float,
  int,
  positionGeometry,
  uniform,
  varying,
  vec3,
  vec4,
} from 'three/tsl';
import { TOP, type Air } from './air';

/** Part of the light that arrives after more than one reflection in the air. */
const REPEATED = 0.09;

const sum = ({ gas, dust, absorbed }: Air) =>
  vec3(
    gas[0] + dust[0] + absorbed[0],
    gas[1] + dust[1] + absorbed[1],
    gas[2] + dust[2] + absorbed[2],
  );

/**
 * Amount of air from a point to space, compared with a vertical path from the ground. `cosine` is
 * the one of the angle between the direction and the vertical. Approximation of the Chapman
 * function by C. Schüler (GPU Pro 3, 2012), which avoids a second loop.
 */
const airTowards = (air: Air, radius: Node<'float'>, cosine: Node<'float'>): Node<'float'> => {
  const half = Math.PI / 2 / air.scale;
  const c = radius.mul(half).sqrt().toVar();
  const up = exp(float(1).sub(radius).div(air.scale))
    .mul(c)
    .div(c.sub(1).mul(cosine.abs()).add(1))
    .toVar();
  const lowest = radius.mul(cosine.mul(cosine).oneMinus().max(0).sqrt()).toVar();
  const through = exp(float(1).sub(lowest).div(air.scale).min(24))
    .mul(lowest.mul(half).sqrt())
    .mul(2)
    .sub(up);
  return cosine.greaterThan(0).select(up, through);
};

/** Color of the star's light at a point, after crossing the air. */
export const starThroughAir = (
  air: Air,
  radius: Node<'float'>,
  cosine: Node<'float'>,
): Node<'vec3'> =>
  exp(
    sum(air)
      .mul(airTowards(air, radius, cosine))
      .negate(),
  );

/** The air around a body, drawn over it: blue sky, haze and the bright line of the horizon. */
export class Atmosphere {
  readonly mesh: Mesh<SphereGeometry, MeshBasicNodeMaterial>;
  private readonly material = new MeshBasicNodeMaterial();
  private readonly radius: number;
  private readonly camera = uniform(new Vector3());
  private readonly star = uniform(new Vector3(1, 0, 0));
  private readonly inverse = new Matrix4();
  private readonly outer = new Matrix4();

  /**
   * `light` is the brightness of a white surface under the star, and `color` the one of its light.
   * `steps` is the number of points of each line of sight.
   */
  constructor(
    air: Air,
    geometry: SphereGeometry,
    light: number,
    color: Node<'vec3'>,
    steps: number,
  ) {
    this.radius = 1 + TOP * air.scale;
    this.material.transparent = true;
    this.material.depthWrite = false;
    this.material.blending = CustomBlending;
    this.material.blendSrc = OneFactor;
    this.material.blendDst = OneMinusSrcAlphaFactor;
    const result = this.scatter(air, color.mul(light * Math.PI), steps).toVar();
    this.material.colorNode = result.rgb;
    this.material.opacityNode = result.a;
    this.mesh = new Mesh(geometry, this.material);
    this.mesh.matrixAutoUpdate = false;
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 3;
  }

  /** `body` places the unit sphere, and `star` is the position of the star from the camera. */
  place(body: Matrix4, star: Vector3, geometry: SphereGeometry): void {
    this.mesh.geometry = geometry;
    this.outer.makeScale(this.radius, this.radius, this.radius);
    this.mesh.matrix.copy(this.outer);
    this.mesh.matrixWorldNeedsUpdate = true;
    this.inverse.copy(body).invert();
    this.camera.value.set(0, 0, 0).applyMatrix4(this.inverse);
    this.star.value.copy(star).applyMatrix4(this.inverse).normalize();
  }

  dispose(): void {
    this.material.dispose();
  }

  /** Light added in rgb, and part of the background that disappears in alpha. */
  private scatter(air: Air, light: Node<'vec3'>, steps: number) {
    return Fn(() => {
      // In units of the body, where the ground is a sphere of radius 1 even for flattened bodies.
      const start = varying(positionGeometry).normalize().mul(this.radius).toVar();
      const ray = start.sub(this.camera).normalize().toVar();
      const b = dot(start, ray).toVar();
      const inside = b
        .mul(b)
        .sub(this.radius ** 2 - 1)
        .toVar();
      const ground = inside.greaterThan(0).toVar();
      const far = b.negate().mul(2).max(0).toVar();
      const length = ground.select(b.negate().sub(inside.max(0).sqrt()), far).toVar();

      const all = sum(air);
      const crossed = float(0).toVar();
      const single = vec3(0).toVar();
      const repeated = vec3(0).toVar();
      const last = float(0).toVar();
      Loop({ start: int(1), end: int(steps), type: 'int', condition: '<=' }, ({ i }) => {
        const x = float(i).div(steps).toVar();
        // More points where the air is denser: next to the ground, or in the middle of the path.
        const u = x.mul(2).sub(1).toVar();
        const middle = u.mul(u.abs()).mul(0.7).add(u.mul(0.3)).mul(0.5).add(0.5);
        const next = ground.select(x.oneMinus().mul(x.oneMinus()).oneMinus(), middle).toVar();
        const step = next.sub(last).mul(length).toVar();
        const point = start.add(ray.mul(next.add(last).mul(0.5).mul(length))).toVar();
        last.assign(next);
        const height = point.length().toVar();
        const amount = exp(float(1).sub(height).div(air.scale).min(0)).mul(step).div(air.scale);
        const piece = amount.toVar();
        const seen = exp(all.mul(crossed.add(piece.mul(0.5))).negate()).toVar();
        crossed.addAssign(piece);
        const towards = airTowards(air, height, dot(point, this.star).div(height)).toVar();
        single.addAssign(seen.mul(exp(all.mul(towards).negate())).mul(piece));
        repeated.addAssign(seen.mul(exp(all.mul(towards).mul(-0.22))).mul(piece));
      });

      const cosine = dot(ray, this.star).toVar();
      const g = air.forward;
      const gas = cosine
        .mul(cosine)
        .add(1)
        .mul(3 / (16 * Math.PI));
      const dust = float(1 - g * g)
        .div(
          float(1 + g * g)
            .sub(cosine.mul(2 * g))
            .pow(1.5),
        )
        .div(4 * Math.PI);
      const scattered = vec3(...air.gas)
        .mul(gas)
        .add(vec3(...air.dust).mul(dust));
      const added = single
        .mul(scattered)
        .add(repeated.mul(vec3(...air.gas).add(vec3(...air.dust))).mul(REPEATED / Math.PI))
        .mul(light);
      const left = exp(all.mul(crossed).negate());
      return vec4(added, dot(left, vec3(0.3, 0.5, 0.2)).oneMinus());
    })();
  }
}
