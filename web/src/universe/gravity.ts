import { GRAVITY, LIGHT_SPEED } from '../sim/core';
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

/** Steps of the numerical integral of `drawnPotential`. */
const INTERVALS = 24;

/** Closer than this, in visible radii, a place belongs to a body. See `realPlace`. */
const NEXT = 3;

/** Two bodies whose masses have at most this ratio have a place of balance in the image. */
const MOST_UNEQUAL = 20;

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
  /**
   * For `drawnPotential`: the distances on screen where the own scale of each body starts to end and
   * where it has ended, in AU, and its value there. The first one is 0 in real scale.
   */
  readonly drawn: Float64Array;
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
    this.drawn = new Float64Array(SOURCE_VALUES * this.capacity);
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
      const kind = roster.bodies[slot]?.kind;
      const star = kind === 'star';
      const [from, to] = star ? STAR_SCALE : [OWN_SCALE, OWN_SCALE * RETURN];
      const same = scale.mode === 'real' || real >= seen;
      sizes[k + 2] = same ? NOWHERE : Math.log2(from * seen);
      sizes[k + 3] = same ? NOWHERE + 1 : Math.log2(to * seen);
      // Next to a star, the lines are spheres around it with any scale, so the real one is enough.
      const round = same || star || kind === 'black-hole';
      const [start, end] = round ? [0, 0] : [from * seen, to * seen];
      const gm = places[k + 3] ?? 0;
      this.drawn.set([start, end, end && -gm / end - this.integrate(i, start, end), 0], k);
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

  /** What the attraction of a body adds up to between two distances on screen. */
  private integrate(index: number, from: number, to: number): number {
    const k = SOURCE_VALUES * index;
    const pull = (seen: number) =>
      attract(this.places[k + 3] ?? 0, this.realDistance(index, seen), 0)[0];
    const step = (to - from) / INTERVALS;
    let sum = 0;
    for (let i = 0; i < INTERVALS; i += 1) {
      const start = from + i * step;
      sum += (step / 6) * (pull(start) + 4 * pull(start + step / 2) + pull(start + step));
    }
    return sum;
  }

  /**
   * The potential of the attraction as it is drawn: its slope on the image is `sample`, so its lines
   * cross the ones of the field at right angles. In real scale it is the real potential. In
   * cinematic scale its shape is useful and its value is not, because distances are enlarged.
   */
  drawnPotential(x: number, y: number, z: number): number {
    const { places, sizes, drawn, radii, count } = this;
    let sum = 0;
    for (let i = 0; i < count; i += 1) {
      const k = SOURCE_VALUES * i;
      const [px = 0, py = 0, pz = 0, gm = 0] = places.subarray(k, k + SOURCE_VALUES);
      const [from = 0, to = 0, start = 0] = drawn.subarray(k, k + SOURCE_VALUES);
      const radius = radii[i] ?? 0;
      const seen = Math.max(Math.hypot(px - x, py - y, pz - z), radius);
      const surface = (gm * radius) / 4 ** (sizes[k + 1] ?? 0);
      if (seen >= to) sum -= gm / seen;
      else if (seen >= from) {
        const width = to - from;
        const part = (seen - from) / width;
        const [first] = attract(gm, this.realDistance(i, from), 0);
        const left = 1 - part;
        sum +=
          left * left * ((1 + 2 * part) * start + part * width * first) +
          part * part * ((3 - 2 * part) * (-gm / to) - (left * width * gm) / to ** 2);
      } else {
        // As `realDistance`: in proportion up to 3 radii, and then with a power.
        const inner = (radii: number) =>
          radii <= 3 ? 1 / radii - 1 / 3 : ((radii / 3) ** -4 - 1) / 12;
        sum += start - surface * (inner(seen / radius) - inner(from / radius));
      }
    }
    return sum;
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
   * The place between the two heaviest bodies where their pulls cancel out on the image, or null when
   * one is so much heavier that the place would be next to the other one.
   */
  balance(): Triple | null {
    const { places, radii, count } = this;
    if (count < 2) return null;
    const [first, second] = [places.subarray(0, 4), places.subarray(4, 8)];
    if ((first[3] ?? 0) > MOST_UNEQUAL * (second[3] ?? 0)) return null;
    const way = [0, 1, 2].map((k) => (second[k] ?? 0) - (first[k] ?? 0));
    const apart = Math.hypot(...way);
    if (apart <= (radii[0] ?? 0) + (radii[1] ?? 0)) return null;
    const at = (part: number) => way.map((v, k) => (first[k] ?? 0) + part * v) as unknown as Triple;
    let [low, high] = [(radii[0] ?? 0) / apart, 1 - (radii[1] ?? 0) / apart];
    // Close to the first body the pull goes back to it, and close to the second one to the second.
    for (let i = 0; i < 40; i += 1) {
      const middle = (low + high) / 2;
      const pull = this.sample(...at(middle));
      const forward = way.reduce((sum, v, k) => sum + v * (pull[k] ?? 0), 0);
      if (forward < 0) low = middle;
      else high = middle;
    }
    return at((low + high) / 2);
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

/** A radius up to this times the one of the horizon is a black hole: the image rounds the radius. */
export const HOLE = 1.001;

/**
 * Size of the attraction and potential at a real distance from the center of a body, in AU and days.
 * Inside its radius they are the ones of a sphere of uniform density, so both have a limit.
 *
 * A body as small as its own horizon is a black hole. It pulls a body at rest less than Newton says,
 * and not at all at the horizon, as someone far away measures it.
 *
 * Every calculation of the field passes through here, or through `attraction` in
 * `render/gravity/field.ts`.
 */
export function attract(gm: number, distance: number, radius: number): [number, number] {
  const horizon = (HOLE * 2 * gm) / LIGHT_SPEED ** 2;
  if (radius > 0 && radius <= horizon) {
    const gap = Math.max(1 - radius / distance, 0);
    return [(gm / distance ** 2) * gap ** 2, -gm / Math.max(distance, radius)];
  }
  if (distance > radius) return [gm / distance ** 2, -gm / distance];
  if (radius <= 0) return [0, 0];
  const part = distance / radius;
  return [(gm * part) / radius ** 2, (-0.5 * gm * (3 - part * part)) / radius];
}
