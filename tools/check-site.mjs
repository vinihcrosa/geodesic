// Checks the site as a visitor receives it: every file arrives from the path of the project, the
// first scene fits in its download budget, and every world and scene opens.
// Without an address, it checks the local build under the same path.
//
//   npm run check:site [-- --url=https://vinihcrosa.github.io/geodesic/] [--engine=chrome]
//
// The engines `firefox` and `webkit` need: npx playwright-core install firefox webkit
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { firefox, webkit } from 'playwright-core';
import { preview } from 'vite';
import { build, openPage, root } from './browser.mjs';

const { values } = parseArgs({
  options: {
    url: { type: 'string' },
    engine: { type: 'string', default: 'chrome' },
    images: { type: 'string' },
  },
});
/** Limit for the first interactive scene, in MB. */
const BUDGET = 25;

let server = null;
let { url } = values;
if (!url) {
  build();
  server = await preview({
    root: join(root, 'web'),
    base: '/geodesic/',
    logLevel: 'silent',
    preview: { port: 0 },
  });
  url = server.resolvedUrls.local[0];
}

const engines = { firefox, webkit };
const size = { width: 1440, height: 900 };
let browser;
let page;
if (values.engine === 'chrome') {
  ({ browser, page } = await openPage(size));
} else {
  browser = await engines[values.engine].launch();
  page = await browser.newPage({ viewport: size });
}

let failures = 0;
const expect = (label, good, detail = '') => {
  console.log(`${good ? 'ok    ' : 'FAILED'} ${label}${detail && ` (${detail})`}`);
  if (!good) failures += 1;
};
const problems = [];
let bytes = 0;
const pending = new Set();
page.on('pageerror', ({ message }) => problems.push(message));
// A page that closes cancels its downloads, which is not a problem of the site.
page.on('requestfailed', (request) => {
  const reason = request.failure()?.errorText ?? '';
  if (!/abort|cancel/i.test(reason)) problems.push(`${request.url()}: ${reason}`);
});
page.on('response', (response) => {
  if (response.status() >= 400) problems.push(`${response.url()}: ${response.status()}`);
});
page.on('requestfinished', (request) => {
  const reading = request
    .sizes()
    .then(({ responseBodySize, responseHeadersSize }) => {
      bytes += responseBodySize + responseHeadersSize;
    })
    .catch(() => undefined)
    .finally(() => pending.delete(reading));
  pending.add(reading);
});
const ready = () =>
  page.waitForFunction(
    () => window.geodesicReady || document.querySelector('.notice[role=alert]'),
    null,
    { timeout: 60_000 },
  );
const running = () => page.evaluate(() => window.geodesicReady === true);
const picture = async (name) => {
  if (values.images) await page.screenshot({ path: join(values.images, `${name}.png`) });
};

try {
  console.log(`${url}, ${values.engine} ${browser.version()}`);
  const start = performance.now();
  await page.goto(url);
  await ready();
  const seconds = (performance.now() - start) / 1000;
  expect('the first scene starts', await running(), `${seconds.toFixed(1)} s`);
  // The textures of the first world continue to arrive after the scene is interactive.
  await page.waitForTimeout(4000);
  await Promise.all(pending);
  const megabytes = bytes / 1e6;
  expect(
    `the first scene needs at most ${BUDGET} MB, with its complete textures`,
    megabytes > 0 && megabytes <= BUDGET,
    `${megabytes.toFixed(1)} MB`,
  );
  await picture(`${values.engine}-opening`);

  await page.getByRole('button', { name: 'Explore' }).click();
  for (const name of ['Mars', 'Earth', 'Jupiter', 'Sun']) {
    await page.getByRole('button', { name, exact: true }).click();
    await page.waitForTimeout(name === 'Earth' ? 9000 : 3000);
    const title = await page.locator('.details h1').textContent();
    expect(`a visitor travels to ${name}`, title === name);
    if (name === 'Earth') await picture(`${values.engine}-earth`);
  }
  const date = page.locator('.time-value.date');
  const before = await date.innerText();
  await page.waitForTimeout(1500);
  expect('time advances', (await date.innerText()) !== before, before.replace('\n', ' '));

  const scenes = ['black-hole', 'asteroids', 'solar-system', 'scales', 'calibration'];
  for (const scene of scenes) {
    await page.goto(`${url}?scene=${scene}`);
    await ready();
    expect(`the scene ${scene} starts`, await running());
  }
  await picture(`${values.engine}-last`);

  await page.goto(url);
  const links = await page.evaluate(() => ({
    image: document.querySelector('meta[property="og:image"]').content,
    icon: document.querySelector('link[rel=icon]').href,
    title: document.querySelector('meta[property="og:title"]').content,
  }));
  // The address of the image is the public one, also when the local build is checked.
  const image = new URL(links.image.split('/').at(-1), url).href;
  for (const [name, address] of [
    ['the preview image', image],
    ['the icon', links.icon],
    ['the list of licenses', new URL('licenses.txt', url).href],
  ]) {
    const { status } = await fetch(address, { method: 'HEAD' });
    expect(`${name} exists`, status === 200, address);
  }
  expect('no file is missing and there are no errors', problems.length === 0, problems.join('; '));
} finally {
  await browser.close();
  await server?.close();
}
if (failures > 0) {
  console.error(`${failures} checks failed`);
  process.exit(1);
}
