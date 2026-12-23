import { BufferAttribute, InstancedBufferGeometry, type Node } from 'three/webgpu';
import {
  If,
  cameraProjectionMatrix,
  cameraViewMatrix,
  dot,
  float,
  max,
  min,
  mix,
  normalize,
  smoothstep,
  step,
  vec2,
  vec4,
} from 'three/tsl';
import type { Lens } from '../lens/lens';
import { SAME_SIDE, type ScreenUniforms } from '../technical/ribbons';

/**
 * Lines whose points the vertex shader calculates. Each instance is one line of `points` points, and
 * its two sides share the vertices, so transparent lines have no bright joints. The attribute
 * `position` has the index of the point in x, and the side in y, which is -1 or 1.
 */
export function stripGeometry(points: number, lines: number): InstancedBufferGeometry {
  const geometry = new InstancedBufferGeometry();
  const vertices = new Float32Array(6 * points);
  const indices: number[] = [];
  for (let i = 0; i < points; i += 1) {
    vertices.set([i, -1, 0, i, 1, 0], 6 * i);
    if (i > 0) indices.push(2 * i - 2, 2 * i - 1, 2 * i, 2 * i, 2 * i - 1, 2 * i + 1);
  }
  geometry.setAttribute('position', new BufferAttribute(vertices, 3));
  geometry.setIndex(indices);
  geometry.instanceCount = lines;
  return geometry;
}

/** Place on screen of a point relative to the camera, before the division by the depth. */
export const toClip = (point: Node<'vec3'>): Node<'vec4'> =>
  cameraProjectionMatrix.mul(cameraViewMatrix.mul(vec4(point, 1)));

/**
 * Moves a point to one side of its line, by a distance in pixels of the image. `before` and `after`
 * are points of the line around it. The direction on screen is the same along a straight line, also
 * for its points behind the camera, so lines that cross the page need no other care.
 */
export function sideOf(
  clip: Node<'vec4'>,
  before: Node<'vec4'>,
  after: Node<'vec4'>,
  distance: Node<'float'>,
  screen: ScreenUniforms,
): Node<'vec4'> {
  const step = after.sub(before).toVar();
  const direction = normalize(
    step.xy.mul(clip.w).sub(clip.xy.mul(step.w)).mul(screen.size).add(vec2(1e-20, 0)),
  ).toVar();
  const across = vec2(direction.y.negate(), direction.x);
  const offset = across.mul(distance).mul(2).div(screen.size).mul(clip.w);
  return vec4(clip.xy.add(offset), clip.zw);
}

type Point = ReturnType<Node<'vec3'>['toVar']>;

/**
 * Moves three points of a line, one after the other, to where the light around a black hole shows
 * them. Returns how much of the line is visible at the second one: nothing inside of the hole, behind
 * its gas, or where the next point is seen on the other side of the shadow. Call it inside of `Fn`.
 */
export function bendLine(lens: Lens, before: Point, here: Point, after: Point): Node<'float'> {
  const clear = float(1).toVar();
  If(lens.on.greaterThan(0.5), () => {
    const [a, b, c] = [lens.follow(before, 0), lens.follow(here, 0), lens.follow(after, 0)];
    const behind = step(Math.PI / 2, max(max(a.phi, b.phi), c.phi));
    const together = step(SAME_SIDE, min(dot(a.side, b.side), dot(b.side, c.side)));
    clear.assign(mix(float(1), together, behind).mul(smoothstep(1.02, 1.8, b.far)));
    clear.mulAssign(lens.behindGas(b));
    before.assign(a.place);
    here.assign(b.place);
    after.assign(c.place);
  });
  return clear;
}

/** Lines do not cover the shadow of the hole. `direction` goes from the camera to the line. */
export const besideShadow = (lens: Lens, direction: Node<'vec3'>): Node<'float'> =>
  mix(float(1), lens.outside(normalize(direction)), lens.on);
