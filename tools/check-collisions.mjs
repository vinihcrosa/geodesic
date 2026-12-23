// Checks in Chromium, on both graphics interfaces, that impacts never stop the page:
//
//   - an impact as the one that made the Moon leaves fragments and a new moon in the list;
//   - a planet that breaks fills the image with fragments, and undo removes them;
//   - the first impact of a new user, whose computer never saw the shaders, does not stop the image;
//   - a hundred asteroids reach the Earth within a second of the clock;
//   - the light and dust of an impact respect the limit of each quality level.
//
//   npm run check:collisions
import { describeGpu, openPage, serveBuild } from './browser.mjs';

/** The most fragments that can exist, and the asteroids of the rain, which are drawn with them. */
const LIMIT = 1500 + 100;
/** Particles of light and dust of each quality level, from `web/src/render/quality.ts`. */
const PARTICLES = { low: 1500, medium: 4000, high: 8000, ultra: 14_000 };
/** Milliseconds after which the user notices that the page does not answer. */
const FREEZE = 100;

const server = await serveBuild();
const failures = [];
const expect = (name, good, detail = '') => {
  console.log(`${good ? 'ok    ' : 'FAILED'} ${name}${detail !== '' ? ` (${detail})` : ''}`);
  if (!good) failures.push(name);
};

/**
 * Changes every WebGL shader a little, without changing the image. The system keeps the shaders that it
 * translated once, so on this computer they are always ready, and on the one of a new user never.
 */
const forgetShaders = () => {
  const { prototype } = WebGL2RenderingContext;
  const original = prototype.shaderSource;
  const number = 1000 + Math.floor(1e6 * Math.random());
  prototype.shaderSource = function (shader, source) {
    const never = source.includes('gl_Position')
      ? `if (gl_VertexID == -${number}) { gl_Position = vec4(1.0); return; }`
      : `if (gl_FragCoord.x < -${number}.0) discard;`;
    original.call(
      this,
      shader,
      source.replace(/void main\(\)\s*\{/, (start) => start + never),
    );
  };
};

/** Measures the longest frame from the one before the first impact until a second after it. */
const watchFirstImpact = () => {
  let [last, end] = [performance.now(), Infinity];
  window.firstImpact = null;
  const frame = () => {
    const now = performance.now();
    if (Number(document.querySelector('.technical-layer')?.dataset.impacts) > 0) {
      if (end === Infinity) [end, window.firstImpact] = [now + 1000, 0];
      window.firstImpact = Math.max(window.firstImpact, now - last);
    }
    last = now;
    if (now < end) requestAnimationFrame(frame);
    else window.firstImpactDone = true;
  };
  requestAnimationFrame(frame);
};

/** Opens an encounter and waits for its first impact. */
async function open(backend, encounter, parameters = '', forget = false) {
  const { browser, page } = await openPage({ width: 1440, height: 900 });
  if (forget) await page.addInitScript(forgetShaders);
  page.setDefaultTimeout(30_000);
  const address = `backend=${backend}&encounter=${encounter}&title=0${parameters}`;
  await page.goto(`${server.url}?scene=system&${address}`);
  await page.waitForFunction(() => window.geodesicReady, null, { timeout: 60_000 });
  await page.evaluate(watchFirstImpact);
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
        let [last, frames, longest, fragments, particles, hundred] = [start, 0, 0, 0, 0, null];
        const frame = () => {
          const now = performance.now();
          longest = Math.max(longest, now - last);
          fragments = Math.max(fragments, Number(dataset.fragments));
          particles = Math.max(particles, Number(dataset.particles));
          last = now;
          frames += 1;
          const impacts = Number(dataset.impacts) - before;
          if (impacts >= 100) hundred ??= (now - start) / 1000;
          if (now - start < duration) requestAnimationFrame(frame);
          else {
            const rate = (1000 * frames) / (now - start);
            resolve({ rate, longest, fragments, particles, impacts, hundred });
          }
        };
        requestAnimationFrame(frame);
      }),
    1000 * seconds,
  );
const describe = ({ rate, longest, fragments, particles, impacts }) =>
  `${rate.toFixed(1)} FPS, longest frame ${longest.toFixed(0)} ms, ` +
  `${impacts} more impacts, ${fragments} fragments, ${particles} particles`;
const isSmooth = ({ rate, longest }) => rate > 58 && longest < FREEZE;

async function check(backend) {
  const moon = await open(backend, 'giant-impact', '', backend === 'webgl');
  try {
    console.log(`${backend}: ${await describeGpu(moon.page)}`);
    const result = await measure(moon.page, 5);
    expect(
      `${backend}: a giant impact`,
      isSmooth(result) && result.fragments > 20,
      describe(result),
    );
    await moon.page.waitForFunction(() => window.firstImpactDone);
    const longest = await moon.page.evaluate(() => window.firstImpact);
    expect(
      `${backend}: the first impact, with new shaders`,
      longest < FREEZE,
      `longest frame ${longest.toFixed(0)} ms`,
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
    expect(
      `${backend}: the light and dust of the end of a planet`,
      result.particles > PARTICLES.low && result.particles <= PARTICLES.high,
      `${result.particles}`,
    );
  } finally {
    await end.browser.close();
  }

  const asteroid = await open(backend, 'asteroid');
  try {
    const result = await measure(asteroid.page, 4);
    expect(
      `${backend}: one asteroid has far fewer particles`,
      isSmooth(result) && result.particles > 100 && result.particles < 800,
      describe(result),
    );
  } finally {
    await asteroid.browser.close();
  }

  for (const [level, most] of Object.entries(PARTICLES)) {
    const { browser, page } = await open(backend, 'rain', `&speed=2&quality=${level}`);
    try {
      const result = await measure(page, 5);
      expect(
        `${backend}: the limit of particles on "${level}"`,
        isSmooth(result) && result.particles > 0 && result.particles <= most,
        `${describe(result)}, limit ${most}`,
      );
    } finally {
      await browser.close();
    }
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
