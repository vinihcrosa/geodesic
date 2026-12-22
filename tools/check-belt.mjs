// Checks how the asteroid belt is drawn, in Chromium:
//
//   - during a slow approach, the light of an asteroid grows without a jump, when a point becomes a
//     mesh and when a level of detail takes the place of another one;
//   - no buffer or texture is created while the camera flies through the belt.
//
//   npm run check:belt [-- --images=<directory>]
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { describeGpu, openPage, serveBuild } from './browser.mjs';

const { values } = parseArgs({ options: { images: { type: 'string' } } });
if (values.images) mkdirSync(values.images, { recursive: true });

/** Steps of the approach, and the turn of the wheel in each one, which is 5% closer. */
const STEPS = 64;
/** Distances to the asteroid at the start, in radii, where it is only a point. */
const FROM = 640;
const WHEEL = -32;
/**
 * Largest jump of the light between two steps, compared with the steps around it. Under 4 pixels of
 * radius, an asteroid has less than 200 samples, and many enter or leave its outline at once.
 */
const TINY = 4;
const LARGEST_JUMP = { tiny: 0.1, larger: 0.06 };
/** Radius of the asteroid on the image after a step, in pixels. */
const radiusAt = (step) => (1.0525 ** (step + 1) / FROM / (2 * Math.tan(Math.PI / 9))) * 480;
const server = await serveBuild();
const failures = [];
const expect = (name, good, detail = '') => {
  console.log(`${good ? 'ok    ' : 'FAILED'} ${name}${detail && ` (${detail})`}`);
  if (!good) failures.push(name);
};

/** Opens a view with a fixed resolution and without the interface. */
async function open(parameters, backend, prepare) {
  const { browser, page } = await openPage({ width: 640, height: 480 });
  if (prepare) await page.addInitScript(prepare);
  await page.goto(`${server.url}?scene=system&scale=1&backend=${backend}&${parameters}`);
  await page.waitForFunction(() => window.geodesicReady, null, { timeout: 60_000 });
  await page.addStyleTag({
    content: 'body { visibility: hidden } canvas { visibility: visible !important }',
  });
  await page.keyboard.press('KeyU');
  await page.mouse.move(320, 240);
  await page.waitForTimeout(3000); // The shapes arrive.
  return { browser, page };
}

/** Sum of the linear light around the center of an image, which ends softly at some pixels from it. */
async function lightOf(page, image, reach) {
  return page.evaluate(
    async ([data, reach]) => {
      const bitmap = await createImageBitmap(await (await fetch(data)).blob());
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      const context = canvas.getContext('2d');
      context.drawImage(bitmap, 0, 0);
      const { data: pixels } = context.getImageData(0, 0, bitmap.width, bitmap.height);
      let sum = 0;
      for (let i = 0; i < pixels.length; i += 1) {
        if (i % 4 === 3) continue;
        const place = Math.floor(i / 4);
        const x = (place % bitmap.width) + 0.5 - bitmap.width / 2;
        const y = Math.floor(place / bitmap.width) + 0.5 - bitmap.height / 2;
        const inside = Math.min(Math.max((reach + 2 - Math.hypot(x, y)) / 4, 0), 1);
        sum += inside * (pixels[i] / 255) ** 2.2;
      }
      return sum;
    },
    [`data:image/png;base64,${image.toString('base64')}`, reach],
  );
}

async function approach(name, number, backend) {
  const { browser, page } = await open(
    `focus=asteroid-${number}&paused=1&distance=${FROM}&phase=35`,
    backend,
  );
  const light = [];
  for (let step = 0; step < STEPS; step += 1) {
    await page.mouse.wheel(0, WHEEL);
    await page.waitForTimeout(400); // The camera follows the wheel with a short delay.
    const clip = { x: 320 - 80, y: 240 - 80, width: 160, height: 160 };
    light.push(
      Math.log(await lightOf(page, await page.screenshot({ clip }), 1.8 * radiusAt(step) + 4)),
    );
    if (values.images && step % 12 === 0) {
      await page.screenshot({ path: join(values.images, `${name}-${backend}-${step}.png`) });
    }
  }
  await browser.close();
  const largest = { tiny: 0, larger: 0 };
  for (let i = 3; i < light.length - 2; i += 1) {
    const growth = light[i] - light[i - 1];
    const around = (light[i + 2] - light[i + 1] + light[i - 1] - light[i - 2]) / 2;
    const size = radiusAt(i) < TINY ? 'tiny' : 'larger';
    largest[size] = Math.max(largest[size], Math.abs(growth - around));
  }
  const times = Math.exp(light.at(-1) - light[0]);
  expect(
    `${name} grows without a jump on ${backend}`,
    largest.tiny < LARGEST_JUMP.tiny && largest.larger < LARGEST_JUMP.larger && times > 20,
    `largest jump ${(100 * largest.tiny).toFixed(1)}% under ${TINY} pixels and ` +
      `${(100 * largest.larger).toFixed(1)}% above, while its light grows ${times.toFixed(0)} times`,
  );
}

/** Counts the calls that reserve memory of the graphics card. */
function countAllocations() {
  window.allocations = 0;
  const count = (type, names) => {
    for (const name of names) {
      const original = type?.prototype[name];
      if (!original) continue;
      type.prototype[name] = function (...values) {
        window.allocations += 1;
        return original.apply(this, values);
      };
    }
  };
  count(window.GPUDevice, ['createBuffer', 'createTexture']);
  count(window.WebGL2RenderingContext, ['createBuffer', 'createTexture']);
}

async function flight(backend) {
  const { browser, page } = await open(
    'focus=asteroid-4&distance=30&speed=0.2',
    backend,
    countAllocations,
  );
  if (backend === 'webgpu') await describeGpu(page);
  const before = await page.evaluate(() => window.allocations);
  await page.mouse.down();
  for (let i = 0; i < 60; i += 1) {
    await page.mouse.move(320 + 4 * i, 240 + i);
    if (i % 4 === 0) await page.mouse.wheel(0, i < 30 ? -40 : 40);
    await page.waitForTimeout(50);
  }
  await page.mouse.up();
  const after = await page.evaluate(() => window.allocations);
  await browser.close();
  expect(
    `no memory is reserved in the graphics card while the camera moves on ${backend}`,
    before > 10 && after === before,
    `${before} reservations at the start, ${after - before} during the flight`,
  );
}

try {
  await Promise.all([approach('Ida', 243, 'webgpu'), approach('Ganymed', 1036, 'webgl')]);
  await flight('webgpu');
  await flight('webgl');
} finally {
  await server.close();
}
console.log(failures.length > 0 ? `FAILED: ${failures.length}` : 'The belt is correct');
process.exitCode = failures.length > 0 ? 1 : 0;
