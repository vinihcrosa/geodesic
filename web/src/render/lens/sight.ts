import {
  BufferAttribute,
  InstancedBufferGeometry,
  Matrix3,
  Matrix4,
  Quaternion,
  Vector2,
  Vector3,
  type BufferGeometry,
  type Node,
} from 'three/webgpu';
import {
  Discard,
  Fn,
  If,
  cameraProjectionMatrix,
  cameraViewMatrix,
  dot,
  float,
  instanceIndex,
  modelWorldMatrix,
  positionGeometry,
  select,
  sin,
  uniform,
  varyingProperty,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import type { Lens } from './lens';

/** A body is drawn without the lens when it would move by less than this part of a pixel. */
const INVISIBLE = 0.08;
/** Size of the hole in the center of a grid, where the image of a point is a whole ring. */
const POLE = 4e-4;

/** Triangles of a grid with rows of points around its first row. */
function addGrid(geometry: InstancedBufferGeometry, around: number, rows: number): void {
  const index: number[] = [];
  for (let j = 0; j < rows; j += 1) {
    for (let i = 0; i < around; i += 1) {
      const at = j * (around + 1) + i;
      const below = at + around + 1;
      index.push(at, below, at + 1, at + 1, below, below + 1);
    }
  }
  geometry.setIndex(index);
}

/** The same geometry, drawn once or twice: for the main image, and also for the other one. */
export type Copies = readonly [InstancedBufferGeometry, InstancedBufferGeometry];

function copiesOf(points: Float32Array, uv: Float32Array, around: number, rows: number): Copies {
  const [once, twice] = [new InstancedBufferGeometry(), new InstancedBufferGeometry()];
  once.setAttribute('position', new BufferAttribute(points, 3));
  // The same attributes as the other spheres, so that all of them use the same program.
  once.setAttribute('normal', new BufferAttribute(points.slice(), 3));
  once.setAttribute('uv', new BufferAttribute(uv, 2));
  addGrid(once, around, rows);
  for (const name of ['position', 'normal', 'uv'])
    twice.setAttribute(name, once.getAttribute(name));
  twice.setIndex(once.getIndex());
  once.instanceCount = 1;
  twice.instanceCount = 2;
  return [once, twice];
}

/**
 * A sphere for bodies whose light bends: a direction around a line that crosses it, and the angle that
 * takes each row from the near side to the far one. `Sight.sphere` turns them into places.
 */
export function aimedSphere(around: number, rows: number): Copies {
  const points = new Float32Array(3 * (around + 1) * (rows + 1));
  const uv = new Float32Array(2 * (around + 1) * (rows + 1));
  for (let j = 0; j <= rows; j += 1) {
    for (let i = 0; i <= around; i += 1) {
      const at = j * (around + 1) + i;
      const turn = (2 * Math.PI * i) / around;
      const high = POLE + (Math.PI - 2 * POLE) * (j / rows);
      points.set([Math.cos(turn), Math.sin(turn), high], 3 * at);
      uv.set([i / around, j / rows], 2 * at);
    }
  }
  return copiesOf(points, uv, around, rows);
}

/** A disk around any of its points: the direction from that point, and the part of the way to its edge. */
export function aimedDisk(around: number, rows: number): Copies {
  const points = new Float32Array(3 * (around + 1) * (rows + 1));
  const uv = new Float32Array(2 * (around + 1) * (rows + 1));
  for (let j = 0; j <= rows; j += 1) {
    for (let i = 0; i <= around; i += 1) {
      const at = j * (around + 1) + i;
      const turn = (2 * Math.PI * i) / around;
      const part = POLE + (1 - POLE) * (j / rows) ** 1.6;
      points.set([Math.cos(turn), Math.sin(turn), part], 3 * at);
      uv.set([i / around, j / rows], 2 * at);
    }
  }
  return copiesOf(points, uv, around, rows);
}

/** What the material of a layer of a body reads. */
export interface Layer {
  /** Place from the center, in the axes and radii of the body. */
  readonly own: Node<'vec3'>;
  /** Place from the camera, where the body really is. */
  readonly place: Node<'vec3'>;
  readonly normal: Node<'vec3'>;
  /** Where the light goes when it leaves this place towards the camera, and in the axes of the body. */
  readonly toEye: Node<'vec3'>;
  readonly toEyeInside: Node<'vec3'>;
  /** Part of the light that the gas around the black hole does not hide. */
  readonly clear: Node<'float'>;
  readonly vertex: Node<'vec4'>;
  /**
   * Removes what cannot be seen, first of all in the material. In the second image of a sphere, the
   * triangle of the far side that has the line behind the hole looks like a near one, and would cover
   * everything inside of the ring. In a flat layer seen from its edge, some triangles join two sides
   * of the ring in the same way.
   */
  readonly hideWrong: () => void;
}

/** Part of its angle from the hole that a place of a flat layer can be away from where it has to be. */
const ASTRAY = 0.03;

/** The normal of a visible triangle can point this much away from the eye, next to the edge. */
const EDGE_ON = 0.04;

/** The center of the grid stays this far from the center of the body, in radii. */
const NEAR_EDGE = 0.999;

const NORTH = new Vector3(0, 0, 1);

/** Where the line behind the black hole meets a body, in its own units. */
class Aim {
  readonly center = new Vector3();
  readonly line = new Vector3();
  private readonly inverse = new Matrix4();

  set(lens: Lens, matrix: Matrix4): void {
    const { value: axis } = lens.axis;
    this.inverse.copy(matrix).invert();
    this.center.copy(axis).multiplyScalar(-lens.radius.value * lens.size.value);
    this.line.copy(this.center).sub(axis).applyMatrix4(this.inverse);
    this.center.applyMatrix4(this.inverse);
    this.line.sub(this.center).normalize();
  }
}

/**
 * How a body is seen around a black hole. Its vertices go where their light arrives from, and the
 * materials read here everything that depends on the place and on the eye.
 *
 * With two copies of a geometry, the second one is the image of the light that goes around the other
 * side of the hole. Without a black hole, or far from it, everything is as usual.
 */
export class Sight {
  /** 1 when light bends enough to be visible. */
  readonly on = uniform(0);
  private readonly lens: Lens;
  /** Takes the axis z of the grid to the direction of the hole, and where the line crosses the grid. */
  private readonly turn = uniform(new Matrix3());
  private readonly pierced = uniform(new Vector2());
  /** 1 when the point of the line has to stay open, because it is seen as a whole ring. */
  private readonly open = uniform(0);
  private readonly target = new Aim();
  private readonly quaternion = new Quaternion();
  private readonly rotation = new Matrix4();
  private readonly center = new Vector3();

  constructor(lens: Lens) {
    this.lens = lens;
  }

  /** A sphere around the body. `veiled` layers are transparent, so the gas has to hide them. */
  sphere(veiled = false): Layer {
    return this.layer(
      Fn(() => {
        const point = positionGeometry.toVar();
        If(this.on.greaterThan(0.5), () => {
          // Seen along the line behind the hole, the body is a circle. Its grid goes from the point of
          // that line to the edge, and back on the far side, so there are as many points around every
          // part of the ring. The other image is a reflection of the main one, and so is its grid.
          const across = vec2(point.x, point.y.mul(select(instanceIndex.equal(1), -1, 1))).toVar();
          const along = dot(this.pierced, across).toVar();
          const edge = along
            .mul(along)
            .add(1)
            .sub(dot(this.pierced, this.pierced))
            .sqrt()
            .sub(along);
          const wide = sin(point.z).toVar();
          wide.assign(select(wide.lessThan(POLE * 1.5).and(this.open.lessThan(0.5)), 0, wide));
          const flat = this.pierced.add(across.mul(edge).mul(wide)).toVar();
          const height = dot(flat, flat).oneMinus().max(0).sqrt();
          const side = select(point.z.lessThan(Math.PI / 2), 1, -1);
          point.assign(this.turn.mul(vec3(flat, height.mul(side))));
        });
        return point;
      })(),
      veiled,
      false,
    );
  }

  /** A flat layer in the plane x, y of its mesh, up to a radius. */
  disk(radius: number): Layer & { aim: (matrix: Matrix4) => void } {
    const pierced = uniform(new Vector2());
    /** Direction in which the disk is tilted from the line of the hole, and how much denser the grid is there. */
    const tilt = uniform(new Vector3(1, 0, 1));
    const layer = this.layer(
      Fn(() => {
        const point = positionGeometry.toVar();
        If(this.on.greaterThan(0.5), () => {
          const [c, s] = [point.x.mul(tilt.z).toVar(), point.y.toVar()];
          const across = vec2(tilt.x.mul(c).sub(tilt.y.mul(s)), tilt.y.mul(c).add(tilt.x.mul(s)))
            .normalize()
            .toVar();
          const along = dot(pierced, across).toVar();
          const edge = along
            .mul(along)
            .add(radius ** 2)
            .sub(dot(pierced, pierced))
            .sqrt()
            .sub(along);
          point.assign(vec3(pierced.add(across.mul(edge).mul(point.z)), 0));
        });
        return point;
      })(),
      true,
      true,
    );
    const target = new Aim();
    const aim = (matrix: Matrix4) => {
      if (this.on.value === 0) return;
      target.set(this.lens, matrix);
      const { center, line } = target;
      const steps = -center.z / (Math.abs(line.z) < 1e-6 ? 1e-6 : line.z);
      const { value } = pierced;
      value.set(center.x + line.x * steps, center.y + line.y * steps);
      // Seen from its edge, the disk goes around the ring with a small part of its directions. Half of
      // the correction leaves enough points for them and for the outer edge.
      const slope = Math.hypot(line.x, line.y);
      if (slope < 1e-6) tilt.value.set(1, 0, 1);
      else {
        const dense = Math.max(Math.abs(line.z), 1e-4) ** -0.5;
        tilt.value.set(line.x / slope, line.y / slope, dense);
      }
      const most = 0.98 * radius;
      if (steps < 0) value.set(0, 0);
      else if (value.length() > most) value.setLength(most);
    };
    return { ...layer, aim };
  }

  private layer(shape: Node<'vec3'>, veiled: boolean, flat: boolean): Layer {
    const { lens } = this;
    const own = varyingProperty('vec3', 'vSightOwn');
    const place = varyingProperty('vec3', 'vSightPlace');
    const normal = varyingProperty('vec3', 'vSightNormal');
    const eye = varyingProperty('vec3', 'vSightEye');
    const inside = varyingProperty('vec3', 'vSightInside');
    const clear = varyingProperty('float', 'vSightClear');
    const facing = varyingProperty('float', 'vSightFacing');
    const shown = varyingProperty('vec4', 'vSightShown');
    const vertex = Fn(() => {
      const point = shape.toVar();
      const world = modelWorldMatrix.mul(vec4(point, 1)).xyz.toVar();
      const column = (x: number, y: number, z: number) => {
        const v = modelWorldMatrix.mul(vec4(x, y, z, 0)).xyz.toVar();
        return v.div(dot(v, v)).toVar();
      };
      // The inverse of each axis, because planets are not exactly round.
      const [x, y, z] = [column(1, 0, 0), column(0, 1, 0), column(0, 0, 1)];
      const seen = world.toVar();
      const towards = world.negate().toVar();
      const left = float(1).toVar();
      const front = float(1).toVar();
      const up = x.mul(point.x).add(y.mul(point.y)).add(z.mul(point.z)).normalize().toVar();
      If(this.on.greaterThan(0.5), () => {
        const light = lens.follow(world, instanceIndex.equal(1));
        seen.assign(light.place);
        towards.assign(light.toEye);
        If(instanceIndex.equal(1), () => {
          front.assign(dot(up, light.toEye));
        });
        if (veiled) left.assign(lens.behindGas(light));
      });
      own.assign(point);
      place.assign(world);
      normal.assign(up);
      facing.assign(front);
      if (flat) shown.assign(vec4(seen, select(instanceIndex.equal(1), 1, 0)));
      eye.assign(towards);
      inside.assign(vec3(dot(x, towards), dot(y, towards), dot(z, towards)).normalize());
      clear.assign(left);
      return cameraProjectionMatrix.mul(cameraViewMatrix.mul(vec4(seen, 1)));
    })();
    return {
      own,
      place,
      normal: normal.normalize(),
      toEye: eye.normalize(),
      toEyeInside: inside.normalize(),
      clear,
      vertex,
      hideWrong: () => {
        if (!flat) {
          Discard(facing.lessThan(-EDGE_ON));
          return;
        }
        If(this.on.greaterThan(0.5), () => {
          const miss = lens.missOf(place, shown.xyz.normalize(), shown.w.greaterThan(0.5));
          Discard(miss.greaterThan(ASTRAY));
        });
      },
    };
  }

  /**
   * Follows a body that is placed by this matrix. Returns how many images it has: 0 when its light
   * does not bend, and 2 when the second one is at least as thick as `thinnest`, in pixels.
   */
  aim(matrix: Matrix4, size: number, pixelAngle: number, thinnest = 0.15): 0 | 1 | 2 {
    const { lens, center, target } = this;
    center.setFromMatrixPosition(matrix);
    const bent = lens.on.value === 1 && lens.moves(center, INVISIBLE * pixelAngle);
    this.on.value = bent ? 1 : 0;
    if (!bent) return 0;
    target.set(lens, matrix);
    const along = target.center.dot(target.line);
    const point = target.center.addScaledVector(target.line, -along);
    this.open.value = point.lengthSq() < 1 && along < 0 ? 1 : 0;
    this.quaternion.setFromUnitVectors(NORTH, target.line.negate());
    this.turn.value.setFromMatrix4(this.rotation.makeRotationFromQuaternion(this.quaternion));
    point.applyQuaternion(this.quaternion.invert());
    this.pierced.value.set(point.x, point.y);
    // Next to a line that does not touch the body, its closest edge still needs many points.
    if (point.length() > NEAR_EDGE) this.pierced.value.setLength(NEAR_EDGE);
    return lens.secondSize(center, size) > thinnest * pixelAngle ? 2 : 1;
  }
}

/** One of the grids for a number of images, or the usual geometry when light does not bend. */
export const geometryFor = (
  images: 0 | 1 | 2,
  usual: BufferGeometry,
  aimed: Copies,
): BufferGeometry => (images === 0 ? usual : images === 1 ? aimed[0] : aimed[1]);
