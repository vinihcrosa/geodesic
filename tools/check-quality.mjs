// Checks the quality levels and the adaptive resolution in Chromium, on the real GPU.
// A load for each pixel makes the graphics card as slow as the check needs.
//
//   npm run check:quality [-- --backend=webgl]
//
// After a failure, bench-results/check-quality-<date>.json has every frame, time of the graphics
// card and decision about the resolution of each part.
import { mkdirSync, writeFileSync } from 'node:fs';
import { loadavg } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { describeGpu, openPage, root, serveBuild } from './browser.mjs';

const { values } = parseArgs({ options: { backend: { type: 'string', default: 'webgpu' } } });
const SIZE = { width: 1600, height: 900 };
const FULL = SIZE.width;

const server = await serveBuild();
const { browser, page } = await openPage(SIZE);
let failures = 0;
const results = [];
const recordings = [];
/** Makes a page keep its frames, see `FrameLog` in the engine. */
const record = (target) =>
  target.addInitScript(() => {
    window.geodesicFrames = [];
  });
/** Keeps what a page recorded, before it closes or goes to another address. */
const keep = async (target) => {
  const frames = await target.evaluate(() => window.geodesicFrames ?? []).catch(() => []);
  if (frames.length === 0) return;
  const { search } = new URL(target.url());
  recordings.push({ page: search, after: results.at(-1)?.label ?? null, load: loadavg(), frames });
};
const expect = (label, passed, detail = '') => {
  console.log(`${passed ? 'ok  ' : 'FAILED:'} ${label}${detail && `: ${detail}`}`);
  results.push({ label, passed, detail });
  if (!passed) failures += 1;
};
await record(page);
const open = async (parameters) => {
  await keep(page);
  await page.goto(`${server.url}?backend=${values.backend}&${parameters}`);
  await page.waitForFunction(() => window.geodesicReady, null, { timeout: 30_000 });
};
/** Follows the width of the image and the frames for some time. */
const follow = (seconds) =>
  page.evaluate(async (duration) => {
    const canvas = document.querySelector('.viewport canvas');
    const changes = [];
    const intervals = [];
    const start = performance.now();
    let last = start;
    let width = canvas.width;
    while (performance.now() - start < duration * 1000) {
      const now = await new Promise(requestAnimationFrame);
      if (now > last) intervals.push(now - last);
      last = now;
      if (canvas.width !== width) changes.push({ time: (now - start) / 1000, width: canvas.width });
      width = canvas.width;
    }
    const end = intervals.slice(-90);
    return { width, changes, rate: 1000 / (end.reduce((sum, v) => sum + v, 0) / end.length) };
  }, seconds);
/** In the page: only every second frame arrives, from 0.3 to 1.5 s after the start. */
const delayFrames = () => {
  const request = window.requestAnimationFrame.bind(window);
  let first = 0;
  let previous = 0;
  window.requestAnimationFrame = (callback) =>
    request(function wait(now) {
      if (window.geodesicReady) first ||= now;
      const time = now - first;
      if (first && time > 300 && time < 1500 && now - previous < 20) {
        request(wait);
        return;
      }
      previous = now;
      callback(now);
    });
};
const list = ({ changes }) =>
  changes.map(({ time, width }) => `${width} px at ${time.toFixed(1)} s`).join(', ') || 'none';

try {
  console.log(`${await describeGpu(page)}, ${values.backend}`);

  // A load that gives between 25 and 45 frames per second at the full resolution.
  let load = 200;
  let rate = 60;
  for (let attempt = 0; attempt < 12 && (rate > 42 || rate < 22); attempt += 1) {
    if (attempt > 0) load = Math.round(load * (rate > 42 ? 1.7 : 0.75));
    await open(`scene=calibration&scale=1&load=${load}`);
    ({ rate } = await follow(1.6));
  }
  expect('a load makes the scene slow', rate < 45, `${rate.toFixed(0)} FPS with a load of ${load}`);

  await open(`scene=calibration&quality=high&load=${load}`);
  const search = await follow(5);
  const rest = await follow(12);
  expect(
    'the resolution goes down and is constant within 5 seconds',
    search.width < FULL && rest.changes.length === 0,
    `changes: ${list(search)}; in the next 12 seconds: ${list(rest)}`,
  );
  expect('the scene is smooth again', rest.rate > 57, `${rest.rate.toFixed(1)} FPS`);
  const text = await page.evaluate(() => {
    const ratio = window.devicePixelRatio;
    const canvas = document.querySelector('.viewport canvas');
    const bar = document.querySelector('.scene-bar').getBoundingClientRect();
    return { ratio, page: canvas.clientWidth, height: bar.height };
  });
  expect(
    'the page and its text keep their size',
    text.page === FULL && text.ratio === 1,
    `page ${text.page} px wide, image ${rest.width} px`,
  );

  await open('scene=system&focus=saturn');
  await page.keyboard.press('Escape');
  const calm = await follow(5);
  expect(
    'the solar system stays at the full resolution',
    calm.width === FULL && calm.changes.length === 0,
    `${calm.width} px, ${calm.rate.toFixed(1)} FPS`,
  );

  // Levels, without losing the simulation or the place of the camera.
  const date = () => page.locator('.time-value.date').innerText();
  let before = '';
  await page.getByRole('button', { name: 'Geodesic, menu' }).click();
  const widths = {};
  for (const [name, expected] of [
    ['Low', 0.55],
    ['Medium', 0.8],
    ['Ultra', 1.4],
    ['High', 1],
  ]) {
    await page.getByRole('radio', { name }).click();
    await page
      .waitForFunction(
        (width) =>
          document.querySelector('.viewport canvas')?.width === width &&
          !document.querySelector('.cover'),
        Math.floor(FULL * expected),
        { timeout: 15_000 },
      )
      .catch(() => undefined);
    widths[name] = await page.evaluate(
      () => document.querySelector('.viewport canvas:not(.cover)').width,
    );
    if (name === 'Low') {
      await page.reload();
      await page.waitForFunction(() => window.geodesicReady);
      const saved = await page.evaluate(() => document.querySelector('.viewport canvas').width);
      expect(
        'the level is remembered after a reload',
        saved === Math.floor(FULL * 0.55),
        `${saved} px`,
      );
      await page.getByRole('button', { name: 'Geodesic, menu' }).click();
      before = await date();
    }
  }
  expect(
    'every level changes the image while the scene runs',
    widths.Low === 880 && widths.Medium === 1280 && widths.High === 1600 && widths.Ultra === 2240,
    JSON.stringify(widths),
  );
  const title = await page.locator('.details h1').innerText();
  expect('the camera stays with the same world', title === 'Saturn', title);
  const after = await date();
  const show = (text) => text.replace('\n', ' ');
  expect('the time continues', after > before, `from ${show(before)} to ${show(after)}`);

  // The automatic level goes down when the lowest resolution is not enough. Here the browser
  // delays each frame in proportion to the pixels of the image: 100 ms at the full resolution. The
  // card says that it needed that time, as a slow one does.
  await page.evaluate(() => localStorage.clear());
  await page.addInitScript((full) => {
    const request = window.requestAnimationFrame.bind(window);
    let previous = 0;
    const cost = () => {
      const width = document.querySelector('.viewport canvas:not(.cover)')?.width ?? 0;
      return 100 * (width / full) ** 2;
    };
    GPUQueue.prototype.onSubmittedWorkDone = () =>
      new Promise((resolve) => setTimeout(resolve, cost()));
    window.requestAnimationFrame = (callback) =>
      request(function wait(now) {
        if (now - previous < cost() - 4) {
          request(wait);
          return;
        }
        previous = now;
        callback(now);
      });
  }, FULL);
  await open('scene=system&focus=saturn');
  await page.waitForTimeout(12_000);
  await page.getByRole('button', { name: 'Geodesic, menu' }).click();
  const level = await page.locator('.scene-menu small[aria-live]').innerText();
  expect('on a very slow card, the automatic level goes down', level.includes('Medium'), level);

  // This page would go on using the graphics card.
  await keep(page);
  await browser.close();

  // The screen of the reference computer, where the full resolution is known to fit. A wrong
  // measure of the graphics card would lower it without a reason. The second time, something that
  // is not the card delays every frame during more than a second.
  for (const [backend, late] of [
    ['webgpu', false],
    ['webgpu', true],
    ['webgl', false],
    ['webgl', true],
  ]) {
    const screen = await openPage({ width: 1512, height: 982, scale: 2 });
    try {
      await record(screen.page);
      if (late) await screen.page.addInitScript(delayFrames);
      await screen.page.goto(
        `${server.url}?scene=system&encounter=giant-impact&title=0&backend=${backend}`,
      );
      await screen.page.waitForFunction(() => window.geodesicReady, null, { timeout: 30_000 });
      await screen.page.waitForTimeout(6000);
      const width = await screen.page.evaluate(
        () => document.querySelector('.viewport canvas').width,
      );
      const cause = late ? 'late frames with another cause keep' : 'an impact keeps';
      expect(`${cause} every pixel of a large screen on ${backend}`, width === 3024, `${width} px`);
    } finally {
      await keep(screen.page);
      await screen.browser.close();
    }
  }
} finally {
  await browser.close();
  await server.close();
}
if (failures > 0) {
  const folder = join(root, 'bench-results');
  mkdirSync(folder, { recursive: true });
  const file = join(folder, `check-quality-${new Date().toISOString().replaceAll(':', '-')}.json`);
  writeFileSync(file, JSON.stringify({ results, recordings }));
  console.error(`${failures} checks failed. The frames are in ${file}`);
  process.exit(1);
}
