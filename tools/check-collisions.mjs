// Checks in Chrome, on both graphics interfaces, that impacts never stop the page:
//
//   - an impact as the one that made the Moon leaves fragments and a new moon in the list;
//   - a planet that breaks fills the image with fragments, and undo removes them;
//   - a hundred asteroids reach the Earth within a second of the clock.
//
//   npm run check:collisions
import { describeGpu, openPage, serveBuild } from './browser.mjs';

/** The most fragments that can exist, and the asteroids of the rain, which are drawn with them. */
const LIMIT = 1500 + 100;
/** Milliseconds after which the user notices that the page does not answer. */
const FREEZE = 100;

const server = await serveBuild();
const failures = [];
const expect = (name, good, detail = '') => {
  console.log(`${good ? 'ok    ' : 'FAILED'} ${name}${detail !== '' ? ` (${detail})` : ''}`);
  if (!good) failures.push(name);
};

/** Opens an encounter and waits for its first impact. */
async function open(backend, encounter, parameters = '') {
  const { browser, page } = await openPage({ width: 1440, height: 900 });
  page.setDefaultTimeout(30_000);
  const address = `backend=${backend}&encounter=${encounter}&title=0${parameters}`;
  await page.goto(`${server.url}?scene=system&${address}`);
  await page.waitForFunction(() => window.geodesicReady, null, { timeout: 60_000 });
  await page.waitForFunction(
    () => Number(document.querySelector('.technical-layer')?.dataset.impacts) > 0,
  );
  return { browser, page };
}

/** Frames during some seconds, with the impacts that they showed and the most fragments. */
const measure = (page, seconds) =>
  page.evaluate(
    (duration) =>
      new Promise((resolve) => {
        const { dataset } = document.querySelector('.technical-layer');
        const [start, before] = [performance.now(), Number(dataset.impacts)];
        let [last, frames, longest, fragments, hundred] = [start, 0, 0, 0, null];
        const frame = () => {
          const now = performance.now();
          longest = Math.max(longest, now - last);
          fragments = Math.max(fragments, Number(dataset.fragments));
          last = now;
          frames += 1;
          const impacts = Number(dataset.impacts) - before;
          if (impacts >= 100) hundred ??= (now - start) / 1000;
          if (now - start < duration) requestAnimationFrame(frame);
          else {
            const rate = (1000 * frames) / (now - start);
            resolve({ rate, longest, fragments, impacts, hundred });
          }
        };
        requestAnimationFrame(frame);
      }),
    1000 * seconds,
  );
const describe = ({ rate, longest, fragments, impacts }) =>
  `${rate.toFixed(1)} FPS, longest frame ${longest.toFixed(0)} ms, ` +
  `${impacts} more impacts, ${fragments} fragments`;
const isSmooth = ({ rate, longest }) => rate > 58 && longest < FREEZE;

async function check(backend) {
  const moon = await open(backend, 'giant-impact');
  try {
    console.log(`${backend}: ${await describeGpu(moon.page)}`);
    const result = await measure(moon.page, 5);
    expect(
      `${backend}: a giant impact`,
      isSmooth(result) && result.fragments > 20,
      describe(result),
    );
    const list = await moon.page.locator('.body-list').innerText();
    expect(`${backend}: the new moon is in the list`, list.includes('New moon'));
  } finally {
    await moon.browser.close();
  }

  const end = await open(backend, 'destruction');
  try {
    const result = await measure(end.page, 5);
    expect(
      `${backend}: the end of a planet`,
      isSmooth(result) && result.fragments > 100,
      describe(result),
    );
    await end.page.keyboard.press('Control+z');
    await end.page.waitForTimeout(500);
    const left = await end.page.locator('.technical-layer').getAttribute('data-fragments');
    expect(`${backend}: undo removes the fragments`, left === '0', `${left} left`);
  } finally {
    await end.browser.close();
  }

  const rain = await open(backend, 'rain', '&speed=2');
  try {
    const result = await measure(rain.page, 10);
    expect(
      `${backend}: 100 asteroids within a second of the clock`,
      isSmooth(result) && result.impacts >= 100 && result.fragments <= LIMIT,
      `${describe(result)}, the first 100 in ${result.hundred?.toFixed(1)} s`,
    );
    const problems = await rain.page.locator('.problem').allInnerTexts();
    expect(`${backend}: no error is on screen`, problems.length === 0, problems.join(' '));
  } finally {
    await rain.browser.close();
  }
}

try {
  await check('webgpu');
  await check('webgl');
} finally {
  await server.close();
}
console.log(failures.length > 0 ? `FAILED: ${failures.join(', ')}` : 'Collisions work');
process.exitCode = failures.length > 0 ? 1 : 0;
