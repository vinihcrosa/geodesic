import {
  CustomBlending,
  DataTexture,
  DoubleSide,
  LinearFilter,
  LinearMipmapLinearFilter,
  Mesh,
  MeshBasicNodeMaterial,
  OneFactor,
  OneMinusSrcAlphaFactor,
  RGBAFormat,
  RingGeometry,
  type BufferGeometry,
  type Matrix4,
  type Node,
  type UniformArrayNode,
} from 'three/webgpu';
import {
  Fn,
  dFdx,
  dFdy,
  dot,
  exp,
  float,
  mix,
  smoothstep,
  texture,
  uniform,
  vec2,
  vec4,
} from 'three/tsl';
import type { Triple } from '../../sim/messages';
import { smooth } from '../../smooth';
import { aimedDisk, geometryFor, type Sight } from '../lens/sight';
import { starVisibility } from './light';

/** A ring that is not in a map. Lengths in kilometers. */
interface Band {
  readonly from: number;
  readonly to: number;
  /** Part of the light that it stops, seen from above. */
  readonly opacity: number;
}

interface RingSystem {
  /** Equatorial radius of the planet, in kilometers, and limits of the rings. */
  readonly planet: number;
  readonly inner: number;
  readonly outer: number;
  /** Part of the particles that are dust, which sends light forward. */
  readonly dust: number;
  /** A file of the map, or the list of the rings. */
  readonly map?: string;
  readonly bands?: readonly Band[];
  readonly color?: Triple;
}

/** The rings of Uranus are up to 100 km wide. They are drawn wider, to be visible. */
const thin = (center: number, width: number, opacity: number): Band => ({
  from: center - Math.max(width, 150) / 2,
  to: center + Math.max(width, 150) / 2,
  opacity,
});

const SYSTEMS: Record<string, RingSystem> = {
  jupiter: {
    planet: 71_492,
    inner: 90_000,
    outer: 130_000,
    dust: 1,
    color: [0.75, 0.55, 0.42],
    bands: [
      { from: 92_000, to: 122_500, opacity: 0.0015 },
      { from: 122_500, to: 129_000, opacity: 0.008 },
    ],
  },
  saturn: {
    planet: 60_268,
    inner: 74_500,
    outer: 137_000,
    dust: 0.06,
    map: 'saturn-rings.bin',
  },
  uranus: {
    planet: 25_559,
    inner: 41_000,
    outer: 52_000,
    dust: 0.15,
    color: [0.2, 0.2, 0.21],
    bands: [
      thin(41_837, 2, 0.12),
      thin(42_234, 2, 0.14),
      thin(42_571, 2, 0.12),
      thin(44_718, 7, 0.3),
      thin(45_661, 8, 0.26),
      thin(47_176, 2, 0.16),
      thin(47_627, 3, 0.34),
      thin(48_300, 5, 0.3),
      thin(51_149, 260, 0.75),
      { from: 42_800, to: 51_000, opacity: 0.006 },
    ],
  },
  neptune: {
    planet: 24_764,
    inner: 40_500,
    outer: 63_600,
    dust: 0.6,
    color: [0.36, 0.3, 0.26],
    bands: [
      { from: 40_900, to: 42_900, opacity: 0.006 },
      thin(53_200, 150, 0.1),
      { from: 53_200, to: 57_200, opacity: 0.007 },
      thin(62_932, 150, 0.14),
    ],
  },
};

export const hasRings = (id: string) => id in SYSTEMS;

/** Points of the profile, from the inner to the outer edge. */
const POINTS = 4096;

function drawBands({ inner, outer, bands = [], color = [1, 1, 1] }: RingSystem) {
  const data = new Uint8Array(4 * POINTS);
  const step = (outer - inner) / POINTS;
  for (let i = 0; i < POINTS; i += 1) {
    const radius = inner + (i + 0.5) * step;
    const clear = bands.reduce((left, { from, to, opacity }) => {
      const covered = Math.min(to, radius + step) - Math.max(from, radius - step);
      return left * (1 - opacity * Math.min(Math.max(covered / (2 * step), 0), 1));
    }, 1);
    data.set([...color.map((v) => v * 255), Math.round((1 - clear) * 255)], 4 * i);
  }
  return data;
}

/** The rings of a planet, as the map of their color and opacity along the radius. */
export class RingProfile {
  readonly texture: DataTexture;
  /** Limits in radii of the planet. */
  readonly inner: number;
  readonly outer: number;
  readonly dust: number;

  static async load(id: string): Promise<RingProfile | null> {
    const system = SYSTEMS[id];
    if (!system) return null;
    if (!system.map) return new RingProfile(system, drawBands(system));
    const response = await fetch(`./textures/bodies/${system.map}`);
    if (!response.ok) throw new Error(`The rings of ${id} could not be loaded`);
    return new RingProfile(system, new Uint8Array(await response.arrayBuffer()));
  }

  private constructor({ planet, inner, outer, dust }: RingSystem, data: Uint8Array<ArrayBuffer>) {
    this.inner = inner / planet;
    this.outer = outer / planet;
    this.dust = dust;
    this.texture = new DataTexture(data, POINTS, 1, RGBAFormat);
    this.texture.minFilter = LinearMipmapLinearFilter;
    this.texture.magFilter = LinearFilter;
    this.texture.generateMipmaps = true;
    this.texture.needsUpdate = true;
  }

  /** Color and opacity from above at a distance in radii. `blur` is the size of a pixel there. */
  at(radius: Node<'float'>, blur: Node<'float'>): Node<'vec4'> {
    const width = this.outer - this.inner;
    const u = radius.sub(this.inner).div(width);
    const change = vec2(blur.div(width).max(1 / POINTS), 0);
    const value = texture(this.texture, vec2(u, 0.5)).grad(change, vec2(0, 0));
    const inside = u.greaterThan(0).and(u.lessThan(1));
    return vec4(value.rgb, inside.select(value.a, 0));
  }

  /**
   * Part of the light of the star that crosses the rings before a point of the planet. Both
   * vectors are in the axes of the planet, where it is a sphere of radius 1.
   */
  lightThrough(point: Node<'vec3'>, star: Node<'vec3'>, starSize: Node<'float'>): Node<'float'> {
    const slope = star.z.abs().max(0.004).toVar();
    const along = point.z.negate().div(star.z.sign().mul(slope)).toVar();
    const radius = point.xy.add(star.xy.mul(along)).length().toVar();
    // The star is not a point, so the shadow is softer far from the rings.
    const soft = along.abs().mul(starSize).div(slope).add(0.002);
    const pixel = vec2(dFdx(radius), dFdy(radius)).length().mul(1.5);
    const depth = depthOf(this.at(radius, soft.max(pixel)).a);
    // With the star close to the plane, the real shadow is almost black. This shows its structure.
    return along.greaterThan(0).select(exp(depth.div(slope.pow(0.5)).negate()), 1);
  }

  dispose(): void {
    this.texture.dispose();
  }
}

/** Optical depth of the rings from the light that they stop from above. */
const depthOf = (opacity: Node<'float'>) => opacity.min(0.985).oneMinus().log().negate();

/** What the rings need to know about the light. */
export interface RingLight {
  /** Brightness of a white surface under the star. */
  readonly brightness: number;
  /** Direction of the star in the axes of the planet. */
  readonly direction: Node<'vec3'>;
  /** Place of the star relative to the camera, and its angular radius seen from the planet. */
  readonly position: Node<'vec3'>;
  readonly size: Node<'float'>;
  readonly color: Node<'vec3'>;
  /** Direction of the pole of the planet. */
  readonly pole: Node<'vec3'>;
  /** Bodies that can cast a shadow: center relative to the camera, and radius. */
  readonly moons: UniformArrayNode<'vec4'>;
  readonly moonCount: Node<'int'>;
}

/** For rings whose light bends. All the planets use the same grid. */
const aimed = aimedDisk(384, 48);

/** Light and shape of the rings of a planet. The mesh belongs to the mesh of the planet. */
export class Rings {
  readonly mesh: Mesh<BufferGeometry, MeshBasicNodeMaterial>;
  private readonly usual: RingGeometry;
  private readonly aim: (matrix: Matrix4) => void;
  private readonly material = new MeshBasicNodeMaterial({ side: DoubleSide });
  private readonly profile: RingProfile;
  /** From 1 to 0 when the rings are thinner than a pixel, seen from the edge. */
  private readonly fade = uniform(1);

  constructor(profile: RingProfile, light: RingLight, sight: Sight) {
    const { direction: star, size: starSize, pole } = light;
    this.profile = profile;
    const layer = sight.disk(profile.outer);
    this.aim = layer.aim;
    this.material.vertexNode = layer.vertex;
    this.material.transparent = true;
    this.material.depthWrite = false;
    const result = Fn(() => {
      layer.hideWrong();
      const place = layer.own.toVar();
      const positionWorld = layer.place;
      const radius = place.xy.length().toVar();
      const blur = vec2(dFdx(radius), dFdy(radius)).length().mul(1.3).toVar();
      const ring = profile.at(radius, blur).toVar();
      const depth = depthOf(ring.a).toVar();
      // From very close there are more ringlets than in the map. These ones are invented.
      const finer = profile
        .at(
          radius
            .mul(23)
            .fract()
            .mul(profile.outer - profile.inner)
            .add(profile.inner),
          blur.mul(23),
        )
        .a.sub(0.6);
      depth.mulAssign(
        finer
          .mul(smoothstep(0.0016, 0.0003, blur))
          .mul(0.5)
          .add(1),
      );

      const toEye = layer.toEye.toVar();
      const toStar = light.position.sub(positionWorld).normalize().toVar();
      const eyeSide = dot(toEye, pole).toVar();
      const starSide = dot(toStar, pole).toVar();
      const view = eyeSide.abs().max(0.002).toVar();
      // With the star close to the plane, the real rings are almost dark. This keeps some light.
      const height = starSide.abs().max(0.002).pow(0.5).toVar();

      // Light scattered once by a layer of particles, on the side of the star and on the other.
      const lit = float(1)
        .sub(exp(depth.mul(view.reciprocal().add(height.reciprocal())).negate()))
        .mul(height.div(view.add(height)));
      const gap = height.sub(view).toVar();
      const apart = gap.abs().max(0.004).mul(gap.greaterThanEqual(0).select(1, -1));
      const crossed = exp(depth.div(height).negate())
        .sub(exp(depth.div(view).negate()))
        .mul(height)
        .div(apart)
        .max(0);
      const scattered = eyeSide.mul(starSide).greaterThan(0).select(lit, crossed);
      const cosine = dot(toEye, toStar).negate().toVar();
      // Ice sends light back to the star, and dust sends it forward.
      const ice = cosine.mul(-0.5).add(0.5).pow(1.5).mul(1.1).add(0.35);
      const g = 0.72;
      const dust = float(1 - g * g)
        .div(
          float(1 + g * g)
            .sub(cosine.mul(2 * g))
            .pow(1.5),
        )
        .mul(0.8);
      const phase = mix(ice, dust, profile.dust);

      // The shadow of the planet, in its own axes, where it is a sphere of radius 1.
      const behind = dot(place, star).negate().toVar();
      const across = place.add(star.mul(behind)).length();
      const edge = behind.max(0).mul(starSize).add(blur.mul(0.5)).add(0.0008);
      const planet = behind
        .greaterThan(0)
        .select(smoothstep(float(1).sub(edge), float(1).add(edge), across), 1);
      const moon = starVisibility(positionWorld, toStar, starSize, light.moons, light.moonCount);

      const color = ring.rgb
        .mul(light.color)
        .mul(scattered)
        .mul(phase)
        .mul(planet.mul(moon).mul(light.brightness).add(0.003));
      const opacity = exp(depth.div(view).negate()).oneMinus();
      return vec4(color, opacity).mul(this.fade).mul(layer.clear);
    })().toVar();
    this.material.colorNode = result.rgb;
    this.material.opacityNode = result.a;
    this.material.blending = CustomBlending;
    this.material.blendSrc = OneFactor;
    this.material.blendDst = OneMinusSrcAlphaFactor;
    this.usual = new RingGeometry(profile.inner, profile.outer * 1.0005, 360, 1);
    this.mesh = new Mesh<BufferGeometry, MeshBasicNodeMaterial>(this.usual, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 4;
  }

  /**
   * `height` is the one of the camera over the plane, compared with its distance. `images` is how many
   * a black hole makes of the planet that `matrix` places. See `Sight.aim`.
   */
  place(height: number, size: number, matrix: Matrix4, images: 0 | 1 | 2): void {
    this.aim(matrix);
    this.mesh.geometry = geometryFor(images, this.usual, aimed);
    // Seen from the edge, they disappear little by little instead of flickering, like the real ones.
    const thickness = Math.abs(height) * size * this.profile.outer;
    this.fade.value = images > 0 ? 1 : smooth(0.2, 1.6, thickness);
    this.mesh.visible = this.fade.value > 0;
  }

  dispose(): void {
    this.usual.dispose();
    this.material.dispose();
    this.profile.dispose();
  }
}
