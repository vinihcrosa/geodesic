import type { Triple } from '../../sim/messages';
import type { Object3D } from 'three/webgpu';
import { Group } from 'three/webgpu';
import type { Lens } from '../lens/lens';
import { Ribbons, type ScreenUniforms } from './ribbons';

/** A distance around a black hole that means something, in radii of its horizon. */
interface HoleMark {
  readonly radii: number;
  readonly name: string;
  readonly color: Triple;
}

/**
 * For a black hole that does not rotate. See "Black hole" in docs/physics.md. They are closer than
 * three radii, where distances on screen are in proportion to the real ones in every mode.
 */
export const HOLE_MARKS: readonly HoleMark[] = [
  { radii: 1.5, name: 'Photon sphere', color: [1.25, 1.02, 0.5] },
  { radii: 2, name: 'Capture radius', color: [1.3, 0.36, 0.2] },
  { radii: 3, name: 'Last stable orbit', color: [0.36, 0.78, 1.25] },
];
const EDGE: Triple = [1.5, 1.2, 0.85];
const RIPPLE: Triple = [1.6, 0.75, 0.3];
const SEGMENTS = 128;
const WIDTH = 1.25;
/** Place of the texts along the circles, from the right side. */
const LABELS = Math.PI / 5;
/** Black holes that can have marks at the same time. */
const MOST = 6;
/** The same for the marks of what the holes captured. */
const MOST_RIPPLES = 6;
/** The marks appear when the horizon has a radius between these values, in pixels. */
const HIDDEN = 5;
const VISIBLE = 14;

export interface HoleNote {
  readonly text: string;
  /** Relative to the camera. */
  readonly place: Triple;
  readonly opacity: number;
}

/** Circles around the black holes, at the distances that matter. They are not part of the image. */
export class HoleMarks {
  /** The texts of the last frame. */
  readonly notes: HoleNote[] = [];
  readonly mesh: Object3D = new Group();
  /** What is only on the image, and what has a place in space, whose light bends. */
  private readonly flat: Ribbons;
  private readonly circles: Ribbons;

  constructor(screen: ScreenUniforms, lens: Lens) {
    this.flat = new Ribbons((MOST + MOST_RIPPLES) * SEGMENTS, WIDTH, screen);
    this.circles = new Ribbons(MOST * HOLE_MARKS.length * SEGMENTS, WIDTH, screen, lens);
    this.mesh.add(this.flat.mesh, this.circles.mesh);
  }

  begin(): void {
    this.flat.begin();
    this.circles.begin();
    this.notes.length = 0;
  }

  /**
   * Draws the marks of a black hole at `center`, relative to the camera, on the plane with the given
   * normal. `radius` is the one of its horizon on screen, and `pixels` the same in pixels. `right`
   * and `up` are the axes of the image.
   */
  add(
    center: Triple,
    radius: number,
    pixels: number,
    normal: Triple,
    [right, up]: readonly [Triple, Triple],
    withMarks: boolean,
  ): void {
    // From the center of a sphere, its outline is a little in front of it.
    const distance = Math.hypot(...center);
    if (distance <= radius) return;
    const sine = radius / distance;
    const outline = radius * Math.sqrt(1 - sine * sine);
    const front = center.map((v) => v * (1 - sine * sine)) as unknown as Triple;
    this.circle(this.flat, front, outline * 1.004, right, up, EDGE, 0.85);
    const opacity = Math.min(Math.max((pixels - HIDDEN) / (VISIBLE - HIDDEN), 0), 1);
    if (!withMarks || opacity === 0) return;
    // Two axes on the plane, the first one towards the right side of the image.
    const along = right.reduce((sum, v, k) => sum + v * (normal[k] ?? 0), 0);
    let first = unit(right.map((v, k) => v - along * (normal[k] ?? 0)) as unknown as Triple);
    if (!Number.isFinite(first[0])) first = up;
    const second = cross(normal, first);
    const near = second.reduce((sum, v, k) => sum + v * (center[k] ?? 0), 0) > 0 ? -1 : 1;
    for (const { radii, name, color } of HOLE_MARKS) {
      this.circle(this.circles, center, radii * radius, first, second, color, 0.8 * opacity);
      // Side by side with the others, on the half that is closer to the camera.
      const [c, s] = [radii * radius * Math.cos(LABELS), radii * radius * Math.sin(LABELS) * near];
      const place = center.map((v, k) => v + c * (first[k] ?? 0) + s * (second[k] ?? 0));
      this.notes.push({ text: name, place: place as unknown as Triple, opacity });
    }
  }

  /**
   * A circle that leaves the edge when the hole captures something. It is a sign for the user, not
   * something that the hole does. `part` goes from 0 to 1. With `still`, it only fades.
   */
  addRipple(
    center: Triple,
    radius: number,
    [right, up]: readonly [Triple, Triple],
    part: number,
    still: boolean,
  ): void {
    const distance = Math.hypot(...center);
    if (distance <= radius) return;
    const sine = radius / distance;
    const grown = still ? 1.06 : 1.02 + 0.5 * (1 - (1 - part) ** 3);
    const front = center.map((v) => v * (1 - sine * sine)) as unknown as Triple;
    const outline = radius * Math.sqrt(1 - sine * sine) * grown;
    this.circle(this.flat, front, outline, right, up, RIPPLE, 0.9 * (1 - part) ** 2);
  }

  finish(): void {
    this.flat.finish();
    this.circles.finish();
  }

  dispose(): void {
    this.flat.dispose();
    this.circles.dispose();
  }

  private circle(
    lines: Ribbons,
    [x, y, z]: Triple,
    radius: number,
    [ax, ay, az]: Triple,
    [bx, by, bz]: Triple,
    color: Triple,
    opacity: number,
  ): void {
    let [lastX, lastY, lastZ] = [x + radius * ax, y + radius * ay, z + radius * az];
    for (let i = 1; i <= SEGMENTS; i += 1) {
      const angle = (2 * Math.PI * i) / SEGMENTS;
      const [c, s] = [radius * Math.cos(angle), radius * Math.sin(angle)];
      const [nextX, nextY, nextZ] = [x + ax * c + bx * s, y + ay * c + by * s, z + az * c + bz * s];
      lines.add(lastX, lastY, lastZ, opacity, nextX, nextY, nextZ, opacity, color);
      [lastX, lastY, lastZ] = [nextX, nextY, nextZ];
    }
  }
}

const unit = (v: Triple): Triple => {
  const length = Math.hypot(...v);
  return [v[0] / length, v[1] / length, v[2] / length];
};

const cross = (a: Triple, b: Triple): Triple => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
