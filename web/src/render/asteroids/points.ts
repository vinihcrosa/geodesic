import {
  AdditiveBlending,
  DynamicDrawUsage,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  MeshBasicNodeMaterial,
  PlaneGeometry,
  type UniformNode,
  type Vector2,
  type Vector3,
} from 'three/webgpu';
import {
  Fn,
  attribute,
  cameraProjectionMatrix,
  cameraViewMatrix,
  dot,
  exp,
  positionGeometry,
  smoothstep,
  step,
  uniform,
  varying,
  vec4,
} from 'three/tsl';
import { LIGHT } from './surface';

/** Radius on the image, in pixels, between which an asteroid turns from a point into a mesh. */
export const POINT_ONLY = 2;
export const MESH_ONLY = 3.6;
/** How fast the light of a point falls around its center. The same as the stars. */
const SHARPNESS = 1.4;
/** Distance from the center of an asteroid to the depth of its point, in radii. */
const NEAR_SIDE = 2.2;

export interface PointOptions {
  readonly capacity: number;
  readonly star: UniformNode<'vec3', Vector3>;
  readonly starColor: UniformNode<'vec3', Vector3>;
  readonly screen: {
    readonly size: UniformNode<'vec2', Vector2>;
    readonly ratio: UniformNode<'float', number>;
    readonly pixelAngle: UniformNode<'float', number>;
  };
}

/**
 * Distant asteroids as points of light. A point has the light of a ball with its size, color and
 * phase, so nothing changes when a mesh takes its place. There is one instance for each asteroid,
 * always in the same place of the buffer, so only the positions change.
 */
export class AsteroidPoints {
  readonly mesh: Mesh<InstancedBufferGeometry, MeshBasicNodeMaterial>;
  /** For each asteroid, x, y and z relative to the camera and the radius, in AU. */
  readonly places: Float32Array;
  /**
   * Radius in pixels of the page under which an asteroid is brighter than in reality, so that the
   * belt can be seen from far away. Zero gives the real light.
   */
  readonly boost = uniform(0);
  /**
   * Radius in pixels of the page that every asteroid has at least, with full light, to show where
   * they are when their real size is invisible. Zero shows only what the eye would see.
   */
  readonly marker = uniform(0);
  /** 1 when the meshes are ready to take the place of large points. */
  readonly handover = uniform(0);
  private readonly buffer: InstancedBufferAttribute;
  /** Albedo of each asteroid. */
  private readonly tints: InstancedBufferAttribute;

  /** `colors` has the albedo of each asteroid. */
  constructor({ capacity, star, starColor, screen }: PointOptions, colors: Float32Array) {
    const plane = new PlaneGeometry(2, 2);
    const geometry = new InstancedBufferGeometry();
    geometry.setIndex(plane.getIndex());
    geometry.setAttribute('position', plane.getAttribute('position'));
    this.places = new Float32Array(4 * capacity);
    this.buffer = new InstancedBufferAttribute(this.places, 4);
    this.buffer.setUsage(DynamicDrawUsage);
    geometry.setAttribute('place', this.buffer);
    this.tints = new InstancedBufferAttribute(colors, 3);
    geometry.setAttribute('tint', this.tints);
    geometry.instanceCount = capacity;

    const material = new MeshBasicNodeMaterial();
    material.transparent = true;
    material.depthWrite = false;
    material.blending = AdditiveBlending;
    const place = attribute<'vec4'>('place', 'vec4');
    const distance = place.xyz.length();
    /** Radius of the asteroid in pixels of the image. */
    const size = place.w.div(distance).div(screen.pixelAngle).toVar();
    // Until the meshes arrive, a close asteroid is only a small point.
    const radius = size.min(MESH_ONLY).max(this.marker.mul(screen.ratio));
    /** Square of the width of the point. */
    const width = radius
      .mul(radius)
      .mul(0.5)
      .add(1 / SHARPNESS)
      .toVar();
    // An asteroid without radius does not exist.
    const reach = width.sqrt().mul(2.4).mul(step(1e-20, place.w)).toVar();
    material.vertexNode = Fn(() => {
      const clip = cameraProjectionMatrix.mul(cameraViewMatrix.mul(vec4(place.xyz, 1))).toVar();
      const offset = positionGeometry.xy.mul(reach).mul(2).div(screen.size).mul(clip.w);
      // As deep as the side that looks at the camera, or the mesh would hide the center of its point.
      const near = place.xyz.mul(place.w.mul(NEAR_SIDE).div(distance).oneMinus().max(0.5));
      const front = cameraProjectionMatrix.mul(cameraViewMatrix.mul(vec4(near, 1)));
      return vec4(clip.xy.add(offset), front.z.div(front.w).mul(clip.w), clip.w);
    })();

    // Mean light of a ball with the surface of surface.ts, by half the angle between the star and
    // the camera. It is within 2% of the exact value.
    const toStar = star.sub(place.xyz).normalize();
    const half = dot(toStar, place.xyz.negate().div(distance)).mul(0.5).add(0.5).clamp(0, 1).sqrt();
    const phase = half.mul(1.086).sub(0.994).mul(half).add(0.774).mul(half).mul(half);
    const onPage = radius.div(screen.ratio).max(1e-6);
    const more = this.boost
      .div(onPage)
      .pow(1.1)
      .mul(smoothstep(1.6, 0.7, onPage))
      .add(1);
    const present = smoothstep(POINT_ONLY, MESH_ONLY, size).mul(this.handover).oneMinus();
    const light = radius.mul(radius).div(width).mul(phase).mul(more).mul(present).mul(LIGHT);
    const color = varying(attribute<'vec3'>('tint', 'vec3').mul(starColor).mul(light));
    const from = varying(positionGeometry.xy.mul(2.4));
    material.colorNode = color.mul(exp(dot(from, from).negate()));
    this.mesh = new Mesh(geometry, material);
    this.mesh.frustumCulled = false;
  }

  /** Changes the albedo of an asteroid. */
  setColor(index: number, color: readonly [number, number, number]): void {
    this.tints.setXYZ(index, ...color);
    this.tints.needsUpdate = true;
  }

  finish(): void {
    this.buffer.needsUpdate = true;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}
