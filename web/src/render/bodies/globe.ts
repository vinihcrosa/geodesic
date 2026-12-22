import {
  DataTexture,
  Matrix4,
  Mesh,
  MeshBasicNodeMaterial,
  SphereGeometry,
  Vector3,
  Vector4,
  type Texture,
} from 'three/webgpu';
import {
  Fn,
  cross,
  dot,
  mix,
  modelWorldMatrix,
  normalWorld,
  positionGeometry,
  positionWorld,
  smoothstep,
  uniform,
  uniformArray,
  varying,
  vec3,
  vec4,
} from 'three/tsl';
import type { Triple } from '../../sim/messages';
import type { Stage } from '../stage';
import { appearanceOf, type Appearance } from './appearance';
import { MAX_SHADOWS, starVisibility } from './light';
import { createMap, locateOnMap, type MapNode } from './sphere-map';
import { flatTexture, type TextureStore } from './textures';

/** Radius on the page, in pixels, from which the complete textures are loaded. */
const DETAIL_SIZE = 90;
/** They are released after this time without being needed, in seconds. */
const DETAIL_MEMORY = 40;
/** Light of the night side, from the stars. */
const NIGHT = 0.0035;
/** Light of the star on every body, whatever its distance: the eye adapts. */
const LIGHT = 1.95;

/** Spheres with more triangles for larger bodies on screen, with the poles in z. */
class Spheres {
  private readonly levels = (
    [
      [40, 48, 24],
      [260, 128, 64],
      [Infinity, 384, 192],
    ] as const
  ).map(([size, width, height]) => ({
    size,
    geometry: new SphereGeometry(1, width, height).rotateX(Math.PI / 2),
  }));

  for(size: number): SphereGeometry {
    const level = this.levels.find((entry) => size <= entry.size) ?? this.levels[0];
    if (!level) throw new Error('No geometry');
    return level.geometry;
  }

  dispose(): void {
    for (const { geometry } of this.levels) geometry.dispose();
  }
}

/** Light that reaches the bodies. Positions are relative to the camera. */
export interface Illumination {
  readonly star: Vector3;
  /** Real angular radius of the star seen from the body, in radians. */
  readonly starSize: number;
  /** Center and radius of the bodies that can hide the star. */
  readonly shadows: readonly Vector4[];
}

/** A planet or moon: its surface, with textures that arrive as the camera approaches. */
export class Globe {
  readonly mesh: Mesh<SphereGeometry, MeshBasicNodeMaterial>;
  readonly id: string;
  private readonly look: Appearance;
  private readonly material = new MeshBasicNodeMaterial();
  private readonly spheres: Spheres;
  private readonly store: TextureStore;
  private readonly color: MapNode;
  private readonly slope: MapNode;
  private readonly far: Texture;
  private readonly flat: DataTexture;
  private readonly star = uniform(new Vector3());
  private readonly starSize = uniform(0.005);
  private readonly shadows = Array.from({ length: MAX_SHADOWS }, () => new Vector4());
  private readonly shadowCount = uniform(0, 'int');
  private readonly matrix = new Matrix4();
  private detail: 'far' | 'loading' | 'near' = 'far';
  private unused = 0;

  constructor(id: string, far: Texture, spheres: Spheres, store: TextureStore) {
    this.id = id;
    this.far = far;
    this.spheres = spheres;
    this.store = store;
    this.look = appearanceOf(id);
    this.color = createMap(far);
    this.flat = flatTexture(128, 128, 0);
    this.slope = createMap(this.flat);
    this.material.colorNode = this.shade();
    this.mesh = new Mesh(spheres.for(0), this.material);
    this.mesh.matrixAutoUpdate = false;
    this.mesh.frustumCulled = false;
  }

  /**
   * Places the body. `axes` has the directions of its prime meridian, east and pole, and `radii`
   * the visible length along each one.
   */
  place(center: Triple, axes: ArrayLike<number>, first: number, radii: Triple, size: number) {
    const e = (i: number, k: number) => (axes[first + 3 * i + k] ?? 0) * (radii[i] ?? 0);
    this.matrix.set(
      ...([e(0, 0), e(1, 0), e(2, 0), center[0]] as const),
      ...([e(0, 1), e(1, 1), e(2, 1), center[1]] as const),
      ...([e(0, 2), e(1, 2), e(2, 2), center[2]] as const),
      ...([0, 0, 0, 1] as const),
    );
    this.mesh.matrix.copy(this.matrix);
    this.mesh.matrixWorldNeedsUpdate = true;
    this.mesh.geometry = this.spheres.for(size);
  }

  illuminate({ star, starSize, shadows }: Illumination): void {
    this.star.value.copy(star);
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
      this.color.value = this.far;
      this.slope.value = this.flat;
      this.detail = 'far';
      this.store.release(`bodies/${this.id}`);
      this.store.release(`bodies/${this.id}-normal`);
    }
  }

  dispose(): void {
    this.material.dispose();
    this.flat.dispose();
  }

  private async loadDetail(): Promise<void> {
    this.detail = 'loading';
    try {
      const color = this.store.load(`bodies/${this.id}`, true);
      const slope = this.look.relief ? this.store.load(`bodies/${this.id}-normal`, true) : null;
      this.color.value = await color;
      if (slope) this.slope.value = await slope;
      this.detail = 'near';
    } catch (error) {
      // The body keeps its simple texture, and tries again after some time.
      console.warn(`The details of ${this.id} could not be loaded`, error);
      setTimeout(() => (this.detail = 'far'), 10_000);
    }
  }

  private shade() {
    const { look } = this;
    const spheres = uniformArray<'vec4'>(this.shadows, 'vec4');
    return Fn(() => {
      const direction = varying(positionGeometry).normalize().toVar();
      const point = locateOnMap(direction);
      const albedo = this.color.sample(point.uv).grad(point.dx, point.dy).rgb;
      const ground = normalWorld.toVar();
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
      const toStar = this.star.sub(positionWorld).normalize().toVar();
      const toEye = positionWorld.negate().normalize().toVar();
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
        spheres,
        this.shadowCount,
      );
      const light = reflected
        .mul(edge)
        .mul(visible)
        .mul(LIGHT * look.brightness);
      return albedo.mul(vec3(light).add(NIGHT));
    })();
  }
}

/** Every planet and moon of the scene. */
export class Globes {
  readonly all: readonly (Globe | null)[];
  private readonly spheres: Spheres;

  /** `ids` has the bodies in order. The ones that are not planets or moons are null. */
  static async load(ids: readonly (string | null)[], store: TextureStore, stage: Stage) {
    const textures = await Promise.all(
      ids.map(async (id) => (id === null ? null : store.load(`bodies/${id}-far`))),
    );
    return new Globes(ids, textures, store, stage);
  }

  private constructor(
    ids: readonly (string | null)[],
    textures: readonly (Texture | null)[],
    store: TextureStore,
    stage: Stage,
  ) {
    this.spheres = new Spheres();
    this.all = ids.map((id, i) => {
      const map = textures[i];
      return id && map ? new Globe(id, map, this.spheres, store) : null;
    });
    for (const globe of this.all) if (globe) stage.scene.add(globe.mesh);
  }

  dispose(): void {
    for (const globe of this.all) globe?.dispose();
    this.spheres.dispose();
  }
}
