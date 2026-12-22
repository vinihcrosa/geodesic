/**
 * Black hole shader: light deflection and up to two crossings of the disk, at constant cost for
 * each pixel, from precomputed tables.
 *
 * Adapted to the Three.js shading language (TSL) from black_hole/functions.glsl and
 * black_hole/model.glsl of https://github.com/ebruneton/black_hole_shader, which explain the
 * method and its notation. Changes: a camera at rest, exact interpolation of the tables, a new
 * disk texture, and the footprint of each pixel in the sky obtained from the tables.
 *
 * Copyright (c) 2020 Eric Bruneton
 * All rights reserved.
 *
 * Redistribution and use in source and binary forms, with or without
 * modification, are permitted provided that the following conditions
 * are met:
 * 1. Redistributions of source code must retain the above copyright
 *    notice, this list of conditions and the following disclaimer.
 * 2. Redistributions in binary form must reproduce the above copyright
 *    notice, this list of conditions and the following disclaimer in the
 *    documentation and/or other materials provided with the distribution.
 * 3. Neither the name of the copyright holders nor the names of its
 *    contributors may be used to endorse or promote products derived from
 *    this software without specific prior written permission.
 *
 * THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS"
 * AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE
 * IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE
 * ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT OWNER OR CONTRIBUTORS BE
 * LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR
 * CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF
 * SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS
 * INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN
 * CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE)
 * ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF
 * THE POSSIBILITY OF SUCH DAMAGE.
 */
import {
  DataTexture,
  FloatType,
  NearestFilter,
  RGFormat,
  type Node,
  type Texture,
} from 'three/webgpu';
import {
  If,
  Loop,
  abs,
  acos,
  asin,
  atan,
  cos,
  cross,
  dot,
  float,
  floor,
  fract,
  ivec2,
  log,
  max,
  min,
  mix,
  mod,
  normalize,
  pow,
  select,
  sign,
  sin,
  smoothstep,
  sqrt,
  texture,
  textureLoad,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import { blackbody } from '../blackbody';
import type { SkyFootprint } from '../sky';
import { CRITICAL_E_SQUARED } from './geodesic';
import {
  DEFLECTION_HEIGHT,
  DEFLECTION_WIDTH,
  INVERSE_RADIUS_HEIGHT,
  INVERSE_RADIUS_WIDTH,
  computeLightTables,
} from './tables';

type Float = Node<'float'>;
type Vec2 = Node<'vec2'>;
type Vec3 = Node<'vec3'>;
type Vec4 = Node<'vec4'>;

const PI = Math.PI;

/** Innermost stable circular orbit, and the outer edge of the disk, in Schwarzschild radii. */
export const DISK_INNER_RADIUS = 3;
export const DISK_OUTER_RADIUS = 13;

export interface LightTextures {
  readonly deflection: Texture;
  readonly inverseRadius: Texture;
}

function createTable(data: Float32Array<ArrayBuffer>, width: number, height: number): Texture {
  const table = new DataTexture(data, width, height, RGFormat, FloatType);
  table.minFilter = table.magFilter = NearestFilter;
  table.needsUpdate = true;
  return table;
}

export function createLightTextures(): LightTextures {
  const tables = computeLightTables();
  return {
    deflection: createTable(tables.deflection, DEFLECTION_WIDTH, DEFLECTION_HEIGHT),
    inverseRadius: createTable(tables.inverseRadius, INVERSE_RADIUS_WIDTH, INVERSE_RADIUS_HEIGHT),
  };
}

/**
 * Bilinear interpolation with full precision. Texture units interpolate with only 256 steps
 * between texels, which would be visible, and not every device can filter 32-bit values.
 */
function lookup(table: Texture, u: Float, v: Float, width: number, height: number): Vec2 {
  const x = u
    .clamp(0, 1)
    .mul(width - 1)
    .toVar();
  const y = v
    .clamp(0, 1)
    .mul(height - 1)
    .toVar();
  const x0 = floor(x)
    .min(width - 2)
    .toVar();
  const y0 = floor(y)
    .min(height - 2)
    .toVar();
  const load = (i: number, j: number) =>
    textureLoad(table, ivec2(x0.add(i).toInt(), y0.add(j).toInt())).xy;
  const fx = x.sub(x0).toVar();
  const fy = y.sub(y0).toVar();
  return mix(mix(load(0, 0), load(1, 0), fx), mix(load(0, 1), load(1, 1), fx), fy).toVar();
}

// ------------------------------------------------------------------- tables

/** Time that light takes to fall straight. See `PathState` in geodesic.ts. */
function straightTime(u: Float): Float {
  const r = float(1).div(u.max(1e-4)).toVar();
  return r.add(log(r.sub(1).max(1e-4)));
}

function deflectionU(eSquared: Float): Float {
  const captured = eSquared.greaterThan(CRITICAL_E_SQUARED);
  const ratio = select(
    captured,
    float(CRITICAL_E_SQUARED).div(eSquared),
    eSquared.div(CRITICAL_E_SQUARED),
  );
  const x = sqrt(log(ratio.oneMinus().max(1e-30)).negate().max(0).div(50));
  return select(captured, x.add(0.5), float(0.5).sub(x));
}

function closestApproach(eSquared: Float): Float {
  const x = eSquared
    .mul(2 / CRITICAL_E_SQUARED)
    .sub(1)
    .clamp(-1, 1);
  return sin(asin(x).div(3))
    .mul(2 / 3)
    .add(1 / 3);
}

function deflectionV(eSquared: Float, u: Float): Float {
  const x = u.sub(2 / 3);
  const root = sqrt(abs(x)).mul(sign(x));
  const captured = root.add(Math.sqrt(2 / 3)).div(Math.sqrt(2 / 3) + Math.sqrt(1 / 3));
  const escaping = sqrt(u.div(closestApproach(eSquared)).oneMinus().max(0)).oneMinus();
  return select(eSquared.greaterThan(CRITICAL_E_SQUARED), captured, escaping);
}

function lookupDeflection(tables: LightTextures, eSquared: Float, u: Float) {
  const column = deflectionU(eSquared).toVar();
  const at = (row: Float) =>
    lookup(tables.deflection, column, row, DEFLECTION_WIDTH, DEFLECTION_HEIGHT);
  return { here: at(deflectionV(eSquared, u)), apsis: at(float(1)) };
}

function lookupInverseRadius(tables: LightTextures, eSquared: Float, phi: Float): Vec2 {
  const lastAngle = eSquared.add(1).div(
    eSquared
      .mul(sqrt(eSquared))
      .mul(2)
      .add(1 / 3),
  );
  return lookup(
    tables.inverseRadius,
    float(1).div(eSquared.mul(6).add(1)),
    phi.div(lastAngle),
    INVERSE_RADIUS_WIDTH,
    INVERSE_RADIUS_HEIGHT,
  );
}

// --------------------------------------------------------------------- rays

/** One crossing of the plane of the disk. */
interface Crossing {
  /** Inverse radius, or -1 without a crossing. */
  readonly u: Float;
  /** Angle around the black hole, from the direction of the camera. */
  readonly phi: Float;
  /** Delay between the emission of the light and its arrival. */
  readonly delay: Float;
  /** Fraction of the pixel covered by the disk. */
  readonly coverage: Float;
  /** Change of the inverse radius across a pixel, in the plane of the ray and around it. */
  readonly radialChange: Float;
  readonly tangentialChange: Float;
}

/** Part of the interval of width `fw` around `x` that lies between two edges. */
function filteredPulse(low: number, high: number, x: Float, fw: Float): Float {
  const width = max(fw, 1e-6);
  const start = x.sub(width.mul(0.5));
  return max(min(start.add(width), high).sub(max(start, low)).div(width), 0);
}

/** Deflection of a ray that starts at inverse radius `u`, or -1 if it is captured. */
function rayDeflection(
  tables: LightTextures,
  u: Float,
  slope: Float,
  eSquared: Float,
): { deflection: Float; here: Vec2; apsis: Vec2 } {
  const { here, apsis } = lookupDeflection(tables, eSquared, u);
  const inside = eSquared.lessThan(CRITICAL_E_SQUARED);
  const inward = select(inside, apsis.x.mul(2).sub(here.x), -1);
  const outward = select(inside.and(u.greaterThan(2 / 3)), -1, here.x);
  const deflection = select(slope.greaterThan(0), inward, outward).toVar();
  return { deflection, here, apsis };
}

/** A ray that starts at the camera. */
interface Ray {
  readonly slope: Float;
  readonly eSquared: Float;
  /** Angle from the direction away from the black hole, in the coordinates of the model. */
  readonly delta: Float;
}

interface RayTrace {
  /** Deflection of the ray and of its neighbor, or -1 when captured. */
  readonly deflection: Float;
  readonly neighborDeflection: Float;
  /** Change of the angle travelled around the black hole across a pixel. */
  readonly turnChange: Float;
  readonly first: Crossing;
  readonly second: Crossing;
}

/**
 * Follows a ray until the sky and the plane of the disk, which is at the angle `alpha`.
 *
 * `neighbor` is a ray one pixel away in the same plane, and `alphaChange` is the change of `alpha`
 * between pixels in the other direction. They give the exact area covered by a pixel. Automatic
 * derivatives fail where the two crossings exchange places, and would leave visible seams.
 */
function traceRay(
  tables: LightTextures,
  u: Float,
  ray: Ray,
  neighbor: Ray,
  alpha: Float,
  alphaChange: Float,
): RayTrace {
  const { slope, eSquared, delta } = ray;
  const { deflection, here, apsis } = rayDeflection(tables, u, slope, eSquared);
  const other = rayDeflection(tables, u, neighbor.slope, neighbor.eSquared);
  const inside = eSquared.lessThan(CRITICAL_E_SQUARED);
  const possible = inside.and(u.greaterThan(2 / 3)).not();
  const approaching = slope.greaterThan(0);
  const s = select(approaching, 1, -1).toVar();
  const apsisAngle = apsis.x.add(PI / 2).toVar();
  const start = (deflected: Float, angle: Float) =>
    deflected.add(select(approaching, angle.negate().add(PI), angle));

  const phi = start(here.x, delta).add(s.mul(alpha)).toVar();
  const phiChange = start(other.here.x, neighbor.delta).sub(start(here.x, delta)).toVar();
  const phi0 = mod(phi, PI).toVar();
  const hit0 = lookupInverseRadius(tables, eSquared, phi0);
  const near0 = lookupInverseRadius(tables, neighbor.eSquared, phi0.add(phiChange).max(0));
  const side = s.mul(hit0.x.sub(u)).toVar();
  const valid0 = possible
    .and(phi0.lessThan(apsisAngle))
    .and(side.greaterThan(1e-3).or(side.greaterThan(-1e-3).and(alpha.lessThan(delta))));
  const u0 = select(valid0, hit0.x, -1).toVar();

  const mirrored = apsisAngle.mul(2).sub(phi).toVar();
  const mirroredChange = other.apsis.x.sub(apsis.x).mul(2).sub(phiChange).toVar();
  const phi1 = mod(mirrored, PI).toVar();
  const hit1 = lookupInverseRadius(tables, eSquared, phi1);
  const near1 = lookupInverseRadius(tables, neighbor.eSquared, phi1.add(mirroredChange).max(0));
  const valid1 = possible.and(inside).and(approaching).and(phi1.lessThan(apsisAngle));
  const u1 = select(valid1, hit1.x, -1).toVar();

  // Beside the critical ray, a pixel covers whole turns around the black hole, so the difference
  // between two rays is random. The second term makes such pixels show the average of the disk.
  const spread = (change: Float, turned: Float) =>
    abs(change).add(turned.mul(turned).mul(0.3)).toVar();
  const radial0 = spread(near0.x.sub(hit0.x), phiChange);
  const radial1 = spread(near1.x.sub(hit1.x), mirroredChange);
  /** Change of the inverse radius with the angle around the black hole. */
  const rate = (value: Float) =>
    sqrt(eSquared.sub(value.mul(value).mul(value.oneMinus())).max(0)).mul(s);
  const tangential0 = rate(hit0.x).mul(alphaChange).toVar();
  const tangential1 = rate(hit1.x).mul(alphaChange).negate().toVar();

  const time = (stored: Float, at: Float) => stored.sub(straightTime(at));
  const low = 1 / DISK_OUTER_RADIUS;
  const high = 1 / DISK_INNER_RADIUS;
  const coverage0 = filteredPulse(low, high, u0, radial0.add(abs(tangential0))).toVar();
  const coverage1 = filteredPulse(low, high, u1, radial1.add(abs(tangential1))).toVar();
  return {
    deflection,
    neighborDeflection: other.deflection,
    turnChange: abs(mirroredChange).toVar(),
    first: {
      u: u0,
      phi: alpha.add(phi).sub(phi0).toVar(),
      delay: s.mul(time(hit0.y, hit0.x).sub(time(here.y, u))).toVar(),
      coverage: coverage0,
      radialChange: radial0,
      tangentialChange: tangential0,
    },
    second: {
      u: u1,
      phi: alpha.add(mirrored).sub(phi1).toVar(),
      delay: time(apsis.y, closestApproach(eSquared))
        .mul(2)
        .sub(time(hit1.y, hit1.x))
        .sub(time(here.y, u))
        .toVar(),
      coverage: coverage1,
      radialChange: radial1,
      tangentialChange: tangential1,
    },
  };
}

// --------------------------------------------------------------------- disk

/** Turn between pixels, in radians, above which a pixel is divided, and the number of parts. */
const RING_THRESHOLD = 0.15;
const RING_SAMPLES = 10;

export interface DiskSettings {
  /** Highest temperature of the disk, in kelvin. */
  readonly temperature: Float;
  readonly brightness: Float;
  /** 1 to include the Doppler effect and gravitational shift in the image, 0 to ignore them. */
  readonly relativity: Float;
  /** Time in units of the light-crossing time of one Schwarzschild radius. */
  readonly time: Float;
  readonly noise: Texture;
}

/** Radius where a thin disk is hottest, from its temperature profile. */
const HOTTEST_RADIUS = 49 / 12;
const profileAt = (r: number) => ((1 - Math.sqrt(3 / r)) / r ** 3) ** 0.25;

/** Life of the patterns of the disk, in the same unit as the time. */
const PATTERN_LIFE = 70;

/**
 * Density of the gas. The disk turns faster near the center, which would stretch any fixed
 * pattern forever. Two patterns with limited life replace each other instead.
 */
function diskDensity(settings: DiskSettings, p: Vec2, dx: Vec2, dy: Vec2, time: Float): Float {
  const r = p.length().toVar();
  const phi = atan(p.y, p.x).toVar();
  const speed = sqrt(float(0.5).div(r.mul(r).mul(r))).toVar();
  // Exact derivatives, without the jump of the angle.
  const polar = (d: Vec2) =>
    vec2(p.x.mul(d.x).add(p.y.mul(d.y)).div(r), p.x.mul(d.y).sub(p.y.mul(d.x)).div(r.mul(r)));
  const polarX = polar(dx).toVar();
  const polarY = polar(dy).toVar();
  const layers = [0, 0.5].map((offset) => {
    const cycle = time.div(PATTERN_LIFE).add(offset).toVar();
    const phase = fract(cycle).toVar();
    // Always positive: gas trails behind the faster inner orbits.
    const age = phase.add(0.15).mul(PATTERN_LIFE).toVar();
    const shift = floor(cycle).mul(0.379).add(offset);
    const angle = phi.sub(speed.mul(age)).sub(time.mul(0.02));
    const shear = speed.mul(1.5).div(r).mul(age);
    const sample = (turns: number, rings: number, channel: 'x' | 'y') => {
      const uv = vec2(angle.mul(turns / (2 * PI)).add(shift), r.mul(rings).add(shift.mul(1.7)));
      const gradient = (d: Vec2) =>
        vec2(d.y.add(shear.mul(d.x)).mul(turns / (2 * PI)), d.x.mul(rings));
      return texture(settings.noise, uv).grad(gradient(polarX), gradient(polarY))[channel];
    };
    // Long filaments, and finer ones on top.
    const value = sample(2, 0.1, 'x')
      .mul(0.6)
      .add(sample(5, 0.27, 'y').mul(0.4));
    return { value, weight: phase.mul(2).sub(1).abs().oneMinus() };
  });
  const [a, b] = layers as [(typeof layers)[0], (typeof layers)[0]];
  const wa = a.weight.toVar();
  const wb = b.weight.toVar();
  // Averaging two patterns lowers contrast. This normalization keeps it constant.
  const mixed = a.value.sub(0.5).mul(wa).add(b.value.sub(0.5).mul(wb));
  return mixed.div(sqrt(wa.mul(wa).add(wb.mul(wb)))).add(0.5);
}

/** Light and opacity of the disk at a point of its plane. */
function diskColor(
  settings: DiskSettings,
  p: Vec2,
  dx: Vec2,
  dy: Vec2,
  time: Float,
  doppler: Float,
): Vec4 {
  const r = p
    .length()
    .max(DISK_INNER_RADIUS + 1e-3)
    .toVar();
  const noise = diskDensity(settings, p, dx, dy, time).toVar();
  const density = smoothstep(0.12, 0.88, noise).toVar();
  const profile = pow(sqrt(float(3).div(r)).oneMinus().max(0).div(r.mul(r).mul(r)), 0.25);
  const temperature = profile.div(profileAt(HOTTEST_RADIUS)).mul(settings.temperature);
  const shift = mix(1, doppler, settings.relativity);
  // A black body seen with a frequency shift is a black body at the shifted temperature.
  const light = blackbody(temperature.mul(shift).max(810)).toVar();
  const inner = smoothstep(DISK_INNER_RADIUS, DISK_INNER_RADIUS * 1.12, r);
  const outer = smoothstep(DISK_OUTER_RADIUS, DISK_OUTER_RADIUS * 0.45, r);
  const opacity = inner
    .mul(smoothstep(0, 0.6, outer.mul(density.mul(1.1).add(0.25))))
    .mul(0.97)
    .toVar();
  const emission = pow(density, 1.6).mul(1.35).add(0.12);
  const color = light.xyz.mul(light.w).mul(emission).mul(settings.brightness);
  return vec4(color.mul(opacity), opacity);
}

// -------------------------------------------------------------------- scene

export interface BlackHoleInput {
  readonly tables: LightTextures;
  readonly disk: DiskSettings;
  /** Position of the camera in Schwarzschild radii. The disk is in the plane z = 0. */
  readonly camera: Vec3;
  /** Direction of the pixel, with length 1. */
  readonly direction: Vec3;
  /** Angle covered by the pixel, in radians. */
  readonly pixelAngle: Float;
  readonly showDisk: Float;
  /** Light that arrives from a part of the sky, without the effects of the black hole. */
  readonly sky: (footprint: SkyFootprint) => Vec3;
}

export interface BlackHoleOutput {
  readonly color: Vec3;
  /** Values for automated checks. */
  readonly escapeAngle: Float;
  readonly first: Crossing;
  readonly second: Crossing;
}

/** Everything that arrives at a camera at rest from the given direction. */
export function blackHole(input: BlackHoleInput): BlackHoleOutput {
  const { tables, disk, camera, pixelAngle } = input;
  const q = input.direction;
  const r = camera.length().toVar();
  const u = float(1).div(r).toVar();
  const lapse = sqrt(u.oneMinus()).toVar(); // Clock rate at the camera, compared with far away.

  // The plane of the ray: ex points away from the black hole, and ez is normal to the plane.
  const ex = camera.div(r).toVar();
  const ez = normalize(cross(ex, q).add(vec3(1e-7, 0, 0))).toVar();
  const ey = cross(ez, ex).normalize().toVar();

  // Angle measured by the camera, and the same angle in the coordinates of the model.
  const cosine = dot(q, ex).clamp(-1, 1).toVar();
  const sine = dot(q, ey).max(1e-6).toVar();
  const createRay = (c: Float, s: Float): Ray => {
    const slope = u.negate().mul(lapse).mul(c).div(s).toVar();
    return {
      slope,
      eSquared: slope.mul(slope).add(u.mul(u).mul(u.oneMinus())).toVar(),
      delta: atan(s, c.mul(lapse)).toVar(),
    };
  };
  const ray = createRay(cosine, sine);
  const { eSquared, delta, slope } = ray;
  // A ray one pixel farther from the shadow.
  const angle = atan(sine, cosine).toVar();
  const neighborAngle = angle.sub(pixelAngle).max(1e-5).toVar();
  const neighbor = createRay(cos(neighborAngle).toVar(), sin(neighborAngle).toVar());

  // Direction where the plane of the ray meets the plane of the disk.
  const up = vec3(0, 0, 1);
  const node = cross(up, ez)
    .add(vec3(0, 1e-7, 0))
    .toVar();
  const nodeLength = node.length().max(1e-4).toVar();
  const flip = select(dot(node, ey).lessThan(0), -1, 1).toVar();
  const nodeDirection = node.div(nodeLength).mul(flip).toVar();
  const alpha = acos(dot(ex, nodeDirection).clamp(-1, 1)).toVar();
  // The same direction for the next pixel around the black hole.
  const turn = pixelAngle.div(sine).toVar();
  const nodeTurn = cross(up, ey).mul(turn).mul(flip).negate().toVar();
  const nodeChange = nodeTurn
    .sub(nodeDirection.mul(dot(nodeDirection, nodeTurn)))
    .div(nodeLength)
    .toVar();
  const alphaChange = dot(ex, nodeChange).negate().div(sin(alpha).max(1e-4)).toVar();

  const trace = traceRay(tables, u, ray, neighbor, alpha, alphaChange);
  const { deflection, neighborDeflection, first, second } = trace;

  // --------------------------------------------------------------------- sky
  // The distance in the sky between neighbor rays shows how much gravity stretches the image.
  const escapeAngle = delta.add(deflection).toVar();
  const step = angle.sub(neighborAngle).max(1e-6);
  const radialScale = abs(escapeAngle.sub(neighbor.delta.add(neighborDeflection)))
    .div(step)
    .clamp(1e-3, 1e4);
  const c = cos(escapeAngle).toVar();
  const s = sin(escapeAngle).toVar();
  const tangentialScale = abs(s).div(sine).clamp(1e-3, 1e4);
  const light = input.sky({
    direction: ex.mul(c).add(ey.mul(s)).normalize().toVar(),
    axisA: ey.mul(c).sub(ex.mul(s)).normalize().toVar(),
    axisB: ez,
    sizeA: pixelAngle.mul(radialScale).toVar(),
    sizeB: pixelAngle.mul(tangentialScale).toVar(),
    pixelAngle,
  });
  // Light gains energy when it falls towards the camera. The sky is treated as a black body at
  // 6500 K, whose visible light changes with the temperature.
  const blueshift = mix(1, float(1).div(lapse), disk.relativity);
  const shifted = blackbody(blueshift.mul(6500)).toVar();
  const neutral = blackbody(float(6500)).toVar();
  const gain = shifted.xyz.mul(shifted.w).div(neutral.xyz.mul(neutral.w));
  const escaped = smoothstep(
    0,
    1,
    eSquared.sub(CRITICAL_E_SQUARED).abs().div(neighbor.eSquared.sub(eSquared).abs().max(1e-12)),
  );
  const color = light
    .mul(gain)
    .mul(select(deflection.greaterThanEqual(0), escaped, 0))
    .toVar();

  // -------------------------------------------------------------------- disk
  /** Draws both crossings of a ray over `layer`, which has light and opacity. */
  const drawDisk = (rayE2: Float, crossings: readonly Crossing[], layer: Vec4) => {
    const e = sqrt(rayE2).negate().toVar();
    const received = e.div(lapse).toVar();
    for (const { u: hit, phi, delay, coverage, ...change } of crossings) {
      If(hit.greaterThan(0).and(coverage.greaterThan(0)), () => {
        const outward = ex
          .mul(cos(phi))
          .add(ey.mul(sin(phi)))
          .toVar();
        const point = outward.xy.div(hit).toVar();
        const stretch = (value: Float) => outward.xy.mul(value.negate().div(hit.mul(hit)));
        const dx = stretch(change.radialChange).toVar();
        const half = sign(dot(outward, nodeDirection));
        const dy = stretch(change.tangentialChange).add(nodeChange.xy.mul(half).div(hit)).toVar();
        const w = float(2).sub(hit.mul(3)).max(1e-3).toVar();
        const emitted = e
          .mul(sqrt(float(2).div(w)))
          .sub(hit.mul(sqrt(hit.div(w))).mul(ez.z))
          .toVar();
        const time = disk.time.sub(delay);
        const color = diskColor(disk, point, dx, dy, time, received.div(emitted));
        const visible = color.mul(coverage).toVar();
        layer.assign(layer.mul(visible.w.oneMinus()).add(visible));
      });
    }
  };

  If(input.showDisk.greaterThan(0), () => {
    const layer = vec4(0).toVar();
    // Beside the shadow, the disk appears as rings thinner than a pixel. Only those pixels, a small
    // part of the image, are divided along the direction in which the rings are thin.
    const thinRings = slope.greaterThan(0).and(trace.turnChange.greaterThan(RING_THRESHOLD));
    If(thinRings, () => {
      const part = pixelAngle.div(RING_SAMPLES).toVar();
      Loop(RING_SAMPLES, ({ i }: { i: Node<'int'> }) => {
        const at = angle.add(part.mul(i.toFloat().sub((RING_SAMPLES - 1) / 2))).toVar();
        const near = at.sub(part).toVar();
        const partRay = createRay(cos(at).toVar(), sin(at).toVar());
        const partNeighbor = createRay(cos(near).toVar(), sin(near).toVar());
        const partTrace = traceRay(tables, u, partRay, partNeighbor, alpha, alphaChange);
        const sample = vec4(0).toVar();
        drawDisk(partRay.eSquared, [partTrace.second, partTrace.first], sample);
        layer.addAssign(sample.div(RING_SAMPLES));
      });
    }).Else(() => {
      drawDisk(eSquared, [second, first], layer);
    });
    color.assign(color.mul(layer.w.oneMinus()).add(layer.xyz));
  });

  return {
    color,
    escapeAngle: select(deflection.greaterThanEqual(0), escapeAngle, -1),
    first,
    second,
  };
}
