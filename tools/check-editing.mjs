// Checks in Chrome that the user can change the solar system:
//
//   - add a body, change its values with explained mistakes, remove it, undo and redo;
//   - a very heavy star next to the planets slows time down, and never the page.
//
//   npm run check:editing
import { describeGpu, openPage, serveBuild } from './browser.mjs';

const server = await serveBuild();
const failures = [];
const expect = (name, good, detail = '') => {
  console.log(`${good ? 'ok    ' : 'FAILED'} ${name}${detail !== '' ? ` (${detail})` : ''}`);
  if (!good) failures.push(name);
};

async function open(parameters) {
  const { browser, page } = await openPage({ width: 1440, height: 900 });
  page.setDefaultTimeout(8000);
  await page.goto(`${server.url}?scene=system&title=0&${parameters}`);
  await page.waitForFunction(() => window.geodesicReady, null, { timeout: 60_000 });
  return { browser, page };
}

const heading = (page, text) =>
  page.waitForFunction((t) => document.querySelector('.details h1')?.textContent === t, text);
const field = (page, name) => page.getByRole('textbox', { name });
async function write(page, name, text) {
  await field(page, name).fill(text);
  await page.keyboard.press('Enter');
}
async function add(page, type) {
  await page.getByRole('button', { name: 'Add a body' }).click();
  await page.locator('.gallery').getByRole('button', { name: type }).click();
  await page.locator('.gallery').waitFor({ state: 'detached' });
}

async function checkEditor() {
  const { browser, page } = await open('focus=mars&speed=1');
  try {
    await add(page, 'Small planet');
    await heading(page, 'Theia');
    const list = page.locator('.body-list');
    expect('a new planet is in the list', (await list.innerText()).includes('Theia'));

    await page.keyboard.press('e');
    const date = page.locator('.date');
    await page.getByRole('button', { name: 'Resume' }).waitFor();
    await page.waitForTimeout(300);
    const start = await date.innerText();
    const mass = field(page, 'Mass');
    const before = await mass.inputValue();
    await mass.fill('heavy');
    const problem = page.locator('.field-problem:not(:empty)');
    expect('a word is not a mass', (await problem.innerText()).includes('Write a number'));
    await mass.fill('900000');
    expect('a planet cannot be a star', (await problem.innerText()).includes('Add a star'));
    await page.keyboard.press('Enter');
    await page.waitForTimeout(400);
    await page.keyboard.press('Escape');
    expect('Escape brings the value back', (await mass.inputValue()) === before);
    await write(page, 'Mass', '3');
    await page.waitForTimeout(400);
    await write(page, 'Name', 'Tellus');
    await page.locator('.body-list').getByRole('button', { name: 'Tellus' }).waitFor();
    expect('time waits', (await date.innerText()) === start, start.replace('\n', ' '));
    await page.getByRole('button', { name: 'Done' }).click();
    const details = await page.locator('.details').innerText();
    expect('the panel has the new mass', details.includes('3 × Earth'));
    // The bar reads the clock ten times per second.
    const moving = page.getByRole('button', { name: 'Pause' }).waitFor({ timeout: 1000 });
    expect(
      'time continues',
      await moving.then(
        () => true,
        () => false,
      ),
    );

    for (const name of ['Tellus', 'Theia', 'Theia']) {
      expect(`undo from ${name}`, (await list.innerText()).includes(name));
      await page.keyboard.press('Control+z');
      await page.waitForTimeout(500);
    }
    expect('undo removes the planet', !(await list.innerText()).includes('Theia'));
    await page.getByRole('button', { name: 'Redo' }).click();
    await list.getByRole('button', { name: 'Theia' }).click();
    await heading(page, 'Theia');
    await page.keyboard.press('Delete');
    await page.waitForTimeout(500);
    expect('Delete removes it', !(await list.innerText()).includes('Theia'));
  } finally {
    await browser.close();
  }
}

/** Frames per second during some seconds, and the longest frame in milliseconds. */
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

async function checkExtremes(backend) {
  const { browser, page } = await open(`backend=${backend}&focus=mars&speed=5`);
  try {
    console.log(`${backend}: ${await describeGpu(page)}`);
    await add(page, 'Blue star');
    await heading(page, 'Achernar');
    await page.waitForTimeout(4000);
    await page.keyboard.press('e');
    await write(page, 'Mass', '150');
    await page.waitForTimeout(300);
    await write(page, 'Position x', '1.3');
    await page.waitForTimeout(300);
    await write(page, 'Position y', '0.4');
    await page.waitForTimeout(300);
    await page.getByRole('button', { name: 'Done' }).click();
    const { rate, longest } = await measure(page, 6);
    const speed = (await page.locator('.speed').innerText()).replace('\n', ', ');
    const problems = await page.locator('.problem').allInnerTexts();
    expect(
      `a star of 150 Suns between the planets keeps 60 FPS on ${backend}`,
      rate > 58 && longest < 100 && problems.length === 0,
      `${rate.toFixed(1)} FPS, longest frame ${longest.toFixed(0)} ms, time: ${speed} ${problems}`,
    );
  } finally {
    await browser.close();
  }
}

try {
  await checkEditor();
  await checkExtremes('webgpu');
  await checkExtremes('webgl');
} finally {
  await server.close();
}
console.log(failures.length > 0 ? `FAILED: ${failures.join(', ')}` : 'Editing works');
process.exitCode = failures.length > 0 ? 1 : 0;
