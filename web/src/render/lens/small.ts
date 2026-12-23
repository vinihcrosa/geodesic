import { BufferAttribute, type BufferGeometry, type Node } from 'three/webgpu';
import {
  If,
  attribute,
  cameraViewMatrix,
  cameraWorldMatrix,
  cross,
  dot,
  float,
  select,
  sin,
  step,
  vec2,
  vec4,
} from 'three/tsl';
import type { Lens } from './lens';

type Float = Node<'float'>;
type Vec2 = Node<'vec2'>;
type Vec3 = Node<'vec3'>;

/** Something is drawn where it is when it would move by less than this part of a pixel. */
const INVISIBLE = 0.06;
/** The second image needs at least this part of the light of the main one. */
const FAINT = 1.5e-3;
/** Most times that something can look larger in one direction. */
const MOST = 14;
/** Longest half of a flat image next to the hole, as a part of its distance from the center. */
const LONGEST = 0.45;

/** How something small is seen around a black hole. */
export interface SmallImage {
  /** Where it is seen, relative to the camera, with its place along the light as the distance. */
  readonly place: Vec3;
  /** Where its light goes. */
  readonly toEye: Vec3;
  /** 0 for an image that does not exist. */
  readonly exists: Float;
  /** The same, multiplied by the part of its light that the gas around the hole does not hide. */
  readonly clear: Float;
  /** 1 when its light bends enough to be followed. */
  readonly bent: Float;
  /** 1 when its light passes the hole before it arrives, so it cannot be seen inside the shadow. */
  readonly passes: Float;
  /** How much larger it looks, always positive: along the circle around the hole, and across it. */
  readonly around: Float;
  readonly across: Float;
  /** Axes of both sizes: at the place, across its light, and where it is seen. */
  readonly from: readonly [Vec3, Vec3];
  readonly to: readonly [Vec3, Vec3];
  /** Turns an offset on the image, in the axes of the screen, into the one of this image. */
  readonly warp: (offset: Vec2) => Vec3;
  /** The same for a real offset in space. */
  readonly warpSolid: (offset: Vec3) => Vec3;
}

/**
 * The light of something small, inside of a shader function. `second` says if this is the image of
 * the light that goes around the other side, and `radius` is its size. Its shape comes from how the
 * light next to its center bends, so only one point has to be followed.
 */
export function bendSmall(
  lens: Lens,
  pixelAngle: Float,
  point: Vec3,
  radius: Float,
  second: Node<'bool'>,
): SmallImage {
  const distance = point.length().toVar();
  const place = point.toVar();
  const toEye = point.div(distance).negate().toVar();
  const exists = select(second, 0, 1).toVar();
  const clear = exists.toVar();
  const bent = float(0).toVar();
  const passes = float(0).toVar();
  const around = float(1).toVar();
  const across = float(1).toVar();
  /** Sizes at the place where it is seen, compared with the ones at its real distance. */
  const scale = float(1).toVar();
  const axis = (x: number, y: number) => cameraWorldMatrix.mul(vec4(x, y, 0, 0)).xyz;
  const from = [axis(1, 0).toVar(), axis(0, 1).toVar()] as const;
  const to = [from[0].toVar(), from[1].toVar()] as const;
  const back = cross(to[0], to[1]).toVar();
  const depth = back.toVar();
  /** Direction away from the hole, on the screen. */
  const side = vec2(1, 0).toVar();
  If(lens.on.greaterThan(0.5), () => {
    const { shift, other } = lens.glance(point);
    const visible = select(
      second,
      other.greaterThan(FAINT),
      shift.greaterThan(pixelAngle.mul(INVISIBLE)),
    );
    If(visible, () => {
      const light = lens.follow(point, second);
      const size = lens.sizeOf(light);
      bent.assign(1);
      place.assign(light.place);
      toEye.assign(light.toEye);
      passes.assign(select(light.path.start.add(light.phi).lessThan(light.path.turn), 0, 1));
      // The image is flat, so it cannot follow a large part of a ring.
      const longest = sin(light.eta).mul(LONGEST).mul(distance).div(radius.max(1e-30));
      around.assign(size.around.abs().min(MOST).min(longest.max(1)));
      across.assign(size.across.min(MOST));
      exists.assign(select(second, step(FAINT, around.mul(across)), 1));
      clear.assign(lens.behindGas(light).mul(exists));
      scale.assign(place.length().div(distance));
      from[0].assign(light.beside);
      from[1].assign(light.normal);
      to[0].assign(light.outward);
      to[1].assign(light.normal.mul(select(size.around.lessThan(0), -1, 1)));
      back.assign(light.toEye);
      depth.assign(light.seen.negate());
      const turned = cameraViewMatrix.mul(vec4(light.side, 0)).xy;
      side.assign(turned.div(turned.length().max(1e-9)));
    });
  });
  const place3 = (a: Float, b: Float) =>
    to[0]
      .mul(a.mul(across))
      .add(to[1].mul(b.mul(around)))
      .mul(scale);
  return {
    place,
    toEye,
    exists,
    clear,
    bent,
    passes,
    around,
    across,
    from,
    to: [to[0].mul(scale), to[1].mul(scale)],
    warp: (offset) => place3(dot(offset, side), dot(offset, vec2(side.y.negate(), side.x))),
    warpSolid: (offset) =>
      place3(dot(offset, from[0]), dot(offset, from[1])).add(depth.mul(dot(offset, back))),
  };
}

/** True in the copy of a geometry for the second image. See `addCopy`. */
export const isCopy = (): Node<'bool'> => attribute<'float'>('copy', 'float').greaterThan(0.5);

/**
 * Adds a second copy of the triangles, for the other image, after the first ones. That image is a
 * reflection, so its triangles turn the other way. `showCopy` decides if it is drawn.
 */
export function addCopy<T extends BufferGeometry>(geometry: T, names: readonly string[]): T {
  const index = geometry.getIndex();
  if (!index) throw new Error('The geometry needs an index');
  let count = 0;
  for (const name of names) {
    const old = geometry.getAttribute(name);
    count = old.count;
    const values = new Float32Array(2 * count * old.itemSize);
    values.set(old.array);
    values.set(old.array, count * old.itemSize);
    geometry.setAttribute(name, new BufferAttribute(values, old.itemSize));
  }
  geometry.setAttribute('copy', new BufferAttribute(new Float32Array(2 * count).fill(1, count), 1));
  const points = new Uint32Array(2 * index.count);
  points.set(index.array);
  for (let i = 0; i < index.count; i += 3) {
    const [a = 0, b = 0, c = 0] = index.array.slice(i, i + 3);
    points.set([a + count, c + count, b + count], index.count + i);
  }
  geometry.setIndex(new BufferAttribute(points, 1));
  showCopy(geometry, false);
  return geometry;
}

/** Draws the copy only next to a black hole that bends light. */
export function showCopy(geometry: BufferGeometry, visible: boolean): void {
  const count = geometry.getIndex()?.count ?? 0;
  geometry.setDrawRange(0, visible ? count : count / 2);
}
