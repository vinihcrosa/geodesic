// Checks how the application bends light, in Chromium, on the real GPU, with both graphics interfaces:
//
//   - the directions in the sky, the distances to the hole and the places where bodies are seen are
//     the ones of a direct integration of the light paths, which shares nothing with the shaders;
//   - the energy of the light of a disk is the one of the formula of Luminet (1979);
//   - the shadow of the final image has the size of the formula of Synge, from 60 to 2 radii of the
//     horizon, and it grows without jumps while the camera approaches.
//
//   npm run check:black-hole
import { CRITICAL_IMPACT_PARAMETER } from '../web/src/render/black-hole/geodesic.ts';
import { describeGpu, openPage, serveBuild } from './browser.mjs';

const WIDTH = 1200;
const HEIGHT = 900;
/** Field of view of the camera, in degrees. */
const FOV = 40;
const focal = HEIGHT / 2 / Math.tan((FOV * Math.PI) / 360);
/** Largest difference of a place in the image, in pixels of a page of 1,080 lines. */
const PIXELS = 1;
/** Largest difference of a distance to the hole. */
const DISTANCE = 0.001;
/** The same for the size of the shadow, and for its change between two images of the approach. */
const SHADOW = 0.01;
const JUMP = 0.004;
/** Distances of the camera during the approach, in radii of the horizon. */
const APPROACH = Array.from({ length: 36 }, (_, i) => 60 * (2 / 60) ** (i / 35));

const server = await serveBuild();
const failures = [];
const expect = (name, good, detail) => {
  console.log(`${good ? 'ok    ' : 'FAILED'} ${name} (${detail})`);
  if (!good) failures.push(name);
};

/** Angle of the edge of the shadow in the page, from the part of the image that it covers. */
async function measureShadow(page, distance) {
  await page.evaluate(async (value) => {
    document.querySelector('[data-distance]').dataset.distance = String(value);
    for (let i = 0; i < 3; i += 1) await new Promise(requestAnimationFrame);
  }, distance);
  const image = (await page.screenshot()).toString('base64');
  const area = await page.evaluate(async (data) => {
    const blob = await (await fetch(`data:image/png;base64,${data}`)).blob();
    const bitmap = await createImageBitmap(blob, { colorSpaceConversion: 'none' });
    const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d');
    context.drawImage(bitmap, 0, 0);
    const { data: bytes } = context.getImageData(0, 0, bitmap.width, bitmap.height);
    let dark = 0;
    // The sky is the first pixel, with one step of noise. A pixel at the edge is partly dark.
    for (let i = 0; i < bytes.length; i += 4) {
      const light = bytes[i] / bytes[0];
      if (light < 0.97) dark += 1 - light;
    }
    return dark;
  }, image);
  return Math.atan(Math.sqrt(area / Math.PI) / focal);
}

async function check(backend) {
  const { browser, page } = await openPage({ width: WIDTH, height: HEIGHT });
  try {
    // Without the transition that shows the scene at the start.
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto(`${server.url}?scene=light&backend=${backend}&scale=1`);
    await describeGpu(page);
    const handle = await page.waitForFunction(
      () => document.querySelector('[data-checks]')?.dataset.checks,
      null,
      { timeout: 60_000 },
    );
    const checks = JSON.parse(await handle.jsonValue());
    expect(`${backend}: the comparison ran`, checks.length === 6, `${checks.length} distances`);
    for (const { distance, sky, main, second, radius, energy, paths, points } of checks) {
      const worst = Math.max(sky, main, second);
      const numbers = [sky, main, second].map((v) => v.toFixed(2)).join(' / ');
      expect(
        `${backend}: light paths from ${distance} radii`,
        worst < PIXELS && radius < DISTANCE && energy < DISTANCE,
        `${paths} paths and ${points} places; sky, main and second image: ${numbers} px; distances: ${(100 * radius).toFixed(3)}%, energy: ${(100 * energy).toFixed(3)}%`,
      );
    }

    await page.addStyleTag({
      content: '.scene-bar, .notice { display: none !important }',
    });
    // From closer, this formula has the angle on the other side: more than half of the sky is dark.
    const errors = [];
    for (const distance of APPROACH) {
      const sine = (CRITICAL_IMPACT_PARAMETER / distance) * Math.sqrt(1 - 1 / distance);
      errors.push((await measureShadow(page, distance)) / Math.asin(sine) - 1);
    }
    // The page does not have room for the whole shadow from very close.
    const fits = APPROACH.map(
      (distance) =>
        focal *
          Math.tan(
            Math.asin((CRITICAL_IMPACT_PARAMETER / distance) * Math.sqrt(1 - 1 / distance)),
          ) <
        HEIGHT / 2 - 2,
    );
    const seen = errors.filter((_, i) => fits[i]);
    const jumps = seen.slice(1).map((error, i) => Math.abs(error - seen[i]));
    const [largest, jump] = [Math.max(...seen.map(Math.abs)), Math.max(...jumps)];
    expect(
      `${backend}: the shadow has the size of the theory`,
      largest < SHADOW,
      `${seen.length} distances from 60 to ${APPROACH[seen.length - 1].toFixed(1)} radii, up to ${(100 * largest).toFixed(2)}%`,
    );
    expect(
      `${backend}: it grows without jumps`,
      jump < JUMP,
      `up to ${(100 * jump).toFixed(2)}% between images`,
    );
  } finally {
    await browser.close();
  }
}

try {
  await Promise.all(['webgpu', 'webgl'].map(check));
} finally {
  await server.close();
}
console.log(failures.length > 0 ? `FAILED: ${failures.join(', ')}` : 'Every check passed');
process.exitCode = failures.length > 0 ? 1 : 0;
