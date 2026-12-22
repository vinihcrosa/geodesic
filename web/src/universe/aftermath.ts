import { createRandom } from '../random';
import { GRAVITY } from '../sim/core';
import type { Collision, Triple } from '../sim/messages';
import { smooth } from '../smooth';

/** Marks that one body can show at the same time. */
export const MOST_WOUNDS = 8;
/** Marks that are remembered one by one after they stop being drawn, for an undo. */
const MOST_WORN = 400;
/** Impacts whose light and dust can be drawn at the same time. */
export const MOST_BLASTS = 24;

const KILOMETERS_PER_AU = 149_597_870.7;
/** One kilometer per second, in AU per day. */
const KILOMETER_PER_SECOND = 86_400 / KILOMETERS_PER_AU;
/** From solar masses * AU² / day². */
const JOULES = 5.963e42;
/** From the units of the simulation: accelerations in m/s². */
const ACCELERATION = (KILOMETERS_PER_AU * 1000) / 86_400 ** 2;
/** Seconds that rock needs to become dark on screen: a mark, and the surface of a whole world. */
const MARK_COOLING = 9;
const WORLD_COOLING = 26;
const FRAGMENT_COOLING = 11;
/** From this violence on, what is thrown goes around the world or leaves it. */
const LEAVES_GROUND = 0.3;
/** Smoke in the air for each part of the surface that was hit, and seconds that it needs. */
const SOOT = 5;
const SOOT_TIME = 8;
/** How fast heat goes around a world, in radians per second. */
const FRONT_SPEED = 0.9;
/** The image of an impact is over after this time, in seconds. */
export const BLAST_LENGTH = 48;

/** A mark on the surface of a body. */
export interface Wound {
  /** Where it is, along the axes of the body, and its radius as an angle. */
  readonly direction: Triple;
  readonly angle: number;
  /** From 0, cold, to 1, molten, at the moment of the impact. */
  readonly heat: number;
  /** Time of the animation and of the simulation when it appeared. */
  readonly born: number;
  readonly time: number;
}

/** What an impact did to a whole world. */
interface Shock {
  /** Where it starts, along the axes of the body, or null when everything is hot from the start. */
  readonly from: Triple | null;
  readonly heat: number;
  readonly born: number;
  readonly time: number;
}

/** What is still visible of the impacts, with the age of everything in seconds of the animation. */
export interface SavedMarks {
  readonly bodies: readonly {
    readonly id: number;
    readonly fluid: boolean;
    readonly wounds: readonly (Omit<Wound, 'born'> & { readonly age: number })[];
    readonly shocks: readonly (Omit<Shock, 'born'> & { readonly age: number })[];
    readonly worn: readonly { readonly time: number; readonly share: number }[];
  }[];
  readonly embers: readonly {
    readonly id: number;
    readonly heat: number;
    readonly age: number;
    readonly time: number;
  }[];
}

/** The state of the surface of a body now. */
export interface Damage {
  readonly wounds: readonly {
    readonly wound: Wound;
    readonly heat: number;
    readonly age: number;
  }[];
  /** Part of the surface that is molten, and part that became ash and new rock. */
  readonly melt: number;
  readonly ash: number;
  /** Dust and smoke in the air, from 0 to 1. */
  readonly soot: number;
  /** Where the heat of the whole world comes from, and how far it is, as an angle. */
  readonly front: { readonly from: Triple; readonly angle: number } | null;
  /** The body is made of gas: its marks are dark clouds. */
  readonly fluid: boolean;
}

/** The light, sparks and dust of an impact. Lengths are in radii of the body that was hit. */
export interface Blast {
  readonly serial: number;
  /** The body that it follows. */
  readonly anchor: number;
  readonly born: number;
  readonly time: number;
  /** From the center of the body to the place that was hit, and where the other one was going. */
  readonly normal: Triple;
  readonly forward: Triple;
  /**
   * The place that was hit along the axes of the body, when the image turns with the ground. What a
   * larger impact throws leaves the ground behind.
   */
  readonly ground: Triple | null;
  /** Radius of what was hit, as an angle. */
  readonly angle: number;
  /** From 0 to 1: how hot it is, and how much of the world takes part. */
  readonly heat: number;
  readonly violence: number;
  /** Part of the mass of the body that left as dust. */
  readonly dust: number;
  /** Part of what left stays in orbit, around `normal` x `forward`. */
  readonly disk: boolean;
}

interface Record {
  readonly wounds: Wound[];
  readonly shocks: Shock[];
  /** Part of the surface under marks that are not drawn anymore. */
  readonly worn: { time: number; share: number }[];
  fluid: boolean;
}

/** What is known about an impact when it reaches the screen. */
export interface Impact {
  readonly collision: Collision;
  /** Radius of both bodies on screen, in AU. */
  readonly seen: readonly [number, number];
}

/** How the page sees the bodies. */
export interface Observer {
  /** A direction of the simulation along the axes of a body, or null when it is not a world. */
  readonly inside: (id: number, direction: Triple) => Triple | null;
}

/** Part of the surface that is under what an impact threw out, up to three times its radius. */
const shareOf = ({ angle }: Wound): number => Math.min((3 * angle) ** 2 / 4, 1);

const lengthOf = (v: Triple) => Math.hypot(...v);
const scaled = (v: Triple, by: number): Triple => [v[0] * by, v[1] * by, v[2] * by];

/**
 * Radius of a crater in AU, from the laws for impacts where gravity decides the size (Collins and
 * others, 2005), for bodies of the same density.
 */
export function craterRadius(radius: number, speed: number, mass: number, target: number): number {
  const meters = KILOMETERS_PER_AU * 1000;
  const gravity = ((GRAVITY * mass) / target ** 2) * ACCELERATION;
  if (!(gravity > 0) || !(radius > 0)) return 0;
  const velocity = (speed / KILOMETER_PER_SECOND) * 1000;
  const first = 1.161 * (2 * radius * meters) ** 0.78 * velocity ** 0.44 * gravity ** -0.22;
  // The walls fall, and the final crater is wider.
  return (0.75 * first) / meters;
}

/**
 * Radius in AU of the dark cloud that an impact leaves on a planet of gas. The largest pieces of
 * comet Shoemaker-Levy 9, about 1 km wide and with some 3e21 J, left clouds of about 6,000 km on
 * Jupiter in 1994. The cube root of the energy is the usual law for explosions.
 */
const cloudRadius = (energy: number): number =>
  (6000 / KILOMETERS_PER_AU) * Math.cbrt((energy * JOULES) / 3e21);

/** How violent an impact is, for everything that is drawn. All from 0 to 1. */
export function measureImpact({ collision, seen }: Impact) {
  const { masses, radii, speed, energy, materials } = collision;
  const [mass, radius] = [masses[0], radii[0]];
  const binding = radius > 0 ? (0.6 * GRAVITY * mass ** 2) / radius : 0;
  const share = binding > 0 ? energy / binding : 0;
  /** Slower impacts break rock without melting it. */
  const hot = smooth(1.5, 9, speed / KILOMETER_PER_SECOND);
  /** From an impact that changes a region to one that changes the world. */
  const violence = hot * smooth(-4.5, -1.7, Math.log10(Math.max(share, 1e-30)));
  const fluid = materials.map(
    (material) => material === 'gas' || material === 'plasma' || material === 'hole',
  );
  const angles = ([0, 1] as const).map((i) => {
    const other = i === 0 ? 1 : 0;
    const own = radii[i];
    if (!(own > 0)) return 0;
    const crater =
      (fluid[i] ? cloudRadius(energy) : craterRadius(radii[other], speed, masses[i], own)) / own;
    // In cinematic mode bodies are larger, and the mark has to be as large as what is seen to hit.
    const drawn = seen[i] > 0 ? (0.75 * seen[other]) / seen[i] : 0;
    return Math.min(Math.max(crater, drawn), 1.1);
  });
  return {
    hot,
    violence,
    angles: angles as unknown as readonly [number, number],
    fluid,
  };
}

/**
 * Follows what impacts leave on screen: light, dust, marks and heat. Real rock needs from years to
 * millions of years to cool. Here everything cools in less than two minutes of the animation, which
 * stops in a pause and goes a little faster when time does.
 */
export class Aftermath {
  /** Seconds of the animation. */
  now = 0;
  /** The impacts that are still visible, from the oldest one. */
  blasts: Blast[] = [];
  private serial = 0;
  /** Time of the simulation on screen. */
  private shown = Infinity;
  private readonly records = new Map<number, Record>();
  /** Heat of the bodies that are drawn as asteroids. */
  private readonly embers = new Map<number, Omit<Shock, 'from'>>();

  /** `speed` is the one of the clock, in days per second. `time` is the one of the simulation. */
  advance(seconds: number, speed: number, paused: boolean, time: number): void {
    this.shown = time;
    if (!paused) this.now += seconds * Math.min(Math.max((speed * 24) ** 0.3, 0.5), 5);
    this.blasts = this.blasts.filter(
      (blast) => blast.time <= time && this.now - blast.born < BLAST_LENGTH,
    );
    // An undo goes back to a moment when some impacts did not happen yet.
    for (const [id, { wounds, shocks, worn }] of this.records) {
      drop(wounds, (wound) => wound.time > time);
      drop(shocks, (shock) => shock.time > time);
      drop(worn, (part) => part.time > time);
      if (wounds.length + shocks.length === 0) this.records.delete(id);
    }
    for (const [id, { time: start, born }] of this.embers) {
      if (start > time || this.now - born > 8 * FRAGMENT_COOLING) this.embers.delete(id);
    }
  }

  record(impact: Impact, { inside }: Observer, moon = 0): void {
    const { collision } = impact;
    const { ids, normal, outcome, pieces, firstPiece, source, masses } = collision;
    // An impact arrives with the state that follows it, a moment before its time is on screen.
    const time = Math.min(collision.time, this.shown);
    if (outcome === 'passed') return;
    const { hot, violence, angles, fluid } = measureImpact(impact);
    const { now: born } = this;
    const stay = outcome === 'bounced' || outcome === 'grazed';
    ids.forEach((id, i) => {
      if (i === 1 && !stay) return;
      const direction = inside(id, i === 0 ? normal : scaled(normal, -1));
      const angle = angles[i] ?? 0;
      if (!direction) {
        if (hot > 0.05) this.embers.set(id, { heat: hot, born, time });
        return;
      }
      const record = this.recordOf(id);
      record.fluid = fluid[i] ?? false;
      this.mark(record, { direction, angle, heat: hot, born, time });
      // The smaller body receives the same energy, and always suffers more.
      const heat = i === 0 ? violence : Math.min(1.5 * violence, hot);
      // What is left of a broken body is hot everywhere.
      const from = outcome === 'shattered' ? null : direction;
      if (heat > 0.02) record.shocks.push({ from, heat, born, time });
      if (record.shocks.length > MOST_WOUNDS) {
        record.shocks.sort((a, b) => b.heat - a.heat);
        record.shocks.pop();
      }
    });
    const random = createRandom(firstPiece + 1);
    for (let i = 0; i < pieces; i += 1) {
      const heat = hot * (0.55 + 0.45 * random());
      this.embers.set(firstPiece + i, { heat, born, time });
    }
    if (moon > 0) this.recordOf(moon).shocks.push({ from: null, heat: 0.95 * hot, born, time });

    const forward = collision.velocity;
    const speed = lengthOf(forward);
    const blast: Blast = {
      serial: (this.serial += 1),
      anchor: ids[0],
      born,
      time,
      normal,
      forward: speed > 0 ? scaled(forward, 1 / speed) : scaled(normal, -1),
      ground: violence < LEAVES_GROUND ? inside(ids[0], normal) : null,
      angle: angles[0],
      heat: hot,
      violence,
      dust: masses[source] > 0 ? collision.dustMass / masses[source] : 0,
      disk: outcome === 'merged' && pieces > 0 && violence > LEAVES_GROUND,
    };
    this.blasts.push(blast);
    if (this.blasts.length <= MOST_BLASTS) return;
    // The place of the one that matters least now.
    const worth = ({ angle, born: start }: Blast) => angle * Math.exp((start - born) / 6);
    const least = this.blasts.reduce((a, b) => (worth(b) < worth(a) ? b : a));
    this.blasts = this.blasts.filter((other) => other !== least);
  }

  /** Everything but the light and dust, which are over in some seconds. */
  save(): SavedMarks {
    const aged = <T extends { readonly born: number }>({ born, ...rest }: T) => ({
      ...rest,
      age: this.now - born,
    });
    return {
      bodies: [...this.records].map(([id, { wounds, shocks, worn, fluid }]) => ({
        id,
        fluid,
        wounds: wounds.map(aged),
        shocks: shocks.map(aged),
        worn: worn.map((part) => ({ ...part })),
      })),
      embers: [...this.embers].map(([id, ember]) => ({ id, ...aged(ember) })),
    };
  }

  /** Continues with the marks of a saved scene. */
  restore({ bodies, embers }: SavedMarks): void {
    const born = <T extends { readonly age: number }>({ age, ...rest }: T) => ({
      ...rest,
      born: this.now - age,
    });
    for (const { id, fluid, wounds, shocks, worn } of bodies) {
      this.records.set(id, {
        fluid,
        wounds: wounds.map(born),
        shocks: shocks.map(born),
        worn: worn.map((part) => ({ ...part })),
      });
    }
    for (const { id, ...ember } of embers) this.embers.set(id, born(ember));
  }

  /** How the surface of a body looks now, or null when nothing hit it. */
  damageOf(id: number): Damage | null {
    const record = this.records.get(id);
    if (!record) return null;
    const { now } = this;
    let solid = 1;
    let clean = 1;
    let front: Damage['front'] = null;
    let hottest = 0;
    for (const { from, heat, born } of record.shocks) {
      const left = heat * Math.exp(-Math.max(now - born - 3, 0) / WORLD_COOLING);
      solid *= 1 - left;
      clean *= 1 - heat;
      if (left <= hottest) continue;
      hottest = left;
      // Heat reaches the other side of the world in some seconds.
      const angle = FRONT_SPEED * (now - born);
      front = from && angle < 2 * Math.PI ? { from, angle } : null;
    }
    const worn = record.worn.reduce((sum, { share }) => sum + share, 0);
    clean *= Math.exp(-worn);
    const thrown = record.wounds.reduce(
      (sum, wound) => sum + shareOf(wound) * smooth(0, SOOT_TIME, now - wound.born),
      worn,
    );
    return {
      wounds: record.wounds.map((wound) => {
        const age = now - wound.born;
        const cooling = MARK_COOLING * (1 + 1.6 * wound.angle);
        return { wound, age, heat: wound.heat * Math.exp(-age / cooling) };
      }),
      melt: 1 - solid,
      ash: 1 - clean,
      soot: 1 - clean * Math.exp(-SOOT * thrown),
      front,
      fluid: record.fluid,
    };
  }

  /** Heat of a body that is drawn as an asteroid, from 0 to 1. */
  heatOf(id: number): number {
    const ember = this.embers.get(id);
    return ember ? ember.heat * Math.exp(-(this.now - ember.born) / FRAGMENT_COOLING) : 0;
  }

  private recordOf(id: number): Record {
    let record = this.records.get(id);
    if (!record)
      this.records.set(id, (record = { wounds: [], shocks: [], worn: [], fluid: false }));
    return record;
  }

  /** Adds a mark, instead of the smallest one when there is no room. */
  private mark({ wounds, worn }: Record, wound: Wound): void {
    if (wounds.length < MOST_WOUNDS) {
      wounds.push(wound);
      return;
    }
    // A new mark is more visible than an old one.
    const worth = ({ angle, born }: Wound) =>
      angle * (0.4 + Math.exp((born - wound.born) / MARK_COOLING));
    const least = wounds.reduce((best, one, i) => {
      const other = wounds[best];
      return other && worth(other) <= worth(one) ? best : i;
    }, 0);
    const other = wounds[least];
    const lost = other && worth(other) < worth(wound) ? other : wound;
    if (other === lost) wounds[least] = wound;
    // Many marks change the color of the world.
    const share = shareOf(lost);
    const last = worn.at(-1);
    if (last && worn.length >= MOST_WORN) {
      last.share += share;
      last.time = lost.time;
    } else worn.push({ time: lost.time, share });
  }
}

function drop<T>(list: T[], unwanted: (value: T) => boolean): void {
  for (let i = list.length - 1; i >= 0; i -= 1) {
    if (unwanted(list[i] as T)) list.splice(i, 1);
  }
}
