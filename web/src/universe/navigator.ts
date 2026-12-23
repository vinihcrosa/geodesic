import { smooth } from '../smooth';
import type { Position } from '../render/stage';
import { planJourney, type Journey } from './journey';

/** The bodies as the navigator needs them: where they are on screen, and their visible sizes. */
export interface Surroundings {
  readonly count: number;
  /** x, y and z of each body in AU. */
  readonly positions: Float64Array;
  /** Visible radius of each body in AU. */
  readonly radii: ArrayLike<number>;
  /** Height of the air of each body, in radii. The camera stays above it. */
  readonly air?: ArrayLike<number>;
  /** Longest distance from the center of each body to its surface, in radii. */
  readonly reach?: ArrayLike<number>;
  /** Closest distance to the center of each body when the camera turns around it, in radii. */
  readonly closest?: ArrayLike<number>;
}

/** A view of a body: where the camera is, relative to it. Angles in radians, distance in AU. */
export interface Viewpoint {
  readonly azimuth: number;
  readonly elevation: number;
  readonly distance: number;
}

const HIGHEST_ELEVATION = (89 * Math.PI) / 180;
/** Lowest height over a surface, compared with the radius of the body. */
const LOWEST_HEIGHT = 0.06;
/** Heights, in radii, where the camera starts to look at the horizon and where it fully does. */
const HORIZON_FROM = 0.75;
const HORIZON_FULL = 0.1;
/** Angle between the center of the view and the horizon. */
const HORIZON_PLACE = (9 * Math.PI) / 180;
/** Longest distance to the body in the center, in AU. */
const FARTHEST = 400;
/** Seconds that the camera needs to follow most of a movement of the user. */
const RESPONSE = 0.11;
/** Seconds for each unit of a journey, and limits of the whole duration. */
const PACE = 0.42;
const SHORTEST_JOURNEY = 1.4;
const LONGEST_JOURNEY = 7;
/** Seconds that a body needs to start or stop pushing the camera away. */
const PUSH_RESPONSE = 0.5;

/** What the camera looks at: a body, or a point at a fixed distance from it. */
interface Anchor {
  readonly body: number;
  readonly offset: Position;
}

interface Travel {
  readonly from: Anchor;
  readonly to: number;
  readonly start: Viewpoint;
  /** Calculated for each frame, because the light and the body change during the journey. */
  readonly arrive: () => Viewpoint;
  readonly path: Journey;
  readonly duration: number;
  time: number;
}

const ease = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
const clamp = (value: number, low: number, high: number) => Math.min(Math.max(value, low), high);
/** The same angle, at most half a turn away from another one. */
const nearestTurn = (angle: number, other: number) =>
  angle - 2 * Math.PI * Math.round((angle - other) / (2 * Math.PI));

/**
 * The camera of the user. It turns around a body and follows it, or travels to another one. It does
 * not know about the page or the graphics card, and every value is in double precision.
 */
export class Navigator {
  /** Position of the camera in AU, after `update`. */
  readonly camera: [number, number, number] = [0, 0, 0];
  /** What the camera turns around, in AU. In a journey it moves from one body to the other. */
  readonly center: [number, number, number] = [0, 0, 0];
  /** Unit vector from the camera to the center of the view. */
  readonly forward: [number, number, number] = [1, 0, 0];
  /** Distance from the camera to the closest surface or air, in AU. */
  nearest = 1;
  /** Movements that the user asked for. */
  commands = 0;
  /** People who prefer less movement go directly to the end of each journey. */
  reducedMotion: () => boolean = () => false;
  private readonly bodies: Surroundings;
  private anchor: Anchor = { body: 0, offset: [0, 0, 0] };
  private travel: Travel | null = null;
  // The view follows the goal with a short delay.
  private view: Viewpoint;
  private goal: Viewpoint;
  /** What is left of the movement of the center after an interrupted journey, in AU. */
  private drift: [number, number, number] = [0, 0, 0];
  /** How much each body pushes the camera, from 0 for the one it turns around to 1. */
  private readonly push: Float64Array;
  /** The center is on its way to the center of a body. See `transfer`. */
  private returning = false;

  constructor(bodies: Surroundings, focus: number, viewpoint: Viewpoint) {
    this.bodies = bodies;
    this.anchor = { body: focus, offset: [0, 0, 0] };
    this.view = this.goal = viewpoint;
    this.push = new Float64Array(bodies.count).fill(1);
    this.push[focus] = 0;
  }

  /** The body that the camera follows, or the one at the end of the journey. */
  get focus(): number {
    return this.travel?.to ?? this.anchor.body;
  }

  /** True when the camera is exactly around a body, and not in an interrupted journey. */
  get centered(): boolean {
    return !this.travel && this.anchor.offset.every((v) => v === 0);
  }

  /** True when the view depends on the place of a body. */
  uses(body: number): boolean {
    const { travel, anchor } = this;
    return travel ? travel.to === body || travel.from.body === body : anchor.body === body;
  }

  get travelling(): boolean {
    return this.travel !== null;
  }

  /** Calculates the view at the end of the journey, if there is one. */
  get arrival(): (() => Viewpoint) | null {
    return this.travel?.arrive ?? null;
  }

  get viewpoint(): Viewpoint {
    return this.view;
  }

  /** Distance to the center of the view, in AU. */
  get distance(): number {
    return this.view.distance;
  }

  /** Radius of the body in the center, or zero when the center is an empty point. */
  private get solidRadius(): number {
    return this.centered ? (this.bodies.radii[this.anchor.body] ?? 0) : 0;
  }

  /** Goes to a view without a journey. */
  jump(body: number, viewpoint: Viewpoint): void {
    this.travel = null;
    this.drift = [0, 0, 0];
    this.returning = false;
    this.anchor = { body, offset: [0, 0, 0] };
    this.push.fill(1);
    this.push[body] = 0;
    this.view = this.goal = { ...viewpoint, distance: this.limit(viewpoint.distance) };
  }

  /**
   * Starts a journey from the current view, also in the middle of another one. `slowness` makes it
   * longer than the ones that the user asks for.
   */
  travelTo(body: number, arrive: () => Viewpoint, slowness = 1): void {
    const viewpoint = arrive();
    if (this.reducedMotion()) {
      this.jump(body, viewpoint);
      return;
    }
    const from = this.currentAnchor();
    this.drift = [0, 0, 0];
    this.returning = false;
    const start = this.view;
    const a = this.locate(from);
    const b = this.locate({ body, offset: [0, 0, 0] });
    const apart = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    const path = planJourney(apart, start.distance, viewpoint.distance);
    this.travel = {
      from,
      to: body,
      start,
      arrive,
      path,
      duration: slowness * clamp(path.length * PACE, SHORTEST_JOURNEY, LONGEST_JOURNEY),
      time: 0,
    };
  }

  /**
   * Stops the journey where it is, without a jerk. The camera then turns around that empty point,
   * and obeys the user from the same moment.
   */
  interrupt(): void {
    this.commands += 1;
    const { travel } = this;
    if (!travel) return;
    const moment = 1e-3;
    const now = this.sample(travel, travel.time);
    const next = this.sample(travel, travel.time + moment / travel.duration);
    // The same speed as before, which then fades like the movements of the user.
    const rest = (a: number, b: number) => ((b - a) / moment) * RESPONSE;
    this.anchor = this.attach(now.center);
    this.drift = [0, 1, 2].map((k) => rest(now.center[k] ?? 0, next.center[k] ?? 0)) as [
      number,
      number,
      number,
    ];
    this.goal = {
      azimuth: now.view.azimuth + rest(now.view.azimuth, next.view.azimuth),
      elevation: now.view.elevation + rest(now.view.elevation, next.view.elevation),
      distance:
        now.view.distance *
        Math.exp(rest(Math.log(now.view.distance), Math.log(next.view.distance))),
    };
    this.travel = null;
  }

  /**
   * A body is now part of another one, which the camera follows from the place where it is. It then
   * moves its center to it.
   */
  transfer(to: number): void {
    if (this.travel) {
      this.anchor = this.currentAnchor();
      this.travel = null;
    }
    const [x, y, z] = this.locate(this.anchor);
    const { positions } = this.bodies;
    const offset = [
      x - (positions[3 * to] ?? 0),
      y - (positions[3 * to + 1] ?? 0),
      z - (positions[3 * to + 2] ?? 0),
    ] as const;
    this.anchor = { body: to, offset };
    this.drift = [-offset[0], -offset[1], -offset[2]];
    this.returning = true;
    const lowest = 1.4 * this.lowest(to);
    this.goal = { ...this.goal, distance: Math.max(this.goal.distance, lowest) };
  }

  /**
   * After a change of its size, moves until the body in the center has a good size again. The limits
   * are in radii.
   */
  reframe(near = 2.6, far = 9): void {
    const radius = this.solidRadius;
    if (radius === 0) return;
    const distance = clamp(this.goal.distance, near * radius, Math.max(far * radius, 1e-6));
    this.goal = { ...this.goal, distance: this.limit(distance) };
  }

  /** Turns around the center. `x` and `y` are the angles that the pointer moved on the screen. */
  rotate(x: number, y: number): void {
    this.interrupt();
    // Close to a surface, the ground follows the pointer instead of turning too fast.
    const radius = this.solidRadius;
    const height = this.view.distance - radius;
    const gain = radius > 0 ? Math.min(height / radius, 2.6) : 2.6;
    this.goal = {
      ...this.goal,
      azimuth: this.goal.azimuth - x * gain,
      elevation: clamp(this.goal.elevation + y * gain, -HIGHEST_ELEVATION, HIGHEST_ELEVATION),
    };
  }

  /** Turns slowly around the center without the user, if there is no journey. */
  turn(angle: number): void {
    if (this.travel) return;
    this.goal = { ...this.goal, azimuth: this.goal.azimuth + angle };
  }

  /** Moves to a distance from the center without the user, if there is no journey. */
  approach(distance: number): void {
    if (this.travel) return;
    this.goal = { ...this.goal, distance: this.limit(distance) };
  }

  /** Moves to a view without the user, if there is no journey. */
  guide(view: Viewpoint): void {
    if (this.travel) return;
    this.goal = { ...view, distance: this.limit(view.distance) };
  }

  /** Changes the height over the surface by a factor, so the approach becomes slower near it. */
  zoom(factor: number): void {
    this.interrupt();
    const radius = this.solidRadius;
    const distance = radius + (this.goal.distance - radius) * factor;
    this.goal = { ...this.goal, distance: this.limit(distance) };
  }

  /** Moves the camera by some real seconds. The bodies must already be in their new places. */
  update(seconds: number): void {
    const center = this.travel ? this.follow(this.travel, seconds) : this.settle(seconds);
    const { azimuth, elevation, distance } = this.view;
    const flat = Math.cos(elevation);
    const direction = [
      Math.cos(azimuth) * flat,
      Math.sin(azimuth) * flat,
      Math.sin(elevation),
    ] as const;
    for (let k = 0; k < 3; k += 1) {
      this.center[k] = center[k] ?? 0;
      this.camera[k] = (center[k] ?? 0) + (direction[k] ?? 0) * distance;
      this.forward[k] = -(direction[k] ?? 0);
    }
    this.avoidBodies(seconds);
    this.lookAtHorizon();
  }

  /**
   * Close to the ground, looks up from the center of the body until the horizon is in the view. It
   * depends only on the position, so it is also continuous during a journey.
   */
  private lookAtHorizon(): void {
    const { positions, radii } = this.bodies;
    const { camera, forward } = this;
    const measure = (body: number) => {
      const to = [0, 1, 2].map((k) => (positions[3 * body + k] ?? 0) - (camera[k] ?? 0));
      const distance = Math.hypot(...to);
      const ahead = to.reduce((sum, v, k) => sum + v * (forward[k] ?? 0), 0) / distance;
      return { ahead, ratio: distance / (radii[body] ?? 0) };
    };
    const [a, b] = [measure(this.anchor.body), measure(this.focus)];
    const { ahead, ratio } = a.ratio < b.ratio ? a : b;
    if (!(ratio > 1)) return;
    const low = smooth(Math.log(HORIZON_FROM), Math.log(HORIZON_FULL), Math.log(ratio - 1));
    const share = low * smooth(0.9, 0.999, ahead);
    const flat = Math.hypot(forward[0], forward[1]);
    if (share === 0 || flat === 0) return;
    const angle = share * Math.max(Math.asin(1 / ratio) - HORIZON_PLACE, 0);
    const [c, s] = [Math.cos(angle), Math.sin(angle)];
    const [x, y, z] = forward;
    // The vertical of the image, perpendicular to the view.
    const up = [(-z * x) / flat, (-z * y) / flat, flat] as const;
    for (let k = 0; k < 3; k += 1) forward[k] = (forward[k] ?? 0) * c + (up[k] ?? 0) * s;
  }

  private limit(distance: number): number {
    const { body } = this.anchor;
    const { radii, closest } = this.bodies;
    const near = (radii[body] ?? 0) * (closest?.[body] ?? 0);
    const lowest = this.centered ? Math.max(this.lowest(body), near) : 0;
    return clamp(distance, lowest + 1e-9, FARTHEST);
  }

  /** Shortest distance to the center of a body, in AU. */
  private lowest(body: number): number {
    const { radii, air, reach } = this.bodies;
    const ground = (reach?.[body] ?? 1) * (1 + LOWEST_HEIGHT);
    return (radii[body] ?? 0) * Math.max(ground, 1 + 1.3 * (air?.[body] ?? 0));
  }

  private locate({ body, offset }: Anchor): Position {
    const { positions } = this.bodies;
    return [
      (positions[3 * body] ?? 0) + offset[0],
      (positions[3 * body + 1] ?? 0) + offset[1],
      (positions[3 * body + 2] ?? 0) + offset[2],
    ];
  }

  /** Movement of the camera when it follows a body. Returns the center of the view. */
  private settle(seconds: number): Position {
    const share = this.reducedMotion() ? 1 : 1 - Math.exp(-seconds / RESPONSE);
    const { view, goal } = this;
    const radius = this.solidRadius;
    const height = Math.log(Math.max(view.distance - radius, 1e-12));
    const wanted = Math.log(Math.max(goal.distance - radius, 1e-12));
    this.view = {
      azimuth: view.azimuth + (goal.azimuth - view.azimuth) * share,
      elevation: view.elevation + (goal.elevation - view.elevation) * share,
      distance: radius + Math.exp(height + (wanted - height) * share),
    };
    if (this.drift.some((v) => v !== 0)) {
      const { body, offset } = this.anchor;
      const moved = offset.map((v, k) => v + (this.drift[k] ?? 0) * share);
      this.anchor = { body, offset: moved as unknown as Position };
      // Much less than a pixel. On the way to a body, the end is a very small jump to its center.
      const least = (this.returning ? 1e-6 : 1e-9) * view.distance;
      const left = share > 0.999 || Math.hypot(...this.drift) < least ? 0 : 1 - share;
      this.drift = this.drift.map((v) => v * left) as [number, number, number];
      if (left === 0 && this.returning) this.anchor = { body, offset: [0, 0, 0] };
      if (left === 0) this.returning = false;
    }
    return this.locate(this.anchor);
  }

  /** Movement of the camera during a journey. Returns the center of the view. */
  private follow(travel: Travel, seconds: number): Position {
    travel.time += seconds / travel.duration;
    const { center, view } = this.sample(travel, travel.time);
    this.view = this.goal = view;
    if (travel.time >= 1) {
      this.anchor = { body: travel.to, offset: [0, 0, 0] };
      this.travel = null;
    }
    return center;
  }

  /** The view at a moment of a journey, from 0 to 1, with the bodies where they are now. */
  private sample(travel: Travel, time: number): { center: Position; view: Viewpoint } {
    const { start, path } = travel;
    const done = ease(clamp(time, 0, 1));
    const { share, distance } = path.at(done * path.length);
    const end = travel.arrive();
    const turn = nearestTurn(end.azimuth, start.azimuth) - start.azimuth;
    const a = this.locate(travel.from);
    const b = this.locate({ body: travel.to, offset: [0, 0, 0] });
    return {
      center: [
        a[0] + (b[0] - a[0]) * share,
        a[1] + (b[1] - a[1]) * share,
        a[2] + (b[2] - a[2]) * share,
      ],
      view: {
        azimuth: start.azimuth + turn * done,
        elevation: start.elevation + (end.elevation - start.elevation) * done,
        distance,
      },
    };
  }

  /** Where the center is now, as an anchor. */
  private currentAnchor(): Anchor {
    const { travel } = this;
    return travel ? this.attach(this.sample(travel, travel.time).center) : this.anchor;
  }

  /** Relates a point to the closest body, to move with it. */
  private attach(point: Position): Anchor {
    const { positions, count } = this.bodies;
    let body = 0;
    let shortest = Infinity;
    for (let i = 0; i < count; i += 1) {
      if (this.bodies.radii[i] === 0) continue; // There is no body in this place.
      const distance = Math.hypot(
        (positions[3 * i] ?? 0) - point[0],
        (positions[3 * i + 1] ?? 0) - point[1],
        (positions[3 * i + 2] ?? 0) - point[2],
      );
      if (distance < shortest) {
        shortest = distance;
        body = i;
      }
    }
    const base = this.locate({ body, offset: [0, 0, 0] });
    return { body, offset: [point[0] - base[0], point[1] - base[1], point[2] - base[2]] };
  }

  /** Keeps the camera outside of every body, and measures the distance to the closest surface. */
  private avoidBodies(seconds: number): void {
    const { positions, radii, count, air, reach } = this.bodies;
    const { camera } = this;
    // The body in the center does not push: the user chooses the distance to it. The change is
    // gradual, because a journey can start or end very close to a surface.
    const around = this.travel?.to ?? (this.centered ? this.anchor.body : -1);
    const change = 1 - Math.exp(-seconds / PUSH_RESPONSE);
    this.nearest = Infinity;
    for (let i = 0; i < count; i += 1) {
      const radius = radii[i] ?? 0;
      if (radius === 0) continue;
      const dx = camera[0] - (positions[3 * i] ?? 0);
      const dy = camera[1] - (positions[3 * i + 1] ?? 0);
      const dz = camera[2] - (positions[3 * i + 2] ?? 0);
      const distance = Math.hypot(dx, dy, dz);
      const limit = this.lowest(i);
      const push = (this.push[i] ?? 0) + ((i === around ? 0 : 1) - (this.push[i] ?? 0)) * change;
      this.push[i] = push;
      let kept = distance;
      if (distance < 2 * limit) {
        // It starts to push gently at twice the limit, and never lets the camera cross it.
        const pushed = limit + (distance * distance) / (4 * limit);
        kept = Math.max(distance + (pushed - distance) * push, limit);
        const scale = distance > 0 ? kept / distance : 0;
        camera[0] = (positions[3 * i] ?? 0) + dx * scale;
        camera[1] = (positions[3 * i + 1] ?? 0) + dy * scale;
        camera[2] = (positions[3 * i + 2] ?? 0) + (distance > 0 ? dz * scale : kept);
      }
      this.nearest = Math.min(
        this.nearest,
        kept - radius * Math.max(1 + (air?.[i] ?? 0), reach?.[i] ?? 1),
      );
    }
  }
}
