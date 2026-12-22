// Checks in Chromium that experiments can be kept, with both graphics interfaces:
//
//   - a scene saved after a giant impact opens again with its debris, its new moon and its camera;
//   - it continues exactly as the original one, bit by bit, with 10,000 asteroids;
//   - files that are damaged, or from another program or version, explain the problem and change
//     nothing;
//   - the scenes that are ready to watch start.
//
//   npm run check:saving
import { readFile } from 'node:fs/promises';
import { describeGpu, openPage, serveBuild } from './browser.mjs';

const server = await serveBuild();
const failures = [];
const expect = (name, good, detail = '') => {
  console.log(`${good ? 'ok    ' : 'FAILED'} ${name}${detail !== '' ? ` (${detail})` : ''}`);
  if (!good) failures.push(name);
};

const start = async (page, parameters) => {
  await page.goto(`${server.url}?scene=system&${parameters}`);
  await page.waitForFunction(() => window.geodesicReady, null, { timeout: 60_000 });
};
const library = (page) => page.locator('.library');
async function openLibrary(page) {
  if ((await library(page).count()) === 0) await page.keyboard.press('Control+s');
  await library(page).waitFor();
}
async function save(page, name) {
  await openLibrary(page);
  await library(page).getByRole('textbox').fill(name);
  await page.keyboard.press('Enter');
  await library(page).getByRole('button', { name, exact: false }).first().waitFor();
}
/** The content of a stored scene, as the file that the user would keep. */
async function exported(page, name) {
  const download = page.waitForEvent('download');
  await library(page)
    .getByRole('button', { name: `Save ${name} as a file` })
    .click();
  return JSON.parse(await readFile(await (await download).path(), 'utf8'));
}
async function openStored(page, name) {
  await openLibrary(page);
  const begin = performance.now();
  await library(page).locator('li > button:first-child', { hasText: name }).click();
  await library(page).waitFor({ state: 'detached', timeout: 20_000 });
  return performance.now() - begin;
}
async function openFile(page, content) {
  await openLibrary(page);
  await library(page)
    .locator('input[type=file]')
    .setInputFiles({ name: 'a.json', mimeType: 'application/json', buffer: Buffer.from(content) });
  await library(page).locator('.field-problem').waitFor();
  return library(page).locator('.field-problem').innerText();
}
const step = async (page) => {
  await page.locator('.time-bar').getByRole('button', { name: 'Single step' }).click();
  await page.waitForTimeout(1600);
};
/** The first values that are different, to know where to look. */
function describeDifference(a, b, path = '') {
  if (typeof a !== 'object' || a === null) {
    if (a === b) return '';
    if (typeof a !== 'string') return `; ${path}: ${a} and ${b}`;
    const at = [...a].findIndex((letter, i) => letter !== b[i]);
    return `; ${path}: from letter ${at} of ${a.length}`;
  }
  return Object.keys(a)
    .map((key) => describeDifference(a[key], b?.[key], `${path}.${key}`))
    .join('');
}
const look = (page) =>
  page.evaluate(() => ({
    date: document.querySelector('.date')?.textContent,
    fragments: document.querySelector('.technical-layer')?.dataset.fragments,
    bodies: document.querySelector('.body-list')?.textContent,
    address: window.location.search,
  }));

/** Gives false if the computer was too slow for the comparison, which then says nothing. */
async function checkScene(backend, last) {
  const { browser, page } = await openPage({ width: 1440, height: 900 });
  page.setDefaultTimeout(10_000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  try {
    await start(page, `encounter=giant-impact&backend=${backend}`);
    const gpu = await describeGpu(page);
    console.log(`\n${backend}: ${JSON.stringify(gpu)}`);
    const impact = () =>
      Number(document.querySelector('.technical-layer')?.getAttribute('data-impacts')) > 0;
    await page.waitForFunction(impact, null, { timeout: 60_000 });
    await page.waitForTimeout(6000);
    await page.keyboard.press('Space');
    await page.waitForTimeout(500);
    await save(page, 'First');
    const before = await look(page);
    const first = await exported(page, 'First');
    const size = JSON.stringify(first).length / 1e6;
    expect(
      'the file has every body',
      first.snapshot.small.count > 10_000,
      `${first.snapshot.small.count} small bodies, ${size.toFixed(2)} MB`,
    );
    await page.keyboard.press('Escape');
    await step(page);
    await step(page);
    await save(page, 'Original later');
    const original = await exported(page, 'Original later');

    // Another page, without anything of the first one.
    await start(page, `focus=saturn&backend=${backend}`);
    const time = await openStored(page, 'First');
    await page.waitForTimeout(500);
    const after = await look(page);
    expect('a saved scene opens', after.date === before.date, `in ${time.toFixed(0)} ms`);
    expect(
      'it has the same debris',
      Number(after.fragments) > 0 && after.fragments === before.fragments,
      `${after.fragments} fragments`,
    );
    expect('it has the new moon', (after.bodies ?? '').includes('New moon'));
    expect('the camera is at the Earth', after.address.includes('focus=earth'));
    await step(page);
    await step(page);
    await save(page, 'Copy later');
    const copy = await exported(page, 'Copy later');
    const days = copy.snapshot.time - first.snapshot.time;
    // A state that is not ready in time is sent before it reaches the end of the step, so a slow
    // moment changes when the scene stops. Only the same moment can be compared.
    if (copy.snapshot.time !== original.snapshot.time && !last) {
      console.log('again  the two scenes stopped at different moments, as the computer was late');
      return false;
    }
    expect(
      'it continues with the same bits',
      JSON.stringify(copy.snapshot) === JSON.stringify(original.snapshot) && days > 0,
      `${copy.snapshot.small.count} small bodies, ${(24 * days).toFixed(2)} hours later` +
        describeDifference(original.snapshot, copy.snapshot),
    );

    const damaged = structuredClone(first);
    damaged.snapshot.massive.values = 'AAAA';
    const same = structuredClone(first);
    // Two massive bodies in the same place, which only the core notices.
    const values = new Float64Array(
      new Uint8Array(Buffer.from(same.snapshot.massive.values, 'base64')).buffer,
    );
    values.copyWithin(8, 0, 3);
    same.snapshot.massive.values = Buffer.from(values.buffer).toString('base64');
    const problems = [
      ['another file', '{"hello": 1}', 'not a Geodesic scene'],
      ['an incomplete file', JSON.stringify(first).slice(0, 9000), 'part of it is missing'],
      ['a newer format', JSON.stringify({ ...first, version: 99 }), 'newer Geodesic'],
      ['a damaged file', JSON.stringify(damaged), 'massive.values'],
      ['an impossible scene', JSON.stringify(same), 'same place'],
    ];
    const kept = await look(page);
    for (const [name, content, reason] of problems) {
      const message = await openFile(page, content);
      expect(`${name} is explained`, message.includes(reason), message);
    }
    const still = await look(page);
    expect(
      'the scene stays as it was',
      JSON.stringify(still) === JSON.stringify(kept),
      `${still.date}`,
    );
    await page.keyboard.press('Escape');
    await step(page);
    expect('and it continues', (await look(page)).date !== kept.date);

    await openLibrary(page);
    await library(page).getByRole('button', { name: 'Delete First' }).click();
    await library(page).getByRole('button', { name: 'Delete', exact: true }).click();
    await library(page)
      .getByRole('button', { name: 'Delete First' })
      .waitFor({ state: 'detached' });
    expect('a scene can be deleted', !(await library(page).innerText()).includes('First'));

    const links = (name) => library(page).getByRole('region', { name }).locator('a').count();
    const [ready, lessons] = [await links('Ready to watch'), await links('Understand gravity')];
    await library(page).locator('a', { hasText: 'A star passes by' }).click();
    await page.waitForFunction(
      () => window.geodesicReady && document.body.textContent.includes('Nemesis'),
      null,
      { timeout: 60_000 },
    );
    expect('a ready-made scene starts', ready === 7, `${ready} of them`);
    expect('the scenes about gravity are there too', lessons === 3, `${lessons} of them`);
    expect('no errors in the page', errors.length === 0, errors.join('; '));
    return true;
  } finally {
    await browser.close();
  }
}

try {
  for (const backend of ['webgpu', 'webgl']) {
    for (let tries = 3; tries > 0 && !(await checkScene(backend, tries === 1)); tries -= 1);
  }
} catch (error) {
  console.error(error);
  failures.push(String(error));
} finally {
  await server.close();
}
console.log(failures.length > 0 ? `FAILED: ${failures.join(', ')}` : 'Every scene was kept');
process.exitCode = failures.length > 0 ? 1 : 0;
