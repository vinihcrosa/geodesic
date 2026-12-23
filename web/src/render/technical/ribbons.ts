import {
  DynamicDrawUsage,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  MeshBasicNodeMaterial,
  PlaneGeometry,
  type Node,
  type UniformNode,
  type Vector2,
} from 'three/webgpu';
import {
  Fn,
  If,
  attribute,
  cameraProjectionMatrix,
  cameraViewMatrix,
  dot,
  float,
  max,
  mix,
  normalize,
  positionGeometry,
  smoothstep,
  step,
  varying,
  vec2,
  vec4,
} from 'three/tsl';
import type { Lens } from '../lens/lens';

/** A segment whose ends are seen on different sides of the hole would cross its shadow. */
export const SAME_SIDE = 0.35;

/** Sizes shared by everything that is measured in pixels. */
export interface ScreenUniforms {
  /** Size of the image in pixels. */
  readonly size: UniformNode<'vec2', Vector2>;
  /** Pixels of the image in each pixel of the page. */
  readonly ratio: UniformNode<'float', number>;
  /** Distance to the near plane of the camera. */
  readonly near: UniformNode<'float', number>;
}

const START = 4;
const COLOR = 3;

/** Lines with a width in pixels. They are written again for each frame. */
export class Ribbons {
  readonly mesh: Mesh;
  private readonly geometry = new InstancedBufferGeometry();
  private readonly material = new MeshBasicNodeMaterial();
  private readonly start: InstancedBufferAttribute;
  private readonly end: InstancedBufferAttribute;
  private readonly color: InstancedBufferAttribute;
  private readonly capacity: number;
  private count = 0;

  /** With a lens, the lines follow the light around the black hole. */
  constructor(capacity: number, width: number, screen: ScreenUniforms, lens?: Lens) {
    this.capacity = capacity;
    const create = (size: number) => {
      const buffer = new InstancedBufferAttribute(new Float32Array(capacity * size), size);
      buffer.setUsage(DynamicDrawUsage);
      return buffer;
    };
    this.start = create(START);
    this.end = create(START);
    this.color = create(COLOR);
    const quad = new PlaneGeometry(1, 1);
    this.geometry.setIndex(quad.getIndex());
    this.geometry.setAttribute('position', quad.getAttribute('position'));
    this.geometry.setAttribute('start', this.start);
    this.geometry.setAttribute('end', this.end);
    this.geometry.setAttribute('tint', this.color);
    this.geometry.instanceCount = 0;

    const start = attribute<'vec4'>('start', 'vec4');
    const end = attribute<'vec4'>('end', 'vec4');
    const along = positionGeometry.x.add(0.5);
    // One more pixel on each side leaves room for the soft edge.
    const halfWidth = screen.ratio.mul(width / 2).add(1);
    const { material } = this;
    material.transparent = true;
    material.depthWrite = false;
    const clear = varying(float(1), 'lineClear');
    material.vertexNode = Fn(() => {
      clear.assign(1);
      const [from, to] = [start.xyz.toVar(), end.xyz.toVar()];
      if (lens) {
        If(lens.on.greaterThan(0.5), () => {
          const [first, last] = [lens.follow(start.xyz, 0), lens.follow(end.xyz, 0)];
          from.assign(first.place);
          to.assign(last.place);
          clear.assign(mix(lens.behindGas(first), lens.behindGas(last), along));
          const behind = step(Math.PI / 2, max(first.phi, last.phi));
          clear.mulAssign(mix(1, step(SAME_SIDE, dot(first.side, last.side)), behind));
        });
      }
      const a = cameraViewMatrix.mul(vec4(from, 1)).xyz.toVar();
      const b = cameraViewMatrix.mul(vec4(to, 1)).xyz.toVar();
      // The part behind the camera has no place on the screen.
      const plane = screen.near.negate();
      const cut = (from: Node<'vec3'>, to: Node<'vec3'>) =>
        mix(from, to, plane.sub(from.z).div(to.z.sub(from.z)));
      If(a.z.greaterThan(plane).and(b.z.lessThan(plane)), () => {
        a.assign(cut(a, b));
      }).ElseIf(b.z.greaterThan(plane).and(a.z.lessThan(plane)), () => {
        b.assign(cut(b, a));
      });
      const clipA = cameraProjectionMatrix.mul(vec4(a, 1)).toVar();
      const clipB = cameraProjectionMatrix.mul(vec4(b, 1)).toVar();
      const pixels = clipB.xy
        .div(clipB.w)
        .sub(clipA.xy.div(clipA.w))
        .mul(screen.size)
        .add(vec2(1e-6, 0));
      const direction = normalize(pixels).toVar();
      const across = vec2(direction.y.negate(), direction.x).mul(positionGeometry.y.mul(2));
      const clip = mix(clipA, clipB, along).toVar();
      const offset = across.mul(halfWidth).mul(2).div(screen.size).mul(clip.w);
      return vec4(clip.xy.add(offset), clip.zw);
    })();
    const distance = varying(positionGeometry.y.mul(2).mul(halfWidth)).abs();
    const opacity = varying(mix(start.w, end.w, along));
    material.colorNode = varying(attribute<'vec3'>('tint', 'vec3'));
    material.opacityNode = opacity
      .mul(clear)
      .mul(smoothstep(max(halfWidth.sub(1.5), float(0)), halfWidth, distance).oneMinus());
    this.mesh = new Mesh(this.geometry, material);
    this.mesh.frustumCulled = false;
  }

  begin(): void {
    this.count = 0;
  }

  /** Adds a segment. Positions are relative to the camera. */
  add(
    x0: number,
    y0: number,
    z0: number,
    opacity0: number,
    x1: number,
    y1: number,
    z1: number,
    opacity1: number,
    color: readonly [number, number, number],
  ): void {
    if (this.count === this.capacity) return;
    const i = this.count * START;
    const start = this.start.array;
    const end = this.end.array;
    start[i] = x0;
    start[i + 1] = y0;
    start[i + 2] = z0;
    start[i + 3] = opacity0;
    end[i] = x1;
    end[i + 1] = y1;
    end[i + 2] = z1;
    end[i + 3] = opacity1;
    this.color.array.set(color, this.count * COLOR);
    this.count += 1;
  }

  finish(): void {
    this.geometry.instanceCount = this.count;
    this.mesh.visible = this.count > 0;
    if (this.count === 0) return;
    for (const buffer of [this.start, this.end, this.color]) {
      buffer.clearUpdateRanges();
      buffer.addUpdateRange(0, this.count * buffer.itemSize);
      buffer.needsUpdate = true;
    }
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
  }
}
