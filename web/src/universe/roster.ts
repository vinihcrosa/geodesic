import type { Belt } from '../sim/belt';
import { MATERIALS, ORIGINS, type BodyList, type Material, type Triple } from '../sim/messages';
import type { KnownBody } from '../sim/systems';
import { rotationAfter } from './matter';
import { ASTEROID_LAW, fragmentLaw, type SizeLaw } from './scale';

const STREAM = ORIGINS.indexOf('stream');

/** An empty place in the list of bodies. */
export const NOBODY: KnownBody = {
  id: '',
  name: '',
  kind: 'asteroid',
  parent: null,
  mass: 0,
  radius: 0,
  axes: [0, 0, 0],
  position: [0, 0, 0],
  velocity: [0, 0, 0],
  rotation: { pole: [0, 0, 1], meridian: [1, 0, 0], speed: 0 },
};

/** What the page knows about a body, besides what the simulation calculates. It never changes. */
export interface Member {
  readonly body: KnownBody;
  readonly law: SizeLaw;
  /** Its place in the list of bodies. */
  readonly slot: number;
  /** Its place among the asteroids that are drawn together, or -1. */
  readonly rock: number;
}

/** Something that an impact threw. It is drawn with the asteroids, and has no place in the list. */
export interface Fragment {
  readonly law: SizeLaw;
  readonly rock: number;
  readonly material: Material;
  readonly radius: number;
  /** Place of the body that it belongs to, or -1. An asteroid of the belt is in `rock` instead. */
  readonly center: { readonly slot: number; readonly rock: number };
}

/** The members by their identifier in the simulation. Every change creates another map. */
export type Registry = ReadonlyMap<number, Member>;

/** Asteroids of the belt that can be in the list of bodies: the one in the center, and the one before. */
export const GUESTS = 2;

export interface RosterOptions {
  /** Places in the list of bodies, and places for asteroids that do not belong to the belt. */
  readonly slots: number;
  readonly rocks: number;
  /** Places for fragments, after those ones. */
  readonly fragments: number;
  /** Identifier of the first asteroid of the belt in the simulation. The others follow it. */
  readonly firstAsteroid: number;
  /** First of the places for `GUESTS`. */
  readonly firstGuest: number;
}

/**
 * Follows which bodies exist. The simulation adds, removes and reorders them, but on the page each
 * one keeps its place from its first moment to its last one. The arrays are created only once, so
 * everything that draws or moves bodies can keep a reference to them.
 */
export class Roster {
  /** The bodies by place. An empty place has a body without identifier. */
  readonly bodies: KnownBody[];
  /** Identifier in the simulation of the body in each place, or 0. */
  readonly ids: Int32Array;
  /** Index of each body among all the ones of the simulation, or -1. */
  readonly order: Int32Array;
  /** Place of the body that each one belongs to, such as the planet of a moon, or -1. */
  readonly centers: Int32Array;
  readonly laws: SizeLaw[];
  /** Asteroid that each body is drawn as, or -1. The first ones are the belt. */
  readonly rocks: Int32Array;
  /** Index of each asteroid among all the bodies of the simulation, or -1. */
  readonly rockOrder: Int32Array;
  /** Real radius of each asteroid, or 0 when it does not exist. */
  readonly rockRadii: Float64Array;
  /** Place of each massive body of the simulation, or -1. */
  massiveSlots = new Int32Array(0);
  /** By their identifier in the simulation. */
  fragments: ReadonlyMap<number, Fragment> = new Map();
  /** Place of the first fragment among the asteroids. */
  readonly firstFragment: number;
  /** Different after each change of the bodies or their data. */
  version = 0;
  /** The bodies do not follow `members` yet. */
  outdated = false;
  /** A body that is only drawn, before the user launches it. It uses an empty place. */
  private ghost: Member | null = null;
  private registry: Registry = new Map();
  private readonly guests: (Member | null)[] = Array.from({ length: GUESTS }, () => null);
  private readonly belt: Belt;
  private readonly options: RosterOptions;
  /** The laws of fragments that will appear, by their identifiers. */
  private readonly announced = new Map<number, SizeLaw>();
  /** Bodies that attract others and that no user added: the moons that impacts make. */
  private readonly formed = new Map<number, Member>();
  /** How many there were, for their names. */
  formedCount = 0;
  /** Index of each body by its identifier, for the last list. */
  private indices = new Int32Array(0);

  constructor(belt: Belt, registry: Registry, options: RosterOptions) {
    this.belt = belt;
    this.options = options;
    const { slots, rocks, fragments } = options;
    this.firstFragment = belt.count + rocks;
    this.bodies = Array.from({ length: slots }, () => NOBODY);
    this.laws = Array.from({ length: slots }, () => ASTEROID_LAW);
    [this.ids, this.order, this.centers, this.rocks] = [0, -1, -1, -1].map((value) =>
      new Int32Array(slots).fill(value),
    ) as [Int32Array, Int32Array, Int32Array, Int32Array];
    this.rockOrder = new Int32Array(this.firstFragment + fragments).fill(-1);
    this.rockRadii = new Float64Array(this.firstFragment + fragments);
    this.registry = registry;
    // Until the first state arrives, the bodies are where their data says.
    for (const [id, member] of registry) this.seat(id, member, member.body);
    for (const { slot, body } of registry.values()) {
      if (body.kind === 'moon') this.centers[slot] = this.slotOf(body.parent);
    }
  }

  get members(): Registry {
    return this.registry;
  }

  /** Changes what is known about the bodies. `sync` has to follow. */
  set members(registry: Registry) {
    this.registry = registry;
    this.outdated = true;
  }

  /** Place of a body by the identifier of the page, or -1. */
  slotOf(id: string | null): number {
    return id ? this.bodies.findIndex((body) => body.id === id) : -1;
  }

  /** Place of a body by its identifier in the simulation, or -1. */
  find(id: number): number {
    return id > 0 ? this.ids.indexOf(id) : -1;
  }

  /** Index of a body among all the ones of the simulation, or -1. */
  private indexOf(id: number): number {
    return this.indices[id] ?? -1;
  }

  /** Reads which bodies exist now. */
  sync({ massive, small }: BodyList): void {
    this.version += 1;
    this.outdated = false;
    const largest = Math.max(largestOf(massive.ids), largestOf(small.ids));
    if (this.indices.length <= largest) this.indices = new Int32Array(largest + 1024);
    this.indices.fill(-1);
    for (let i = 0; i < massive.count; i += 1) this.indices[massive.ids[i] ?? 0] = i;
    for (let i = 0; i < small.count; i += 1) this.indices[small.ids[i] ?? 0] = massive.count + i;
    const read = (index: number) => {
      const [group, i] = index < massive.count ? [massive, index] : [small, index - massive.count];
      return {
        mass: group.mass[i] ?? 0,
        radius: group.radius[i] ?? 0,
        center: group.center[i] ?? 0,
        spin: [group.spin[3 * i], group.spin[3 * i + 1], group.spin[3 * i + 2]].map(
          (v) => v ?? 0,
        ) as unknown as Triple,
      };
    };

    this.rockOrder.fill(-1);
    this.rockRadii.fill(0);
    for (let i = 0; i < this.belt.count; i += 1) {
      const index = this.indexOf(this.options.firstAsteroid + i);
      if (index < 0) continue;
      this.rockOrder[i] = index;
      this.rockRadii[i] = read(index).radius;
    }

    const members = [...this.registry, ...this.findFormed(massive)];
    this.guests.forEach((member) => {
      if (member) members.push([this.options.firstAsteroid + member.rock, member]);
    });
    this.massiveSlots = new Int32Array(massive.count).fill(-1);
    const seated = new Set<number>();
    const present = members.flatMap(([id, member]) => {
      const index = this.indexOf(id);
      return index < 0 ? [] : [{ id, member, index, ...read(index) }];
    });
    for (const { id, member, index, mass, radius, spin } of present) {
      seated.add(member.slot);
      const { body } = member;
      // The rotation of small bodies is not simulated.
      const rotation =
        index < massive.count ? rotationAfter(body, { mass, radius, spin }) : body.rotation;
      const same = body.mass === mass && body.radius === radius && body.rotation === rotation;
      const growth = body.radius > 0 ? radius / body.radius : 1;
      const [a, b, c] = body.axes;
      this.seat(
        id,
        member,
        same
          ? body
          : { ...body, mass, radius, axes: [a * growth, b * growth, c * growth], rotation },
      );
      this.order[member.slot] = index;
      if (index < massive.count) this.massiveSlots[index] = member.slot;
      if (member.rock >= 0) {
        this.rockOrder[member.rock] = index;
        this.rockRadii[member.rock] = radius;
      }
    }
    for (let slot = 0; slot < this.bodies.length; slot += 1) {
      if (!seated.has(slot)) this.clear(slot);
    }
    this.showGhost();
    for (const { member, center } of present) {
      const { slot } = member;
      const planet = this.find(center);
      this.centers[slot] = planet;
      const body = this.bodies[slot];
      // A moon whose planet was destroyed belongs to nobody.
      const parent = this.bodies[planet]?.id ?? null;
      if (body?.kind === 'moon' && (planet < 0 || body.formed)) {
        this.bodies[slot] = { ...body, parent };
      }
    }
    this.findFragments(small);
  }

  /** The fragments of an impact, which appear in the next list, are as large as their source. */
  announce(firstId: number, count: number, law: SizeLaw): void {
    for (let i = 0; i < count; i += 1) this.announced.set(firstId + i, law);
  }

  /** The moons that impacts made, also the ones that do not exist anymore. */
  get moonsFormed(): Registry {
    return new Map(this.formed);
  }

  /** Continues with the ones of a saved scene. The first `sync` has to follow. */
  restoreFormed(members: Iterable<readonly [number, Member]>, count: number): void {
    for (const [id, member] of members) this.formed.set(id, member);
    this.formedCount = count;
  }

  /** The law of any body of the simulation. */
  lawOf(id: number): SizeLaw {
    const member = this.registry.get(id) ?? this.formed.get(id);
    return member?.law ?? this.fragments.get(id)?.law ?? ASTEROID_LAW;
  }

  /** True for the identifiers of the bodies that existed at the start. */
  private isNative(id: number): boolean {
    return id < this.options.firstAsteroid + this.belt.count;
  }

  /** The bodies that attract others and that nobody added receive a place in the list. */
  private findFormed({
    count,
    ids,
    center,
    mass,
    radius,
  }: BodyList['massive']): readonly [number, Member][] {
    const found: [number, Member][] = [];
    const taken = new Set(
      [...this.registry].flatMap(([id, m]) => (this.indexOf(id) < 0 ? [] : m.slot)),
    );
    if (this.ghost) taken.add(this.ghost.slot);
    for (let i = 0; i < count; i += 1) {
      const id = ids[i] ?? 0;
      if (this.isNative(id) || this.registry.has(id)) continue;
      let member = this.formed.get(id);
      // One that the user has just added, which the page will know in a moment.
      if (!member && !this.announced.has(id) && !this.fragments.has(id)) continue;
      if (!member || taken.has(member.slot)) {
        const slot = this.freeSlot(taken);
        // Without room it is one more fragment.
        if (slot < 0) continue;
        const number = this.formedCount + 1;
        const law = this.announced.get(id) ?? this.lawAround(center[i] ?? 0);
        const size = radius[i] ?? 0;
        const body: KnownBody = {
          ...NOBODY,
          mass: mass[i] ?? 0,
          radius: size,
          axes: [size, size, size],
          id: `formed-${number}`,
          name: number > 1 ? `New moon ${number}` : 'New moon',
          kind: 'moon',
          look: 'moon',
          added: true,
          formed: true,
        };
        if (!member) this.formedCount = number;
        member = member ? { ...member, slot } : { body, law, slot, rock: -1 };
        this.formed.set(id, member);
      }
      taken.add(member.slot);
      found.push([id, member]);
    }
    return found;
  }

  /**
   * Everything else that is not in the list is a fragment, except the gas in `Streams`. Each one
   * keeps its place.
   */
  private findFragments({ count, ids, center, origin, radius, material }: BodyList['small']): void {
    const before = this.fragments;
    const fragments = new Map<number, Fragment>();
    const { firstFragment } = this;
    const used = new Uint8Array(this.rockOrder.length - firstFragment);
    const fresh: number[] = [];
    const add = (i: number, rock: number, law: SizeLaw) => {
      const id = ids[i] ?? 0;
      const from = (center[i] ?? 0) - this.options.firstAsteroid;
      const slot = this.find(center[i] ?? 0);
      used[rock - firstFragment] = 1;
      this.rockOrder[rock] = this.indexOf(id);
      this.rockRadii[rock] = radius[i] ?? 0;
      fragments.set(id, {
        law,
        rock,
        material: MATERIALS[material[i] ?? 0] ?? 'rock',
        radius: radius[i] ?? 0,
        center: { slot, rock: slot < 0 && from >= 0 && from < this.belt.count ? from : -1 },
      });
    };
    for (let i = 0; i < count; i += 1) {
      const id = ids[i] ?? 0;
      if (origin[i] === STREAM || this.isNative(id) || this.registry.has(id)) continue;
      const known = before.get(id);
      if (known) add(i, known.rock, known.law);
      else fresh.push(i);
    }
    let free = 0;
    for (const i of fresh) {
      while (used[free] === 1) free += 1;
      if (free === used.length) break;
      const law = this.announced.get(ids[i] ?? 0) ?? this.lawAround(center[i] ?? 0);
      add(i, firstFragment + free, law);
    }
    this.announced.clear();
    this.fragments = fragments;
  }

  /** The law of the fragments of a body as it is now. */
  private lawAround(id: number): SizeLaw {
    const radius = this.bodies[this.find(id)]?.radius ?? 0;
    return radius > 0 ? fragmentLaw(this.lawOf(id), radius) : ASTEROID_LAW;
  }

  /** Gives an asteroid of the belt one of the places for guests, and returns the place. */
  invite(guest: number, asteroid: number, body: KnownBody): number {
    const slot = this.options.firstGuest + guest;
    const member = { body, law: ASTEROID_LAW, slot, rock: asteroid };
    this.guests[guest] = member;
    const id = this.options.firstAsteroid + asteroid;
    this.seat(id, member, body);
    this.order[slot] = this.indexOf(id);
    this.version += 1;
    return slot;
  }

  /** Shows a body before the first state that has it. */
  admit(id: number): void {
    const member = this.registry.get(id);
    if (!member) return;
    this.seat(id, member, member.body);
    this.version += 1;
  }

  /** Draws a body that does not exist in the simulation, or stops drawing it. */
  propose(member: Member | null): void {
    const { ghost } = this;
    this.ghost = null;
    if (ghost && this.ids[ghost.slot] === 0) {
      this.clear(ghost.slot);
      if (ghost.rock >= 0) this.rockRadii[ghost.rock] = 0;
    }
    this.ghost = member;
    this.showGhost();
    this.version += 1;
  }

  private showGhost(): void {
    const { ghost } = this;
    if (!ghost || this.ids[ghost.slot] !== 0) return;
    this.seat(0, ghost, ghost.body);
    if (ghost.rock >= 0) this.rockRadii[ghost.rock] = ghost.body.radius;
  }

  /** Takes an asteroid of the belt out of its place for guests. */
  dismiss(slot: number): void {
    this.clear(slot);
    this.version += 1;
  }

  /** Place of an asteroid of the belt that is in the list, or -1. */
  placeOf(asteroid: number): number {
    return this.rocks.indexOf(asteroid);
  }

  /** The first place without a body among the ones for added bodies, or -1. */
  freeSlot(taken: ReadonlySet<number> = new Set()): number {
    for (let slot = this.options.firstGuest + GUESTS; slot < this.bodies.length; slot += 1) {
      if (this.ids[slot] === 0 && !taken.has(slot)) return slot;
    }
    return -1;
  }

  /** The first place for an asteroid that does not belong to the belt, or -1. */
  freeRock(): number {
    for (let rock = this.belt.count; rock < this.firstFragment; rock += 1) {
      if (this.rockOrder[rock] === -1 && !this.rocks.includes(rock)) return rock;
    }
    return -1;
  }

  private seat(id: number, { slot, law, rock }: Member, body: KnownBody): void {
    this.bodies[slot] = body;
    this.ids[slot] = id;
    this.laws[slot] = law;
    this.rocks[slot] = rock;
  }

  private clear(slot: number): void {
    this.bodies[slot] = NOBODY;
    this.ids[slot] = 0;
    this.order[slot] = -1;
    this.centers[slot] = -1;
    this.rocks[slot] = -1;
    const guest = slot - this.options.firstGuest;
    if (guest >= 0 && guest < GUESTS) this.guests[guest] = null;
  }
}

function largestOf(values: Int32Array): number {
  let largest = 0;
  for (const value of values) largest = Math.max(largest, value);
  return largest;
}
