import type { Node, Texture } from 'three/webgpu';
import { asin, atan, dFdx, dFdy, float, texture, vec2 } from 'three/tsl';

/** Where a direction falls in a map with the prime meridian in the center and the north up. */
export interface MapPoint {
  readonly uv: Node<'vec2'>;
  /** Change of `uv` between neighboring pixels, horizontally and vertically. */
  readonly dx: Node<'vec2'>;
  readonly dy: Node<'vec2'>;
}

/**
 * Finds the point of a map in each pixel. The derivatives come from the direction, which is
 * continuous. Those of the coordinates would jump where the map ends, and show a seam.
 */
export function locateOnMap(direction: Node<'vec3'>): MapPoint {
  const d = direction.toVar();
  const flat = d.x.mul(d.x).add(d.y.mul(d.y)).max(1e-7).toVar();
  const uv = vec2(
    atan(d.y, d.x)
      .div(2 * Math.PI)
      .add(0.5),
    float(0.5).sub(asin(d.z.clamp(-1, 1)).div(Math.PI)),
  ).toVar();
  const change = (v: Node<'vec3'>) =>
    vec2(
      d.x
        .mul(v.y)
        .sub(d.y.mul(v.x))
        .div(flat)
        .div(2 * Math.PI),
      v.z.div(flat.sqrt()).div(-Math.PI),
    ).clamp(-0.5, 0.5);
  return { uv, dx: change(dFdx(d)).toVar(), dy: change(dFdy(d)).toVar() };
}

/** A map whose texture can change later. */
export const createMap = (value: Texture) => texture(value);
export type MapNode = ReturnType<typeof createMap>;
