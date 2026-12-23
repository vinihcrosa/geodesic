// Checks in Chromium, on both graphics interfaces, the main scene of the black hole:
//
//   - its address starts the introduction, which ends alone at the first view with the interface;
//   - the first view shows the dark shadow, the bright disk and the distorted sky, without bodies;
//   - each experiment starts with one click, reaches its event at its own pace, and starts again;
//   - each camera is one click, and the address opens the same scene after a reload;
//   - without the wish to see motion, there is no introduction.
//
//   npm run check:heart
import { describeGpu, openPage, serveBuild } from './browser.mjs';

const SIZE = { width: 1440, height: 900 };
const server = await serveBuild();
const failures = [];
const expect = (name, good, detail = '') => {
  console.log(`${good ? 'ok    ' : 'FAILED'} ${name}${detail !== '' ? ` (${detail})` : ''}`);
  if (!good) failures.push(name);
};

const ready = (page) => page.waitForFunction(() => window.geodesicReady);
const title = (page) => page.locator('.details h1').innerText();
const layer = (page, name) =>
  page.evaluate((key) => Number(document.querySelector('.technical-layer').dataset[key]), name);
const minutes = async (page) => {
  const text = await page.locator('.time-value.date').innerText();
  const [, hours = 0, rest = 0] = /(\d+):(\d+):\d+/.exec(text) ?? [];
  return 60 * Number(hours) + Number(rest);
};

/** Mean light, from 0 to 1, of squares of the image, given by their centers. */
async function lightAt(page, places, half = 6) {
  const image = (await page.screenshot()).toString('base64');
  return page.evaluate(
    async ([data, centers, size]) => {
      const picture = await createImageBitmap(
        await (await fetch(`data:image/png;base64,${data}`)).blob(),
      );
      const canvas = new OffscreenCanvas(picture.width, picture.height);
      const context = canvas.getContext('2d', { willReadFrequently: true });
      context.drawImage(picture, 0, 0);
      return centers.map(([x, y]) => {
        const { data: values } = context.getImageData(x - size, y - size, 2 * size, 2 * size);
        let sum = 0;
        for (let i = 0; i < values.length; i += 4) {
          sum += Math.max(values[i], values[i + 1], values[i + 2]);
        }
        return sum / (values.length / 4) / 255;
      });
    },
    [image, places, half],
  );
}

async function checkScene(backend) {
  const { browser, page } = await openPage(SIZE);
  page.setDefaultTimeout(60_000);
  try {
    await page.goto(`${server.url}?scene=black-hole&backend=${backend}`);
    await ready(page);
    console.log(`${backend}: ${await describeGpu(page)}`);
    const introduction = page.locator('.introduction');
    expect(
      `${backend}: the introduction starts without the interface`,
      (await introduction.isVisible()) && (await page.locator('.body-list').count()) === 0,
    );
    await page.locator('.details').waitFor();
    expect(
      `${backend}: it ends alone, with the interface`,
      (await introduction.count()) === 0 && (await title(page)) === 'The heart of the galaxy',
    );
    await page.waitForTimeout(1000);
    const [x, y] = [SIZE.width / 2, SIZE.height / 2];
    const [shadow, near, over, left, right] = await lightAt(page, [
      [x, y - 20],
      [x, y + 65],
      [x, y - 135],
      [x - 200, y + 20],
      [x + 200, y + 20],
    ]);
    const list = [shadow, near, over, left, right].map((v) => v.toFixed(2)).join(', ');
    expect(`${backend}: the shadow is dark`, shadow < 0.05, list);
    expect(`${backend}: the disk is bright in front of it and over it`, near > 0.4 && over > 0.4);
    expect(`${backend}: the side that comes is brighter`, left > 1.15 * right);
    for (const name of ['Edge of the disk', 'From the ringed world', 'First view']) {
      await page.getByRole('button', { name, exact: true }).click();
      await page.waitForTimeout(name === 'First view' ? 6000 : 2500);
      expect(
        `${backend}: the camera "${name}" keeps the text of the scene`,
        (await title(page)) === 'The heart of the galaxy',
      );
    }
    await page.reload();
    await ready(page);
    expect(
      `${backend}: the address opens the same scene again`,
      page.url().includes('scene=black-hole') && (await introduction.isVisible()),
    );
    await page.getByRole('button', { name: 'Explore' }).click();
    expect(`${backend}: a click ends the introduction`, (await introduction.count()) === 0);
  } finally {
    await browser.close();
  }
}

/** Starts an experiment from the main scene and waits for what happens in it. */
async function checkExperiment(backend, name, happens, limit) {
  const { browser, page } = await openPage(SIZE);
  page.setDefaultTimeout(60_000);
  try {
    await page.goto(`${server.url}?scene=black-hole&backend=${backend}`);
    await ready(page);
    await page.getByRole('button', { name: 'Explore' }).click();
    await page.getByRole('link', { name }).click();
    await page.waitForFunction(
      (text) => window.geodesicReady && document.querySelector('.details h1')?.innerText === text,
      name,
    );
    const start = performance.now();
    let done = false;
    while (!done && performance.now() - start < 1000 * limit) {
      done = await happens(page);
      if (!done) await page.waitForTimeout(250);
    }
    const seconds = (performance.now() - start) / 1000;
    expect(`${backend}: "${name}"`, done, `after ${seconds.toFixed(0)} s`);
    const before = await minutes(page);
    await page.getByRole('link', { name: 'Start again' }).click();
    await page.waitForFunction((last) => {
      const text = document.querySelector('.time-value.date')?.innerText ?? '';
      const [, hours, rest] = /(\d+):(\d+):\d+/.exec(text) ?? [];
      return window.geodesicReady && hours && 60 * Number(hours) + Number(rest) < last;
    }, before);
    expect(`${backend}: "${name}" starts again`, (await title(page)) === name);
  } finally {
    await browser.close();
  }
}

async function checkCalm(backend) {
  const { browser, page } = await openPage(SIZE);
  try {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto(`${server.url}?scene=black-hole&backend=${backend}`);
    await ready(page);
    const shown = await page.locator('.details').isVisible();
    expect(`${backend}: no introduction with reduced motion`, shown);
  } finally {
    await browser.close();
  }
}

const gone = (name) => async (page) =>
  !(await page.locator('.body-list').innerText()).includes(name);
/** Half a day is 720 minutes. The star is behind the hole after 0.196 days. */
const EXPERIMENTS = [
  ['A star flies by', async (page) => (await minutes(page)) >= 285, 40],
  ['Nothing comes back', gone('White dwarf'), 45],
  ['A star feeds the hole', async (page) => (await layer(page, 'disk')) > 1, 100],
  ['Everything at once', async (page) => (await layer(page, 'impacts')) > 100, 60],
];

try {
  for (const backend of ['webgl', 'webgpu']) {
    await Promise.all([
      checkScene(backend),
      checkCalm(backend),
      ...EXPERIMENTS.map(([name, happens, limit]) =>
        checkExperiment(backend, name, happens, limit),
      ),
    ]);
  }
} finally {
  await server.close();
}
console.log(failures.length > 0 ? `FAILED: ${failures.join(', ')}` : 'The main scene works');
process.exitCode = failures.length > 0 ? 1 : 0;
