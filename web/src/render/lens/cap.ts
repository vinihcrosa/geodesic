import { BufferAttribute, BufferGeometry, Vector3, type Node } from 'three/webgpu';
import {
  Fn,
  cameraProjectionMatrix,
  cameraViewMatrix,
  cos,
  positionGeometry,
  sin,
  uniform,
  varying,
  vec4,
} from 'three/tsl';
import type { Lens } from './lens';

const AROUND = 96;
const RINGS = 12;

/** A grid of angles: `x` around the center of the hole and `y` away from it, from 0 to 1. */
export function capGeometry(around = AROUND, rings = RINGS): BufferGeometry {
  const points = new Float32Array(3 * (around + 1) * (rings + 1));
  const index: number[] = [];
  for (let j = 0; j <= rings; j += 1) {
    for (let i = 0; i <= around; i += 1) {
      const at = j * (around + 1) + i;
      points.set([i / around, j / rings, 0], 3 * at);
      if (i === around || j === rings) continue;
      const above = at + around + 1;
      index.push(at, above, at + 1, at + 1, above, above + 1);
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(points, 3));
  geometry.setIndex(index);
  return geometry;
}

/**
 * A part of the view around the direction of the hole, between two angles from its center. Whatever is drawn in it calculates its own light and depth.
 */
export class Cap {
  /** First and last angle from the center. */
  readonly from = uniform(0);
  readonly to = uniform(1);
  /** Direction of the pixel. */
  readonly direction: Node<'vec3'>;
  readonly vertex: Node<'vec4'>;

  /** `right` and `up` are the axes from which the angle around the hole is measured. */
  constructor(lens: Lens, right: Node<'vec3'>, up: Node<'vec3'>, around = AROUND) {
    const { x, y } = positionGeometry;
    const eta = this.from.add(this.to.sub(this.from).mul(y));
    const turn = x.mul(2 * Math.PI);
    const outward = right.mul(cos(turn)).add(up.mul(sin(turn)));
    // The sides of the grid are straight, and would cut the circle.
    const wider = Math.cos(Math.PI / around);
    const flat = lens.axis
      .mul(cos(eta).negate())
      .add(outward.mul(sin(eta).div(y.greaterThan(0.999).select(wider, 1))));
    const place = lens
      .toCamera(flat.normalize())
      .mul(flat.length())
      .mul(lens.size.mul(lens.radius));
    this.direction = varying(place).normalize();
    this.vertex = Fn(() => cameraProjectionMatrix.mul(cameraViewMatrix.mul(vec4(place, 1))))();
  }
}

/** Two directions at right angles with another one, always the same ones for the same direction. */
export function acrossOf(axis: Vector3): readonly [Vector3, Vector3] {
  const right = new Vector3(0, 0, 1);
  if (Math.abs(axis.z) > 0.9) right.set(1, 0, 0);
  right.cross(axis).normalize();
  return [right, axis.clone().cross(right)];
}
