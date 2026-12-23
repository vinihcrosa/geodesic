import { LIGHT_SPEED } from '../sim/core';
import type { Triple } from '../sim/messages';
import type { World } from '../universe/world';

/** Another hole has to look this much larger to become the one that bends light. */
const CLEARLY = 1.25;
/** Time to change between the speeds of two bodies that the camera follows, in seconds. */
const EASING = 1.4;
/** Changes of place faster than this part of the speed of light are jumps, and not movements. */
const FASTEST = 0.95;

const ease = (t: number) => t * t * (3 - 2 * t);

/**
 * Chooses the black hole that bends light, and measures how fast the camera moves around it.
 *
 * A camera that follows a body has its velocity. The sky then moves forward and becomes bluer in
 * front of it. The user can also turn the camera around, but that is not a movement in space.
 */
export class LensGuide {
  /** Place of the hole in the list of bodies, or -1. */
  hole = -1;
  private readonly world: World;
  /** Places and velocities of the bodies, in AU and as a part of the speed of light. */
  private readonly before: Float64Array;
  private readonly velocities: Float64Array;
  private time = NaN;
  private focus = -1;
  private readonly from: [number, number, number] = [0, 0, 0];
  private readonly current: [number, number, number] = [0, 0, 0];
  private progress = 1;

  constructor(world: World) {
    this.world = world;
    this.before = Float64Array.from(world.positions);
    this.velocities = new Float64Array(world.positions.length);
  }

  /** The hole that the user chose, or the largest one. `sizes` are the radii of the bodies in pixels. */
  choose(sizes: (slot: number) => number): number {
    const { bodies, bending, roster } = this.world;
    const isHole = (i: number) => bodies[i]?.kind === 'black-hole' && bodies[i].id !== '';
    const chosen = bending > 0 ? roster.find(bending) : -1;
    if (isHole(chosen) && this.world.exists(chosen)) return (this.hole = chosen);
    if (!isHole(this.hole)) this.hole = -1;
    bodies.forEach((_, i) => {
      if (!isHole(i) || i === this.hole) return;
      if (this.hole < 0 || sizes(i) > CLEARLY * sizes(this.hole)) this.hole = i;
    });
    return this.hole;
  }

  /** Measures the velocities, from the places in two moments of the simulation. */
  measure(): void {
    const { world, before, velocities } = this;
    const time = world.simulation.timeline.time;
    const passed = time - this.time;
    if (passed === 0) return;
    this.time = time;
    for (let i = 0; i < velocities.length; i += 3) {
      const change = [0, 1, 2].map((k) => {
        const now = world.positions[i + k] ?? 0;
        const last = before[i + k] ?? 0;
        before[i + k] = now;
        return (now - last) / passed / LIGHT_SPEED;
      });
      if (Number.isFinite(passed) && Math.hypot(...change) < FASTEST) velocities.set(change, i);
    }
  }

  /** Velocity of a body from the hole. */
  private velocity(slot: number): Triple {
    const { velocities, hole } = this;
    const own = (k: number) => (velocities[3 * slot + k] ?? 0) - (velocities[3 * hole + k] ?? 0);
    return slot < 0 || hole < 0 ? [0, 0, 0] : [own(0), own(1), own(2)];
  }

  /** Velocity of the camera. With `still`, for people who prefer less movement, it is zero. */
  follow(focus: number, seconds: number, still: boolean): Triple {
    if (focus !== this.focus) {
      this.current.forEach((v, k) => (this.from[k] = v));
      this.progress = this.focus < 0 ? 1 : 0;
      this.focus = focus;
    }
    this.progress = Math.min(this.progress + seconds / EASING, 1);
    const part = ease(this.progress);
    const goal: Triple = still ? [0, 0, 0] : this.velocity(focus);
    goal.forEach((v, k) => (this.current[k] = (this.from[k] ?? 0) * (1 - part) + v * part));
    return this.current;
  }

  /**
   * Moves a body to the place where it was when its light left. The camera sees it from its own
   * movement, and a body that goes with the camera stays in front of it.
   */
  delay(slot: number, relative: Float64Array): void {
    const strength = Math.hypot(...this.current);
    if (strength < 1e-7 || slot === this.hole) return;
    const own = this.velocity(slot);
    const goal = Math.hypot(...this.velocity(this.focus));
    const part = goal > 0 ? Math.min(strength / goal, 1) : 1;
    const at = 3 * slot;
    let [along, square, speed] = [0, 0, 0];
    for (let k = 0; k < 3; k += 1) {
      const [p, v] = [relative[at + k] ?? 0, own[k] ?? 0];
      along += p * v;
      square += p * p;
      speed += v * v;
    }
    // The light crosses the distance in the same time as the body went from there to here.
    const time = (Math.sqrt(along * along + square * (1 - speed)) - along) / (1 - speed);
    for (let k = 0; k < 3; k += 1) {
      relative[at + k] = (relative[at + k] ?? 0) - part * time * (own[k] ?? 0);
    }
  }
}
