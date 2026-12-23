// Checks the views of gravity in Chromium, on the real GPU, with both graphics interfaces:
//
//   - the field that the graphics card calculates is the one of the C core, around every body, in the
//     whole system and after bodies change;
//   - the grid has its points where the page calculates them. The tests of the page check that this
//     calculation never turns the grid inside out;
//   - the lines end at the body where they start, and never go through another one;
//   - the scale of colors is on the page with every view, also with the title and without the interface;
//   - the simulation has the same bits with the views and without them.
//
//   npm run check:field
import { readFile } from 'node:fs/promises';
import { describeGpu, openPage, serveBuild } from './browser.mjs';

/** Largest relative difference with the core, outside of the bodies. */
const LIMIT = 0.01;
/** Largest error of a point of the grid, compared with its distance to the body: less than a pixel. */
const GRID_LIMIT = 0.001;
/** Pairs of pages until both stop at the same moment. */
const MOST_TRIES = 12;
/** Every view, for the page address. */
const ALL = 'grid,sheet,lines,map';

const server = await serveBuild();
const failures = [];
const expect = (name, good, detail = '') => {
  console.log(`${good ? 'ok    ' : 'FAILED'} ${name}${detail !== '' ? ` (${detail})` : ''}`);
  if (!good) failures.push(name);
};

async function checkValues(backend) {
  const { browser, page } = await openPage({ width: 1000, height: 600 });
  try {
    await page.goto(`${server.url}?scene=field&backend=${backend}`);
    await describeGpu(page);
    const handle = await page.waitForFunction(
      () => document.querySelector('[data-checks]')?.dataset.checks,
      null,
      { timeout: 60_000 },
    );
    const checks = JSON.parse(await handle.jsonValue());
    expect(`${backend}: the comparison ran`, checks.length === 9);
    for (const { name, places, exact, attraction, potential } of checks) {
      const percent = (value) => `${(100 * value).toFixed(4)}%`;
      const detail = `${places} places, attraction ${percent(attraction)}, potential ${percent(potential)}`;
      // What the enlarged scale changes is written in docs/rendering.md. It has no limit here.
      if (exact) expect(`${backend}: ${name}`, Math.max(attraction, potential) < LIMIT, detail);
      else console.log(`scale  ${backend}: ${name} (${detail})`);
    }
    const grid = Number(
      await page.evaluate(() => document.querySelector('[data-grid]')?.dataset.grid),
    );
    expect(
      `${backend}: the grid contracts as the page calculates`,
      grid > 0 && grid < GRID_LIMIT,
      `${(100 * grid).toFixed(4)}% of the distance`,
    );
    const lines = JSON.parse(
      await page.evaluate(() => document.querySelector('[data-lines]')?.dataset.lines ?? '{}'),
    );
    const detail = `${lines.lines} lines, start ${(100 * lines.start).toFixed(1)}% over the surface`;
    expect(
      `${backend}: every line ends at its own body`,
      lines.lines > 200 && lines.lost === 0,
      detail,
    );
    expect(`${backend}: no line goes through a body`, lines.inside === 0, `${lines.inside}`);
  } finally {
    await browser.close();
  }
}

/** Opens the page and does something with it. */
async function visit(parameters, action) {
  const { browser, page } = await openPage({ width: 1000, height: 640 });
  page.setDefaultTimeout(30_000);
  try {
    await page.goto(`${server.url}?scene=system&${parameters}`);
    await page.waitForFunction(() => window.geodesicReady, null, { timeout: 60_000 });
    await page.locator('.time-bar').waitFor();
    return await action(page);
  } finally {
    await browser.close();
  }
}

/** Colors have no meaning without their scale. */
async function checkLegend() {
  const legend = (page) => page.locator('.gravity-legend');
  await visit('focus=earth', async (page) => {
    expect('without views, there is no scale of colors', (await legend(page).count()) === 0);
    await page.keyboard.press('g');
    await legend(page).waitFor();
    for (const name of ['Sheet', 'Lines', 'Map']) await page.getByRole('button', { name }).click();
    await page.getByRole('button', { name: 'Grid' }).click();
    expect('with views, there is one', await legend(page).isVisible());
    const address = new URL(page.url()).searchParams.get('field');
    expect('the address has the views', address === 'sheet,lines,map', address);
    await page.getByRole('button', { name: 'What does this show?' }).click();
    const help = await page.locator('.gravity-help').innerText();
    expect(
      'the page explains the visible views, and that they are not real space',
      ['Sheet', 'Lines', 'Map', 'In real space'].every((name) => help.includes(name)) &&
        !help.includes('Grid\n'),
    );
    await page.keyboard.press('Escape');
    await page.keyboard.press('u');
    await page.locator('.show-interface').waitFor({ state: 'attached' });
    expect('without the interface, the scale stays', await legend(page).isVisible());
  });
  for (const lesson of ['one', 'two', 'orbit']) {
    await visit(`lesson=${lesson}`, async (page) => {
      const text = await page.locator('.details').innerText();
      expect(
        `the scene "${lesson}" explains itself and shows the scale`,
        text.includes('of 3') && (await legend(page).isVisible()),
      );
    });
  }
}

/** The text of the file with this moment of the scene. */
async function save(page) {
  await page.keyboard.press('Control+s');
  const library = page.locator('.library');
  await library.getByRole('textbox').fill('Bits');
  await page.keyboard.press('Enter');
  const download = page.waitForEvent('download');
  await library.getByRole('button', { name: 'Save Bits as a file' }).click();
  const text = await readFile(await (await download).path(), 'utf8');
  await page.keyboard.press('Escape');
  return text;
}

/** Waits until the time on the page stops. A slow computer needs longer for a step. */
async function settle(page) {
  const time = () => page.locator('.time-bar').innerText();
  let [last, same] = [await time(), 0];
  for (let i = 0; i < 100 && same < 4; i += 1) {
    await page.waitForTimeout(250);
    const now = await time();
    same = now === last ? same + 1 : 0;
    last = now;
  }
}

/**
 * Continues the same moment, after a giant impact, with the views and without them. A step that
 * crosses an impact ends at a time that depends on how busy the computer is, also without views.
 * Fragments still fall in these hours, so both pages are repeated until they stop at the same time.
 */
async function checkSimulation(backend) {
  const impact = await visit(`encounter=giant-impact&backend=${backend}`, async (page) => {
    const hit = () => Number(document.querySelector('.technical-layer')?.dataset.impacts) > 0;
    await page.waitForFunction(hit);
    await page.waitForTimeout(3000);
    await page.keyboard.press('Space');
    return save(page);
  });
  const go = (views) =>
    visit(`backend=${backend}&focus=earth&field=${views}`, async (page) => {
      await page.keyboard.press('Control+s');
      await page.locator('.library input[type=file]').setInputFiles({
        name: 'a.json',
        mimeType: 'application/json',
        buffer: Buffer.from(impact),
      });
      await page.locator('.library').waitFor({ state: 'detached' });
      await page.mouse.move(420, 380);
      for (let i = 0; i < 3; i += 1) {
        await page.locator('.time-bar').getByRole('button', { name: 'Single step' }).click();
        await settle(page);
      }
      const visible = (await page.locator('.gravity-bar').count()) > 0;
      return { visible, snapshot: JSON.parse(await save(page)).snapshot };
    });
  let [off, on] = await Promise.all([go(''), go(ALL)]);
  let tries = 1;
  for (; tries < MOST_TRIES && on.snapshot.time !== off.snapshot.time; tries += 1) {
    [off, on] = await Promise.all([go(''), go(ALL)]);
  }
  const hours = 24 * (on.snapshot.time - JSON.parse(impact).snapshot.time);
  expect(
    `${backend}: the views do not change one bit of the simulation`,
    JSON.stringify(on.snapshot) === JSON.stringify(off.snapshot) &&
      hours > 0 &&
      on.visible &&
      !off.visible,
    `${on.snapshot.small.count} small bodies, ${hours.toFixed(2)} hours after an impact, ${tries} tries`,
  );
}

try {
  // They compare numbers, not times, so they can run together.
  await Promise.all(['webgpu', 'webgl'].map(checkValues));
  await Promise.all([...['webgpu', 'webgl'].map(checkSimulation), checkLegend()]);
} finally {
  await server.close();
}
console.log(failures.length > 0 ? `FAILED: ${failures.join(', ')}` : 'Every check passed');
process.exitCode = failures.length > 0 ? 1 : 0;
