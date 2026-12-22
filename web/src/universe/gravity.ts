import { GRAVITY } from '../sim/core';
import type { Triple } from '../sim/messages';
import type { World } from './world';

/** From AU per day squared to m/s², and from AU² per day squared to J/kg. */
const METERS = 149_597_870_700;
const DAY = 86_400;
export const ACCELERATION = METERS / DAY ** 2;
export const POTENTIAL = (METERS / DAY) ** 2;

/**
 * Strengths at the two ends of the scale of the views, as powers of ten in m/s²: from the Sun's pull
 * beyond Neptune to the surface of the Sun. The scale is logarithmic, because no linear one can show
 * both. What is weaker or stronger has the color of the end.
 */
export const STRENGTH_RANGE = [-6, 3] as const;

/** Place of a strength in m/s² on that scale, from 0 to 1. */
export function strengthLevel(strength: number): number {
  const [from, to] = STRENGTH_RANGE;
  const level = (Math.log10(Math.max(strength, Number.MIN_VALUE)) - from) / (to - from);
  return Math.min(Math.max(level, 0), 1);
}

/** Numbers of each body in `places` and in `sizes`. */
export const SOURCE_VALUES = 4;

/**
 * Up to this distance on screen, in visible radii, the field of a planet has the scale of the planet.
 * The moons are drawn inside it: it is the place of 80 real radii, see `spreadDistance`.
 */
const OWN_SCALE = 11.2;
/** From this multiple of it, distances are the real ones. */
const RETURN = 2.2;
/** The same for stars, whose planets are drawn at their real distance, in visible radii. */
const STAR_SCALE = [1, 2.6] as const;
/** As `NEAR` and `DISTANCE_POWER` of the moons: 3 radii, and 1 / 0.4 - 1. */
const NEAR = Math.log2(3);
const BEND = 1.5;
/** A place that no distance reaches, so that every one is real. As a logarithm. */
const NOWHERE = -60;

/** Closer than this, in visible radii, a place belongs to a body. See `realPlace`. */
const NEXT = 3;

/** Smallest radius of a moon on the page, in pixels, that has its own field in the image. */
const SMALLEST_MOON = 0.3;

/** Gravity at one place, with real values. */
export interface FieldReading {
  /** In m/s². */
  readonly strength: number;
  /** In J/kg, negative. */
  readonly potential: number;
  /** Unit vector of the attraction, as it is drawn. */
  readonly direction: Triple;
  /** Place in the list of the body that attracts more, or -1. */
  readonly main: number;
  /** Distance to its center, in AU. */
  readonly distance: number;
}

/**
 * The gravity of the massive bodies at any place of the image.
 *
 * It reads the world and changes nothing in it. The masses are the real ones. In cinematic mode
 * bodies are enlarged and moons are drawn farther away, so the field around each body has the same
 * scale as the body: on the surface that is drawn, it has the value of the real surface, and where a
 * moon is drawn, the one of the real distance of the moon. Far from the body, distances are real.
 * In real mode they always are.
 *
 * `render/gravity/field.ts` does the same calculation on the graphics card, from these arrays.
 */
export class GravityField {
  /** Bodies in the arrays. The heaviest ones come first. */
  count = 0;
  /** Place on screen of each body, in AU, and its mass multiplied by the constant of gravity. */
  readonly places: Float64Array;
  /**
   * Logarithms (base 2) of the visible radius and the real one, and of the distances on screen where
   * its own scale starts to end and where it has ended.
   */
  readonly sizes: Float64Array;
  /** Visible radius of each body, in AU. */
  readonly radii: Float64Array;
  /** Place in the list of the world. */
  readonly slots: Int32Array;
  private readonly world: World;
  private readonly capacity: number;

  constructor(world: World) {
    this.world = world;
    this.capacity = world.bodies.length;
    this.places = new Float64Array(SOURCE_VALUES * this.capacity);
    this.sizes = new Float64Array(SOURCE_VALUES * this.capacity);
    this.radii = new Float64Array(this.capacity);
    this.slots = new Int32Array(this.capacity).fill(-1);
  }

  /** Most bodies that it can have. */
  get room(): number {
    return this.capacity;
  }

  /**
   * Reads the bodies on screen. With a camera and the angle of a pixel of the page, a moon that is
   * too small to be seen is added to its planet.
   */
  update(camera?: Triple, pixelAngle = 0): void {
    const { world, places, sizes, radii, slots } = this;
    const { roster, scale } = world;
    const merged = new Map<number, number>();
    const kept: { slot: number; mass: number }[] = [];
    for (const slot of world.state ? roster.massiveSlots : []) {
      const body = roster.bodies[slot];
      if (!body || !(body.mass > 0) || !world.exists(slot)) continue;
      const planet = roster.centers[slot] ?? -1;
      if (camera && planet >= 0 && world.exists(planet)) {
        const size = (world.radii[slot] ?? 0) / this.distanceTo(slot, camera);
        if (size < SMALLEST_MOON * pixelAngle) {
          merged.set(planet, (merged.get(planet) ?? 0) + body.mass);
          continue;
        }
      }
      kept.push({ slot, mass: body.mass });
    }
    // The order does not change while the masses do not.
    kept.sort((a, b) => b.mass - a.mass || a.slot - b.slot);
    this.count = kept.length;
    kept.forEach(({ slot, mass }, i) => {
      const k = SOURCE_VALUES * i;
      slots[i] = slot;
      for (let axis = 0; axis < 3; axis += 1) {
        places[k + axis] = world.places[3 * slot + axis] ?? 0;
      }
      places[k + 3] = GRAVITY * (mass + (merged.get(slot) ?? 0));
      const seen = world.radii[slot] ?? 0;
      const real = scale.real[slot] ?? 0;
      radii[i] = seen;
      sizes[k] = Math.log2(seen);
      sizes[k + 1] = Math.log2(real);
      const star = roster.bodies[slot]?.kind === 'star';
      const [from, to] = star ? STAR_SCALE : [OWN_SCALE, OWN_SCALE * RETURN];
      const same = scale.mode === 'real';
      sizes[k + 2] = same ? NOWHERE : Math.log2(from * seen);
      sizes[k + 3] = same ? NOWHERE + 1 : Math.log2(to * seen);
    });
  }

  /** The real distance to a body that the image shows at some distance from its center, in AU. */
  realDistance(index: number, seen: number): number {
    const k = SOURCE_VALUES * index;
    const [visible = 0, real = 0, from = 0, to = 1] = this.sizes.subarray(k, k + SOURCE_VALUES);
    if (seen <= 0) return 0;
    const distance = Math.log2(seen);
    const radii = distance - visible;
    const own = Math.min(radii + BEND * Math.max(radii - NEAR, 0) + real, distance);
    const part = Math.min(Math.max((distance - from) / (to - from), 0), 1);
    const far = part * part * (3 - 2 * part);
    return 2 ** (own + (distance - own) * far);
  }

  /**
   * The attraction at a place of the image, as x, y and z in AU per day squared, and the potential.
   * It is what the graphics card draws.
   */
  sample(x: number, y: number, z: number): [number, number, number, number] {
    const { places, sizes, count } = this;
    const sum: [number, number, number, number] = [0, 0, 0, 0];
    for (let i = 0; i < count; i += 1) {
      const k = SOURCE_VALUES * i;
      const dx = (places[k] ?? 0) - x;
      const dy = (places[k + 1] ?? 0) - y;
      const dz = (places[k + 2] ?? 0) - z;
      const seen = Math.hypot(dx, dy, dz);
      const [pull, depth] = attract(
        places[k + 3] ?? 0,
        this.realDistance(i, seen),
        2 ** (sizes[k + 1] ?? 0),
      );
      if (seen > 0) {
        sum[0] += (pull * dx) / seen;
        sum[1] += (pull * dy) / seen;
        sum[2] += (pull * dz) / seen;
      }
      sum[3] += depth;
    }
    return sum;
  }

  /**
   * The real gravity at the real place that the image shows at a point. Next to a body it is the
   * place at the same number of radii from it.
   */
  read(point: Triple): FieldReading {
    const real = this.realPlace(point);
    const { world } = this;
    const sum = [0, 0, 0];
    let [potential, most, main, distance] = [0, 0, -1, 0];
    // Also the moons that the image adds to their planets.
    for (const slot of world.roster.massiveSlots) {
      if (slot < 0) continue;
      const mass = world.bodies[slot]?.mass ?? 0;
      const offset = [0, 1, 2].map((k) => (world.positions[3 * slot + k] ?? 0) - (real[k] ?? 0));
      const apart = Math.hypot(...offset);
      const [pull, depth] = attract(GRAVITY * mass, apart, world.scale.real[slot] ?? 0);
      potential += depth;
      if (apart > 0) offset.forEach((v, k) => (sum[k] = (sum[k] ?? 0) + (pull * v) / apart));
      if (pull > most) [most, main, distance] = [pull, slot, apart];
    }
    const [x = 0, y = 0, z = 0] = sum;
    const size = Math.hypot(x, y, z);
    return {
      strength: size * ACCELERATION,
      potential: potential * POTENTIAL,
      direction: size > 0 ? [x / size, y / size, z / size] : [0, 0, 0],
      main,
      distance,
    };
  }

  /**
   * The real place, in AU, that the image shows at a point: the same number of radii from a body that
   * is next to it, or else from the one that attracts more there. Where the image has real
   * distances, it is the point itself.
   */
  realPlace(point: Triple): Triple {
    const { places, sizes, slots, world, count } = this;
    let [owner, most, apart, real] = [-1, 0, 0, 0];
    let closest = NEXT;
    for (let i = 0; i < count; i += 1) {
      const k = SOURCE_VALUES * i;
      const seen = Math.hypot(...point.map((v, axis) => (places[k + axis] ?? 0) - v));
      const distance = this.realDistance(i, seen);
      const [pull] = attract(places[k + 3] ?? 0, distance, 2 ** (sizes[k + 1] ?? 0));
      const radii = seen / (this.radii[i] ?? 1);
      // Next to several bodies, the closest one compared with its size.
      if (closest === NEXT ? radii >= NEXT && pull <= most : radii >= closest) continue;
      if (radii < NEXT) closest = radii;
      [owner, most, apart, real] = [i, pull, seen, distance];
    }
    if (apart === 0) return point;
    const slot = slots[owner] ?? 0;
    return [0, 1, 2].map(
      (k) =>
        (world.positions[3 * slot + k] ?? 0) +
        (((point[k] ?? 0) - (places[SOURCE_VALUES * owner + k] ?? 0)) * real) / apart,
    ) as unknown as Triple;
  }

  private distanceTo(slot: number, point: Triple): number {
    const { places } = this.world;
    return Math.hypot(...point.map((v, k) => (places[3 * slot + k] ?? 0) - v));
  }
}

/**
 * Size of the attraction and potential at a real distance from the center of a body, in AU and days.
 * Inside its radius they are the ones of a sphere of uniform density, so both have a limit.
 *
 * Every calculation of the field passes through here, or through `attraction` in
 * `render/gravity/field.ts`. The black hole of Phase 6 needs another law only in these two places.
 */
export function attract(gm: number, distance: number, radius: number): [number, number] {
  if (distance > radius) return [gm / distance ** 2, -gm / distance];
  if (radius <= 0) return [0, 0];
  const part = distance / radius;
  return [(gm * part) / radius ** 2, (-0.5 * gm * (3 - part * part)) / radius];
}
