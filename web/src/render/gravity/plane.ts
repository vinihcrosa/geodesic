import {
  DoubleSide,
  Mesh,
  MeshBasicNodeMaterial,
  PlaneGeometry,
  Vector3,
  type Node,
} from 'three/webgpu';
import {
  Fn,
  dFdx,
  dFdy,
  exp2,
  float,
  floor,
  fract,
  length,
  log2,
  max,
  mix,
  positionGeometry,
  smoothstep,
  uniform,
  varying,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import type { Triple } from '../../sim/messages';
import type { ScreenUniforms } from '../technical/ribbons';
import type { FieldNodes } from './field';
import { rampColor } from './ramp';
import { toClip } from './strips';

/** Mean distance between lines of the same potential, in pixels of the page. */
const SPACING = 46;

/** A plane with the strength of gravity as colors, and lines of the same potential. */
export class FieldPlane {
  readonly mesh: Mesh<PlaneGeometry, MeshBasicNodeMaterial>;
  readonly opacity = uniform(1);
  private readonly center = uniform(new Vector3());
  private readonly right = uniform(new Vector3(1, 0, 0));
  private readonly up = uniform(new Vector3(0, 1, 0));
  private readonly size = uniform(1);

  constructor(field: FieldNodes, screen: ScreenUniforms) {
    const material = new MeshBasicNodeMaterial();
    material.transparent = true;
    material.depthWrite = false;
    material.side = DoubleSide;
    material.forceSinglePass = true;
    const corner = positionGeometry.xy;
    const place = this.center
      .add(this.right.mul(corner.x.mul(this.size)))
      .add(this.up.mul(corner.y.mul(this.size)));
    material.vertexNode = toClip(place);
    const point = varying(place);
    const across = varying(corner);
    material.fragmentNode = Fn(() => {
      const here = field.sample(point).toVar();
      const strength = field.level(here.xyz.length()).toVar();
      const color = rampColor(strength).toVar();
      // Lines at round values of the potential. Where they would be too close, only one of two stays.
      const height = field.drawnPotential(point).toVar();
      const slope = max(length(vec2(dFdx(height), dFdy(height))), height.abs().mul(1e-7)).toVar();
      const octave = log2(slope.mul(screen.ratio).mul(SPACING)).toVar();
      const base = floor(octave);
      const next = fract(octave);
      const line = (step: Node<'float'>) => {
        const apart = fract(height.div(step).sub(0.5)).sub(0.5).abs().mul(step).div(slope);
        const half = screen.ratio.mul(0.35);
        return smoothstep(half, half.add(1.1), apart).oneMinus();
      };
      const lines = max(line(exp2(base.add(1))), line(exp2(base)).mul(next.oneMinus())).toVar();
      const edge = smoothstep(0.55, 1, length(across)).oneMinus();
      const cover = mix(float(0.02), float(0.4), strength.mul(strength.mul(-0.5).add(1.5)));
      const alpha = cover.add(lines.mul(0.34)).mul(edge).mul(this.opacity).clamp(0, 0.95);
      return vec4(mix(color.mul(0.75), color.mul(1.15).add(vec3(0.05)), lines), alpha);
    })();
    this.mesh = new Mesh(new PlaneGeometry(2, 2), material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 2;
  }

  /** Center relative to the camera, half of the size in AU, and the two directions of the plane. */
  place(center: Triple, size: number, right: Triple, up: Triple): void {
    this.center.value.set(...center);
    this.size.value = size;
    this.right.value.set(...right);
    this.up.value.set(...up);
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}
