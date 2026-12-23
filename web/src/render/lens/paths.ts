import { CRITICAL_E_SQUARED, CRITICAL_IMPACT_PARAMETER, stepPath } from '../black-hole/geodesic';
import {
  DEFLECTION_HEIGHT,
  DEFLECTION_WIDTH,
  closestApproach,
  computeLightTables,
  deflectionV,
  type LightTables,
} from '../black-hole/tables';

/**
 * Light paths around a black hole for a camera at one distance. Lengths are horizon radii.
 *
 * A pixel is described by its angle `eta` from the center of the hole. Its path stays in a plane,
 * where `phi` is the angle around the hole from the direction of the camera. All of it is one curve
 * `u(phi)`, with `u` the inverse of the distance to the hole. Read from the side of the sky, that
 * curve depends only on `e²`, so one table has all of them. Each `eta` only says where on the curve
 * the camera is (`start`), and where the curve is closest to the hole (`turn`).
 */

/** Values of `start` and `turn` for each side of the edge of the shadow. */
export const RAY_WIDTH = 1024;
/** Closest distance to the edge of the shadow that the table separates, in radians. */
export const FINEST = 1e-6;
/** The value of `turn` for light that falls into the hole. It never comes back. */
export const NEVER = 50;
/** Closest distance of the camera, in horizon radii. */
export const CLOSEST_CAMERA = 1.6;

/** Paths with less than this part of the critical `e²` are integrated instead of read. */
const WEAK = 0.5;

let shared: LightTables | null = null;

/** The tables do not depend on anything, so every scene uses the same ones. */
export const lightTables = (): LightTables => (shared ??= computeLightTables());

function read(
  table: Float32Array,
  width: number,
  height: number,
  u: number,
  v: number,
  channel: number,
): number {
  const x = Math.min(Math.max(u, 0), 1) * (width - 1);
  const y = Math.min(Math.max(v, 0), 1) * (height - 1);
  const i = Math.min(Math.floor(x), width - 2);
  const j = Math.min(Math.floor(y), height - 2);
  const at = (a: number, b: number) => table[2 * ((j + b) * width + i + a) + channel] ?? 0;
  const [fx, fy] = [x - i, y - j];
  return (
    (at(0, 0) * (1 - fx) + at(1, 0) * fx) * (1 - fy) + (at(0, 1) * (1 - fx) + at(1, 1) * fx) * fy
  );
}

function deflectionU(eSquared: number): number {
  const captured = eSquared > CRITICAL_E_SQUARED;
  const ratio = captured ? CRITICAL_E_SQUARED / eSquared : eSquared / CRITICAL_E_SQUARED;
  const x = Math.sqrt(Math.max(-Math.log(Math.max(1 - ratio, 1e-30)), 0) / 50);
  return captured ? 0.5 + x : 0.5 - x;
}

/** The path of a pixel. See the start of this file. */
export interface LightPath {
  readonly eSquared: number;
  /** Angle from the end of the path at the sky, at the camera and at the closest place. */
  readonly start: number;
  readonly turn: number;
}

/** Sizes of a disk in the image: what an observer measures, compared with far away. */
export const lapseAt = (radius: number): number => Math.sqrt(1 - 1 / radius);

/** Points and weights of the rule of Gauss and Legendre with 10 points, on one side. */
const GAUSS = [
  [0.1488743389816312, 0.2955242247147529],
  [0.4333953941292472, 0.2692667193099963],
  [0.6794095682990244, 0.219086362515982],
  [0.8650633666889845, 0.1494513491505806],
  [0.9739065285171717, 0.0666713443086881],
] as const;

/**
 * Angle around the hole while light comes from the sky to an inverse radius `u`, for light that
 * passes far from it. There, the table has too few values for a pixel.
 */
function angleTo(eSquared: number, closest: number, u: number): number {
  // The other two places where the path would turn, from the sum and the product of the three.
  const sum = 1 - closest;
  const product = -eSquared / closest;
  const root = Math.sqrt(sum * sum - 4 * product);
  const [low, high] = [(2 * product) / (sum + root), 0.5 * (sum + root)];
  const end = Math.asin(Math.min(u / closest, 1));
  let total = 0;
  for (const [x, weight] of GAUSS) {
    for (const side of [-x, x]) {
      const sine = Math.sin(0.5 * end * (1 + side));
      const at = closest * sine;
      total += weight * Math.sqrt((closest * (1 + sine)) / ((high - at) * (at - low)));
    }
  }
  return 0.5 * end * total;
}

export class LightPaths {
  /** Distance of the camera. */
  radius = NaN;
  /** Angle of the edge of the shadow. */
  edge = 0;
  /** `start` and `turn` by angle: outside of the edge in the first row, and inside in the other. */
  readonly rays = new Float32Array(RAY_WIDTH * 2 * 4);
  private readonly tables = lightTables();

  /** Moves the camera. Returns false when it was already there. */
  place(radius: number): boolean {
    if (radius === this.radius) return false;
    this.radius = radius;
    const sine = (CRITICAL_IMPACT_PARAMETER * lapseAt(radius)) / radius;
    // Closer than 1.5 radii, the edge of the shadow is on the other side.
    this.edge =
      radius > 1.5 ? Math.asin(Math.min(sine, 1)) : Math.PI - Math.asin(Math.min(sine, 1));
    for (let row = 0; row < 2; row += 1) {
      for (let i = 0; i < RAY_WIDTH; i += 1) {
        const { start, turn } = this.calculate(this.angleAt(row, i / (RAY_WIDTH - 1)));
        this.rays.set([start, turn], 4 * (row * RAY_WIDTH + i));
      }
      // How fast the direction in the sky changes, times the distance to the edge.
      for (let i = 0; i < RAY_WIDTH; i += 1) {
        const [a, b] = [Math.max(i - 1, 0), Math.min(i + 1, RAY_WIDTH - 1)];
        const total = (k: number) => {
          const at = 4 * (row * RAY_WIDTH + k);
          return 2 * (this.rays[at + 1] ?? 0) - (this.rays[at] ?? 0);
        };
        const span =
          this.offsetAt(row, b / (RAY_WIDTH - 1)) - this.offsetAt(row, a / (RAY_WIDTH - 1));
        const middle = this.offsetAt(row, i / (RAY_WIDTH - 1)) + FINEST;
        this.rays[4 * (row * RAY_WIDTH + i) + 2] = ((total(b) - total(a)) / span) * middle;
      }
    }
    return true;
  }

  /** Distance to the edge that the table covers in each row. */
  span(row: number): number {
    return row === 0 ? Math.PI - this.edge : this.edge;
  }

  private offsetAt(row: number, x: number): number {
    return FINEST * Math.expm1(x * Math.log1p(this.span(row) / FINEST));
  }

  private angleAt(row: number, x: number): number {
    const offset = this.offsetAt(row, x);
    return row === 0
      ? Math.min(this.edge + Math.max(offset, FINEST * 0.02), Math.PI - 1e-6)
      : Math.max(this.edge - Math.max(offset, FINEST * 0.02), 1e-6);
  }

  /** `e²` of the light that arrives at an angle from the center of the hole. */
  energyAt(eta: number): number {
    const u = 1 / this.radius;
    const slope = (u * Math.sqrt(1 - u) * Math.cos(eta)) / Math.max(Math.sin(eta), 1e-9);
    return slope * slope + u * u * (1 - u);
  }

  private calculate(eta: number): LightPath {
    const { deflection } = this.tables;
    const u = 1 / this.radius;
    const eSquared = this.energyAt(eta);
    const escapes = eSquared < CRITICAL_E_SQUARED;
    const column = deflectionU(eSquared);
    const at = (v: number) => read(deflection, DEFLECTION_WIDTH, DEFLECTION_HEIGHT, column, v, 0);
    const closest = escapes ? closestApproach(eSquared) : 1;
    const inside = Math.min(u, closest);
    if (eSquared < WEAK * CRITICAL_E_SQUARED) {
      const angle = angleTo(eSquared, closest, inside);
      const turn = angleTo(eSquared, closest, closest);
      return { eSquared, start: eta < Math.PI / 2 ? angle : 2 * turn - angle, turn };
    }
    const slope = Math.sqrt(Math.max(eSquared - inside * inside * (1 - inside), 0));
    const angle = at(deflectionV(eSquared, inside)) + Math.atan2(inside, slope);
    const turn = escapes ? at(1) + Math.PI / 2 : NEVER;
    return { eSquared, start: eta < Math.PI / 2 ? angle : 2 * turn - angle, turn };
  }

  /** The path of a pixel, from the table that the shaders read. */
  pathAt(eta: number): LightPath {
    const row = eta > this.edge ? 0 : 1;
    const offset = Math.abs(eta - this.edge);
    const x = (Math.log1p(offset / FINEST) / Math.log1p(this.span(row) / FINEST)) * (RAY_WIDTH - 1);
    const i = Math.min(Math.floor(x), RAY_WIDTH - 2);
    const at = (k: number, channel: number) => this.rays[4 * (row * RAY_WIDTH + k) + channel] ?? 0;
    const mix = (channel: number) =>
      at(i, channel) + (at(i + 1, channel) - at(i, channel)) * (x - i);
    return { eSquared: this.energyAt(eta), start: mix(0), turn: mix(1) };
  }

  /** Inverse of the distance to the hole after going around it by `phi`. Negative beyond the sky. */
  inverseRadius({ eSquared, start, turn }: LightPath, phi: number): number {
    const at = turn - Math.abs(start + phi - turn);
    if (at <= 0) return Math.sqrt(eSquared) * at;
    return readPath(eSquared, at);
  }

  /** Place along the light of what is seen at `eta`, as `Lens.order` in the shaders. */
  order(eta: number, far: number, phi: number): number {
    const { eSquared, start, turn } = this.pathAt(eta);
    const least = 1 / (eSquared < CRITICAL_E_SQUARED ? closestApproach(eSquared) : 1);
    const leg = (distance: number) => Math.sqrt(Math.max(distance ** 2 - least ** 2, 0));
    const mine = leg(this.radius) * (eta > Math.PI / 2 ? -1 : 1);
    return Math.max(mine + leg(far) * (start + phi < turn ? -1 : 1), 1e-3);
  }

  /** Angle around the hole of the direction in the sky, or null when the hole takes the light. */
  skyAngle(eta: number): number | null {
    const path = this.pathAt(eta);
    if (eta < this.edge) return null;
    return 2 * path.turn - path.start;
  }

  /**
   * Angle in the image, from the center of the hole, of something at a distance `far` and at an angle
   * `phi` around the hole. The main image has `phi` up to half a turn, on the same side as the thing
   * itself. What goes around the other side has a whole turn less that angle.
   */
  find(far: number, phi: number): number {
    const target = 1 / far;
    // Light that arrives farther from the hole is always farther from it.
    let [low, high] = [1e-6, Math.PI - 1e-6];
    const above = (eta: number) => this.inverseRadius(this.pathAt(eta), phi) > target;
    if (above(this.edge + FINEST)) low = this.edge;
    else high = this.edge;
    // Next to the edge, distances are as small as the light goes around many times.
    if (low === this.edge) {
      let [a, b] = [0, 1];
      for (let i = 0; i < 40; i += 1) {
        const middle = 0.5 * (a + b);
        if (above(this.edge + this.offsetAt(0, middle))) a = middle;
        else b = middle;
      }
      return this.edge + this.offsetAt(0, 0.5 * (a + b));
    }
    for (let i = 0; i < 40; i += 1) {
      const middle = 0.5 * (low + high);
      if (above(middle)) low = middle;
      else high = middle;
    }
    return 0.5 * (low + high);
  }
}

/** Size of the table of whole paths. */
export const PATH_WIDTH = 256;
export const PATH_HEIGHT = 256;
const CRITICAL_E = Math.sqrt(CRITICAL_E_SQUARED);

/** Column of a path in the table, from 0 to 1. There are more of them next to the critical one. */
const pathColumn = (e: number): number =>
  e < CRITICAL_E
    ? 0.5 - 0.5 * Math.sqrt(1 - e / CRITICAL_E)
    : 0.5 + 0.5 * Math.sqrt(1 - CRITICAL_E / e);

const energyOfColumn = (x: number): number => {
  const part = (2 * x - 1) ** 2;
  return x < 0.5 ? CRITICAL_E * (1 - part) : CRITICAL_E / Math.max(1 - part, 1e-3);
};

/** Constants of `lastAngle`, for the shaders. */
export const LAST_ANGLE = { least: 1.8, more: 8, width: 0.012 } as const;

/** Angle of the last row. Light next to the critical path goes around the hole for longer. */
export const lastAngle = (e: number): number => {
  const { least, more, width } = LAST_ANGLE;
  const apart = e - CRITICAL_E;
  return (least + more / (1 + Math.abs(apart) / width)) / (1 + Math.max(apart, 0));
};

let curves: Float32Array<ArrayBuffer> | null = null;

/**
 * The inverse radius of every path divided by its `e`, which is the sine of the angle far from the
 * hole. Each texel has the four values around it, so that a shader reads the table once.
 */
export function pathTable(): Float32Array<ArrayBuffer> {
  if (curves) return curves;
  const plain = new Float32Array(PATH_WIDTH * PATH_HEIGHT);
  for (let i = 0; i < PATH_WIDTH; i += 1) {
    const e = Math.max(energyOfColumn(i / (PATH_WIDTH - 1)), 1e-6);
    const height = lastAngle(e) / (PATH_HEIGHT - 1);
    const steps = Math.max(Math.ceil((height * (1 + 3 * e)) / 4e-3), 1);
    const state = { u: 0, slope: e, time: 0 };
    for (let k = 0; k < PATH_HEIGHT; k += 1) {
      plain[k * PATH_WIDTH + i] = state.u / e;
      for (let step = 0; step < steps; step += 1) {
        // Inside of the hole, or back in the sky, a straight line is enough.
        if (state.u > 1.3 || state.u < 0) state.u += state.slope * (height / steps);
        else stepPath(state, e, height / steps);
      }
    }
  }
  const table = (curves = new Float32Array(plain.length * 4));
  for (let k = 0; k < PATH_HEIGHT; k += 1) {
    for (let i = 0; i < PATH_WIDTH; i += 1) {
      const [right, up] = [Math.min(i + 1, PATH_WIDTH - 1), Math.min(k + 1, PATH_HEIGHT - 1)];
      const at = k * PATH_WIDTH + i;
      table[4 * at] = plain[at] ?? 0;
      table[4 * at + 1] = plain[k * PATH_WIDTH + right] ?? 0;
      table[4 * at + 2] = plain[up * PATH_WIDTH + i] ?? 0;
      table[4 * at + 3] = plain[up * PATH_WIDTH + right] ?? 0;
    }
  }
  return table;
}

function readPath(eSquared: number, at: number): number {
  const table = pathTable();
  const e = Math.sqrt(eSquared);
  const x = pathColumn(e) * (PATH_WIDTH - 1);
  const y = Math.min(at / lastAngle(e), 1) * (PATH_HEIGHT - 1);
  const [i, j] = [
    Math.min(Math.floor(x), PATH_WIDTH - 2),
    Math.min(Math.floor(y), PATH_HEIGHT - 2),
  ];
  const [fx, fy] = [x - i, y - j];
  const texel = 4 * (j * PATH_WIDTH + i);
  const [a, b, c, d] = [0, 1, 2, 3].map((k) => table[texel + k] ?? 0) as [
    number,
    number,
    number,
    number,
  ];
  return e * ((a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy);
}
