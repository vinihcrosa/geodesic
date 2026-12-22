// Checks the camera of the solar system in Chromium, as a person uses it:
//
//   - the journey from Neptune to the Earth has no jump, no tremor and no slow frame;
//   - the Earth stays in the same place of the screen at any speed of the simulation;
//   - the mouse, the trackpad and the keyboard interrupt a journey at any moment;
//   - every planet is in the first view, in both scales;
//   - the camera does not enter a planet, and obeys the preference for less movement.
//
//   npm run check:camera [-- --images=<directory>]
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { describeGpu, openPage, serveBuild } from './browser.mjs';

const { values } = parseArgs({ options: { images: { type: 'string' } } });
if (values.images) mkdirSync(values.images, { recursive: true });

const WIDTH = 1600;
const HEIGHT = 900;
const server = await serveBuild();
const failures = [];
const expect = (name, good, detail = '') => {
  console.log(`${good ? 'ok    ' : 'FAILED'} ${name}${detail && ` (${detail})`}`);
  if (!good) failures.push(name);
};

async function open(parameters) {
  const { browser, page } = await openPage({ width: WIDTH, height: HEIGHT });
  await page.goto(`${server.url}?scene=system&${parameters}`);
  await page.waitForFunction(() => window.geodesicReady, null, { timeout: 60_000 });
  await page.waitForTimeout(500);
  return { browser, page };
}

/** Records for some seconds, in each frame, the time and the place of the label of a body, or the first one. */
function record(page, name, seconds) {
  return page.evaluate(
    ([text, duration]) =>
      new Promise((resolve) => {
        const samples = [];
        const start = performance.now();
        const sample = (now) => {
          const label = [...document.querySelectorAll('.labels span')].find(
            (node) => (text === null || node.textContent === text) && node.style.opacity !== '0',
          );
          const place = /translate\((.+)px, (.+)px\)/.exec(label?.style.transform ?? '');
          samples.push({ time: now, x: Number(place?.[1]), y: Number(place?.[2]) });
          if (now - start < duration * 1000) requestAnimationFrame(sample);
          else resolve(samples);
        };
        requestAnimationFrame(sample);
      }),
    [name, seconds],
  );
}

const interval = (samples) => {
  const times = samples.slice(1).map(({ time }, i) => time - samples[i].time);
  times.sort((a, b) => a - b);
  return { median: times[times.length >> 1], longest: times.at(-1) };
};
const spread = (samples) =>
  Math.max(
    ...['x', 'y'].map((k) => {
      const all = samples.map((sample) => sample[k]);
      return Math.max(...all) - Math.min(...all);
    }),
  );

async function checkJourney() {
  const { browser, page } = await open('focus=neptune');
  try {
    console.log(await describeGpu(page));
    const recording = record(page, 'Earth', 8);
    await page.keyboard.press('Digit3');
    if (values.images) {
      for (let i = 0; i < 8; i += 1) {
        await page.screenshot({ path: join(values.images, `journey-${i}.png`) });
        await page.waitForTimeout(700);
      }
    }
    const samples = await recording;
    // The label is hidden while the Earth is not in front of the camera.
    const seen = samples.filter(({ x }) => Number.isFinite(x));
    let tremor = 0;
    let jump = 0;
    for (let i = 2; i < seen.length; i += 1) {
      const [a, b, c] = [seen[i - 2], seen[i - 1], seen[i]];
      if (c.time - a.time > 40) continue;
      const before = [b.x - a.x, b.y - a.y];
      const after = [c.x - b.x, c.y - b.y];
      jump = Math.max(jump, Math.hypot(...after));
      // A tremor changes the direction of the movement from one frame to the next.
      const product = before[0] * after[0] + before[1] * after[1];
      if (product < 0)
        tremor = Math.max(tremor, Math.min(Math.hypot(...before), Math.hypot(...after)));
    }
    const { median, longest } = interval(samples);
    expect('journey without tremor', tremor <= 0.5, `${tremor.toFixed(2)} pixels`);
    expect(
      'journey without jumps',
      jump < 0.06 * WIDTH,
      `at most ${jump.toFixed(1)} pixels per frame`,
    );
    if (!values.images) {
      expect(
        'every frame is on time',
        longest < 34,
        `median ${median.toFixed(1)} ms, longest ${longest.toFixed(1)} ms`,
      );
    }
    const last = seen.at(-1);
    expect(
      'the Earth is in the center',
      Math.abs(last.y + 9 - HEIGHT / 2) < 1,
      `label at ${last.x}, ${last.y}`,
    );
  } finally {
    await browser.close();
  }
}

async function checkSpeeds() {
  const { browser, page } = await open('focus=earth&distance=8');
  try {
    for (let step = 0; step < 9; step += 1) {
      const samples = await record(page, 'Earth', 0.7);
      const speed = await page.locator('.speed strong').textContent();
      const moved = spread(samples);
      expect(`the Earth stays in place at ${speed}`, moved <= 0.1, `${moved.toFixed(2)} pixels`);
      await page.keyboard.press('ArrowUp');
    }
  } finally {
    await browser.close();
  }
}

/** Starts a journey, interrupts it and checks that the camera stops. */
async function checkInterruption() {
  const { browser, page } = await open('focus=neptune&paused=1');
  try {
    const middle = [WIDTH / 2, HEIGHT / 2];
    const actions = {
      'a movement of the mouse': async () => {
        await page.mouse.move(...middle);
        await page.mouse.down();
        await page.mouse.move(middle[0] + 60, middle[1], { steps: 4 });
        await page.mouse.up();
      },
      'the wheel': async () => {
        await page.mouse.move(...middle);
        await page.mouse.wheel(0, 40);
      },
      'the keyboard': async () => {
        await page.keyboard.press('KeyA', { delay: 60 });
      },
      Escape: async () => {
        await page.keyboard.press('Escape');
      },
    };
    let target = 3;
    for (const [name, act] of Object.entries(actions)) {
      await page.keyboard.press(`Digit${target}`);
      target = target === 3 ? 8 : 3;
      await page.waitForTimeout(1800);
      await act();
      await page.waitForTimeout(900);
      // Without a journey, and with time stopped, what is on screen stays in its place.
      const samples = await record(page, null, 0.4);
      const moved = spread(samples);
      expect(`${name} interrupts a journey`, moved <= 0.2, `${moved.toFixed(2)} pixels`);
    }
  } finally {
    await browser.close();
  }
}

async function checkSurface() {
  const { browser, page } = await open('focus=mars&paused=1');
  try {
    await page.mouse.move(WIDTH / 2, HEIGHT / 2);
    for (let i = 0; i < 40; i += 1) await page.mouse.wheel(0, -240);
    await page.waitForTimeout(1200);
    const [x] = await page.evaluate(() => {
      const label = [...document.querySelectorAll('.labels span')].find(
        (n) => n.textContent === 'Mars',
      );
      return /translate\((.+)px, (.+)px\)/.exec(label.style.transform).slice(1).map(Number);
    });
    // The label is outside of the disk, which at this height is much larger than the window.
    expect(
      'the camera stops above the surface',
      x > WIDTH && Number.isFinite(x),
      `radius ${x - WIDTH / 2} pixels`,
    );
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.keyboard.press('Digit3');
    const samples = await record(page, 'Earth', 0.5);
    expect('with less movement, the camera arrives at once', spread(samples.slice(3)) <= 0.1);
  } finally {
    await browser.close();
  }
}

/** The names of distant planets never appear over the disk of the closest body. */
async function checkNames() {
  const { browser, page } = await open('paused=1');
  try {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    for (const [key, name] of ['Sun', 'Mercury', 'Venus', 'Earth', 'Mars', 'Jupiter'].entries()) {
      const over = new Set();
      await page.keyboard.press(`Digit${key}`);
      await page.waitForFunction(
        (text) => document.querySelector('.details h1')?.textContent === text,
        name,
      );
      for (let turn = 0; turn < 8; turn += 1) {
        await page.waitForTimeout(150);
        const found = await page.evaluate((focus) => {
          const visible = [...document.querySelectorAll('.labels span')].filter(
            (node) => node.style.opacity !== '0',
          );
          const own = visible.find((node) => node.textContent === focus);
          // The name of a large body is at the right of its disk, 8 pixels away.
          const [left, top] = /translate\((.+)px, (.+)px\)/
            .exec(own.style.transform)
            .slice(1)
            .map(Number);
          const [x, y] = [innerWidth / 2, top + 9];
          const radius = left - 8 - x;
          return visible
            .filter((node) => {
              if (node === own) return false;
              const box = node.getBoundingClientRect();
              const dx = Math.min(Math.max(x, box.left), box.right) - x;
              const dy = Math.min(Math.max(y, box.top), box.bottom) - y;
              return Math.hypot(dx, dy) < radius - 1;
            })
            .map((node) => node.textContent);
        }, name);
        found.forEach((text) => over.add(text));
        await page.mouse.move(400, 300);
        await page.mouse.down();
        await page.mouse.move(560, 300);
        await page.mouse.up();
      }
      const moons = { Earth: ['Moon'], Jupiter: ['Io', 'Europa', 'Ganymede', 'Callisto'] };
      const wrong = [...over].filter((text) => !moons[name]?.includes(text));
      expect(`no name of a distant planet covers ${name}`, wrong.length === 0, wrong.join(', '));
    }
  } finally {
    await browser.close();
  }
}

/** The first view shows the eight planets, and changing the scale starts the simulation again. */
async function checkModes() {
  // Paused: in two weeks of the simulation Mercury is next to the Sun on screen, without room for
  // its name.
  const { browser, page } = await open('speed=30&paused=1');
  const planets = ['Mercury', 'Venus', 'Earth', 'Mars', 'Jupiter', 'Saturn', 'Uranus', 'Neptune'];
  const missing = () =>
    page.evaluate(
      (names) =>
        names.filter((name) => {
          const label = [...document.querySelectorAll('.labels span')].find(
            (node) => node.textContent === name && node.style.opacity !== '0',
          );
          const box = label?.getBoundingClientRect();
          return !box || box.left < 0 || box.top < 0 || box.right > innerWidth;
        }),
      planets,
    );
  try {
    const scale = (name) => page.getByRole('radio', { name }).click();
    const first = await missing();
    expect('every planet is in the first view', first.length === 0, first.join(', '));
    await scale('Real');
    await page.waitForTimeout(700);
    const second = await missing();
    expect('and also in the real scale', second.length === 0, second.join(', '));
    await page.locator('.time-bar').getByRole('button', { name: 'Resume' }).click();
    const days = async () => Date.parse(await page.locator('.date strong').textContent()) / 864e5;
    await page.waitForTimeout(1500);
    const before = await days();
    await scale('Cinematic');
    await page.waitForTimeout(700);
    const passed = (await days()) - before;
    expect('time continues when the scale changes', passed > 0 && passed < 60, `${passed} days`);
  } finally {
    await browser.close();
  }
}

try {
  await checkJourney(); // Alone, because it measures the time of each frame.
  await Promise.all([
    checkSpeeds(),
    checkInterruption(),
    checkSurface(),
    checkModes(),
    checkNames(),
  ]);
} finally {
  await server.close();
}
if (failures.length > 0) {
  console.error(`${failures.length} checks failed`);
  process.exit(1);
}
