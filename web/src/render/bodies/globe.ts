import {
  Matrix4,
  Mesh,
  MeshBasicNodeMaterial,
  SphereGeometry,
  Vector3,
  Vector4,
  type BufferGeometry,
  type Data3DTexture,
  type Texture,
} from 'three/webgpu';
import {
  Fn,
  cross,
  dot,
  float,
  mix,
  modelWorldMatrix,
  smoothstep,
  step,
  uniform,
  uniformArray,
  vec3,
  vec4,
} from 'three/tsl';
import type { Triple } from '../../sim/messages';
import type { Stage } from '../stage';
import { airOf, type Air } from './air';
import { appearanceOf, type Appearance } from './appearance';
import { Atmosphere, starThroughAir } from './atmosphere';
import { Clouds, CLOUD_HEIGHT } from './clouds';
import { MAX_SHADOWS, starVisibility } from './light';
import { RingProfile, Rings } from './rings';
import { createMap, locateOnMap, type MapNode } from './sphere-map';
import type { TextureStore } from './textures';
import { Wounds } from './wounds';
import type { Lens } from '../lens/lens';
import { Sight, aimedSphere, geometryFor, type Copies, type Layer } from '../lens/sight';
import type { Damage } from '../../universe/aftermath';

/** Radius on the page, in pixels, from which the complete textures are loaded. */
const DETAIL_SIZE = 90;
/** They are released after this time without being needed, in seconds. */
const DETAIL_MEMORY = 40;
/** Light of the night side, from the stars. */
const NIGHT = 0.0035;
/** Light of the star on every body, whatever its distance: the eye adapts. */
const LIGHT = 1.95;
/** Brightness of the city lights. */
const CITIES = 1.7;
/** Part of the direct light that a thick cloud takes from the ground. */
const CLOUD_SHADOW = 0.85;

/** Spheres with more triangles for larger bodies on screen, with the poles in z. */
class Spheres {
  private readonly levels: readonly {
    readonly size: number;
    readonly geometry: SphereGeometry;
    readonly aimed: Copies;
  }[];

  /** `most` is the number of segments around the largest spheres. */
  constructor(most: number) {
    this.levels = (
      [
        [40, 48],
        [260, 128],
        [Infinity, most],
      ] as const
    ).map(([size, segments]) => ({
      size,
      geometry: new SphereGeometry(1, segments, segments / 2).rotateX(Math.PI / 2),
      aimed: aimedSphere(Math.min(segments, 192), Math.min(segments, 192) / 2),
    }));
  }

  /** `images` is how many a black hole makes of the body. See `Sight.aim`. */
  for(size: number, images: 0 | 1 | 2 = 0): BufferGeometry {
    const level = this.levels.find((entry) => size <= entry.size) ?? this.levels[0];
    if (!level) throw new Error('No geometry');
    return geometryFor(images, level.geometry, level.aimed);
  }

  dispose(): void {
    for (const { geometry, aimed } of this.levels) {
      for (const each of [geometry, ...aimed]) each.dispose();
    }
  }
}

/** Light that reaches the bodies. Positions are relative to the camera. */
export interface Illumination {
  readonly star: Vector3;
  /** Color of its light, where the one of the Sun is white. */
  readonly color: Triple;
  /** Real angular radius of the star seen from the body, in radians. */
  readonly starSize: number;
  /** Center and radius of the bodies that can hide the star. */
  readonly shadows: readonly Vector4[];
}

/** Small textures of a body, and its rings. Only the Earth has clouds and city lights. */
export interface FarMaps {
  readonly color: Texture;
  readonly clouds?: Texture;
  readonly lights?: Texture;
  readonly rings?: RingProfile;
}

/** A planet or moon: its surface, with textures that arrive as the camera approaches. */
export class Globe {
  readonly mesh: Mesh<BufferGeometry, MeshBasicNodeMaterial>;
  readonly id: string;
  private readonly look: Appearance;
  private readonly material = new MeshBasicNodeMaterial();
  private readonly spheres: Spheres;
  private readonly store: TextureStore;
  private readonly air: Air | null;
  private readonly atmosphere: Atmosphere | null;
  private readonly clouds: Clouds | null;
  private readonly profile: RingProfile | null;
  private readonly rings: Rings | null;
  private readonly wounds = new Wounds();
  private readonly sight: Sight;
  private readonly noise: Data3DTexture;
  private readonly pole = uniform(new Vector3(0, 0, 1));
  /** Every map, with the texture used from far away and the name of the complete one. */
  private readonly maps: { readonly name: string; readonly node: MapNode; readonly far: Texture }[];
  private readonly color: MapNode;
  private readonly slope: MapNode;
  private readonly cover: MapNode | null = null;
  private readonly cities: MapNode | null = null;
  private readonly flat: Texture;
  private readonly star = uniform(new Vector3());
  /** Direction of the star from the body, along its own axes. */
  private readonly starInside = uniform(new Vector3(1, 0, 0));
  private readonly inverse = new Matrix4();
  private readonly starColor = uniform(new Vector3(1, 1, 1));
  private readonly starSize = uniform(0.005);
  private readonly shadows = Array.from({ length: MAX_SHADOWS }, () => new Vector4());
  private readonly shadowNodes = uniformArray<'vec4'>(this.shadows, 'vec4');
  private readonly shadowCount = uniform(0, 'int');
  private readonly matrix = new Matrix4();
  private detail: 'far' | 'loading' | 'near' = 'far';
  private unused = 0;
  private size = 0;
  private images: 0 | 1 | 2 = 0;

  constructor(
    id: string,
    far: FarMaps,
    spheres: Spheres,
    store: TextureStore,
    noise: Data3DTexture,
    lens: Lens,
  ) {
    this.id = id;
    this.sight = new Sight(lens);
    this.noise = noise;
    this.spheres = spheres;
    this.store = store;
    this.look = appearanceOf(id);
    this.air = airOf(id);
    this.flat = store.flat(128, 128, 0);
    const map = (name: string, texture: Texture) => {
      const node = createMap(texture);
      this.maps.push({ name, node, far: texture });
      return node;
    };
    this.maps = [];
    this.color = map('', far.color);
    this.slope = this.look.relief ? map('-normal', this.flat) : createMap(this.flat);
    if (far.clouds) this.cover = map('-clouds', far.clouds);
    if (far.lights) this.cities = map('-lights', far.lights);
    this.profile = far.rings ?? null;
    const layer = this.sight.sphere();
    this.material.vertexNode = layer.vertex;
    this.material.colorNode = this.shade(layer);
    this.mesh = new Mesh<BufferGeometry, MeshBasicNodeMaterial>(spheres.for(0), this.material);
    this.mesh.matrixAutoUpdate = false;
    this.mesh.frustumCulled = false;
    const small = spheres.for(0);
    this.atmosphere =
      this.air &&
      new Atmosphere(
        this.air,
        small,
        LIGHT,
        this.starColor,
        this.sight.sphere(true),
        this.sight.on,
      );
    this.clouds =
      this.air &&
      this.cover &&
      new Clouds(
        this.cover,
        noise,
        this.air,
        small,
        LIGHT,
        this.starInside,
        this.starColor,
        this.wounds,
        this.sight.sphere(true),
      );
    this.rings =
      this.profile &&
      new Rings(
        this.profile,
        {
          brightness: LIGHT,
          direction: this.starInside,
          position: this.star,
          size: this.starSize,
          color: this.starColor,
          pole: this.pole,
          moons: this.shadowNodes,
          moonCount: this.shadowCount,
        },
        this.sight,
      );
    for (const layer of [this.clouds, this.atmosphere, this.rings]) {
      if (layer) this.mesh.add(layer.mesh);
    }
  }

  /**
   * Places the body. `axes` has the directions of its prime meridian, east and pole, and `radii`
   * the visible length along each one. `size` is the visible radius in pixels of the page, and
   * `pixelAngle` the angle of one of them.
   */
  place(
    center: Triple,
    axes: ArrayLike<number>,
    first: number,
    radii: Triple,
    size: number,
    pixelAngle: number,
  ) {
    const e = (i: number, k: number) => (axes[first + 3 * i + k] ?? 0) * (radii[i] ?? 0);
    this.matrix.set(
      ...([e(0, 0), e(1, 0), e(2, 0), center[0]] as const),
      ...([e(0, 1), e(1, 1), e(2, 1), center[1]] as const),
      ...([e(0, 2), e(1, 2), e(2, 2), center[2]] as const),
      ...([0, 0, 0, 1] as const),
    );
    this.mesh.matrix.copy(this.matrix);
    this.mesh.matrixWorldNeedsUpdate = true;
    this.size = size;
    this.pole.value.set(axes[first + 6] ?? 0, axes[first + 7] ?? 0, axes[first + 8] ?? 0);
    const [x, y, z] = center;
    const { value: pole } = this.pole;
    const height = (pole.x * x + pole.y * y + pole.z * z) / Math.hypot(x, y, z);
    this.images = this.sight.aim(this.matrix, radii[0], pixelAngle);
    this.rings?.place(height, size, this.matrix, this.images);
  }

  /** Shows what impacts did to the surface. */
  damage(damage: Damage | null): void {
    this.wounds.show(damage);
    if (this.atmosphere) this.atmosphere.soot.value = damage?.soot ?? 0;
  }

  illuminate({ star, color, starSize, shadows }: Illumination): void {
    this.star.value.copy(star);
    this.starColor.value.set(...color);
    this.inverse.copy(this.matrix).invert();
    this.starInside.value.copy(star).applyMatrix4(this.inverse).normalize();
    // Behind a black hole, a body looks much larger.
    const wide = this.size * (1 + this.images);
    const geometry = (this.mesh.geometry = this.spheres.for(wide, this.images));
    this.atmosphere?.place(this.matrix, star, geometry);
    this.clouds?.place(geometry);
    this.starSize.value = starSize;
    this.shadowCount.value = Math.min(shadows.length, MAX_SHADOWS);
    shadows.slice(0, MAX_SHADOWS).forEach((shadow, i) => this.shadows[i]?.copy(shadow));
  }

  /** Loads or releases the complete textures, from the radius of the body on the page. */
  adapt(size: number, seconds: number): void {
    const wanted = size > DETAIL_SIZE;
    this.unused = wanted ? 0 : this.unused + seconds;
    if (wanted && this.detail === 'far') void this.loadDetail();
    if (this.detail === 'near' && this.unused > DETAIL_MEMORY) {
      this.detail = 'far';
      for (const { name, node, far } of this.maps) {
        node.value = far;
        this.store.release(`textures/bodies/${this.id}${name}`);
      }
    }
  }

  dispose(): void {
    this.atmosphere?.dispose();
    this.clouds?.dispose();
    this.rings?.dispose();
    this.material.dispose();
    this.flat.dispose();
  }

  private async loadDetail(): Promise<void> {
    this.detail = 'loading';
    try {
      await Promise.all(
        this.maps.map(async ({ name, node }) => {
          node.value = await this.store.load(`textures/bodies/${this.id}${name}`, true);
        }),
      );
      this.detail = 'near';
    } catch (error) {
      // The body keeps its simple texture, and tries again after some time.
      console.warn(`The details of ${this.id} could not be loaded`, error);
      setTimeout(() => (this.detail = 'far'), 10_000);
    }
  }

  private shade(layer: Layer) {
    const { look, air, cover, cities, profile, wounds } = this;
    return Fn(() => {
      layer.hideWrong();
      const direction = layer.own.normalize().toVar();
      const positionWorld = layer.place;
      const point = locateOnMap(direction);
      const albedo = this.color.sample(point.uv).grad(point.dx, point.dy).rgb.toVar();
      /** Light of molten rock, and how the marks of impacts bend the ground. */
      const glow = vec3(0).toVar();
      const bent = vec3(0).toVar();
      wounds.apply(this.noise, direction, albedo, bent, glow);
      const intact = wounds.intact(direction).toVar();
      const ground = layer.normal.toVar();
      const normal = ground.toVar();
      if (look.relief) {
        const slope = this.slope.sample(point.uv).grad(point.dx, point.dy).xy.mul(2).sub(1);
        const east = modelWorldMatrix
          .mul(vec4(direction.y.negate(), direction.x, 0, 0))
          .xyz.normalize()
          .toVar();
        const north = cross(ground, east);
        // Close to the poles the direction of the east is not defined.
        const weight = smoothstep(0.9998, 0.998, direction.z.abs());
        normal.assign(
          ground.add(east.mul(slope.x).add(north.mul(slope.y)).mul(weight)).normalize(),
        );
      }
      const turned = modelWorldMatrix.mul(vec4(bent, 0)).xyz;
      normal.assign(
        normal
          .add(
            turned
              .div(turned.length().max(1e-20))
              .mul(bent.length())
              .mul(step(1e-4, bent.length())),
          )
          .normalize(),
      );
      const toStar = this.star.sub(positionWorld).normalize().toVar();
      const toEye = layer.toEye.toVar();
      const incidence = dot(normal, toStar).toVar();
      const day = dot(ground, toStar).toVar();
      const facing = dot(ground, toEye).clamp(0.02, 1).toVar();
      // Air carries light over the edge of the night. A slope never receives light from below.
      const soft = look.twilight;
      const direct = smoothstep(-soft, soft * 2.2 + 0.01, incidence)
        .mul(
          incidence
            .add(soft)
            .max(0)
            .div(1 + soft),
        )
        .mul(smoothstep(-0.02 - soft * 1.5, 0.03, day))
        .toVar();
      // Lunar-Lambert law: dust reflects light back to the star, so a full moon looks flat.
      const dusty = direct.mul(2).div(direct.add(facing).max(0.02)).min(1.4);
      const reflected = mix(dusty, direct, look.smoothness);
      const edge = look.limb > 0 ? facing.pow(look.limb) : 1;
      const visible = starVisibility(
        positionWorld,
        toStar,
        this.starSize,
        this.shadowNodes,
        this.shadowCount,
      );
      const light = this.starColor
        .mul(
          reflected
            .mul(edge)
            .mul(visible)
            .mul(LIGHT * look.brightness),
        )
        .toVar();
      if (profile) light.mulAssign(profile.lightThrough(direction, this.starInside, this.starSize));
      if (!air) return albedo.mul(light.add(NIGHT)).add(glow);

      // Under the air, the light is redder at sunset, and part of it comes from the whole sky.
      const height = dot(direction, this.starInside).toVar();
      const star = starThroughAir(air, float(1), height).toVar();
      const sky = vec3(...air.gas)
        .mul(0.55)
        .add(vec3(...air.dust).mul(0.3))
        .mul(smoothstep(-0.12, 0.35, height))
        .mul(visible)
        .mul(this.starColor)
        .mul(LIGHT);
      if (cover) {
        // The cloud that is between this point and the star.
        const slant = this.starInside.div(height.max(0.12)).mul(CLOUD_HEIGHT);
        const above = locateOnMap(direction.add(slant).normalize());
        const shade = cover.sample(above.uv).grad(point.dx, point.dy).r.sqrt();
        light.mulAssign(smoothstep(0.15, 0.9, shade).mul(CLOUD_SHADOW).mul(intact).oneMinus());
      }
      light.mulAssign(star);
      // Deep and shallow water are the only dark surfaces where blue is stronger than red.
      const water = cities
        ? smoothstep(0.004, 0.02, albedo.b.sub(albedo.r))
            .mul(smoothstep(0.35, 0.15, albedo.g))
            .mul(intact)
        : float(0);
      // The air adds its own blue over the sea.
      const result = albedo.mul(water.mul(0.4).oneMinus()).mul(light.add(sky).add(NIGHT)).toVar();
      if (cities) {
        const half = toStar.add(toEye).normalize();
        // Waves spread the reflection of the star over a wide area.
        const glint = dot(ground, half).max(0).pow(260).mul(0.3);
        const wide = dot(ground, half).max(0).pow(24).mul(0.045);
        const fresnel = dot(half, toEye).clamp(0, 1).oneMinus().pow(5).mul(6).add(1);
        result.addAssign(
          light
            .mul(water)
            .mul(glint.add(wide))
            .mul(fresnel)
            .mul(smoothstep(-0.02, 0.12, day)),
        );
        const city = cities.sample(point.uv).grad(point.dx, point.dy).r.sqrt().toVar();
        const warm = mix(vec3(1, 0.56, 0.22), vec3(1, 0.82, 0.55), city);
        result.addAssign(
          warm
            .mul(city.mul(city).mul(city).mul(6).add(city.mul(0.12)))
            .mul(CITIES)
            .mul(intact)
            .mul(smoothstep(0.02, -0.14, height)),
        );
      }
      return result.add(glow);
    })();
  }
}

/** Globes without a body that stay ready, for example for an edit that is done again. */
const SPARES = 4;

/** The small textures of a body, by the name of its look. */
async function loadFar(look: string, store: TextureStore): Promise<FarMaps> {
  const load = (name: string) => store.load(`textures/bodies/${look}${name}-far`);
  if (look !== 'earth') {
    const [color, rings] = await Promise.all([load(''), RingProfile.load(look)]);
    return rings ? { color, rings } : { color };
  }
  const [color, clouds, lights] = await Promise.all([load(''), load('-clouds'), load('-lights')]);
  return { color, clouds, lights };
}

/** The planets and moons of the scene, by their place in the list of bodies. */
export class Globes {
  readonly all: (Globe | null)[];
  private readonly spheres: Spheres;
  private readonly store: TextureStore;
  private readonly stage: Stage;
  private readonly noise: Data3DTexture;
  private readonly lens: Lens;
  /** The look that each place has or is waiting for. */
  private readonly wanted: (string | null)[];
  private readonly spares: Globe[] = [];
  private disposed = false;

  /** `looks` has the one of each place, or null where there is no planet or moon. */
  static async load(
    looks: readonly (string | null)[],
    store: TextureStore,
    stage: Stage,
    noise: Data3DTexture,
    segments: number,
    lens: Lens,
  ) {
    const globes = new Globes(looks, store, stage, noise, segments, lens);
    await Promise.all(
      looks.map(async (look, i) => {
        if (look) globes.all[i] = await globes.create(look);
      }),
    );
    return globes;
  }

  private constructor(
    looks: readonly (string | null)[],
    store: TextureStore,
    stage: Stage,
    noise: Data3DTexture,
    segments: number,
    lens: Lens,
  ) {
    this.lens = lens;
    this.store = store;
    this.stage = stage;
    this.noise = noise;
    this.spheres = new Spheres(segments);
    this.wanted = [...looks];
    this.all = looks.map(() => null);
  }

  /** Changes what is in a place. A new globe appears after some frames, when it is ready. */
  dress(place: number, look: string | null): void {
    if (this.wanted[place] === look) return;
    this.wanted[place] = look;
    const old = this.all[place];
    this.all[place] = null;
    if (old) this.retire(old);
    if (!look) return;
    const spare = this.spares.findIndex(({ id }) => id === look);
    if (spare >= 0) {
      this.all[place] = this.spares.splice(spare, 1)[0] ?? null;
      return;
    }
    this.create(look)
      .then(async (globe) => {
        await this.stage.warm(globe.mesh);
        if (this.disposed) globe.dispose();
        else if (this.wanted[place] === look && !this.all[place]) this.all[place] = globe;
        else this.retire(globe);
      })
      .catch((error: unknown) => {
        // The body stays as a point of light.
        console.warn(`The surface of ${look} could not be created`, error);
      });
  }

  private async create(look: string): Promise<Globe> {
    const maps = await loadFar(look, this.store);
    const globe = new Globe(look, maps, this.spheres, this.store, this.noise, this.lens);
    this.stage.scene.add(globe.mesh);
    return globe;
  }

  private retire(globe: Globe): void {
    globe.mesh.visible = false;
    this.spares.push(globe);
    if (this.spares.length <= SPARES) return;
    const oldest = this.spares.shift();
    if (!oldest) return;
    this.stage.scene.remove(oldest.mesh);
    oldest.dispose();
  }

  dispose(): void {
    this.disposed = true;
    for (const globe of [...this.all, ...this.spares]) globe?.dispose();
    this.spheres.dispose();
  }
}
