import {
  DataArrayTexture,
  DataTexture,
  FloatType,
  Mesh,
  NearestFilter,
  RGBAFormat,
  type Texture,
} from 'three/webgpu';
import type { TextureStore } from '../bodies/textures';
import type { Grid } from './grid';

/** Time that reading shapes can take in each frame, in milliseconds. */
const WORK_SLICE = 3;

/** The textures of some shapes with the same levels of detail. Each layer is a shape. */
export interface ShapeMaps {
  /** Every point of every level, see Grid. */
  readonly positions: Texture;
  /** Normal, and the visible part of the sky. */
  readonly normal: Texture;
  /** Two layers for each shape: height of the horizon in eight directions. */
  readonly horizon: Texture;
}

function positionTexture(values: Float32Array<ArrayBuffer>, grid: Grid, layers: number): Texture {
  const { width, height } = grid;
  const texture =
    layers > 1
      ? new DataArrayTexture(values, width, height, layers)
      : new DataTexture(values, width, height);
  texture.format = RGBAFormat;
  texture.type = FloatType;
  texture.minFilter = texture.magFilter = NearestFilter;
  texture.needsUpdate = true;
  return texture;
}

/** What a material needs before the real maps arrive. Nothing is drawn with them. */
export function emptyMaps(grid: Grid, layers: number, store: TextureStore): ShapeMaps {
  const { width, height } = grid;
  return {
    positions: positionTexture(new Float32Array(4 * width * height * layers), grid, layers),
    normal: store.flat(128, 128, 255, layers),
    horizon: store.flat(128, 128, 128, 2 * layers),
  };
}

/**
 * Loads the meshes and maps that `tools/assets/asteroids.py` and `measured_asteroids.py` made. The
 * code that reads them is only downloaded now.
 */
export async function loadMaps(
  name: string,
  grid: Grid,
  layers: number,
  store: TextureStore,
): Promise<ShapeMaps> {
  const [{ GLTFLoader }, { MeshoptDecoder }] = await Promise.all([
    import('three/addons/loaders/GLTFLoader.js'),
    import('three/addons/libs/meshopt_decoder.module.js'),
  ]);
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const [{ scene }, normal, horizon] = await Promise.all([
    loader.loadAsync(`./belt/${name}.glb`),
    store.load(`belt/${name}-normal`, true),
    store.load(`belt/${name}-horizon`, true),
  ]);
  const { width, height } = grid;
  const values = new Float32Array(4 * width * height * layers);
  const meshes: Mesh[] = [];
  scene.traverse((item) => {
    if (item instanceof Mesh) meshes.push(item as Mesh);
  });
  let start = performance.now();
  for (const item of meshes) {
    // All of them together would take longer than a frame, in the middle of a journey.
    if (performance.now() - start > WORK_SLICE) {
      await new Promise(requestAnimationFrame);
      start = performance.now();
    }
    const [layer = 0, level = 0] = item.name.split('-').slice(-2).map(Number);
    const { geometry } = item;
    const position = geometry.getAttribute('position');
    const place = geometry.getAttribute('uv');
    const cells = grid.levels[level] ?? 0;
    const first = (Number.isNaN(layer) ? 0 : layer) * width * height;
    for (let k = 0; k < position.count; k += 1) {
      const i = Math.round(place.getX(k) * cells);
      const [x, y] = grid.texel(level, i, Math.round(place.getY(k) * cells));
      const at = 4 * (first + y * width + x);
      values[at] = position.getX(k);
      values[at + 1] = position.getY(k);
      values[at + 2] = position.getZ(k);
    }
  }
  return { positions: positionTexture(values, grid, layers), normal, horizon };
}
