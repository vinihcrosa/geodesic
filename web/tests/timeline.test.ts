import { expect, test } from 'vitest';
import type { BodyList } from '../src/sim/messages';
import { Timeline, type TimedState } from '../src/sim/timeline';
import { defined } from './helpers';

const NOTHING = {
  count: 0,
  ids: new Int32Array(),
  mass: new Float64Array(),
  radius: new Float64Array(),
};
const LIST: BodyList = { version: 1, massive: NOTHING, small: NOTHING };

/** States one second and `days` apart. The first one has no duration, as in the application. */
function createStates(times: number[], bodies = LIST): TimedState[] {
  return times.map((time, i) => ({
    epoch: 0,
    serial: i + 1,
    bodies,
    time,
    duration: i === 0 ? 0 : 1,
    physicsTime: 1,
    energy: 0,
    momentum: [0, 0, 0],
    angularMomentum: [0, 0, 0],
    buffer: new ArrayBuffer(8),
    values: new Float64Array(1),
  }));
}

function createTimeline(times: number[]) {
  const recycled: ArrayBuffer[] = [];
  const timeline = new Timeline((buffer) => recycled.push(buffer));
  const states = createStates(times);
  for (const state of states) timeline.add(state);
  return { timeline, recycled, buffers: states.map(({ buffer }) => buffer) };
}

test('shows nothing before the first state and then shows it without waiting', () => {
  const { timeline } = createTimeline([]);
  timeline.advance(0.5);
  expect(timeline.view()).toBeNull();
  timeline.add(defined(createStates([7])[0]));
  timeline.advance(0);
  expect(timeline.time).toBe(7);
});

test('measures real time: closer states give slower and smooth motion', () => {
  const { timeline } = createTimeline([0, 10, 12, 13]);
  timeline.advance(0.25);
  expect(timeline.time).toBeCloseTo(2.5);
  timeline.advance(1);
  expect(timeline.time).toBeCloseTo(10.5);
  timeline.advance(1);
  expect(timeline.time).toBeCloseTo(12.25);
});

test('waits when the worker is late, instead of inventing positions', () => {
  const { timeline } = createTimeline([0, 1]);
  timeline.advance(100);
  expect(timeline.time).toBe(1);
  expect(timeline.view()?.fraction).toBe(1);
  timeline.add(defined(createStates([1, 2])[1]));
  timeline.advance(0.5); // The time without states is not recovered with a jump.
  expect(timeline.time).toBeCloseTo(1.5);
});

test('returns each buffer once, only after it leaves the screen', () => {
  const { timeline, recycled, buffers } = createTimeline([0, 1, 2, 3]);
  timeline.advance(0.5);
  expect(recycled).toEqual([]);
  timeline.advance(2);
  expect(recycled).toEqual(buffers.slice(0, 2));
  timeline.advance(5);
  expect(recycled).toEqual(buffers.slice(0, 2));
});

test('discarded states return their buffers and the state on screen stays', () => {
  const { timeline, recycled, buffers } = createTimeline([0, 1, 2, 3]);
  timeline.advance(0.5);
  timeline.discard();
  expect(recycled).toEqual(buffers.slice(2));
  timeline.advance(10);
  expect(timeline.time).toBe(1);
});

test('reports the physics time only for new states', () => {
  const { timeline } = createTimeline([0, 1, 2]);
  timeline.advance(1.5);
  expect(timeline.physicsTime).toBe(3);
  timeline.advance(0.1);
  expect(timeline.physicsTime).toBeNull();
});

test('never interpolates between states with different bodies', () => {
  const { timeline } = createTimeline([0, 1]);
  timeline.advance(1);
  const [edited] = createStates([1], { ...LIST, version: 2 });
  timeline.add(defined(edited));
  timeline.advance(0);
  const view = timeline.view();
  expect(view?.from).toBe(edited);
  expect(view?.to).toBe(edited);
});
