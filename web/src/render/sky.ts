import {
  LinearMipmapLinearFilter,
  NoColorSpace,
  RepeatWrapping,
  TextureLoader,
  type Node,
  type Texture,
  type WebGPURenderer,
} from 'three/webgpu';
import {
  Fn,
  If,
  abs,
  asin,
  atan,
  dot,
  exp,
  float,
  floor,
  int,
  ivec2,
  max,
  mix,
  pow,
  select,
  smoothstep,
  texture,
  textureLoad,
  vec2,
  vec3,
} from 'three/tsl';
import { blackbody } from './blackbody';
import {
  FLUX_RANGE,
  GRIDS,
  LARGEST,
  TABLE_WIDTH,
  gridStart,
  temperatureRange,
  type StarCatalog,
} from './star-catalog';

/** Angle between the ecliptic and the Earth's equator at J2000. */
const OBLIQUITY = (23.4392911 * Math.PI) / 180;

/** Loads the map of the Milky Way. See CREDITS.md and tools/assets/milky_way.py. */
export async function loadMilkyWay(): Promise<Texture> {
  const map = await new TextureLoader().loadAsync('./textures/milky-way.webp');
  map.colorSpace = NoColorSpace; // The file stores cube roots of linear values.
  map.wrapS = RepeatWrapping;
  map.minFilter = LinearMipmapLinearFilter;
  map.anisotropy = 8;
  return map;
}

/**
 * The part of the sky covered by one pixel: an ellipse around `direction`. Gravity stretches it,
 * so its two axes are given separately. All vectors have length 1 and use the ecliptic frame.
 */
export interface SkyFootprint {
  readonly direction: Node<'vec3'>;
  readonly axisA: Node<'vec3'>;
  readonly axisB: Node<'vec3'>;
  /** Angular size along each axis, in radians. */
  readonly sizeA: Node<'float'>;
  readonly sizeB: Node<'float'>;
  /** Angle covered by a pixel without any deflection, in radians. */
  readonly pixelAngle: Node<'float'>;
}

function eclipticToEquatorial(v: Node<'vec3'>): Node<'vec3'> {
  const c = Math.cos(OBLIQUITY);
  const s = Math.sin(OBLIQUITY);
  return vec3(v.x, v.y.mul(c).sub(v.z.mul(s)), v.y.mul(s).add(v.z.mul(c)));
}

/** Smallest area averaged in the map, in radians: about one of its points. */
const MILKY_WAY_DETAIL = 0.0012;
/** Value of the map whose stored value is 1. */
const MILKY_WAY_WHITE = 0.25;
/** How fast the light of a star falls around its center, in pixels, and the sum of that light. */
const SHARPNESS = 1.4;
const PROFILE_AREA = Math.PI / SHARPNESS;

/**
 * Brightness of the points of light. They always cover the same number of pixels, so with a lower
 * resolution they are larger on the screen. This keeps their total light.
 */
export const pointLight = (renderer: WebGPURenderer): number =>
  (renderer.getPixelRatio() / window.devicePixelRatio) ** 2;

/** Diffuse light of the Milky Way, filtered over the footprint. */
export function milkyWay(map: Texture, sky: SkyFootprint): Node<'vec3'> {
  const d = eclipticToEquatorial(sky.direction).toVar();
  const a = eclipticToEquatorial(sky.axisA).mul(sky.sizeA.max(MILKY_WAY_DETAIL)).toVar();
  const b = eclipticToEquatorial(sky.axisB).mul(sky.sizeB.max(MILKY_WAY_DETAIL)).toVar();
  // Right ascension grows to the left, with 0 h at the center of the map.
  const uv = vec2(
    float(0.5).sub(atan(d.y, d.x).div(2 * Math.PI)),
    asin(d.z.clamp(-1, 1)).div(Math.PI).add(0.5),
  );
  // Exact derivatives: automatic ones would show a seam where the map wraps around.
  const flat = d.x.mul(d.x).add(d.y.mul(d.y)).max(1e-5).toVar();
  const gradient = (v: Node<'vec3'>): Node<'vec2'> =>
    vec2(
      d.x
        .mul(v.y)
        .sub(d.y.mul(v.x))
        .div(flat)
        .div(-2 * Math.PI),
      v.z.div(flat.sqrt()).div(Math.PI),
    ).clamp(-0.25, 0.25);
  const stored = texture(map, uv).grad(gradient(a), gradient(b)).rgb;
  return stored.mul(stored).mul(stored).mul(MILKY_WAY_WHITE);
}

/**
 * The real stars, as points. Each star is drawn with the size of a screen pixel,
 * whatever the stretching of the sky, and gravity changes its brightness. A grid whose cells become
 * smaller than a few pixels is replaced by its average light, so nothing flickers.
 */
export const stars = ({ texture: table, averages }: StarCatalog, sky: SkyFootprint): Node<'vec3'> =>
  Fn(() => {
    const total = vec3(0).toVar();
    const d = sky.direction;
    // The larger component selects the face of a cube, and the others the position on it.
    const size = abs(d).toVar();
    const isX = size.x.greaterThanEqual(max(size.y, size.z));
    const isY = size.y.greaterThanEqual(size.z);
    const local = select(isX, d.yzx, select(isY, d.zxy, d.xyz)).toVar();
    const face = select(isX, float(0), select(isY, float(2), float(4)))
      .add(select(local.z.greaterThan(0), float(0), float(1)))
      .toVar();
    const uv = local.xy.div(abs(local.z)).mul(0.5).add(0.5).toVar();
    // Light collected per pixel, compared with a sky without gravity.
    const area = sky.pixelAngle.mul(sky.pixelAngle);
    const amplification = area.div(sky.sizeA.mul(sky.sizeB)).min(60).toVar();
    const largest = max(sky.sizeA, sky.sizeB).toVar();
    const [low, high] = FLUX_RANGE;
    const [coldest, range] = temperatureRange;

    GRIDS.forEach((cells, grid) => {
      const cellSize = Math.PI / 2 / cells;
      const points = smoothstep(0.2, 0.1, largest.div(cellSize)).toVar();
      const average = area.mul((averages[grid] ?? 0) * PROFILE_AREA);
      total.addAssign(vec3(0.95, 0.97, 1).mul(average).mul(points.oneMinus()));

      const cell = floor(uv.mul(cells)).clamp(0, cells - 1);
      const index = face
        .mul(cells)
        .add(cell.y)
        .mul(cells)
        .add(cell.x)
        .add(gridStart(grid))
        .toInt()
        .toVar();
      const star = textureLoad(
        table,
        ivec2(index.mod(int(TABLE_WIDTH)), index.div(int(TABLE_WIDTH))),
      ).toVar();
      const offset = star.xyz.sub(d).toVar();
      const a = dot(offset, sky.axisA).div(sky.sizeA);
      const b = dot(offset, sky.axisB).div(sky.sizeB);
      const distance = a.mul(a).add(b.mul(b)).toVar();
      // The offset also has to be short, because the opposite point of the sky is on the same axis.
      const near = distance.lessThan(LARGEST ** 2 * 5).and(dot(star.xyz, d).greaterThan(0.5));
      If(near.and(points.greaterThan(0)), () => {
        const flux = exp(mix(float(low), float(high), star.w.fract())).toVar();
        // The same as in widthOf().
        const width = flux.mul(2).add(1).log().mul(0.33).add(1).min(LARGEST);
        const temperature = pow(float(range), floor(star.w).div(255)).mul(coldest);
        total.addAssign(
          blackbody(temperature)
            .xyz.mul(exp(distance.div(width.mul(width)).mul(-SHARPNESS)))
            .mul(flux)
            .mul(points)
            .mul(amplification),
        );
      });
    });
    return total;
  })();
