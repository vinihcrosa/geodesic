import { Color, type Node } from 'three/webgpu';
import { mix, vec3 } from 'three/tsl';
import { RAMP } from '../../universe/gravity-ramp';

/** Color of a level of the scale, from 0 to 1, in linear light. */
export function rampColor(level: Node<'float'>): Node<'vec3'> {
  const last = RAMP.length - 1;
  const stops = RAMP.map((hex) => {
    const { r, g, b } = new Color(hex);
    return vec3(r, g, b);
  });
  return stops
    .slice(1)
    .reduce<Node<'vec3'>>(
      (color, stop, i) => mix(color, stop, level.mul(last).sub(i).clamp(0, 1)),
      stops[0] ?? vec3(1),
    );
}
