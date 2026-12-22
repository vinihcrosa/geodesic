import type { Node, UniformArrayNode } from 'three/webgpu';
import { Fn, Loop, dot, float, int, smoothstep, vec4 } from 'three/tsl';

/** Bodies that can hide the star from another one. */
export const MAX_SHADOWS = 8;

/**
 * Part of the star that is visible from a point, from 0 to 1, after the shadows of other bodies.
 *
 * `spheres` has the center and radius of each body that can be in front of the star. `sunSize` is
 * the real angular radius of the star, so shadows have the penumbra of the real ones.
 */
export const starVisibility = (
  point: Node<'vec3'>,
  toStar: Node<'vec3'>,
  sunSize: Node<'float'>,
  spheres: UniformArrayNode<'vec4'>,
  count: Node<'int'>,
): Node<'float'> =>
  Fn(() => {
    const light = float(1).toVar();
    Loop({ start: int(0), end: count, type: 'int', condition: '<' }, ({ i }) => {
      const sphere = vec4(spheres.element(i)).toVar();
      const center = sphere.xyz.sub(point).toVar();
      const along = dot(center, toStar).toVar();
      const across = center.sub(toStar.mul(along)).length();
      const edge = along.max(0).mul(sunSize).max(sphere.w.mul(0.004)).toVar();
      // A body smaller than the star in the sky never hides all of it.
      const depth = sphere.w.div(edge).min(1).toVar();
      const shade = smoothstep(sphere.w.sub(edge), sphere.w.add(edge), across)
        .oneMinus()
        .mul(depth.mul(depth));
      light.mulAssign(along.greaterThan(0).select(shade.oneMinus(), 1));
    });
    return light;
  })();
