import {
  ORIGINS,
  MATERIALS,
  type FragmentLimits,
  type HoleDisk,
  type LocalClock,
  type Triple,
} from '../sim/messages';
import { MAX_CLOCKS, MAX_DISKS } from '../sim/core';
import { LOSS_VALUES, SHAPE_VALUES, type SavedGroup, type Snapshot } from '../sim/snapshot';
import { solarSystem, visitedAsteroids, type KnownBody } from '../sim/systems';
import type { DiskColors } from './accretion';
import type { RingSpec } from './ring';
import type { SavedMarks } from './aftermath';
import type { Member } from './roster';
import type { SavedTurn } from './rotation';
import type { ScaleMode, SizeLaw } from './scale';
import { STREAM_LIMITS, type SavedStream } from './streams';

const FORMAT = 'geodesic-scene';
/** It increases when older versions of the page cannot read the file anymore. */
export const FORMAT_VERSION = 1;
/** Longest file, in characters. With every asteroid of the belt it has about two million. */
export const LONGEST_FILE = 40e6;

/** Limits against files that would only fill the memory. */
const MOST_SMALL = 100_000;
const MOST_MASSIVE = 1000;
const LARGEST_ID = 5e7;
const LARGEST_VALUE = 1e15;
const LONGEST_NAME = 80;

/** The bodies that exist at the start of every world. Files only name them. */
const NATIVES: readonly KnownBody[] = [...solarSystem, ...visitedAsteroids];
/** The worlds that have a surface to draw. */
const SURFACES = new Set(solarSystem.map(({ id }) => id));

/** Everything that the page needs to continue an experiment. */
export interface SavedScene {
  readonly name: string;
  /** When it was saved, as an ISO date. */
  readonly saved: string;
  readonly mode: ScaleMode;
  /** In simulated days for each second. */
  readonly speed: number;
  readonly paused: boolean;
  readonly camera: {
    /** Identifier in the simulation of the body in the center, and its name. */
    readonly focus: number;
    readonly name: string;
    readonly azimuth: number;
    readonly elevation: number;
    readonly distance: number;
  };
  /** Asteroids of the main belt that existed at the start. */
  readonly belt: number;
  /** What the belt is, when it is not the real one, and the identifier of its first asteroid. */
  readonly ring?: RingSpec | undefined;
  readonly firstAsteroid?: number | undefined;
  /** Bodies that the user added so far, and moons that impacts made. */
  readonly added: number;
  readonly formedCount: number;
  readonly members: readonly (readonly [number, Member])[];
  readonly formed: readonly (readonly [number, Member])[];
  /** Sizes on screen of the bodies that are not in those lists: fragments and swarms. */
  readonly debris: readonly { readonly law: SizeLaw; readonly ids: readonly number[] }[];
  readonly turns: readonly SavedTurn[];
  /** Names of the bodies with a clock, which may not exist anymore. */
  readonly clockNames?: readonly { readonly id: number; readonly name: string }[] | undefined;
  readonly marks: SavedMarks;
  /** The bodies that tides tore apart. Files from before the tides do not have them. */
  readonly streams?: readonly SavedStream[] | undefined;
  /** How black holes are drawn. Files from before these settings do not have them. */
  readonly holes?: SavedHoles | undefined;
  readonly snapshot: Snapshot;
}

export interface SavedHoles {
  /** Identifier of the one that bends light, or 0 for the largest one on screen. */
  readonly bending: number;
  readonly colors: DiskColors;
  /** With circles at the distances that matter. */
  readonly marked: boolean;
}

/** Why a file is not possible to open, for the user. */
export class SceneFileError extends Error {}

// ---------------------------------------------------------------- numbers

type Numbers = Float64Array<ArrayBuffer> | Int32Array<ArrayBuffer>;

/** Every bit of some numbers, as base64 text. Processors with the other byte order do not run it. */
function pack(values: Numbers): string {
  const bytes = new Uint8Array(values.buffer, values.byteOffset, values.byteLength);
  let text = '';
  for (let start = 0; start < bytes.length; start += 0x8000) {
    text += String.fromCharCode(...bytes.subarray(start, start + 0x8000));
  }
  return btoa(text);
}

function unpack(text: string): ArrayBuffer {
  const decoded = atob(text);
  const bytes = new Uint8Array(decoded.length);
  for (let i = 0; i < decoded.length; i += 1) bytes[i] = decoded.charCodeAt(i);
  return bytes.buffer;
}

// ---------------------------------------------------------------- writing

const writeMember = ([id, { body, law, slot, rock }]: readonly [number, Member]) => ({
  id,
  slot,
  rock,
  law: [law.scale, law.power],
  body: NATIVES[slot] === body ? body.id : body,
});

const writeGroup = (group: SavedGroup) => ({
  count: group.count,
  ids: pack(group.ids),
  values: pack(group.values),
  seen: pack(group.seen),
  center: pack(group.center),
  origin: pack(group.origin),
  material: pack(group.material),
  spin: pack(group.spin),
});

/** The text of a file. */
export function writeScene(scene: SavedScene): string {
  const { snapshot, members, formed, debris } = scene;
  return JSON.stringify({
    format: FORMAT,
    version: FORMAT_VERSION,
    ...scene,
    natives: NATIVES.length,
    members: members.map(writeMember),
    formed: formed.map(writeMember),
    debris: debris.map(({ law, ids }) => ({ law: [law.scale, law.power], ids })),
    snapshot: {
      ...snapshot,
      losses: pack(snapshot.losses),
      shapes: pack(snapshot.shapes),
      massive: writeGroup(snapshot.massive),
      small: writeGroup(snapshot.small),
    },
  });
}

// ---------------------------------------------------------------- reading

/** A part of a file, which says where a wrong value is. */
class Part {
  private readonly value: unknown;
  readonly where: string;

  constructor(value: unknown, where: string) {
    this.value = value;
    this.where = where;
  }

  fail(): never {
    throw new SceneFileError(
      `The file is damaged: "${this.where}" is ${this.value === undefined ? 'missing' : 'not valid'}`,
    );
  }

  get(name: string): Part {
    const { value, where } = this;
    if (typeof value !== 'object' || value === null || Array.isArray(value)) this.fail();
    const own = Object.hasOwn(value, name) ? (value as Record<string, unknown>)[name] : undefined;
    return new Part(own, where ? `${where}.${name}` : name);
  }

  get missing(): boolean {
    return this.value === undefined;
  }

  get isNull(): boolean {
    return this.value === null;
  }

  get isText(): boolean {
    return typeof this.value === 'string';
  }

  number(low = -LARGEST_VALUE, high = LARGEST_VALUE): number {
    const { value } = this;
    if (typeof value !== 'number' || !(value >= low && value <= high)) this.fail();
    return value;
  }

  integer(low: number, high: number): number {
    const value = this.number(low, high);
    return Number.isInteger(value) ? value : this.fail();
  }

  boolean(): boolean {
    return typeof this.value === 'boolean' ? this.value : this.fail();
  }

  text(longest = LONGEST_NAME): string {
    const { value } = this;
    return typeof value === 'string' && value.length <= longest ? value : this.fail();
  }

  oneOf<T extends string>(options: readonly T[]): T {
    return options.find((option) => option === this.value) ?? this.fail();
  }

  list<T>(read: (part: Part, index: number) => T, most: number, least = 0): T[] {
    const { value } = this;
    if (!Array.isArray(value) || value.length > most || value.length < least) this.fail();
    return value.map((item, i) => read(new Part(item, `${this.where}[${i}]`), i));
  }

  triple(): Triple {
    return this.list((part) => part.number(), 3, 3) as unknown as Triple;
  }

  /** Numbers written by `pack`. All of them have to be finite. */
  doubles(count: number, low = -LARGEST_VALUE): Float64Array<ArrayBuffer> {
    const values = new Float64Array(this.bytes(8 * count));
    return values.every((v) => v >= low && v <= LARGEST_VALUE) ? values : this.fail();
  }

  integers(count: number, low: number, high: number): Int32Array<ArrayBuffer> {
    const values = new Int32Array(this.bytes(4 * count));
    return values.every((v) => v >= low && v <= high) ? values : this.fail();
  }

  private bytes(length: number): ArrayBuffer {
    let buffer: ArrayBuffer | null = null;
    try {
      buffer = unpack(this.text(Infinity));
    } catch {
      this.fail();
    }
    return buffer.byteLength === length ? buffer : this.fail();
  }
}

const readLaw = (part: Part): SizeLaw => {
  const [scale = 1, power = 1] = part.list((v) => v.number(0), 2, 2);
  return scale > 0 && power <= 4 ? { scale, power } : part.fail();
};

const readRotation = (part: Part) => {
  const pole = part.get('pole').triple();
  if (Math.abs(Math.hypot(...pole) - 1) > 1e-6) part.fail();
  return { pole, meridian: part.get('meridian').triple(), speed: part.get('speed').number() };
};

const KINDS = ['star', 'black-hole', 'planet', 'dwarf-planet', 'moon', 'asteroid'] as const;

function readBody(part: Part, slot: number): KnownBody {
  if (part.isText) {
    const native = NATIVES[slot];
    return native && native.id === part.text() ? native : part.fail();
  }
  const id = part.get('id').text();
  if (!/^[a-z][a-z0-9-]*$/.test(id)) part.get('id').fail();
  const kind = part.get('kind').oneOf(KINDS);
  const optional = <T>(name: string, read: (value: Part) => T): T | undefined => {
    const value = part.get(name);
    return value.missing ? undefined : read(value);
  };
  const look = optional('look', (value) => value.text());
  const drawn = kind !== 'star' && kind !== 'black-hole' && kind !== 'asteroid';
  if (drawn && !SURFACES.has(look ?? id)) part.get('look').fail();
  const changed = part.get('rotation').get('changed');
  const parent = part.get('parent');
  return {
    id,
    name: part.get('name').text(),
    kind,
    parent: parent.isNull ? null : parent.text(),
    added: optional('added', (value) => value.boolean()),
    formed: optional('formed', (value) => value.boolean()),
    look,
    enlarged: optional('enlarged', (value) => value.number(1, 10)),
    number: optional('number', (value) => value.integer(0, 1e9)),
    mass: part.get('mass').number(0),
    radius: part.get('radius').number(0),
    axes: part.get('axes').triple(),
    position: part.get('position').triple(),
    velocity: part.get('velocity').triple(),
    shape: optional('shape', (shape) => ({
      radius: shape.get('radius').number(0),
      j2: shape.get('j2').number(-1, 1),
      j4: shape.get('j4').number(-1, 1),
      pole: shape.get('pole').triple(),
    })),
    rotation: {
      ...readRotation(part.get('rotation')),
      ...(changed.missing ? {} : { changed: changed.boolean() }),
    },
  };
}

function readGroup(part: Part, most: number, nextId: number): SavedGroup {
  const count = part.get('count').integer(0, most);
  const values = part.get('values').doubles(8 * count);
  for (let i = 0; i < count; i += 1) {
    // Mass and radius.
    if ((values[8 * i + 6] ?? 0) < 0 || (values[8 * i + 7] ?? 0) < 0) part.get('values').fail();
  }
  return {
    count,
    ids: part.get('ids').integers(count, 1, nextId - 1),
    values,
    seen: part.get('seen').doubles(2 * count, 0),
    center: part.get('center').integers(count, 0, nextId - 1),
    origin: part.get('origin').integers(count, 0, ORIGINS.length - 1),
    material: part.get('material').integers(count, 0, MATERIALS.length - 1),
    spin: part.get('spin').doubles(3 * count),
  };
}

/** Files from before the tides do not have them, and continue with the ones of a new world. */
function readStreamLimits(limits: Part): Pick<FragmentLimits, 'stream' | 'streamTotal'> {
  const [each, total] = [limits.get('stream'), limits.get('streamTotal')];
  if (each.missing && total.missing) return STREAM_LIMITS;
  const stream = each.integer(0, 20_000);
  return { stream, streamTotal: total.integer(stream, MOST_SMALL) };
}

function readSnapshot(part: Part): Snapshot {
  const nextId = part.get('nextId').integer(1, LARGEST_ID);
  const massive = readGroup(part.get('massive'), MOST_MASSIVE, nextId);
  const small = readGroup(part.get('small'), MOST_SMALL, nextId);
  if (new Set([...massive.ids, ...small.ids]).size < massive.count + small.count) {
    part.get('small').get('ids').fail();
  }
  if (massive.count === 0) {
    throw new SceneFileError('The scene has no star or planet, so there is nothing to show');
  }
  const limits = part.get('fragments');
  const time = part.get('time').number(-1e12, 1e12);
  const clocks = part.get('clocks');
  const readClock = (clock: Part, place: number): LocalClock => {
    const since = clock.get('since').number(-1e12, time);
    const until = clock.get('until').number(since, time);
    return {
      place,
      id: clock.get('id').integer(1, nextId - 1),
      since,
      until,
      delay: clock.get('delay').number(0, until - since),
    };
  };
  const disks = part.get('disks');
  const readDisk = (disk: Part): HoleDisk => {
    const id = disk.get('id').integer(1, nextId - 1);
    const place = massive.ids.indexOf(id);
    if (MATERIALS[massive.material[place] ?? 0] !== 'hole') disk.get('id').fail();
    const fed = disk.get('fed');
    return {
      id,
      mass: disk.get('mass').number(0, massive.values[8 * place + 6] ?? 0),
      momentum: disk.get('momentum').triple(),
      fed: !fed.missing && fed.boolean(),
    };
  };
  return {
    time,
    nextId,
    losses: part.get('losses').doubles(LOSS_VALUES),
    smallStep: part.get('smallStep').number(1e-6, 1000),
    massLimit: part.get('massLimit').number(0),
    fragments: {
      each: limits.get('each').integer(0, 1000),
      total: limits.get('total').integer(0, MOST_SMALL),
      seed: limits.get('seed').integer(-(2 ** 31), 2 ** 31 - 1),
      ...readStreamLimits(limits),
    },
    collisions: part.get('collisions').boolean(),
    massive,
    shapes: part.get('shapes').doubles(SHAPE_VALUES * massive.count),
    small,
    clocks: clocks.missing ? [] : clocks.list(readClock, MAX_CLOCKS),
    disks: disks.missing ? [] : disks.list(readDisk, MAX_DISKS),
  };
}

/** Places that a world has, so that a file cannot use others. */
export interface Room {
  readonly belt: number;
  /** Places in the list of bodies. Those from `firstGuest` to `firstOwn` are temporary. */
  readonly slots: number;
  readonly firstGuest: number;
  readonly firstOwn: number;
  /** Places among the asteroids after the ones of the belt. */
  readonly rocks: number;
}

/** Reads and checks a file. It throws a `SceneFileError` that explains the first problem. */
export function readScene(text: string, room: Room): SavedScene {
  if (text.length > LONGEST_FILE) throw new SceneFileError('The file is too large to be a scene');
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new SceneFileError('This file is not a Geodesic scene, or part of it is missing');
  }
  if (
    typeof value !== 'object' ||
    value === null ||
    !('format' in value) ||
    value.format !== FORMAT
  ) {
    throw new SceneFileError('This file is not a Geodesic scene');
  }
  const file = new Part(value, '');
  const version = file.get('version').integer(1, 1e6);
  if (version > FORMAT_VERSION) {
    throw new SceneFileError(
      `This scene needs a newer Geodesic: its format is ${version}, and this page reads up to ${FORMAT_VERSION}. Reload the page`,
    );
  }
  if (file.get('natives').number() !== NATIVES.length) {
    throw new SceneFileError('This scene was saved with another list of planets and moons');
  }
  const snapshot = readSnapshot(file.get('snapshot'));
  const { nextId } = snapshot;
  const belt = file.get('belt').integer(0, room.belt);
  const ring = file.get('ring');
  const firstAsteroid = file.get('firstAsteroid');
  const [slots, rocks] = [new Set<number>(), new Set<number>()];
  const readMember = (part: Part): readonly [number, Member] => {
    const id = part.get('id').integer(1, nextId - 1);
    const slot = part.get('slot').integer(0, room.slots - 1);
    const rock = part.get('rock').integer(-1, belt + room.rocks - 1);
    if ((slot >= room.firstGuest && slot < room.firstOwn) || slots.has(slot)) {
      part.get('slot').fail();
    }
    if (rock >= 0 && rocks.has(rock)) part.get('rock').fail();
    slots.add(slot);
    rocks.add(rock);
    return [
      id,
      { body: readBody(part.get('body'), slot), law: readLaw(part.get('law')), slot, rock },
    ];
  };
  const members = file.get('members').list(readMember, room.slots);
  const formed = file.get('formed').list(readMember, room.slots);
  if (new Set([...members, ...formed].map(([id]) => id)).size < members.length + formed.length) {
    file.get('members').fail();
  }
  const camera = file.get('camera');
  const readId = (part: Part) => part.integer(1, nextId - 1);
  const share = (part: Part) => part.number(0, 1);
  const marks = file.get('marks');
  const clockNames = file.get('clockNames');
  const streams = file.get('streams');
  const holes = file.get('holes');
  const readEffect = (part: Part) => ({
    heat: share(part.get('heat')),
    age: part.get('age').number(-1, 1e9),
    time: part.get('time').number(),
  });
  return {
    name: file.get('name').text(),
    saved: file.get('saved').text(),
    mode: file.get('mode').oneOf(['cinematic', 'real']),
    speed: file.get('speed').number(1e-9, 1e6),
    paused: file.get('paused').boolean(),
    camera: {
      focus: camera.get('focus').integer(0, nextId - 1),
      name: camera.get('name').text(),
      azimuth: camera.get('azimuth').number(-1e6, 1e6),
      elevation: camera.get('elevation').number(-Math.PI / 2, Math.PI / 2),
      distance: camera.get('distance').number(1e-12, 1e6),
    },
    belt,
    ring: ring.missing
      ? undefined
      : {
          count: ring.get('count').integer(belt, belt),
          seed: ring.get('seed').integer(0, LARGEST_ID),
          near: ring.get('near').number(1e-9, 1e6),
          far: ring.get('far').number(1e-9, 1e6),
          tilt: ring.get('tilt').number(0, Math.PI),
          center: ring.get('center').text(),
          mass: ring.get('mass').number(1e-12, 1e12),
        },
    firstAsteroid: firstAsteroid.missing ? NATIVES.length + 1 : firstAsteroid.integer(1, nextId),
    added: file.get('added').integer(0, LARGEST_ID),
    formedCount: file.get('formedCount').integer(0, LARGEST_ID),
    members,
    formed,
    debris: file.get('debris').list(
      (part) => ({
        law: readLaw(part.get('law')),
        ids: part.get('ids').list(readId, MOST_SMALL),
      }),
      MOST_SMALL,
    ),
    turns: file.get('turns').list(
      (part) => ({
        slot: part.get('slot').integer(0, room.slots - 1),
        rotation: readRotation(part.get('rotation')),
        base: part.get('base').list((v) => v.number(-1.001, 1.001), 9, 9),
        since: part.get('since').number(),
        offset: part.get('offset').number(-100, 100),
      }),
      room.slots,
    ),
    holes: holes.missing
      ? undefined
      : {
          bending: holes.get('bending').integer(0, nextId - 1),
          colors: holes.get('colors').oneOf(['cinematic', 'physical']),
          marked: holes.get('marked').boolean(),
        },
    clockNames: clockNames.missing
      ? []
      : clockNames.list(
          (part) => ({ id: readId(part.get('id')), name: part.get('name').text() }),
          MAX_CLOCKS,
        ),
    marks: {
      bodies: marks.get('bodies').list(
        (part) => ({
          id: readId(part.get('id')),
          fluid: part.get('fluid').boolean(),
          wounds: part.get('wounds').list(
            (wound) => ({
              ...readEffect(wound),
              direction: wound.get('direction').triple(),
              angle: wound.get('angle').number(0, Math.PI),
            }),
            100,
          ),
          shocks: part.get('shocks').list((shock) => {
            const from = shock.get('from');
            return { ...readEffect(shock), from: from.isNull ? null : from.triple() };
          }, 100),
          worn: part
            .get('worn')
            .list(
              (one) => ({ time: one.get('time').number(), share: one.get('share').number(0, 1e6) }),
              1000,
            ),
        }),
        MOST_SMALL,
      ),
      embers: marks
        .get('embers')
        .list((part) => ({ id: readId(part.get('id')), ...readEffect(part) }), MOST_SMALL),
    },
    streams: streams.missing
      ? []
      : streams.list(
          (part) => ({
            first: part.get('first').integer(1, nextId - 1),
            count: part.get('count').integer(1, 20_000),
            center: part.get('center').integer(1, nextId - 1),
            time: part.get('time').number(),
            age: part.get('age').number(0, 1e9),
            radius: part.get('radius').number(1e-12, 100),
            seen: part.get('seen').number(1e-12, 100),
            temperature: part.get('temperature').number(100, 1e6),
          }),
          1000,
        ),
    snapshot,
  };
}
