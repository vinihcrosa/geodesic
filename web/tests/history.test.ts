import { beforeAll, describe, expect, test } from 'vitest';
import type { CoreExports } from '../src/sim/core';
import { HISTORY_LENGTH, type BodyChange, type BodyValues } from '../src/sim/messages';
import { describeSystem, solarSystem } from '../src/sim/systems';
import { FRAME, createBelt, defined, loadCoreFile, startSimulation } from './helpers';

let core: CoreExports;
beforeAll(async () => {
  core = await loadCoreFile();
});

const STAR: BodyValues = {
  position: [3, 0, 0.5],
  velocity: [0, 0.005, 0],
  mass: 0.5,
  radius: 0.002,
};
const PLANET: BodyValues = { ...STAR, position: [0, 4, 0], mass: 1e-3 };
const add = (body: BodyValues): BodyChange => ({ type: 'add', kind: 'massive', body });

async function start(smallBodies = 200) {
  const system = { ...describeSystem(solarSystem, createBelt(smallBodies, 5)), collisions: true };
  const { client, worker } = await startSimulation(core, { system, speed: 30, budget: 1000 });
  const run = (frames: number) => {
    for (let i = 0; i < frames; i += 1) {
      worker.run();
      client.timeline.advance(FRAME);
    }
  };
  /** Runs an action, and shows its state in a pause. */
  const act = async <T>(action: Promise<T>): Promise<T> => {
    worker.run();
    const answer = await action;
    worker.run();
    client.timeline.advance(1, -Infinity);
    return answer;
  };
  const state = () => {
    const { time, values, bodies } = defined(client.timeline.latest);
    const { massive, small } = bodies;
    const count = 6 * (massive.count + small.count);
    return {
      time,
      values: values.slice(0, count),
      ids: [...massive.ids, ...small.ids],
      mass: [...massive.mass],
      radius: [...massive.radius],
    };
  };
  run(20);
  return { client, run, act, state };
}

describe('history of the edits', () => {
  test('undo restores the exact state, and so does what follows', async () => {
    const { client, run, state } = await start();
    client.timeline.advance(1, -Infinity);
    const before = state();
    run(30);
    const later = state();
    // The same moment again: nothing depends on what the page did in between.
    const { client: other, run: runOther, act: actOther, state: stateOther } = await start();
    other.timeline.advance(1, -Infinity);
    expect(stateOther()).toEqual(before);
    const [id] = await actOther(other.edit([add(STAR)], 'record'));
    expect(stateOther().ids).toContain(id);
    runOther(40);
    expect(stateOther().time).toBeGreaterThan(before.time);
    await actOther(other.undo());
    expect(stateOther()).toEqual(before);
    runOther(30);
    expect(stateOther()).toEqual(later);
    client.dispose();
    other.dispose();
  });

  test('redo returns to the state after each edit, until another edit', async () => {
    const { client, run, act, state } = await start();
    client.timeline.advance(1, -Infinity);
    const states = [state()];
    const id = defined(solarSystem.findIndex((body) => body.id === 'earth')) + 1;
    const edits: BodyChange[][] = [
      [add(STAR)],
      [{ type: 'set', id, body: { ...PLANET, shape: null } }],
      [{ type: 'remove', id: id + 1 }],
      [{ type: 'kind', id, kind: 'small' }],
    ];
    for (const changes of edits) {
      await act(client.edit(changes, 'record'));
      states.push(state());
    }
    run(12);
    for (let i = edits.length - 1; i >= 0; i -= 1) {
      await act(client.undo());
      expect(state()).toEqual(states[i]);
    }
    await expect(act(client.undo())).rejects.toThrow('nothing to undo');
    for (let i = 1; i <= 2; i += 1) {
      await act(client.redo());
      expect(state()).toEqual(states[i]);
    }
    await act(client.edit([add({ ...PLANET, position: [9, 9, 9] })], 'record'));
    await expect(act(client.redo())).rejects.toThrow('nothing to redo');
    await act(client.undo());
    expect(state()).toEqual(states[2]);
    client.dispose();
  });

  test('a rejected edit is not in the history, and the oldest edits are forgotten', async () => {
    const { client, act, state } = await start(10);
    client.timeline.advance(1, -Infinity);
    const before = state();
    await expect(act(client.edit([add(PLANET), add(PLANET)], 'record'))).rejects.toThrow(
      'the same place',
    );
    expect(state()).toEqual(before);
    await expect(act(client.undo())).rejects.toThrow('nothing to undo');
    const count = HISTORY_LENGTH + 5;
    for (let i = 0; i < count; i += 1) {
      await act(client.edit([add({ ...PLANET, position: [9, i, 3] })], 'record'));
    }
    for (let i = 0; i < HISTORY_LENGTH; i += 1) await act(client.undo());
    await expect(act(client.undo())).rejects.toThrow('nothing to undo');
    expect(state().ids).toHaveLength(before.ids.length + 5);
    client.dispose();
  });
});
