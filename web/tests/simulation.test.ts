import { afterEach, beforeAll, expect, test, vi } from 'vitest';
import { SimulationClient, type SimulationOptions } from '../src/sim/client';
import type { CoreExports } from '../src/sim/core';
import { interpolatePositions } from '../src/sim/interpolate';
import type { BodyValues, WorkerCommand, WorkerMessage } from '../src/sim/messages';
import { SimulationRunner } from '../src/sim/runner';
import { createBelt, describeSystem, planetsOnly } from '../src/sim/systems';
import { defined, loadCoreFile } from './helpers';

let core: CoreExports;
beforeAll(async () => {
  core = await loadCoreFile();
});
afterEach(() => vi.unstubAllGlobals());

/** Runs the same code as the worker, one message at a time and when the test says so. */
class ManualWorker {
  static last: ManualWorker;
  onmessage: ((event: { data: WorkerMessage }) => void) | null = null;
  readonly sent: WorkerMessage[] = [];
  private runner: SimulationRunner | null = null;
  private readonly received: WorkerCommand[] = [];
  private readonly results: WorkerMessage[] = [];

  constructor() {
    ManualWorker.last = this;
  }

  postMessage(command: WorkerCommand, transfer: Transferable[] = []): void {
    this.received.push(structuredClone(command, { transfer }));
    if (command.type === 'load' || command.type === 'create') queueMicrotask(() => this.run());
  }

  terminate(): void {
    this.runner?.dispose();
    this.runner = null;
  }

  /** Executes the commands received until now, then delivers the answers. */
  run(): void {
    const post = (message: WorkerMessage, transfer: Transferable[] = []) => {
      this.results.push(structuredClone(message, { transfer }));
    };
    for (const command of this.received.splice(0)) {
      if (command.type === 'load') post({ type: 'ready', yearLength: 0 });
      if (command.type === 'create') {
        this.runner = new SimulationRunner(core, command.system, command.pace, post);
        post({ type: 'created' });
      }
      if (command.type === 'fill') this.runner?.fill(command.buffer);
      if (command.type === 'continue') {
        this.runner?.continue(command.epoch, command.serial, command.pace, command.changes);
      }
    }
    for (const data of this.results.splice(0)) {
      this.sent.push(data);
      this.onmessage?.({ data });
    }
  }
}

const FRAME = 1 / 60;

async function start(options: Partial<SimulationOptions> = {}) {
  vi.stubGlobal('Worker', ManualWorker);
  const client = await SimulationClient.start({
    system: describeSystem(planetsOnly, createBelt(20, 3)),
    speed: 60,
    budget: 1000,
    ...options,
  });
  const worker = ManualWorker.last;
  const frame = (seconds = FRAME) => {
    worker.run();
    client.timeline.advance(seconds);
  };
  frame(0);
  return { client, worker, frame };
}

/** Position on screen of each body, by identifier. */
function shown(client: SimulationClient): Map<number, number[]> {
  const view = defined(client.timeline.view());
  const result = new Map<number, number[]>();
  for (const kind of ['massive', 'small'] as const) {
    const { count, ids } = view.to.bodies[kind];
    const positions = new Float64Array(3 * count);
    interpolatePositions(view, kind, positions);
    ids.forEach((id, i) => result.set(id, [...positions.subarray(3 * i, 3 * i + 3)]));
  }
  return result;
}

const FAR_BODY: BodyValues = {
  position: [500, 500, 500],
  velocity: [0, 0, 0],
  mass: 1e-12,
  radius: 1e-6,
};

test('the screen advances at the requested speed and reuses its buffers', async () => {
  const { client, frame } = await start();
  for (let i = 0; i < 20; i += 1) frame();
  const { buffersCreated } = client;
  for (let i = 0; i < 100; i += 1) frame();
  expect(client.timeline.time).toBeCloseTo(120, 6);
  expect(buffersCreated).toBe(5);
  expect(client.buffersCreated).toBe(5);
});

test('added and removed bodies never appear with the position of another body', async () => {
  const { client, frame } = await start();
  let previous = shown(client);
  const present = new Set(previous.keys());
  const pending: Promise<unknown>[] = [];
  let id = 0;
  for (let i = 0; i < 120; i += 1) {
    if (i % 7 === 3) {
      const kind = i % 2 ? ('massive' as const) : ('small' as const);
      const added = client.edit([
        { type: 'add', kind, body: { ...FAR_BODY, position: [500, 500, 500 + i] } },
      ]);
      pending.push(added.then(([value]) => present.add(defined(value))));
    }
    if (i % 11 === 5) {
      // From the beginning of each list, so that every later body moves to another place.
      const removed = defined([1, 11][i % 2]) + (id += 1);
      if (present.delete(removed)) pending.push(client.edit([{ type: 'remove', id: removed }]));
    }
    frame(FRAME * (0.3 + (i % 5) / 4));
    const current = shown(client);
    for (const [body, position] of current) {
      const before = previous.get(body);
      if (!before) {
        expect(position[0]).toBeCloseTo(500, 1); // Only added bodies are new.
        continue;
      }
      const moved = Math.hypot(...position.map((value, k) => value - defined(before[k])));
      expect(moved).toBeLessThan(0.1); // Mercury moves less than 0.035 AU in a day.
    }
    previous = current;
  }
  await Promise.all(pending);
  for (let i = 0; i < 10; i += 1) frame();
  expect(new Set(shown(client).keys())).toEqual(present);
});

test('two changes in the same frame are both kept', async () => {
  const { client, frame } = await start();
  frame();
  const first = client.edit([{ type: 'add', kind: 'small', body: FAR_BODY }]);
  const second = client.edit([{ type: 'add', kind: 'massive', body: FAR_BODY }]);
  client.speed = 1;
  frame();
  frame();
  const [a] = await first;
  const [b] = await second;
  expect([...shown(client).keys()]).toEqual(expect.arrayContaining([a, b]));
});

test('a rejected change leaves everything as it was', async () => {
  const { client, frame } = await start();
  frame();
  const before = [...shown(client).keys()];
  const answer = client.edit([
    { type: 'add', kind: 'small', body: FAR_BODY },
    { type: 'remove', id: 123_456 },
  ]);
  frame();
  await expect(answer).rejects.toThrow('The body does not exist');
  const { time } = client.timeline;
  for (let i = 0; i < 5; i += 1) frame();
  expect(client.timeline.time).toBeGreaterThan(time);
  expect([...shown(client).keys()]).toEqual(before);
});

test('changes start from the state on screen, not from states calculated in advance', async () => {
  const { client, frame } = await start();
  for (let i = 0; i < 5; i += 1) frame();
  const time = defined(client.timeline.latest).time;
  void client.edit([{ type: 'add', kind: 'small', body: FAR_BODY }]);
  frame();
  frame(0);
  expect(client.timeline.time).toBeLessThanOrEqual(time + 1);
  expect(shown(client).size).toBe(planetsOnly.length + 21);
});

test('a physics error is reported and a change can solve it', async () => {
  const { client, frame } = await start();
  const problems: string[] = [];
  client.onStop = (message) => problems.push(message);
  for (let i = 0; i < 5; i += 1) frame();
  // Two heavy points that fall towards each other.
  const heavy = { velocity: [0, 0, 0], mass: 1, radius: 0 } as const;
  const answer = client.edit([
    { type: 'add', kind: 'massive', body: { ...heavy, position: [200, 0, 0] } },
    { type: 'add', kind: 'massive', body: { ...heavy, position: [200, 0.05, 0] } },
  ]);
  for (let i = 0; i < 60; i += 1) frame();
  const ids = await answer;
  expect(problems).toEqual(['Two massive bodies came too close to each other to continue']);
  const stopped = client.timeline.time;
  frame();
  expect(client.timeline.time).toBe(stopped); // Still visible, without advancing.
  void client.edit(ids.map((id) => ({ type: 'remove', id })));
  for (let i = 0; i < 10; i += 1) frame();
  expect(client.timeline.time).toBeGreaterThan(stopped + 5);
  expect(problems).toHaveLength(1);
});

test('a small budget slows the simulation, and it does not change the trajectories', async () => {
  const slow = await start({ speed: 60 * 5000, budget: 2 });
  for (let i = 0; i < 40; i += 1) slow.frame();
  const { time } = defined(slow.client.timeline.latest);
  expect(time).toBeGreaterThan(0);
  expect(time).toBeLessThan(5000 * 40 * 0.9);

  const { client, frame } = await start({ speed: 60 * time });
  frame(FRAME / 2);
  expect(defined(client.timeline.latest).time).toBe(time);
  expect(defined(client.timeline.latest).values).toEqual(
    defined(slow.client.timeline.latest).values.subarray(
      0,
      defined(client.timeline.latest).values.length,
    ),
  );
});
