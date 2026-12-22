import type { Object3D } from 'three/webgpu';
import type { Triple } from '../../sim/messages';
import { Trail } from '../../sim/trail';
import { Ribbons, type ScreenUniforms } from './ribbons';

/** Points kept for each path: more than eight turns, one point every two degrees. */
const LENGTH = 1520;
const SPACING = Math.PI / 90;
/** Paths that can be drawn at the same time. */
const PATHS = 6;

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

/**
 * The way that bodies really went around a black hole, for several turns. Their orbits are not
 * ellipses, so there is no curve that could be drawn from their speed alone.
 */
export class RecentPaths {
  private readonly ribbons: Ribbons;
  private readonly trails = new Map<string, { readonly center: string; readonly trail: Trail }>();
  private readonly used = new Set<string>();

  constructor(screen: ScreenUniforms) {
    this.ribbons = new Ribbons(PATHS * LENGTH, 1.6, screen);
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
      path = { center, trail: new Trail(LENGTH, SPACING) };
      this.trails.set(id, path);
    }
    const { trail } = path;
    trail.update(...position);
    if (opacity <= 0) return;
    const [x, y, z] = place;
    let last: Triple | null = null;
    let faded = 0;
    for (let i = 0; i <= trail.count; i += 1) {
      const point =
        i === trail.count
          ? position
          : ([trail.get(i, 0), trail.get(i, 1), trail.get(i, 2)] as const);
      const factor = spread(Math.hypot(...point));
      const next = [x + point[0] * factor, y + point[1] * factor, z + point[2] * factor] as const;
      const age = (trail.count - i) / LENGTH;
      const strength = opacity * (0.12 + 0.88 * (1 - age) ** 3);
      if (last) this.ribbons.add(...last, faded, ...next, strength, color);
      last = next;
      faded = strength;
    }
  }

  finish(): void {
    for (const id of this.trails.keys()) if (!this.used.has(id)) this.trails.delete(id);
    this.ribbons.finish();
  }

  dispose(): void {
    this.ribbons.dispose();
  }
}
