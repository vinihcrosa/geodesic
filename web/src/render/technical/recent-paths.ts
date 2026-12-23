import type { Object3D } from 'three/webgpu';
import type { Triple } from '../../sim/messages';
import type { Lens } from '../lens/lens';
import { Trail } from '../../sim/trail';
import { Ribbons, type ScreenUniforms } from './ribbons';

/** Points kept for each path: more than eight turns, one point every two degrees. */
const LENGTH = 1520;
const SPACING = Math.PI / 90;
/** Largest turn of a part of the image around the hole, in radians, and most parts of a segment. */
const LARGEST_TURN = 0.09;
const MOST_PARTS = 40;
/** Paths that can be drawn at the same time. */
const PATHS = 8;

/** What the drawing of a path needs in each frame. */
export interface RecentPath {
  readonly id: string;
  /** Identifier of the body in the center. */
  readonly center: string;
  /** Place on screen of the center, relative to the camera. */
  readonly place: Triple;
  /** Real position of the body, relative to the center. */
  readonly position: Triple;
  readonly color: Triple;
  readonly opacity: number;
  /** Factor from a real distance to the visible one. */
  readonly spread: (distance: number) => number;
}

/** A path, and how its body was drawn the last time. */
interface Path {
  readonly center: string;
  readonly trail: Trail;
  color: Triple;
  opacity: number;
  /** Seconds since the body disappeared, or null while it exists. */
  gone: number | null;
}

/** Seconds that the path of a body stays after a black hole captured it. */
const LINGER = 9;

/**
 * The way that bodies really went around a black hole, for several turns. Their orbits are not
 * ellipses, so there is no curve that could be drawn from their speed alone.
 */
export class RecentPaths {
  private readonly ribbons: Ribbons;
  private readonly trails = new Map<string, Path>();
  private readonly used = new Set<string>();

  constructor(screen: ScreenUniforms, lens: Lens) {
    this.ribbons = new Ribbons(PATHS * LENGTH, 1.6, screen, lens);
  }

  get mesh(): Object3D {
    return this.ribbons.mesh;
  }

  begin(): void {
    this.ribbons.begin();
    this.used.clear();
  }

  /** Follows a body to its new place and draws where it came from. */
  add({ id, center, place, position, color, opacity, spread }: RecentPath): void {
    this.used.add(id);
    let path = this.trails.get(id);
    if (path?.center !== center) {
      path = { center, trail: new Trail(LENGTH, SPACING), color, opacity, gone: null };
      this.trails.set(id, path);
    }
    const { trail } = path;
    path.color = color;
    path.opacity = opacity;
    path.gone = null;
    trail.update(...position);
    if (opacity > 0) this.draw(trail, place, color, opacity, spread, position);
  }

  /** The body disappeared at the edge of its hole, in this direction from the center. */
  end(id: string, direction: Triple, radius: number): void {
    const path = this.trails.get(id);
    if (!path || path.gone !== null) return;
    path.trail.update(radius * direction[0], radius * direction[1], radius * direction[2]);
    path.gone = 0;
  }

  /** Draws the paths of the bodies that disappeared, weaker each time. `find` locates a center. */
  linger(
    seconds: number,
    find: (center: string) => Pick<RecentPath, 'place' | 'spread'> | null,
  ): void {
    for (const [id, path] of this.trails) {
      if (this.used.has(id) || path.gone === null) continue;
      path.gone += seconds;
      const center = path.gone < LINGER ? find(path.center) : null;
      if (!center) continue;
      this.used.add(id);
      const opacity = path.opacity * (1 - path.gone / LINGER);
      if (opacity > 0) this.draw(path.trail, center.place, path.color, opacity, center.spread);
    }
  }

  private draw(
    trail: Trail,
    place: Triple,
    color: Triple,
    opacity: number,
    spread: RecentPath['spread'],
    position?: Triple,
  ): void {
    const [x, y, z] = place;
    let last: Triple | null = null;
    let faded = 0;
    const count = position ? trail.count : trail.count - 1;
    for (let i = 0; i <= count; i += 1) {
      const point =
        position && i === trail.count
          ? position
          : ([trail.get(i, 0), trail.get(i, 1), trail.get(i, 2)] as const);
      const factor = spread(Math.hypot(...point));
      const next = [x + point[0] * factor, y + point[1] * factor, z + point[2] * factor] as const;
      const age = (trail.count - i) / LENGTH;
      const strength = opacity * (0.12 + 0.88 * (1 - age) ** 3);
      if (last) this.join(place, last, faded, next, strength, color);
      last = next;
      faded = strength;
    }
  }

  /**
   * Adds a segment. Light turns the image of what passes close behind the hole much faster than the
   * path itself, so there it has more parts, on an arc around the center.
   */
  private join(
    [x, y, z]: Triple,
    from: Triple,
    opacity: number,
    to: Triple,
    end: number,
    color: Triple,
  ): void {
    const [ax, ay, az] = [from[0] - x, from[1] - y, from[2] - z];
    const [bx, by, bz] = [to[0] - x, to[1] - y, to[2] - z];
    const parts = this.partsOf(ax, ay, az, bx, by, bz, x, y, z);
    if (parts === 1) {
      this.ribbons.add(...from, opacity, ...to, end, color);
      return;
    }
    const [start, distance] = [Math.hypot(ax, ay, az), Math.hypot(bx, by, bz)];
    let [last, faded] = [from, opacity];
    for (let i = 1; i <= parts; i += 1) {
      const t = i / parts;
      const mean = [ax + (bx - ax) * t, ay + (by - ay) * t, az + (bz - az) * t] as const;
      const scale = (start + (distance - start) * t) / Math.max(Math.hypot(...mean), 1e-30);
      const next = [x + mean[0] * scale, y + mean[1] * scale, z + mean[2] * scale] as const;
      const strength = opacity + (end - opacity) * t;
      this.ribbons.add(...last, faded, ...next, strength, color);
      [last, faded] = [next, strength];
    }
  }

  /** How many parts keep the turn of the image around the line from the camera to the hole small. */
  private partsOf(
    ax: number,
    ay: number,
    az: number,
    bx: number,
    by: number,
    bz: number,
    x: number,
    y: number,
    z: number,
  ): number {
    const square = x * x + y * y + z * z;
    const [a, b] = [(ax * x + ay * y + az * z) / square, (bx * x + by * y + bz * z) / square];
    if (a <= 0 || b <= 0) return 1;
    const [px, py, pz] = [ax - a * x, ay - a * y, az - a * z];
    const [dx, dy, dz] = [bx - b * x - px, by - b * y - py, bz - b * z - pz];
    const length = Math.hypot(dx, dy, dz);
    if (length === 0) return 1;
    // The closest point of the segment to that line.
    const t = Math.min(Math.max(-(px * dx + py * dy + pz * dz) / length ** 2, 0), 1);
    const closest = Math.hypot(px + dx * t, py + dy * t, pz + dz * t);
    return Math.min(Math.ceil(length / (LARGEST_TURN * closest + length / MOST_PARTS)), MOST_PARTS);
  }

  finish(): void {
    for (const id of this.trails.keys()) if (!this.used.has(id)) this.trails.delete(id);
    this.ribbons.finish();
  }

  dispose(): void {
    this.ribbons.dispose();
  }
}
