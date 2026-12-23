import {
  AdditiveBlending,
  DoubleSide,
  DynamicDrawUsage,
  InstancedBufferGeometry,
  InstancedInterleavedBuffer,
  InterleavedBufferAttribute,
  Mesh,
  MeshBasicNodeMaterial,
  PlaneGeometry,
} from 'three/webgpu';
import {
  Discard,
  Fn,
  attribute,
  cameraProjectionMatrix,
  cameraViewMatrix,
  cos,
  exp,
  float,
  fract,
  max,
  min,
  mix,
  positionGeometry,
  smoothstep,
  sqrt,
  vec3,
  vec4,
  varying,
} from 'three/tsl';
import type { Node } from 'three/webgpu';
import type { Triple } from '../../sim/messages';
import { DISK_EDGE, MOST_HEAT, type Disk } from '../../universe/accretion';
import { holeFactor } from '../../universe/scale';
import { blackbody } from '../blackbody';

const VALUES = 16;
/** Disks at the same time, as in the core. */
const MOST = 8;
/** The image ends at this part of the mean radius of the gas, and before this many horizon radii. */
const EXTENT = 2.2;
const FARTHEST = 80;
/** Temperature on screen of the hottest place at the limit of Eddington. See docs/rendering.md. */
const HOTTEST = 8200;
/** Seconds that a pattern turns before a new one replaces it, so that it does not wind up. */
const CYCLE = 24;

/**
 * Light on screen of a disk, from its part of the limit of Eddington. It always grows with it, but
 * less than the real one, which changes too much for a screen.
 */
export const shownLight = (strength: number): number => {
  const eased = strength ** 0.7;
  return (2.2 * eased) / (1 + eased);
};

/**
 * The glowing gas around the black holes, with a simple image: a flat ring that shines more and is
 * whiter where the gas is hotter. The final image of black holes will replace it.
 */
export class HoleDisks {
  readonly mesh: Mesh<InstancedBufferGeometry, MeshBasicNodeMaterial>;
  private readonly buffer: InstancedInterleavedBuffer;
  private count = 0;

  constructor() {
    const plane = new PlaneGeometry(2, 2);
    const geometry = new InstancedBufferGeometry();
    geometry.setIndex(plane.getIndex());
    geometry.setAttribute('position', plane.getAttribute('position'));
    this.buffer = new InstancedInterleavedBuffer(new Float32Array(MOST * VALUES), VALUES);
    this.buffer.setUsage(DynamicDrawUsage);
    ['middle', 'first', 'second', 'look'].forEach((name, k) => {
      geometry.setAttribute(name, new InterleavedBufferAttribute(this.buffer, 4, 4 * k));
    });
    geometry.instanceCount = 0;
    this.mesh = new Mesh(geometry, createMaterial());
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 2;
  }

  begin(): void {
    this.count = 0;
  }

  /**
   * Draws the disk of a hole at `center`, relative to the camera. `real` and `seen` are the radii of
   * its horizon, and `age` the seconds of the animation.
   */
  add(disk: Disk, center: Triple, real: number, seen: number, age: number): void {
    const light = shownLight(disk.strength);
    if (this.count === MOST || !(light > 1e-4)) return;
    const { axis } = disk;
    const outer = Math.min(Math.max((EXTENT * disk.radius) / real, 2 * DISK_EDGE), FARTHEST);
    const size = outer * real * holeFactor(outer * real, real, seen);
    const [first, second] = axesOf(axis);
    this.buffer.array.set(
      [
        ...center,
        size / seen,
        ...first.map((v) => v * size),
        outer,
        ...second.map((v) => v * size),
        seen / real,
        light,
        HOTTEST * Math.min(disk.strength, 1.5) ** 0.12,
        age / CYCLE,
        0,
      ],
      this.count * VALUES,
    );
    this.count += 1;
  }

  finish(): void {
    this.mesh.visible = this.count > 0;
    this.mesh.geometry.instanceCount = this.count;
    if (this.count === 0) return;
    this.buffer.clearUpdateRanges();
    this.buffer.addUpdateRange(0, this.count * VALUES);
    this.buffer.needsUpdate = true;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}

/** Two directions on the plane of the disk. The gas turns from the first one to the second one. */
export function axesOf([x, y, z]: Triple): readonly [Triple, Triple] {
  // The axis of the ecliptic that is closest to the plane.
  const [a, b, c] = Math.abs(x) < 0.7 ? ([1, 0, 0] as const) : ([0, 1, 0] as const);
  const along = a * x + b * y + c * z;
  const v = [a - along * x, b - along * y, c - along * z] as const;
  const length = Math.hypot(...v);
  const first: Triple = [v[0] / length, v[1] / length, v[2] / length];
  const second: Triple = [
    y * first[2] - z * first[1],
    z * first[0] - x * first[2],
    x * first[1] - y * first[0],
  ];
  return [first, second];
}

/** Soft arms in the gas. `inward` is the logarithm of the radius, and `turned` how far it went. */
function arms(inward: Node<'float'>, angle: Node<'float'>, turned: Node<'float'>, seed: number) {
  const own = angle.sub(turned).toVar();
  return cos(own.mul(2).add(inward.mul(5)).add(seed))
    .add(
      cos(
        own
          .mul(3)
          .sub(inward.mul(9))
          .add(1.7 * seed),
      ).mul(0.7),
    )
    .add(
      cos(
        own
          .mul(7)
          .add(inward.mul(21))
          .add(2.9 * seed),
      ).mul(0.4),
    )
    .mul(0.24);
}

function createMaterial(): MeshBasicNodeMaterial {
  const material = new MeshBasicNodeMaterial();
  material.transparent = true;
  material.depthWrite = false;
  material.side = DoubleSide;
  material.blending = AdditiveBlending;
  const middle = attribute<'vec4'>('middle', 'vec4');
  const first = attribute<'vec4'>('first', 'vec4');
  const second = attribute<'vec4'>('second', 'vec4');
  const look = attribute<'vec4'>('look', 'vec4');
  const corner = positionGeometry.xy;

  material.vertexNode = Fn(() => {
    const place = middle.xyz.add(first.xyz.mul(corner.x)).add(second.xyz.mul(corner.y));
    return cameraProjectionMatrix.mul(cameraViewMatrix.mul(vec4(place, 1)));
  })();

  const at = varying(corner);
  /** Radius of the image and of the gas in it, and how much larger the hole is than the real one. */
  const extent = varying(vec3(middle.w, first.w, second.w));
  const shine = varying(look.xyz);
  material.colorNode = Fn(() => {
    const shown = at.length().mul(extent.x).toVar();
    // The corners and the middle have no gas.
    Discard(shown.greaterThan(extent.x).or(shown.lessThan(DISK_EDGE)));
    // The opposite of `holeFactor`: from the distance on screen to the real one.
    const radii = min(
      max(shown, shown.div(DISK_EDGE).max(1e-6).pow(2.5).mul(DISK_EDGE)),
      shown.mul(extent.z),
    )
      .max(DISK_EDGE)
      .toVar();
    const heat = radii
      .div(DISK_EDGE)
      .pow(-3)
      .mul(float(1).sub(sqrt(float(DISK_EDGE).div(radii))))
      .max(0)
      .pow(0.25)
      .div(MOST_HEAT)
      .toVar();
    const angle = at.y.atan(at.x);
    const cycle = fract(shine.z).toVar();
    const other = fract(shine.z.add(0.5)).toVar();
    const inward = radii.div(DISK_EDGE).log().toVar();
    // The inner gas is faster, as in the orbits of Kepler.
    const pace = exp(inward.mul(-1.5))
      .mul(CYCLE * 0.9)
      .toVar();
    const pattern = mix(
      arms(inward, angle, cycle.mul(pace), 0.4),
      arms(inward, angle, other.mul(pace), 2.3),
      cycle.sub(0.5).abs().mul(2),
    );
    const edge = smoothstep(1, 0.45, radii.div(extent.y));
    const color = blackbody(shine.y.mul(heat).max(900)).xyz;
    // The real light falls with the fourth power of the heat, too fast for a screen.
    return color.mul(heat.pow(3.6)).mul(pattern.add(1)).mul(edge).mul(shine.x);
  })();
  return material;
}
