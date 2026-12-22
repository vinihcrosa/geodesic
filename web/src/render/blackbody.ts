import {
  ClampToEdgeWrapping,
  DataTexture,
  FloatType,
  NearestFilter,
  RGBAFormat,
} from 'three/webgpu';
import { exp, float, floor, mix, textureLoad, ivec2, vec4 } from 'three/tsl';
import type { Node } from 'three/webgpu';

/** Range covered by the table, in kelvin. The table is uniform in the logarithm of temperature. */
const MIN_TEMPERATURE = 800;
const MAX_TEMPERATURE = 60_000;
const SIZE = 256;

/** Temperature whose visible brightness is 1. */
const REFERENCE_TEMPERATURE = 5772;

function lobe(x: number, center: number, left: number, right: number): number {
  const t = (x - center) / (x < center ? left : right);
  return Math.exp(-0.5 * t * t);
}

/**
 * CIE 1931 color matching functions for a wavelength in nanometers, using the analytic fit of
 * Wyman, Sloan and Shirley, "Simple Analytic Approximations to the CIE XYZ Color Matching
 * Functions" (2013).
 */
function colorMatching(nm: number): [number, number, number] {
  return [
    1.056 * lobe(nm, 599.8, 37.9, 31.0) +
      0.362 * lobe(nm, 442.0, 16.0, 26.7) -
      0.065 * lobe(nm, 501.1, 20.4, 26.2),
    0.821 * lobe(nm, 568.8, 46.9, 40.5) + 0.286 * lobe(nm, 530.9, 16.3, 31.1),
    1.217 * lobe(nm, 437.0, 11.8, 36.0) + 0.681 * lobe(nm, 459.0, 26.0, 13.8),
  ];
}

/** Light of a black body in linear sRGB, in arbitrary but consistent units. */
export function blackbodyColor(temperature: number): [number, number, number] {
  let x = 0;
  let y = 0;
  let z = 0;
  for (let nm = 380; nm <= 780; nm += 5) {
    const radiance = (560 / nm) ** 5 / Math.expm1(1.438777e7 / (nm * temperature));
    const [cx, cy, cz] = colorMatching(nm);
    x += radiance * cx;
    y += radiance * cy;
    z += radiance * cz;
  }
  return [
    3.2406 * x - 1.5372 * y - 0.4986 * z,
    -0.9689 * x + 1.8758 * y + 0.0415 * z,
    0.0557 * x - 0.204 * y + 1.057 * z,
  ];
}

function luminance([r, g, b]: readonly [number, number, number]): number {
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

let table: DataTexture | null = null;

/** Each texel has a color with luminance 1, and the logarithm of the real luminance. */
function blackbodyTable(): DataTexture {
  if (table) return table;
  const reference = luminance(blackbodyColor(REFERENCE_TEMPERATURE));
  const data = new Float32Array(SIZE * 4);
  for (let i = 0; i < SIZE; i += 1) {
    const t = MIN_TEMPERATURE * (MAX_TEMPERATURE / MIN_TEMPERATURE) ** (i / (SIZE - 1));
    const color = blackbodyColor(t);
    const brightness = luminance(color);
    // Colors outside the range of the screen are limited to its edge.
    data.set(
      color.map((channel) => Math.max(channel / brightness, 0)),
      i * 4,
    );
    data[i * 4 + 3] = Math.log(brightness / reference);
  }
  table = new DataTexture(data, SIZE, 1, RGBAFormat, FloatType);
  table.wrapS = ClampToEdgeWrapping;
  table.minFilter = table.magFilter = NearestFilter;
  table.needsUpdate = true;
  return table;
}

/**
 * Color (xyz, with luminance 1) and visible brightness (w, relative to the Sun's surface) of a
 * black body at the given temperature in kelvin.
 */
export function blackbody(temperature: Node<'float'>): Node<'vec4'> {
  const position = temperature
    .div(MIN_TEMPERATURE)
    .log()
    .div(Math.log(MAX_TEMPERATURE / MIN_TEMPERATURE))
    .clamp(0, 1)
    .mul(SIZE - 1)
    .toVar();
  const low = floor(position).min(SIZE - 2);
  const source = blackbodyTable();
  const a = textureLoad(source, ivec2(low.toInt(), 0));
  const b = textureLoad(source, ivec2(low.toInt().add(1), 0));
  const value = mix(a, b, position.sub(low)).toVar();
  return vec4(value.xyz, exp(value.w).mul(float(1)));
}
