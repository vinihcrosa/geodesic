import { afterEach, describe, expect, test, vi } from 'vitest';
import { AdaptiveResolution, STEPS } from '../src/render/adaptive-resolution';
import { initialQuality, lowerQuality, savedQuality, saveQuality } from '../src/render/quality';

const FRAME = 1000 / 60;

/**
 * A screen with 60 frames per second and a graphics card that needs `cost` ms at full resolution.
 * Returns the resolution after each second, and the time of the last change.
 */
function simulate(
  resolution: AdaptiveResolution,
  cost: number,
  seconds: number,
  { fixed = 0, random = () => 0 }: { fixed?: number; random?: () => number } = {},
) {
  let time = 0;
  let lastChange = 0;
  let changes = 0;
  let owed = 0;
  while (time < seconds * 1000) {
    const work = fixed + cost * resolution.factor ** 2 * (1 + random());
    // Frames that do not fit wait for the next refresh of the screen.
    owed = Math.max(owed + work - FRAME, 0);
    const refreshes = 1 + Math.floor(owed / FRAME);
    owed -= (refreshes - 1) * FRAME;
    time += refreshes * FRAME;
    if (resolution.add(refreshes * FRAME)) {
      lastChange = time;
      changes += 1;
    }
  }
  return { lastChange, changes };
}

describe('adaptive resolution', () => {
  test('does not change when frames are on time', () => {
    const resolution = new AdaptiveResolution();
    expect(simulate(resolution, 14, 30).changes).toBe(0);
    expect(resolution.factor).toBe(1);
  });

  test.each([18, 20, 25, 32, 45, 60])(
    'finds the highest resolution on time in 5 seconds, for %d ms',
    (cost) => {
      const resolution = new AdaptiveResolution();
      const { lastChange } = simulate(resolution, cost, 60);
      expect(lastChange).toBeLessThan(5000);
      // The next resolution would be too slow, and this one is on time or loses almost no frame.
      const higher = STEPS[STEPS.findIndex((factor) => factor === resolution.factor) - 1] ?? 2;
      expect(cost * higher ** 2).toBeGreaterThan(FRAME);
      expect(cost * resolution.factor ** 2).toBeLessThan(FRAME * 1.05);
      expect(resolution.tooSlow).toBe(false);
    },
  );

  test('stays constant when the time of the frames varies', () => {
    for (let seed = 1; seed <= 40; seed += 1) {
      let state = seed;
      const random = () => ((state = (state * 16807) % 2147483647) / 2147483647 - 0.5) * 0.3;
      const resolution = new AdaptiveResolution();
      simulate(resolution, 15 + seed, 5, { random });
      // Later, it can go down a little, but it never goes back and forth.
      expect(simulate(resolution, 15 + seed, 60, { random }).changes).toBeLessThanOrEqual(1);
    }
  });

  test('leaves a margin when it searches, and corrects a small slowness that lasts', () => {
    // With 0.74 a frame would need 16.4 of its 16.7 ms.
    const search = new AdaptiveResolution();
    simulate(search, 30, 5);
    expect(search.factor).toBe(0.63);
    // Warm graphics cards are slower: the cost grows by some percent after the search.
    for (const cost of [17.5, 17.8, 18.1, 19]) {
      const resolution = new AdaptiveResolution();
      expect(simulate(resolution, 15, 10).changes).toBe(0);
      expect(simulate(resolution, cost, 60).changes).toBe(1);
      expect(cost * resolution.factor ** 2).toBeLessThan(FRAME);
    }
  });

  test('sees a full queue of the graphics card before frames are late', () => {
    const resolution = new AdaptiveResolution();
    // Every frame arrives, but above 0.6 the card completes them later and later.
    for (let time = 0; time < 4800; time += FRAME) {
      resolution.addWork(resolution.factor > 0.6 ? 17 + time / 100 : 13);
      resolution.add(FRAME);
    }
    expect(resolution.factor).toBe(0.54);
    // The user moves the camera, and nothing changes: 0.63 is known to be too slow.
    resolution.touch();
    for (let time = 0; time < 4800; time += FRAME) {
      resolution.addWork(13);
      expect(resolution.add(FRAME)).toBe(false);
    }
  });

  /**
   * A card that lowers its clock when it has time to spare: its work seems to need between 9 and
   * 14 ms, or more when that is what it needs at the highest clock.
   */
  function idleCard(resolution: AdaptiveResolution, cost: number, seconds: number, late = 0) {
    let state = 7;
    const widths: number[] = [];
    for (let time = 0; time < seconds * 1000;) {
      state = (state * 16807) % 2147483647;
      const seems = 9 + (5 * state) / 2147483647;
      const interval = time < late ? 2 * FRAME : FRAME;
      resolution.addWork(Math.max(cost * resolution.factor ** 2, seems));
      time += interval;
      if (resolution.add(interval)) widths.push(resolution.factor);
    }
    return widths;
  }

  test('keeps the resolution when frames are late and the card has time to spare', () => {
    expect(idleCard(new AdaptiveResolution(), 8, 8, 1200)).toEqual([]);
    expect(idleCard(new AdaptiveResolution(), 8, 8, 8000)).toEqual([]);
  });

  test('does not go down because of one measurement with a low clock', () => {
    const resolution = new AdaptiveResolution();
    for (let second = 0; second < 4; second += 0.5) {
      // One of every two measurements is over the limit of 15.3 ms.
      for (let time = 0; time < 500; time += FRAME) {
        resolution.addWork(second % 1 === 0 ? 15.6 : 12);
        expect(resolution.add(FRAME)).toBe(false);
      }
    }
  });

  test('does not try again a resolution that filled the card', () => {
    const resolution = new AdaptiveResolution();
    expect(idleCard(resolution, 18, 5)).toEqual([0.86]);
  });

  test('does not go down step by step when pixels are not the cause of a small slowness', () => {
    const resolution = new AdaptiveResolution();
    simulate(resolution, 1, 10);
    expect(simulate(resolution, 0.1, 120, { fixed: 17.2 }).changes).toBeLessThanOrEqual(1);
  });

  test('ignores single late frames and pauses', () => {
    const resolution = new AdaptiveResolution();
    for (let frame = 0; frame < 2000; frame += 1) {
      resolution.add(frame % 50 === 0 ? 90 : frame % 333 === 0 ? 5000 : FRAME);
    }
    expect(resolution.factor).toBe(1);
  });

  test('does not react to a slow second in a scene that was fast', () => {
    const resolution = new AdaptiveResolution();
    simulate(resolution, 12, 10);
    expect(simulate(resolution, 30, 1).changes).toBe(0);
    expect(simulate(resolution, 12, 10).changes).toBe(0);
    expect(simulate(resolution, 30, 5).changes).toBeGreaterThan(0);
  });

  test('returns to the full resolution when an action makes the scene lighter', () => {
    const resolution = new AdaptiveResolution();
    simulate(resolution, 40, 10);
    expect(resolution.factor).toBeLessThan(0.7);
    simulate(resolution, 5, 10);
    expect(resolution.factor).toBeLessThan(0.7);
    resolution.touch();
    simulate(resolution, 5, 5);
    expect(resolution.factor).toBe(1);
  });

  test('gives up when the number of pixels is not the cause', () => {
    const resolution = new AdaptiveResolution();
    simulate(resolution, 1, 10, { fixed: 32 });
    expect(resolution.factor).toBe(1);
    expect(resolution.tooSlow).toBe(false);
  });

  test('tells when the lowest resolution is not enough', () => {
    const resolution = new AdaptiveResolution();
    simulate(resolution, 150, 10);
    expect(resolution.factor).toBe(STEPS.at(-1));
    expect(resolution.tooSlow).toBe(true);
  });
});

describe('quality level', () => {
  afterEach(() => vi.unstubAllGlobals());

  test('starts lower on small computers', () => {
    expect(initialQuality({})).toBe('high');
    expect(initialQuality({ hardwareConcurrency: 12, deviceMemory: 8 })).toBe('high');
    expect(initialQuality({ hardwareConcurrency: 4 })).toBe('medium');
    expect(initialQuality({ hardwareConcurrency: 8, deviceMemory: 2 })).toBe('medium');
    expect(lowerQuality('high')).toBe('medium');
    expect(lowerQuality('low')).toBeNull();
  });

  test('is remembered, and works without storage', () => {
    const values = new Map<string, string>();
    vi.stubGlobal('window', {
      localStorage: {
        getItem: (key: string) => values.get(key) ?? null,
        setItem: (key: string, value: string) => values.set(key, value),
      },
    });
    expect(savedQuality()).toBe('auto');
    saveQuality('ultra');
    expect(savedQuality()).toBe('ultra');
    vi.stubGlobal('window', {});
    expect(savedQuality()).toBe('auto');
    expect(() => saveQuality('low')).not.toThrow();
  });
});
