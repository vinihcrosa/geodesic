import {
  DynamicDrawUsage,
  Group,
  InstancedBufferGeometry,
  InstancedInterleavedBuffer,
  InterleavedBufferAttribute,
  Mesh,
  MeshBasicNodeMaterial,
  type Data3DTexture,
  type UniformNode,
  type Vector3,
} from 'three/webgpu';
import { Fn, attribute, fract, mix, positionGeometry, varying, vec3 } from 'three/tsl';
import type { Triple } from '../../sim/messages';
import type { Lens } from '../lens/lens';
import { addCopy, bendSmall, isCopy, showCopy } from '../lens/small';
import type { TextureStore } from '../bodies/textures';
import { Grid } from './grid';
import { emptyMaps, loadMaps, type ShapeMaps } from './shapes';
import {
  createNodes,
  rotate,
  rotateBack,
  shadeSurface,
  shapePosition,
  type MapNodes,
} from './surface';

/** Values of each instance: see `add`. */
const VALUES = 16;
/** Kinds of surface that fit in the fraction of the index of a shape. */
const KINDS = 4;
/** Where the heat of an asteroid is between two kinds, so that rounding never changes the kind. */
const HEAT_START = 0.05;
const HEAT_RANGE = 0.85;

interface Level {
  readonly mesh: Mesh<InstancedBufferGeometry, MeshBasicNodeMaterial>;
  readonly buffer: InstancedInterleavedBuffer;
  count: number;
}

export interface MeshOptions {
  /** Start of the names of the files in `belt/`. */
  readonly name: string;
  /** Cells of the grid for each level of detail. */
  readonly levels: readonly number[];
  readonly shapes: number;
  /** Most asteroids that can be drawn. */
  readonly capacity: number;
  /** See `asteroidEdge` in quality.ts. */
  readonly edge: number;
  readonly store: TextureStore;
  /** Position of the star relative to the camera, and its color. */
  readonly star: UniformNode<'vec3', Vector3>;
  readonly starColor: UniformNode<'vec3', Vector3>;
  readonly lens: Lens;
  readonly pixelAngle: UniformNode<'float', number>;
  /** From createNoise. */
  readonly noise: Data3DTexture;
}

/**
 * Asteroids that are close enough to have a shape. There is one draw for each level of detail, with
 * any mixture of shapes, because all of them share their triangles.
 */
export class AsteroidMeshes {
  readonly group = new Group();
  private readonly options: MeshOptions;
  private readonly grid: Grid;
  private readonly levels: readonly Level[];
  private readonly nodes: MapNodes;
  private readonly material = new MeshBasicNodeMaterial();
  private maps: ShapeMaps;
  private state: 'empty' | 'loading' | 'ready' = 'empty';
  private disposed = false;
  /**
   * The first frame draws an asteroid without size in every level. The first draw reserves memory,
   * and on WebGL 2 it waits for the driver to translate the shader, which was a pause of 0.2 s.
   */
  private warm = false;

  constructor(options: MeshOptions) {
    this.options = options;
    const { shapes, capacity, store } = options;
    const grid = (this.grid = new Grid(options.levels));
    this.maps = emptyMaps(grid, shapes, store);
    this.nodes = createNodes(this.maps);
    this.createMaterial();
    this.levels = grid.levels.map((_, level) => {
      const source = addCopy(grid.geometry(level), ['position', 'fine', 'coarse']);
      const geometry = new InstancedBufferGeometry();
      geometry.setIndex(source.getIndex());
      for (const name of ['position', 'fine', 'coarse', 'copy']) {
        geometry.setAttribute(name, source.getAttribute(name));
      }
      const buffer = new InstancedInterleavedBuffer(new Float32Array(capacity * VALUES), VALUES);
      buffer.setUsage(DynamicDrawUsage);
      ['place', 'turn', 'form', 'look'].forEach((name, k) => {
        geometry.setAttribute(name, new InterleavedBufferAttribute(buffer, 4, 4 * k));
      });
      geometry.instanceCount = 0;
      const mesh = new Mesh(geometry, this.material);
      mesh.frustumCulled = false;
      this.group.add(mesh);
      return { mesh, buffer, count: 0 };
    });
  }

  get ready(): boolean {
    return this.state === 'ready';
  }

  /** Asteroids added since `begin`. */
  get count(): number {
    return this.levels.reduce((sum, { count }) => sum + count, 0);
  }

  /** Downloads the shapes, only once. Until they arrive, nothing is drawn. */
  load(): void {
    if (this.state !== 'empty') return;
    this.state = 'loading';
    const { name, shapes, store } = this.options;
    loadMaps(name, this.grid, shapes, store)
      .then((maps) => {
        if (this.disposed) {
          for (const map of Object.values(maps)) (map as ShapeMaps['normal']).dispose();
          return;
        }
        const old = this.maps;
        this.maps = maps;
        this.nodes.positions.value = maps.positions;
        this.nodes.normal.value = maps.normal;
        this.nodes.horizon.value = maps.horizon;
        for (const map of [old.positions, old.normal, old.horizon]) map.dispose();
        this.state = 'ready';
      })
      .catch((error: unknown) => {
        console.warn(`The shapes of ${name} could not be loaded`, error);
        setTimeout(() => (this.state = 'empty'), 10_000); // It tries again.
      });
  }

  begin(): void {
    for (const level of this.levels) level.count = 0;
  }

  /**
   * Adds an asteroid. `pixels` is its radius on the image. `turn` is the quaternion that takes its
   * axes to the ones of the simulation, at some place of an array. `form` has its proportions,
   * whose product is 1. `kind` is the index of its surface in `SURFACES`, and `heat`
   * goes from 0 to 1.
   */
  add(
    x: number,
    y: number,
    z: number,
    radius: number,
    pixels: number,
    turn: ArrayLike<number>,
    turnStart: number,
    form: Triple,
    shape: number,
    color: Triple,
    kind: number,
    heat = 0,
  ): void {
    const { level: index, morph } = this.grid.detail(pixels, this.options.edge);
    const level = this.levels[index];
    if (!level || level.count === this.options.capacity) return;
    const { array } = level.buffer;
    let at = level.count * VALUES;
    level.count += 1;
    array[at] = x;
    array[at + 1] = y;
    array[at + 2] = z;
    array[at + 3] = radius;
    at += 4;
    for (let k = 0; k < 4; k += 1) array[at + k] = turn[turnStart + k] ?? 0;
    at += 4;
    array[at] = form[0];
    array[at + 1] = form[1];
    array[at + 2] = form[2];
    array[at + 3] = morph;
    at += 4;
    array[at] = color[0];
    array[at + 1] = color[1];
    array[at + 2] = color[2];
    // The heat uses the part between one kind and the next one.
    array[at + 3] = shape + (kind + HEAT_START + HEAT_RANGE * heat) / KINDS;
  }

  finish(): void {
    for (const { mesh, buffer, count } of this.levels) {
      showCopy(mesh.geometry, this.options.lens.on.value === 1);
      // The buffer starts with zeros, which are an asteroid without size.
      const drawn = this.warm ? count : Math.max(count, 1);
      mesh.visible = drawn > 0;
      mesh.geometry.instanceCount = drawn;
      if (count === 0) continue;
      buffer.clearUpdateRanges();
      buffer.addUpdateRange(0, count * VALUES);
      buffer.needsUpdate = true;
    }
    this.warm = true;
  }

  dispose(): void {
    this.disposed = true;
    for (const { mesh } of this.levels) mesh.geometry.dispose();
    this.material.dispose();
    for (const map of [this.maps.positions, this.maps.normal, this.maps.horizon]) map.dispose();
  }

  private createMaterial(): void {
    const { material, nodes, options } = this;
    const { star, starColor, noise, lens, pixelAngle } = options;
    const place = attribute<'vec4'>('place', 'vec4');
    const turn = attribute<'vec4'>('turn', 'vec4');
    const form = attribute<'vec4'>('form', 'vec4');
    const look = attribute<'vec4'>('look', 'vec4');
    const layerOf = (value: typeof look.w) => (options.shapes > 1 ? value.toInt() : null);

    const point = shapePosition(
      nodes,
      layerOf(look.w),
      attribute<'vec2'>('fine', 'vec2'),
      attribute<'vec4'>('coarse', 'vec4'),
      form.w,
    );
    const shape = vec3(point.mul(form.xyz)).toVar();
    /** From the center to the vertex, and where its light goes. */
    const vToEye = varying(vec3(0), 'rockToEye');
    material.positionNode = Fn(() => {
      const offset = rotate(shape.mul(place.w), turn).toVar();
      const image = bendSmall(lens, pixelAngle, place.xyz, place.w, isCopy());
      // For an asteroid next to the camera, each point has its own direction.
      const straight = place.xyz.add(offset).negate();
      const eye = mix(straight, image.toEye.mul(place.xyz.length()).sub(offset), image.bent);
      vToEye.assign(rotateBack(eye, turn).div(place.w));
      return image.place.add(image.warpSolid(offset).mul(image.exists));
    })();
    // The colors are calculated along the axes of the asteroid, so the maps do not have to turn.
    const flat = varying(look);
    material.colorNode = Fn(() =>
      shadeSurface({
        maps: nodes,
        layer: layerOf(flat.w),
        place: varying(positionGeometry.xy),
        form: varying(form.xyz),
        toStar: varying(rotateBack(star.sub(place.xyz), turn)),
        toEye: vToEye,
        albedo: flat.rgb,
        // The proportions are different for each asteroid, so they are also its seed.
        seed: varying(fract(form.xyz.mul(vec3(71.3, 97.1, 53.7)))),
        kind: fract(flat.w).mul(KINDS).floor(),
        heat: fract(fract(flat.w).mul(KINDS)).sub(HEAT_START).div(HEAT_RANGE).clamp(0, 1),
        measured: options.shapes === 1,
        position: varying(shape),
        starColor,
        noise,
      }),
    )();
  }
}
