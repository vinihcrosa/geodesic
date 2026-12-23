import type { Node } from 'three/webgpu';
import { Fn, If, abs, cos, cross, positionLocal, sin, smoothstep, varying, vec3 } from 'three/tsl';
import { blackbody } from '../blackbody';
import type { SkyFootprint } from '../sky';
import type { Lens } from './lens';

/** Temperature of the light of the sky, for the change of its color. */
const SKY_TEMPERATURE = 6500;

/**
 * The sky, with the shadow of the black hole. Each pixel reads the sky once: where its light came
 * from, and over the area that it covers there. Without a black hole, nothing is calculated.
 */
export function createBackdrop(
  lens: Lens,
  pixelAngle: Node<'float'>,
  sky: (footprint: SkyFootprint) => Node<'vec3'>,
): Node<'vec3'> {
  return Fn(() => {
    const direction = varying(positionLocal).normalize().toVar();
    const axisA = cross(direction, vec3(0.31, 0.53, 0.79))
      .normalize()
      .toVar();
    const axisB = cross(direction, axisA).toVar();
    const sizeA = pixelAngle.toVar();
    const sizeB = pixelAngle.toVar();
    const gain = vec3(1).toVar();
    If(lens.on.greaterThan(0.5), () => {
      const rest = lens.toRest(direction).toVar();
      const shift = lens.shift(rest).toVar();
      const ray = lens.ray(rest);
      const angle = ray.turn.mul(2).sub(ray.start).toVar();
      const [c, s] = [cos(angle).toVar(), sin(angle).toVar()];
      const pixel = pixelAngle.mul(shift).toVar();
      direction.assign(ray.ex.mul(c).add(ray.ey.mul(s)).normalize());
      axisA.assign(ray.ey.mul(c).sub(ray.ex.mul(s)).normalize());
      axisB.assign(ray.ez);
      sizeA.assign(pixel.mul(abs(ray.stretch).clamp(1e-3, 1e4)));
      sizeB.assign(pixel.mul(abs(s).div(ray.sine).clamp(1e-3, 1e4)));
      // Light gains energy when it falls towards the camera, and when the camera goes to meet it.
      const seen = blackbody(shift.div(lens.lapse).mul(SKY_TEMPERATURE)).toVar();
      const usual = blackbody(vec3(SKY_TEMPERATURE).x).toVar();
      gain.assign(seen.xyz.mul(seen.w).div(usual.xyz.mul(usual.w)));
      gain.mulAssign(smoothstep(-0.7, 0.7, ray.eta.sub(lens.edge).div(pixel)));
    });
    return sky({ direction, axisA, axisB, sizeA, sizeB, pixelAngle }).mul(gain);
  })();
}
