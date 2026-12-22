import {
  DynamicDrawUsage,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  MeshBasicNodeMaterial,
  PlaneGeometry,
  SphereGeometry,
  type UniformNode,
  type Vector3,
} from 'three/webgpu';
import {
  Fn,
  attribute,
  cameraProjectionMatrix,
  cameraViewMatrix,
  dot,
  mix,
  normalWorld,
  positionGeometry,
  positionLocal,
  positionWorld,
  smoothstep,
  varying,
  vec4,
} from 'three/tsl';
import type { ScreenUniforms } from './ribbons';

function dynamic(count: number, size: number): InstancedBufferAttribute {
  const buffer = new InstancedBufferAttribute(new Float32Array(count * size), size);
  buffer.setUsage(DynamicDrawUsage);
  return buffer;
}

function copyGeometry(source: SphereGeometry | PlaneGeometry): InstancedBufferGeometry {
  const geometry = new InstancedBufferGeometry();
  geometry.setIndex(source.getIndex());
  for (const name of ['position', 'normal']) {
    geometry.setAttribute(name, source.getAttribute(name));
  }
  geometry.instanceCount = 0;
  return geometry;
}

/** Massive bodies as simple spheres, lit by the star. */
export class Spheres {
  readonly mesh: Mesh;
  private readonly geometry = copyGeometry(new SphereGeometry(1, 64, 32));
  private readonly material = new MeshBasicNodeMaterial();
  /** Center relative to the camera and radius. */
  private readonly place: InstancedBufferAttribute;
  /** Color, and how much light and shadow are ignored, from 0 to 1. */
  private readonly look: InstancedBufferAttribute;
  private readonly capacity: number;
  private count = 0;

  constructor(capacity: number, sun: UniformNode<'vec3', Vector3>) {
    this.capacity = capacity;
    this.place = dynamic(capacity, 4);
    this.look = dynamic(capacity, 4);
    this.geometry.setAttribute('place', this.place);
    this.geometry.setAttribute('look', this.look);
    const place = attribute<'vec4'>('place', 'vec4');
    const look = varying(attribute<'vec4'>('look', 'vec4'));
    const { material } = this;
    material.positionNode = positionLocal.mul(place.w).add(place.xyz);
    material.colorNode = Fn(() => {
      const facing = dot(normalWorld, positionWorld.normalize().negate()).max(0);
      const light = dot(normalWorld, sun.sub(positionWorld).normalize());
      // The night side stays visible: this view shows where bodies are, not how they look.
      const planet = look.rgb.mul(smoothstep(-0.12, 0.9, light).mul(1.05).add(0.09));
      return mix(planet, look.rgb.mul(facing.mul(0.6).add(0.4)), look.a);
    })();
    this.mesh = new Mesh(this.geometry, material);
    this.mesh.frustumCulled = false;
  }

  begin(): void {
    this.count = 0;
  }

  /** `flat` goes from 0, a sphere lit by the star, to 1, a uniform marker. */
  add(
    x: number,
    y: number,
    z: number,
    radius: number,
    color: readonly [number, number, number],
    flat: number,
  ): void {
    if (this.count === this.capacity) return;
    this.place.array.set([x, y, z, radius], this.count * 4);
    this.look.array.set([...color, flat], this.count * 4);
    this.count += 1;
  }

  finish(): void {
    this.geometry.instanceCount = this.count;
    this.mesh.visible = this.count > 0;
    this.place.needsUpdate = true;
    this.look.needsUpdate = true;
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
  }
}

/** Small bodies as round points with a fixed size in pixels. */
export class Points {
  readonly mesh: Mesh;
  /** x, y and z of each point relative to the camera. Call `finish` after changing it. */
  readonly positions: Float32Array;
  private readonly geometry = copyGeometry(new PlaneGeometry(2, 2));
  private readonly material = new MeshBasicNodeMaterial();
  private readonly place: InstancedBufferAttribute;

  constructor(
    capacity: number,
    diameter: number,
    color: readonly [number, number, number],
    screen: ScreenUniforms,
  ) {
    this.positions = new Float32Array(capacity * 3);
    this.place = new InstancedBufferAttribute(this.positions, 3);
    this.place.setUsage(DynamicDrawUsage);
    this.geometry.setAttribute('place', this.place);
    const { material } = this;
    material.transparent = true;
    material.depthWrite = false;
    const radius = screen.ratio.mul(diameter / 2).add(0.5);
    const place = attribute<'vec3'>('place', 'vec3');
    material.vertexNode = Fn(() => {
      const clip = cameraProjectionMatrix.mul(cameraViewMatrix.mul(vec4(place, 1))).toVar();
      const offset = positionGeometry.xy.mul(radius).mul(2).div(screen.size).mul(clip.w);
      return vec4(clip.xy.add(offset), clip.zw);
    })();
    const distance = varying(positionGeometry.xy.mul(radius)).length();
    material.colorNode = vec4(...color, 1).rgb;
    material.opacityNode = smoothstep(radius.sub(1.2), radius, distance).oneMinus().mul(0.7);
    this.mesh = new Mesh(this.geometry, material);
    this.mesh.frustumCulled = false;
  }

  finish(count: number): void {
    this.geometry.instanceCount = count;
    this.mesh.visible = count > 0;
    if (count === 0) return;
    this.place.clearUpdateRanges();
    this.place.addUpdateRange(0, count * 3);
    this.place.needsUpdate = true;
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
  }
}
