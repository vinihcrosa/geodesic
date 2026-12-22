import { beforeAll, expect, test } from 'vitest';
import { SimulationClock, SPEEDS } from '../src/sim/clock';
import type { CoreExports } from '../src/sim/core';
import { CoreMemory, MASSIVE, SMALL } from '../src/sim/core';
import { buildSystem } from '../src/sim/runner';
import { describeSystem, solarSystem } from '../src/sim/systems';
import { formatDate, formatDuration } from '../src/ui/format';
import { FRAME, createBelt, defined, loadCoreFile, startSimulation } from './helpers';

let core: CoreExports;
beforeAll(async () => {
  core = await loadCoreFile();
});

const SYSTEM = describeSystem(solarSystem, createBelt(50, 5));

async function start(speed: number, budget = 1000) {
  const { client, worker } = await startSimulation(core, { system: SYSTEM, speed, budget });
  const clock = new SimulationClock(client, 2461041.5);
  const run = (frames: number, seconds = FRAME) => {
    for (let i = 0; i < frames; i += 1) {
      worker.run();
      clock.advance(seconds);
    }
  };
  run(2, 0);
  return { client, clock, run };
}

test('the speed never changes the trajectories, not even in the last digit', async () => {
  const { client, clock, run } = await start(1);
  for (const speed of [1 / 24, 30, 1 / 86_400, 365.25, 4]) {
    clock.setSpeed(speed);
    run(7, FRAME * 0.7);
    clock.toggle();
    run(2);
    clock.toggle();
  }
  const state = defined(client.timeline.latest);
  expect(state.time).toBeGreaterThan(25);

  const memory = new CoreMemory(core);
  const simulation = buildSystem(core, memory, SYSTEM);
  expect(core.geo_advance(simulation, state.time, 0)).toBe(0);
  const expected = new Float64Array(6 * (solarSystem.length + 50));
  let offset = 0;
  for (const kind of [MASSIVE, SMALL] as const) {
    const count = core.geo_count(simulation, kind);
    for (let field = 0; field < 6; field += 1) {
      memory.copyDoubles(core.geo_field(simulation, kind, field), count, expected, offset);
      offset += count;
    }
  }
  expect(state.values.subarray(0, expected.length)).toEqual(expected);
});

test('a pause stops time, also at a very high speed', async () => {
  const { client, clock, run } = await start(100);
  run(10, FRAME * 0.7);
  clock.pause();
  run(3);
  const { time } = client.timeline;
  expect(client.timeline.latest?.time).toBe(time);
  run(100);
  expect(client.timeline.time).toBe(time);
  expect(clock.state.paused).toBe(true);
  clock.resume();
  run(6);
  expect(client.timeline.time).toBeGreaterThan(time + 5);
});

test('a step advances what passes in one second and pauses', async () => {
  const { client, clock, run } = await start(4);
  clock.pause();
  run(3);
  const { time } = client.timeline;
  clock.step();
  run(200);
  expect(client.timeline.time - time).toBeCloseTo(4, 9);
  clock.step();
  run(10);
  clock.step(); // Before the previous one finishes.
  run(300);
  expect(client.timeline.time - time).toBeCloseTo(12, 9);
  expect(clock.paused).toBe(true);
});

test('changing the speed during a pause keeps the pause', async () => {
  const { client, clock, run } = await start(1);
  clock.pause();
  run(3);
  const { time } = client.timeline;
  clock.changeSpeed(1);
  run(20);
  expect(clock.state).toMatchObject({ paused: true, speed: 4 });
  expect(client.timeline.time).toBe(time);
});

test('bodies added during a pause appear at once', async () => {
  const { client, clock, run } = await start(1);
  clock.pause();
  run(3);
  const { time } = client.timeline;
  const body = { position: [5, 5, 5], velocity: [0, 0, 0], mass: 0, radius: 0 } as const;
  const added = client.edit([{ type: 'add', kind: 'small', body }]);
  run(2);
  const [id] = await added;
  const state = defined(client.timeline.latest);
  expect([...state.bodies.small.ids]).toContain(id);
  expect(client.timeline.time).toBe(time);
});

test('reports the achieved speed, and an excessive one is reduced', async () => {
  const normal = await start(10);
  normal.run(60);
  expect(normal.clock.state.achieved).toBeCloseTo(10, 6);

  const excessive = await start(36_525, 2);
  excessive.run(40);
  const { achieved } = excessive.clock.state;
  expect(achieved).toBeGreaterThan(0);
  expect(achieved).toBeLessThan(36_525 / 2);
});

test('faster and slower follow the list and stop at its ends', async () => {
  const { clock } = await start(5);
  clock.changeSpeed(1);
  expect(clock.state.speed).toBeCloseTo(10);
  clock.changeSpeed(-1);
  clock.changeSpeed(-1);
  expect(clock.state.speed).toBeCloseTo(1);
  for (let i = 0; i < 20; i += 1) clock.changeSpeed(1);
  expect(clock.state.speed).toBeCloseTo(defined(SPEEDS.at(-1)));
  for (let i = 0; i < 20; i += 1) clock.changeSpeed(-1);
  expect(clock.state.speed).toBeCloseTo(defined(SPEEDS[0]));
});

test.each([
  [2461041.5, '1 Jan 2026', '00:00:00'],
  [2451545, '1 Jan 2000', '12:00:00'],
  [2461041.5 + 365.75, '1 Jan 2027', '18:00:00'],
])('Julian day %f is %s', (day, date, time) => {
  expect(formatDate(day)).toEqual({ date, time });
});

test('dates outside the calendar of JavaScript show only the year', () => {
  expect(formatDate(2461041.5 + 365.25 * 1e6)).toEqual({ date: 'Year 1,002,026', time: '' });
});

test.each([
  [1 / 86_400, '1 second'],
  [1 / 144, '10 minutes'],
  [0.25, '6 hours'],
  [0.9999999, '1 day'],
  [4, '4 days'],
  [365.25, '1 year'],
  [456.5625, '1.25 years'],
  [36_525_000, '100,000 years'],
  [0, '0 seconds'],
])('%f days are %s', (days, text) => {
  expect(formatDuration(days)).toBe(text);
});
