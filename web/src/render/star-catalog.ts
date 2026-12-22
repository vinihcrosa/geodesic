import { DataTexture, FloatType, NearestFilter, RGBAFormat } from 'three/webgpu';
import type { Triple } from '../sim/messages';

/** Range of the values in the file, as in tools/assets/stars.py. */
const MAGNITUDE_STEP = 1 / 24;
const FAINTEST_BYTE = -2;
const COLDEST = 2000;
const TEMPERATURE_RANGE = 20;

export interface CatalogStar {
  /** Direction in the ecliptic frame of the simulation. */
  readonly direction: Triple;
  /** Brightness seen from the Earth. A difference of 5 is a factor of 100, and lower is brighter. */
  readonly magnitude: number;
  /** In kelvin. */
  readonly temperature: number;
}

/** Reads the file, which has the stars from the brightest to the faintest. */
export function decodeStars(file: ArrayBuffer): CatalogStar[] {
  const count = Math.floor(file.byteLength / 6);
  const angles = new Uint16Array(file, 0, 2 * count);
  const bytes = new Uint8Array(file, 4 * count, 2 * count);
  return Array.from({ length: count }, (_, i) => {
    const longitude = ((angles[i] ?? 0) / 65536) * 2 * Math.PI;
    const latitude = ((angles[count + i] ?? 0) / 65535 - 0.5) * Math.PI;
    const flat = Math.cos(latitude);
    return {
      direction: [flat * Math.cos(longitude), flat * Math.sin(longitude), Math.sin(latitude)],
      magnitude: (bytes[i] ?? 0) * MAGNITUDE_STEP + FAINTEST_BYTE,
      temperature: COLDEST * TEMPERATURE_RANGE ** ((bytes[count + i] ?? 0) / 255),
    };
  });
}

/**
 * Divisions along each edge of a cube around the camera. A cell has one star at most, so a shader
 * finds the stars next to any direction by reading one cell of each grid. This also works when
 * gravity bends the light and neighbor pixels look at very different places.
 */
export const GRIDS = [11, 29, 59, 97, 151, 211] as const;
/** Angle that the light of a faint star covers in the widest view, in radians. */
const REACH = 0.0012;
/** Brightness on screen of a star of magnitude 0, and of the brightest one of the table. */
const ZERO_FLUX = 30;
/** Logarithm of the flux at the ends of the scale in the table. */
export const FLUX_RANGE = [Math.log(0.001), Math.log(1000)] as const;
export const TABLE_WIDTH = 1024;

/** Real differences of brightness, a little smaller: the eye compresses them, and the page has less range. */
export const fluxOf = (magnitude: number) => ZERO_FLUX * 10 ** (-0.4 * 0.95 * magnitude);

/** Face of the cube in a direction, from 0 to 5, and place on the face, from 0 to 1. */
export function faceOf([x, y, z]: Triple): [number, number, number] {
  const [ax, ay, az] = [Math.abs(x), Math.abs(y), Math.abs(z)];
  const [face, u, v, w] =
    ax >= Math.max(ay, az) ? [0, y, z, x] : ay >= az ? [2, z, x, y] : [4, x, y, z];
  return [face + (w > 0 ? 0 : 1), (u / Math.abs(w)) * 0.5 + 0.5, (v / Math.abs(w)) * 0.5 + 0.5];
}

/** Size on screen of a star, compared with a faint one: bright stars are larger, as in a photograph. */
export const LARGEST = 2.6;
export const widthOf = (flux: number) => Math.min(1 + 0.33 * Math.log(1 + 2 * flux), LARGEST);

/** Cell of a grid in a direction. */
export function cellOf(direction: Triple, grid: number): number {
  const cells = GRIDS[grid] ?? 0;
  const [face, u, v] = faceOf(direction);
  const [x, y] = [u, v].map((t) => Math.min(Math.floor(t * cells), cells - 1)) as [number, number];
  return (face * cells + y) * cells + x;
}

/** First cell of each grid in the table. */
export const gridStart = (grid: number) =>
  GRIDS.slice(0, grid).reduce((sum, cells) => sum + 6 * cells * cells, 0);

export interface StarTable {
  /** For each cell, the direction of its star, and its temperature and flux, or zeros. */
  readonly data: Float32Array<ArrayBuffer>;
  readonly height: number;
  /** Sum of the flux of the stars of each grid. */
  readonly totals: readonly number[];
  /** Stars that did not have a free cell. */
  readonly missing: readonly CatalogStar[];
}

/** A direction and the corners of a square around it. */
function around([x, y, z]: Triple, half: number): Triple[] {
  // Two directions at right angles to the first one, from the axis that is farthest from it.
  const flat = Math.hypot(x, y);
  const [a, b]: [Triple, Triple] =
    flat > 0.1
      ? [
          [-y / flat, x / flat, 0],
          [(-x * z) / flat, (-y * z) / flat, flat],
        ]
      : [
          [1, 0, -x],
          [0, 1, -y],
        ];
  return [
    [0, 0],
    [-half, -half],
    [half, -half],
    [-half, half],
    [half, half],
  ].map(([p = 0, q = 0]) => [
    x + p * a[0] + q * b[0],
    y + p * a[1] + q * b[1],
    z + p * a[2] + q * b[2],
  ]);
}

export function buildStarTable(stars: readonly CatalogStar[]): StarTable {
  const height = Math.ceil(gridStart(GRIDS.length) / TABLE_WIDTH);
  const data = new Float32Array(4 * TABLE_WIDTH * height);
  const starts = GRIDS.map((_, grid) => gridStart(grid));
  const totals = GRIDS.map(() => 0);
  const missing: CatalogStar[] = [];
  const [low, high] = FLUX_RANGE;
  for (const star of stars) {
    const flux = fluxOf(star.magnitude);
    // The light of a star can cross the edges of its cell, and even the ones of the cube.
    const corners = around(star.direction, REACH * widthOf(flux));
    let places: number[] = [];
    // The brightest stars come first, so they get the largest cells.
    let grid = 0;
    for (; grid < GRIDS.length; grid += 1) {
      const start = starts[grid] ?? 0;
      places = corners.map((corner) => 4 * (start + cellOf(corner, grid)));
      if (places.every((at) => data[at + 3] === 0)) break;
    }
    if (grid === GRIDS.length) {
      missing.push(star);
      continue;
    }
    const warmth = Math.round(
      (Math.log(star.temperature / COLDEST) / Math.log(TEMPERATURE_RANGE)) * 255,
    );
    const strength = Math.min(Math.max((Math.log(flux) - low) / (high - low), 0.001), 0.999);
    for (const at of places) data.set([...star.direction, warmth + strength], at);
    totals[grid] = (totals[grid] ?? 0) + flux;
  }
  return { data, height, totals, missing };
}

export const temperatureRange = [COLDEST, TEMPERATURE_RANGE] as const;

/** The stars as a texture, and the mean brightness of each grid over the whole sky. */
export interface StarCatalog {
  readonly texture: DataTexture;
  readonly averages: readonly number[];
}

let catalog: Promise<StarCatalog> | null = null;

/** Loads the real stars up to magnitude 8.5. See CREDITS.md and tools/assets/stars.py. */
export function loadStars(): Promise<StarCatalog> {
  catalog ??= (async () => {
    const response = await fetch('./textures/stars.bin');
    if (!response.ok) throw new Error('The stars could not be loaded');
    const { data, height, totals } = buildStarTable(decodeStars(await response.arrayBuffer()));
    const texture = new DataTexture(data, TABLE_WIDTH, height, RGBAFormat, FloatType);
    texture.minFilter = texture.magFilter = NearestFilter;
    texture.needsUpdate = true;
    return { texture, averages: totals.map((total) => total / (4 * Math.PI)) };
  })();
  catalog.catch(() => (catalog = null));
  return catalog;
}
