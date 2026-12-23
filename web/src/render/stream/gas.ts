import {
  AdditiveBlending,
  DynamicDrawUsage,
  InstancedBufferGeometry,
  InstancedInterleavedBuffer,
  InterleavedBufferAttribute,
  Mesh,
  MeshBasicNodeMaterial,
  PlaneGeometry,
  type Node,
  type UniformNode,
} from 'three/webgpu';
import {
  Fn,
  If,
  atan,
  attribute,
  cameraProjectionMatrix,
  cameraViewMatrix,
  cos,
  dot,
  exp,
  min,
  mix,
  positionGeometry,
  sin,
  smoothstep,
  sqrt,
  varying,
  vec3,
  vec4,
} from 'three/tsl';
import { blackbody } from '../blackbody';
import type { Lens } from '../lens/lens';
import { addCopy, bendSmall, isCopy, showCopy } from '../lens/small';
import { GAS_VALUES, LOOK, describeGas, type GasOptions } from './shape';

/** Size of the image of a part, in widths. Its light falls as a bell. */
const REACH = 2.1;
/** Most area that the parts can cover together, in images of a full screen. */
const MOST_LAYERS = 5;
/** Area of a stream around a black hole that bends its light, compared with the straight one. */
const BENT_AREA = 1.5;
/** Longest half of a part next to the hole, as a part of its distance from the center on screen. */
const STRAIGHT = 0.16;

/**
 * The glowing gas of the bodies that tides tore apart. Each part of the simulation is a thread along
 * the stream, and their light adds up. The colors are not the real ones, see docs/rendering.md.
 */
export class GasScene {
  readonly mesh: Mesh<InstancedBufferGeometry, MeshBasicNodeMaterial>;
  private readonly lens: Lens;
  private readonly buffer: InstancedInterleavedBuffer;
  private readonly capacity: number;
  private count = 0;

  /** `capacity` is the most parts at the same time. */
  constructor(capacity: number, lens: Lens, pixelAngle: UniformNode<'float', number>) {
    this.lens = lens;
    this.capacity = capacity;
    const plane = new PlaneGeometry(2, 2);
    const geometry = new InstancedBufferGeometry();
    geometry.setIndex(plane.getIndex());
    geometry.setAttribute('position', plane.getAttribute('position'));
    addCopy(geometry, ['position']);
    this.buffer = new InstancedInterleavedBuffer(
      new Float32Array(capacity * GAS_VALUES),
      GAS_VALUES,
    );
    this.buffer.setUsage(DynamicDrawUsage);
    ['place', 'spread', 'mixed', 'nature'].forEach((name, k) => {
      geometry.setAttribute(name, new InterleavedBufferAttribute(this.buffer, 4, 4 * k));
    });
    geometry.instanceCount = 0;
    this.mesh = new Mesh(geometry, createMaterial(lens, pixelAngle));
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
    // The light that bends makes some parts larger, and there is a second image of them.
    const more = this.lens.on.value === 1 ? BENT_AREA : 1;
    const area = more * describeGas(options, array as Float32Array, from);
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
    showCopy(this.mesh.geometry, this.lens.on.value === 1);
    this.buffer.clearUpdateRanges();
    this.buffer.addUpdateRange(0, this.count * GAS_VALUES);
    this.buffer.needsUpdate = true;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}

/** The axes of an ellipse from its squares: half its length and width, and the direction of the first. */
function ellipse(aa: Node<'float'>, bb: Node<'float'>, ab: Node<'float'>) {
  const half = aa.sub(bb).mul(0.5).toVar();
  const middle = aa.add(bb).mul(0.5).toVar();
  const apart = sqrt(half.mul(half).add(ab.mul(ab))).toVar();
  const angle = atan(ab, half.add(1e-12)).mul(0.5).toVar();
  return {
    long: sqrt(middle.add(apart).max(LOOK.least)).toVar(),
    wide: sqrt(middle.sub(apart).max(LOOK.least)).toVar(),
    x: cos(angle).toVar(),
    y: sin(angle).toVar(),
  };
}

/** The image of the ellipsoid of each part. See `describeGas`. */
function createMaterial(lens: Lens, pixelAngle: Node<'float'>): MeshBasicNodeMaterial {
  const material = new MeshBasicNodeMaterial();
  material.transparent = true;
  material.depthWrite = false;
  material.blending = AdditiveBlending;
  const place = attribute<'vec4'>('place', 'vec4');
  const spread = attribute<'vec4'>('spread', 'vec4');
  const mixed = attribute<'vec4'>('mixed', 'vec4');
  const nature = attribute<'vec4'>('nature', 'vec4');
  const corner = positionGeometry.xy;
  const vColor = varying(vec3(0), 'gasColor');
  /** Direction of the light, and 1 when it passed the hole. */
  const vSeen = varying(vec4(0), 'gasSeen');

  material.vertexNode = Fn(() => {
    const width = nature.x;
    const distance = place.xyz.length().toVar();
    const image = bendSmall(lens, pixelAngle, place.xyz, width, isCopy());
    /** Size of a pixel, and distance to the hole, in the units of the ellipsoid. */
    const pixel = distance.mul(pixelAngle).div(width).toVar();
    const reach = spread.w.div(width).toVar();
    const times = (v: Node<'vec3'>) =>
      vec3(
        dot(vec3(spread.x, mixed.x, mixed.y), v),
        dot(vec3(mixed.x, spread.y, mixed.z), v),
        dot(vec3(mixed.y, mixed.z, spread.z), v),
      );
    // What is seen from where the light goes: the ellipse in the two directions across it.
    const [u, v] = image.from;
    const [cu, cv] = [times(u).toVar(), times(v).toVar()];
    const blur = mixed.w.mul(mixed.w);
    const real = vec3(dot(u, cu), dot(v, cv), dot(u, cv)).toVar();
    const density = real.x
      .mul(real.y)
      .sub(real.z.mul(real.z))
      .max(LOOK.least ** 2)
      .sqrt()
      .reciprocal()
      .min(LOOK.densest)
      .toVar();
    const own = ellipse(real.x.add(blur), real.y.add(blur), real.z);
    const long = min(own.long, reach.mul(LOOK.longest)).toVar();
    const wide = min(own.wide, reach.mul(LOOK.widest)).toVar();
    // The lens makes it larger in each direction, and then it is another ellipse.
    const [lx, ly] = [own.x.mul(long).mul(image.across), own.y.mul(long).mul(image.around)];
    const [wx, wy] = [own.y.mul(wide).mul(image.across), own.x.mul(wide).mul(image.around)];
    const [ax, ay, bx, by] = [lx.toVar(), ly.toVar(), wx.toVar(), wy.toVar()];
    const seenAs = ellipse(
      ax.mul(ax).add(bx.mul(bx)),
      ay.mul(ay).add(by.mul(by)),
      ax.mul(ay).sub(bx.mul(by)),
    );
    const thread = seenAs.wide;
    const drawn = thread.max(pixel.mul(LOOK.thinnest)).toVar();
    const ring = lens.edge.div(pixelAngle).mul(pixel).mul(STRAIGHT);
    const length = seenAs.long.min(mix(1e9, ring, image.passes)).max(drawn);
    const [c, s] = [seenAs.x, seenAs.y];
    const x = corner.x.mul(length).toVar();
    const y = corner.y.mul(drawn).toVar();
    const offset = image.to[0]
      .mul(x.mul(c).sub(y.mul(s)))
      .add(image.to[1].mul(x.mul(s).add(y.mul(c))))
      .mul(width.mul(REACH).mul(image.exists));
    const light = place.w
      .mul(density.pow(LOOK.lightPower))
      .mul(thread.div(drawn).min(1).pow(LOOK.thinLoss))
      .mul(smoothstep(0.4, 2, distance.div(width.mul(drawn))))
      .mul(image.clear);
    const heat = nature.y.mul(density.pow(LOOK.heatPower)).max(LOOK.coldest).mul(nature.z);
    vColor.assign(blackbody(heat.mul(1000)).xyz.mul(light));
    const seen = image.place.add(offset).toVar();
    vSeen.assign(vec4(seen.div(distance), image.passes));
    return cameraProjectionMatrix.mul(cameraViewMatrix.mul(vec4(seen, 1)));
  })();

  const from = varying(corner.mul(REACH));
  material.colorNode = Fn(() => {
    const light = vColor.mul(exp(dot(from, from).negate())).toVar();
    // Soft edges must not enter the shadow of the hole.
    If(vSeen.w.greaterThan(0.5), () => {
      light.mulAssign(lens.outside(vSeen.xyz.normalize()));
    });
    return light;
  })();
  return material;
}
