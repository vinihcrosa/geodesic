import type { Triple } from '../../sim/messages';

/** Values of each part of a stream for the graphics card, see `describeGas`. */
export const GAS_VALUES = 8;
/** Parts around each one whose places say how the gas is stretched there. */
export const NEIGHBORS = 6;

/** Brightness of the gas of a star at the moment when the tide tears it apart. */
const BRIGHTNESS = 2.4;
/**
 * The density falls a million times while the stream stretches. On screen the brightness and the
 * temperature follow a small power of it, or almost all of the stream would be black.
 */
const LIGHT_POWER = 0.33;
const HEAT_POWER = 0.24;
const COLDEST = 2100;
/** Most times that the gas is denser than in the star, for its light. */
const DENSEST = 6;
/** The gas next to the hole is hotter: this many times more at the horizon. */
const NEAR_HEAT = 1.6;
/** Width of a part, compared with the distance to its neighbors: they have to overlap. */
const SOFTNESS = 1.5;
/** Longest part, compared with its distance to the hole, so that the stream can be curved. */
const LONGEST = 0.12;
/** The same for its width: the few parts that are alone would be large balls. */
const WIDEST = 0.045;
/** Seconds in which a star that was drawn larger than it is takes the size of its gas. */
const SHRINKING = 0.9;
/** Thinnest part, in pixels, and how much light a thinner one loses. */
const THINNEST = 0.8;
const THIN_LOSS = 0.5;

/** For each part of a stream, its closest ones when the stream was seen first. */
export interface Neighborhood {
  /** `NEIGHBORS` numbers of parts for each one, or -1. */
  readonly around: Int32Array;
  /** Mean distance between neighbors in the star, compared with its radius. */
  readonly spacing: number;
}

/**
 * Finds the neighbors of each part. `numbers` has the number of each part in its stream, from 0 to
 * `count`, and `places` their places.
 */
export function findNeighbors(
  numbers: Int32Array,
  places: Float64Array,
  count: number,
): Neighborhood {
  const n = numbers.length;
  const around = new Int32Array(NEIGHBORS * count).fill(-1);
  const low = [Infinity, Infinity, Infinity];
  const high = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < 3 * n; i += 1) {
    const v = places[i] ?? 0;
    low[i % 3] = Math.min(low[i % 3] ?? 0, v);
    high[i % 3] = Math.max(high[i % 3] ?? 0, v);
  }
  const size = Math.max(...high.map((v, k) => v - (low[k] ?? 0)), 1e-30);
  // Cells with some parts each, so that only the closest cells have to be read.
  const cells = Math.max(Math.min(Math.floor(Math.cbrt(n / 3)), 24), 1);
  const cellOf = (i: number, k: number) =>
    Math.min(Math.floor((((places[3 * i + k] ?? 0) - (low[k] ?? 0)) / size) * cells), cells - 1);
  const grid: number[][] = Array.from({ length: cells ** 3 }, () => []);
  const read = (x: number, y: number, z: number) => grid[(x * cells + y) * cells + z] ?? [];
  for (let i = 0; i < n; i += 1) read(cellOf(i, 0), cellOf(i, 1), cellOf(i, 2)).push(i);

  const best = new Int32Array(NEIGHBORS);
  const nearest = new Float64Array(NEIGHBORS);
  for (let i = 0; i < n; i += 1) {
    const [cx, cy, cz] = [cellOf(i, 0), cellOf(i, 1), cellOf(i, 2)];
    let found = 0;
    for (let reach = 1; found < NEIGHBORS && reach <= cells; reach *= 2) {
      found = 0;
      nearest.fill(Infinity);
      for (let x = Math.max(cx - reach, 0); x <= Math.min(cx + reach, cells - 1); x += 1) {
        for (let y = Math.max(cy - reach, 0); y <= Math.min(cy + reach, cells - 1); y += 1) {
          for (let z = Math.max(cz - reach, 0); z <= Math.min(cz + reach, cells - 1); z += 1) {
            for (const j of read(x, y, z)) {
              if (j === i) continue;
              const dx = (places[3 * j] ?? 0) - (places[3 * i] ?? 0);
              const dy = (places[3 * j + 1] ?? 0) - (places[3 * i + 1] ?? 0);
              const dz = (places[3 * j + 2] ?? 0) - (places[3 * i + 2] ?? 0);
              const apart = dx * dx + dy * dy + dz * dz;
              if (apart >= (nearest[NEIGHBORS - 1] ?? 0)) continue;
              let at = NEIGHBORS - 1;
              while (at > 0 && (nearest[at - 1] ?? 0) > apart) {
                nearest[at] = nearest[at - 1] ?? 0;
                best[at] = best[at - 1] ?? 0;
                at -= 1;
              }
              nearest[at] = apart;
              best[at] = j;
              found += 1;
            }
          }
        }
      }
    }
    const own = NEIGHBORS * (numbers[i] ?? 0);
    for (let k = 0; k < Math.min(found, NEIGHBORS); k += 1) {
      around[own + k] = numbers[best[k] ?? 0] ?? -1;
    }
  }
  // Of a uniform ball. It has to be the one of the star, and the places can be of a later moment.
  return { around, spacing: 1.7 / Math.cbrt(count) };
}

export interface GasOptions {
  /** Places of the parts in AU, as x, y and z, and the number of each one in its stream. */
  readonly places: Float64Array;
  readonly numbers: Int32Array;
  readonly neighbors: Neighborhood;
  /** Everything is written relative to the camera, whose axes are these ones. */
  readonly camera: Triple;
  readonly right: Triple;
  readonly up: Triple;
  readonly pixelAngle: number;
  /** Parts, real radius, radius on screen and temperature of the body that was torn apart. */
  readonly count: number;
  readonly radius: number;
  readonly seen: number;
  readonly temperature: number;
  /** Seconds since then. */
  readonly age: number;
  /** Place and radius on screen of the body whose tide it was, or null when it does not exist. */
  readonly hole: { readonly place: Triple; readonly radius: number } | null;
}

/** Place of each part of a stream in the lists, or -1. */
let indices = new Int32Array(0);

/**
 * Turns the parts of a stream into ellipses of gas that together look like a continuous one.
 *
 * The neighbors of each part were around it in the star. Where they are now says how the gas between
 * them is stretched and squeezed, and the image of that ellipsoid is an ellipse. Distances to the
 * neighbors are measured along circles around the hole, because the stream is curved.
 *
 * For each part it writes its place relative to the camera and its brightness, and then half of the
 * ellipse as a vector on the image, its other half, and its temperature in thousands of kelvin.
 * Lengths are in AU. Returns the area on screen of all the parts together, in pixels.
 */
export function describeGas(options: GasOptions, target: Float32Array, at: number): number {
  const { places, numbers, neighbors, camera, right, up, pixelAngle, hole } = options;
  const { count, radius, seen, temperature, age } = options;
  const n = numbers.length;
  if (indices.length < count) indices = new Int32Array(count);
  indices.fill(-1);
  for (let i = 0; i < n; i += 1) indices[numbers[i] ?? 0] = i;

  const [rx, ry, rz] = right;
  const [ux, uy, uz] = up;
  const [hx, hy, hz] = hole?.place ?? [0, 0, 0];
  const spacing = neighbors.spacing * radius;
  /** Square of the half width of a part in the star, in the direction of any axis. */
  const full = (SOFTNESS * spacing) ** 2 / 3;
  const blur = 0.5 * Math.max(seen - radius, 0) * Math.exp(-age / SHRINKING);
  /** Parts that are drawn over each other in the middle of the star. */
  const layers = Math.cbrt(count) * SOFTNESS;
  let area = 0;
  for (let i = 0; i < n; i += 1) {
    const [px, py, pz] = [places[3 * i] ?? 0, places[3 * i + 1] ?? 0, places[3 * i + 2] ?? 0];
    const [ox, oy, oz] = [px - hx, py - hy, pz - hz];
    const near = hole ? Math.sqrt(ox * ox + oy * oy + oz * oz) : Infinity;
    // The distances to the neighbors on the image, as an ellipse.
    let [aa, ab, bb] = [0, 0, 0];
    let known = 0;
    const own = NEIGHBORS * (numbers[i] ?? 0);
    for (let k = own; k < own + NEIGHBORS; k += 1) {
      const j = indices[neighbors.around[k] ?? -1] ?? -1;
      if (j < 0) continue;
      let dx = (places[3 * j] ?? 0) - px;
      let dy = (places[3 * j + 1] ?? 0) - py;
      let dz = (places[3 * j + 2] ?? 0) - pz;
      if (hole) {
        const far = Math.sqrt((ox + dx) ** 2 + (oy + dy) ** 2 + (oz + dz) ** 2);
        const cosine = (ox * (ox + dx) + oy * (oy + dy) + oz * (oz + dz)) / (near * far);
        // The part around the hole keeps its direction and has the length of the arc.
        const sine = Math.sqrt(Math.max(1 - cosine * cosine, 1e-24));
        const arc = (near * Math.atan2(sine, cosine)) / (far * sine);
        const out = (far - near) / near - (arc * far * cosine) / near;
        dx = (ox + dx) * arc + ox * out;
        dy = (oy + dy) * arc + oy * out;
        dz = (oz + dz) * arc + oz * out;
      }
      const a = dx * rx + dy * ry + dz * rz;
      const b = dx * ux + dy * uy + dz * uz;
      aa += a * a;
      ab += a * b;
      bb += b * b;
      known += 1;
    }
    const x = px - camera[0];
    const y = py - camera[1];
    const z = pz - camera[2];
    const pixel = Math.sqrt(x * x + y * y + z * z) * pixelAngle;
    const scale = known > 0 ? SOFTNESS ** 2 / known : 0;
    const middle = 0.5 * (aa + bb) * scale;
    const apart = Math.sqrt((0.5 * (aa - bb) * scale) ** 2 + (ab * scale) ** 2);
    const least = 1e-4 * full;
    const long = Math.sqrt(Math.max(middle + apart, least));
    const wide = Math.sqrt(Math.max(middle - apart, least));

    // Alone, without its neighbors, a part is only a faint point.
    const density = known > 0 ? Math.min(full / (long * wide), DENSEST) : 1e-6;
    const thread = Math.sqrt(wide * wide + blur * blur);
    const drawn = Math.max(Math.min(thread, WIDEST * near), THINNEST * pixel);
    const stretched = Math.max(Math.min(Math.hypot(long, blur), LONGEST * near), drawn);
    const light =
      ((BRIGHTNESS * density ** LIGHT_POWER) / layers) * Math.min(thread / drawn, 1) ** THIN_LOSS;
    const heat = hole ? 1 + NEAR_HEAT * Math.min(hole.radius / near, 1) ** 1.5 : 1;
    const angle = 0.5 * Math.atan2(2 * ab, aa - bb);
    area += (Math.PI * stretched * drawn) / (pixel * pixel);

    const to = at + GAS_VALUES * i;
    target[to] = x;
    target[to + 1] = y;
    target[to + 2] = z;
    target[to + 3] = light;
    target[to + 4] = stretched * Math.cos(angle);
    target[to + 5] = stretched * Math.sin(angle);
    target[to + 6] = drawn;
    target[to + 7] = (Math.max(temperature * density ** HEAT_POWER, COLDEST) * heat) / 1000;
  }
  return area;
}
