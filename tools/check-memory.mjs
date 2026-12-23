// Leaves one page of the application working for an hour, and measures if its memory grows.
//
// Each cycle opens two saved scenes, one with everything around the black hole and one of the solar
// system with a black hole in the place of the Sun. Each one is a new simulation, with new images and
// shaders. It also changes the views of gravity, the quality and the bodies. The memory is always
// measured at the same moment of a cycle, after a collection of what is not used anymore.
//
//   npm run check:memory [-- --minutes=60 --backend=webgpu]
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { describeGpu, openPage, root, serveBuild } from './browser.mjs';

const { values } = parseArgs({
  options: {
    minutes: { type: 'string', default: '60' },
    backend: { type: 'string', default: 'webgpu' },
  },
});
const { backend } = values;
const length = Number(values.minutes) * 60_000;
/** Part of the session at the start that is not compared: caches and the compiler fill up. */
const SETTLING = 0.25;
/** Growth in an hour, compared with the memory at the start, that would be a leak. */
const MOST = 0.1;

const server = await serveBuild();
const { browser, page } = await openPage({ width: 1440, height: 900 });
page.setDefaultTimeout(60_000);
const errors = [];
page.on('pageerror', (error) => errors.push(error.message));
const session = await page.context().newCDPSession(page);
const processes = await browser.newBrowserCDPSession();

/** Memory in MB: of the objects of the page, and of the processes of the page and of the graphics card. */
async function measure() {
  for (let i = 0; i < 3; i += 1) await session.send('HeapProfiler.collectGarbage');
  const {
    usedSize,
    embedderHeapUsedSize = 0,
    backingStorageSize = 0,
  } = await session.send('Runtime.getHeapUsage');
  const { processInfo } = await processes.send('SystemInfo.getProcessInfo');
  const size = (type) => {
    const ids = processInfo.filter((info) => info.type === type).map(({ id }) => id);
    if (ids.length === 0) return 0;
    const lines = execFileSync('ps', ['-o', 'rss=', '-p', ids.join()], { encoding: 'utf8' });
    return (
      lines
        .trim()
        .split('\n')
        .reduce((sum, line) => sum + Number(line), 0) / 1024
    );
  };
  return {
    objects: (usedSize + embedderHeapUsedSize + backingStorageSize) / 2 ** 20,
    page: size('renderer'),
    graphics: size('GPU'),
  };
}

const library = page.locator('.library');
const start = async (parameters) => {
  await page.goto(`${server.url}?backend=${backend}&${parameters}`);
  await page.waitForFunction(() => window.geodesicReady, null, { timeout: 120_000 });
};
async function save(name) {
  await page.keyboard.press('Control+s');
  await library.getByRole('textbox').fill(name);
  await page.keyboard.press('Enter');
  await library.locator('li > button:first-child', { hasText: name }).waitFor();
}
async function open(name) {
  await page.keyboard.press('Control+s');
  await library.locator('li > button:first-child', { hasText: name }).click();
  await library.waitFor({ state: 'detached' });
}
const visit = (name) =>
  page.locator('.body-list').getByRole('button', { name, exact: true }).click();

async function cycle() {
  await open('Everything');
  await page.waitForTimeout(8000);
  await visit('Goliath');
  await page.waitForTimeout(4000);
  await visit('Black hole');
  await page.waitForTimeout(4000);
  await open('Sun');
  await page.waitForTimeout(4000);
  await page.keyboard.press('g');
  await page.waitForTimeout(3000);
  await page.keyboard.press('g');
  await page.getByRole('button', { name: 'Add a body' }).click();
  await page.locator('.gallery').getByRole('button', { name: 'Blue star' }).click();
  await page.getByRole('button', { name: 'Automatic' }).click();
  await page.waitForTimeout(5000);
  await page.keyboard.press('Control+z');
  await visit('Saturn');
  await page.waitForTimeout(6000);
}

/** Growth of a value in an hour, from the line that is closest to all of its measurements. */
function growth(samples, key) {
  const mean = (list) => list.reduce((a, b) => a + b, 0) / list.length;
  const [x, y] = [samples.map(({ time }) => time), samples.map((sample) => sample[key])];
  const [cx, cy] = [mean(x), mean(y)];
  const top = x.reduce((sum, v, i) => sum + (v - cx) * (y[i] - cy), 0);
  const slope =
    top /
    Math.max(
      x.reduce((sum, v) => sum + (v - cx) ** 2, 0),
      1e-9,
    );
  return { slope: slope * 60, mean: cy };
}

const samples = [];
let failed = false;
try {
  await start('scene=system&lesson=everything');
  console.log(`${backend}: ${await describeGpu(page)}`);
  await page.waitForTimeout(20_000);
  await save('Everything');
  await start('scene=system&sun=black-hole&encounter=rain');
  await page.waitForTimeout(15_000);
  await save('Sun');
  await page.keyboard.press('Escape');
  const begin = Date.now();
  while (Date.now() - begin < length) {
    await cycle();
    const sample = { time: (Date.now() - begin) / 60_000, ...(await measure()) };
    samples.push(sample);
    const text = Object.entries(sample).map(([key, value]) => `${key} ${value.toFixed(1)}`);
    console.log(text.join(', '));
  }
  const settled = samples.filter(({ time }) => time * 60_000 > SETTLING * length);
  for (const key of ['objects', 'page', 'graphics']) {
    const { slope, mean } = growth(settled, key);
    const good = slope < MOST * mean;
    failed ||= !good;
    console.log(
      `${good ? 'ok    ' : 'FAILED'} ${backend}: ${key}, ${mean.toFixed(0)} MB on average, ` +
        `${slope >= 0 ? '+' : ''}${slope.toFixed(1)} MB in an hour`,
    );
  }
  failed ||= errors.length > 0;
  console.log(`${samples.length} cycles, ${errors.length} errors ${errors.join('; ')}`);
} catch (error) {
  failed = true;
  console.log(`FAILED ${error.message}`);
} finally {
  await browser.close();
  await server.close();
}
const output = join(root, 'bench-results');
mkdirSync(output, { recursive: true });
writeFileSync(join(output, `memory-${backend}.json`), `${JSON.stringify(samples, null, 2)}\n`);
process.exitCode = failed ? 1 : 0;
