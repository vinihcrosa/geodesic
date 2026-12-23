import {
  AdditiveBlending,
  type Matrix4,
  Mesh,
  MeshBasicNodeMaterial,
  PlaneGeometry,
  Quaternion,
  SphereGeometry,
  Vector3,
  type BufferGeometry,
  type Data3DTexture,
  type Node,
} from 'three/webgpu';
import { Fn, If, cross, dFdx, dot, exp, float, mix, smoothstep, uniform, vec3 } from 'three/tsl';
import type { Triple } from '../../sim/messages';
import { smooth } from '../../smooth';
import { readNoise, readWaves } from '../noise-cube';
import { CELLS, WAVES } from '../noise-values';
import { aimedDisk, aimedSphere, geometryFor, type Layer, type Sight } from '../lens/sight';
import { blackbody, blackbodyColor } from '../blackbody';

/** Temperature of the surface of the Sun, in kelvin. */
export const SUN_TEMPERATURE = 5772;
/**
 * Stars are drawn as a camera with a white balance of 10,500 K sees them. With the one of the eye,
 * the Sun and every hotter star would look white.
 */
const WHITE_BALANCE = 1 / 1.82;
/** Brightness as a point far away, and when the star covers the page: the eye adapts. */
const FAR_LEVEL = 26;
const NEAR_LEVEL = 0.95;
/** Contrast between the channels of the color, because bright colors lose strength on screen. */
const DEEPER = 1.45;
/** Half the size of the plane of the corona, in radii. */
const CORONA = 9;

/** For stars whose light bends. */
const [aimedSurface, aimedCorona] = [aimedSphere(192, 96), aimedDisk(160, 56)];

/** Color of the light that a star sends to its planets, where the one of the Sun is white. */
export function starlight(temperature: number): Triple {
  const [color, sun] = [temperature, SUN_TEMPERATURE].map((t) => {
    const [r, g, b] = blackbodyColor(t);
    const light = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    return [r / light, g / light, b / light] as const;
  }) as [Triple, Triple];
  return [color[0] / sun[0], color[1] / sun[1], color[2] / sun[2]];
}

/** Average color of the surface of a star, before its brightness. */
export function starColor(temperature: number): Triple {
  const [r, g, b] = blackbodyColor(temperature * WHITE_BALANCE);
  const light = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const channel = (v: number) => Math.max(v / light, 0) ** DEEPER;
  return [channel(r), channel(g), channel(b)];
}

/** A star: a surface that boils, with dark spots, and its corona. */
export class Star {
  readonly surface: Mesh<BufferGeometry, MeshBasicNodeMaterial>;
  readonly corona: Mesh<BufferGeometry, MeshBasicNodeMaterial>;
  private readonly sight: Sight;
  private readonly aimCorona: (matrix: Matrix4) => void;
  private readonly ball = new SphereGeometry(1, 192, 96).rotateX(Math.PI / 2);
  private readonly plane = new PlaneGeometry(2 * CORONA, 2 * CORONA);
  private readonly noise: Data3DTexture;
  private readonly center = uniform(new Vector3());
  private readonly radius = uniform(1);
  private readonly temperature = uniform(SUN_TEMPERATURE);
  private readonly time = uniform(0);
  private readonly seed = uniform(new Vector3());
  private readonly level = uniform(1);
  private readonly turn = new Quaternion();

  /** `noise` comes from createNoise. `seed` changes the pattern of the surface, so that two stars are different. */
  constructor(noise: Data3DTexture, sight: Sight, temperature = SUN_TEMPERATURE, seed = 0) {
    this.noise = noise;
    this.sight = sight;
    this.seed.value.set(seed * 17.3, seed * 5.1, seed * 9.7);
    this.temperature.value = temperature;
    const surface = new MeshBasicNodeMaterial();
    const layer = sight.sphere();
    surface.vertexNode = layer.vertex;
    surface.colorNode = this.shadeSurface(layer);
    this.surface = new Mesh<BufferGeometry, MeshBasicNodeMaterial>(this.ball, surface);
    this.surface.matrixAutoUpdate = false;

    const corona = new MeshBasicNodeMaterial();
    corona.transparent = true;
    corona.depthWrite = false;
    corona.blending = AdditiveBlending;
    const around = sight.disk(CORONA);
    this.aimCorona = around.aim;
    corona.vertexNode = around.vertex;
    corona.colorNode = this.shadeCorona(around);
    this.corona = new Mesh<BufferGeometry, MeshBasicNodeMaterial>(this.plane, corona);
    this.corona.renderOrder = 1;
    for (const mesh of [this.surface, this.corona]) mesh.frustumCulled = false;
  }

  /**
   * Places the star relative to the camera. `axes` has the directions of its meridian, east and
   * pole. `size` is its radius on the page in pixels, and `seconds` the age of its animation. `glare`
   * goes from 0, when the eye adapts to the star, to 1, when it looks at something else. `pixelAngle`
   * is the one of a pixel of the page.
   */
  place(
    center: Triple,
    radius: number,
    axes: ArrayLike<number>,
    size: number,
    seconds: number,
    glare = 0,
    pixelAngle = 1e-3,
  ) {
    const e = (i: number) => (axes[i] ?? 0) * radius;
    this.surface.matrix.set(
      ...([e(0), e(3), e(6), center[0]] as const),
      ...([e(1), e(4), e(7), center[1]] as const),
      ...([e(2), e(5), e(8), center[2]] as const),
      ...([0, 0, 0, 1] as const),
    );
    this.surface.matrixWorldNeedsUpdate = true;
    this.center.value.set(...center);
    this.radius.value = radius;
    this.time.value = seconds;
    const covered = smooth(Math.log(14), Math.log(420), Math.log(Math.max(size, 1)));
    this.level.value = FAR_LEVEL * (NEAR_LEVEL / FAR_LEVEL) ** (covered * (1 - 0.28 * glare));
    // The plane of the corona looks at the camera.
    const towards = this.center.value.clone().normalize().negate();
    this.turn.setFromUnitVectors(new Vector3(0, 0, 1), towards);
    this.corona.position.copy(this.center.value);
    this.corona.quaternion.copy(this.turn);
    this.corona.scale.setScalar(radius);
    const images = this.sight.aim(this.surface.matrix, radius, pixelAngle, 0.05);
    this.surface.geometry = geometryFor(images, this.ball, aimedSurface);
    this.corona.geometry = geometryFor(images, this.plane, aimedCorona);
    if (images === 0) return;
    this.corona.updateMatrix();
    this.aimCorona(this.corona.matrix);
  }

  /** In kelvin. */
  setTemperature(temperature: number): void {
    this.temperature.value = temperature;
  }

  set visible(value: boolean) {
    this.surface.visible = this.corona.visible = value;
  }

  dispose(): void {
    this.ball.dispose();
    this.plane.dispose();
    this.surface.material.dispose();
    this.corona.material.dispose();
  }

  private waves(point: Node<'vec3'>, frequency: number): Node<'vec3'> {
    return readWaves(this.noise, point, frequency);
  }

  /**
   * Noise that changes without sliding over the surface: each point crosses it away from the
   * center. Two readings take turns, and each one moves to another place while it is hidden.
   */
  private boil(
    direction: Node<'vec3'>,
    scale: number,
    seconds: number,
    depth: number,
  ): Node<'vec4'> {
    const reading = (shift: number) => {
      const age = this.time.div(seconds).add(shift).toVar();
      const phase = age.fract().toVar();
      const place = direction
        .mul(phase.sub(0.5).mul(depth).add(1))
        .add(age.floor().mul(0.377))
        .add(this.seed)
        .add(shift * 3.1);
      return {
        value: readNoise(this.noise, place, scale),
        weight: phase.mul(2).sub(1).abs().oneMinus(),
      };
    };
    const [a, b] = [reading(0), reading(0.5)];
    return mix(b.value, a.value, a.weight);
  }

  private shadeSurface(layer: Layer) {
    return Fn(() => {
      layer.hideWrong();
      // Every pattern is made in space, so the surface has no seam, poles or repetition.
      const place = layer.own.normalize().toVar();
      const p = place.add(this.seed).toVar();
      const pixel = dFdx(place).length().toVar();
      const facing = dot(layer.normal, layer.toEye).clamp(0, 1).toVar();

      const flow = this.waves(p, 5).toVar();
      const wide = this.boil(place, 3.1 / WAVES, 90, 0.35).g.toVar();
      // Cells of rising gas. They fade before they are smaller than a pixel.
      const cells = float(0).toVar();
      const warp = place.add(flow.mul(0.02)).toVar();
      If(pixel.lessThan(0.02), () => {
        const rising = this.boil(warp, 34 / CELLS, 14, 0.035).r;
        cells.assign(
          float(0.5)
            .sub(rising)
            .mul(smoothstep(0.02, 0.006, pixel)),
        );
      });
      If(pixel.lessThan(0.005), () => {
        const fine = this.boil(warp, 130 / CELLS, 7, 0.009).r;
        cells.addAssign(
          float(0.4)
            .sub(fine.mul(0.8))
            .mul(smoothstep(0.005, 0.0015, pixel)),
        );
      });

      // Spots appear in two bands at both sides of the equator.
      const latitude = place.z.abs();
      const band = smoothstep(0.03, 0.2, latitude).mul(smoothstep(0.62, 0.42, latitude));
      const region = this.waves(p.add(this.time.mul(0.0004)), 3.4).y.toVar();
      const edge = this.waves(p, 38).x.mul(0.05);
      // Heat leaves hot stars as light and not in moving gas, so they are smooth and have no spots.
      const cool = smoothstep(9500, 6800, this.temperature).toVar();
      const spots = band.mul(cool).toVar();
      const spot = smoothstep(0.49, 0.6, region.add(edge)).mul(spots).toVar();
      const dark = smoothstep(0.57, 0.68, region.add(edge)).mul(spots);
      // Bright areas around the spots, stronger next to the edge of the star.
      const active = smoothstep(0.12, 0.42, region).mul(spots).mul(spot.oneMinus());
      const threads = this.waves(p.add(flow.mul(0.09)), 17)
        .z.abs()
        .oneMinus()
        .pow(5)
        .toVar();

      const heat = float(1)
        .add(wide.mul(cool.mul(0.07).add(0.06)))
        .add(cells.mul(cool.mul(0.18).add(0.08)))
        .add(active.mul(threads).mul(facing.oneMinus().mul(0.5).add(0.16)))
        .sub(spot.mul(0.17))
        .sub(dark.mul(0.2))
        // The edge shows higher and colder gas.
        .mul(facing.sqrt().mul(0.2).add(0.8))
        .toVar();
      const color = blackbody(this.temperature.mul(WHITE_BALANCE).mul(heat)).xyz;
      const limb = facing.mul(0.62).add(0.38);
      const glow = cool.oneMinus().mul(0.7).add(1);
      return color.pow(DEEPER).mul(heat.pow(6)).mul(limb).mul(glow).mul(this.level);
    })();
  }

  private shadeCorona(layer: Layer) {
    return Fn(() => {
      layer.hideWrong();
      // Closest point of the line of sight to the center, in radii. The edge of the star is at 1.
      const ray = layer.place.normalize().toVar();
      const center = this.center;
      const along = dot(center, ray).toVar();
      const closest = ray.mul(along).sub(center).div(this.radius).toVar();
      const r = cross(ray, center).length().div(this.radius).toVar();
      const direction = closest.div(r.max(1e-4)).toVar();
      const t = this.time;
      // Streamers: noise that depends mostly on the direction, so it extends outwards.
      const outwards = direction.add(vec3(0, 0, r.mul(0.06).sub(t.mul(0.0023)))).add(this.seed);
      const streams = this.waves(outwards, 2.6).x.mul(0.9).add(0.55).clamp(0.05, 1.6).toVar();
      const out = r.sub(1).max(0).toVar();
      const inner = exp(out.mul(-11)).mul(0.24);
      const middle = exp(out.mul(-2.1)).mul(streams).mul(0.13);
      const outer = r.max(1).pow(-3).mul(streams.mul(0.5).add(0.5)).mul(0.05);
      const flames = this.waves(direction.add(vec3(t.mul(0.0007), 0, out.mul(-0.13))), 70).y;
      const fringe = smoothstep(0.02, 0.6, flames)
        .mul(exp(out.mul(-70)))
        .mul(0.7);
      const fade = smoothstep(CORONA * 0.96, CORONA * 0.35, r);
      // From very close, the line of sight crosses too much of it to be drawn as a flat image.
      const apart = smoothstep(1.05, 2.4, center.length().div(this.radius)).toVar();
      const hue = blackbody(this.temperature.mul(WHITE_BALANCE)).xyz.pow(DEEPER).toVar();
      const pale = mix(hue, vec3(1), 0.35);
      return hue
        .mul(inner.add(fringe.mul(apart)))
        .add(pale.mul(middle.add(outer)))
        .mul(fade)
        .mul(this.level.pow(0.55))
        .mul(apart.mul(0.65).add(0.35))
        .mul(smoothstep(0.97, 1.0, r))
        .mul(layer.clear);
    })();
  }
}
