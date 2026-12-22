import {
  LinearMipmapLinearFilter,
  NoColorSpace,
  RepeatWrapping,
  TextureLoader,
  type Node,
  type Texture,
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
  max,
  mix,
  pow,
  select,
  sign,
  smoothstep,
  texture,
  uint,
  vec2,
  vec3,
} from 'three/tsl';
import { blackbody } from './blackbody';

/** Angle between the ecliptic and the Earth's equator at J2000. */
const OBLIQUITY = (23.4392911 * Math.PI) / 180;

/** Loads the map of the Milky Way. See CREDITS.md and tools/assets/milky_way.py. */
export async function loadMilkyWay(): Promise<Texture> {
  const map = await new TextureLoader().loadAsync('./textures/milky-way.webp');
  map.colorSpace = NoColorSpace; // The file stores square roots of linear values.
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

/** Smallest area averaged in the map, in radians. Finer details are mostly noise. */
const MILKY_WAY_DETAIL = 0.0045;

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
  // The map has a uniform background glow, which would make the sky look gray.
  return max(stored.mul(stored).sub(0.007), 0);
}

interface StarLayer {
  /** Cells along each edge of a cube face. Each cell has at most one star. */
  readonly cells: number;
  /** Flux of the faintest star of the layer. */
  readonly flux: number;
  /** Fraction of cells with a star, far from the Milky Way. */
  readonly density: number;
  readonly seed: number;
}

const STAR_LAYERS: readonly StarLayer[] = [
  { cells: 9, flux: 1.6, density: 0.5, seed: 11 },
  { cells: 23, flux: 0.32, density: 0.6, seed: 23 },
  { cells: 57, flux: 0.075, density: 0.6, seed: 37 },
  { cells: 128, flux: 0.022, density: 0.5, seed: 53 },
];

/** Next pseudo-random value, from the PCG family (O'Neill, 2014). */
function nextRandom(state: Node<'uint'>): Node<'uint'> {
  const s = state.mul(uint(747796405)).add(uint(2891336453)).toVar();
  const word = s
    .shiftRight(s.shiftRight(uint(28)).add(uint(4)))
    .bitXor(s)
    .mul(uint(277803737))
    .toVar();
  return word.shiftRight(uint(22)).bitXor(word).toVar();
}

const toUnit = (value: Node<'uint'>): Node<'float'> => value.toFloat().mul(2 ** -32);

/**
 * Stars as points. Each star is drawn with the size of a screen pixel, whatever the stretching of
 * the sky, and gravity changes its brightness. A layer whose cells become smaller than a few
 * pixels is replaced by its average light, so nothing flickers.
 *
 * Stars are random. Their density follows the Milky Way. Phase 2 introduces a real catalog.
 */
export const stars = (sky: SkyFootprint, milkyWayLight: Node<'float'>): Node<'vec3'> =>
  Fn(() => {
    const total = vec3(0).toVar();
    const d = sky.direction;
    // The larger component selects the face of a cube, and the others the position on it.
    const size = abs(d).toVar();
    const isX = size.x.greaterThanEqual(max(size.y, size.z));
    const isY = size.y.greaterThanEqual(size.z);
    const local = select(isX, d.yzx, select(isY, d.zxy, d.xyz)).toVar();
    const face = select(isX, float(0), select(isY, float(2), float(4))).add(
      select(local.z.greaterThan(0), float(0), float(1)),
    );
    const uv = local.xy.div(abs(local.z)).mul(0.5).add(0.5).toVar();
    const crowding = smoothstep(0, 0.35, milkyWayLight).mul(2.2).add(0.45).toVar();
    // Light collected per pixel, compared with a sky without gravity.
    const area = sky.pixelAngle.mul(sky.pixelAngle);
    const amplification = area.div(sky.sizeA.mul(sky.sizeB)).toVar();
    const largest = max(sky.sizeA, sky.sizeB).toVar();

    for (const layer of STAR_LAYERS) {
      const cellSize = Math.PI / 2 / layer.cells;
      const density = crowding.mul(layer.density).min(1);
      const points = smoothstep(0.12, 0.05, largest.div(cellSize)).toVar();
      // Mean of the flux distribution below, spread over the solid angle of a cell.
      const average = density.mul(area).mul((layer.flux * 2.27 * 1.96) / (cellSize * cellSize));
      total.addAssign(vec3(0.95, 0.97, 1).mul(average).mul(points.oneMinus()));

      If(points.greaterThan(0), () => {
        const scaled = uv.mul(layer.cells);
        const cell = floor(scaled)
          .clamp(0, layer.cells - 1)
          .toVar();
        const id = cell.x.add(cell.y.mul(layer.cells)).add(face.mul(layer.cells * layer.cells));
        const r0 = nextRandom(id.toUint().add(uint(layer.seed * 1_000_003))).toVar();
        const r1 = nextRandom(r0);
        const r2 = nextRandom(r1);
        const r3 = nextRandom(r2);
        const r4 = nextRandom(r3);
        // Stars stay away from the edges of the cell, so each pixel needs a single cell.
        const position = cell
          .add(vec2(toUnit(r0), toUnit(r1)).mul(0.76).add(0.12))
          .div(layer.cells)
          .mul(2)
          .sub(1);
        const p = vec3(position, 1).normalize();
        const q = vec3(p.xy, p.z.mul(sign(local.z)));
        const star = select(isX, q.zxy, select(isY, q.yzx, q));
        const offset = star.sub(d).toVar();
        const a = dot(offset, sky.axisA).div(sky.sizeA);
        const b = dot(offset, sky.axisB).div(sky.sizeB);
        const profile = exp(a.mul(a).add(b.mul(b)).mul(-1.6));
        // Faint stars are much more common than bright ones.
        const flux = pow(toUnit(r2).mul(0.985).add(0.015), -0.67).mul(layer.flux);
        const temperature = mix(3000, 13000, pow(toUnit(r3), 2.2));
        const visible = select(toUnit(r4).lessThan(density), 1, 0);
        total.addAssign(
          blackbody(temperature)
            .xyz.mul(profile)
            .mul(flux)
            .mul(points)
            .mul(visible)
            .mul(amplification.min(60)),
        );
      });
    }
    return total;
  })();
