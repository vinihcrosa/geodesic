// Checks in Chromium that the user can change the solar system:
//
//   - add a body, change its values with explained mistakes, remove it, undo and redo;
//   - launch a planet at the Earth with the pointer, while its path keeps up with the hand;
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
async function choose(page, type) {
  await page.getByRole('button', { name: 'Add a body' }).click();
  await page.locator('.gallery').getByRole('button', { name: type }).click();
  await page.locator('.launch').waitFor();
}
async function add(page, type) {
  await choose(page, type);
  await page.getByRole('button', { name: 'Automatic' }).click();
  await page.locator('.launch').waitFor({ state: 'detached' });
  // It can be edited when it is in the state on screen.
  await page.locator('.details').getByRole('button', { name: 'Edit' }).waitFor();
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

/** Moves the pointer around during some seconds, and measures the updates of the path. */
async function follow(page, [x, y], seconds) {
  const panel = page.locator('.launch');
  const count = async () => Number(await panel.getAttribute('data-paths'));
  const [start, first] = [performance.now(), await count()];
  const measured = measure(page, seconds);
  while (performance.now() - start < 1000 * seconds) {
    const angle = (performance.now() - start) / 400;
    await page.mouse.move(x + 50 * Math.cos(angle), y + 40 * Math.sin(angle));
  }
  const updates = (1000 * ((await count()) - first)) / (performance.now() - start);
  return { updates, ...(await measured) };
}

async function checkLaunch(backend) {
  const { browser, page } = await open(`backend=${backend}&focus=earth&speed=1`);
  const [x, y] = [520, 480];
  const list = page.locator('.body-list');
  try {
    for (const view of ['next to the Earth', 'in the solar system']) {
      if (view !== 'next to the Earth') {
        await page.keyboard.press('h');
        await page.waitForTimeout(3500);
      }
      const before = await list.innerText();
      await choose(page, 'Small planet');
      await page.waitForTimeout(2500);
      await page.mouse.move(x, y);
      for (const gesture of ['an orbit', 'a throw']) {
        if (gesture === 'a throw') {
          await page.mouse.move(x, y);
          await page.mouse.down();
        }
        const at = gesture === 'a throw' ? [x + 110, y - 60] : [x, y];
        const { updates, rate, longest } = await follow(page, at, 3);
        expect(
          `${backend}: the path of ${gesture} ${view} follows the pointer`,
          updates >= 10 && rate > 58,
          `${updates.toFixed(0)} updates/s, ${rate.toFixed(1)} FPS, ` +
            `longest frame ${longest.toFixed(0)} ms`,
        );
      }
      if (view === 'next to the Earth') {
        await page.mouse.move(x + 120, y - 50);
        await page.waitForTimeout(500);
        const said = await page.locator('.launch .impact').innerText();
        expect('a planet can be aimed at the Earth', said.includes('Hits Earth'), said);
        await page.mouse.up();
        await heading(page, 'Theia');
      } else {
        await page.keyboard.press('Escape');
        await page.mouse.up();
        await page.locator('.launch').waitFor({ state: 'detached' });
        await page.waitForTimeout(500);
        expect('Escape places nothing', (await list.innerText()) === before);
      }
    }
    expect('no error is on screen', (await page.locator('.problem').count()) === 0);
  } finally {
    await browser.close();
  }
}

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
  await checkLaunch('webgpu');
  await checkLaunch('webgl');
  await checkExtremes('webgpu');
  await checkExtremes('webgl');
} finally {
  await server.close();
}
console.log(failures.length > 0 ? `FAILED: ${failures.join(', ')}` : 'Editing works');
process.exitCode = failures.length > 0 ? 1 : 0;
