import { GRAVITY } from '../sim/core';
import type { Triple } from '../sim/messages';
import { smooth } from '../smooth';
import { SOURCE_VALUES, type GravityField } from './gravity';

/** Potential on the surface of the Earth, in AU squared per day squared: mass over radius. */
const EARTH = (GRAVITY * 3.0035e-6) / 4.2588e-5;
/** Width of the well of the Earth, in radii. */
const WELL = 4;
/**
 * Power of the potential of the surface that the width of a well follows. The Sun's is 3,000 times
 * the Earth's and its well is 5 times wider, so both fit in one image and can be compared.
 */
const COMPARE = 0.2;
/** Widest well, in radii. Without it, any black hole would have one of 236 radii: twelve Suns. */
const WIDEST = 40;
/** Seconds that a well needs to appear, or to follow a new mass. */
const RESPONSE = 0.35;
/**
 * From far away, a body has the well of one with at least this radius, compared with the distance of the
 * camera. The Sun is a point in a view of the whole system, and its well still has to be visible.
 */
const SMALLEST_VIEW = 0.018;
/** A well that is smaller than this, in radii, is not calculated. */
const SMALLEST = 0.02;

/** The place that the contraction of a body takes from each point around it. */
interface Well {
  /** Place of the body on screen, in AU. */
  place: Triple;
  mass: number;
  radius: number;
  /** Width of the well in radii of the body, now and later. */
  shown: number;
  goal: number;
}

export interface DeformationView {
  /** Compares every well with its normal width. */
  readonly depth: number;
  /** Distance of the camera to what it turns around, in AU. */
  readonly view: number;
  readonly seconds: number;
}

/** Width of the well of a body, in radii, from the potential of its surface. */
export function wellWidth(mass: number, radius: number): number {
  return Math.min(WELL * (mass / radius / EARTH) ** COMPARE, WIDEST);
}

/**
 * Part of the distance to a body that a point loses. With the potential of a point mass, P = -GM / r,
 * the distance that is left is r / sqrt(1 + (P / Pw)²), where Pw is the potential at the distance
 * `width`. It always grows with r, so no point passes another one and the grid never turns inside out.
 */
export function contraction(distance: number, width: number): number {
  if (distance <= 0) return 1;
  const root = Math.sqrt(1 + (width / distance) ** 2);
  // The same as 1 - 1 / root, without losing digits when it is small.
  return (width / distance) ** 2 / (root * (root + 1));
}

/** The distance that a point had before the contraction took it to `distance`. */
export function expansion(distance: number, width: number): number {
  const square = distance * distance;
  return Math.sqrt((square + distance * Math.sqrt(square + 4 * width * width)) / 2);
}

const between = (a: Triple, b: Triple) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** The point that is on the line from `center` to `point`, at `scale` times its distance. */
const scaled = (center: Triple, point: Triple, scale: number): Triple => [
  center[0] + (point[0] - center[0]) * scale,
  center[1] + (point[1] - center[1]) * scale,
  center[2] + (point[2] - center[2]) * scale,
];

/**
 * How the masses contract the grid. Each body moves the points around it toward its center, one body
 * after the other from the heaviest one. Every one of these movements can be reversed, so all of them
 * together also can.
 *
 * `render/gravity/grid.ts` does the same on the graphics card, from `centers` and `widths`.
 */
export class Deformation {
  /** Wells in the lists. */
  count = 0;
  /**
   * Center of each movement. It is not the place of the body: the lighter bodies, which move the grid
   * later, take the center there.
   */
  readonly centers: Triple[] = [];
  /** Place of each body. */
  readonly places: Triple[] = [];
  readonly widths: number[] = [];
  private readonly wells = new Map<number, Well>();

  /** Reads the bodies. `idOf` gives an identifier that stays while the body exists. */
  update(
    field: GravityField,
    idOf: (slot: number) => number,
    { depth, view, seconds }: DeformationView,
  ): void {
    const { wells } = this;
    for (const well of wells.values()) well.goal = 0;
    for (let i = 0; i < field.count; i += 1) {
      const k = SOURCE_VALUES * i;
      const [x = 0, y = 0, z = 0, mass = 0] = field.places.subarray(k, k + SOURCE_VALUES);
      const id = idOf(field.slots[i] ?? 0);
      const goal = depth * wellWidth(mass, 2 ** (field.sizes[k + 1] ?? 0));
      const radius = Math.hypot(field.radii[i] ?? 0, SMALLEST_VIEW * view);
      const shown = wells.get(id)?.shown ?? 0;
      wells.set(id, { place: [x, y, z], mass, radius, shown, goal });
    }
    const follow = 1 - Math.exp(-seconds / RESPONSE);
    for (const [id, well] of wells) {
      well.shown += (well.goal - well.shown) * follow;
      if (well.goal === 0 && well.shown < SMALLEST) wells.delete(id);
    }
    this.arrange(
      [...wells.values()]
        .filter(({ shown }) => shown >= SMALLEST)
        .sort((a, b) => b.mass - a.mass)
        .map(({ place, shown, radius }) => ({ place, width: shown * radius })),
    );
  }

  /** The bodies start again without wells, which then grow. */
  clear(): void {
    this.wells.clear();
    this.count = 0;
  }

  /** Puts the center of each movement where the later ones take it to its body. */
  arrange(wells: readonly { readonly place: Triple; readonly width: number }[]): void {
    const { centers, places, widths } = this;
    this.count = wells.length;
    for (let i = wells.length - 1; i >= 0; i -= 1) {
      const well = wells[i];
      if (!well) continue;
      places[i] = well.place;
      widths[i] = well.width;
      centers[i] = this.undo(well.place, i + 1);
    }
  }

  /** Where the contraction takes a point of the regular grid. */
  move(point: Triple): Triple {
    let result = point;
    for (let i = 0; i < this.count; i += 1) {
      const center = this.centers[i] ?? point;
      const lost = contraction(between(result, center), this.widths[i] ?? 0);
      result = scaled(center, result, 1 - lost);
    }
    return result;
  }

  /**
   * How far the sheet is under a place because of what is out of the view. The sheet starts from there,
   * so that the Sun does not take it away from the Earth.
   */
  sinkOutside(center: Triple, view: number): number {
    let sum = 0;
    for (let i = 0; i < this.count; i += 1) {
      const [distance, width] = [between(center, this.places[i] ?? center), this.widths[i] ?? 0];
      const outside = smooth(0.6, 2.5, distance / view);
      sum += (outside * width * width) / Math.hypot(distance, width);
    }
    return sum;
  }

  /** The point of the regular grid that the contraction takes to a place, from some well on. */
  undo(place: Triple, from = 0): Triple {
    let result = place;
    for (let i = this.count - 1; i >= from; i -= 1) {
      const center = this.centers[i] ?? place;
      const distance = between(result, center);
      if (distance === 0) continue;
      result = scaled(center, result, expansion(distance, this.widths[i] ?? 0) / distance);
    }
    return result;
  }
}
