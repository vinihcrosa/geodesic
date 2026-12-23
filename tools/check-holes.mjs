// Checks in Chromium that a black hole can be a part of any scene, with both graphics interfaces:
//
//   - a black hole takes the place of the Sun: its horizon is 2.95 km, and the Earth stays where it
//     was but receives no light, until the hole has a disk;
//   - with two black holes, the user chooses which one bends light, and the page says the limits;
//   - the disk, the size on screen and that choice are in a saved scene.
//
//   npm run check:holes
import { describeGpu, openPage, serveBuild } from './browser.mjs';

const server = await serveBuild();
const failures = [];
const expect = (name, good, detail = '') => {
  console.log(`${good ? 'ok    ' : 'FAILED'} ${name}${detail !== '' ? ` (${detail})` : ''}`);
  if (!good) failures.push(name);
};

/** Mean brightness of a square in the center of the page, from 0 to 1. */
async function brightness(page) {
  const clip = { x: 670, y: 400, width: 100, height: 100 };
  const image = (await page.screenshot({ clip })).toString('base64');
  return page.evaluate(async (data) => {
    const picture = new Image();
    picture.src = `data:image/png;base64,${data}`;
    await picture.decode();
    const canvas = new OffscreenCanvas(picture.width, picture.height);
    const context = canvas.getContext('2d');
    context.drawImage(picture, 0, 0);
    const { data: pixels } = context.getImageData(0, 0, picture.width, picture.height);
    let sum = 0;
    for (let i = 0; i < pixels.length; i += 4) sum += pixels[i] + pixels[i + 1] + pixels[i + 2];
    return sum / (pixels.length * 0.75 * 255);
  }, image);
}

async function check(backend) {
  const { browser, page } = await openPage({ width: 1440, height: 900 });
  page.setDefaultTimeout(10_000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  // Journeys end at once.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const list = page.locator('.body-list');
  const details = page.locator('.details');
  const visit = async (name) => {
    await list.getByRole('button', { name }).click();
    await details.getByRole('heading', { name, level: 1 }).waitFor();
    await page.waitForTimeout(1200);
  };
  const option = (group, name) =>
    details.getByRole('radiogroup', { name: group }).getByRole('radio', { name, exact: true });
  const chosen = async (group, name) =>
    (await option(group, name).getAttribute('aria-checked')) === 'true';
  const choose = async (group, name) => {
    await option(group, name).click();
    await page.waitForTimeout(800);
    return chosen(group, name);
  };
  try {
    await page.goto(`${server.url}?scene=system&focus=earth&paused=1&backend=${backend}`);
    await page.waitForFunction(() => window.geodesicReady, null, { timeout: 60_000 });
    console.log(`${backend}: ${await describeGpu(page)}`);
    const distance = async () => (await details.innerText()).match(/([\d.]+) AU/)?.[1];
    await page.waitForTimeout(1500);
    const [day, before] = [await brightness(page), await distance()];
    await visit('Sun');
    await details.getByRole('button', { name: 'Replace with a black hole' }).click();
    await details.getByRole('heading', { name: 'Black hole Sun' }).waitFor();
    expect('the horizon has 2.95 km', (await details.innerText()).includes('2.95 km'));
    await visit('Earth');
    const night = await brightness(page);
    expect(
      'the Earth receives no light, and the page says why',
      day > 0.1 && night < 0.05 * day && (await details.innerText()).includes('No star gives'),
      `${day.toFixed(3)} before, ${night.toFixed(4)} after`,
    );
    expect('the Earth is where it was', (await distance()) === before, `${before} AU`);
    await visit('Black hole Sun');
    expect('the hole has a bright disk', await choose('Disk of gas', 'Bright'));
    expect('the hole is larger on screen', await choose('Size on screen', 'Large'));
    await visit('Earth');
    const again = await brightness(page);
    expect('the disk lights the Earth', again > 0.4 * day, again.toFixed(3));

    await page.getByRole('button', { name: 'Add a body' }).click();
    await page
      .locator('.gallery')
      .getByRole('button', { name: /^Small black hole/ })
      .click();
    await page.getByRole('button', { name: 'Automatic' }).click();
    await details.getByRole('heading', { name: 'Erebus' }).waitFor();
    await page.waitForTimeout(800);
    const text = await details.innerText();
    expect(
      'the page says the limits of two holes',
      ['only one of them', 'gravitational waves'].every((part) => text.includes(part)),
    );
    await visit('Black hole Sun');
    expect(
      'the user chooses which one bends light',
      await choose('Which hole bends light', 'This one'),
    );

    await page.keyboard.press('Control+s');
    const library = page.locator('.library');
    await library.getByRole('textbox').fill('Two holes');
    await page.keyboard.press('Enter');
    await library.locator('li').filter({ hasText: 'Two holes' }).first().waitFor();
    await page.reload();
    await page.waitForFunction(() => window.geodesicReady, null, { timeout: 60_000 });
    await page.keyboard.press('Control+s');
    await library.locator('li > button:first-child', { hasText: 'Two holes' }).click();
    await library.waitFor({ state: 'detached', timeout: 20_000 });
    await visit('Black hole Sun');
    const kept = [
      await chosen('Disk of gas', 'Bright'),
      await chosen('Size on screen', 'Large'),
      await chosen('Which hole bends light', 'This one'),
    ];
    expect('a saved scene has all of it', kept.every(Boolean), kept.join(', '));
    await page.goto(`${server.url}?scene=system&sun=black-hole&backend=${backend}`);
    await details.getByRole('heading', { name: 'Black hole Sun' }).waitFor({ timeout: 60_000 });
    await page.waitForTimeout(1500);
    expect('the scene has an address', await chosen('Disk of gas', 'Bright'));
    expect('no error', errors.length === 0, errors.join('; '));
  } finally {
    await browser.close();
  }
}

try {
  await check('webgpu');
  await check('webgl');
} finally {
  await server.close();
}
console.log(
  failures.length > 0 ? `FAILED: ${failures.join(', ')}` : 'Black holes work in any scene',
);
process.exitCode = failures.length > 0 ? 1 : 0;
