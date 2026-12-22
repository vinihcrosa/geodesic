// Checks in a real browser that problems of the physics never freeze the page.
//
//   npm run check:simulation [-- --images=<directory>]
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { describeGpu, openPage, serveBuild } from './browser.mjs';

const { values } = parseArgs({ options: { images: { type: 'string' } } });
if (values.images) mkdirSync(values.images, { recursive: true });

/** Longest time between frames that a person does not notice as a pause, in milliseconds. */
const LONGEST_FRAME = 50;

/** Intervals between frames during some seconds, and the time to answer to a click. */
function measureFrames(seconds) {
  return new Promise((resolve) => {
    const intervals = [];
    let previous = performance.now();
    const end = previous + seconds * 1000;
    const frame = () => {
      const now = performance.now();
      intervals.push(now - previous);
      previous = now;
      if (now < end) requestAnimationFrame(frame);
      else {
        intervals.sort((a, b) => a - b);
        resolve({
          frames: intervals.length,
          median: intervals[intervals.length >> 1],
          longest: intervals.at(-1),
        });
      }
    };
    requestAnimationFrame(frame);
  });
}

/** Adds two heavy bodies that fall towards each other to the system sent to the worker. */
function addCollision() {
  const { postMessage } = Worker.prototype;
  Worker.prototype.postMessage = function (command, transfer) {
    if (command.type === 'create') {
      const body = (y) => ({ position: [200, y, 0], velocity: [0, 0, 0], mass: 1, radius: 0 });
      command.system.massive.push(body(0), body(0.1));
    }
    return postMessage.call(this, command, transfer);
  };
}

const cases = [
  {
    name: 'slow-physics',
    title: 'Each state takes 400 ms to calculate',
    query: 'scene=asteroids&delay=400',
  },
  {
    name: 'excessive-speed',
    title: 'Speed of 100,000 days per second',
    query: 'scene=asteroids&speed=100000',
  },
  {
    name: 'core-error',
    title: 'Two massive bodies collide',
    query: 'scene=asteroids',
    init: addCollision,
    message: 'Two massive bodies came too close to each other',
  },
  {
    name: 'missing-core',
    title: 'The core cannot be downloaded',
    query: 'scene=asteroids',
    block: '**/*.wasm',
    message: 'This scene could not start',
  },
];

const server = await serveBuild();
let failed = false;
try {
  for (const { name, title, query, init, block, message } of cases) {
    const { browser, page } = await openPage({ width: 1600, height: 900 });
    try {
      if (init) await page.addInitScript(init);
      if (block) await page.route(block, (route) => route.abort());
      await page.goto(`${server.url}?${query}`);
      if (message) await page.getByText(message).waitFor({ timeout: 30_000 });
      else await page.waitForFunction('window.geodesicReady', null, { timeout: 30_000 });
      await page.waitForTimeout(1000);
      const { frames, median, longest } = await page.evaluate(measureFrames, 4);
      const begin = performance.now();
      if (block) await page.getByRole('link').first().hover();
      else await page.getByRole('button', { name: 'Performance' }).click();
      const answer = performance.now() - begin;
      if (values.images) {
        await page.waitForTimeout(1500);
        await page.screenshot({ path: join(values.images, `${name}.png`) });
      }
      const good = longest < LONGEST_FRAME && answer < 500;
      failed ||= !good;
      console.log(
        `${good ? 'ok  ' : 'FAIL'} ${title}: ${frames} frames in 4 s, median ` +
          `${median.toFixed(1)} ms, longest ${longest.toFixed(1)} ms, ` +
          `click in ${answer.toFixed(0)} ms (${await describeGpu(page)})`,
      );
    } finally {
      await browser.close();
    }
  }
} finally {
  await server.close();
}
process.exitCode = failed ? 1 : 0;
