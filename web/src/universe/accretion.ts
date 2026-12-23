import { GRAVITY, LIGHT_SPEED, horizonRadius } from '../sim/core';
import type { DiskReading, DiskStart, Triple } from '../sim/messages';
import type { TimelineView } from '../sim/timeline';

/** Radius of the last stable orbit, where a disk ends, in radii of the horizon. */
export const DISK_EDGE = 3;
/** The part of the energy of the gas that becomes light before the last stable orbit. */
const EFFICIENCY = 1 - Math.sqrt(8 / 9);
/** Light of one solar mass that becomes energy in a day, in Suns. */
const MASS_LIGHT = 5.4033e15;
/** Brightest light that does not push the gas away, in Suns for each solar mass (Eddington). */
const LIMIT = 3.284e4;
/** Of Stefan and Boltzmann, for watts, meters and kelvin. */
const STEFAN = 5.670374419e-8;
const SUN_WATTS = 3.828e26;
const METERS_PER_AU = 149_597_870_700;

/** What the disk of a black hole looks like. Everything that its image needs is here. */
export interface Disk {
  /** Identifier of the hole. */
  readonly hole: number;
  /** In solar masses: the one of the disk, and the one inside the horizon. */
  readonly mass: number;
  /** Gas from outside replaces what falls, see `DiskStart`. */
  readonly fed: boolean;
  readonly holeMass: number;
  /** Radius of the last stable orbit and mean radius of the gas, in AU. */
  readonly inner: number;
  readonly radius: number;
  /** Direction of the axis around which it turns. */
  readonly axis: Triple;
  /** What falls into the hole, in solar masses per day. */
  readonly rate: number;
  /** Total light, in Suns. */
  readonly luminosity: number;
  /** The same as a part of the one that would push the gas away. It can be more than one. */
  readonly strength: number;
  /** Of the hottest place, in kelvin. */
  readonly temperature: number;
}

/**
 * Light of the gas that falls into a hole. Above the limit of Eddington, the light cannot leave as
 * fast as the gas falls, and grows only as a logarithm (Shakura and Sunyaev, 1973).
 */
export function lightOf(mass: number, rate: number): Pick<Disk, 'luminosity' | 'strength'> {
  const free = (EFFICIENCY * rate * MASS_LIGHT) / (LIMIT * mass);
  const strength = free > 1 ? 1 + Math.log(free) : free;
  return { luminosity: strength * LIMIT * mass, strength };
}

/** Mean radius of a disk that the user gives to a hole, in radii of the horizon. */
const GIVEN_RADIUS = 6;
/** Heights of the camera over the plane of a new disk that show its shape well, in radians. */
const GOOD_VIEW = [(14 * Math.PI) / 180, (50 * Math.PI) / 180] as const;
/** See "How it falls" in the section "Disk" of docs/physics.md. */
const FALL = 0.01;

/** How bright a disk can be that the user gives to a hole, as a part of the limit of Eddington. */
export const DISK_LEVELS = { none: 0, faint: 0.02, bright: 0.3, brightest: 1 } as const;
export type DiskLevel = keyof typeof DISK_LEVELS;

/**
 * The axis of a disk that the user gives to a hole. Its gas is invented, so its plane is the one of
 * the planets, only inclined as much as needed for a good view of it. Angles of the camera, or null
 * if it is not around the hole.
 */
export function axisFor(view: { azimuth: number; elevation: number } | null): Triple {
  if (!view) return [0, 0, 1];
  const height = Math.abs(view.elevation);
  const incline = Math.min(Math.max(height, GOOD_VIEW[0]), GOOD_VIEW[1]) - height;
  const flat = Math.sin(incline) * (view.elevation < 0 ? -1 : 1);
  return [flat * Math.cos(view.azimuth), flat * Math.sin(view.azimuth), Math.cos(incline)];
}

/** A disk with some light around a hole. Without gas from outside, a small hole swallows it at once. */
export function diskFor(mass: number, strength: number, axis: Triple): DiskStart | null {
  if (strength <= 0) return null;
  const rate = (strength * LIMIT * mass) / (EFFICIENCY * MASS_LIGHT);
  const horizon = horizonRadius(mass);
  const radius = GIVEN_RADIUS * horizon;
  // Specific angular momentum of the circular orbit at that radius, and the time of the fall.
  const momentum = radius * Math.sqrt((GRAVITY * mass) / (radius - 1.5 * horizon));
  const time = momentum ** 3 / (FALL * (GRAVITY * mass) ** 2);
  return { mass: rate * time, radius, axis, fed: true };
}

/** The level of a disk that the user gave, or null for one that has another origin. */
export function levelOf(disk: Pick<Disk, 'strength' | 'fed'> | null): DiskLevel | null {
  if (!disk) return 'none';
  if (!disk.fed) return null;
  const levels = Object.keys(DISK_LEVELS) as DiskLevel[];
  return levels.find((level) => Math.abs(disk.strength / DISK_LEVELS[level] - 1) < 0.1) ?? null;
}

/**
 * How hot a disk is at a radius, compared with (3 G M rate / (8 pi sigma inner^3))^(1/4).
 * `radii` are radii of the horizon. The largest value is 0.488.
 */
export const heatAt = (radii: number): number =>
  radii <= DISK_EDGE ? 0 : ((DISK_EDGE / radii) ** 3 * (1 - Math.sqrt(DISK_EDGE / radii))) ** 0.25;
export const MOST_HEAT = heatAt((DISK_EDGE * 49) / 36);

/** Temperature of the hottest place of a disk with this light, in kelvin. */
export function temperatureOfDisk(mass: number, luminosity: number): number {
  // 3 G M rate / (8 pi inner^3), with the rate that gives this light to a hole of 2 G M / c^2.
  const rate = (luminosity * SUN_WATTS) / EFFICIENCY; // times c^2
  const inner = DISK_EDGE * horizonRadius(mass);
  const gravity = (GRAVITY * mass) / LIGHT_SPEED ** 2; // in AU
  const flux = (3 * gravity * rate) / (8 * Math.PI * inner ** 3 * METERS_PER_AU ** 2);
  return MOST_HEAT * (flux / STEFAN) ** 0.25;
}

/**
 * Light on screen of a disk, from its part of the limit of Eddington. It always grows with it, but
 * less than the real one, which changes too much for a screen.
 */
export const shownLight = (strength: number): number => {
  const eased = strength ** 0.7;
  return (2.2 * eased) / (1 + eased);
};

/** Describes a disk from what the simulation says. `whole` is the mass of the hole with it. */
export function describeDisk(
  { id, mass, momentum, radius, rate, fed = false }: DiskReading,
  whole: number,
): Disk {
  const holeMass = Math.max(whole - mass, 0);
  const size = Math.hypot(...momentum);
  const light = lightOf(whole, rate);
  return {
    hole: id,
    mass,
    fed,
    holeMass,
    inner: DISK_EDGE * horizonRadius(whole),
    radius,
    axis: size > 0 ? (momentum.map((v) => v / size) as unknown as Triple) : [0, 0, 1],
    rate,
    ...light,
    temperature: temperatureOfDisk(whole, light.luminosity),
  };
}

/** The disks at the moment on screen. */
export function disksAt({ from, to, fraction }: TimelineView): readonly Disk[] {
  if (to.disks.length === 0) return [];
  const { ids, mass } = to.bodies.massive;
  return to.disks.flatMap((disk) => {
    const place = ids.indexOf(disk.id);
    if (place < 0) return [];
    // Until the first gas arrives, there was a disk without mass.
    const before = from.disks.find(({ id }) => id === disk.id) ?? { ...disk, mass: 0, rate: 0 };
    const between = (a: number, b: number) => a + (b - a) * fraction;
    const now = {
      ...disk,
      mass: between(before.mass, disk.mass),
      radius: between(before.radius, disk.radius),
      rate: between(before.rate, disk.rate),
    };
    return [describeDisk(now, mass[place] ?? 0)];
  });
}

/**
 * How much of a new disk is visible, from 0 to 1. The simulation adds all the gas that falls to the
 * whole disk at once. In reality it needs a part of an orbit to spread, and here it has this one.
 */
export const SPREADING = 0.25;

/** Remembers when each disk appeared. */
export class DiskGrowth {
  private readonly born = new Map<number, number>();
  private started = false;

  /** Call it for each moment on screen, in days. The disks of the first one were always there. */
  update(disks: readonly Disk[], time: number): void {
    for (const hole of this.born.keys()) {
      if (!disks.some((disk) => disk.hole === hole)) this.born.delete(hole);
    }
    for (const { hole, fed } of disks) {
      // Nor do the ones that the user gives have to grow.
      if (!this.born.has(hole)) this.born.set(hole, this.started && !fed ? time : -Infinity);
    }
    this.started = true;
  }

  of({ hole, radius, holeMass }: Disk, time: number): number {
    const orbit = 2 * Math.PI * Math.sqrt(radius ** 3 / (GRAVITY * holeMass));
    const part = (time - (this.born.get(hole) ?? -Infinity)) / (SPREADING * orbit);
    // The time goes back with an undo, and then the disk was there.
    return part < 0 ? 1 : Math.min(part, 1);
  }
}

/** How the colors of the disks are chosen. See "Disk of a black hole" in docs/rendering.md. */
export type DiskColors = 'cinematic' | 'physical';

/** Largest speed of the inner edge on screen, in radians for each second. */
const FASTEST_TURN = 1.15;
/** Turn of the last stable orbit while light crosses a horizon radius. */
const EDGE_PACE = Math.sqrt(1 / (2 * DISK_EDGE ** 3));

/**
 * How much the image of a disk advances, in the time that light needs to cross the radius of the
 * horizon. `days` is the simulated time. When the real speed would be too fast to be seen, the whole
 * disk turns slower, and the relation between its radii stays the real one.
 */
export function turnDisk(days: number, seconds: number, radius: number): number {
  const real = (Math.max(days, 0) * LIGHT_SPEED) / radius;
  return Math.min(real, (FASTEST_TURN / EDGE_PACE) * seconds);
}
