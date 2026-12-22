// Checks the views of gravity in Chrome, on the real GPU, with both graphics interfaces:
//
//   - the field that the graphics card calculates is the one of the C core, around every body, in the
//     whole system and after bodies change.
//
//   npm run check:field
import { describeGpu, openPage, serveBuild } from './browser.mjs';

/** Largest relative difference with the core, outside of the bodies. */
const LIMIT = 0.01;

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
    expect(`${backend}: the comparison ran`, checks.length === 8);
    for (const { name, places, exact, attraction, potential } of checks) {
      const percent = (value) => `${(100 * value).toFixed(4)}%`;
      const detail = `${places} places, attraction ${percent(attraction)}, potential ${percent(potential)}`;
      // What the enlarged scale changes is written in docs/rendering.md. It has no limit here.
      if (exact) expect(`${backend}: ${name}`, Math.max(attraction, potential) < LIMIT, detail);
      else console.log(`scale  ${backend}: ${name} (${detail})`);
    }
  } finally {
    await browser.close();
  }
}

try {
  // They compare numbers, not times, so they can run together.
  await Promise.all(['webgpu', 'webgl'].map(checkValues));
} finally {
  await server.close();
}
console.log(failures.length > 0 ? `FAILED: ${failures.join(', ')}` : 'Every check passed');
process.exitCode = failures.length > 0 ? 1 : 0;
