import {
  AdditiveBlending,
  DynamicDrawUsage,
  InstancedBufferGeometry,
  InstancedInterleavedBuffer,
  InterleavedBufferAttribute,
  Mesh,
  MeshBasicNodeMaterial,
  PlaneGeometry,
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
  varying,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import { blackbody } from '../blackbody';
import { GAS_VALUES, describeGas, type GasOptions } from './shape';

/** Size of the image of a part, in widths. Its light falls as a bell. */
const REACH = 2.1;
/** Most area that the parts can cover together, in images of a full screen. */
const MOST_LAYERS = 5;

/**
 * The glowing gas of the bodies that tides tore apart. Each part of the simulation is a thread along
 * the stream, and their light adds up. The colors are not the real ones, see docs/rendering.md.
 */
export class GasScene {
  readonly mesh: Mesh<InstancedBufferGeometry, MeshBasicNodeMaterial>;
  private readonly buffer: InstancedInterleavedBuffer;
  private readonly capacity: number;
  private count = 0;

  /** `capacity` is the most parts at the same time. */
  constructor(capacity: number) {
    this.capacity = capacity;
    const plane = new PlaneGeometry(2, 2);
    const geometry = new InstancedBufferGeometry();
    geometry.setIndex(plane.getIndex());
    geometry.setAttribute('position', plane.getAttribute('position'));
    this.buffer = new InstancedInterleavedBuffer(
      new Float32Array(capacity * GAS_VALUES),
      GAS_VALUES,
    );
    this.buffer.setUsage(DynamicDrawUsage);
    ['place', 'extent'].forEach((name, k) => {
      geometry.setAttribute(name, new InterleavedBufferAttribute(this.buffer, 4, 4 * k));
    });
    geometry.instanceCount = 0;
    this.mesh = new Mesh(geometry, createMaterial());
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 3;
  }

  begin(): void {
    this.count = 0;
  }

  /** Draws a stream. `pixels` is the number of pixels of the image. */
  add(options: GasOptions, pixels: number): void {
    const parts = options.numbers.length;
    if (this.count + parts > this.capacity) return;
    const { array } = this.buffer;
    const from = this.count * GAS_VALUES;
    const area = describeGas(options, array as Float32Array, from);
    // Next to the camera, each part covers the screen. A few of them, brighter, look the same.
    const step = Math.max(Math.ceil(area / (MOST_LAYERS * pixels)), 1);
    let kept = 0;
    for (let i = 0; i < parts; i += step) {
      const [to, source] = [from + kept * GAS_VALUES, from + i * GAS_VALUES];
      if (step > 1) {
        array.copyWithin(to, source, source + GAS_VALUES);
        array[to + 3] = (array[to + 3] ?? 0) * step;
      }
      kept += 1;
    }
    this.count += kept;
  }

  finish(): void {
    this.mesh.visible = this.count > 0;
    this.mesh.geometry.instanceCount = this.count;
    if (this.count === 0) return;
    this.buffer.clearUpdateRanges();
    this.buffer.addUpdateRange(0, this.count * GAS_VALUES);
    this.buffer.needsUpdate = true;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}

function createMaterial(): MeshBasicNodeMaterial {
  const material = new MeshBasicNodeMaterial();
  material.transparent = true;
  material.depthWrite = false;
  material.blending = AdditiveBlending;
  const place = attribute<'vec4'>('place', 'vec4');
  const extent = attribute<'vec4'>('extent', 'vec4');
  const corner = positionGeometry.xy;

  material.vertexNode = Fn(() => {
    const view = cameraViewMatrix.mul(vec4(place.xyz, 1)).toVar();
    const beside = vec2(extent.y.negate(), extent.x).normalize().mul(extent.z);
    const offset = extent.xy.mul(corner.x).add(beside.mul(corner.y)).mul(REACH);
    return cameraProjectionMatrix.mul(vec4(view.xy.add(offset), view.z, 1));
  })();

  const close = smoothstep(0.4, 2, place.xyz.length().div(extent.z.max(1e-30)));
  const color = varying(vec3(blackbody(extent.w.mul(1000)).xyz.mul(place.w).mul(close)));
  const from = varying(corner.mul(REACH));
  material.colorNode = color.mul(exp(dot(from, from).negate()));
  return material;
}
