// Checks in Chromium, on both graphics interfaces, the disks of gas around black holes:
//
//   - a scene starts with a disk, which fades on screen and in the details of the hole;
//   - the side that comes towards the camera is the bright one, also when the disk turns the other way;
//   - the gas of a torn star comes back, and the dark hole starts to shine.
//
//   npm run check:disk
import { readFile } from 'node:fs/promises';
import { describeGpu, openPage, serveBuild } from './browser.mjs';

const FREEZE = 100;
const server = await serveBuild();
const failures = [];
const expect = (name, good, detail = '') => {
  console.log(`${good ? 'ok    ' : 'FAILED'} ${name}${detail !== '' ? ` (${detail})` : ''}`);
  if (!good) failures.push(name);
};

async function open(backend, address) {
  const { browser, page } = await openPage({ width: 1440, height: 900 });
  page.setDefaultTimeout(60_000);
  await page.goto(`${server.url}?scene=system&backend=${backend}&${address}`);
  await page.waitForFunction(() => window.geodesicReady);
  // The image appears slowly.
  await page.waitForTimeout(2000);
  return { browser, page };
}

/** Mean brightness, from 0 to 255, of the gas in front of the hole, which has no text over it. */
async function brightness(page) {
  const clip = { x: 640, y: 545, width: 160, height: 25 };
  const image = (await page.screenshot({ clip })).toString('base64');
  return page.evaluate(async (data) => {
    const blob = await (await fetch(`data:image/png;base64,${data}`)).blob();
    const bitmap = await createImageBitmap(blob);
    const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d');
    context.drawImage(bitmap, 0, 0);
    const { data: bytes } = context.getImageData(0, 0, bitmap.width, bitmap.height);
    // The opacity is always 255.
    return (bytes.reduce((sum, v) => sum + v, 0) / (bytes.length / 4) - 255) / 3;
  }, image);
}

/** Mean light of the disk to the left and to the right of the shadow. */
async function sides(page) {
  const image = (await page.screenshot()).toString('base64');
  return page.evaluate(async (data) => {
    const blob = await (await fetch(`data:image/png;base64,${data}`)).blob();
    const bitmap = await createImageBitmap(blob);
    const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d', {
      willReadFrequently: true,
    });
    context.drawImage(bitmap, 0, 0);
    const light = (x) => {
      const { data: bytes } = context.getImageData(x, 430, 70, 60);
      return (bytes.reduce((sum, v) => sum + v, 0) / (bytes.length / 4) - 255) / 3;
    };
    return { left: light(560), right: light(810) };
  }, image);
}

/** Opens the same scene with a disk that turns the other way, from a file. */
async function turnAround(page) {
  await page.keyboard.press('Control+s');
  const library = page.locator('.library');
  await library.getByRole('textbox').fill('Disk');
  await page.keyboard.press('Enter');
  const waiting = page.waitForEvent('download');
  await library.getByRole('button', { name: 'Save Disk as a file' }).click();
  const scene = JSON.parse(await readFile(await (await waiting).path(), 'utf8'));
  const { disks } = scene.snapshot;
  for (const disk of disks) disk.momentum = disk.momentum.map((v) => -v);
  await library.locator('input[type=file]').setInputFiles({
    name: 'reversed.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(scene)),
  });
  await library.waitFor({ state: 'detached' });
  await page.waitForTimeout(2500);
  return disks.length;
}

const measure = (page, seconds) =>
  page.evaluate(
    (duration) =>
      new Promise((resolve) => {
        const start = performance.now();
        let [last, frames, longest] = [start, 0, 0];
        const frame = () => {
          const now = performance.now();
          longest = Math.max(longest, now - last);
          last = now;
          frames += 1;
          if (now - start < duration) requestAnimationFrame(frame);
          else resolve({ rate: (1000 * frames) / (now - start), longest });
        };
        requestAnimationFrame(frame);
      }),
    1000 * seconds,
  );
const describe = ({ rate, longest }) =>
  `${rate.toFixed(1)} FPS, longest frame ${longest.toFixed(0)} ms`;
const isSmooth = ({ rate, longest }) => rate > 58 && longest < FREEZE;
const strengthOf = (page) =>
  page.evaluate(() => Number(document.querySelector('.technical-layer').dataset.disk));

async function check(backend) {
  const fading = await open(backend, 'lesson=disk');
  try {
    const { page } = fading;
    console.log(`${backend}: ${await describeGpu(page)}`);
    const [first, light] = [await strengthOf(page), await brightness(page)];
    expect(`${backend}: the scene starts with a bright disk`, first > 0.5 && light > 60);
    const result = await measure(page, 10);
    expect(`${backend}: it is smooth`, isSmooth(result), describe(result));
    const [then, darker] = [await strengthOf(page), await brightness(page)];
    expect(
      `${backend}: it fades`,
      then < 0.8 * first && darker < 0.95 * light,
      `limit ${first.toFixed(2)} to ${then.toFixed(2)}, image ${light.toFixed(0)} to ${darker.toFixed(0)}`,
    );
    await page.locator('.body-list').getByText('Black hole').click();
    const details = page.locator('.details');
    await details.getByText('Disk of gas').waitFor();
    const text = await details.innerText();
    expect(
      `${backend}: the details describe it`,
      ['Disk radius', 'Feeds the hole', 'Brightness'].every((row) => text.includes(row)),
    );
    await page.waitForTimeout(2000);
    expect(`${backend}: the details follow it`, (await details.innerText()) !== text);
  } finally {
    await fading.browser.close();
  }

  const turning = await open(backend, 'lesson=disk&elevation=6&paused=1');
  try {
    const { page } = turning;
    const before = await sides(page);
    const disks = await turnAround(page);
    const after = await sides(page);
    const words = ({ left, right }) => `left ${left.toFixed(0)}, right ${right.toFixed(0)}`;
    expect(
      `${backend}: the side that comes closer is brighter`,
      before.left > 1.25 * before.right,
      words(before),
    );
    expect(
      `${backend}: with the opposite turn, it is the other one`,
      // The disk is tilted, so each side is compared with itself.
      disks === 1 && before.left > 1.25 * after.left && after.right > 1.25 * before.right,
      words(after),
    );
  } finally {
    await turning.browser.close();
  }

  // Forty seconds in each one, and the camera where the course of the scene ends.
  const star = await open(backend, 'lesson=torn-star&speed=0.00046');
  try {
    const { page } = star;
    expect(`${backend}: a hole without gas has no disk`, (await strengthOf(page)) === 0);
    await page.waitForFunction(
      () => Number(document.querySelector('.technical-layer').dataset.disk) > 1,
    );
    const result = await measure(page, 8);
    expect(`${backend}: the gas of a star feeds a disk`, isSmooth(result), describe(result));
  } finally {
    await star.browser.close();
  }
}

try {
  for (const backend of ['webgpu', 'webgl']) await check(backend);
} finally {
  await server.close();
}
console.log(failures.length > 0 ? `FAILED: ${failures.join(', ')}` : 'Disks work');
process.exitCode = failures.length > 0 ? 1 : 0;
