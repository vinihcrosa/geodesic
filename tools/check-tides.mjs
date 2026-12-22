// Checks in Chromium, on both graphics interfaces, what a tide tears apart:
//
//   - a white dwarf becomes a stream, the hole swallows a part of it, and the rest stays;
//   - a black hole tears Jupiter and its moons apart, and time never stands still for long;
//   - an undo gives Jupiter back.
//
//   npm run check:tides
import { describeGpu, openPage, serveBuild } from './browser.mjs';

/** Parts of each body that is torn apart, and most of them, from `web/src/universe/streams.ts`. */
const [PARTS, MOST] = [3000, 6000];
/** Milliseconds after which the user notices that the page does not answer. */
const FREEZE = 100;
/** The same for a clock that does not move while the next moment is calculated. */
const STILL = 700;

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
  return { browser, page };
}

/** Frames during some seconds, with the most gas and the longest time that the clock did not move. */
const measure = (page, seconds) =>
  page.evaluate(
    (duration) =>
      new Promise((resolve) => {
        const { dataset } = document.querySelector('.technical-layer');
        const clock = document.querySelector('.time-bar .date');
        const start = performance.now();
        let [last, frames, longest, most, still, moved, shown] = [start, 0, 0, 0, 0, start, ''];
        const frame = () => {
          const now = performance.now();
          longest = Math.max(longest, now - last);
          most = Math.max(most, Number(dataset.gas));
          last = now;
          frames += 1;
          if (clock.textContent !== shown) moved = now;
          shown = clock.textContent;
          still = Math.max(still, now - moved);
          if (now - start < duration) requestAnimationFrame(frame);
          else {
            const rate = (1000 * frames) / (now - start);
            resolve({ rate, longest, most, still, gas: Number(dataset.gas) });
          }
        };
        requestAnimationFrame(frame);
      }),
    1000 * seconds,
  );
const describe = ({ rate, longest, most, gas, still }) =>
  `${rate.toFixed(1)} FPS, longest frame ${longest.toFixed(0)} ms, ` +
  `${most} parts of gas, then ${gas}, clock still for ${still.toFixed(0)} ms`;
const isSmooth = ({ rate, longest }) => rate > 58 && longest < FREEZE;

const waitForGas = (page) =>
  page.waitForFunction(
    () => Number(document.querySelector('.technical-layer')?.dataset.gas) > 0,
    null,
    { polling: 'raf' },
  );

async function check(backend) {
  const star = await open(backend, 'lesson=torn-star');
  try {
    console.log(`${backend}: ${await describeGpu(star.page)}`);
    await waitForGas(star.page);
    const result = await measure(star.page, 12);
    expect(`${backend}: a star torn apart`, isSmooth(result), describe(result));
    expect(
      `${backend}: a part falls into the hole and a part stays`,
      result.most === PARTS && result.gas > 0.5 * PARTS && result.gas < 0.8 * PARTS,
    );
    const later = await measure(star.page, 10);
    expect(`${backend}: the long stream`, isSmooth(later), describe(later));
  } finally {
    await star.browser.close();
  }

  const visit = await open(backend, 'encounter=black-hole');
  try {
    await waitForGas(visit.page);
    const result = await measure(visit.page, 15);
    expect(`${backend}: a black hole tears Jupiter apart`, isSmooth(result), describe(result));
    expect(`${backend}: the gas has a limit`, result.most <= MOST, `${result.most}`);
    expect(`${backend}: time goes on`, result.still < STILL, `${result.still.toFixed(0)} ms`);
    const list = visit.page.locator('.body-list');
    expect(`${backend}: Jupiter is gone`, !(await list.innerText()).includes('Jupiter'));
    await visit.page.keyboard.press('Control+z');
    await visit.page.waitForTimeout(700);
    expect(`${backend}: undo gives it back`, (await list.innerText()).includes('Jupiter'));
  } finally {
    await visit.browser.close();
  }
}

try {
  for (const backend of ['webgpu', 'webgl']) await check(backend);
} finally {
  await server.close();
}
console.log(failures.length > 0 ? `FAILED: ${failures.join(', ')}` : 'Tides work');
process.exitCode = failures.length > 0 ? 1 : 0;
