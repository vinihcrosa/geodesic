// Checks in a real browser the control of time, and that problems of the physics never freeze the
// page.
//
//   npm run check:simulation [-- --images=<directory>] [--only=<case>]
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { describeGpu, openPage, serveBuild } from './browser.mjs';

const { values } = parseArgs({ options: { images: { type: 'string' }, only: { type: 'string' } } });
if (values.images) mkdirSync(values.images, { recursive: true });

const SECONDS = 3;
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

/** Simulated date on screen, in days since 1970. */
async function readDate(page) {
  const [date, time] = await page.locator('.time-bar .date > *').allTextContents();
  return Date.parse(`${date} ${time} UTC`) / 86_400_000;
}

/** Hides the page as the browser does when another tab is opened, and shows it again. */
async function hidePage(page, hidden) {
  await page.evaluate((value) => {
    Object.defineProperty(document, 'hidden', { configurable: true, value });
    document.dispatchEvent(new Event('visibilitychange'));
  }, hidden);
}

/** Uses the keyboard and hides the page. Returns the failed expectations. */
async function checkTime(page) {
  const failures = [];
  const expect = (name, good) => {
    if (!good) failures.push(name);
  };
  const speed = page.locator('.time-bar .speed strong');
  await page.keyboard.press('ArrowDown');
  expect('slower', (await speed.textContent()) === '1 day / s');
  await page.keyboard.press('ArrowUp');
  expect('faster', (await speed.textContent()) === '4 days / s');

  await page.waitForTimeout(500);
  await hidePage(page, true);
  await page.waitForTimeout(200);
  const hidden = await readDate(page);
  await page.waitForTimeout(3000);
  expect('time stops while hidden', (await readDate(page)) === hidden);
  await hidePage(page, false);
  await page.waitForTimeout(250);
  const jump = (await readDate(page)) - hidden;
  expect(`no jump when visible again (${jump.toFixed(2)} days)`, jump > 0 && jump < 2.5);

  await page.keyboard.press('Space');
  await page.waitForTimeout(300);
  const paused = await readDate(page);
  await page.waitForTimeout(500);
  expect('pause', (await readDate(page)) === paused);
  await page.keyboard.press('ArrowRight');
  await page.waitForTimeout(1500);
  const step = (await readDate(page)) - paused;
  expect(`a step is 4 days (${step.toFixed(4)})`, Math.abs(step - 4) < 2 / 86_400);
  await page.keyboard.press('Space');
  await page.waitForTimeout(1000);
  expect('resume', (await readDate(page)) > paused + 5);
  return failures;
}

/** Clicks bodies in the technical view and reads the panel. Returns the failed expectations. */
async function checkSelection(page) {
  const failures = [];
  const expect = (name, good) => {
    if (!good) failures.push(name);
  };
  await page.evaluate(() => {
    navigator.clipboard.writeText = (text) => {
      window.copiedText = text;
      return Promise.resolve();
    };
  });
  const readCopy = async () => {
    await page.getByRole('button', { name: 'Copy exact values' }).click();
    return JSON.parse(await page.evaluate('window.copiedText'));
  };
  const panel = page.locator('.inspector');
  await page.keyboard.press('Space');
  await page.waitForTimeout(300);

  const label = await page.locator('.labels').getByText('Earth', { exact: true }).boundingBox();
  await page.mouse.click(label.x - 12, label.y + label.height / 2);
  await page.waitForTimeout(250);
  const earth = await readCopy();
  expect('a click selects the Earth', earth.name === 'Earth' && earth.mass > 3e-6);
  const text = (await panel.innerText()).replaceAll('−', '-');
  for (const value of earth.position) {
    expect(`the panel shows ${value}`, text.includes(`${value.toFixed(8)} AU`));
  }
  const speed = (Math.hypot(...earth.velocity) * 149_597_870.7) / 86_400;
  expect(`the panel shows ${speed} km/s`, text.includes(`${speed.toFixed(3)} km/s`));

  await panel.getByRole('button', { name: 'Follow' }).click();
  await page.waitForTimeout(1500);
  const moon = page.locator('.labels').getByText('Moon', { exact: true });
  expect('following the Earth shows the Moon', (await moon.count()) === 1);
  const box = await page.locator('.selection-ring').boundingBox();
  const { width, height } = page.viewportSize();
  const offset = Math.hypot(box.x + box.width / 2 - width / 2, box.y + box.height / 2 - height / 2);
  expect(`the Earth is in the center (${offset.toFixed(1)} px away)`, offset < 1);

  await panel.getByRole('combobox').selectOption({ label: 'Mars' });
  await page.waitForTimeout(250);
  expect('the list selects Mars', (await readCopy()).name === 'Mars');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(250);
  expect('Escape removes the selection', (await panel.innerText()).includes('Click a body'));
  await page.keyboard.press('Space');
  return failures;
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
    name: 'time-control',
    title: 'Keyboard, pause, step and hidden page',
    query: 'scene=stress&speed=4',
    check: checkTime,
  },
  {
    name: 'selection',
    title: 'Selection in the technical view',
    query: 'scene=solar-system',
    check: checkSelection,
  },
  {
    name: 'slow-physics',
    title: 'Each state takes 400 ms to calculate',
    query: 'scene=stress&delay=400',
  },
  {
    name: 'excessive-speed',
    title: 'Speed of 100,000 days per second',
    query: 'scene=stress&speed=100000',
  },
  {
    name: 'core-error',
    title: 'Two massive bodies collide',
    query: 'scene=stress&speed=4',
    init: addCollision,
    message: 'Two massive bodies came too close to each other',
  },
  {
    name: 'missing-core',
    title: 'The core cannot be downloaded',
    query: 'scene=stress&speed=4',
    block: '**/*.wasm',
    message: 'The scene could not start',
  },
];

const server = await serveBuild();
let failed = false;
try {
  for (const { name, title, query, init, block, message, check } of cases) {
    if (values.only && values.only !== name) continue;
    const { browser, page } = await openPage({ width: 1600, height: 900 });
    try {
      if (init) await page.addInitScript(init);
      if (block) await page.route(block, (route) => route.abort());
      await page.goto(`${server.url}?${query}`);
      if (message) await page.getByText(message).waitFor({ timeout: 30_000 });
      else await page.waitForFunction('window.geodesicReady', null, { timeout: 30_000 });
      await page.waitForTimeout(1000);
      const failures = check ? await check(page) : [];
      const { frames, median, longest } = await page.evaluate(measureFrames, SECONDS);
      const begin = performance.now();
      if (block) await page.getByRole('link').first().hover();
      else await page.getByRole('button', { name: 'Performance' }).click();
      const answer = performance.now() - begin;
      if (values.images) {
        await page.waitForTimeout(1500);
        await page.screenshot({ path: join(values.images, `${name}.png`) });
      }
      const good = longest < LONGEST_FRAME && answer < 500 && failures.length === 0;
      failed ||= !good;
      console.log(
        `${good ? 'ok  ' : 'FAIL'} ${title}: ${frames} frames in ${SECONDS} s, median ` +
          `${median.toFixed(1)} ms, longest ${longest.toFixed(1)} ms, ` +
          `click in ${answer.toFixed(0)} ms (${await describeGpu(page)})`,
      );
      for (const failure of failures) console.log(`     failed: ${failure}`);
    } finally {
      await browser.close();
    }
  }
} finally {
  await server.close();
}
process.exitCode = failed ? 1 : 0;
