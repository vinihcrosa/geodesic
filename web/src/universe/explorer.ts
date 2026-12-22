import { GRAVITY } from '../sim/core';
import { readBody } from '../sim/diagnostics';
import { describeGroup } from '../sim/orbit-path';
import type { KnownBody } from '../sim/systems';
import type { World } from './world';

/** Farther than this from the Sun, the camera sees the whole system and not the Sun, in AU. */
const SYSTEM_VIEW = 1;
/** Turn of the camera before the user takes control, in radians per second. */
const DRIFT = 0.012;

/** Place of the body on the page behind the title, from the center to the right and up. */
const TITLE_SHIFT = [0.13, 0.07] as const;

/** What changes while the user looks at a body. */
export interface BodyMotion {
  /** Distance to the center of the body that it orbits, in AU, and speed around it, in AU per day. */
  readonly distance: number;
  readonly speed: number;
  /** Duration of an orbit, in days. */
  readonly period: number;
  /** Distance to the Sun, in AU. */
  readonly fromSun: number;
}

/** What the interface needs from the world: the bodies, where the camera goes and their motion. */
export class Explorer {
  private hiddenLines = false;
  private presenting = false;
  private framing = 0;
  private readonly world: World;
  /** Destination of the current journey, with -1 for the whole system. */
  private destination = -1;

  constructor(world: World) {
    this.world = world;
  }

  /** True without names and orbits, for clean images. */
  get clean(): boolean {
    return this.hiddenLines || this.presenting;
  }

  setClean(clean: boolean): void {
    this.hiddenLines = clean;
  }

  /** Behind the title of the application, the camera turns slowly and leaves place for the text. */
  setPresenting(presenting: boolean): void {
    this.presenting = presenting;
    if (presenting) this.framing = 1;
  }

  /** Movement of the image to the right and up, as a part of the page. */
  get shift(): readonly [number, number] {
    const part = this.framing * this.framing * (3 - 2 * this.framing);
    return [TITLE_SHIFT[0] * part, TITLE_SHIFT[1] * part];
  }

  get bodies(): readonly KnownBody[] {
    return this.world.bodies;
  }

  /** Index of the body in the center, or -1 when the camera sees the whole system. */
  get focus(): number {
    const { navigator } = this.world;
    if (navigator.travelling) return this.destination;
    return navigator.focus === 0 && navigator.distance > SYSTEM_VIEW ? -1 : navigator.focus;
  }

  visit(index: number): void {
    if (index < 0) {
      this.visitSystem();
      return;
    }
    this.destination = index;
    this.world.visit(index);
  }

  visitSystem(): void {
    this.destination = -1;
    this.world.visitSystem();
  }

  update(seconds: number): void {
    const { navigator } = this.world;
    const still = navigator.reducedMotion();
    if (this.presenting && !still) navigator.turn(DRIFT * seconds);
    if (!this.presenting) this.framing = still ? 0 : Math.max(this.framing - seconds / 1.6, 0);
  }

  /** How many times larger than the real size a body is on screen. */
  enlargement(index: number): number {
    return (this.world.radii[index] ?? 0) / (this.bodies[index]?.radius ?? 1);
  }

  /** The motion of a body, or null for the Sun and before the first state of the simulation. */
  motion(index: number): BodyMotion | null {
    const { state, parents, positions } = this.world;
    const parent = parents[index] ?? -1;
    if (!state || parent < 0) return null;
    const body = readBody(state, 'massive', index);
    const other = readBody(state, 'massive', parent);
    const apart = (i: number) =>
      Math.hypot(
        ...[0, 1, 2].map((k) => (positions[3 * index + k] ?? 0) - (positions[3 * i + k] ?? 0)),
      );
    const orbit = describeGroup(state, parents, positions, index);
    // Half of the longest axis, from the energy of the orbit.
    const axis =
      1 / (2 / Math.hypot(...orbit.position) - Math.hypot(...orbit.velocity) ** 2 / orbit.mu);
    return {
      distance: apart(parent),
      speed: Math.hypot(...body.velocity.map((v, k) => v - (other.velocity[k] ?? 0))),
      period: axis > 0 ? 2 * Math.PI * Math.sqrt(axis ** 3 / orbit.mu) : Infinity,
      fromSun: apart(0),
    };
  }
}

/** Gravity on the surface of a body compared with the one of the Earth. */
export function surfaceGravity(body: KnownBody, earth: KnownBody): number {
  const pull = ({ mass, radius }: KnownBody) => (GRAVITY * mass) / radius ** 2;
  return pull(body) / pull(earth);
}
