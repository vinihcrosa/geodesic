import { GRAVITY } from '../sim/core';
import type { BodyKind } from '../sim/diagnostics';
import type { Triple } from '../sim/messages';
import type { KnownBody } from '../sim/systems';
import type { DiskLevel } from './accretion';
import { BODY_TYPES, circularSpeed, createBody, type BodyType } from './body-types';
import { sizeLaw, seenRadius } from './scale';
import { checkMass, checkPosition, checkRadius, checkVelocity } from './validation';
import type { BodyEdit, World } from './world';

/** Values that the user can change, as they are written: from another body, and not from the origin. */
export interface BodyValues {
  readonly name: string;
  readonly mass: number;
  readonly radius: number;
  readonly position: Triple;
  readonly velocity: Triple;
}

export type EditableField = keyof BodyValues;

export interface BodyDraft extends BodyValues {
  /** Different for each body, also when two of them use the same place of the list. */
  readonly id: string;
  /** The body that position and velocity refer to, or null for the center of mass of everything. */
  readonly reference: { readonly index: number; readonly name: string } | null;
  /** A black hole, whose radius follows its mass. */
  readonly hole: boolean;
  /** Whether it attracts the others. */
  readonly kind: BodyKind;
}

/** The orbit that a body has around another one. */
export interface OrbitSummary {
  /** In days, or infinite when it does not return. */
  readonly period: number;
  readonly eccentricity: number;
}

const add = (a: Triple, b: Triple, sign = 1): Triple => [
  a[0] + sign * b[0],
  a[1] + sign * b[1],
  a[2] + sign * b[2],
];

/** Distances from the center where the next body is placed, in order of preference, in AU. */
const PLACES = {
  'Black holes': [14, 24, 36],
  Stars: [14, 24, 36],
  Planets: [2.1, 3.6, 1.25, 7.2, 14, 24],
  Asteroids: [1.3, 2.1, 0.55, 3.6],
} as const;
/** Two orbits closer than this, compared with their radius, disturb each other too much. */
const APART = 0.12;

/** Creates, changes and removes bodies for the interface. */
export class Workshop {
  private readonly world: World;

  constructor(world: World) {
    this.world = world;
  }

  /** What `undo` and `redo` would do, or null. */
  get history() {
    return this.world.history;
  }

  undo(): Promise<void> {
    return this.world.undo();
  }

  redo(): Promise<void> {
    return this.world.redo();
  }

  /** True while the body of a place can be changed. */
  canEdit(index: number): boolean {
    return this.world.exists(index);
  }

  /** A body of some type in a circular orbit around the center, far from the others. */
  prepare(type: BodyType): KnownBody {
    const { world } = this;
    const body = createBody(type, world.createId(), new Set(world.bodies.map(({ name }) => name)));
    const { position, velocity } = this.findPlace(type, body);
    return { ...body, position, velocity };
  }

  /** Adds a body of some type and returns its place in the list. */
  create(typeId: string): Promise<number> {
    const type = BODY_TYPES.find(({ id }) => id === typeId);
    if (!type) return Promise.reject(new Error(`There is no type ${typeId}`));
    return this.world.add(this.prepare(type));
  }

  /** The values of a body now, or null when it does not exist. */
  read(index: number): BodyDraft | null {
    const { world } = this;
    const { state } = world;
    const body = world.bodies[index];
    if (!state || !body || !world.exists(index)) return null;
    const reading = world.read(state, index);
    const from = this.referenceOf(index);
    const other = from < 0 ? null : world.read(state, from);
    return {
      id: body.id,
      name: body.name,
      mass: reading.mass,
      radius: reading.radius,
      position: other ? add(reading.position, other.position, -1) : reading.position,
      velocity: other ? add(reading.velocity, other.velocity, -1) : reading.velocity,
      reference: other && { index: from, name: world.bodies[from]?.name ?? '' },
      hole: body.kind === 'black-hole',
      kind: reading.kind,
    };
  }

  /** Why some values are not possible, by field. */
  check(index: number, draft: BodyDraft): Partial<Record<EditableField, string>> {
    const { world } = this;
    const { state, bodies, radii } = world;
    const body = bodies[index];
    if (!state || !body) return {};
    const problems: Partial<Record<EditableField, string>> = {};
    const put = (field: EditableField, problem: string | null) => {
      if (problem) problems[field] = problem;
    };
    put('name', draft.name.trim() === '' ? 'Every body has a name.' : null);
    const mass = checkMass(draft.mass, body.kind);
    put('mass', mass);
    put('radius', checkRadius(draft.radius, mass ? 0 : draft.mass, body.kind));
    const { reference } = draft;
    const from = reference && world.read(state, reference.index).position;
    const place = from ? add(draft.position, from) : draft.position;
    const family = world.roster.centers[index] ?? -1;
    const others = bodies.flatMap(({ name }, i) => {
      if (i === index || !world.exists(i)) return [];
      const reading = world.read(state, i);
      if (reading.kind !== 'massive') return [];
      // Moons are drawn away from their planet, so among them only the real sizes matter.
      const real = i === family || (family >= 0 && world.roster.centers[i] === family);
      const radius = real ? reading.radius : (radii[i] ?? 0);
      return [{ name, position: reading.position, radius }];
    });
    put('position', checkPosition(place, draft.radius, others));
    put('velocity', checkVelocity(draft.velocity));
    return problems;
  }

  /** Changes the fields that are different from the ones of the body. Returns its place. */
  async apply(index: number, draft: BodyDraft): Promise<number> {
    const { world } = this;
    const now = this.read(index);
    if (!now || !world.state) throw new Error('This body does not exist anymore');
    const { reference } = draft;
    const from = reference && world.read(world.state, reference.index);
    const same = (a: Triple, b: Triple) => a.every((v, k) => v === b[k]);
    const edit: { -readonly [K in keyof BodyEdit]: BodyEdit[K] } = {};
    if (draft.name !== now.name) edit.name = draft.name.trim();
    if (draft.mass !== now.mass) edit.mass = draft.mass;
    if (draft.radius !== now.radius) edit.radius = draft.radius;
    if (!same(draft.position, now.position)) {
      edit.position = from ? add(draft.position, from.position) : draft.position;
    }
    if (!same(draft.velocity, now.velocity)) {
      edit.velocity = from ? add(draft.velocity, from.velocity) : draft.velocity;
    }
    return Object.keys(edit).length === 0 ? index : world.edit(index, edit);
  }

  /** Replaces a star by a black hole with the same mass. */
  collapse(index: number): Promise<void> {
    return this.world.collapse(index);
  }

  /** Changes the disk of a black hole. */
  giveDisk(index: number, level: DiskLevel): Promise<void> {
    return this.world.setDisk(index, level);
  }

  /** Changes how large a black hole is on screen, in cinematic mode. */
  enlarge(index: number, enlarged: number): Promise<number> {
    return this.world.edit(index, { enlarged });
  }

  remove(index: number): Promise<void> {
    return this.world.remove(index);
  }

  /** The orbit that some values give around the reference, or null without one. */
  orbitOf(draft: BodyDraft): OrbitSummary | null {
    const { state } = this.world;
    if (!draft.reference || !state) return null;
    const mu = GRAVITY * (draft.mass + this.world.read(state, draft.reference.index).mass);
    const { position: r, velocity: v } = draft;
    const distance = Math.hypot(...r);
    const energy = Math.hypot(...v) ** 2 / 2 - mu / distance;
    const momentum = Math.hypot(
      r[1] * v[2] - r[2] * v[1],
      r[2] * v[0] - r[0] * v[2],
      r[0] * v[1] - r[1] * v[0],
    );
    const axis = -mu / (2 * energy);
    return {
      period: energy < 0 ? 2 * Math.PI * Math.sqrt(axis ** 3 / mu) : Infinity,
      eccentricity: Math.sqrt(Math.max(1 + (2 * energy * momentum ** 2) / mu ** 2, 0)),
    };
  }

  /** The body that the position of another one refers to: its planet, or the center of the system. */
  private referenceOf(index: number): number {
    const { roster, heart } = this.world;
    const planet = roster.centers[index] ?? -1;
    if (planet >= 0) return planet;
    return index === heart || !this.world.exists(heart) ? -1 : heart;
  }

  private findPlace(type: BodyType, body: KnownBody): Pick<KnownBody, 'position' | 'velocity'> {
    const { world } = this;
    const { state, heart, bodies, radii } = world;
    if (!state || !world.exists(heart)) {
      return { position: [PLACES[type.group][0], 0, 0], velocity: [0, 0, 0] };
    }
    const center = world.read(state, heart);
    const size = seenRadius(sizeLaw(body), body.radius, world.scale.mode);
    const others = bodies.flatMap((other, i) => {
      if (i === heart || other.kind === 'asteroid' || !world.exists(i)) return [];
      const at = add(world.read(state, i).position, center.position, -1);
      return [{ at, orbit: Math.hypot(...at), size: radii[i] ?? 0 }];
    });
    let best: { distance: number; angle: number; room: number } | null = null;
    for (const distance of PLACES[type.group]) {
      const crossed = others.some(({ orbit }) => Math.abs(orbit / distance - 1) < APART);
      for (let degrees = 0; degrees < 360; degrees += 10) {
        const angle = (degrees * Math.PI) / 180;
        const [x, y] = [distance * Math.cos(angle), distance * Math.sin(angle)];
        const free = others.reduce<number>(
          (least, { at, size: other }) =>
            Math.min(least, Math.hypot(at[0] - x, at[1] - y, at[2]) - other - size),
          distance,
        );
        const room = (free / distance) * (crossed ? 0.2 : 1);
        if (!best || room > best.room) best = { distance, angle, room };
      }
      // A good place that comes first in the list is better than the emptiest one.
      if (best && best.room > 0.4) break;
    }
    const { distance, angle } = best ?? { distance: 2, angle: 0 };
    const [c, s] = [Math.cos(angle), Math.sin(angle)];
    const speed = circularSpeed(distance, center.mass + body.mass);
    return {
      position: add([distance * c, distance * s, 0], center.position),
      velocity: add([-speed * s, speed * c, 0], center.velocity),
    };
  }
}
