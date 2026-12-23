import { readFile } from 'node:fs/promises';
import { vi } from 'vitest';
import type { Collision } from '../src/sim/messages';
import type { KnownBody } from '../src/sim/systems';
import { ENCOUNTERS, arrange } from '../src/universe/encounters';
import type { RingSpec } from '../src/universe/ring';
import type { SavedScene } from '../src/universe/saved-scene';
import { World } from '../src/universe/world';
import { FRAME, ManualWorker, defined, loadCoreFile } from './helpers';

/** The solar system with a small belt, a saved scene or some bodies, in a worker that the test controls. */
export async function openWorld(
  speed: number,
  saved?: SavedScene,
  patient = false,
  bodies?: readonly KnownBody[],
  ring?: RingSpec,
) {
  const worker = new ManualWorker(await loadCoreFile());
  worker.patient = saved !== undefined || patient;
  vi.stubGlobal(
    'Worker',
    vi.fn(function () {
      return worker;
    }),
  );
  vi.stubGlobal('fetch', async (address: string) => {
    const file = await readFile(new URL(`../public/${address}`, import.meta.url));
    return new Response(new Uint8Array(file));
  });
  const world = await World.start({
    speed,
    mode: 'cinematic',
    asteroids: bodies ? 0 : 60,
    bodies,
    ring,
    saved,
    onProblem: (message) => {
      throw new Error(message);
    },
  });
  const impacts: Collision[] = [];
  const run = (frames: number) => {
    for (let frame = 0; frame < frames; frame += 1) {
      worker.run();
      world.advance(FRAME);
      impacts.push(...world.collisions);
    }
  };
  const finish = async <T>(change: Promise<T>): Promise<T> => {
    const progress = { done: false };
    const end = () => (progress.done = true);
    change.then(end, end);
    while (!progress.done) {
      run(1);
      await new Promise((resolve) => setImmediate(resolve));
    }
    return change;
  };
  return { world, impacts, run, finish };
}

/** The solar system a moment before an encounter. */
export async function stage(id: string, speed?: number, patient = false) {
  const encounter = defined(ENCOUNTERS.find((one) => one.id === id));
  const { world, impacts, run, finish } = await openWorld(
    speed ?? encounter.pace,
    undefined,
    patient,
  );
  run(10);
  const target = await finish(arrange(world, encounter));
  const untilImpact = () => {
    for (let frame = 0; frame < 3000 && impacts.length === 0; frame += 1) run(1);
  };
  return { world, target, encounter, impacts, run, finish, untilImpact };
}
