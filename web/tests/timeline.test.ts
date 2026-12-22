import { expect, test } from 'vitest';
import { Timeline } from '../src/sim/timeline';

function createTimeline(times: number[]) {
  const recycled: ArrayBuffer[] = [];
  const timeline = new Timeline((buffer) => recycled.push(buffer));
  const buffers = times.map((time) => {
    const buffer = new ArrayBuffer(8);
    timeline.add({ time, physicsTime: 1, buffer, positions: new Float64Array(buffer).fill(time) });
    return buffer;
  });
  return { timeline, recycled, buffers };
}

function shown(timeline: Timeline): number {
  const view = timeline.view();
  if (!view) return NaN;
  const from = view.from[0] ?? NaN;
  return from + ((view.to[0] ?? NaN) - from) * view.fraction;
}

test('shows nothing until two states exist', () => {
  const { timeline } = createTimeline([1]);
  timeline.advance(0.5);
  expect(timeline.view()).toBeNull();
});

test('interpolates between the states around the time on screen', () => {
  const { timeline } = createTimeline([1, 2, 3]);
  timeline.advance(1.25);
  expect(shown(timeline)).toBeCloseTo(1.25);
  timeline.advance(1);
  expect(shown(timeline)).toBeCloseTo(2.25);
});

test('waits when the worker is late, instead of inventing positions', () => {
  const { timeline } = createTimeline([1, 2]);
  timeline.advance(100);
  expect(timeline.time).toBe(2);
  expect(shown(timeline)).toBe(2);
});

test('returns each buffer once, only after it leaves the screen', () => {
  const { timeline, recycled, buffers } = createTimeline([1, 2, 3, 4]);
  timeline.advance(1.5);
  expect(recycled).toEqual([]);
  timeline.advance(2);
  expect(recycled).toHaveLength(2);
  expect(recycled[0]).toBe(buffers[0]);
  expect(recycled[1]).toBe(buffers[1]);
});

test('reports the physics time only for new states', () => {
  const { timeline } = createTimeline([1, 2, 3]);
  timeline.advance(1.5);
  expect(timeline.physicsTime).toBe(2);
  timeline.advance(0.1);
  expect(timeline.physicsTime).toBeNull();
});
