// Checks the rendering base in Chromium, on the real GPU, with both graphics interfaces:
//
//   - the image is the same at the center of the solar system and 30 AU away from it, also while
//     everything moves, so nothing trembles;
//   - bodies one in front of another keep their order;
//   - the scene continues after the browser loses the graphics card.
//
//   npm run check:scales [-- --images=<directory>]
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { describeGpu, openPage, serveBuild } from './browser.mjs';

const { values } = parseArgs({ options: { images: { type: 'string' } } });
if (values.images) mkdirSync(values.images, { recursive: true });

/** Compares two images inside the page. Differences are in steps of 8 bits. */
async function compare(page, first, second) {
  return page.evaluate(
    async ([a, b]) => {
      const read = async (data) => {
        const blob = await (await fetch(`data:image/png;base64,${data}`)).blob();
        const bitmap = await createImageBitmap(blob);
        const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d');
        context.drawImage(bitmap, 0, 0);
        return context.getImageData(0, 0, bitmap.width, bitmap.height).data;
      };
      const [p, q] = await Promise.all([read(a), read(b)]);
      let largest = 0;
      let different = 0;
      for (let i = 0; i < p.length; i += 4) {
        const step = Math.max(...[0, 1, 2].map((k) => Math.abs(p[i + k] - q[i + k])));
        largest = Math.max(largest, step);
        if (step > 2) different += 1;
      }
      return { largest, different: different / (p.length / 4) };
    },
    [first.toString('base64'), second.toString('base64')],
  );
}

/** Color of a pixel of an image, from 0 to 255. */
async function readPixel(page, image, x, y) {
  return page.evaluate(
    async ([data, px, py]) => {
      const blob = await (await fetch(`data:image/png;base64,${data}`)).blob();
      const context = new OffscreenCanvas(1, 1).getContext('2d');
      context.drawImage(await createImageBitmap(blob), -px, -py);
      return [...context.getImageData(0, 0, 1, 1).data.slice(0, 3)];
    },
    [image.toString('base64'), x, y],
  );
}

const server = await serveBuild();
const failures = [];

async function checkBackend(backend) {
  const { browser, page } = await openPage({ width: 1600, height: 900 });
  const expect = (name, good, detail = '') => {
    console.log(`${good ? 'ok    ' : 'FAILED'} ${backend}: ${name}${detail && ` (${detail})`}`);
    if (!good) failures.push(`${backend}: ${name}`);
  };
  try {
    const gpu = await describeGpu(page);
    // Without the transition that shows the scene at the start.
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const capture = async (parameters) => {
      await page.goto(`${server.url}?scene=scales&scale=1&backend=${backend}&${parameters}`);
      await page.waitForFunction(() => window.geodesicReady, null, { timeout: 60_000 });
      await page.waitForTimeout(400);
      return page.locator('.viewport canvas').screenshot();
    };
    const near = await capture('offset=0');
    const far = await capture('offset=30');
    if (values.images) writeFileSync(join(values.images, `scales-${backend}.png`), far);
    const still = await compare(page, near, far);
    expect(
      'same image at 0 and 30 AU',
      still.different < 1e-4,
      `${(still.different * 100).toFixed(4)}% of the pixels change by more than 2/255`,
    );
    const first = await capture('offset=30&moving=1');
    await page.waitForTimeout(600);
    const second = await page.locator('.viewport canvas').screenshot();
    const moving = await compare(page, first, second);
    expect(
      'no tremor while everything moves',
      moving.different < 1e-4,
      `${(moving.different * 100).toFixed(4)}%`,
    );

    // The orange moon is in front of the blue one, and the pale giant in front of the red one.
    const focal = 900 / (2 * Math.tan((20 * Math.PI) / 180));
    const pixel = ([x, y, z]) => [
      Math.round(800 - (y / x) * focal),
      Math.round(450 - (z / x) * focal),
    ];
    const colorAt = (place) => readPixel(page, far, ...pixel(place));
    const [r1, , b1] = await colorAt([41_150, -9500, 6050]);
    expect('the closer moon covers the other one', r1 > b1, `red ${r1}, blue ${b1}`);
    const [r2, g2] = await colorAt([5.8396e8, 1.2e7, 9.4e7]);
    expect('the closer giant covers the other one', g2 > 0.7 * r2, `red ${r2}, green ${g2}`);

    // The browser restarts its graphics process, as it does after a failure of the driver.
    await capture('offset=30');
    const restarted = page.waitForEvent('console', {
      predicate: (message) => message.text().includes('was lost'),
      timeout: 15_000,
    });
    await (await browser.newBrowserCDPSession()).send('Browser.crashGpuProcess');
    await restarted;
    await page.waitForFunction(
      () => document.querySelector('.viewport canvas') && !document.querySelector('.problem'),
      null,
      { timeout: 20_000 },
    );
    await page.waitForTimeout(800);
    const after = await compare(page, far, await page.locator('.viewport canvas').screenshot());
    expect(
      'the scene continues after losing the graphics card',
      after.different < 1e-4,
      `${(after.different * 100).toFixed(4)}% of the pixels are different`,
    );
    return gpu;
  } finally {
    await browser.close();
  }
}

try {
  const [gpu] = await Promise.all(['webgpu', 'webgl'].map(checkBackend));
  console.log(gpu);
} finally {
  await server.close();
}
if (failures.length > 0) {
  console.error(`${failures.length} checks failed`);
  process.exit(1);
}
