// Checks the interface of the solar system in Chromium, as a new user finds it:
//
//   - with the keyboard only: start, find a world, travel to it, change time, hide everything;
//   - with the mouse only: the same journey;
//   - the asteroid belt: search, data, real sizes with and without marks, and the guided path;
//   - the clocks: two bodies next to the distant observer, one more, and one less;
//   - every control can receive the focus, in a visible way;
//   - a browser without WebGPU and WebGL 2 gets an explanation;
//   - the panels, which change all the time, do not slow the scene down.
//
//   npm run check:interface
import { describeGpu, openPage, serveBuild } from './browser.mjs';

const server = await serveBuild();
const failures = [];
const expect = (name, good, detail = '') => {
  console.log(`${good ? 'ok    ' : 'FAILED'} ${name}${detail && ` (${detail})`}`);
  if (!good) failures.push(name);
};

async function open(parameters = '', prepare = null, size = { width: 1440, height: 900 }) {
  const { browser, page } = await openPage(size);
  await prepare?.(page);
  await page.goto(`${server.url}${parameters}`);
  return { browser, page };
}
const ready = (page) => page.waitForFunction(() => window.geodesicReady, null, { timeout: 60_000 });
const title = (page) => page.locator('.details h1').textContent();
const arrived = (page, name) =>
  page.waitForFunction(
    (text) => document.querySelector('.details h1')?.textContent === text,
    name,
    { timeout: 3000 },
  );

async function checkKeyboard() {
  const { browser, page } = await open();
  try {
    await ready(page);
    const { keyboard } = page;
    await keyboard.press('Tab');
    const first = await page.evaluate(() => document.activeElement?.textContent);
    expect('the first control starts the exploration', first === 'Explore', first);
    await keyboard.press('Enter');
    await arrived(page, 'Saturn');

    await keyboard.press('/');
    await keyboard.type('mar');
    await keyboard.press('Enter');
    await arrived(page, 'Mars');
    expect('the search travels to a world', (await title(page)) === 'Mars');
    expect('the address keeps the world', page.url().includes('focus=mars'), page.url());

    const speed = page.locator('.speed strong');
    const before = await speed.textContent();
    await keyboard.press('ArrowUp');
    expect('the arrows change the speed of time', (await speed.textContent()) !== before);
    await keyboard.press('Space');
    const paused = await page.getByRole('button', { name: 'Resume' }).count();
    expect('the space bar pauses', paused === 1);

    await keyboard.press('/');
    await keyboard.press('ArrowDown');
    await keyboard.press('ArrowDown');
    await keyboard.press('ArrowDown');
    await keyboard.press('Enter');
    await arrived(page, 'Mercury');
    expect('the arrows move in the list', (await title(page)) === 'Mercury');

    // Every control, in the order of the Tab key.
    const reached = new Set();
    const total = await page.locator('.explorer :is(a, button, input)').count();
    const bare = [];
    for (let i = 0; i < total + 5; i += 1) {
      await keyboard.press('Tab');
      const now = await page.evaluate(() => {
        const node = document.activeElement;
        if (!node?.closest('.explorer')) return null;
        const all = [...document.querySelectorAll('.explorer :is(a, button, input)')];
        const name = node.getAttribute('aria-label') ?? node.textContent;
        return { index: all.indexOf(node), name, outline: getComputedStyle(node).outlineStyle };
      });
      if (!now) continue;
      reached.add(now.index);
      if (now.outline === 'none') bare.push(now.name);
    }
    expect('the Tab key reaches every control', reached.size === total, `${reached.size}/${total}`);
    expect('the focus is visible', bare.length === 0, bare.join(', '));

    await page.locator('.details').click();
    await keyboard.press('u');
    await page.waitForTimeout(300);
    expect('U hides everything', (await page.locator('.explorer').count()) === 0);
    const names = await page.evaluate(
      () =>
        [...document.querySelectorAll('.labels span')].filter((n) => n.style.opacity !== '0')
          .length,
    );
    expect('and the names of the worlds', names === 0);
    await keyboard.press('u');
    expect('and shows it again', (await page.locator('.explorer').count()) === 1);
  } finally {
    await browser.close();
  }
}

/** The belt with the keyboard and the mouse: search, data, scales and the guided path. */
async function checkBelt() {
  const { browser, page } = await open();
  try {
    await ready(page);
    const { keyboard } = page;
    const details = page.locator('.details');
    await page.getByRole('button', { name: 'Explore' }).click();
    for (const [text, name] of [
      ['psyc', 'Psyche'],
      ['243', 'Ida'],
      ['gaspra', 'Gaspra'],
    ]) {
      await keyboard.press('/');
      await keyboard.type(text);
      await keyboard.press('Enter');
      await arrived(page, name);
      expect(`the search for "${text}" travels to ${name}`, (await title(page)) === name);
    }
    expect('the address keeps it', page.url().includes('focus=asteroid-951'), page.url());
    const data = await details.innerText();
    expect(
      'the panel tells measured values from estimates, and their origin',
      ['measured', 'estimated', 'JPL Small-Body Database'].every((word) => data.includes(word)),
    );

    await page.getByRole('button', { name: 'Asteroid belt' }).click();
    await arrived(page, 'Asteroid belt');
    await page.waitForFunction(() => !document.querySelector('.details').innerText.includes('NaN'));
    await page.getByRole('radio', { name: 'Real' }).click();
    await page.getByText('Why does it look empty?').waitFor({ timeout: 5000 });
    const text = await details.innerText();
    const [, spacing] = /is (\d+) million km away/.exec(text) ?? [];
    expect('real mode explains the empty belt', Number(spacing) > 3, `${spacing} million km`);

    // The marks add light around the Sun, where the belt is.
    const light = async () => {
      const image = await page.screenshot({ clip: { x: 260, y: 480, width: 800, height: 180 } });
      return page.evaluate(
        async (data) => {
          const bitmap = await createImageBitmap(await (await fetch(data)).blob());
          const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d');
          context.drawImage(bitmap, 0, 0);
          const { data: pixels } = context.getImageData(0, 0, bitmap.width, bitmap.height);
          return pixels.reduce((sum, v, i) => (i % 4 === 3 ? sum : sum + v), 0);
        },
        `data:image/png;base64,${image.toString('base64')}`,
      );
    };
    await page.waitForTimeout(1500);
    const before = await light();
    await page.getByRole('checkbox', { name: 'Mark each asteroid' }).check();
    await page.waitForTimeout(300);
    const after = await light();
    expect(
      'the points show where they are',
      after > 1.5 * before,
      `${(after / before).toFixed(1)} times`,
    );

    await page.getByRole('radio', { name: 'Cinematic' }).click();
    await page.waitForTimeout(1500);
    await page.getByRole('button', { name: 'Fly through the belt' }).click();
    await page.getByText('Through the belt, 2 of').waitFor({ timeout: 30_000 });
    expect('the guided path goes from one asteroid to another', (await title(page)) !== 'Vesta');
    await page.mouse.move(720, 450);
    await page.mouse.wheel(0, 40);
    await page.waitForFunction(() => !document.querySelector('.tour'), null, { timeout: 3000 });
    expect('a movement of the user stops it', true);
  } finally {
    await browser.close();
  }
}

async function checkMouse() {
  const { browser, page } = await open();
  try {
    await ready(page);
    await page.getByRole('button', { name: 'Explore' }).click();
    await page.getByRole('button', { name: 'Jupiter' }).click();
    await page.getByRole('button', { name: 'Io', exact: true }).click();
    await arrived(page, 'Io');
    expect('a click in the list travels to a moon', (await title(page)) === 'Io');
    await page.getByRole('button', { name: 'Faster' }).click();
    const speed = await page.locator('.speed strong').textContent();
    expect('a click changes the speed of time', speed === '6 hours / s', speed);
    await page.getByRole('radio', { name: 'Real' }).click();
    await page.waitForFunction(
      () => !document.querySelector('.details')?.textContent.includes('Drawn'),
    );
    expect('the real scale has no enlarged worlds', true);
  } finally {
    await browser.close();
  }
}

async function checkClocks() {
  const { browser, page } = await open('?scene=system&lesson=clocks');
  try {
    await ready(page);
    const names = () => page.locator('.clocks h2').allTextContents();
    await page.locator('.clocks').waitFor({ timeout: 5000 });
    const shown = await names();
    expect('the clocks say whose they are', shown.join() === 'Far away,Low clock,High clock');
    const text = await page.locator('.clocks').textContent();
    expect(
      'and that the date belongs to a distant observer',
      text.includes('the time of the simulation') && text.includes('someone far away'),
    );
    await page.waitForTimeout(8000);
    // The same moment for all of them.
    const minutes = await page.evaluate(() =>
      [...document.querySelectorAll('.clocks strong')].map(({ textContent }) => {
        const [large, small] = textContent.match(/\d+/g).map(Number);
        return textContent.includes('h') ? 60 * large + small : large + small / 60;
      }),
    );
    const [distant, low, high] = minutes;
    expect(
      'they go as slowly as the theory says',
      Math.abs(low / distant - Math.sqrt(1 - 1.5 / 3.2)) < 0.002 &&
        Math.abs(high / distant - Math.sqrt(1 - 1.5 / 9)) < 0.002,
      minutes.map((value) => value.toFixed(1)).join(', '),
    );
    await page.getByRole('button', { name: 'Remove the clock of High clock' }).click();
    await page.waitForFunction(() => document.querySelectorAll('.clocks h2').length === 2);
    await page.getByRole('button', { name: 'High clock', exact: true }).click();
    await page.getByRole('checkbox', { name: 'Show its clock' }).check();
    await page.waitForFunction(() => document.querySelectorAll('.clocks h2').length === 3);
    expect('a clock leaves and comes back', true, (await names()).join(', '));
  } finally {
    await browser.close();
  }
}

async function checkUnsupported() {
  const { browser, page } = await open('', (page) =>
    page.addInitScript(() => {
      delete Navigator.prototype.gpu;
      const original = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (kind, ...rest) {
        return kind === 'webgl2' ? null : original.call(this, kind, ...rest);
      };
    }),
  );
  try {
    const text = await page.getByRole('alert').textContent();
    expect('an old browser gets an explanation', text.includes('neither WebGPU nor WebGL 2'));
  } finally {
    await browser.close();
  }
}

/** Frames and main thread with the panels and without them. */
async function checkCost() {
  const { browser, page } = await open('?scene=system&focus=saturn', null, {
    width: 1512,
    height: 982,
    scale: 2,
  });
  try {
    await ready(page);
    console.log(await describeGpu(page));
    const session = await page.context().newCDPSession(page);
    await session.send('Performance.enable');
    const busy = async () => {
      const { metrics } = await session.send('Performance.getMetrics');
      return metrics.find(({ name }) => name === 'TaskDuration').value;
    };
    const measure = async () => {
      await page.waitForTimeout(1500);
      const start = await busy();
      const frames = await page.evaluate(
        () =>
          new Promise((resolve) => {
            const times = [];
            const step = (now) => {
              times.push(now);
              if (now - times[0] < 5000) requestAnimationFrame(step);
              else resolve(times.slice(1).map((time, i) => time - times[i]));
            };
            requestAnimationFrame(step);
          }),
      );
      const used = ((await busy()) - start) / 5;
      const fps = 1000 / (frames.reduce((a, b) => a + b) / frames.length);
      return { fps, longest: Math.max(...frames), used };
    };
    const shown = await measure();
    await page.keyboard.press('u');
    const hidden = await measure();
    const describe = ({ fps, longest, used }) =>
      `${fps.toFixed(1)} FPS, longest frame ${longest.toFixed(1)} ms, main thread ${(used * 100).toFixed(0)}%`;
    expect(
      'the panels do not slow the scene down',
      shown.fps > hidden.fps - 0.5 && shown.longest < 34,
      `with them ${describe(shown)}; without them ${describe(hidden)}`,
    );
  } finally {
    await browser.close();
  }
}

try {
  await Promise.all([
    checkKeyboard(),
    checkMouse(),
    checkBelt(),
    checkClocks(),
    checkUnsupported(),
  ]);
  // Alone, because it measures time.
  await checkCost();
} finally {
  await server.close();
}
if (failures.length > 0) {
  console.error(`${failures.length} failed`);
  process.exitCode = 1;
}
