import type { Node } from 'three/webgpu';
import {
  Matrix4,
  Mesh,
  MeshBasicNodeMaterial,
  type Data3DTexture,
  type BufferGeometry,
  type Vector3,
} from 'three/webgpu';
import { Fn, If, dot, float, mix, smoothstep, vec3, vec4 } from 'three/tsl';
import type { Layer } from '../lens/sight';
import type { Air } from './air';
import { readWaves } from '../noise-cube';
import { starThroughAir } from './atmosphere';
import type { Wounds } from './wounds';
import { locateOnMap, type MapNode } from './sphere-map';

/** Height over the ground, in radii of the body. The tops of real storms reach 0.0025. */
export const CLOUD_HEIGHT = 0.003;

/** A layer of clouds over the ground, lit by the star through the air. */
export class Clouds {
  readonly mesh: Mesh<BufferGeometry, MeshBasicNodeMaterial>;
  private readonly material = new MeshBasicNodeMaterial();

  /** `star` is the direction of the star along the axes of the body. */
  constructor(
    cover: MapNode,
    patterns: Data3DTexture,
    air: Air,
    geometry: BufferGeometry,
    light: number,
    star: Node<'vec3'> & { value: Vector3 },
    starColor: Node<'vec3'>,
    wounds: Wounds,
    layer: Layer,
  ) {
    this.material.transparent = true;
    this.material.depthWrite = false;
    const result = Fn(() => {
      layer.hideWrong();
      const direction = layer.own.normalize().toVar();
      const point = locateOnMap(direction);
      // The square root goes back to the brightness of the picture, which is closer to thickness.
      const read = (uv: Node<'vec2'>) => cover.sample(uv).grad(point.dx, point.dy).r.sqrt();
      const map = read(point.uv).toVar();
      // Close to the clouds, the map has no more details. Noise breaks its soft edges.
      const texels = point.dx.x.abs().add(point.dy.x.abs()).mul(8192).toVar();
      const near = smoothstep(0.9, 0.2, texels).toVar();
      const thick = map.toVar();
      If(near.greaterThan(0).and(map.greaterThan(0.02)), () => {
        const noise = readWaves(patterns, direction, 520)
          .x.add(readWaves(patterns, direction, 3700).y.mul(0.35))
          .mul(0.8);
        thick.assign(map.add(noise.mul(near).mul(map).mul(map.oneMinus()).mul(1.5)).clamp(0, 1));
      });
      const height = dot(direction, star).toVar();
      // Thicker clouds on the side of the star take light from this one.
      const across = star.sub(direction.mul(height)).toVar();
      const beside = read(locateOnMap(direction.add(across.mul(0.0035)).normalize()).uv);
      const farther = read(locateOnMap(direction.add(across.mul(0.009)).normalize()).uv);
      const shade = beside
        .sub(map)
        .mul(1.1)
        .add(farther.sub(map).mul(0.6))
        .clamp(-0.35, 0.65)
        .toVar();
      const day = smoothstep(-0.05, 0.5, height).mul(0.75).add(height.max(0).mul(0.25));
      const direct = starThroughAir(air, float(1 + CLOUD_HEIGHT), height)
        .mul(day)
        .mul(shade.oneMinus());
      const sky = vec3(...air.gas)
        .mul(0.5)
        .mul(smoothstep(-0.15, 0.3, height));
      const white = mix(vec3(0.6), vec3(0.88), thick);
      const color = white.mul(direct.add(sky)).mul(light).mul(starColor).add(0.0012);
      return vec4(
        color,
        smoothstep(0.12, 0.8, thick).mul(0.96).mul(wounds.intact(direction)).mul(layer.clear),
      );
    })().toVar();
    this.material.vertexNode = layer.vertex;
    this.material.colorNode = result.rgb;
    this.material.opacityNode = result.a;
    this.mesh = new Mesh(geometry, this.material);
    this.mesh.matrixAutoUpdate = false;
    this.mesh.matrix.copy(
      new Matrix4().makeScale(1 + CLOUD_HEIGHT, 1 + CLOUD_HEIGHT, 1 + CLOUD_HEIGHT),
    );
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 2;
  }

  place(geometry: BufferGeometry): void {
    this.mesh.geometry = geometry;
  }

  dispose(): void {
    this.material.dispose();
  }
}
