import {
  CustomBlending,
  Group,
  Mesh,
  MeshBasicNodeMaterial,
  OneFactor,
  OneMinusSrcAlphaFactor,
  DoubleSide,
  Vector2,
  Vector3,
  type Data3DTexture,
  type Node,
} from 'three/webgpu';
import {
  Discard,
  Fn,
  If,
  abs,
  atan,
  cos,
  cross,
  dot,
  exp,
  float,
  floor,
  fract,
  fwidth,
  int,
  log,
  max,
  min,
  mix,
  pow,
  select,
  sin,
  smoothstep,
  sqrt,
  texture3D,
  uniform,
  vec3,
  vec4,
} from 'three/tsl';
import { DISK_EDGE, MOST_HEAT, shownLight, type Disk } from '../../universe/accretion';
import { holeFactor } from '../../universe/scale';
import { blackbody } from '../blackbody';
import type { Stage } from '../stage';
import { Cap, acrossOf, capGeometry } from './cap';
import type { Lens, Ray } from './lens';

type Float = Node<'float'>;
type Vec3 = Node<'vec3'>;

/** The image ends at this part of the mean radius of the gas, and before this many horizon radii. */
const EXTENT = 2.2;
const FARTHEST = 80;
/** Life of a pattern of the gas, in the time that light needs to cross a horizon radius. */
const LIFE = 46;

/** Width of the edges of the thin images, in pixels. */
const SOFTNESS = 1.6;

/** Least height of the camera over the plane, as a part of its distance: a fifth of a degree. */
const LOWEST = 0.0035;

/** Opacity of the densest gas. Very little light of the stars behind it is left. */
const OPAQUE = 0.99;

/** How the colors of the disk are chosen. See "Disk" in docs/rendering.md. */
export interface DiskLook {
  /** From 0, colors made for the image, to 1, the ones of the real temperature. */
  readonly physical: number;
  /** How far the gas of a new disk spread from its mean radius, from 0 to 1. */
  readonly grown?: number;
}

/** Temperature of the hottest place in cinematic colors, for a disk at the limit of Eddington. */
const CINEMATIC = 6400;

/** The gas that turns around the hole that bends light, with all the images that light makes of it. */
export class LensedDisk {
  readonly group = new Group();
  private readonly lens: Lens;
  private readonly normal = uniform(new Vector3(0, 0, 1));
  private readonly first = uniform(new Vector3(1, 0, 0));
  /** Outer edge on screen and in reality, and how much larger the hole is on screen. */
  private readonly shown = uniform(20);
  private readonly outer = uniform(20);
  private readonly enlarged = uniform(1);
  private readonly light = uniform(1);
  private readonly temperature = uniform(CINEMATIC);
  private readonly physical = uniform(0);
  /** Mean radius of the gas, in real radii of the horizon, and how far it spread from there. */
  private readonly mean = uniform(10);
  private readonly grown = uniform(1);
  private readonly time = uniform(0);
  /** Edges of the thinnest image, from the edge of the shadow. See `thinnest`. */
  private readonly thin = uniform(new Vector2());
  private readonly right = uniform(new Vector3(1, 0, 0));
  private readonly up = uniform(new Vector3(0, 1, 0));
  private readonly layers: readonly { mesh: Mesh; material: MeshBasicNodeMaterial; cap: Cap }[];
  private readonly geometry = capGeometry();
  private readonly noise: Data3DTexture;

  constructor(lens: Lens, stage: Stage, noise: Data3DTexture) {
    this.lens = lens;
    this.noise = noise;
    // The light that crosses the plane of the disk later comes from farther away.
    this.layers = [1, 0].map((crossing) => {
      const cap = new Cap(lens, this.right, this.up);
      const material = new MeshBasicNodeMaterial();
      material.transparent = true;
      material.depthWrite = false;
      material.side = DoubleSide;
      material.blending = CustomBlending;
      material.blendSrc = OneFactor;
      material.blendDst = OneMinusSrcAlphaFactor;
      material.vertexNode = cap.vertex;
      const { color, depth } = this.shade(cap, stage, crossing);
      material.colorNode = color.rgb;
      material.opacityNode = color.a;
      material.depthNode = depth;
      const mesh = new Mesh(this.geometry, material);
      mesh.frustumCulled = false;
      // Before everything that is transparent, which hides itself behind the disk.
      mesh.renderOrder = -1 - crossing;
      this.group.add(mesh);
      return { mesh, material, cap };
    });
    this.group.visible = false;
  }

  /**
   * Places the disk of the hole. `real` is the radius of its horizon in AU, and `time` the age of the
   * animation in the time that light needs to cross that radius.
   */
  place(disk: Disk | null, real: number, time: number, look: DiskLook): void {
    const light = disk ? shownLight(disk.strength) : 0;
    this.group.visible = light > 1e-4;
    const { lens } = this;
    if (!disk || !this.group.visible) {
      lens.hideBehind([0, 0, 1], 0);
      return;
    }
    const seen = lens.size.value;
    const outer = Math.min(Math.max((EXTENT * disk.radius) / real, 2 * DISK_EDGE), FARTHEST);
    this.outer.value = outer;
    this.shown.value = (outer * real * holeFactor(outer * real, real, seen)) / seen;
    this.enlarged.value = seen / real;
    this.light.value = light;
    this.normal.value.set(...disk.axis);
    // For a camera exactly in the plane, light would cross it in no definite direction.
    const height = this.normal.value.dot(lens.axis.value);
    if (Math.abs(height) < LOWEST) {
      const missing = (height < 0 ? -LOWEST : LOWEST) - height;
      this.normal.value.addScaledVector(lens.axis.value, missing).normalize();
    }
    const { grown = 1 } = look;
    this.grown.value = grown;
    this.mean.value = Math.min(Math.max(disk.radius / real, 1.2 * DISK_EDGE), outer / 1.2);
    lens.hideBehind(disk.axis, grown > 0.4 ? this.shown.value : 0);
    this.first.value.copy(acrossOf(this.normal.value)[0]);
    this.time.value = time;
    this.physical.value = look.physical;
    const drawn = CINEMATIC * Math.min(disk.strength, 1.5) ** 0.1;
    this.temperature.value = drawn * (disk.temperature / drawn) ** look.physical;
    const [right, up] = acrossOf(lens.axis.value);
    this.right.value.copy(right);
    this.up.value.copy(up);
    this.fit();
  }

  /** Limits each layer to the part of the view where its light can be. */
  private fit(): void {
    const { paths, axis } = this.lens;
    const height = Math.abs(axis.value.dot(this.normal.value));
    const lowest = Math.asin(Math.min(height, 1));
    this.layers.forEach(({ cap }, i) => {
      const turn = i === 0 ? Math.PI : 0;
      let most = 0;
      for (let k = 0; k <= 8; k += 1) {
        const phi = Math.max(lowest + (Math.PI - 2 * lowest) * (k / 8), 0.01) + turn;
        most = Math.max(most, paths.find(Math.max(this.shown.value, 3.01), phi));
      }
      cap.to.value = Math.min(most * 1.04 + 0.002, Math.PI);
      cap.from.value = i === 0 ? paths.edge * 0.97 : 0;
    });
    // Light that goes around once more arrives closer to the edge by the same factor for each angle.
    const thinnest = (far: number) => paths.find(far, 2.5 * Math.PI) - paths.edge;
    this.thin.value.set(thinnest(DISK_EDGE), thinnest(Math.max(this.shown.value, DISK_EDGE)));
  }

  dispose(): void {
    this.geometry.dispose();
    for (const { material } of this.layers) material.dispose();
  }

  // ----------------------------------------------------------------- shaders

  private shade(cap: Cap, stage: Stage, crossing: number) {
    const { lens } = this;
    const depth = float(0).toVar();
    const color = Fn(() => {
      const seen = cap.direction.toVar();
      const rest = lens.toRest(seen).toVar();
      const ray = lens.ray(rest);
      // Where the plane of the light meets the one of the disk, on the side of the pixel.
      const node = cross(this.normal, ray.ez).toVar();
      const along = node.div(node.length().max(1e-6)).toVar();
      along.mulAssign(select(dot(along, ray.ey).lessThan(0), -1, 1));
      const angle = atan(dot(along, ray.ey), dot(along, ray.ex)).toVar();
      const total = vec4(0).toVar();
      const pixel = stage.screen.pixelAngle.mul(lens.shift(rest)).toVar();
      const soft = pixel.mul(SOFTNESS).toVar();
      const outward = along.mul(crossing % 2 === 0 ? 1 : -1).toVar();
      const phi = angle.add(crossing * Math.PI).toVar();
      const u = lens.inverseRadius(ray, phi).toVar();
      if (crossing === 0) {
        // How fast the place on the disk changes between pixels, from the path next to this one.
        const next = lens.ray(turnAway(rest, ray, pixel));
        const change = abs(lens.inverseRadius(next, phi).sub(u)).toVar();
        const [low, high] = [u.sub(change.mul(0.5)), u.add(change.mul(0.5))];
        const cover = min(high, 1 / DISK_EDGE)
          .sub(max(low, this.shown.reciprocal()))
          .div(change.max(1e-9))
          .clamp(0, 1);
        total.assign(this.gas(ray, u, cover, outward, rest));
      } else {
        // These images can be thinner than a pixel, so their edges are calculated.
        const image = (n: number, inner: Float, outer: Float) => {
          const first = max(inner, ray.eta.sub(soft.mul(0.5))).toVar();
          const last = min(outer, ray.eta.add(soft.mul(0.5))).toVar();
          const cover = last.sub(first).div(soft).clamp(0, 1).toVar();
          If(cover.greaterThan(0), () => {
            // The middle of the part of the pixel that the image covers.
            const own = lens.rayAt(ray, first.add(last).mul(0.5));
            const place = lens.inverseRadius(own, angle.add(n * Math.PI));
            const part = this.gas(own, place, cover, outward.mul(n === crossing ? 1 : -1), rest);
            // What is closer hides what is behind it.
            total.assign(part.add(total.mul(part.a.oneMinus())));
          });
        };
        const { edge } = lens;
        const closer = exp(angle.sub(Math.PI / 2).negate()).toVar();
        image(crossing + 1, edge.add(this.thin.x.mul(closer)), edge.add(this.thin.y.mul(closer)));
        image(crossing, lens.seenAt(float(DISK_EDGE), phi), lens.seenAt(this.shown, phi));
      }
      Discard(total.a.lessThan(0.002));
      const order = lens.order(u, ray, phi).mul(lens.size);
      depth.assign(stage.depthOf(seen, order));
      return total;
    })().toVar();
    return {
      color,
      // The depth is calculated together with the color, which has to be complete before it is read.
      depth: Fn(() => {
        const ready = color.a.greaterThan(-1);
        return select(ready, depth, 0);
      })(),
    };
  }

  /** Light and opacity of the gas where some light crosses the plane, at the inverse radius `u`. */
  private gas(ray: Ray, u: Float, cover: Float, outward: Vec3, rest: Vec3): Node<'vec4'> {
    const { lens } = this;
    return Fn(() => {
      const result = vec4(0).toVar();
      If(cover.greaterThan(0), () => {
        const shown = u
          .clamp(this.shown.reciprocal(), 1 / DISK_EDGE)
          .reciprocal()
          .toVar();
        // The opposite of `holeFactor`: from the distance on screen to the real one.
        const radii = min(
          max(shown, shown.div(DISK_EDGE).pow(2.5).mul(DISK_EDGE)),
          shown.mul(this.enlarged),
        )
          .max(DISK_EDGE * 1.0005)
          .toVar();

        const heat = float(DISK_EDGE)
          .div(radii)
          .pow(3)
          .mul(sqrt(float(DISK_EDGE).div(radii)).oneMinus())
          .max(0)
          .pow(0.25)
          .div(MOST_HEAT)
          .toVar();
        const g = lens.gasShift(ray, this.normal, radii, shown).mul(lens.shift(rest)).toVar();

        const density = this.density(outward, radii).toVar();
        const edge = smoothstep(1, 0.4, radii.div(this.outer)).toVar();
        const light = blackbody(this.temperature.mul(heat).mul(g).max(850)).toVar();
        // All the light changes with the fourth power of the shift. In physical colors, only the
        // visible part counts, which changes almost as the temperature.
        const total = pow(heat, 2.6).mul(g.pow(4));
        const warmest = blackbody(float(this.temperature)).w;
        const visible = light.w.div(warmest).mul(1.2);
        const bright = mix(total, visible, this.physical);
        // A new disk grows from the place where the gas arrives, with a ragged edge.
        const away = log(radii.div(this.mean)).toVar();
        const whole = select(
          away.lessThan(0),
          log(float(DISK_EDGE).div(this.mean)),
          log(this.outer.div(this.mean)),
        );
        const reached = this.grown.mul(1.6).sub(away.div(whole)).add(density.mul(0.25)).sub(0.275);
        const opacity = smoothstep(0, 0.35, edge.mul(density.mul(1.15).add(0.12)))
          .mul(smoothstep(DISK_EDGE, DISK_EDGE * 1.12, radii))
          .mul(smoothstep(0, 0.3, reached))
          .mul(OPAQUE)
          .mul(cover)
          .toVar();
        const emission = density.mul(density).mul(1.9).add(0.16);
        const color = light.xyz.mul(bright).mul(emission).mul(this.light).mul(1.25);
        result.assign(vec4(color.mul(opacity), opacity));
      });
      return result;
    })();
  }

  /**
   * How dense the gas is, from 0 to 1. The patterns turn with the gas, faster on the inside. That
   * would wind any pattern for ever, so two of them with a limited life take turns.
   */
  private density(outward: Vec3, radii: Float): Float {
    const second = cross(this.normal, this.first);
    const angle = atan(dot(outward, second), dot(outward, this.first)).toVar();
    const depth = log(radii.div(DISK_EDGE)).toVar();
    const pace = sqrt(float(0.5).div(radii.pow(3))).toVar();
    const pattern = (offset: number) => {
      const cycle = this.time.div(LIFE).add(offset).toVar();
      const phase = fract(cycle).toVar();
      const seed = floor(cycle)
        .mul(0.377)
        .add(offset * 1.7)
        .toVar();
      const own = angle.sub(pace.mul(phase.add(0.25)).mul(LIFE)).toVar();
      const [c, s] = [cos(own).toVar(), sin(own).toVar()];
      const read = (around: number, across: number, k: number) => {
        const at = vec3(c.mul(around), s.mul(around), depth.mul(across).add(seed.add(k)))
          .add(vec3(seed.mul(0.7), seed.mul(1.3), 0))
          .toVar();
        // The noise has no smaller versions, so each part disappears before it can flicker.
        const fine = fwidth(at).length().mul(16);
        const visible = smoothstep(1.4, 0.5, fine);
        return texture3D(this.noise, at, int(0)).gba.sub(0.5).mul(2).mul(visible).toVar();
      };
      const wide = read(0.11, 0.42, 0);
      const middle = read(0.23, 1.5, 0.31);
      const thin = read(0.31, 5.3, 0.57);
      const value = wide.x
        .mul(0.55)
        .add(middle.y.mul(0.5))
        .add(thin.z.mul(0.42))
        .add(thin.x.mul(wide.y).mul(0.5));
      return { value, weight: phase.mul(2).sub(1).abs().oneMinus() };
    };
    const [a, b] = [pattern(0), pattern(0.5)];
    const [wa, wb] = [a.weight.toVar(), b.weight.toVar()];
    // The mean of two patterns has less contrast. This keeps it constant.
    const mixed = a.value
      .mul(wa)
      .add(b.value.mul(wb))
      .div(sqrt(wa.mul(wa).add(wb.mul(wb))));
    return mixed.mul(0.62).add(0.5).clamp(0, 1);
  }
}

/** A direction one pixel farther from the hole. */
const turnAway = (direction: Vec3, ray: Ray, pixel: Float): Vec3 =>
  direction.add(ray.ex.mul(ray.sine).add(ray.ey.mul(ray.cosine)).mul(pixel)).normalize();
